import type { EntryRow } from '@/data/types'

export const MODULE = 'export'
export const ENTITY = '巡检报告'
export const NAME = '导出报告'
export const OPERATION_TERM = "提交确认"
export const FIELDS = ["报告名称", "报告周期", "生成日期", "覆盖点位", "导出格式", "制作人", "审核状态"]
export const REQUIRED_FIELDS = ["报告名称", "报告周期", "导出格式"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"提交确认": "待确认", "提交巡检报告": "已确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 生成巡检统计报告数据 */
export function generateReportData(patrolRows: EntryRow[], damageRows: EntryRow[], applyRows: EntryRow[]) {
  const totalPatrols = patrolRows.length
  const confirmedPatrols = patrolRows.filter((r) => r.status === "已确认").length
  const totalDamages = damageRows.filter((r) => r.status === "已确认").length
  const totalApply = applyRows.filter((r) => r.status === "已确认").length
  const equipmentHealth = confirmedPatrols > 0
    ? Math.round((1 - totalDamages / Math.max(totalPatrols, 1)) * 100)
    : 100

  return {
    patrol: { total: totalPatrols, confirmed: confirmedPatrols },
    damage: { total: totalDamages },
    apply: { total: totalApply },
    equipmentHealth: `${equipmentHealth}%`,
    generatedAt: new Date().toISOString().split("T")[0],
  }
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE, entity: ENTITY, artifact: `${ENTITY}状态记录`,
    count: rows.length, abnormal: rows.filter((r) => r.abnormal).length,
    byFormat: countByField(rows, "导出格式"),
    byStatus: Object.fromEntries(STATUS_ORDER.map((s) => [s, rows.filter((r) => r.status === s).length])),
  }
}

function countByField(rows: EntryRow[], field: string): Record<string, number> {
  const result: Record<string, number> = {}
  for (const row of rows) {
    const val = String(row[field] || "未知")
    result[val] = (result[val] || 0) + 1
  }
  return result
}