import type { EntryRow } from '@/data/types'

export const MODULE = 'warehouse'
export const ENTITY = '仓库'
export const NAME = '装备仓库'
export const OPERATION_TERM = "提交确认"
export const FIELDS = ["仓库名称", "所在地址", "负责人", "联系电话", "库容", "装备种类数", "备注"]
export const REQUIRED_FIELDS = ["仓库名称", "所在地址", "负责人"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"提交确认": "待确认", "提交仓库": "已确认", "撤回记录": "已撤回"}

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
