import type { EntryRow } from '@/data/types'

export const MODULE = 'duty'
export const ENTITY = '值班表'
export const NAME = '值班安排'
export const OPERATION_TERM = "提交确认"
export const FIELDS = ["值班日期", "班次", "值班人员", "负责区域", "交接事项", "上级联络", "备注"]
export const REQUIRED_FIELDS = ["值班日期", "班次", "值班人员"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"提交确认": "待确认", "提交值班表": "已确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
