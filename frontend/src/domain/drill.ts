import type { EntryRow } from '@/data/types'

export const MODULE = 'drill'
export const ENTITY = '演练记录'
export const NAME = '演练记录'
export const OPERATION_TERM = "提交确认"
export const FIELDS = ["演练日期", "演练地点", "参与人员", "演练内容", "演练评估", "改进措施", "记录员"]
export const REQUIRED_FIELDS = ["演练日期", "演练地点", "演练内容"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"提交确认": "待确认", "提交演练记录": "已确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  const evaluation: Record<string, number> = { "优": 0, "良": 0, "中": 0, "差": 0 }
  for (const r of rows) {
    const e = String(r["演练评估"] || "")
    if (e in evaluation) evaluation[e] = (evaluation[e] || 0) + 1
  }
  return {
    module: MODULE, entity: ENTITY, artifact: `${ENTITY}状态记录`,
    count: rows.length, abnormal: rows.filter((r) => r.abnormal).length,
    evaluation,
    byStatus: Object.fromEntries(STATUS_ORDER.map((s) => [s, rows.filter((r) => r.status === s).length])),
  }
}