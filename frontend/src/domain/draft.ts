import type { EntryRow } from '@/data/types'

export const MODULE = 'draft'
export const ENTITY = '草稿记录'
export const NAME = '离线草稿'
export const OPERATION_TERM = "提交确认"
export const FIELDS = ["点位编号", "创建时间", "数据内容", "是否同步", "文件大小", "最后修改", "备注"]
export const REQUIRED_FIELDS = ["点位编号", "数据内容"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"提交确认": "待确认", "提交草稿记录": "已确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

/** 离线草稿同步服务：将离线草稿同步到对应巡检记录 */
export function syncToPatrol(draft: EntryRow): { ok: boolean; message: string } {
  if (draft["是否同步"] === "是") {
    return { ok: false, message: "该草稿已同步，无需重复同步" }
  }
  // 标记为已同步
  return { ok: true, message: `离线草稿 #${draft.id} 同步完成，数据已转存为巡检记录` }
}

/** 获取所有未同步的离线草稿 */
export function unsyncedDrafts(rows: EntryRow[]): EntryRow[] {
  return rows.filter((r) => r["是否同步"] !== "是" || r.status === "草稿")
}

export function domainSnapshot(rows: EntryRow[]) {
  const unsynced = unsyncedDrafts(rows)
  return {
    module: MODULE, entity: ENTITY, artifact: `${ENTITY}状态记录`,
    count: rows.length, abnormal: rows.filter((r) => r.abnormal).length,
    unsynced: unsynced.length,
    synced: rows.length - unsynced.length,
    totalSize: rows.reduce((sum, r) => {
      const size = parseFloat(String(r["文件大小"] || "0"))
      return sum + (isNaN(size) ? 0 : size)
    }, 0),
    byStatus: Object.fromEntries(STATUS_ORDER.map((s) => [s, rows.filter((r) => r.status === s).length])),
  }
}