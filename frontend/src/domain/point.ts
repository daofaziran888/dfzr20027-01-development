import type { EntryRow } from '@/data/types'

export const MODULE = 'point'
export const ENTITY = '检查点'
export const NAME = '检查点位'
export const OPERATION_TERM = "提交确认"
export const FIELDS = ["点位编号", "点位名称", "所属河段", "经纬度", "责任人", "检查频率", "备注"]
export const REQUIRED_FIELDS = ["点位编号", "点位名称", "所属河段"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"提交确认": "待确认", "提交检查点": "已确认", "撤回记录": "已撤回"}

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
