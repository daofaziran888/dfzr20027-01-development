/**
 * 防汛装备检查记录助手 — 关键业务逻辑测试
 * 直接测试 domain 层纯函数和 local-service 工具函数
 */
import { describe, expect, it } from 'vitest'
import * as warn from '../src/domain/warn'
import * as draft from '../src/domain/draft'
import * as apply from '../src/domain/apply'
import * as giveback from '../src/domain/giveback'
import * as drill from '../src/domain/drill'
import * as exportMod from '../src/domain/export'
import { filterRows } from '../src/api/local-service'
import type { EntryRow } from '../src/data/types'

describe('气象预警 - 装备准备联动', () => {
  it('暴雨预警应建议检查沙袋和水泵', () => {
    const entry: EntryRow = {
      id: 1, status: '待确认', pending: true, abnormal: false,
      预警类型: '暴雨橙色预警', 预警等级: 'II级/严重',
      发布时间: '2026-08-21', 影响区域: '城区',
      预计降水量: '100mm', 接收时间: '2026-08-21 08:00',
      处置措施: '',
    }
    const recs = warn.equipmentRecommendations(entry)
    expect(recs.length).toBeGreaterThanOrEqual(2)
    expect(recs.some((r) => r.type === '沙袋')).toBe(true)
    expect(recs.some((r) => r.type === '水泵')).toBe(true)
  })

  it('台风红色预警应建议发电机组和车辆待命', () => {
    const entry: EntryRow = {
      id: 2, status: '待确认', pending: true, abnormal: false,
      预警类型: '台风红色预警', 预警等级: 'I级/特别严重',
      发布时间: '2026-09-01', 影响区域: '全市',
      预计降水量: '200mm', 接收时间: '2026-09-01', 处置措施: '',
    }
    const recs = warn.equipmentRecommendations(entry)
    expect(recs.some((r) => r.type === '发电机组')).toBe(true)
    expect(recs.some((r) => r.type === '车辆')).toBe(true)
  })

  it('洪水预警应为最高优先级', () => {
    const entry: EntryRow = {
      id: 3, status: '待确认', pending: true, abnormal: false,
      预警类型: '洪水红色预警', 预警等级: 'I级/特别严重',
      发布时间: '2026-09-01', 影响区域: '北江沿岸',
      预计降水量: '300mm', 接收时间: '2026-09-01', 处置措施: '',
    }
    const recs = warn.equipmentRecommendations(entry)
    expect(recs.some((r) => r.priority === '最高')).toBe(true)
  })
})

describe('离线草稿 - 同步功能', () => {
  it('未同步草稿应正确识别', () => {
    const drafts: EntryRow[] = [
      { id: 1, status: '草稿', pending: true, abnormal: false, 点位编号: 'PT-01', 创建时间: '2026-08-01', 数据内容: 'test', 是否同步: '否', 文件大小: '2KB', 最后修改: '', 备注: '' },
      { id: 2, status: '待确认', pending: true, abnormal: false, 点位编号: 'PT-02', 创建时间: '2026-08-01', 数据内容: 'test2', 是否同步: '否', 文件大小: '3KB', 最后修改: '', 备注: '' },
      { id: 3, status: '已确认', pending: false, abnormal: false, 点位编号: 'PT-03', 创建时间: '2026-08-01', 数据内容: 'test3', 是否同步: '是', 文件大小: '1KB', 最后修改: '', 备注: '' },
    ]
    const unsynced = draft.unsyncedDrafts(drafts)
    expect(unsynced.length).toBe(2)
  })

  it('已同步草稿不应重复同步', () => {
    const synced: EntryRow = {
      id: 3, status: '已确认', pending: false, abnormal: false,
      点位编号: 'PT-03', 创建时间: '2026-08-01',
      数据内容: 'test', 是否同步: '是', 文件大小: '1KB',
      最后修改: '', 备注: '',
    }
    const result = draft.syncToPatrol(synced)
    expect(result.ok).toBe(false)
  })

  it('草稿域快照应包含同步统计', () => {
    const rows: EntryRow[] = [
      { id: 1, status: '草稿', pending: true, abnormal: false, 点位编号: 'PT-01', 创建时间: '2026-08-01', 数据内容: 'test', 是否同步: '否', 文件大小: '5KB', 最后修改: '', 备注: '' },
      { id: 2, status: '待确认', pending: true, abnormal: false, 点位编号: 'PT-02', 创建时间: '2026-08-01', 数据内容: 'test', 是否同步: '是', 文件大小: '3KB', 最后修改: '', 备注: '' },
    ]
    const snap = draft.domainSnapshot(rows)
    expect(snap.unsynced).toBe(1)
    expect(snap.synced).toBe(1)
  })
})

describe('装备调用 - 归还流程', () => {
  it('调用归还完整流程应正确计算', () => {
    const applyRows: EntryRow[] = [
      { id: 1, status: '已确认', pending: false, abnormal: false, 调用装备: '编织沙袋50kg', 调用数量: 500, 调用目的: '大堤加固', 调用单位: '应急管理局', 申请人: '张主任', 审批人: '刘建国', 调用日期: '2026-06-15' },
    ]
    const givebackRows: EntryRow[] = [
      { id: 1, status: '已确认', pending: false, abnormal: false, 调用编号: '编织沙袋50kg', 归还数量: 480, 损耗数量: 20, 归还日期: '2026-07-01', 归还人: '张主任', 接收人: '王强', 备注: '' },
    ]
    const flow = giveback.applyGivebackFlow(applyRows, givebackRows)
    expect(flow.length).toBe(1)
    expect(flow[0].returned).toBe(480)
    expect(flow[0].lost).toBe(20)
    expect(flow[0].completed).toBe(true)
  })
})

describe('导出报告 - 统计数据生成', () => {
  it('应正确生成健康率统计', () => {
    const patrolRows: EntryRow[] = [
      { id: 1, status: '已确认', pending: false, abnormal: false, 点位编号: 'PT-01', 检查日期: '2026-08-20', 检查员: '何涛', 装备状态: '正常', 缺损登记: '', 现场照片: '', 备注: '' },
      { id: 2, status: '已确认', pending: false, abnormal: true, 点位编号: 'PT-02', 检查日期: '2026-08-19', 检查员: '陈水根', 装备状态: '异常', 缺损登记: '水泵停机', 现场照片: '', 备注: '' },
    ]
    const damageRows: EntryRow[] = [
      { id: 1, status: '已确认', pending: false, abnormal: true, 装备类型: '沙袋', 缺损数量: 900, 缺损原因: '消耗', 发现日期: '2026-06-20', 报告人: '王强', 补充需求: '补充1000条', 处理状态: '已报批' },
    ]
    const report = exportMod.generateReportData(patrolRows, damageRows, [])
    expect(report.equipmentHealth).toBe('50%')
    expect(report.patrol.total).toBe(2)
  })
})

describe('数据过滤', () => {
  it('filterRows 应支持按字段模糊过滤', () => {
    const rows: EntryRow[] = [
      { id: 1, status: '已确认', pending: false, abnormal: false, '仓库名称': '市防汛物资储备中心', '所在地址': '市区沿江路88号', '负责人': '刘建国' },
      { id: 2, status: '已确认', pending: false, abnormal: false, '仓库名称': '北片区防汛物资分库', '所在地址': '城北工业区', '负责人': '赵卫东' },
    ]
    const filtered = filterRows(rows, { '仓库名称': '市防汛' })
    expect(filtered.length).toBe(1)
    expect(filtered[0]['仓库名称']).toBe('市防汛物资储备中心')
  })
})

describe('装备调用验证', () => {
  it('调用数量为0应拒绝', () => {
    const missing = apply.validate({ 调用装备: '沙袋', 调用数量: '0', 调用目的: '测试' })
    expect(missing.length).toBeGreaterThan(0)
  })

  it('必填字段缺失应返回错误', () => {
    const missing = apply.validate({ 调用装备: '', 调用数量: '10', 调用目的: '' })
    expect(missing.length).toBeGreaterThanOrEqual(2)
  })
})

describe('演练记录', () => {
  it('演练记录快照应包含评估分布', () => {
    const rows: EntryRow[] = [
      { id: 1, status: '已确认', pending: false, abnormal: false, 演练日期: '2026-05-15', 演练地点: '北江大堤', 参与人员: '30人', 演练内容: '管涌处置', 演练评估: '良', 改进措施: '', 记录员: '钱秘书' },
      { id: 2, status: '已确认', pending: false, abnormal: false, 演练日期: '2026-06-10', 演练地点: '东湖站', 参与人员: '25人', 演练内容: '断电启动', 演练评估: '优', 改进措施: '', 记录员: '陈水根' },
    ]
    const snap = drill.domainSnapshot(rows)
    expect(snap.evaluation['优']).toBe(1)
    expect(snap.evaluation['良']).toBe(1)
  })
})