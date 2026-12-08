import {
  buildHandoverSheet,
  buildQuery,
  canActOnClaim,
  claimProgressText,
  createDeviceSeed,
  createSampleCollections,
  derivePending,
  formatArrivalMinute,
  isClaimOpen,
  mergeCollections,
  replayOperations,
  sheetUnresolvedItems,
  settlePreviousRound,
} from './handover-core.js'
import { $, notify } from './client.js'

const HUB_KEY = 'handover-hub-v1'
const DEVICE_KEY = 'handover-device-v1'
const STATE_KEY = (deviceId) => `handover-state-v2:${deviceId}`
const PEOPLE = { jia: '甲', yi: '乙' }

// 时间戳混用本地 +08:00 与 UTC Z，排序一律按真实时刻比较。
const timeValue = (value) => {
  const parsed = Date.parse(value ?? '')
  return Number.isNaN(parsed) ? -Infinity : parsed
}

cleanLegacy()
fillQueryDefaults()

function cleanLegacy() {
  try {
    localStorage.removeItem('handover-state:jia')
    localStorage.removeItem('handover-state:yi')
  } catch {
    /* localStorage 不可用时忽略 */
  }
}

function fillQueryDefaults() {
  const params = new URLSearchParams(location.search)
  if (params.get('device') === 'yi') $('device-select').value = 'yi'
  else if (localStorage.getItem(DEVICE_KEY) === 'yi') $('device-select').value = 'yi'
  if (params.get('point')) $('query-point').value = params.get('point')
  if (params.get('inspector')) $('query-inspector').value = params.get('inspector')
}

/* ------------------------------ 存取 ------------------------------ */

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    notify('本机存储已满，写盘失败；请先联网同步后再清理浏览器存储', true)
  }
}

function loadHub() {
  return readJson(HUB_KEY, null) ?? createSampleCollections()
}

function saveHub(collections) {
  writeJson(HUB_KEY, collections)
}

function loadDevice(deviceId) {
  const stored = readJson(STATE_KEY(deviceId), null)
  if (stored) return stored
  const device = createDeviceSeed(loadHub(), deviceId, PEOPLE[deviceId])
  writeJson(STATE_KEY(deviceId), device)
  return device
}

function saveDevice(device) {
  writeJson(STATE_KEY(device.deviceId), device)
}

let online = false
let deviceId = $('device-select').value
let device = loadDevice(deviceId)
let lastQuery = null
let logLines = []

function person() {
  return device.person
}

function collections() {
  return {
    section: device.section,
    points: device.points,
    round: device.round,
    arrivals: device.arrivals,
    notes: device.notes,
    claims: device.claims,
    sheets: device.sheets,
  }
}

function replaceCollections(next) {
  device = { ...device, ...next }
}

function nextId(prefix) {
  const random = crypto.randomUUID?.() ?? String(Date.now())
  return `${prefix}-${random.slice(0, 10).toUpperCase()}`
}

function nowIso() {
  return new Date().toISOString()
}

function addLog(line) {
  logLines.unshift(`${nowIso()} · ${line}`)
  logLines = logLines.slice(0, 12)
}

function queue(operation) {
  device.outbox.push(operation)
  addLog(`离线操作入队 ${operation.type}（${device.outbox.length} 条待同步）`)
  saveDevice(device)
  if (online) syncNow()
}

/* ------------------------------ 同步 ------------------------------ */

function setOnline(value) {
  online = value
  const badge = $('net-badge')
  badge.textContent = online ? '在线' : '离线'
  badge.dataset.online = String(online)
  $('toggle-net').textContent = online ? '断开网络' : '恢复联网并同步'
  renderSync()
}

function syncNow() {
  if (!online) return
  const ops = device.outbox
  let hub = loadHub()
  if (ops.length) {
    hub = replayOperations(hub, ops)
    saveHub(hub)
    addLog(`已推送 ${ops.length} 条离线操作到同步中心`)
  } else {
    addLog('没有待推送操作，仅拉取同步中心')
  }
  // 只移除已经推上去的这几条；同步过程中新入队的操作会留到下一轮。
  const pushed = new Set(ops.map((operation) => operation.id))
  device.outbox = device.outbox.filter((operation) => !pushed.has(operation.id))
  replaceCollections(mergeCollections(collections(), hub))
  device.lastSyncAt = nowIso()
  addLog('已与同步中心对账完成')
  if (device.outbox.length) {
    syncNow()
    return
  }
  saveDevice(device)
  renderAll()
}

/* ------------------------------ 渲染 ------------------------------ */

function deviceLabel() {
  return device.outbox.length ? `${person()}手机待同步 ${device.outbox.length} 条` : `${person()}手机已与同步中心一致`
}

function renderAll() {
  const select = $('device-select')
  if (select.value !== deviceId) select.value = deviceId
  $('outbox-hint').textContent = deviceLabel()
  $('net-badge').dataset.busy = 'false'
  renderRound()
  renderSheet()
  renderQuery()
  renderSync()
}

function node(tag, attrs = {}, children = []) {
  const el = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') el.className = value
    else if (key === 'text') el.textContent = value
    else if (key === 'dataset') Object.assign(el.dataset, value)
    else el.setAttribute(key, value)
  }
  for (const child of [].concat(children)) {
    if (child == null) continue
    el.append(child instanceof Node ? child : document.createTextNode(String(child)))
  }
  return el
}

function button(label, onClick, cls = '') {
  const el = node('button', { type: 'button', class: cls })
  el.textContent = label
  el.addEventListener('click', async () => {
    el.setAttribute('aria-busy', 'true')
    try {
      await onClick()
    } catch (error) {
      notify(error.message, true)
    } finally {
      el.removeAttribute('aria-busy')
      renderAll()
    }
  })
  return el
}

function minutesSinceStart() {
  const start = Date.parse(device.round.startAt)
  if (Number.isNaN(start)) return 0
  return Math.max(0, Math.floor((Date.now() - start) / 60000))
}

function pointOf(code) {
  return device.points.find((point) => point.code === code) ?? { code, name: code }
}

/* ------------------------------ 一、上一轮 ------------------------------ */

function renderRound() {
  const panel = $('round-panel')
  const round = device.round
  const visited = device.arrivals.filter((arrival) => arrival.roundId === round.id)
  const missed = round.plannedPointCodes.filter((code) => !visited.some((arrival) => arrival.pointCode === code))
  const notes = device.notes

  $('round-panel').replaceChildren(
    node('div', { class: 'round-line' }, [
      node('div', {}, [node('strong', { text: '河段' }), node('span', { text: round.section })]),
      node('div', {}, [node('strong', { text: '班次' }), node('span', { text: round.shiftLabel })]),
      node('div', {}, [
        node('strong', { text: '上一轮' }),
        node('span', {
          text: round.status === '已结清' ? `已结清 · ${round.settledBy ?? ''}` : '进行中，尚未结清',
        }),
      ]),
    ]),
    node('div', { class: 'point-list' }, visited.length
      ? visited.map((arrival) =>
          node('article', { class: 'point-row', dataset: { done: 'true' } }, [
            node('div', {}, [
              node('div', { class: 'point-title' }, [
                `${arrival.pointCode} ${pointOf(arrival.pointCode).name}`,
                node('span', { class: 'tag ok', text: '已签名到场' }),
              ]),
              node('div', { class: 'point-meta' }, [
                `签名：${arrival.signedBy} · 到场分钟 ${arrival.arrivalMinute}（${formatArrivalMinute(arrival.arrivalMinute)}）· 记录于 ${arrival.signedAt}`,
              ]),
            ]),
            node('div', {}, [
              node('div', { class: 'minute-big', text: formatArrivalMinute(arrival.arrivalMinute) }),
              node('div', { class: 'point-meta', text: '不可补签' }),
            ]),
          ]),
        )
      : [node('p', { class: 'clear-state', text: '本轮尚无签到到场的点。' })]),
    node('h3', { text: '离线补记笔记（只记作者）' }),
    notes.length
      ? node('div', { class: 'point-list' }, notes.map((note) =>
          node('article', { class: 'point-row' }, [
            node('div', {}, [
              node('div', { class: 'point-title' }, [
                `${note.pointCode} ${pointOf(note.pointCode).name}`,
                node('span', { class: 'tag warn', text: note.offlineCreated ? '离线补记' : '联网记录' }),
              ]),
              node('div', { class: 'point-meta', text: note.text }),
            ]),
            node('div', {}, [
              node('div', { class: 'point-meta', text: `作者：${note.author}` }),
              node('div', { class: 'point-meta', text: note.createdAt }),
            ]),
          ]),
        ))
      : node('p', { class: 'clear-state', text: '没有现场笔记。' }),
    node('h3', { text: '上一班漏走的点' }),
    node('div', { class: 'point-list' }, missed.length
      ? missed.map((code) =>
          node('article', { class: 'point-row', dataset: { kind: '未到场' } }, [
            node('div', {}, [
              node('div', { class: 'point-title' }, [`${code} ${pointOf(code).name}`, node('span', { class: 'tag danger', text: '未到场' })]),
              node('div', { class: 'point-meta', text: '计划内没有签名到场记录，需要下一班补走。' }),
            ]),
          ]),
        )
      : node('p', { class: 'clear-state', text: '计划内的点都有签名到场记录。' })),
    round.status !== '已结清' && person() === '甲'
      ? node('div', { class: 'sheet-actions' }, [
          button('结清上一轮并生成交班单', settleAndBuild, ''),
        ])
      : null,
  )
}

function settleAndBuild() {
  if (person() !== '甲') throw new Error('只有交班人（甲）能结清上一轮')
  if (device.round.status === '已结清') throw new Error('上一轮已经结清，请直接接手交班单')
  const settlement = settlePreviousRound(collections(), {
    settledAt: nowIso(),
    settledBy: person(),
  })
  const sheet = buildHandoverSheet(collections(), {
    id: nextId('HS-BD'),
    createdAt: nowIso(),
    createdBy: person(),
    fromShift: device.round.shiftLabel,
    toShift: '下一班（现场接管）',
  })
  const operation = {
    id: nextId('OP-SETTLE'),
    deviceId,
    person: person(),
    createdAt: sheet.createdAt,
    type: 'round.settle',
    payload: { sheet, settlement },
  }
  replaceCollections(replayOperations(collections(), [operation]))
  queue(operation)
  // 在线时立即推送到同步中心；离线时留在 outbox，等下次恢复联网。
  if (online) syncNow()
  notify(
    `已结清：到场 ${settlement.visited.length} 点，交班单承接 ${sheet.items.length} 项` +
      (online ? '，已在线同步' : '，联网后自动推送'),
  )
}

/* ------------------------------ 二、交班单 ------------------------------ */

function currentSheet() {
  return [...device.sheets]
    .filter((sheet) => sheet.section === device.section && sheet.status !== '已签回')
    .sort((a, b) => timeValue(a.createdAt) - timeValue(b.createdAt))
    .at(-1)
}

function renderSheet() {
  const panel = $('sheet-panel')
  // 只看最新这一张：更早的单要么已被它续接，要么已随新一轮结清而失效。
  const all = [...device.sheets]
    .filter((sheet) => sheet.section === device.section)
    .sort((a, b) => timeValue(a.createdAt) - timeValue(b.createdAt))
  const active = all.at(-1)
  if (!active) {
    panel.replaceChildren(
      node('p', {
        class: 'clear-state',
        text: '还没有交班单。由交班人（甲）结清上一轮后按已确认的到场记录生成。',
      }),
    )
    return
  }
  if (active.status === '已签回') {
    const earlier = all.slice(0, -1)
    panel.replaceChildren(
      node('p', {
        class: 'clear-state',
        text: `交班单 ${active.id} 已签回（${active.signedBackBy}，${active.signedBackAt}），本轮交接完成。`,
      }),
      earlier.length
        ? node('div', { class: 'earlier-sheets' }, [
            node('h3', { text: '历史交班单（已由后一张续接）' }),
            ...earlier.map((sheet) =>
              node('div', { class: 'sheet-id' }, [
                `${sheet.id} · ${sheet.fromShift} → ${sheet.toShift} · ${sheet.status}`,
                ` · ${sheet.items.map((item) => `${item.pointCode}(${item.kind})`).join('、') || '无待办'}`,
              ]),
            ),
          ])
        : null,
    )
    return
  }
  const earlier = all.slice(0, -1)
  panel.replaceChildren(
    renderSheetBlock(active),
    earlier.length
      ? node('div', { class: 'earlier-sheets' }, [
          node('h3', { text: '更早的交班单（未签回，已由本单续接）' }),
          ...earlier.map((sheet) =>
            node('div', { class: 'sheet-id' }, [
              `${sheet.id} · ${sheet.fromShift} → ${sheet.toShift} · ${sheet.status}`,
              ` · ${sheet.items.map((item) => `${item.pointCode}(${item.kind})`).join('、') || '无待办'}`,
            ]),
          ),
        ])
      : null,
  )
}

function signBackButton(sheet, unresolved) {
  if (sheet.acceptedBy && sheet.acceptedBy !== person()) {
    return node('span', { class: 'tag warn', text: `由 ${sheet.acceptedBy} 现场签回` })
  }
  const label =
    unresolved.length > 0
      ? `还有 ${unresolved.length} 项未完成，暂不能签回`
      : `${person()}现场签回交班单`
  const el = button(label, () => signBackSheet(sheet), unresolved.length ? 'secondary' : '')
  if (unresolved.length) {
    el.disabled = true
    el.dataset.blocked = 'true'
  }
  return el
}

function renderSheetBlock(sheet) {
  const unresolved = sheetUnresolvedItems(collections(), sheet)
  const listed = new Set(sheet.items.map((item) => item.pointCode))
  // 结清之后才从别的手机同步到的领用：单子上没有这一行，也不能让它悄悄消失。
  const lateItems = unresolved
    .filter((item) => !listed.has(item.pointCode))
    .map((item) => ({
      pointCode: item.pointCode,
      pointName: item.pointName,
      kind: '复查未完成',
      reason: `结清后才同步到：${item.reason}`,
      owner: item.owner,
      claimId: item.claimId,
    }))
  const itemRows = [...sheet.items, ...lateItems].map((item) => renderSheetItem(sheet, item))
  const signCells = [
    node('div', { class: 'sign-cell' }, [node('strong', { text: sheet.createdBy }), '交班人']),
    node('div', { class: 'sign-cell' }, [
      node('strong', { text: sheet.acceptedBy ?? '待接手' }),
      sheet.acceptedAt ? `接手于 ${sheet.acceptedAt}` : '接手人（现场签名）',
    ]),
    node('div', { class: 'sign-cell' }, [
      node('strong', { text: sheet.signedBackBy ?? '—' }),
      sheet.signedBackAt ? `签回于 ${sheet.signedBackAt}` : '签回人',
    ]),
  ]

  return node('div', { class: 'sheet-box', 'data-testid': `sheet-${sheet.id}` }, [
    node('div', { class: 'sheet-head' }, [
      node('div', {}, [
        node('div', { class: 'sheet-id', text: `${sheet.id} · ${sheet.section} · ${sheet.shiftLabel}` }),
        node('div', { class: 'point-title' }, [
          `${sheet.fromShift} → ${sheet.toShift}`,
          node('span', { class: `tag ${sheet.status === '已签回' ? 'ok' : 'warn'}`, text: sheet.status }),
        ]),
      ]),
      node('div', { class: 'point-meta', text: `生成于 ${sheet.createdAt} · 交班人 ${sheet.createdBy}` }),
    ]),
    itemRows.length
      ? node('div', { class: 'point-list' }, itemRows)
      : node('p', { class: 'clear-state', text: '交班单为空：上一轮已全部走完且没有未签回的复查。' }),
    node('div', { class: 'sign-grid' }, signCells),
    node('div', { class: 'sheet-actions' }, [
      // 接手人是下一班，交班人不能给自己签收。
      sheet.status === '待接手' && person() !== sheet.createdBy
        ? button(`${person()}现场接手`, () => acceptSheet(sheet), '')
        : null,
      sheet.status === '待接手' && person() === sheet.createdBy
        ? node('span', { class: 'tag warn', text: '等待接班人到场接手' })
        : null,
      sheet.status === '已接手'
        ? signBackButton(sheet, unresolved)
        : null,
    ]),
  ])
}

function claimOf(item) {
  // 交回/签回是结束一次领用；再次复查需要重新领用，所以这里只找还没结束的领用。
  if (item.claimId) {
    const claim = device.claims.find((entry) => entry.id === item.claimId)
    return claim && isClaimOpen(claim) ? claim : null
  }
  return device.claims.find((claim) => claim.pointCode === item.pointCode && isClaimOpen(claim))
}

function lastArrivalOf(item) {
  return device.arrivals.find(
    (arrival) => arrival.pointCode === item.pointCode && arrival.roundId === device.round.id,
  ) ?? { signedBy: '—' }
}

function lastClaimOf(item) {
  return [...device.claims]
    .filter((claim) => claim.pointCode === item.pointCode)
    .sort((a, b) => timeValue(b.claimedAt) - timeValue(a.claimedAt))[0]
}

function renderSheetItem(sheet, item) {
  const claim = claimOf(item)
  const last = lastClaimOf(item)
  const actions = []
  const ownedByMe = claim && claim.claimedBy === person() && claim.deviceId === deviceId
  const walked = device.arrivals.some(
    (arrival) => arrival.pointCode === item.pointCode && arrival.roundId === device.round.id,
  )
  // 已签回的复查不再回落到「待领用」；只有交回/未领用时才重新开放领用。
  const completed = !claim && last?.status === '已签回'
  const walkedMissed = !claim && !completed && item.kind === '未到场' && walked
  // 点一旦被领用，就以领用状态为准：交班单上的「待领用」不能盖住「已领未到」。
  const kind = claim ? '复查未完成' : completed || walkedMissed ? '已完成' : item.kind
  const label = claim ? claim.status : completed ? '复查已签回' : walkedMissed ? '已补走' : item.kind
  const recheckOpen = device.notes.some(
    (note) => note.pointCode === item.pointCode && note.requiresRecheck,
  ) && !device.claims.some(
    (entry) => entry.pointCode === item.pointCode && entry.status === '已签回',
  )

  // 交班单上的待办属于下一班：交班人只负责交出去，不替接班人领用/签收。
  const isCreator = person() === sheet.createdBy
  if (!completed && !walkedMissed && (kind === '复查待领用' || kind === '未到场') && !claim && recheckOpen && !isCreator) {
    actions.push(button('领用复查', () => claimRecheck(item), kind === '未到场' ? 'secondary' : ''))
  }
  if (ownedByMe && (claim.status === '已领用' || claim.status === '待领用')) {
    actions.push(button('打开点位', () => openClaim(claim)))
  }
  if (ownedByMe && isClaimOpen(claim)) {
    actions.push(button('现场签到到场', () => arriveClaim(claim)))
  }
  if (ownedByMe && claim.status === '已到场') {
    actions.push(button('复查签回', () => signBackClaim(claim)))
  }
  if (ownedByMe && isClaimOpen(claim)) {
    actions.push(button('交回下一班', () => returnClaim(claim), 'secondary'))
  }
  if (claim && !ownedByMe) {
    actions.push(node('span', { class: 'tag warn', text: `归 ${claim.claimedBy} 处理` }))
  }
  if (kind === '未到场' && !walked) {
    if (sheet.status === '待接手' && isCreator) {
      actions.push(node('span', { class: 'tag warn', text: '待下一班接手后补走' }))
    } else {
      actions.push(button('现场签到（补走）', () => addArrival(item.pointCode), ''))
    }
  }
  if (walkedMissed) {
    actions.push(node('span', { class: 'tag ok', text: '已补走签到' }))
  }

  const detail = claim
    ? claimProgressText(claim) + ` · 领用范围 ${claim.scopeLabel}`
    : completed
      ? `${last.claimedBy}复查已签回（${last.signedBackAt}），原到场记录仍是 ${lastArrivalOf(item).signedBy}`
      : walkedMissed
        ? '本轮已有签名到场记录，补走完成'
        : item.reason
  // 领用状态变化后，单子上的旧理由会过时；改为始终展示触发复查的现场笔记。
  const leadNote = device.notes
    .filter((note) => note.pointCode === item.pointCode && note.requiresRecheck)
    .sort((a, b) => timeValue(a.createdAt) - timeValue(b.createdAt))[0]
  const secondary = leadNote
    ? `补记：${leadNote.author}「${leadNote.text}」`
    : item.kind === '未到场' && !walkedMissed
      ? '上一班计划内没有签名到场记录'
      : ''

  return node('article', {
    class: 'point-row',
    dataset: { kind, point: item.pointCode },
    'data-testid': `sheet-item-${item.pointCode}`,
  }, [
    node('div', {}, [
      node('div', { class: 'point-title' }, [
        `${item.pointCode} ${item.pointName}`,
        node('span', {
          class: `tag ${kind === '已完成' ? 'ok' : kind === '未到场' ? 'danger' : kind === '复查未完成' ? 'warn' : ''}`,
          text: label,
        }),
      ]),
      node('div', { class: 'point-meta', text: detail }),
      secondary ? node('div', { class: 'point-meta', text: secondary }) : null,
    ]),
    node('div', { class: 'action-stack' }, actions),
  ])
}

function acceptSheet(sheet) {
  if (person() === sheet.createdBy) throw new Error('交班人不能替下一班接手，请接班人在自己手机上签收')
  const at = nowIso()
  const operation = {
    id: nextId('OP-ACCEPT'),
    deviceId,
    person: person(),
    createdAt: at,
    type: 'sheet.accept',
    payload: { sheetId: sheet.id, by: person(), at },
  }
  replaceCollections(replayOperations(collections(), [operation]))
  queue(operation)
  notify(`已接手 ${sheet.id}，接手人 ${person()}（${online ? '已在线' : '离线，联网后同步'}）`)
}

function signBackSheet(sheet) {
  if (sheet.acceptedBy && sheet.acceptedBy !== person()) throw new Error(`应交由 ${sheet.acceptedBy} 现场签回`)
  const unresolved = sheetUnresolvedItems(collections(), sheet)
  if (unresolved.length) throw new Error(`还有 ${unresolved.length} 项未完成，不能签回`)
  const at = nowIso()
  const operation = {
    id: nextId('OP-SIGNOFF'),
    deviceId,
    person: person(),
    createdAt: at,
    type: 'sheet.signback',
    payload: { sheetId: sheet.id, by: person(), at },
  }
  replaceCollections(replayOperations(collections(), [operation]))
  queue(operation)
  notify(`交班单 ${sheet.id} 已由 ${person()} 现场签回`)
}

function claimRecheck(item) {
  const sheet = currentSheet()
  if (sheet && person() === sheet.createdBy) throw new Error('交班单由交接班人领用，交班人不能替下一班领用')
  const at = nowIso()
  const claim = {
    id: nextId('CLAIM'),
    section: device.section,
    pointCode: item.pointCode,
    sheetId: sheet?.id ?? '',
    claimedBy: person(),
    deviceId,
    claimedAt: at,
    status: '已领用',
    scopeId: `SCOPE-${nextId('BD')}`,
    scopeLabel: `${device.section}复查：${item.pointCode}${sheet ? `（交班单 ${sheet.id}）` : '（补访点）'}`,
  }
  const operation = {
    id: nextId('OP-CLAIM'),
    deviceId,
    person: person(),
    createdAt: at,
    type: 'claim.create',
    payload: { claim },
  }
  replaceCollections(replayOperations(collections(), [operation]))
  queue(operation)
  notify(`已领 ${item.pointCode} 复查，归 ${person()} 这台手机；未签回前不会消失`)
}

function updateClaim(claim, status, extra, opType) {
  if (!canActOnClaim(claim, person(), deviceId)) {
    throw new Error('只能在领用人和领用手机上操作这次复查')
  }
  const updated = { ...claim, status, ...extra }
  const operation = {
    id: nextId('OP-CLAIM'),
    deviceId,
    person: person(),
    createdAt: nowIso(),
    type: opType,
    payload: { claim: updated },
  }
  replaceCollections(replayOperations(collections(), [operation]))
  queue(operation)
}

function openClaim(claim) {
  updateClaim(claim, '已打开', { openedAt: nowIso() }, 'claim.open')
  notify(`${claim.pointCode} 已在手机上打开；打开不等于到场，仍显示“复查未完成”`)
}

function arriveClaim(claim) {
  const minute = minutesSinceStart()
  updateClaim(
    claim,
    '已到场',
    {
      arrivedAt: nowIso(),
      arrivalMinute: minute,
    },
    'claim.arrive',
  )
  notify(`${claim.pointCode} 现场签到：到场分钟 ${minute}（${formatArrivalMinute(minute)}），签名归 ${person()}，不改原到场记录`)
}

function signBackClaim(claim) {
  updateClaim(
    claim,
    '已签回',
    { signedBackAt: nowIso(), resultNote: `${person()}现场复查完成` },
    'claim.signback',
  )
  notify(`${claim.pointCode} 复查已签回（${person()}）`)
}

function returnClaim(claim) {
  updateClaim(claim, '已交回', { signedBackAt: nowIso() }, 'claim.return')
  notify(`${claim.pointCode} 已交回下一班，复查会重新出现在待领用清单里`)
}

function addArrival(pointCode) {
  if (device.round.status === '已结清') {
    // 结清之后再补走，属于下一轮的工作：落到当前交班单所在的班次里，不篡改已结清的上一轮。
    const sheet = currentSheet()
    if (!sheet) throw new Error('上一轮已结清，请先让交班人开新一轮交班单')
  }
  const minute = minutesSinceStart()
  const arrival = {
    id: nextId('ARR-BD'),
    section: device.section,
    pointCode,
    roundId: device.round.id,
    arrivalMinute: minute,
    signedBy: person(),
    signedAt: nowIso(),
    deviceId,
  }
  const operation = {
    id: nextId('OP-ARRIVAL'),
    deviceId,
    person: person(),
    createdAt: arrival.signedAt,
    type: 'arrival.add',
    payload: { arrival },
  }
  replaceCollections(replayOperations(collections(), [operation]))
  queue(operation)
  notify(`${pointCode} 已由 ${person()} 补走签到，到场分钟 ${minute}（${formatArrivalMinute(minute)}）`)
}

/* ------------------------------ 三、查询 ------------------------------ */

function renderQuery() {
  const panel = $('query-panel')
  if (!lastQuery) {
    panel.replaceChildren(node('p', { class: 'clear-state', text: online ? '输入点位与巡查员后查询。' : '当前离线：恢复联网并同步后，两部手机可以查到同一份交接数据。' }))
    return
  }
  const result = lastQuery
  const arrival = result.originalArrival
  const blocks = [
    node('h3', { text: `1. 原到场分钟 · ${result.anchorPointCode}` }),
    arrival
      ? node('div', { class: 'kv' }, [
          node('dt', { text: '到场分钟' }),
          node('dd', {}, [
            node('strong', { text: `${arrival.arrivalMinute}（${formatArrivalMinute(arrival.arrivalMinute)}）` }),
          ]),
          node('dt', { text: '签名人' }),
          node('dd', { text: arrival.signedBy }),
          node('dt', { text: '签名时间' }),
          node('dd', { text: `${arrival.signedAt} · 设备 ${arrival.deviceId}` }),
          node('dt', { text: '记录 ID' }),
          node('dd', { text: arrival.id }),
        ])
      : node('p', { class: 'clear-state', text: '本轮该点没有签名到场记录。' }),

    node('h3', { text: `2. 积水笔记 · ${result.anchorPointCode}` }),
    result.notes.length
      ? node('div', { class: 'kv' }, result.notes.flatMap((note) => [
          node('dt', { text: note.author }),
          node('dd', { text: `${note.text}（${note.offlineCreated ? '离线补记' : '联网'} · ${note.createdAt}）` }),
        ]))
      : node('p', { class: 'clear-state', text: '该点没有笔记。' }),

    node('h3', { text: `3. ${lastQueryInspector()} 的领用范围` }),
    result.claimsOfInspector.length
      ? node('div', { class: 'kv' }, result.claimsOfInspector.flatMap((claim) => [
          node('dt', { text: claim.pointCode }),
          node('dd', {
            text: `${claim.scopeLabel} · ${claimProgressText(claim)} · 状态「${claim.status}」` +
              (claim.arrivalMinute ? ` · 到场分钟 ${claim.arrivalMinute}` : ''),
          }),
        ]))
      : node('p', { class: 'clear-state', text: '没有查到领用记录。' }),

    node('h3', { text: '4. 仍待走的点' }),
    result.pending.length
      ? node('div', { class: 'point-list' }, result.pending.map((item) =>
          node('article', { class: 'point-row', dataset: { kind: item.kind } }, [
            node('div', {}, [
              node('div', { class: 'point-title' }, [
                `${item.pointCode} ${item.pointName}`,
                node('span', { class: 'tag warn', text: item.kind }),
              ]),
              node('div', { class: 'point-meta', text: item.reason }),
            ]),
            node('div', { class: 'point-meta', text: item.owner ? `归 ${item.owner}` : '待下一班领用' }),
          ]),
        ))
      : node('p', { class: 'clear-state', text: '没有仍待走的点。' }),
  ]
  panel.replaceChildren(...blocks)
}

function lastQueryInspector() {
  return lastQuery?.inspector ?? '乙'
}

function runQuery() {
  const anchorPointCode = $('query-point').value.trim().toUpperCase()
  const inspector = $('query-inspector').value.trim()
  if (!anchorPointCode || !inspector) throw new Error('请填写点位和巡查员')
  if (!online) throw new Error('当前离线，请先恢复联网并同步，再查另一台手机的数据')
  syncNow()
  lastQuery = {
    ...buildQuery(collections(), { anchorPointCode, inspector }),
    inspector,
  }
  notify(`已在线查询 ${device.section} ${anchorPointCode} / ${inspector}`)
}

/* ------------------------------ 四、同步记录 ------------------------------ */

function renderSync() {
  const panel = $('sync-panel')
  const ops = device.outbox
  const body = ops.length
    ? node('div', { class: 'point-list' }, ops.map((operation) =>
        node('article', { class: 'point-row' }, [
          node('div', {}, [
            node('div', { class: 'point-title', text: operation.type }),
            node('div', { class: 'point-meta', text: `${operation.person} · ${operation.createdAt} · ${operation.id}` }),
          ]),
          node('div', { class: 'tag warn', text: '待同步' }),
        ]),
      ))
    : node('p', { class: 'clear-state', text: `${person()}手机没有待推送的离线操作。` })
  panel.replaceChildren(
    body,
    node('div', { class: 'point-meta', text: device.lastSyncAt ? `上次同步：${device.lastSyncAt}` : '尚未同步过' }),
    node('div', { class: 'sync-log', text: logLines.join('\n') }),
  )
}

/* ------------------------------ 交互绑定 ------------------------------ */

$('device-select').addEventListener('change', (event) => {
  deviceId = event.target.value
  try {
    localStorage.setItem(DEVICE_KEY, deviceId)
  } catch {
    /* ignore */
  }
  device = loadDevice(deviceId)
  lastQuery = null
  logLines = []
  online = false
  setOnline(false)
  notify(`已切换到${person()}的手机本地数据（${device.outbox.length} 条待同步）`)
  renderAll()
})

$('toggle-net').addEventListener('click', () => {
  if (!online) {
    setOnline(true)
    syncNow()
    notify('已恢复联网：离线操作已推送，并拉取同步中心最新交接数据')
  } else {
    setOnline(false)
    notify('已断开网络：接下来记录的操作只存本机，联网后再同步')
  }
})

$('reset-demo').addEventListener('click', () => {
  if (!window.confirm('清掉本机的北堤交班演示数据，回到初始场景？')) return
  for (const id of ['jia', 'yi']) {
    try {
      localStorage.removeItem(STATE_KEY(id))
    } catch {
      /* ignore */
    }
  }
  try {
    localStorage.removeItem(HUB_KEY)
  } catch {
    /* ignore */
  }
  device = loadDevice(deviceId)
  lastQuery = null
  logLines = []
  online = false
  setOnline(false)
  notify('已回到北堤交班演示初始场景')
  renderAll()
})

$('query').addEventListener('click', () => {
  try {
    runQuery()
  } catch (error) {
    notify(error.message, true)
  }
  renderAll()
})

setOnline(false)
renderAll()
notify(`当前是${person()}的手机；先记录，再恢复联网同步。`)

// 交班单页面同样要能离线重开：首次在线打开后由 service worker 缓存。
if ('serviceWorker' in navigator) {
  navigator.serviceWorker
    .register('./sw.js')
    .catch(() => notify('离线启动未就绪，请联网重开一次', true))
}
