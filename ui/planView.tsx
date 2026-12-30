// Offline plan management view and single-item editor. Reuses Pulse chrome/marks, exact-version links,
// bridge.save for revisions and idempotent bridge.planSave for new record creation.
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import {
  Archive, CheckCircle2, History, Link2, ListTree, Plus, RotateCcw, SquarePen, Target, X,
} from "lucide-react"
import { PageHeader, TabBar } from "./pulse/chrome"
import { Capsule, Section, SectionHead, tint } from "./pulse/marks"
import type { Snapshot, SnapshotRecord } from "./bridge"
import { headingOf, versionsOf } from "./shellNav"
import { isActionRecord } from "./todayModel"
import { PLAN_STATUSES } from "./planFormat"
import { PLAN_TYPE_LABEL, PLAN_TYPE_ORDER, PLAN_STATUS_BUCKETS, buildPlanIndex, actionParentKeyOf, buildPlanSaveValues, classifyPlanRecord, exactAncestorChain, formFromRecord, newPlanForm, parentCandidatesFor, progressSummaryOf, planMatchesFilter, relatedLinksOf, depthInTree, type PlanFormValues, type PlanItemInfo, type PlanIndex, type PlanLifecycleAction, type PlanStatusFilter, type PlanType, type PlanTypeFilter } from "./planModel"
import { executePlanBatchAttempt, generatePlanUid, reconcileBatchWithSnapshot, type BatchItemProgress } from "./planReview"
import { orderFilteredPlanTree, planQuickActionDecision, toSinglePlanItem, type PlanBatchFn, type PlanRefreshFn, type PlanSaveFn } from "./planViewModel"
import { AiPlanner } from "./AiPlanner"

export interface PlanPageProps {
  book: Snapshot
  rows: SnapshotRecord[]
  all: Record<string, SnapshotRecord>
  save: PlanSaveFn
  planBatch: PlanBatchFn
  refreshArchive: PlanRefreshFn
  select: (key: string) => void
  editRaw: (draft: SnapshotRecord) => void
  view: (page: string, key?: string | null) => void
  onLockChange?: (locked: boolean) => void
}

export interface PlanEditorSeed {
  id: number
  values: PlanFormValues
  previousKey: string | null
  notice?: string
  initialError?: string
}

const QUIET = "action !min-h-[32px] !px-2.5 text-xs"
const FIELD_LABEL = "text-xs text-ash"

function statusColor(s: string): string {
  if (s === "已完成") return "var(--series-6)"
  if (s === "已归档") return "var(--pewter)"
  if (s === "普通") return "var(--series-8)"
  return "var(--series-2)"
}

function shortLabel(text: string, max = 56): string {
  const s = (text || "").replace(/\s+/g, " ").trim()
  return s.length > max ? s.slice(0, max - 1) + "…" : s
}

function typeTagOf(r: SnapshotRecord): string {
  const info = classifyPlanRecord(r, {})
  if (info) return info.typeLabel
  return isActionRecord(r) ? "行动" : r.kind
}

export function PlanEditorDialog({ seed, book, rows, all, idx, save, planBatch, refreshArchive, externalBusy = false, onLockChange, onCancel, onSaved }: {
  seed: PlanEditorSeed
  book: Snapshot
  rows: SnapshotRecord[]
  all: Record<string, SnapshotRecord>
  idx: PlanIndex
  save: PlanSaveFn
  planBatch: PlanBatchFn
  refreshArchive: PlanRefreshFn
  externalBusy?: boolean
  onLockChange?: (locked: boolean) => void
  onCancel: () => void
  onSaved: (key: string | null) => void
}) {
  const dialog = useRef<HTMLDialogElement | null>(null)
  const mountedRef = useRef(true)
  const busyRef = useRef(false)
  const lockCbRef = useRef(onLockChange)
  lockCbRef.current = onLockChange
  const progRef = useRef<BatchItemProgress[]>([])
  const frozenItemRef = useRef<ReturnType<typeof toSinglePlanItem> | null>(null)
  const draftUidRef = useRef<string>(generatePlanUid())
  const batchIdRef = useRef<string>("b-" + generatePlanUid())
  const [form, setForm] = useState<PlanFormValues>({ ...seed.values, linkKeys: [...seed.values.linkKeys] })
  const [progressText, setProgressText] = useState(String(seed.values.progress ?? 0))
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [prog, setProg] = useState<BatchItemProgress[]>([])
  const [error, setError] = useState(seed.initialError || "")
  const [notice, setNotice] = useState(seed.notice || "")

  const hasUnknown = prog.some(p => p.phase === "unknown")
  const locked = busy || hasUnknown || externalBusy

  useEffect(() => {
    const el = dialog.current
    if (el && !el.open) el.showModal()
    mountedRef.current = true
    return () => { mountedRef.current = false; lockCbRef.current?.(false) }
  }, [])

  useEffect(() => {
    lockCbRef.current?.(busy || hasUnknown)
  }, [busy, hasUnknown])

  const patch = (p: Partial<PlanFormValues>) => {
    if (locked) return
    setDirty(true)
    setForm(prev => ({ ...prev, ...p }))
    if (error) setError("")
  }

  const close = () => {
    if (locked) return
    if (dirty && !window.confirm("放弃本次未保存的修改？档案中已有内容不会改变。")) return
    onLockChange?.(false)
    onCancel()
  }

  async function runSingleCreate(item: import("./bridge").PlanSaveItemInput, replaceFrozen: boolean) {
    if (busyRef.current) return
    if (replaceFrozen) frozenItemRef.current = { ok: true, item } as const
    busyRef.current = true
    setBusy(true); setError(""); setNotice("")
    try {
      const outcome = await executePlanBatchAttempt({
        progress: progRef.current, items: [item], batchId: batchIdRef.current,
        send: req => planBatch(req),
      })
      if (!mountedRef.current) return
      progRef.current = outcome.progress
      setProg(outcome.progress)
      if (outcome.uncertain) {
        setError("")
        return
      }
      if (outcome.rejected) {
        const msg = "error" in outcome.result ? outcome.result.error : "校验未通过。"
        setError(`未写入任何文件：${msg}（草稿已保留，可修改后重试）`)
        return
      }
      const p = outcome.progress.find(x => x.itemId === item.item_id)
      if (p?.phase === "saved" && p.key) {
        onLockChange?.(false)
        onSaved(p.key)
        return
      }
      setError(p?.error || "写入失败，草稿已保留。")
    } finally {
      busyRef.current = false
      if (mountedRef.current) setBusy(false)
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (locked || busyRef.current) return
    const candidate: PlanFormValues = { ...form, progress: progressText.trim() === "" ? Number.NaN : Number(progressText) }
    if (!seed.previousKey) {
      const built = toSinglePlanItem(candidate, draftUidRef.current, all)
      if ("error" in built) { setError(built.error); return }
      await runSingleCreate(built.item, true)
      return
    }

    const built = buildPlanSaveValues(candidate, all, formUidFromKey(seed.previousKey))
    if ("error" in built) { setError(built.error); return }
    busyRef.current = true
    setBusy(true); setError(""); setNotice("")
    try {
      const res = await save(built.values, seed.previousKey)
      if (!mountedRef.current) return
      if (!res.ok) {
        const msg = res.error || "保存失败，草稿已保留。"
        setError(msg)
        if (msg.includes("无法确认") || msg.includes("只能修订")) {
          setNotice("未能确认修订落盘或档案已有更新：可先点下方「只读刷新档案」核对最新版本；相同 previous 的重复保存不会覆盖已有新版本。")
        }
        return
      }
      onLockChange?.(false)
      onSaved(res.key ?? null)
    } catch {
      if (mountedRef.current) setError("无法确认保存结果，草稿已保留；请先只读刷新档案核对。")
    } finally {
      busyRef.current = false
      if (mountedRef.current) setBusy(false)
    }
  }

  function formUidFromKey(key: string): string | undefined {
    return all[key]?.uid
  }

  async function reconcileSingle() {
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true); setError(""); setNotice("正在只读核对磁盘…")
    try {
      const snap = await refreshArchive()
      if (!mountedRef.current) return
      if ("error" in snap) { setError(snap.error); return }
      const item = frozenItemRef.current && "item" in frozenItemRef.current ? [frozenItemRef.current.item] : []
      const next = reconcileBatchWithSnapshot(progRef.current, item, snap.records)
      progRef.current = next
      setProg(next)
      const p = next.find(x => x.phase === "saved")
      if (p && p.key) {
        onLockChange?.(false)
        onSaved(p.key)
        return
      }
      const stillUnknown = next.some(x => x.phase === "unknown")
      setNotice(stillUnknown ? "部分条目仍不确定。" : "已只读核对磁盘：本条尚未写入，可继续编辑后保存或按原编号重试（未写任何文件）。")
      setError("")
    } finally {
      busyRef.current = false
      if (mountedRef.current) setBusy(false)
    }
  }

  async function discardUncertain() {
    if (busyRef.current) return
    if (!window.confirm("放弃本条未写入草稿并关闭？若此前已部分写入版本，刷新档案即可看到；放弃不会删除任何已有文件。确定关闭吗？")) return
    await refreshArchive().catch(() => null)
    onLockChange?.(false)
    onCancel()
  }

  const selfUid = seed.previousKey ? all[seed.previousKey]?.uid : undefined
  const parentOptions = parentCandidatesFor(form.type, idx, selfUid)
  const parentKeys = new Set(parentOptions.map(p => p.key))
  const linkOptionMap = new Map<string, SnapshotRecord>()
  for (const r of rows || []) if (r && r.uid !== selfUid && !linkOptionMap.has(r.key)) linkOptionMap.set(r.key, r)
  for (const k of form.linkKeys) {
    const r = all[k]
    if (r && r.uid !== selfUid && !linkOptionMap.has(r.key)) linkOptionMap.set(r.key, r)
  }
  const linkOptions = [...linkOptionMap.values()]
  const previewActionLinks = form.parentKey && form.type !== "goal" ? [form.parentKey, ...form.linkKeys] : [...form.linkKeys]
  const previewActionParentKey = form.type === "action" ? actionParentKeyOf({ links: [...new Set(previewActionLinks)] }, all) : ""
  const previewActionParentRec = previewActionParentKey ? all[previewActionParentKey] : undefined
  const typeLabel = PLAN_TYPE_LABEL[form.type]

  return (
    <dialog ref={dialog} className="glass-raised rounded-xl w-[760px] max-w-[94vw] max-h-[88vh] overflow-y-auto p-4 sm:p-6" aria-label={seed.previousKey ? "修订规划条目" : "新建规划条目"}
      onCancel={e => { e.preventDefault(); close() }}>
      <form onSubmit={submit} onChange={() => setDirty(true)} className="flex flex-col gap-3.5 min-w-0">
        <SectionHead icon={SquarePen} accent="var(--glow)" title={seed.previousKey ? "修订规划条目 · 保留旧版" : `新建${typeLabel} · 离线落盘`}
          actions={<button type="button" className="action !p-2 !min-h-[34px]" aria-label="关闭规划编辑器" onClick={close} disabled={locked}><X size={18} /></button>} />

        {seed.previousKey ? (
          <p className="m-0 text-xs text-ash break-words">正在修订精确版本 <span className="font-mono text-halo">{seed.previousKey}</span>；保存将追加新版本，旧版与旧精确链接原样保留。</p>
        ) : (
          <p className="m-0 text-xs text-ash break-words">新建条目使用固定草稿编号幂等写入（版本 1）。若超时或结果不确定，可用原编号核对/重试而不产生重复文件。</p>
        )}
        {notice && <p role="status" className="m-0 text-xs text-glow break-words leading-relaxed">{notice}</p>}

        {hasUnknown && (
          <div role="alert" data-plan-editor-uncertain className="rounded-md border p-3 text-xs text-bone flex flex-col gap-2" style={{ borderColor: "var(--series-4)", background: tint("var(--series-4)", 8) }}>
            <p className="m-0 font-semibold text-flare">结果不确定：本次新建请求超时、trap 或回包异常，条目可能已经写入档案。</p>
            <p className="m-0">已锁定表单内容与关闭操作。请「只读核对磁盘」（不写文件），或用原草稿编号「按原编号重试」（已写且一致时核心自动复用）。</p>
            {prog.map(p => <p key={p.itemId} className="m-0 text-pewter break-words">{p.error || `阶段：${p.phase}`}</p>)}
            <div className="flex flex-wrap justify-end gap-2 mt-1">
              <button type="button" className={QUIET} onClick={discardUncertain} disabled={busy}>放弃并核对关闭</button>
              <button type="button" className="action" onClick={() => { void reconcileSingle() }} disabled={busy}>只读核对磁盘（不写文件）</button>
              <button type="button" className="action primary" disabled={busy || !frozenItemRef.current || !("item" in frozenItemRef.current)}
                onClick={() => { const f = frozenItemRef.current; if (f && "item" in f) void runSingleCreate(f.item, false) }}>按原编号重试</button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className={FIELD_LABEL}>规划类型
            <select className="mt-1 block w-full" value={form.type} disabled={!!seed.previousKey || locked}
              onChange={e => { const t = e.target.value as PlanType; setForm(prev => ({ ...prev, type: t, parentKey: "" })); setDirty(true) }}>
              {PLAN_TYPE_ORDER.map(t => <option key={t} value={t}>{PLAN_TYPE_LABEL[t]}</option>)}
            </select>
          </label>
          <label className={FIELD_LABEL}>状态（本人指定）
            <select className="mt-1 block w-full" value={form.status} disabled={locked} onChange={e => patch({ status: e.target.value as PlanFormValues["status"] })}>
              {PLAN_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className={FIELD_LABEL}>时间安排（发生时间字段）
            <input className="mt-1 block w-full" value={form.when} disabled={locked} placeholder="如 2027-03-31 或 2027 年春"
              onChange={e => patch({ when: e.target.value })} />
          </label>
        </div>
        {form.type === "action" && <p className="m-0 text-[11px] text-pewter">行动与今日页共用格式：今日页显示「进行中 / 已完成」并保留时间安排；「已归档」在规划页显示与恢复。</p>}

        <label className={FIELD_LABEL}>{form.type === "action" ? "行动重点（重点）" : `${typeLabel}标题`}
          <input autoFocus className="mt-1 block w-full text-base" value={form.title} disabled={locked} onChange={e => patch({ title: e.target.value })} placeholder="用一句话写清要推进的事" />
        </label>

        {form.type === "action" && (
          <label className={FIELD_LABEL}>下一步行动
            <input className="mt-1 block w-full" value={form.step} disabled={locked} onChange={e => patch({ step: e.target.value })} placeholder="现在就能开始的一步" />
          </label>
        )}
        {form.type === "milestone" && (
          <label className={FIELD_LABEL}>达成条件（必填，可核对的判定标准）
            <input className="mt-1 block w-full" value={form.condition} disabled={locked} onChange={e => patch({ condition: e.target.value })} placeholder="满足什么可核对条件才算达成" />
          </label>
        )}
        {form.type !== "action" && (
          <label className={FIELD_LABEL}>本人填写进度（0–100 整数，与下级统计分开）
            <input type="number" min={0} max={100} step={1} className="mt-1 block w-full" value={progressText} disabled={locked}
              onChange={e => { setProgressText(e.target.value); setDirty(true); if (error) setError("") }} />
          </label>
        )}
        {(form.type === "goal" || form.type === "project") && (
          <label className={FIELD_LABEL}>说明（背景、理由或范围，可空）
            <input className="mt-1 block w-full" value={form.note} disabled={locked} onChange={e => patch({ note: e.target.value })} />
          </label>
        )}
        <label className={FIELD_LABEL}>{form.type === "action" ? "回看结果（可空）" : form.type === "milestone" ? "实际结果（状态为已完成时必填）" : "结果（可空）"}
          <input className="mt-1 block w-full" value={form.result} disabled={locked} onChange={e => patch({ result: e.target.value })} />
        </label>

        <div className="rounded-md border border-[color:var(--line-2)] p-2.5 flex flex-col gap-1.5">
          <label className={FIELD_LABEL}>上级（精确版本链接，修改关联）
            <select className="mt-1 block w-full font-mono text-xs" value={form.parentKey} disabled={locked || form.type === "goal"}
              onChange={e => patch({ parentKey: e.target.value })}>
              {form.type === "goal" ? <option value="">目标为顶层条目（上级固定为无）</option> : <option value="">无上级（独立条目）</option>}
              {form.parentKey && !parentKeys.has(form.parentKey) && <option value={form.parentKey}>保留当前精确上级：{form.parentKey}</option>}
                {parentOptions.map(p => <option key={p.key} value={p.key}>{p.typeLabel} · {shortLabel(p.title, 44)} · {p.key}</option>)}
            </select>
          </label>
          <p className="m-0 text-[11px] text-pewter">选择上级后会自动作为首位链接写入「关联」；项目上级须为目标，里程碑上级须为普通/规划项目，行动上级可为里程碑/项目/目标。不自动替换成上级最新版以外的键。</p>
          {form.type === "action" && (
            <div className="text-[11px] text-ash break-words" data-action-parent-preview>
              <div>保存后重开结构上级预览：{previewActionParentRec ? `${typeTagOf(previewActionParentRec)} · ${shortLabel(headingOf(previewActionParentRec), 40)}（${previewActionParentKey}）` : previewActionParentKey ? `${previewActionParentKey}` : "无（独立今日行动）"}</div>
              {!form.parentKey && previewActionParentKey && (
                <p className="m-0 mt-1 text-flare font-semibold" data-action-ref-inferred>注意：你未显式选择上级，但手工勾选（或原有保留）的参考关联会被推断为结构上级。若只想作为参考，请取消勾选该目标/项目/里程碑链接，或在上方明确选择上级。</p>
              )}
              {form.parentKey && previewActionParentKey === form.parentKey && (
                <div className="mt-0.5 text-pewter">其余参考勾选排在首位上级之后，保存与重开后不改变该上级。</div>
              )}
            </div>
          )}
        </div>

        <details className="rounded-md border border-[color:var(--line-2)] p-2.5 min-w-0" open={form.linkKeys.length > 0 || linkOptions.length <= 20 || undefined}>
          <summary className="cursor-pointer text-xs font-semibold text-ash">参考关联与证据（精确版本多选，已选 {form.linkKeys.length}）</summary>
          <p className="m-0 mt-1 text-[11px] text-pewter">可关联经历、判断、决策、人物、已有目标/项目/里程碑/行动等；链接精确到所选版本，旧版链接保留原样。勾选本记录之外的其他版本即可建立关联。</p>
          <div className="max-h-[22vh] overflow-auto mt-2 space-y-1">
            {linkOptions.length === 0 && <p className="m-0 text-xs text-pewter p-1">暂无其他可关联记录。</p>}
            {linkOptions.map(r => (
              <label key={r.key} className="flex items-center flex-wrap gap-2 text-xs py-1 px-1 rounded hover:bg-[var(--surface-3)] cursor-pointer">
                <input type="checkbox" checked={form.linkKeys.includes(r.key)} disabled={locked}
                  onChange={e => patch({ linkKeys: e.target.checked ? [...form.linkKeys, r.key] : form.linkKeys.filter(k => k !== r.key) })} />
                <span className="text-pewter shrink-0">{typeTagOf(r)}{!book.latest.includes(r.key) ? " · 旧版" : ""}</span>
                <span className="flex-1 min-w-[120px] break-words text-bone">{shortLabel(headingOf(r), 70)}</span>
                <span className="font-mono text-[11px] text-pewter">{r.key}</span>
              </label>
            ))}
          </div>
        </details>

        {error && <p role="alert" className="m-0 text-xs text-flare break-words">{error}</p>}
        <div className="flex flex-wrap justify-between items-center gap-2">
          <button type="button" className={QUIET} disabled={locked} onClick={() => { void refreshArchive().then(snap => { if ("error" in snap) setError(snap.error); else setNotice("已从磁盘重新读取档案快照（只读，未写入）。") }).catch(() => setError("刷新失败，请重试。")) }}>只读刷新档案</button>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="action" onClick={close} disabled={locked}>取消</button>
            <button type="submit" className="action primary" disabled={locked}>{busy ? "保存中…" : seed.previousKey ? "保存为新版本" : "确认新建并写入"}</button>
          </div>
        </div>
      </form>
    </dialog>
  )
}
export function PlanPage(props: PlanPageProps) {
  const { book, rows, all, save, planBatch, refreshArchive, select, editRaw, onLockChange } = props
  const idx = useMemo(() => buildPlanIndex(rows, all), [rows, all])
  const [typeFilter, setTypeFilter] = useState<PlanTypeFilter>("全部")
  const [statusFilter, setStatusFilter] = useState<PlanStatusFilter>("全部")
  const [query, setQuery] = useState("")
  const [pickedKey, setPickedKey] = useState<string | null>(null)
  const [editorSeed, setEditorSeed] = useState<PlanEditorSeed | null>(null)
  const [editorLock, setEditorLock] = useState(false)
  const [aiLock, setAiLock] = useState(false)
  const [quickBusy, setQuickBusy] = useState(false)
  const quickBusyRef = useRef(false)
  const [pageError, setPageError] = useState("")
  const [pageNotice, setPageNotice] = useState("")
  const editorSeqRef = useRef(0)
  const lockCbRef = useRef(onLockChange)
  lockCbRef.current = onLockChange

  const editorOpen = editorSeed !== null
  useEffect(() => {
    lockCbRef.current?.(editorOpen || editorLock || quickBusy || aiLock)
  }, [editorOpen, editorLock, quickBusy, aiLock])
  useEffect(() => () => { lockCbRef.current?.(false) }, [])

  const typeScoped = useMemo(() => idx.items.filter(i => typeFilter === "全部" || i.type === typeFilter), [idx.items, typeFilter])
  const filtered = useMemo(() => idx.items.filter(i => planMatchesFilter(i, { type: typeFilter, status: statusFilter, query })), [idx, typeFilter, statusFilter, query])
  const ordered = useMemo(() => orderFilteredPlanTree(filtered, idx), [filtered, idx])

  const selectedRecord = (pickedKey && all[pickedKey]) ? all[pickedKey] : ordered[0]?.record
  const detailInfo = selectedRecord ? classifyPlanRecord(selectedRecord, all) : null

  function openExact(key: string) {
    if (!all[key]) return
    setPickedKey(key)
  }

  function startNew(type: PlanType, parentKey = "") {
    if (quickBusyRef.current || editorOpen || aiLock) return
    editorSeqRef.current += 1
    setEditorSeed({
      id: editorSeqRef.current,
      values: newPlanForm(type, { parentKey: type === "goal" ? "" : parentKey }),
      previousKey: null,
    })
  }

  function openEditorFor(info: PlanItemInfo, overrides: Partial<PlanFormValues> = {}, initialError = "", noticeText = "") {
    if (quickBusyRef.current || aiLock) return
    const base = formFromRecord(info)
    const notice = info.legacy
      ? "这是旧普通记录（正文无规划首行标记）。在规划页保存会生成带规范规划字段的新版本，原普通正文与旧精确版本完整保留；若只想改普通原文，请用「普通编辑器修订正文」。"
      : info.invalidFormat
        ? "当前版本首行带规划标记但格式不符合规范，打开档案不受影响。请补齐字段后保存修复版（另存为新版本，不覆盖原件）。"
        : noticeText
    editorSeqRef.current += 1
    setEditorSeed({
      id: editorSeqRef.current,
      values: { ...base, ...overrides },
      previousKey: info.key,
      notice,
      initialError,
    })
  }

  async function runQuick(info: PlanItemInfo, action: PlanLifecycleAction) {
    if (quickBusyRef.current || editorOpen || aiLock) return
    const decision = planQuickActionDecision(info, action, all)
    if (decision.kind === "editor") {
      editorSeqRef.current += 1
      setEditorSeed({ id: editorSeqRef.current, values: decision.form, previousKey: info.key, initialError: decision.error, notice: "快捷操作前需要先补齐以下信息（系统不编造结果）。" })
      return
    }
    quickBusyRef.current = true
    setQuickBusy(true); setPageError(""); setPageNotice("")
    try {
      const res = await save(decision.values, info.key)
      if (!res.ok) {
        setPageError(res.error || "保存失败，未写入任何改动。")
        return
      }
      const actionLabel = action === "complete" ? "完成" : action === "reopen" ? "重新打开" : action === "archive" ? "归档" : "恢复"
      setPageNotice(`已${actionLabel}并写入新版本${res.key ? "：" : ""}${res.key ? `（${res.key}）` : ""}，旧版本与历史链接保留。`)
      if (res.key) setPickedKey(res.key)
    } catch {
      setPageError("无法确认保存结果，草稿未受影响；请点「只读刷新档案」核对后再操作。")
    } finally {
      quickBusyRef.current = false
      setQuickBusy(false)
    }
  }

  const uiLocked = editorOpen || editorLock || quickBusy || aiLock
  const typeTabs = [{ id: "全部", label: "全部", hint: String(idx.items.length) }, ...PLAN_TYPE_ORDER.map(t => ({
    id: t as string, label: PLAN_TYPE_LABEL[t], hint: String(idx.items.filter(i => i.type === t).length),
  }))]
  const statusOptions: Array<"全部" | (typeof PLAN_STATUS_BUCKETS)[number]> = ["全部", ...PLAN_STATUS_BUCKETS]

  return (
    <div className="flex flex-col gap-5 min-w-0" data-plan-page>
      <PageHeader icon={ListTree} title="规划管理"
        subtitle={`离线本地档案 · 目标/项目/里程碑/行动共 ${idx.items.length} 条最新版（里程碑不计入普通项目）· 全部变更追加新版本、不物理删除`}
        actions={<>
          <button type="button" className="action !min-h-[34px] text-xs" disabled={uiLocked} onClick={() => startNew("goal")}><Plus size={14} />新建目标</button>
          <button type="button" className="action !min-h-[34px] text-xs" disabled={uiLocked} onClick={() => startNew("project")}><Plus size={14} />新建项目</button>
          <button type="button" className="action !min-h-[34px] text-xs" disabled={uiLocked} onClick={() => startNew("milestone")}><Plus size={14} />新建里程碑</button>
          <button type="button" className="action !min-h-[34px] text-xs" disabled={uiLocked} onClick={() => startNew("action")}><Plus size={14} />新建行动</button>
          <button type="button" className="action !min-h-[34px] text-xs" disabled={uiLocked} title="从磁盘只读重新加载当前档案（不写文件）"
            onClick={() => { void refreshArchive().then(snap => { if ("error" in snap) setPageError(snap.error); else setPageNotice("已从磁盘只读刷新档案快照（未写任何文件）。") }).catch(() => setPageError("刷新失败，请重试。")) }}>刷新档案</button>
        </>} />

      <Section name="plan-ai-entry" accent="var(--series-5)">
        <div className="flex flex-wrap items-center justify-between gap-3 p-1 min-w-0">
          <div className="text-xs text-ash max-w-[680px] leading-relaxed min-w-[220px]">
            <strong className="text-bone">AI 规划建议（可选、离线手工始终可用）：</strong>发送前仍需单独确认提示词；返回建议后可逐项修改、选用（新建）、关联已有目标/项目/里程碑或跳过，写回前再次确认。未配置或断网时上方手工新建、关联、归档等全部可用。
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <AiPlanner text="" save={save} onSaved={() => setPageNotice("已通过快捷路径加入一条今日行动（同时显示在今日页）。")}
              triggerLabel="AI 规划建议" defaultFullPlan book={book} rows={rows} all={all}
              planBatch={planBatch} refreshArchive={refreshArchive}
              onPlanLockChange={setAiLock} onOpenKey={key => openExact(key)} />
          </div>
        </div>
      </Section>

      <Section name="plan-filters" accent="var(--series-2)">
        <div className="flex flex-col gap-3 p-1 min-w-0">
          <TabBar tabs={typeTabs} active={typeFilter as string} onChange={id => setTypeFilter(id as PlanTypeFilter)} />
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-pewter">状态：</span>
            {statusOptions.map(s => {
              const count = s === "全部" ? typeScoped.length : typeScoped.filter(i => i.status === s).length
              const active = statusFilter === s
              return (
                <button key={s} type="button" aria-pressed={active} data-plan-status-filter={s}
                  onClick={() => setStatusFilter(s)} className={"rounded-md px-2.5 py-1 border cursor-pointer " + (active ? "border-[color:var(--glow)] text-halo font-semibold" : "border-[color:var(--line-2)] text-ash")}>
                  {s === "全部" ? "全部状态" : s} <span className="font-mono text-pewter">{count}</span>
                </button>
              )
            })}
            <label className="ml-auto relative min-w-[220px] flex-1 sm:flex-none sm:w-72 text-ash">
              <span className="sr-only">搜索规划条目</span>
              <input type="search" aria-label="搜索规划条目" value={query} onChange={e => setQuery(e.target.value)}
                placeholder="搜索标题、条件、说明、结果或时间" className="w-full text-xs !py-1.5" />
            </label>
            {query && <button type="button" className={QUIET} onClick={() => setQuery("")}>清空</button>}
          </div>
          <p className="m-0 text-[11px] text-pewter">「普通」表示旧普通目标/项目（未设规划状态与百分比进度）；「已归档」不会删除，可在此筛选并恢复。搜索只匹配语义字段，不会命中格式头或内部标记。</p>
        </div>
      </Section>

      {pageError && <p role="alert" className="m-0 text-xs text-flare rounded-md border border-[color:var(--line-2)] p-3 break-words">{pageError}</p>}
      {pageNotice && <p role="status" className="m-0 text-xs text-glow rounded-md border border-[color:var(--line-2)] p-3 break-words">{pageNotice}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(280px,360px)_minmax(0,1fr)] gap-5 items-start min-w-0">
        <Section name="plan-list" accent="var(--glow)">
          <SectionHead icon={ListTree} title="规划条目" accent="var(--glow)" meta={`${ordered.length} / ${idx.items.length}`} />
          <div className="max-h-[62vh] overflow-auto space-y-1 -mx-1 px-1">
            {ordered.length === 0 && (
              <div className="py-6 px-2 text-xs text-ash space-y-3">
                <p className="m-0">{idx.items.length === 0 ? "还没有规划条目。可新建目标、项目、里程碑或行动，也可直接关联已有普通目标/项目。" : "当前筛选条件下没有匹配的规划条目。"}</p>
                {idx.items.length === 0
                  ? <button type="button" className="action primary" onClick={() => startNew("goal")}><Plus size={14} />新建第一个目标</button>
                  : <button type="button" className={QUIET} onClick={() => { setTypeFilter("全部"); setStatusFilter("全部"); setQuery("") }}>重置筛选</button>}
              </div>
            )}
            {ordered.map(info => {
              const active = selectedRecord?.key === info.key || (!!selectedRecord && selectedRecord.uid === info.uid && !pickedKey)
              const depth = Math.min(depthInTree(info, idx), 6)
              return (
                <button key={info.key} type="button" onClick={() => openExact(info.key)} aria-current={active}
                  data-plan-item-key={info.key} data-plan-type={info.type}
                  className={"w-full text-left rounded-lg px-3 py-2 border cursor-pointer min-w-0 " + (active ? "border-[color:var(--glow)] bg-[var(--surface-2)]" : "border-transparent hover:bg-[var(--surface-1)]")}>
                  <span className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <Capsule color="var(--series-2)">{info.typeLabel}</Capsule>
                    <Capsule color={statusColor(info.status)}>{info.status}</Capsule>
                    {info.legacy && <Capsule color="var(--series-8)">旧普通</Capsule>}
                    {info.invalidFormat && <Capsule color="var(--flare)">格式无效</Capsule>}
                    <span className="ml-auto font-mono text-pewter">v{info.record.version}</span>
                  </span>
                  <span className="block mt-1.5 text-sm text-bone font-medium break-words leading-snug">{info.title}</span>
                  <span className="block mt-1 text-[11px] text-pewter break-words">
                    {depth > 0 ? `└ 下级层级 ${depth} · ` : ""}时间 {info.schedule || "未填"}
                    {info.progress !== null ? ` · 进度 ${info.progress}%` : info.type !== "action" ? " · 未设百分比" : ""}
                  </span>
                </button>
              )
            })}
          </div>
        </Section>

        <div className="min-w-0">
          <PlanDetail record={selectedRecord} info={detailInfo} idx={idx} book={book} all={all} uiLocked={uiLocked}
            inFilter={!!selectedRecord && ordered.some(i => i.key === selectedRecord.key)} hasFilter={typeFilter !== "全部" || statusFilter !== "全部" || query.trim() !== ""}
            onOpenExact={openExact} onEdit={openEditorFor} onQuick={runQuick} onStartNewChild={(type, pk) => startNew(type, pk)}
            onSelectGlobal={select} onEditRaw={editRaw} />
        </div>
      </div>

      {editorSeed && (
        <PlanEditorDialog key={editorSeed.id} seed={editorSeed} book={book} rows={rows} all={all} idx={idx}
          save={save} planBatch={planBatch} refreshArchive={refreshArchive} externalBusy={quickBusy || aiLock}
          onLockChange={setEditorLock}
          onCancel={() => { setEditorSeed(null); setEditorLock(false) }}
          onSaved={key => {
            setEditorSeed(null); setEditorLock(false)
            if (key) { setPickedKey(key); setPageNotice(`已写入精确版本 ${key}；旧版本保留，可随时在「历史版本」回看。`) }
          }} />
      )}
    </div>
  )
}

function PlanDetail({ record, info, idx, book, all, uiLocked, inFilter, hasFilter, onOpenExact, onEdit, onQuick, onStartNewChild, onSelectGlobal, onEditRaw }: {
  record: SnapshotRecord | undefined
  info: PlanItemInfo | null
  idx: PlanIndex
  book: Snapshot
  all: Record<string, SnapshotRecord>
  uiLocked: boolean
  inFilter: boolean
  hasFilter: boolean
  onOpenExact: (key: string) => void
  onEdit: (info: PlanItemInfo) => void
  onQuick: (info: PlanItemInfo, action: PlanLifecycleAction) => void
  onStartNewChild: (type: PlanType, parentKey: string) => void
  onSelectGlobal: (key: string) => void
  onEditRaw: (record: SnapshotRecord) => void
}) {
  if (!record) {
    return (
      <Section name="plan-detail-empty" accent="var(--pewter)">
        <SectionHead icon={ListTree} title="规划详情" accent="var(--pewter)" />
        <p className="m-0 text-sm text-ash">选择左侧任一规划条目查看上下级、达成条件、进展、精确关联与历史版本；也可点击上方新建目标开始。</p>
      </Section>
    )
  }
  const isLatest = book.latest.includes(record.key)
  const versions = versionsOf(record, all)
  const latestRec = info ? idx.latestByUid.get(info.uid) : undefined
  const chain = exactAncestorChain(record, all, idx.latestByUid)
  const links = relatedLinksOf(record, all)
  const children = info ? (idx.childrenByUid.get(info.uid) || []) : []
  const ps = info ? progressSummaryOf(info, idx) : null

  return (
    <Section name="plan-detail" accent={isLatest ? "var(--glow)" : "var(--pewter)"}>
      <SectionHead icon={Target}
        title={<span>{info ? `${info.typeLabel} · 详情` : `${record.kind} · 关联记录`}{!isLatest ? "（历史精确版本）" : ""}</span>}
        accent={isLatest ? "var(--glow)" : "var(--pewter)"}
        meta={<span className="font-mono">v{record.version}</span>} />

      <div className="flex flex-col gap-4 mt-2 min-w-0" data-plan-detail-key={record.key}>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Capsule color="var(--series-2)">{info ? info.typeLabel : record.kind}</Capsule>
          {info && <Capsule color={statusColor(info.status)}>{info.status}</Capsule>}
          {info?.legacy && <Capsule color="var(--series-8)">旧普通记录</Capsule>}
          {info?.invalidFormat && <Capsule color="var(--flare)">格式无效 · 可修复另存</Capsule>}
          <Capsule color={isLatest ? "var(--series-6)" : "var(--pewter)"}>{isLatest ? `最新版 v${record.version}` : `历史版 v${record.version}`}</Capsule>
        </div>

        <div className="text-xs text-ash flex flex-wrap gap-x-4 gap-y-1">
          <span>时间安排：<strong className="text-bone font-medium">{record.when || "未填写"}</strong></span>
          <span>保存于 {record.created.slice(0, 16).replace("T", " ")}</span>
          <span className="font-mono break-all">精确键 {record.key}</span>
        </div>

        {!inFilter && hasFilter && (
          <p className="m-0 text-xs text-pewter">当前详情来自精确选择，不在左侧筛选结果内；不会自动替换链接版本。</p>
        )}
        {!isLatest && latestRec && (
          <div className="rounded-md border border-[color:var(--line-2)] p-2.5 text-xs text-ash flex flex-wrap items-center justify-between gap-2" style={{ background: "var(--surface-1)" }}>
            <span>正在查看不可变的历史精确版本；历史关联保持原样。</span>
            <button type="button" className={QUIET} onClick={() => onOpenExact(latestRec.key)}>打开最新版</button>
          </div>
        )}

        {info && (
          <>
            <div className="rounded-md border border-[color:var(--line-1)] p-3 flex flex-col gap-1.5 text-xs">
              <div className="font-semibold text-bone">进展口径分开显示</div>
              {info.progress !== null ? (
                <div className="flex flex-col gap-1">
                  <span className="text-ash">本人填写进度：<strong className="text-halo">{info.progress}%</strong></span>
                  <div className="h-1.5 rounded bg-[var(--surface-3)] overflow-hidden"><div style={{ width: `${info.progress}%`, background: "var(--glow)" }} /></div>
                </div>
              ) : info.type !== "action" ? (
                <p className="m-0 text-pewter">{info.legacy ? "普通目标/项目未填写规划百分比，不推测进度。" : "当前版本未提供有效进度百分比。"}</p>
              ) : null}
              {ps && (
                <p className="m-0 text-ash leading-relaxed">
                  下级状态计数（按当前最新版下级计算，非本人手填）：直接下级 {ps.direct.total} 项（进行中 {ps.direct.active} · 已完成 {ps.direct.done} · 已归档 {ps.direct.archived} · 普通 {ps.direct.legacy}）
                  {ps.actions.total > 0 ? `；下属行动 ${ps.actions.total} 项（已完成 ${ps.actions.done} / 进行中 ${ps.actions.active} / 已归档 ${ps.actions.archived}）` : ""}
                </p>
              )}
            </div>

            {info.type === "milestone" && (
              <div className="rounded-md border border-[color:var(--line-1)] p-3 text-xs">
                <div className="font-semibold text-halo mb-1">达成条件</div>
                <p className="m-0 text-bone whitespace-pre-wrap break-words">{info.condition || "（未填写有效达成条件）"}</p>
              </div>
            )}
            {info.type === "action" && (
              <div className="rounded-md border border-[color:var(--line-1)] p-3 text-xs">
                <div className="font-semibold text-halo mb-1">下一步</div>
                <p className="m-0 text-bone break-words">{info.step || "（未填写）"}</p>
              </div>
            )}
            {(info.type === "goal" || info.type === "project") && info.note && (
              <div className="text-xs"><span className="font-semibold text-halo">说明：</span><span className="text-bone break-words">{info.note}</span></div>
            )}
            <div className="text-xs">
              <span className="font-semibold text-halo">{info.type === "action" ? "回看结果：" : "结果："}</span>
              <span className="text-bone break-words">{info.result || "（尚未填写）"}</span>
            </div>
          </>
        )}

        {!info && (
          <div className="text-xs text-pewter">
            <p className="m-0 mb-2">这是作为参考关联打开的非规划记录精确版本（只读预览）：</p>
            <article className="whitespace-pre-wrap break-words text-sm text-bone leading-7">{record.body}</article>
          </div>
        )}

        <div className="flex flex-wrap gap-2 items-center pt-1">
          <button type="button" className="action primary !min-h-[32px] text-xs" disabled={uiLocked || !isLatest} onClick={() => info && onEdit(info)} title={!isLatest ? "请先打开最新版再修订" : "编辑字段、上级与关联"}>
            <SquarePen size={14} />编辑字段与关联
          </button>
          {info && info.status !== "已完成" && (
            <button type="button" className="action !min-h-[32px] text-xs" disabled={uiLocked || !isLatest} onClick={() => onQuick(info, "complete")} data-plan-quick="complete"><CheckCircle2 size={14} />完成</button>
          )}
          {info && info.status === "已完成" && (
            <button type="button" className="action !min-h-[32px] text-xs" disabled={uiLocked || !isLatest} onClick={() => onQuick(info, "reopen")} data-plan-quick="reopen"><RotateCcw size={14} />重新打开</button>
          )}
          {info && info.status !== "已归档" && (
            <button type="button" className="action !min-h-[32px] text-xs" disabled={uiLocked || !isLatest} onClick={() => onQuick(info, "archive")} data-plan-quick="archive"><Archive size={14} />归档</button>
          )}
          {info && info.status === "已归档" && (
            <button type="button" className="action !min-h-[32px] text-xs" disabled={uiLocked || !isLatest} onClick={() => onQuick(info, "restore")} data-plan-quick="restore"><RotateCcw size={14} />恢复</button>
          )}
          {info && info.type !== "action" && (
            <button type="button" className={QUIET} disabled={uiLocked || !isLatest}
              onClick={() => onStartNewChild(info.type === "goal" ? "project" : info.type === "project" ? "milestone" : "action", record.key)}>
              <Plus size={14} />新建下级{info.type === "goal" ? "项目" : info.type === "project" ? "里程碑" : "行动"}
            </button>
          )}
          <button type="button" className={QUIET} disabled={uiLocked || !isLatest} title={isLatest ? "用普通 Markdown 编辑器修订原文" : "历史版本只读，修订请打开最新版"} onClick={() => onEditRaw(record)}>
            普通编辑器修订正文
          </button>
          <button type="button" className={QUIET} disabled={uiLocked} onClick={() => onSelectGlobal(record.key)}>在全部档案打开</button>
        </div>

        <div className="rounded-md border border-[color:var(--line-1)] p-3 flex flex-col gap-2 text-xs">
          <div className="font-semibold text-halo flex items-center gap-1.5"><History size={14} />上级链（逐层精确版本链接）</div>
          {chain.length === 0 ? <p className="m-0 text-pewter">无上级{info?.type === "goal" ? "（顶层目标）" : "（独立条目）"}。</p> : (
            <ul className="m-0 p-0 list-none flex flex-col gap-1">
              {chain.map((node, i) => (
                <li key={`${node.key}-${i}`}>
                  {node.missing || !node.record ? (
                    <p className="m-0 text-flare break-all">缺失精确版本 {node.key}</p>
                  ) : (
                    <button type="button" className="w-full text-left rounded px-2 py-1.5 hover:bg-[var(--surface-1)] flex flex-wrap items-center gap-1.5 cursor-pointer"
                      onClick={() => onOpenExact(node.key)} title={`打开精确版本 ${node.key}`}>
                      <span className="text-pewter">{i + 1}.</span>
                      <Capsule color="var(--series-2)">{typeTagOf(node.record)}</Capsule>
                      <span className="text-bone break-words">{shortLabel(headingOf(node.record), 64)}</span>
                      <span className="font-mono text-pewter ml-auto">{node.key}</span>
                      {node.stale && <span className="text-flare">链接旧版（最新 {node.latestKey}）</span>}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {info && (
            <>
              <div className="font-semibold text-halo mt-2">直接下级（{children.length}，展示各条最新版）</div>
              {children.length === 0 ? <p className="m-0 text-pewter">暂无直接下级。可点「新建下级」或修订其他条目的上级关联到这里。</p> : (
                <div className="flex flex-col gap-1">
                  {children.map(child => (
                    <button key={child.key} type="button" onClick={() => onOpenExact(child.key)} className="w-full text-left rounded px-2 py-1.5 hover:bg-[var(--surface-1)] flex flex-wrap items-center gap-1.5 cursor-pointer">
                      <Capsule color="var(--series-2)">{child.typeLabel}</Capsule>
                      <Capsule color={statusColor(child.status)}>{child.status}</Capsule>
                      <span className="text-bone break-words">{shortLabel(child.title, 56)}</span>
                      <span className="ml-auto text-pewter text-[11px]">{child.parentKey === record.key ? "链接此精确版" : "链接本条目其他版本"}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex flex-col gap-2 text-xs">
          <div className="font-semibold text-halo flex items-center gap-1.5"><Link2 size={14} />该精确版本的关联（{links.length}）</div>
          {links.length === 0 ? <p className="m-0 text-pewter">无精确关联。</p> : (
            <div className="flex flex-col gap-1">
              {links.map(l => l.record ? (
                <button key={l.key} type="button" onClick={() => onOpenExact(l.key)} className="text-left rounded px-2 py-1 hover:bg-[var(--surface-1)] flex flex-wrap items-center gap-2 cursor-pointer">
                  <span className="text-pewter">{typeTagOf(l.record)}</span>
                  <span className="text-bone break-words">{shortLabel(headingOf(l.record), 60)}</span>
                  <span className="font-mono text-pewter">{l.key}</span>
                  {!l.isLatest && l.latestKey && <span className="text-flare">旧版引用（最新 {l.latestKey}）</span>}
                </button>
              ) : <p key={l.key} className="m-0 text-flare">关联版本 {l.key} 不在当前快照中</p>)}
            </div>
          )}
        </div>

        <details className="rounded-md border border-[color:var(--line-1)] p-2.5 text-xs" open={versions.length > 1 || undefined}>
          <summary className="cursor-pointer font-semibold text-ash">历史版本与精确版本追溯（{versions.length} 个版本）</summary>
          <p className="m-0 mt-1 text-[11px] text-pewter">所有修订与状态变化均追加新版本，旧版本文件从不删除或覆盖。点击任一版本查看当时正文与当时链接。</p>
          <div className="flex flex-col gap-1 mt-2 max-h-[22vh] overflow-auto">
            {versions.map(v => (
              <button key={v.key} type="button" onClick={() => onOpenExact(v.key)}
                className={"text-left rounded px-2 py-1 flex flex-wrap gap-2 cursor-pointer " + (v.key === record.key ? "bg-[var(--surface-2)] text-halo font-semibold" : "text-bone hover:bg-[var(--surface-1)]")}>
                <span className="font-mono">第 {v.version} 版</span>
                <span>{book.latest.includes(v.key) ? "当前最新" : "历史"}</span>
                <span className="text-pewter">{v.created.slice(0, 16).replace("T", " ")}</span>
                <span className="font-mono text-pewter ml-auto">{v.key}</span>
              </button>
            ))}
          </div>
        </details>

        <details className="text-xs">
          <summary className="cursor-pointer text-pewter">查看该精确版本原始 Markdown 正文</summary>
          <article className="mt-2 p-3 rounded border border-[color:var(--line-1)] whitespace-pre-wrap break-words leading-7 text-sm text-bone">{record.body}</article>
        </details>
      </div>
    </Section>
  )
}