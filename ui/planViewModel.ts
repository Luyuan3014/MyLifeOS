// Pure view/gate decisions used by PlanPage and App shell guards (unit-testable without DOM).
import type { PlanSaveItemInput, PlanSaveResult, SaveValues, Snapshot, SnapshotRecord, BridgeError } from "./bridge"
import { buildPlanSaveValues, formFromRecord, transitionPlanForm, planTreeRoots, type PlanFormValues, type PlanItemInfo, type PlanLifecycleAction, type PlanIndex } from "./planModel.ts"
import { isPlanUid } from "./planFormat.ts"

export type PlanSaveResultSingle = { ok: boolean; key?: string | null; error?: string }
export type PlanSaveFn = (values: SaveValues, previous?: string | null) => Promise<PlanSaveResultSingle>
export type PlanBatchFn = (input: { batchId: string; items: PlanSaveItemInput[]; confirmed: boolean }) => Promise<PlanSaveResult>
export type PlanRefreshFn = () => Promise<Snapshot | BridgeError>

/** 写前门禁：选档中或已有保存（单条/批量）在途时禁止再写，防连点与单批互斥。 */
export function canStartPlanWrite(g: { savingCount: number; choosing: boolean }): boolean {
  return !g.choosing && g.savingCount === 0
}

/** 导航门禁：在途保存或未核对不确定草稿存在时禁止切页/切档，防止卸载丢失草稿。 */
export function canChangeArchiveOrTab(g: { savingCount: number; uiLocked: boolean }): boolean {
  return g.savingCount === 0 && !g.uiLocked
}

/** 卡片快捷转换（完成/重开/归档/恢复）：可写则给 SaveValues；里程碑缺结果等校验失败则转编辑器补全，绝不硬写。 */
export function planQuickActionDecision(
  info: PlanItemInfo,
  action: PlanLifecycleAction,
  all: Record<string, SnapshotRecord>,
): { kind: "save"; values: SaveValues; form: PlanFormValues } | { kind: "editor"; form: PlanFormValues; error: string } {
  const form = transitionPlanForm(formFromRecord(info), action)
  const built = buildPlanSaveValues(form, all, info.uid)
  if ("error" in built) return { kind: "editor", form, error: built.error }
  return { kind: "save", values: built.values, form }
}

/** 新建单条规划条目走幂等 plan_save：固定 uid 防止超时/重试重复创建。 */
export function toSinglePlanItem(
  form: PlanFormValues,
  uid: string,
  all: Record<string, SnapshotRecord>,
): { ok: true; item: PlanSaveItemInput } | { ok: false; error: string } {
  if (!isPlanUid(uid)) return { ok: false, error: "条目编号格式无效，请重新打开编辑器。" }
  const built = buildPlanSaveValues(form, all)
  if ("error" in built) return { ok: false, error: built.error }
  return {
    ok: true,
    item: {
      item_id: "item", uid, kind: built.values.kind, when: built.values.when,
      state: "", body: built.values.body, links: built.values.links,
    },
  }
}
/** 筛选结果按树序排列：每个命中 uid 恰好出现一次，父节点在结果中时排在子节点前；环安全。 */
export function orderFilteredPlanTree(filtered: PlanItemInfo[], idx: PlanIndex): PlanItemInfo[] {
  const allowed = new Set(filtered.map(i => i.uid))
  const visited = new Set<string>()
  const out: PlanItemInfo[] = []
  const visit = (item: PlanItemInfo) => {
    if (visited.has(item.uid)) return
    visited.add(item.uid)
    if (allowed.has(item.uid)) out.push(item)
    for (const child of idx.childrenByUid.get(item.uid) || []) visit(child)
  }
  for (const root of planTreeRoots(filtered, idx)) visit(root)
  for (const item of filtered) if (!visited.has(item.uid)) visit(item)
  return out
}
/** 快捷「只加今日」路径在写入中、确认页或已提交过规划批次后锁定，防止同一草稿重复新增行动。 */
export function isQuickPlanPathLocked(g: { saving: boolean; planSaving: boolean; reviewStep: "edit" | "confirm" | "result"; batchAttempted: boolean }): boolean {
  return g.saving || g.planSaving || g.reviewStep === "confirm" || g.batchAttempted
}

/** 只读刷新返回时核对档案令牌、快照版本与写入/选档状态：切档或并发保存后的迟到刷新不得覆盖当前界面。 */
export function shouldApplyRefreshSnapshot(g: {
  tokenAtStart: number
  tokenNow: number
  versionAtStart: number
  versionNow: number
  savingCount: number
  choosing: boolean
}): boolean {
  return g.tokenAtStart === g.tokenNow && g.versionAtStart === g.versionNow && g.savingCount === 0 && !g.choosing
}