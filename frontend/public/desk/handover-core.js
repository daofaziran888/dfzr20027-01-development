/**
 * 北堤按河段交接的纯业务逻辑（供移动端页面与工作台共用，单一实现）。
 *
 * - 到场记录（arrival）是上一班真正走到点位、签过名的凭据，签名人和到场分钟不可改；
 * - 笔记（note）是离线补记的观察，只记作者，永远不生成或改写签名；
 * - 复查领用（claim）属于领用人和领用设备，领用后只有「到场 / 签回」才能结束；
 * - 交班单（sheet）只承接确实还需要到场的工作，已经走完的点留在上一轮里结清。
 */

export const CLAIM_RANK = { 待领用: 0, 已领用: 1, 已打开: 2, 已到场: 3, 已签回: 4, 已交回: 4 }

// 在办 = 已领、打开、到场；交回是交班动作，这次领用结束，但点本身仍没复查过。
export function isClaimOpen(claim) {
  return claim.status === '已领用' || claim.status === '已打开' || claim.status === '已到场'
}

export function isClaimDone(claim) {
  return claim.status === '已签回'
}

/** 谁能在现场操作这次领用：只有领用人本人在领用那台手机上。 */
export function canActOnClaim(claim, person, deviceId) {
  if (!claim) return false
  return claim.claimedBy === person && claim.deviceId === deviceId
}

/**
 * 领用状态写成一句话。打开点位（已打开）不等于到场：
 * 只有现场签到留下的到场记录才算走过，签到后仍要签回才结束。
 */
export function claimProgressText(claim) {
  switch (claim.status) {
    case '待领用':
      return `${claim.claimedBy}已列入领用范围，复查尚未领用`
    case '已领用':
      return `${claim.claimedBy}已领用复查，尚未到现场（只领用不等于到场）`
    case '已打开':
      return `${claim.claimedBy}已在手机上打开点位，尚无人到现场`
    case '已到场':
      return `${claim.claimedBy}已到现场签字，尚未签回`
    case '已交回':
      return `${claim.claimedBy}已交回，复查退回下一班待领用`
    case '已签回':
      return `${claim.claimedBy}已签回复查`
    default:
      return claim.status
  }
}

/** 自班次开始（默认 20:00）起算的分钟数换算成钟点，例如 407 → 02:47。 */
export function formatArrivalMinute(minute, shiftStartMinute = 20 * 60) {
  const total = ((Math.floor(shiftStartMinute + minute) % 1440) + 1440) % 1440
  const hh = String(Math.floor(total / 60)).padStart(2, '0')
  const mm = String(total % 60).padStart(2, '0')
  return `${hh}:${mm}`
}

export function pointName(collections, code) {
  return collections.points.find((point) => point.code === code)?.name ?? code
}

function byPointAndRound(arrivals, pointCode, roundId) {
  return arrivals.find((arrival) => arrival.pointCode === pointCode && arrival.roundId === roundId)
}

function sortedPoints(collections, codes) {
  return collections.points
    .filter((point) => codes.includes(point.code))
    .sort((a, b) => a.order - b.order)
}

/**
 * 找出仍然需要人到现场的点。
 *
 * - 上一轮已签名到场的点视为「实际走过」，不再作为新任务；
 * - 领用后还没签回的复查始终留在领用人名下（哪怕交班人已经结清上一轮）；
 * - 只有笔记、还没人领用的复查才作为待领用工作交给下一班；
 * - 计划内却没到场的点必须交下一班补走。
 */
export function derivePending(collections) {
  const { round, arrivals, claims, notes } = collections
  const codes = new Set(round.plannedPointCodes)
  for (const claim of claims) codes.add(claim.pointCode)
  for (const note of notes) if (note.requiresRecheck) codes.add(note.pointCode)

  const result = []
  for (const point of sortedPoints(collections, [...codes])) {
    const arrival = byPointAndRound(arrivals, point.code, round.id)
    const pointClaims = claims
      .filter((claim) => claim.pointCode === point.code)
      .sort((a, b) => CLAIM_RANK[b.status] - CLAIM_RANK[a.status] || timeValue(a.claimedAt) - timeValue(b.claimedAt))
    const signedBack = pointClaims.some((claim) => claim.status === '已签回')
    const open = pointClaims.find(isClaimOpen)
    const recheckNote = notes.find((note) => note.pointCode === point.code && note.requiresRecheck)

    if (open) {
      result.push({
        pointCode: point.code,
        pointName: point.name,
        kind: '复查未完成',
        reason: claimProgressText(open),
        owner: open.claimedBy,
        claimId: open.id,
        claimStatus: open.status,
      })
      continue
    }
    if (!arrival) {
      const planned = round.plannedPointCodes.includes(point.code)
      result.push({
        pointCode: point.code,
        pointName: point.name,
        kind: '未到场',
        reason: planned
          ? '上一班计划内未到场，需要下一班补走'
          : '只有复查笔记，没有到场签名，需要下一班补走',
      })
      continue
    }
    if (recheckNote && !signedBack) {
      result.push({
        pointCode: point.code,
        pointName: point.name,
        kind: '复查待领用',
        reason: `有${recheckNote.author}的复查笔记，尚未领用`,
      })
    }
  }
  return result
}

/** 上一班这一轮怎么结：实际走到过、签过名的点结清；没走到的点、没签回的复查进交班单。 */
export function settlePreviousRound(collections, options) {
  const visited = collections.arrivals.filter((arrival) => arrival.roundId === collections.round.id)
  const visitedCodes = new Set(visited.map((arrival) => arrival.pointCode))
  const missed = sortedPoints(collections, collections.round.plannedPointCodes).filter(
    (point) => !visitedCodes.has(point.code),
  )
  const items = derivePending(collections).map((item) => ({
    pointCode: item.pointCode,
    pointName: item.pointName,
    kind: item.kind,
    reason: item.reason,
    owner: item.owner,
    claimId: item.claimId,
  }))
  return { settledAt: options.settledAt, settledBy: options.settledBy, visited, missed, items }
}

/** 生成给下一班的交班单；只列确实还需要到场的点。 */
export function buildHandoverSheet(collections, options) {
  const settlement = settlePreviousRound(collections, {
    settledAt: options.createdAt,
    settledBy: options.createdBy,
  })
  return {
    id: options.id,
    section: collections.section,
    shiftLabel: collections.round.shiftLabel,
    fromShift: options.fromShift,
    toShift: options.toShift,
    createdAt: options.createdAt,
    createdBy: options.createdBy,
    status: '待接手',
    items: settlement.items,
    settledRoundId: collections.round.id,
  }
}

/**
 * 交班单上还有没有未完成项；有则不能签回。
 * 除了单子上列的项，还会带上「发单之后才被领用」的复查：
 * 乙离线领用、甲先结清时，单子里没有这一行，但活确实还在乙手上，不能漏掉。
 */
export function sheetUnresolvedItems(collections, sheet) {
  const roundId = sheet.settledRoundId ?? collections.round.id
  const listed = sheet.items.map((item) => item.pointCode)
  const lateClaims = collections.claims
    .filter((claim) => isClaimOpen(claim) && !listed.includes(claim.pointCode))
    .map((claim) => ({
      pointCode: claim.pointCode,
      pointName: pointName(collections, claim.pointCode),
      kind: '复查未完成',
      reason: claimProgressText(claim),
      owner: claim.claimedBy,
      claimId: claim.id,
    }))
  return [...sheet.items.filter((item) => {
    if (item.kind === '未到场') {
      // 计划内漏走：本轮有签名到场（谁签的都可以）即视为补走完成。
      return !byPointAndRound(collections.arrivals, item.pointCode, roundId)
    }
    const claims = collections.claims.filter((claim) => claim.pointCode === item.pointCode)
    // 乙已领未到 / 到场未签回：都还在办，不能算完成。
    if (claims.some(isClaimOpen)) return true
    // 复查类：必须有本轮一次「已签回」的领用；交回只是换人，不算完成。
    return !claims.some(isClaimDone)
  }), ...lateClaims]
}

/**
 * 两个手机联网后对同一河段做查询：原到场分钟、积水笔记、
 * 乙的领用范围、仍待走的点，四类信息一次拿全。
 */
export function buildQuery(collections, options = {}) {
  const anchorPointCode = options.anchorPointCode ?? 'P17'
  const inspector = options.inspector ?? '乙'
  const originalArrival =
    collections.arrivals
      .filter((arrival) => arrival.pointCode === anchorPointCode && arrival.roundId === collections.round.id)
      .sort((a, b) => a.arrivalMinute - b.arrivalMinute)[0] ?? null
  return {
    section: collections.section,
    round: collections.round,
    anchorPointCode,
    originalArrival,
    notes: collections.notes.filter((note) => note.pointCode === anchorPointCode),
    claimsOfInspector: collections.claims.filter((claim) => claim.claimedBy === inspector),
    pending: derivePending(collections),
    sheets: collections.sheets,
  }
}

/* ------------------------------ 合并 / 同步 ------------------------------ */

// 时间戳可能来自不同手机（本地时区 +08:00 与 UTC Z），比较必须按真实时刻，
// 不能按字符串字典序，否则先后顺序会被时区写法带偏。
function timeValue(value) {
  const parsed = Date.parse(value ?? '')
  return Number.isNaN(parsed) ? -Infinity : parsed
}

export function laterOf(a, b) {
  if (!a) return b
  if (!b) return a
  return timeValue(a) >= timeValue(b) ? a : b
}

export function earlierOf(a, b) {
  if (!a) return b
  if (!b) return a
  return timeValue(a) <= timeValue(b) ? a : b
}

function mergeArrivals(local, remote) {
  const result = [...local]
  for (const record of remote) {
    const found = result.findIndex((entry) => entry.id === record.id)
    if (found < 0) {
      result.push(record)
      continue
    }
    // 到场记录一旦签名就不可被后来者改写：保留更早的那份原始签名。
    const kept = result[found]
    result[found] = earlierOf(kept.signedAt, record.signedAt) === record.signedAt ? { ...record } : kept
  }
  return result
}

function mergeNotes(local, remote) {
  const result = [...local]
  for (const record of remote) {
    if (result.some((entry) => entry.id === record.id)) continue
    result.push(record)
  }
  return result
}

function mergeClaims(local, remote) {
  const result = [...local]
  for (const record of remote) {
    const index = result.findIndex((entry) => entry.id === record.id)
    if (index < 0) {
      result.push(record)
      continue
    }
    result[index] = mergeClaim(result[index], record)
  }
  return result
}

/**
 * 同一领用在两台设备上的合并：完成度取更高的一边，
 * 但领用人 / 领用设备 / 领用范围永远属于最初领用的人，后来者不能抢归属。
 */
export function mergeClaim(a, b) {
  const strongest = CLAIM_RANK[a.status] >= CLAIM_RANK[b.status] ? a : b
  const claimed = earlierOf(a.claimedAt, b.claimedAt) === b.claimedAt ? b : a
  return {
    ...strongest,
    claimedBy: claimed.claimedBy,
    deviceId: claimed.deviceId,
    claimedAt: earlierOf(a.claimedAt, b.claimedAt) ?? a.claimedAt,
    scopeId: claimed.scopeId,
    scopeLabel: claimed.scopeLabel,
    openedAt: earlierOf(a.openedAt, b.openedAt),
    arrivedAt: earlierOf(a.arrivedAt, b.arrivedAt),
    signedBackAt: earlierOf(a.signedBackAt, b.signedBackAt),
    resultNote: strongest.resultNote ?? a.resultNote ?? b.resultNote,
  }
}

function mergeSheetItems(a, b) {
  const result = [...a]
  for (const item of b) {
    if (result.some((entry) => entry.pointCode === item.pointCode && entry.kind === item.kind)) continue
    result.push(item)
  }
  return result
}

const SHEET_RANK = { 待接手: 1, 已接手: 2, 已签回: 3 }

function earliestText(a, b) {
  return earlierOf(a, b)
}

function mergeSheets(local, remote) {
  const result = [...local]
  for (const record of remote) {
    const index = result.findIndex((entry) => entry.id === record.id)
    if (index < 0) {
      result.push(record)
      continue
    }
    const kept = result[index]
    const strongest = SHEET_RANK[kept.status] >= SHEET_RANK[record.status] ? kept : record
    result[index] = {
      ...strongest,
      items: mergeSheetItems(kept.items, record.items),
      settledRoundId: kept.settledRoundId ?? record.settledRoundId,
      acceptedBy: kept.acceptedBy ?? record.acceptedBy,
      acceptedAt: earliestText(kept.acceptedAt, record.acceptedAt),
      signedBackBy: kept.signedBackBy ?? record.signedBackBy,
      signedBackAt: earliestText(kept.signedBackAt, record.signedBackAt),
    }
  }
  return result
}

function mergeRound(a, b) {
  if (a.status === '已结清') {
    return { ...a, settledAt: earliestText(a.settledAt, b.settledAt), settledBy: a.settledBy ?? b.settledBy }
  }
  if (b.status === '已结清') return { ...b }
  return a
}

export function mergeCollections(local, remote) {
  return {
    section: local.section || remote.section,
    points: local.points.length ? local.points : remote.points,
    round: mergeRound(local.round, remote.round),
    arrivals: mergeArrivals(local.arrivals, remote.arrivals),
    notes: mergeNotes(local.notes, remote.notes),
    claims: mergeClaims(local.claims, remote.claims),
    sheets: mergeSheets(local.sheets, remote.sheets),
  }
}

function applySheetStatus(collections, sheetId, change) {
  return {
    ...collections,
    sheets: collections.sheets.map((sheet) =>
      sheet.id === sheetId ? mergeSheets([sheet], [{ ...sheet, ...change }])[0] : sheet,
    ),
  }
}

/** 幂等应用一条离线操作；同一 op id 重复推送不会产生重复记录。 */
export function applyOperation(collections, operation) {
  switch (operation.type) {
    case 'note.add':
      return { ...collections, notes: mergeNotes(collections.notes, [operation.payload.note]) }
    case 'claim.create':
    case 'claim.open':
    case 'claim.arrive':
    case 'claim.signback':
    case 'claim.return':
      return { ...collections, claims: mergeClaims(collections.claims, [operation.payload.claim]) }
    case 'arrival.add':
      return { ...collections, arrivals: mergeArrivals(collections.arrivals, [operation.payload.arrival]) }
    case 'round.settle':
      return {
        ...collections,
        round: {
          ...collections.round,
          status: '已结清',
          settledAt: operation.payload.settlement.settledAt,
          settledBy: operation.payload.settlement.settledBy,
        },
        sheets: mergeSheets(collections.sheets, [operation.payload.sheet]),
      }
    case 'sheet.accept':
      return applySheetStatus(collections, operation.payload.sheetId, {
        status: '已接手',
        acceptedBy: operation.payload.by,
        acceptedAt: operation.payload.at,
      })
    case 'sheet.signback':
      return applySheetStatus(collections, operation.payload.sheetId, {
        status: '已签回',
        signedBackBy: operation.payload.by,
        signedBackAt: operation.payload.at,
      })
    default:
      return collections
  }
}

/** 按时间顺序回放一串操作，得到同步中心状态。 */
export function replayOperations(base, operations) {
  const sorted = [...operations].sort((a, b) => timeValue(a.createdAt) - timeValue(b.createdAt) || a.id.localeCompare(b.id))
  const seen = new Set()
  let state = base
  for (const operation of sorted) {
    if (seen.has(operation.id)) continue
    seen.add(operation.id)
    state = applyOperation(state, operation)
  }
  return state
}


/* ------------------------------ 示例场景 ------------------------------ */

export const SAMPLE_SECTION = '北堤'

export function samplePoints() {
  return [
    { code: 'P15', name: '北堤桩号 15+200', order: 1 },
    { code: 'P16', name: '北堤桩号 16+400（涵闸）', order: 2 },
    { code: 'P17', name: '北堤桩号 17+100（险工段）', order: 3 },
    { code: 'P18', name: '北堤桩号 18+300（砂石备料点）', order: 4 },
  ]
}

/**
 * 同步中心的初始快照：上一班实际走完 P15/P17/P18，P16 计划内漏走；
 * 昨晚交班单把 P17 留作复查。甲、乙的离线补记/领用只存在各自手机上。
 */
export function createSampleCollections() {
  const round = {
    id: 'ROUND-BD-1207N',
    section: SAMPLE_SECTION,
    shiftLabel: '2026-12-07 夜班 20:00 — 12-08 08:00',
    startAt: '2026-12-07T20:00:00+08:00',
    plannedPointCodes: ['P15', 'P16', 'P17', 'P18'],
    status: '进行中',
  }
  return {
    section: SAMPLE_SECTION,
    points: samplePoints(),
    round,
    arrivals: [
      {
        id: 'ARR-BD-P15-1207N',
        section: SAMPLE_SECTION,
        pointCode: 'P15',
        roundId: round.id,
        arrivalMinute: 95,
        signedBy: '王强',
        signedAt: '2026-12-07T21:35:00+08:00',
        deviceId: 'patrol-phone-01',
      },
      {
        id: 'ARR-BD-P17-1207N',
        section: SAMPLE_SECTION,
        pointCode: 'P17',
        roundId: round.id,
        arrivalMinute: 407,
        signedBy: '王强',
        signedAt: '2026-12-08T02:47:00+08:00',
        deviceId: 'patrol-phone-01',
      },
      {
        id: 'ARR-BD-P18-1207N',
        section: SAMPLE_SECTION,
        pointCode: 'P18',
        roundId: round.id,
        arrivalMinute: 210,
        signedBy: '王强',
        signedAt: '2026-12-07T23:30:00+08:00',
        deviceId: 'patrol-phone-01',
      },
    ],
    notes: [],
    claims: [],
    sheets: [
      {
        id: 'HS-BD-1207-LAST',
        section: SAMPLE_SECTION,
        shiftLabel: round.shiftLabel,
        fromShift: '2026-12-06 夜班',
        toShift: '2026-12-07 夜班',
        createdAt: '2026-12-07T19:40:00+08:00',
        createdBy: '上一班交班人',
        status: '已接手',
        items: [
          {
            pointCode: 'P17',
            pointName: '北堤桩号 17+100（险工段）',
            kind: '复查待领用',
            reason: '甲前夜补记堤脚积水，退水后复查',
          },
        ],
        settledRoundId: 'ROUND-BD-1206N',
      },
    ],
  }
}

/** 新设备首次离线打开时的本地底稿：复制同步中心快照，再叠加本机离线操作。 */
export function createDeviceSeed(hub, deviceId, person) {
  const state = {
    ...JSON.parse(JSON.stringify(hub)),
    deviceId,
    person,
    outbox: [],
    lastSyncAt: null,
  }
  if (deviceId === 'jia') {
    // 甲离线补记 P17 积水：只是笔记，不产生到场签名。
    const note = {
      id: 'NOTE-JIA-P17-001',
      section: SAMPLE_SECTION,
      pointCode: 'P17',
      text: 'P17 桩号 17+100 堤脚积水约 5cm，退水后需复查。',
      author: '甲',
      deviceId: 'jia',
      createdAt: '2026-12-08T03:05:00+08:00',
      offlineCreated: true,
      attachedArrivalId: 'ARR-BD-P17-1207N',
      requiresRecheck: true,
    }
    state.notes = mergeNotes(state.notes, [note])
    state.outbox.push({
      id: 'OP-JIA-NOTE-P17-001',
      deviceId: 'jia',
      person: '甲',
      createdAt: note.createdAt,
      type: 'note.add',
      payload: { note },
    })
  }
  if (deviceId === 'yi') {
    // 乙沿昨晚交班单领了 P17 复查，只到「已领用」，还没走到现场。
    const claim = {
      id: 'CLAIM-YI-P17-001',
      section: SAMPLE_SECTION,
      pointCode: 'P17',
      sheetId: 'HS-BD-1207-LAST',
      claimedBy: '乙',
      deviceId: 'yi',
      claimedAt: '2026-12-08T03:10:00+08:00',
      status: '已领用',
      scopeId: 'SCOPE-YI-1208-BD',
      scopeLabel: '北堤复查：P17（沿昨晚交班单）',
    }
    state.claims = mergeClaims(state.claims, [claim])
    state.outbox.push({
      id: 'OP-YI-CLAIM-P17-001',
      deviceId: 'yi',
      person: '乙',
      createdAt: claim.claimedAt,
      type: 'claim.create',
      payload: { claim },
    })
  }
  return state
}
