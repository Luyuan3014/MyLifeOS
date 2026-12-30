// Pure review/adoption state machine for AI plan suggestions and batch persistence.
// Uses exact <uid>.1 version keys; retries never duplicate written items.
import type { PlanSaveItemInput, PlanSaveOutcome, PlanSaveResult, SnapshotRecord } from "./bridge"
import { isPlanExactKey, isPlanUid, planUtf8Bytes } from "./planFormat.ts"
import {
  buildPlanSaveValues, isProjectContainerRecord, isMilestoneRecordLike,
  type PlanFormValues, type PlanType,
} from "./planModel.ts"

export type ReviewSlot = "goal" | "project" | "milestone" | "action"
export const REVIEW_SLOT_ORDER: ReviewSlot[] = ["goal", "project", "milestone", "action"]
export const SLOT_LABEL: Record<ReviewSlot, string> = { goal: "目标", project: "项目", milestone: "里程碑", action: "行动" }
const SLOT_TYPE: Record<ReviewSlot, PlanType> = { goal: "goal", project: "project", milestone: "milestone", action: "action" }

export type ReviewMode = "new" | "existing" | "skip"

export interface PlanReviewItem {
  slot: ReviewSlot
  itemId: string
  uid: string
  mode: ReviewMode
  title: string
  step: string
  note: string
  condition: string
  when: string
  existingKey: string
  extraLinks: string[]
}

export type RandomBytesFn = (n: number) => Uint8Array

export function generatePlanUid(rand?: RandomBytesFn): string {
  const bytes = rand ? rand(8) : crypto.getRandomValues(new Uint8Array(8))
  let hex = ""
  for (const b of bytes) hex += (b & 0xff).toString(16).padStart(2, "0")
  const uid = hex.slice(0, 16)
  if (!isPlanUid(uid)) throw new Error("无法生成有效的 16 位十六进制条目标识。")
  return uid
}

export interface ReviewInitOptions {
  rand?: RandomBytesFn
  existingGoalKey?: string
  existingProjectKey?: string
  existingMilestoneKey?: string
}

/** AI 解析后的建议转为逐项审阅草稿；空的目标/项目/里程碑默认跳过，行动默认新建。 */
export function createReviewItemsFromSuggestion(
  source: { goal?: string; project?: string; milestone?: string; focus: string; next: string },
  options: ReviewInitOptions = {},
): PlanReviewItem[] {
  const used = new Set<string>()
  const nextUid = () => {
    for (let i = 0; i < 64; i++) {
      const u = generatePlanUid(options.rand)
      if (!used.has(u)) { used.add(u); return u }
    }
    throw new Error("无法生成互不重复的记录标识。")
  }
  const goalText = (source.goal || "").trim()
  const projectText = (source.project || "").trim()
  const milestoneText = (source.milestone || "").trim()
  const focusText = (source.focus || "").trim()
  const nextText = (source.next || "").trim()
  const mk = (
    slot: ReviewSlot, mode: ReviewMode, existingKey: string,
    fields: Partial<PlanReviewItem>,
  ): PlanReviewItem => ({
    slot, itemId: slot, uid: nextUid(), mode, existingKey,
    title: "", step: "", note: "", condition: "", when: "", extraLinks: [], ...fields,
  })
  return [
    mk("goal", options.existingGoalKey ? "existing" : (goalText ? "new" : "skip"), options.existingGoalKey || "", { title: goalText }),
    mk("project", options.existingProjectKey ? "existing" : (projectText ? "new" : "skip"), options.existingProjectKey || "", { title: projectText }),
    mk("milestone", options.existingMilestoneKey ? "existing" : (milestoneText ? "new" : "skip"), options.existingMilestoneKey || "", {
      title: milestoneText, condition: milestoneText,
    }),
    mk("action", focusText && nextText ? "new" : "skip", "", { title: focusText, step: nextText }),
  ]
}

export function updateReviewItem(items: PlanReviewItem[], slot: ReviewSlot, patch: Partial<PlanReviewItem>): PlanReviewItem[] {
  return items.map(it => it.slot === slot ? { ...it, ...patch, slot: it.slot, itemId: it.itemId } : it)
}

function isItemIdSafe(s: string): boolean {
  return /^[A-Za-z0-9._-]{1,64}$/.test(s || "")
}

function anchorKeyOf(item: PlanReviewItem): string {
  if (item.mode === "existing") return item.existingKey || ""
  if (item.mode === "new") return `${item.uid}.1`
  return ""
}

function bySlot(items: PlanReviewItem[]): Partial<Record<ReviewSlot, PlanReviewItem>> {
  const map: Partial<Record<ReviewSlot, PlanReviewItem>> = {}
  for (const it of items) if (!map[it.slot]) map[it.slot] = it
  return map
}

function computeSlotAnchors(
  map: Partial<Record<ReviewSlot, PlanReviewItem>>,
  completedSlots?: ReadonlyMap<string, string>,
): { goal: string; project: string; milestone: string } {
  const anchorOfSlot = (s: ReviewSlot): string => {
    const it = map[s]
    if (!it || it.mode === "skip") return ""
    return completedSlots?.get(s) || anchorKeyOf(it)
  }
  return {
    goal: map.goal && map.goal.mode !== "skip" ? anchorOfSlot("goal") : "",
    project: map.project && map.project.mode !== "skip" ? anchorOfSlot("project") : "",
    milestone: map.milestone && map.milestone.mode !== "skip" ? anchorOfSlot("milestone") : "",
  }
}

/** 不含手工附加参考链接（extraLinks）的规划链父锚点：用于识别「参考链接被推断为上级」的情况。 */
export function chainParentKeyForReviewSlot(
  reviewItems: PlanReviewItem[],
  slot: ReviewSlot,
  completedSlots?: ReadonlyMap<string, string>,
): string {
  const a = computeSlotAnchors(bySlot(reviewItems), completedSlots)
  if (slot === "goal") return ""
  if (slot === "project") return a.goal
  if (slot === "milestone") return a.project
  return a.milestone || a.project || a.goal
}

function assembleBatch(
  reviewItems: PlanReviewItem[],
  all: Record<string, SnapshotRecord>,
  originKey?: string,
  options?: { completedSlots?: ReadonlyMap<string, string>; pendingOnly?: boolean },
): { ok: true; items: PlanSaveItemInput[] } | { ok: false; error: string } {
  if (!Array.isArray(reviewItems) || reviewItems.length !== 4) {
    return { ok: false, error: "审阅草稿须恰好包含目标、项目、里程碑、行动四行。" }
  }
  const map = bySlot(reviewItems)
  if (REVIEW_SLOT_ORDER.some(s => !map[s]) || new Set(reviewItems.map(i => i.slot)).size !== 4) {
    return { ok: false, error: "审阅草稿类型行重复或缺失，未生成批次。" }
  }
  const sourceKey = (originKey || "").trim()
  if (sourceKey && (!isPlanExactKey(sourceKey) || !all[sourceKey])) {
    return { ok: false, error: "来源版本不在当前档案快照中，未生成批次；请刷新或重新选择来源。" }
  }

  const emitCount = REVIEW_SLOT_ORDER.filter(s => map[s]!.mode === "new" && !(options?.pendingOnly && options.completedSlots?.has(s))).length
  if (emitCount === 0) {
    return { ok: false, error: options?.pendingOnly ? "没有待写入的新建条目（已成功项会自动跳过）。" : "没有选用任何新建条目；可勾选用或改用「只加今日行动」。" }
  }
  if (emitCount > 64) return { ok: false, error: "单批最多写入 64 条。" }

  const seenUids = new Set<string>()
  const usedIds = new Set<string>()
  for (const it of reviewItems) {
    if (!isItemIdSafe(it.itemId) || usedIds.has(it.itemId)) {
      return { ok: false, error: "审阅条目编号重复或包含非法字符。" }
    }
    usedIds.add(it.itemId)
  }

  const simAll: Record<string, SnapshotRecord> = { ...all }
  const out: PlanSaveItemInput[] = []
  const { goal: goalAnchor, project: projectAnchor, milestone: milestoneAnchor } = computeSlotAnchors(map, options?.completedSlots)

  for (const slot of REVIEW_SLOT_ORDER) {
    const it = map[slot]!
    if (it.mode === "skip") continue
    if (it.mode === "existing") {
      if (slot === "action") return { ok: false, error: "行动条目只能新建或跳过；关联已有目标/项目/里程碑请在对应行选择「关联已有」。" }
      const key = (it.existingKey || "").trim()
      const target = all[key]
      if (!isPlanExactKey(key) || !target) {
        return { ok: false, error: `「${SLOT_LABEL[slot]}」选择了关联已有，但未选择有效的已有精确版本。` }
      }
      if (slot === "goal" && target.kind !== "目标") {
        return { ok: false, error: "「目标」关联已有的记录必须是目标类型。" }
      }
      if (slot === "project" && !isProjectContainerRecord(target)) {
        return { ok: false, error: "「项目」关联已有的记录必须是普通或规划项目（不能是里程碑、行动或成果）。" }
      }
      if (slot === "milestone" && !isMilestoneRecordLike(target)) {
        return { ok: false, error: "「里程碑」关联已有的记录必须是里程碑标记记录。" }
      }
      continue
    }

    if (!isPlanUid(it.uid) || seenUids.has(it.uid)) {
      return { ok: false, error: `「${SLOT_LABEL[slot]}」的记录标识无效或重复，请重新生成草稿。` }
    }
    seenUids.add(it.uid)
    const completedKey = options?.completedSlots?.get(slot)
    if (!completedKey) {
      for (const existing of Object.values(all)) {
        if (existing.uid === it.uid) {
          return { ok: false, error: `「${SLOT_LABEL[slot]}」草稿编号 ${it.uid} 与档案已有记录编号冲突，请先点「只读核对」同步或重新生成草稿。` }
        }
      }
    }

    let parentKey = ""
    if (slot === "project") parentKey = goalAnchor
    else if (slot === "milestone") parentKey = projectAnchor
    else if (slot === "action") parentKey = milestoneAnchor || projectAnchor || goalAnchor

    const linkCandidates: string[] = []
    if (slot === "milestone" && !parentKey && goalAnchor) linkCandidates.push(goalAnchor)
    for (const k of it.extraLinks || []) linkCandidates.push(k)
    if (sourceKey) linkCandidates.push(sourceKey)

    const form: PlanFormValues = {
      type: SLOT_TYPE[slot],
      title: it.title,
      status: "进行中",
      progress: 0,
      when: it.when || "",
      note: it.note || "",
      condition: it.condition || "",
      result: "",
      step: it.step || "",
      parentKey,
      linkKeys: linkCandidates,
    }
    const built = buildPlanSaveValues(form, simAll, it.uid)
    if ("error" in built) {
      return { ok: false, error: `「${SLOT_LABEL[slot]}」未通过校验：${built.error}` }
    }
    if (built.values.links.length > 256 || planUtf8Bytes(built.values.body) > 65536) {
      return { ok: false, error: `「${SLOT_LABEL[slot]}」正文或关联超出单条上限。` }
    }
    if (completedKey) {
      if (!isPlanExactKey(completedKey)) return { ok: false, error: "已完成锚点的精确版本键格式无效。" }
      simAll[completedKey] = {
        uid: it.uid, version: 1, key: completedKey, kind: built.values.kind,
        created: "2099-01-01T00:00:00+00:00", when: built.values.when, state: "",
        links: built.values.links, body: built.values.body, review: false,
      }
      continue
    }
    out.push({
      item_id: it.itemId, uid: it.uid, kind: built.values.kind,
      when: built.values.when, state: "", body: built.values.body, links: built.values.links,
    })
    simAll[`${it.uid}.1`] = {
      uid: it.uid, version: 1, key: `${it.uid}.1`, kind: built.values.kind,
      created: "2099-01-01T00:00:00+00:00", when: built.values.when, state: "",
      links: built.values.links, body: built.values.body, review: false,
    }
  }

  // 顺序即 REVIEW_SLOT_ORDER（父先于子）；最终防御检查批内引用只指向更早的批次 uid。
  for (let i = 0; i < out.length; i++) {
    for (const k of out[i].links) {
      const ku = k.slice(0, 16)
      for (let j = 0; j < out.length; j++) {
        if (out[j].uid === ku && j >= i) {
          return { ok: false, error: "批次内层级链接顺序无效，未生成批次。" }
        }
      }
    }
  }
  return { ok: true, items: out }
}

export function validateReviewBatch(reviewItems: PlanReviewItem[], all: Record<string, SnapshotRecord>, originKey?: string): string {
  const r = assembleBatch(reviewItems, all, originKey)
  return "error" in r ? r.error : ""
}

export function buildPlanBatchItems(
  reviewItems: PlanReviewItem[],
  all: Record<string, SnapshotRecord>,
  originKey?: string,
): { ok: true; items: PlanSaveItemInput[] } | { ok: false; error: string } {
  return assembleBatch(reviewItems, all, originKey)
}

/** 部分失败且无 unknown 后，用户修改了失败项再重试：已成功槽位不写入，作父锚点时取真实返回精确键。 */
export function buildRetryReviewBatchItems(
  reviewItems: PlanReviewItem[],
  completedSlots: ReadonlyMap<string, string>,
  all: Record<string, SnapshotRecord>,
  originKey?: string,
): { ok: true; items: PlanSaveItemInput[] } | { ok: false; error: string } {
  return assembleBatch(reviewItems, all, originKey, { completedSlots, pendingOnly: true })
}

// ── 批次执行结果与不确定/重试状态机（纯函数） ──

/** 统一顶部快捷行动与完整规划 action 草稿：把 focus/next 同步进 action 行，其他行原样保留。 */
export function syncReviewActionDraft(items: PlanReviewItem[], focus: string, next: string): PlanReviewItem[] {
  return (items || []).map(it => it.slot === "action" ? { ...it, title: focus, step: next } : it)
}

/** 非 saved 进度项若已在审阅中改为跳过或关联已有，从失败/待写进度中移除；saved 项始终冻结保留。 */
export function syncProgressWithReviewModes(reviewItems: PlanReviewItem[], progress: BatchItemProgress[]): BatchItemProgress[] {
  return (progress || []).filter(p => {
    if (p.phase === "saved") return true
    const it = (reviewItems || []).find(r => r.itemId === p.itemId)
    if (!it) return true
    return it.mode === "new"
  })
}

/** 是否仍存在未确认成功且处理方式为新建的草稿条目（全部为 false 表示剩余均已跳过/关联已有或已成功，可直接收尾不写）。 */
export function hasPendingNewReviewItems(reviewItems: PlanReviewItem[], progress: BatchItemProgress[]): boolean {
  return (reviewItems || []).some(it => {
    if (it.mode !== "new") return false
    const p = (progress || []).find(x => x.itemId === it.itemId)
    return !p || p.phase !== "saved"
  })
}

/** 批次中行动项确认写入成功的真实精确键；仅 saved 且 key 非空时返回，用于只在此刻触发一次今日输入清理。 */
export function batchActionSavedKey(progress: BatchItemProgress[], actionItemId = "action"): string | null {
  const p = (progress || []).find(x => x.itemId === actionItemId)
  return p && p.phase === "saved" && p.key ? p.key : null
}

export type BatchItemPhase = "unsent" | "saved" | "failed" | "unknown"

export interface BatchItemProgress {
  itemId: string
  uid: string
  phase: BatchItemPhase
  key: string
  reused: boolean
  error: string
}

export function initBatchProgress(batchItems: PlanSaveItemInput[]): BatchItemProgress[] {
  return batchItems.map(i => ({ itemId: i.item_id, uid: i.uid, phase: "unsent", key: "", reused: false, error: "" }))
}

/** 已确认 saved 的条目永不降级；只更新本次实际提交的 itemId。 */
export function applyBatchOutcome(
  prev: BatchItemProgress[],
  outcome: PlanSaveOutcome,
  submittedItemIds: readonly string[],
): BatchItemProgress[] {
  const submitted = new Set(submittedItemIds)
  const byId = new Map(outcome.items.map(o => [o.item_id, o]))
  return prev.map(p => {
    if (p.phase === "saved" || !submitted.has(p.itemId)) return p
    const o = byId.get(p.itemId)
    if (!o) return { ...p, phase: "unknown", error: "批次返回缺少该条目结果，状态不确定；请核对磁盘或重试。" }
    if (o.ok) return { ...p, phase: "saved", key: o.key, reused: o.reused, error: "" }
    return { ...p, phase: "failed", key: "", reused: false, error: o.error || "写入失败。" }
  })
}

/** 超时、trap 或结果不确定：已确认 saved 的保持 saved，本次提交但未确认的标 unknown 并锁定内容编辑。 */
export function applyBatchUncertain(
  prev: BatchItemProgress[],
  submittedItemIds: readonly string[],
  message: string,
): BatchItemProgress[] {
  const submitted = new Set(submittedItemIds)
  return prev.map(p => (p.phase === "saved" || !submitted.has(p.itemId)
    ? p
    : { ...p, phase: "unknown", key: "", reused: false, error: message || "保存结果不确定，请核对磁盘或按原条目重试。" }))
}

function sameLinkOrder(a: string[], b: string[]): boolean {
  if ((a || []).length !== (b || []).length) return false
  return (a || []).every((x, i) => x === b[i])
}

/** 用只读 refresh 得到的真实磁盘快照核对：已落盘且内容一致的标 saved（取真实 key）；确认未落盘的 unknown 变回 unsent。 */
export function reconcileBatchWithSnapshot(
  prev: BatchItemProgress[],
  batchItems: PlanSaveItemInput[],
  snapshotRecords: SnapshotRecord[],
): BatchItemProgress[] {
  return prev.map(p => {
    if (p.phase === "saved") return p
    const exp = batchItems.find(b => b.item_id === p.itemId)
    if (!exp) return { ...p, phase: "failed", error: "找不到对应草稿载荷。" }
    const onDisk = (snapshotRecords || []).find(r => r.uid === p.uid && r.version === 1)
    if (!onDisk) {
      return { ...p, phase: "unsent", key: "", reused: false, error: p.phase === "unknown" ? "已核对磁盘，该条未写入，可安全重试。" : p.error }
    }
    const bodySame = (onDisk.body || "").replace(/\r\n?/g, "\n") === exp.body.replace(/\r\n?/g, "\n")
    const match = onDisk.key === `${p.uid}.1` && onDisk.kind === exp.kind && (onDisk.when || "") === exp.when && (onDisk.state || "") === (exp.state || "") && bodySame && sameLinkOrder(onDisk.links || [], exp.links)
    if (match) return { ...p, phase: "saved", key: onDisk.key, reused: true, error: "" }
    return { ...p, phase: "failed", key: "", reused: false, error: `档案中已存在编号 ${p.uid} 的不同内容版本，未覆盖。` }
  })
}

/** 为新增提交条目补齐进度行（已有进度保留），保持批次原顺序在前。 */
export function mergeProgressForItems(prev: BatchItemProgress[], items: PlanSaveItemInput[]): BatchItemProgress[] {
  const out = prev.map(p => ({ ...p }))
  for (const it of items || []) {
    if (!out.some(p => p.itemId === it.item_id)) {
      out.push({ itemId: it.item_id, uid: it.uid, phase: "unsent", key: "", reused: false, error: "" })
    }
  }
  return out
}

/** 整批预检拒绝（桥返回 ok:false 且非 uncertain）：确定本次请求未写入文件；先前已 saved 不动，先前已 unknown 的仍保持 unknown（本次零写不能反证上次未落盘）。 */
export function applyBatchRejected(prev: BatchItemProgress[], submittedItemIds: readonly string[], message: string): BatchItemProgress[] {
  const submitted = new Set(submittedItemIds)
  return prev.map(p => (p.phase === "saved" || p.phase === "unknown" || !submitted.has(p.itemId)
    ? p
    : { ...p, phase: "failed", key: "", reused: false, error: message || "整批未通过校验，未写入任何文件。" }))
}

export interface PlanBatchAttemptOutcome {
  progress: BatchItemProgress[]
  result: PlanSaveResult
  uncertain: boolean
  rejected: boolean
  savedKeys: string[]
}

/** 核对批次响应能否安全应用：batch_id 一致、逐项 item_id 集合与数量完全一致且不重复；每个成功 key 都在快照 records 中且 uid/内容/links 顺序与请求一致。 */
export function validatePlanBatchOutcomeMatch(
  batchId: string,
  submittedItems: PlanSaveItemInput[],
  outcome: PlanSaveOutcome,
): string {
  if (!outcome || typeof outcome !== "object") return "返回不是有效对象"
  if (outcome.batch_id !== batchId) return `batch_id 不一致（请求 ${batchId}，返回 ${String(outcome.batch_id)}）`
  const snap = outcome.snapshot
  if (!snap || !Array.isArray(snap.records)) return "返回快照缺少 records 列表"
  const reqList = Array.isArray(submittedItems) ? submittedItems : []
  const retList = Array.isArray(outcome.items) ? outcome.items : []
  if (retList.length !== reqList.length) return `逐项数量不一致（提交 ${reqList.length}，返回 ${retList.length}）`
  const reqById = new Map<string, PlanSaveItemInput>()
  for (const it of reqList) {
    if (reqById.has(it.item_id)) return `提交包含重复 item_id：${it.item_id}`
    reqById.set(it.item_id, it)
  }
  const recByKey = new Map<string, SnapshotRecord>()
  for (const r of snap.records) if (r && typeof r.key === "string") recByKey.set(r.key, r)
  const seenOut = new Set<string>()
  for (const o of retList) {
    if (seenOut.has(o.item_id)) return `返回包含重复 item_id：${o.item_id}`
    seenOut.add(o.item_id)
    const req = reqById.get(o.item_id)
    if (!req) return `返回包含未提交的 item_id：${o.item_id}`
    if (!o.ok) {
      if (o.key) return `失败条目不应携带成功 key：${o.item_id}`
      continue
    }
    if (!o.key) return `成功条目缺少 key：${o.item_id}`
    if (o.key !== `${req.uid}.1`) return `成功条目 ${o.item_id} 的 key ${o.key} 不是请求 uid 的第 1 版 ${req.uid}.1`
    const rec = recByKey.get(o.key)
    if (!rec) return `成功条目 ${o.item_id} 的 key ${o.key} 不在返回快照 records 中`
    if (rec.key !== `${rec.uid}.${rec.version}` || rec.uid !== req.uid) return `成功条目 ${o.item_id} 的 key 与 uid/version 或请求 uid 不一致`
    const bodySame = (rec.body || "").replace(/\r\n?/g, "\n") === (req.body || "").replace(/\r\n?/g, "\n")
    const ra = rec.links || []
    const rb = req.links || []
    const linksSame = ra.length === rb.length && ra.every((k, i) => k === rb[i])
    if (rec.kind !== req.kind || (rec.when || "") !== (req.when || "") || (rec.state || "") !== (req.state || "") || !bodySame || !linksSame) {
      return `成功条目 ${o.item_id} 在快照中的内容或 links 顺序与请求不一致`
    }
  }
  for (const req of reqList) if (!seenOut.has(req.item_id)) return `提交条目 ${req.item_id} 在返回中缺失`
  return ""
}

/** 共用异步批量执行器：防连点由外层 ref 与 App 门禁保证；这里统一合并进度、处理结果/拒绝/不确定与抛出异常，绝不自动重发。 */
export async function executePlanBatchAttempt(input: {
  progress: BatchItemProgress[]
  items: PlanSaveItemInput[]
  batchId: string
  send: (request: { batchId: string; items: PlanSaveItemInput[]; confirmed: boolean }) => Promise<PlanSaveResult>
}): Promise<PlanBatchAttemptOutcome> {
  const submittedIds = input.items.map(i => i.item_id)
  const withRows = mergeProgressForItems(input.progress, input.items)
  let res: PlanSaveResult
  try {
    res = await input.send({ batchId: input.batchId, items: input.items, confirmed: true })
  } catch (e) {
    res = { error: e instanceof Error && e.message ? e.message : "规划保存结果无法确认，请核对或按原条目重试。", uncertain: true }
  }
  if (!("error" in res)) {
    const mismatch = validatePlanBatchOutcomeMatch(input.batchId, input.items, res)
    if (mismatch) res = { error: `规划批次返回核对失败（${mismatch}），结果按不确定处理，未采用不一致快照。`, uncertain: true }
  }
  if ("error" in res) {
    if (res.uncertain) {
      const next = applyBatchUncertain(withRows, submittedIds, res.error)
      return { progress: next, result: res, uncertain: true, rejected: false, savedKeys: [] }
    }
    const next = applyBatchRejected(withRows, submittedIds, res.error)
    return { progress: next, result: res, uncertain: false, rejected: true, savedKeys: [] }
  }
  const next = applyBatchOutcome(withRows, res, submittedIds)
  const savedIds = new Set(input.progress.filter(p => p.phase === "saved").map(p => p.itemId))
  const savedKeys = next.filter(p => p.phase === "saved" && !savedIds.has(p.itemId)).map(p => p.key)
  return { progress: next, result: res, uncertain: false, rejected: false, savedKeys }
}
/** 重试只提交未确认成功且未被用户排除的条目，保持原 uid 与原拓扑顺序。 */
export function buildPendingRetryItems(
  batchItems: PlanSaveItemInput[],
  progress: BatchItemProgress[],
  excludedIds: Iterable<string> = [],
): PlanSaveItemInput[] {
  const ex = new Set(excludedIds)
  const phaseById = new Map(progress.map(p => [p.itemId, p.phase]))
  return (batchItems || []).filter(i => phaseById.get(i.item_id) !== "saved" && !ex.has(i.item_id))
}
export function batchProgressSummary(progress: BatchItemProgress[]) {
  const saved = progress.filter(p => p.phase === "saved").length
  const failed = progress.filter(p => p.phase === "failed").length
  const unknown = progress.filter(p => p.phase === "unknown").length
  const unsent = progress.filter(p => p.phase === "unsent").length
  return { total: progress.length, saved, reused: progress.filter(p => p.phase === "saved" && p.reused).length, failed, unknown, unsent, allSaved: progress.length > 0 && saved === progress.length }
}

/** 保存中或存在结果不确定条目时，锁定关闭弹层、切页、切档；unknown 条目同时禁止编辑正文。 */
export function isBatchInteractionLocked(progress: BatchItemProgress[], saving: boolean): boolean {
  return saving || progress.some(p => p.phase === "unknown")
}

/** 编辑某条草稿内容时调用：仅 unsent/failed 可编辑；unknown/saved 由 UI 禁用，这里防御拒绝。 */
export function canEditBatchItem(p: BatchItemProgress | undefined): boolean {
  return !p || p.phase === "unsent" || p.phase === "failed"
}
