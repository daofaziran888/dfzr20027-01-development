import type { EntryRow } from '@/data/types'

export const MODULE = 'generator'
export const ENTITY = '发电机组'
export const NAME = '发电机组'
export const OPERATION_TERM = "提交确认"
export const FIELDS = ["设备编号", "功率", "存放位置", "上次启动", "油料存量", "运行状态", "负责人"]
export const REQUIRED_FIELDS = ["设备编号", "功率", "存放位置"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"提交确认": "待确认", "提交发电机组": "已确认", "撤回记录": "已撤回"}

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
