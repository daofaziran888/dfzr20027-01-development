/**
 * 北堤交班单 — 关键交接规则测试
 * 直接测试手机端页面与工作台共用的 public/desk/handover-core.js。
 */
import { describe, expect, it } from 'vitest'
// @ts-expect-error 该核心模块是给移动端直接加载的原生 JS，没有单独的类型声明
import * as handover from '../public/desk/handover-core.js'

const { createSampleCollections, createDeviceSeed, replayOperations, buildHandoverSheet, settlePreviousRound, derivePending, sheetUnresolvedItems, buildQuery, applyOperation, mergeClaim, mergeCollections, formatArrivalMinute } = handover

function initial() {
  const hub = createSampleCollections()
  const jia = createDeviceSeed(hub, 'jia', '甲')
  const yi = createDeviceSeed(hub, 'yi', '乙')
  return { hub, jia, yi }
}

function syncedHub() {
  const { hub, jia, yi } = initial()
  return replayOperations(replayOperations(hub, jia.outbox), yi.outbox)
}

describe('北堤交班 — 上一轮结清', () => {
  it('只结清真正签名到场的点，漏走的点留给下一班', () => {
    const collections = syncedHub()
    const settlement = settlePreviousRound(collections, { settledAt: '2026-12-08T05:00:00+08:00', settledBy: '甲' })
    expect(settlement.visited.map((a: { pointCode: string }) => a.pointCode)).toEqual(['P15', 'P17', 'P18'])
    expect(settlement.missed.map((p: { code: string }) => p.code)).toEqual(['P16'])
  })

  it('交班单只承接仍待到场的工作，不重复收走已走过的点', () => {
    const collections = syncedHub()
    const sheet = buildHandoverSheet(collections, {
      id: 'HS-NEW', createdAt: '2026-12-08T05:00:00+08:00', createdBy: '甲',
      fromShift: '夜班', toShift: '下一班',
    })
    expect(sheet.items.map((item: { pointCode: string }) => item.pointCode)).toEqual(['P16', 'P17'])
    expect(sheet.items.some((item: { pointCode: string }) => item.pointCode === 'P15')).toBe(false)
    expect(sheet.items.some((item: { pointCode: string }) => item.pointCode === 'P18')).toBe(false)
  })

  it('到场分钟按班次起点换算钟点', () => {
    expect(formatArrivalMinute(407)).toBe('02:47')
  })
})

describe('北堤交班 — 离线补记与领用', () => {
  it('甲的离线积水笔记不生成到场签名，原到场人仍是上一班', () => {
    const collections = syncedHub()
    const p17 = collections.arrivals.find((a: { pointCode: string }) => a.pointCode === 'P17')
    expect(p17.signedBy).toBe('王强')
    expect(p17.arrivalMinute).toBe(407)
    const notes = collections.notes.filter((n: { pointCode: string }) => n.pointCode === 'P17')
    expect(notes).toHaveLength(1)
    expect(notes[0].author).toBe('甲')
    expect(notes[0].offlineCreated).toBe(true)
  })

  it('乙只是打开点位时，仍算未完成，且不会从待办里消失', () => {
    const collections = syncedHub()
    const claim = collections.claims.find((c: { id: string }) => c.id === 'CLAIM-YI-P17-001')
    const opened = { ...claim, status: '已打开', openedAt: '2026-12-08T05:10:00+08:00' }
    const next = applyOperation(collections, {
      id: 'OP-OPEN', deviceId: 'yi', person: '乙', createdAt: opened.openedAt,
      type: 'claim.open', payload: { claim: opened },
    })
    const pendingP17 = derivePending(next).find((item: { pointCode: string }) => item.pointCode === 'P17')
    expect(pendingP17.kind).toBe('复查未完成')
    expect(pendingP17.owner).toBe('乙')
    expect(pendingP17.claimStatus).toBe('已打开')
  })

  it('乙到场并签回后，复查才离开待办；原到场记录不被改写', () => {
    const collections = syncedHub()
    const claim = collections.claims.find((c: { id: string }) => c.id === 'CLAIM-YI-P17-001')
    const arrived = { ...claim, status: '已到场', arrivedAt: '2026-12-08T05:30:00+08:00', arrivalMinute: 570 }
    const withArrival = applyOperation(collections, {
      id: 'OP-AR', deviceId: 'yi', person: '乙', createdAt: arrived.arrivedAt,
      type: 'claim.arrive', payload: { claim: arrived },
    })
    const signed = { ...arrived, status: '已签回', signedBackAt: '2026-12-08T05:35:00+08:00' }
    const done = applyOperation(withArrival, {
      id: 'OP-SB', deviceId: 'yi', person: '乙', createdAt: signed.signedBackAt,
      type: 'claim.signback', payload: { claim: signed },
    })
    expect(derivePending(done).some((item: { pointCode: string }) => item.pointCode === 'P17')).toBe(false)
    const original = done.arrivals.find((a: { pointCode: string }) => a.pointCode === 'P17')
    expect(original.signedBy).toBe('王强')
    expect(original.arrivalMinute).toBe(407)
  })

  it('后到的签回不能抢走乙的领用归属', () => {
    const collections = syncedHub()
    const claim = collections.claims.find((c: { id: string }) => c.id === 'CLAIM-YI-P17-001')
    const signedByYi = { ...claim, status: '已签回', signedBackAt: '2026-12-08T05:35:00+08:00' }
    const fakeJia = { ...claim, claimedBy: '甲', deviceId: 'jia', claimedAt: '2026-12-08T05:40:00+08:00', status: '已签回' }
    const merged = mergeClaim(signedByYi, fakeJia)
    expect(merged.claimedBy).toBe('乙')
    expect(merged.deviceId).toBe('yi')
    expect(merged.scopeLabel).toContain('P17')
  })
})

describe('北堤交班 — 签回条件与两机查询', () => {
  it('乙已领未到或已到未签回时，交班单不能签回', () => {
    const collections = syncedHub()
    const settlement = settlePreviousRound(collections, { settledAt: '2026-12-08T05:00:00+08:00', settledBy: '甲' })
    const sheet = buildHandoverSheet(collections, {
      id: 'HS-NEW', createdAt: '2026-12-08T05:00:00+08:00', createdBy: '甲',
      fromShift: '夜班', toShift: '下一班',
    })
    const withSettle = applyOperation(collections, {
      id: 'OP-S', deviceId: 'jia', person: '甲', createdAt: settlement.settledAt,
      type: 'round.settle', payload: { sheet, settlement },
    })
    const unresolved = sheetUnresolvedItems(withSettle, sheet)
    expect(unresolved.map((item: { pointCode: string }) => item.pointCode)).toEqual(['P16', 'P17'])
  })

  it('两台手机同步后查询结果一致：原到场分钟、积水笔记、乙的领用范围、待走点', () => {
    const collections = syncedHub()
    const query = buildQuery(collections, { anchorPointCode: 'P17', inspector: '乙' })
    expect(query.originalArrival.arrivalMinute).toBe(407)
    expect(query.notes[0].text).toContain('积水')
    expect(query.claimsOfInspector[0].scopeLabel).toContain('P17')
    expect(query.claimsOfInspector[0].status).toBe('已领用')
    expect(query.pending.map((item: { pointCode: string }) => item.pointCode)).toEqual(['P16', 'P17'])
  })

  it('同一离线操作重复推送不会产生重复记录', () => {
    const collections = syncedHub()
    const op = { id: 'OP-DUP', deviceId: 'jia', person: '甲', createdAt: '2026-12-08T03:05:00+08:00', type: 'note.add', payload: { note: collections.notes[0] } }
    const once = replayOperations(collections, [op, op])
    expect(once.notes).toHaveLength(collections.notes.length)
  })

  it('乙离线只打开点位，换班后联网不会从手机上消失', () => {
    const collections = syncedHub()
    const claim = collections.claims.find((c: { id: string }) => c.id === 'CLAIM-YI-P17-001')
    const opened = { ...claim, status: '已打开', openedAt: '2026-12-08T05:10:00+08:00' }
    const afterOpen = applyOperation(collections, {
      id: 'OP-OPEN', deviceId: 'yi', person: '乙', createdAt: opened.openedAt,
      type: 'claim.open', payload: { claim: opened },
    })
    const settlement = settlePreviousRound(afterOpen, { settledAt: '2026-12-08T05:20:00+08:00', settledBy: '甲' })
    const sheet = buildHandoverSheet(afterOpen, {
      id: 'HS-NEW', createdAt: settlement.settledAt, createdBy: '甲',
      fromShift: '夜班', toShift: '下一班',
    })
    const withSettle = applyOperation(afterOpen, {
      id: 'OP-S', deviceId: 'jia', person: '甲', createdAt: settlement.settledAt,
      type: 'round.settle', payload: { sheet, settlement },
    })
    // 乙后再联网合并：领用仍归乙、仍显示“未到场”
    const merged = mergeCollections(withSettle, afterOpen)
    const claimAfter = merged.claims.find((c: { pointCode: string }) => c.pointCode === 'P17')
    expect(claimAfter.claimedBy).toBe('乙')
    expect(claimAfter.status).toBe('已打开')
    expect(derivePending(merged).find((item: { pointCode: string }) => item.pointCode === 'P17').kind).toBe('复查未完成')
  })

  it('交回之后复查退回下一班，重新出现在待办里', () => {
    const collections = syncedHub()
    const claim = collections.claims.find((c: { id: string }) => c.id === 'CLAIM-YI-P17-001')
    const returned = { ...claim, status: '已交回' }
    const next = applyOperation(collections, {
      id: 'OP-RET', deviceId: 'yi', person: '乙', createdAt: '2026-12-08T05:40:00+08:00',
      type: 'claim.return', payload: { claim: returned },
    })
    const p17 = derivePending(next).find((item: { pointCode: string }) => item.pointCode === 'P17')
    expect(p17.kind).toBe('复查待领用')
    expect(p17.owner).toBeUndefined()
  })
})
