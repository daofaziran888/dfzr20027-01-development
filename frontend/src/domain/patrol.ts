import type { EntryRow } from '@/data/types'

export const MODULE = 'patrol'
export const ENTITY = '巡检日志'
export const NAME = '巡检记录'
export const OPERATION_TERM = "提交确认"
export const FIELDS = ["点位编号", "检查日期", "检查员", "装备状态", "缺损登记", "现场照片", "备注"]
export const REQUIRED_FIELDS = ["点位编号", "检查日期", "检查员"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"提交确认": "待确认", "提交巡检日志": "已确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  const dates: string[] = []
  for (const r of rows) {
    const d = String(r["检查日期"] || "")
    if (d && !dates.includes(d)) dates.push(d)
  }
  return {
    module: MODULE, entity: ENTITY, artifact: `${ENTITY}状态记录`,
    count: rows.length, abnormal: rows.filter((r) => r.abnormal).length,
    uniqueDates: dates.length,
    byStatus: Object.fromEntries(STATUS_ORDER.map((s) => [s, rows.filter((r) => r.status === s).length])),
  }
}