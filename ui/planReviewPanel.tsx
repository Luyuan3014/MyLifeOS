// Presentational review/confirm/result panel for AI plan suggestions. No bridge calls inside;
// all write/navigation side effects are delegated to parent callbacks.
import { AlertTriangle, CheckCircle2, Lock, RotateCcw, ShieldCheck, Sparkles } from "lucide-react"
import { SectionHead } from "./pulse/marks"
import type { PlanSaveItemInput, SnapshotRecord } from "./bridge"
import { headingOf } from "./shellNav"
import { parsePlanActionBody, planDisplayTitle, planKindLabel } from "./planFormat"
import { effectiveParentKeyForBatchItem, isMilestoneRecordLike, isProjectContainerRecord } from "./planModel"
import {
  SLOT_LABEL, REVIEW_SLOT_ORDER, batchProgressSummary, canEditBatchItem, isBatchInteractionLocked,
  syncProgressWithReviewModes, chainParentKeyForReviewSlot, type BatchItemProgress, type PlanReviewItem, type ReviewSlot,
} from "./planReview"

export interface PlanReviewPanelProps {
  bookFolder: string
  all: Record<string, SnapshotRecord>
  rows: SnapshotRecord[]
  originKey?: string
  step: "edit" | "confirm" | "result"
  reviewItems: PlanReviewItem[]
  batchItems: PlanSaveItemInput[]
  progress: BatchItemProgress[]
  batchAttempted?: boolean
  saving: boolean
  confirmedChecked: boolean
  error: string
  notice: string
  onUpdate: (slot: ReviewSlot, patch: Partial<PlanReviewItem>) => void
  onGoConfirm: () => void
  onBackEdit: () => void
  onToggleConfirm: (value: boolean) => void
  onConfirmSave: () => void
  onRetryEdited: () => void
  onRefreshReconcile: () => void
  onRetryOriginal: () => void
  onDiscardDraft: () => void
  onOpenKey: (key: string) => void
  onClose: () => void
  onOpenPlan?: () => void
}

export function reviewCandidatesForSlot(
  slot: ReviewSlot,
  rows: SnapshotRecord[],
  all: Record<string, SnapshotRecord>,
  currentKey: string,
): SnapshotRecord[] {
  const match = (r: SnapshotRecord) =>
    slot === "goal" ? r.kind === "目标" : slot === "project" ? isProjectContainerRecord(r) : isMilestoneRecordLike(r)
  const out: SnapshotRecord[] = []
  const seen = new Set<string>()
  for (const r of rows || []) {
    if (!r || seen.has(r.key) || !match(r)) continue
    seen.add(r.key)
    out.push(r)
  }
  const cur = currentKey ? all?.[currentKey] : undefined
  if (cur && !seen.has(cur.key) && match(cur)) out.unshift(cur)
  return out
}

export function reviewItemStatusText(item: PlanReviewItem, p: BatchItemProgress | undefined): string {
  if (p?.phase === "saved") return `已写入档案 · 精确版本 ${p.key}${p.reused ? "（复用原版本，未重复写）" : ""}`
  if (p?.phase === "failed") return `未写入：${p.error}`
  if (p?.phase === "unknown") return `结果不确定：${p.error}（内容已锁定，请先核对或重试）`
  if (p?.phase === "unsent") return "尚未确认写入成功（待重试）"
  if (item.mode === "existing") return `关联已有精确版本：${item.existingKey || "（未选择）"} · 本次不新建此项`
  if (item.mode === "skip") return "已跳过（本次不写入）"
  return "待确认的新建草稿（尚未写盘）"
}

function shortText(s: string, max = 88): string {
  const t = (s || "").replace(/\s+/g, " ").trim()
  return t.length > max ? t.slice(0, max - 1) + "…" : t
}

function batchItemTitle(item: PlanSaveItemInput): string {
  return planDisplayTitle({ kind: item.kind, body: item.body }) || parsePlanActionBody(item.body)?.focus || item.kind
}

function linkTargetTitle(key: string, batchItems: PlanSaveItemInput[], all: Record<string, SnapshotRecord>): string {
  const inBatch = batchItems.find(b => `${b.uid}.1` === key)
  if (inBatch) return `${SLOT_LABEL[inBatch.item_id as ReviewSlot] || "批次条目"}：${batchItemTitle(inBatch)}（${key}）`
  const rec = all?.[key]
  if (rec) return `${planKindLabel(rec) || rec.kind}：${shortText(headingOf(rec), 40)}（${key}）`
  return key
}

/** 确认页上级预览：对行动使用与重开后一致的 structuralParentKeyOf 规则（含批内新建父项与已有父项），并把参考链接与上级分开。 */
export function confirmItemParentDisplay(
  item: PlanSaveItemInput,
  batchItems: PlanSaveItemInput[],
  all: Record<string, SnapshotRecord>,
  reviewItems?: PlanReviewItem[],
  completedSlots?: ReadonlyMap<string, string>,
): { parentKey: string; parentLabel: string; fromManualRef: boolean; refLinks: string[] } {
  const pk = effectiveParentKeyForBatchItem(item, batchItems, all)
  const refLinks = (item.links || []).filter(k => k !== pk)
  let fromManualRef = false
  if (pk && parsePlanActionBody(item.body) && reviewItems) {
    const ri = reviewItems.find(r => r.slot === "action")
    if (ri && ri.mode === "new") {
      const chainPk = chainParentKeyForReviewSlot(reviewItems, "action", completedSlots)
      fromManualRef = pk !== chainPk
    }
  }
  return { parentKey: pk, parentLabel: pk ? linkTargetTitle(pk, batchItems, all) : "", fromManualRef, refLinks }
}

function SlotCard({ item, rows, all, saving, anyUnknown, progressItem, batchAttempted, onUpdate, onOpenKey }: {
  item: PlanReviewItem
  rows: SnapshotRecord[]
  all: Record<string, SnapshotRecord>
  saving: boolean
  anyUnknown: boolean
  progressItem?: BatchItemProgress
  batchAttempted: boolean
  onUpdate: (slot: ReviewSlot, patch: Partial<PlanReviewItem>) => void
  onOpenKey: (key: string) => void
}) {
  const label = SLOT_LABEL[item.slot]
  const canEditThis = !saving && !anyUnknown && canEditBatchItem(progressItem)
  const modeLocked = !canEditThis || progressItem?.phase === "saved"
  const accent = progressItem?.phase === "saved" ? "var(--series-3)" : progressItem?.phase === "failed" ? "var(--flare)" : progressItem?.phase === "unknown" ? "var(--series-4)" : "var(--glow)"
  const candidates = reviewCandidatesForSlot(item.slot, rows, all, item.existingKey)
  const refOptions = (rows || []).filter(r => Boolean(r && r.key))

  const toggleExtra = (key: string, checked: boolean) => {
    const next = checked ? [...item.extraLinks, key] : item.extraLinks.filter(k => k !== key)
    onUpdate(item.slot, { extraLinks: [...new Set(next)] })
  }

  return (
    <div data-review-slot={item.slot} data-review-phase={progressItem?.phase || "draft"} className="rounded-lg border p-3 flex flex-col gap-2.5 min-w-0" style={{ borderColor: "var(--line-2)", borderLeftWidth: 3, borderLeftColor: accent }}>
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <span className="text-sm font-semibold text-halo">{label}建议</span>
        <select aria-label={`${label}处理方式`} className="!w-auto text-xs !py-1 !px-2" value={item.mode} disabled={modeLocked}
          onChange={e => onUpdate(item.slot, { mode: e.target.value as PlanReviewItem["mode"] })}>
          <option value="new">选用：新建此项</option>
          {item.slot !== "action" && <option value="existing">关联已有（不新建此项）</option>}
          <option value="skip">跳过此项</option>
        </select>
      </div>

      {item.mode === "existing" && item.slot !== "action" ? (
        <label className="text-xs text-ash min-w-0">关联已有{label}的精确版本（下级链接该精确键，不新建本级）
          <select aria-label={`关联已有${label}`} className="mt-1 block w-full font-mono text-xs" value={item.existingKey} disabled={!canEditThis}
            onChange={e => onUpdate(item.slot, { existingKey: e.target.value })}>
            <option value="">请选择已有{label}版本…</option>
            {candidates.map(r => (
              <option key={r.key} value={r.key}>{planKindLabel(r) || (r.kind === "目标" ? "目标" : "项目")} · {shortText(headingOf(r), 44)} · {r.key}</option>
            ))}
          </select>
        </label>
      ) : item.mode === "new" ? (
        <div className="flex flex-col gap-2 min-w-0">
          <label className="text-xs text-ash">{item.slot === "action" ? "行动重点" : `${label}标题`}
            <input className="mt-1 block w-full text-sm" value={item.title} disabled={!canEditThis}
              onChange={e => onUpdate(item.slot, { title: e.target.value })} />
          </label>
          {item.slot === "action" && (
            <label className="text-xs text-ash">下一步行动
              <input className="mt-1 block w-full text-sm" value={item.step} disabled={!canEditThis}
                onChange={e => onUpdate(item.slot, { step: e.target.value })} />
            </label>
          )}
          {item.slot === "milestone" && (
            <label className="text-xs text-ash">达成条件（必填）
              <input className="mt-1 block w-full text-sm" value={item.condition} disabled={!canEditThis}
                onChange={e => onUpdate(item.slot, { condition: e.target.value })} />
            </label>
          )}
          {(item.slot === "goal" || item.slot === "project") && (
            <label className="text-xs text-ash">说明（可选）
              <input className="mt-1 block w-full text-sm" value={item.note} disabled={!canEditThis}
                onChange={e => onUpdate(item.slot, { note: e.target.value })} />
            </label>
          )}
          <label className="text-xs text-ash">时间安排（可选，可写日期或「2027 年春」）
            <input className="mt-1 block w-full text-xs" value={item.when} disabled={!canEditThis} placeholder="如 2027-03-31 或留空"
              onChange={e => onUpdate(item.slot, { when: e.target.value })} />
          </label>
        </div>
      ) : null}

      {item.mode === "new" && (
        <details className="rounded border border-[color:var(--line-1)] px-2 py-1 min-w-0">
          <summary className="cursor-pointer text-xs text-ash">附加参考关联（精确版本，已选 {item.extraLinks.length}）</summary>
          <div className="max-h-[18vh] overflow-auto mt-1.5 space-y-1">
            {refOptions.length === 0 && <p className="m-0 text-xs text-pewter">暂无可关联的其他最新记录。</p>}
            {refOptions.map(r => (
              <label key={r.key} className="flex items-center gap-2 text-xs py-0.5 cursor-pointer min-w-0">
                <input type="checkbox" checked={item.extraLinks.includes(r.key)} disabled={!canEditThis}
                  onChange={e => toggleExtra(r.key, e.target.checked)} />
                <span className="text-pewter shrink-0">{planKindLabel(r) || r.kind}</span>
                <span className="truncate flex-1 text-bone" title={headingOf(r)}>{shortText(headingOf(r), 40)}</span>
                <span className="font-mono text-[10px] text-pewter shrink-0">{r.key.slice(0, 8)}…v{r.version}</span>
              </label>
            ))}
          </div>
        </details>
      )}

      <div className="text-xs break-words" style={{ color: accent }}>
        {reviewItemStatusText(item, progressItem)}
      </div>
      {progressItem?.phase === "saved" && progressItem.key && (
        <div><button type="button" className="action !min-h-[28px] !px-2 text-xs" onClick={() => onOpenKey(progressItem.key)}>打开此精确版本</button></div>
      )}
      {batchAttempted && item.mode === "new" && progressItem && progressItem.phase === "failed" && (
        <p className="m-0 text-[11px] text-pewter">可直接修改上方文字后重试，或把处理方式改为「跳过」不再写入本项。</p>
      )}
    </div>
  )
}
export function PlanReviewPanel(props: PlanReviewPanelProps) {
  const { reviewItems, batchItems, progress, saving, step, hasError, error, notice } = {
    ...props,
    hasError: Boolean(props.error),
  }
  const trackedProgress = syncProgressWithReviewModes(reviewItems, progress)
  for (const it of reviewItems) {
    if (it.mode === "new" && !trackedProgress.some(p => p.itemId === it.itemId)) {
      trackedProgress.push({ itemId: it.itemId, uid: it.uid, phase: "unsent", key: "", reused: false, error: "" })
    }
  }
  const hasUnknown = trackedProgress.some(p => p.phase === "unknown")
  const summary = batchProgressSummary(trackedProgress)
  const newCount = reviewItems.filter(i => i.mode === "new").length
  const progressById = new Map(trackedProgress.map(p => [p.itemId, p]))
  const batchWasAttempted = props.batchAttempted ?? progress.length > 0
  const completedSlots = new Map(trackedProgress.filter(p => p.phase === "saved").map(p => [p.itemId, p.key]))
  const orderedReview = REVIEW_SLOT_ORDER.map(s => reviewItems.find(i => i.slot === s)).filter((x): x is PlanReviewItem => Boolean(x))
  const pendingCount = trackedProgress.filter(p => p.phase !== "saved").length
  const settledNoPending = batchWasAttempted && pendingCount === 0
  const quietBtn = "action !min-h-[34px] !px-2.5 text-xs"

  return (
    <section data-plan-review-panel data-review-step={hasUnknown ? "uncertain" : step} aria-label="规划审阅与写回"
      className="rounded-lg border border-[color:var(--line-2)] bg-[var(--surface-1)] p-3 sm:p-4 flex flex-col gap-3 min-w-0">
      <SectionHead icon={hasUnknown ? Lock : step === "confirm" ? ShieldCheck : Sparkles}
        accent={hasUnknown ? "var(--series-4)" : "var(--series-5)"}
        title={hasUnknown ? "保存结果待核对 · 草稿已锁定" : step === "confirm" ? "写回档案前确认" : "完整规划审阅"} />

      {hasError && <p role="alert" className="m-0 text-xs text-flare break-words">{error}</p>}
      {notice && <p role="status" className="m-0 text-xs text-glow break-words">{notice}</p>}

      {hasUnknown ? (
        <div className="flex flex-col gap-3 min-w-0">
          <div role="alert" className="rounded-md border border-[color:var(--line-2)] p-3 text-xs text-bone leading-relaxed break-words" style={{ background: "var(--surface-2)" }}>
            <p className="m-0 font-semibold text-flare flex items-center gap-1.5"><AlertTriangle size={14} aria-hidden />结果不确定：超时、宿主 trap 或回包异常，部分条目可能已经写入档案。</p>
            <p className="m-0 mt-1">系统不会盲目改写重发：本批草稿已锁定，切档与离开页面也已暂停。请先选「只读核对磁盘」（不写任何文件），或直接「按原条目重试未完成项」（相同编号已写且内容一致时核心自动复用，不重复建版本）。</p>
            {summary.saved > 0 && <p className="m-0 mt-1 text-glow">此前已确认的 {summary.saved} 项保持已写入状态，不会重复写入。</p>}
          </div>
          <div className="flex flex-col gap-2.5">
            {orderedReview.map(it => (
              <SlotCard key={it.slot} item={it} rows={props.rows} all={props.all} saving={saving} anyUnknown
                progressItem={progressById.get(it.itemId)} batchAttempted onUpdate={props.onUpdate} onOpenKey={props.onOpenKey} />
            ))}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={quietBtn} onClick={props.onDiscardDraft} disabled={saving} data-plan-discard>
              放弃剩余草稿并关闭
            </button>
            <button type="button" className="action text-xs" onClick={props.onRefreshReconcile} disabled={saving} data-plan-refresh-reconcile>
              {saving ? "处理中…" : "只读核对磁盘（不写文件）"}
            </button>
            <button type="button" className="action primary text-xs" onClick={props.onRetryOriginal} disabled={saving || pendingCount === 0} data-plan-retry-original>
              <RotateCcw size={14} aria-hidden />{saving ? "重试中…" : `按原条目重试（${pendingCount}）`}
            </button>
          </div>
        </div>
      ) : step === "confirm" ? (
        <div className="flex flex-col gap-3 min-w-0" data-plan-confirm-view>
          <p className="m-0 text-sm text-bone break-words">目标档案：<span className="font-semibold text-halo">{props.bookFolder || "当前档案"}</span>（本地目录）</p>
          <p className="m-0 text-xs text-ash leading-relaxed">
            仅在本人明确确认后写入以下 <strong className="text-halo">{batchItems.length}</strong> 个新建条目。只新增版本文件，不修改或删除已有记录；顺序为目标→项目→里程碑→行动。下方展示预定版本键与链接目标，实际写入后展示的精确键以核心真实返回为准。部分失败时会保留已成功项、逐项标明失败原因，重试不重复。
          </p>
          <ol className="m-0 p-0 list-none flex flex-col gap-2 max-h-[30vh] overflow-auto">
            {batchItems.map((it, idx) => {
              const pinfo = confirmItemParentDisplay(it, batchItems, props.all, reviewItems, completedSlots)
              return (
                <li key={it.item_id} className="rounded border border-[color:var(--line-1)] p-2.5 text-xs min-w-0" data-confirm-item={it.item_id}>
                  <div className="flex flex-wrap gap-x-2 gap-y-0.5 items-center">
                    <span className="font-mono text-pewter">{idx + 1}.</span>
                    <span className="font-semibold text-glow">{SLOT_LABEL[it.item_id as ReviewSlot] || "条目"}</span>
                    <span className="text-bone font-medium break-words">{batchItemTitle(it)}</span>
                  </div>
                  <div className="mt-1 text-pewter font-mono break-all">预定精确键：{it.uid}.1</div>
                  {pinfo.parentKey
                    ? <div className="mt-0.5 text-bone break-words" data-confirm-parent={pinfo.parentKey}>实际结构上级（按保存后重开判定）：{pinfo.parentLabel}</div>
                    : <div className="mt-0.5 text-ash break-words">实际结构上级：无{it.kind === "目标" ? "（顶层目标）" : "（独立条目，可稍后关联）"}</div>}
                  {pinfo.fromManualRef && pinfo.parentKey && (
                    <p className="m-0 mt-1 text-flare leading-snug break-words" data-confirm-inferred-parent>提示：本条行动未由规划层级指定上级，因手工添加的参考关联（或来源参考链接）位于首位而被推断为上述上级；保存后重开将以它为结构上级。若只想作为参考，请返回修改取消该参考链接或在层级中明确选择上级。</p>
                  )}
                  {pinfo.refLinks.length > 0 && (
                    <div className="mt-0.5 text-pewter break-words">参考关联（{pinfo.refLinks.length}，不改变上述上级）：{pinfo.refLinks.map(k => linkTargetTitle(k, batchItems, props.all)).join("；")}</div>
                  )}
                </li>
              )
            })}
          </ol>
          {props.originKey && (
            <p className="m-0 text-xs text-ash break-all">来源精确版本将作为参考链接保留：{props.originKey}</p>
          )}
          <label className="flex items-start gap-2 text-xs text-bone cursor-pointer rounded border border-[color:var(--line-2)] p-2.5">
            <input type="checkbox" checked={props.confirmedChecked} disabled={saving} onChange={e => props.onToggleConfirm(e.target.checked)} />
            <span>本人已核对以上所选条目、层级与目标档案，明确确认把选中的新建规划写入当前档案。</span>
          </label>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="action" onClick={props.onBackEdit} disabled={saving}>返回修改（不写入）</button>
            <button type="button" className="action primary" onClick={props.onConfirmSave} disabled={saving || !props.confirmedChecked || batchItems.length === 0} data-plan-confirm-save>
              {saving ? "正在写入档案…" : "确认写入所选规划"}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3 min-w-0">
          {step === "edit" ? (
            <p className="m-0 text-xs text-ash leading-relaxed">
              逐项审阅 AI 建议：可修改文字、选择「选用：新建此项」「关联已有」或「跳过此项」。关联已有只把已有精确版本作为下级上级/关联，不新建该项；跳过某级时下级自动挂到最近未跳过的层级（里程碑上级始终须为项目）。此处只是本地草稿，未确认写盘前不写任何文件。
            </p>
          ) : (
            <div className="rounded-md border border-[color:var(--line-2)] p-2.5 text-xs flex flex-col gap-1.5 min-w-0" data-plan-result-summary>
              <p className="m-0 font-semibold flex items-center gap-1.5 text-bone">
                {settledNoPending ? <CheckCircle2 size={14} className="text-glow" aria-hidden /> : <AlertTriangle size={14} className="text-flare" aria-hidden />}
                {settledNoPending
                  ? (summary.saved > 0 ? "规划批次已收尾（无剩余待写入项）" : "剩余草稿已全部跳过或关联已有（未写入新条目）")
                  : "批次已处理：部分项尚未写入"}
              </p>
              <p className="m-0 text-ash">
                已写入/复用成功 {summary.saved} 项（其中复用已有 {summary.reused} 项） · 未写入失败 {summary.failed} 项 · 未执行 {summary.unsent} 项 · 计入跟踪合计 {summary.total} 项
              </p>
              {settledNoPending
                ? <p className="m-0 text-pewter">{summary.saved > 0 ? "已确认写入的精确版本均保留在档案中；剩余未写入项已改为跳过或关联已有，不再计入失败或待写。重新打开档案后仍可管理与追溯。" : "本次没有向档案写入新版本（所有剩余草稿均已改为跳过或关联已有），档案与今日输入保持不变。"}</p>
                : <p className="m-0 text-pewter">已成功写入的版本保留且冻结不重复（系统不物理删除、不回滚）；下方未写入项可修改、改为「跳过」或「关联已有」，随后须重新「预览并确认重试」并勾选本人确认后才写入。</p>}
            </div>
          )}

          <div className="flex flex-col gap-2.5">
            {orderedReview.map(it => (
              <SlotCard key={it.slot} item={it} rows={props.rows} all={props.all} saving={saving} anyUnknown={false}
                progressItem={progressById.get(it.itemId)} batchAttempted={batchWasAttempted}
                onUpdate={props.onUpdate} onOpenKey={props.onOpenKey} />
            ))}
          </div>

          {step === "edit" ? (
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className={quietBtn} onClick={props.onClose} disabled={saving} data-plan-review-cancel>取消（不写入）</button>
              <button type="button" className="action primary" onClick={props.onGoConfirm} disabled={saving || newCount === 0} data-plan-go-confirm>
                预览并确认写入（{newCount} 项新建）
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap justify-end gap-2 items-center">
              {props.onOpenPlan && (
                <button type="button" className={quietBtn} onClick={props.onOpenPlan} disabled={saving} data-plan-open-page>在「规划」页查看</button>
              )}
              <button type="button" className={quietBtn} onClick={props.onRefreshReconcile} disabled={saving} data-plan-result-refresh>
                只读核对磁盘
              </button>
              <button type="button" className={quietBtn} onClick={props.onClose} disabled={saving}>关闭</button>
              {pendingCount > 0 && (
                <button type="button" className="action primary" onClick={props.onRetryEdited} disabled={saving} data-plan-retry-edited>
                  <RotateCcw size={14} aria-hidden />{saving ? "处理中…" : `预览并确认重试（${pendingCount}）`}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}