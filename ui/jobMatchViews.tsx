import { useMemo, useRef, useState, useEffect, type FormEvent } from "react"
import { BookOpen, BriefcaseBusiness, Check, Plus, Search, SquarePen, X } from "lucide-react"
import { Section, SectionHead, Capsule } from "./pulse/marks"
import type { SaveValues, Snapshot, SnapshotRecord } from "./bridge"
import {
  JOB_JD_HEADER, decomposeJdText, formatJobJdBody, isJobJdRecord, jdCheckAt, jdDraftLinks,
  matchJobRequirements, parseJobJdBody, setRequirementKeys, setRequirementReviewed, canDiscardUnsaved,
  type JobJdDraft, type LinkedEvidenceView, type RequirementMatch, type RequirementStatus,
} from "./jobMatchModel"
import { GOOD, WARN, QUIET, kindColor, statusAccent, titleOf } from "./workViewModel"
import { isPlainJobRecord } from "./resumeModel"

export type SaveFn = (values: SaveValues, previous: string | null) => Promise<{ ok: true; key: string | null } | { ok: false; error: string }>

export type JdEditorSeed = {
  previousKey: string | null   // 保存时修订的上一版精确 key（须为最新版）
  baseLabel: string            // 内容来源说明（用于提示正在基于哪一版修订）
  uid: string
  when: string
  draft: JobJdDraft
}

const statusColor = (s: RequirementStatus) => s === "已支持" ? GOOD : s === "待核实" ? WARN : QUIET

export function statusBadgeColor(status: string): string {
  if (status === "已支持" || status === "已核对" || status === "原文当前版" || status === "已确认") return GOOD
  return statusAccent(status)
}

function useModal(open: boolean) {
  const ref = useRef<HTMLDialogElement | null>(null)
  useEffect(() => { const el = ref.current; if (open && el && !el.open) el.showModal() }, [open])
  return ref
}

/** 要求文本增删改后按原文精确对应保留已有核对项；文本变化的要求自动清空旧核对（需重新确认）。 */
export function remapChecks(oldDraft: JobJdDraft, newReqs: string[]) {
  const used = new Set<number>()
  const checks: Array<{ reqIndex: number; reviewed: boolean; keys: string[] }> = []
  for (let i = 0; i < newReqs.length; i++) {
    const j = oldDraft.requirements.findIndex((t, idx) => t === newReqs[i] && !used.has(idx))
    if (j >= 0) {
      used.add(j)
      const c = jdCheckAt(oldDraft, j + 1)
      checks.push({ reqIndex: i + 1, reviewed: c.reviewed, keys: [...c.keys] })
    }
  }
  return checks
}

export function JdEditorDialog({ seed, plainJobs, save, cancel, saved }: {
  seed: JdEditorSeed
  plainJobs: SnapshotRecord[]
  save?: SaveFn
  cancel: () => void
  saved: (key: string | null, draft: JobJdDraft) => void
}) {
  const dialog = useModal(true)
  const [title, setTitle] = useState(seed.draft.title)
  const [reqs, setReqs] = useState<string[]>([...seed.draft.requirements])
  const [rawText, setRawText] = useState(seed.draft.requirements.join("\n"))
  const [notice, setNotice] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)

  const close = () => { if (!busy && (!dirty || window.confirm("放弃未保存的岗位 JD 修改？"))) cancel() }
  const activeChecks = remapChecks(seed.draft, reqs)

  const runDecompose = () => {
    const list = decomposeJdText(rawText)
    if (!list.length) { setNotice("未从文本中拆解出可识别的要求条目，请检查是否包含职责或要求内容。"); return }
    setReqs(list)
    setDirty(true)
    setNotice(`本地拆解出 ${list.length} 条候选要求（不联网、不上传），可直接增删改校正后再保存。`)
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError("")
    let draft: JobJdDraft
    let body: string
    try {
      draft = { title, requirements: reqs, checks: activeChecks }
      body = formatJobJdBody(draft)
    } catch (err) {
      setError(err instanceof Error ? err.message : "格式校验失败。")
      return
    }
    const links = jdDraftLinks(draft)
    if (links.length > 256) { setError("关联依据总数超过 256 条上限，请减少单条要求的关联数量。"); return }
    if (!save) { setError("桌面保存接口未连接，请在桌面应用内保存。"); return }
    setBusy(true)
    try {
      const result = await save({ kind: "求职", when: seed.when, state: "", body, links }, seed.previousKey)
      if ("error" in result) { setError(result.error); return }
      saved(result.key, draft)
    } catch {
      setError("无法确认保存结果，请保留正文并检查档案。")
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="glass-raised rounded-xl w-[880px] p-4 sm:p-6" aria-label="岗位 JD 编辑"
      onCancel={e => { e.preventDefault(); close() }}>
      <form onSubmit={submit} onChange={() => setDirty(true)} className="flex flex-col gap-4">
        <SectionHead icon={SquarePen} accent="var(--hand)" title={seed.previousKey ? "修订岗位 JD · 追加新版本" : "录入岗位 JD"}
          actions={<button type="button" className="action !p-2 !min-h-[34px]" aria-label="关闭岗位编辑器" onClick={close}><X size={18} /></button>} />
        {seed.previousKey && (
          <p className="m-0 text-xs text-ash leading-6">
            基于 {seed.baseLabel} 的内容，保存后追加到最新版的下一版（previous = <span className="font-mono">{seed.previousKey}</span>），旧版本与旧关联全部保留。
          </p>
        )}
        <p className="m-0 text-xs text-ash leading-6">
          岗位 JD 保存在本地档案的「求职」记录中（正文首行 <span className="font-mono">{JOB_JD_HEADER}</span>），可在普通编辑器中直接阅读。本地拆解仅在当前页面完成，不联网、不调用外部 AI。
        </p>

        <label className="text-sm">岗位名称（必填）
          <input className="block w-full mt-1" value={title} onChange={e => { setTitle(e.target.value); setDirty(true) }} placeholder="例如：流程改进专员" />
        </label>

        <div className="rounded-lg border border-[color:var(--line-1)] p-3 space-y-2" style={{ background: "var(--surface-1)" }}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-halo">原始 JD 文本（用于本地拆解候选要求）</span>
            <div className="flex flex-wrap items-center gap-2">
              {plainJobs.length > 0 && (
                <select aria-label="从已有求职记录提取正文" className="!py-1 !px-2 text-xs max-w-[240px]" value=""
                  onChange={e => {
                    const r = plainJobs.find(j => j.key === e.target.value)
                    if (r) { setRawText(r.body); setNotice("已载入该求职记录正文到下方拆解框，请点「本地拆解要求」生成候选。") }
                  }}>
                  <option value="">从已有求职记录提取正文…</option>
                  {plainJobs.map(r => <option key={r.key} value={r.key}>{titleOf(r)}</option>)}
                </select>
              )}
              <button type="button" className="action !py-1 !px-2.5 !text-xs" onClick={runDecompose}>本地拆解要求</button>
            </div>
          </div>
          <textarea aria-label="原始 JD 文本" rows={4} className="w-full text-[13px]" value={rawText}
            placeholder={"粘贴岗位说明全文，例如：\n岗位职责：\n1. 梳理跨团队交付流程\n2. 用数据定位瓶颈\n任职要求：..."}
            onChange={e => setRawText(e.target.value)} />
          {notice && <p className="m-0 text-xs text-ash">{notice}</p>}
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-halo">岗位要求条目（可校正 · 共 {reqs.length} 条，保存后顺序固定）</span>
            <button type="button" className="action !py-1 !px-2.5 !text-xs" disabled={reqs.length >= 64}
              onClick={() => { setReqs(r => [...r, ""]); setDirty(true) }}><Plus size={13} />新增要求</button>
          </div>
          {reqs.map((req, i) => (
            <div key={i} className="flex items-center gap-2">
              <span className="font-mono text-xs text-pewter w-6 shrink-0">{i + 1}.</span>
              <input aria-label={`岗位要求 ${i + 1}`} className="flex-1" value={req}
                onChange={e => { const v = e.target.value; setReqs(prev => prev.map((x, idx) => idx === i ? v : x)); setDirty(true) }}
                placeholder="输入一条具体的岗位能力或职责要求" />
              <button type="button" className="action !py-1.5 !px-2.5 !text-xs shrink-0" disabled={reqs.length <= 1}
                title={reqs.length <= 1 ? "至少保留一条要求" : "删除此要求"}
                onClick={() => { setReqs(prev => prev.filter((_, idx) => idx !== i)); setDirty(true) }}>删除</button>
            </div>
          ))}
          <p className="m-0 text-xs text-pewter">提示：修改或增删要求条目后，文本发生变化的要求会自动清除原有匹配确认，保存后需重新核对依据。</p>
        </div>

        {error && <p role="alert" className="m-0 text-flare text-sm break-words">{error}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" className="action" disabled={busy} onClick={close}>取消</button>
          <button type="submit" className="action primary" disabled={busy}>{busy ? "保存中…" : "保存岗位 JD"}</button>
        </div>
      </form>
    </dialog>
  )
}

export function EvidenceSourcePeek({ ev, all, onOpen, onSwitchLatest, onRemove, busy }: {
  ev: LinkedEvidenceView; all: Record<string, SnapshotRecord>
  onOpen: (key: string) => void; onSwitchLatest?: (from: string, to: string) => void
  onRemove?: (key: string) => void; busy?: boolean
}) {
  const [peek, setPeek] = useState(false)
  const latestRec = ev.latestKey && all[ev.latestKey] ? all[ev.latestKey] : undefined
  return (
    <div className="rounded px-2.5 py-2 space-y-1.5 text-[12px] min-w-0" style={{ background: "var(--surface-1)" }}>
      <div className="flex flex-wrap items-center gap-1.5">
        <Capsule color={kindColor(ev.kind || "项目")}>{ev.kind || "缺失"}</Capsule>
        <Capsule color={statusBadgeColor(ev.status)}>{ev.status}</Capsule>
        <span className="font-mono text-pewter text-[11px] break-all">{ev.key}</span>
      </div>
      <div className="text-ash break-words leading-snug">{ev.label}</div>
      {ev.reason && <div className="leading-snug break-words" style={{ color: WARN }}>{ev.reason}</div>}
      {ev.achievement && (
        <div className="text-[11.5px] text-pewter leading-relaxed break-words border-t border-[color:var(--line-1)] pt-1">
          <div>能力判断：{ev.achievement.capability || "未填写"}（{ev.achievement.capability_status}）</div>
          {ev.achievement.links.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 mt-1">
              <span>成果所引原文：</span>
              {ev.achievement.links.map(k => (
                <button key={k} type="button" onClick={() => onOpen(k)} className="font-mono underline text-bone hover:text-halo">{k}</button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5">
        <button type="button" className="font-semibold text-ash hover:text-halo" onClick={() => setPeek(v => !v)} aria-expanded={peek}>
          {peek ? "收起原文" : "回看原文"}
        </button>
        <button type="button" className="font-semibold text-ash hover:text-halo" onClick={() => onOpen(ev.key)}>在详情区打开</button>
        {ev.stale && ev.latestKey && all[ev.latestKey] && onSwitchLatest && (
          <button type="button" disabled={busy} onClick={() => onSwitchLatest(ev.key, ev.latestKey)} className="font-semibold underline underline-offset-4" style={{ color: WARN }}>
            人工核对后改引新版（{latestRec ? `v${latestRec.version}` : ev.latestKey}）
          </button>
        )}
        {onRemove && <button type="button" disabled={busy} onClick={() => onRemove(ev.key)} className="text-pewter hover:text-halo ml-auto">移除关联</button>}
      </div>
      {peek && (
        <div className={ev.stale && latestRec ? "grid grid-cols-1 md:grid-cols-2 gap-2 pt-1" : "pt-1"}>
          <div className="rounded p-2 border border-[color:var(--line-1)] min-w-0" style={{ background: "var(--surface-2)" }}>
            <div className="text-[11px] text-pewter mb-1">所引精确版本 {ev.key} 原文（内部核对用，不进入简历导出）</div>
            {ev.record ? <div className="whitespace-pre-wrap break-words text-bone leading-relaxed">{ev.record.body}</div> : <div className="text-flare">当前快照找不到该版本原文。</div>}
          </div>
          {ev.stale && latestRec && (
            <div className="rounded p-2 border border-[color:var(--line-1)] min-w-0" style={{ background: "var(--surface-2)" }}>
              <div className="text-[11px] mb-1" style={{ color: WARN }}>当前最新版 {latestRec.key} 原文（供对照）</div>
              <div className="whitespace-pre-wrap break-words text-bone leading-relaxed">{latestRec.body}</div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
export type JobMatchSectionProps = {
  book: Snapshot
  rows: SnapshotRecord[]
  all: Record<string, SnapshotRecord>
  select: (key: string) => void
  edit: (seed: { kind: string; links?: string[]; when?: string }) => void
  save?: SaveFn
  startAchievement?: (key: string | null) => void
  onOpenResume?: (jdKey: string, draft: JobJdDraft, matches: RequirementMatch[]) => void
  onOpenResumeHome?: () => void
}

export function JobMatchSection({ book, rows, all, select, edit, save, startAchievement, onOpenResume, onOpenResumeHome }: JobMatchSectionProps) {
  const jdRows = useMemo(() => rows.filter(isJobJdRecord), [rows])
  const [pickedUid, setPickedUid] = useState<string | null>(null)
  const [pickedKey, setPickedKey] = useState<string | null>(null)
  const [work, setWork] = useState<{ key: string; draft: JobJdDraft } | null>(null)
  const [editorSeed, setEditorSeed] = useState<JdEditorSeed | null>(null)
  const [pickerFor, setPickerFor] = useState<number | null>(null)
  const [pickerQuery, setPickerQuery] = useState("")
  const [notice, setNotice] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  const selectedUid = (pickedKey && all[pickedKey] ? all[pickedKey].uid : null)
    || (pickedUid && jdRows.some(r => r.uid === pickedUid) ? pickedUid : null)
    || (jdRows[0]?.uid ?? null)
  const versions = useMemo(() => {
    if (!selectedUid) return [] as SnapshotRecord[]
    const list = Object.values(all).filter(r => r.uid === selectedUid && isJobJdRecord(r))
    list.sort((a, b) => a.version - b.version)
    return list
  }, [selectedUid, all])
  const latestOfUid = versions.length ? versions[versions.length - 1] : undefined
  const displayRec = (pickedKey && versions.find(v => v.key === pickedKey)) || latestOfUid
  const parsed = useMemo(() => displayRec ? parseJobJdBody(displayRec.body) : null, [displayRec])
  const draft = work && displayRec && work.key === displayRec.key && parsed ? work.draft : parsed
  const isDirty = !!(work && displayRec && parsed && formatJobJdBody(work.draft) !== formatJobJdBody(parsed))

  const ctx = useMemo(() => ({ rows, all, achievements: book.achievements || [] }), [rows, all, book])
  const matches = useMemo(() => draft ? matchJobRequirements(draft, ctx) : [], [draft, ctx])

  const plainJobs = useMemo(() => rows.filter(isPlainJobRecord), [rows])

  const guardDiscardWork = () => canDiscardUnsaved(busy, isDirty, () =>
    window.confirm("当前有未保存的匹配调整，继续操作可能丢弃这些调整（已保存版本不受影响）。确定放弃并继续吗？"))

  const toggleKey = (reqIndex: number, key: string) => {
    if (!draft || !displayRec || busy) return
    const cur = jdCheckAt(draft, reqIndex)
    const nextKeys = cur.keys.includes(key) ? cur.keys.filter(k => k !== key) : [...cur.keys, key]
    setWork({ key: displayRec.key, draft: setRequirementKeys(draft, reqIndex, nextKeys) })
    setError("")
  }

  const switchLatest = (reqIndex: number, from: string, to: string) => {
    if (!draft || !displayRec || busy) return
    const cur = jdCheckAt(draft, reqIndex)
    const nextKeys = cur.keys.map(k => k === from ? to : k).filter((k, idx, arr) => arr.indexOf(k) === idx)
    setWork({ key: displayRec.key, draft: setRequirementKeys(draft, reqIndex, nextKeys) })
    setNotice(`已将 ${from} 改引为 ${to}（本人手工操作）；确认状态已重置为未确认，请核对后重新确认并保存。`)
  }

  const removeKey = (reqIndex: number, key: string) => {
    if (!draft || !displayRec || busy) return
    const cur = jdCheckAt(draft, reqIndex)
    setWork({ key: displayRec.key, draft: setRequirementKeys(draft, reqIndex, cur.keys.filter(k => k !== key)) })
  }

  async function persistAdjustments() {
    if (!draft || !displayRec) return
    if (!book.latest.includes(displayRec.key)) { setError("正在查看历史版本，请切换到最新版后再保存匹配调整。"); return }
    setError(""); setNotice(""); setBusy(true)
    try {
      const body = formatJobJdBody(draft)
      const links = jdDraftLinks(draft)
      if (links.length > 256) { setError("关联依据总数超过 256 条上限。"); return }
      if (!save) { setError("桌面保存接口未连接，请在桌面应用内保存。"); return }
      const values: SaveValues = { kind: "求职", when: displayRec.when, state: "", body, links }
      const res = await save(values, displayRec.key)
      if ("error" in res) { setError(res.error); return }
      const nextKey = res.key || displayRec.key
      setWork({ key: nextKey, draft })
      setPickedKey(nextKey)
      setNotice("匹配确认与调整已保存为新版本，旧版本与旧引用完整保留。")
    } catch {
      setError("无法确认保存结果，请保留修改并检查档案。")
    } finally {
      setBusy(false)
    }
  }

  const summary = {
    supported: matches.filter(m => m.status === "已支持").length,
    review: matches.filter(m => m.status === "待核实").length,
    missing: matches.filter(m => m.status === "缺少证据").length,
  }

  const pickerPool = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase()
    const pool: Array<{ key: string; kind: string; text: string; status: string }> = []
    for (const a of book.achievements || []) {
      pool.push({ key: a.key, kind: "成果", text: a.draft || a.action, status: a.status })
    }
    for (const r of rows) if (r.kind === "经历") pool.push({ key: r.key, kind: "经历", text: r.body, status: "原文当前版" })
    return pool.filter(p => !q || p.text.toLowerCase().includes(q) || p.key.toLowerCase().includes(q))
  }, [book.achievements, rows, pickerQuery])

  const openEditorFor = (previousKey: string | null, baseLabel: string, uid: string, when: string, baseDraft: JobJdDraft) => {
    setEditorSeed({ previousKey, baseLabel, uid, when, draft: baseDraft })
    setError(""); setNotice("")
  }

  return (
    <Section name="job-jd-match" accent="var(--series-4)">
      <SectionHead title="岗位 JD 与要求匹配" icon={BriefcaseBusiness} accent="var(--series-4)"
        meta={jdRows.length ? `${jdRows.length} 份岗位 JD` : "本地拆解 · 逐条核对"}
        actions={<div className="flex flex-wrap items-center gap-2">
          {onOpenResumeHome && <button type="button" className="action !py-1.5 !px-3 !text-xs" onClick={onOpenResumeHome}>简历工作台</button>}
          <button type="button" className="action primary !py-1.5 !px-3 !text-xs" onClick={() => openEditorFor(null, "新建岗位 JD", "", "", { title: "", requirements: [""], checks: [] })}><Plus size={14} />录入岗位 JD</button>
        </div>} />

      {jdRows.length === 0 ? (
        <div className="space-y-3 text-[13px] text-ash leading-relaxed">
          <p className="m-0">录入一份岗位说明（JD），在本地拆解并校正要求，逐项对照已有成果与经历原文，区分「已支持 / 待核实 / 缺少证据」并保留精确版本依据。全过程离线进行，不计算总分，不调用外部 AI。</p>
          {plainJobs.length > 0 && <p className="m-0 text-xs text-pewter">检测到已有 {plainJobs.length} 条普通「求职」记录，可在录入时一键提取其正文进行本地拆解，原记录不会被修改。</p>}
        </div>
      ) : (
        <div className="space-y-4 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <label className="flex items-center gap-1.5">目标岗位
              <select aria-label="选择目标岗位 JD" className="!py-1.5 !px-2" value={selectedUid || ""} disabled={busy}
                onChange={e => { if (!guardDiscardWork()) return; setPickedUid(e.target.value); setPickedKey(null); setWork(null); setPickerFor(null) }}>
                {jdRows.map(r => {
                  const d = parseJobJdBody(r.body)
                  return <option key={r.key} value={r.uid}>{d ? d.title : "格式待修复 JD"} · 当前 v{r.version}</option>
                })}
              </select>
            </label>
            {displayRec && (
              <label className="flex items-center gap-1.5">版本
                <select aria-label="JD 版本（重开历史）" className="!py-1.5 !px-2" value={displayRec.key} disabled={busy}
                  onChange={e => { if (!guardDiscardWork()) return; setPickedKey(e.target.value); setWork(null) }}>
                  {[...versions].reverse().map(v => <option key={v.key} value={v.key}>v{v.version}{book.latest.includes(v.key) ? " · 当前最新" : " · 历史版本"}</option>)}
                </select>
              </label>
            )}
            {displayRec && (
              <button type="button" className="action !py-1.5 !px-2.5 !text-xs" onClick={() => { if (guardDiscardWork()) select(displayRec.key) }}>打开 JD 详情</button>
            )}
            {displayRec && parsed && (
              <button type="button" className="action !py-1.5 !px-2.5 !text-xs"
                onClick={() => {
                  const targetPrev = book.latest.includes(displayRec.key) ? displayRec.key : (latestOfUid?.key ?? null)
                  openEditorFor(targetPrev, `v${displayRec.version}${isDirty ? "（含未保存匹配调整）" : ""}`, displayRec.uid, displayRec.when, draft)
                }}>
                <SquarePen size={13} />校正 / 修订此 JD
              </button>
            )}
            {draft && onOpenResume && (
              <button type="button" className="action primary !py-1.5 !px-3 !text-xs ml-auto" onClick={() => onOpenResume(displayRec!.key, draft, matches)}>
                进入简历工作台
              </button>
            )}
          </div>

          {notice && <p className="m-0 text-xs leading-6 text-bone rounded px-3 py-2 border border-[color:var(--line-1)]" style={{ background: "var(--surface-1)" }}>{notice}</p>}
          {error && <p role="alert" className="m-0 text-xs text-flare break-words">{error}</p>}

          {!parsed || !displayRec ? (
            <div className="rounded-lg border border-[color:var(--line-1)] p-3 space-y-2 text-xs leading-6" style={{ background: "var(--surface-1)" }}>
              <p className="m-0">此「求职」记录首行带有岗位 JD 标记，但正文不符合规范格式（未通过严格校验），因此不作为有效匹配依据。原文仍完整保留可阅读。</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="action !py-1 !px-2.5" onClick={() => select(displayRec!.key)}>查看原始正文</button>
                <button type="button" className="action primary !py-1 !px-2.5" onClick={() => {
                  const lines = displayRec!.body.replace(/\r\n?/g, "\n").split("\n").filter(l => l.trim() && !l.startsWith(JOB_JD_HEADER))
                  openEditorFor(book.latest.includes(displayRec!.key) ? displayRec!.key : (latestOfUid?.key ?? null), `旧版 v${displayRec!.version}`, displayRec!.uid, displayRec!.when, {
                    title: "待补充岗位名称", requirements: decomposeJdText(lines.join("\n")), checks: [],
                  })
                }}>修复并另存新版本</button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]">
                <span className="font-bold text-halo text-[15px]">{parsed.title}</span>
                <span className="font-mono text-xs text-pewter">{displayRec.key}</span>
                {displayRec.when && <span className="text-xs text-ash">发生：{displayRec.when}</span>}
                <div className="ml-auto flex flex-wrap items-center gap-1.5 text-xs">
                  <Capsule color={GOOD}>已支持 {summary.supported}</Capsule>
                  <Capsule color={WARN}>待核实 {summary.review}</Capsule>
                  <Capsule color={QUIET}>缺少证据 {summary.missing}</Capsule>
                </div>
              </div>
              <p className="m-0 text-xs text-pewter leading-relaxed">
                逐项给出状态与命中原因，不计算岗位总分或匹配百分比。「缺少证据」只代表档案中暂未关联到可用原文，不等于不具备该能力。
                {!book.latest.includes(displayRec.key) && " 当前正在查看历史版本：匹配状态按该版本当时保存的关联计算，保存调整需先切回最新版。"}
              </p>

              {isDirty && (
                <div className="flex flex-wrap items-center gap-2 rounded-md px-3 py-2 text-xs border border-[color:var(--line-1)]" style={{ background: "var(--surface-1)" }}>
                  <span style={{ color: WARN }}>有未保存的匹配调整（尚未写入档案）。</span>
                  <button type="button" className="action primary !py-1 !px-2.5" disabled={busy || !book.latest.includes(displayRec.key)}
                    title={!book.latest.includes(displayRec.key) ? "请先切换到最新版" : undefined} onClick={persistAdjustments}>
                    {busy ? "保存中…" : "保存匹配调整为新版本"}
                  </button>
                  <button type="button" className="action !py-1 !px-2.5" disabled={busy} onClick={() => { setWork(null); setError("") }}>放弃调整</button>
                  {!book.latest.includes(displayRec.key) && <span className="text-pewter">当前为历史版本，请切回最新版后保存。</span>}
                </div>
              )}

              <div className="space-y-3 min-w-0">
                {matches.map(m => {
                  const curKeys = m.keys
                  return (
                    <article key={m.reqIndex} className="rounded-lg border border-[color:var(--line-1)] p-3.5 space-y-3 min-w-0" style={{ background: "var(--surface-2)" }}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-pewter">#{m.reqIndex}</span>
                        <Capsule color={statusColor(m.status)}>{m.status}</Capsule>
                        <span className="font-semibold text-halo text-[14px] break-words flex-1 min-w-[160px]">{m.text}</span>
                        <div className="flex items-center gap-2">
                          {m.status !== "已支持" ? (
                            <button type="button" className="action !py-1 !px-2.5 !text-xs" disabled={busy || !m.linkedEvidence.some(e => e.usable)}
                              title={!m.linkedEvidence.some(e => e.usable) ? "至少关联一条当前有效依据后才能确认支持；可先补证" : "本人确认此要求的匹配依据"}
                              onClick={() => displayRec && setWork({ key: displayRec.key, draft: setRequirementReviewed(draft!, m.reqIndex, true) })}>
                              <Check size={12} />确认匹配
                            </button>
                          ) : (
                            <button type="button" className="action !py-1 !px-2.5 !text-xs" disabled={busy}
                              onClick={() => displayRec && setWork({ key: displayRec.key, draft: setRequirementReviewed(draft!, m.reqIndex, false) })}>
                              改为待核实
                            </button>
                          )}
                        </div>
                      </div>

                      <ul className="m-0 pl-4 text-xs text-ash space-y-1 leading-relaxed">
                        {m.statusReasons.map((r, i) => <li key={i} className="break-words">{r}</li>)}
                      </ul>

                      {m.questions.length > 0 && (
                        <div className="rounded-md p-2.5 space-y-1" style={{ background: "var(--surface-1)" }}>
                          <div className="text-xs font-semibold text-bone">具体追问 / 补证提示</div>
                          <ul className="m-0 pl-4 text-xs space-y-1 leading-relaxed">
                            {m.questions.map((q, i) => <li key={i} className="break-words text-ash">{q}</li>)}
                          </ul>
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-pewter">
                          <span>已选关联依据（精确版本，{m.linkedEvidence.length}）</span>
                          <button type="button" className="text-ash hover:text-halo underline font-normal"
                            onClick={() => { setPickerFor(p => p === m.reqIndex ? null : m.reqIndex); setPickerQuery("") }}>
                            {pickerFor === m.reqIndex ? "收起全库选择器" : "从全库选择 / 调整依据"}
                          </button>
                        </div>
                        {m.linkedEvidence.map(ev => (
                          <EvidenceSourcePeek key={ev.key} ev={ev} all={all} onOpen={select} busy={busy}
                            onSwitchLatest={(from, to) => switchLatest(m.reqIndex, from, to)}
                            onRemove={key => removeKey(m.reqIndex, key)} />
                        ))}
                        {m.linkedEvidence.length === 0 && (
                          <div className="text-xs text-pewter">尚未关联依据。可从下方本地匹配候选勾选，或打开全库选择器、补记新经历。</div>
                        )}
                      </div>

                      {pickerFor === m.reqIndex && (
                        <div className="rounded-md border border-[color:var(--line-1)] p-2.5 space-y-2" style={{ background: "var(--surface-1)" }}>
                          <div className="flex items-center gap-2 text-xs text-ash">搜索依据正文或编号
                            <span className="relative flex-1 flex items-center">
                              <Search size={13} className="absolute left-2 text-pewter" />
                              <input aria-label="搜索全库依据" className="w-full !pl-7 !py-1 text-xs" placeholder="搜索经历或成果关键词" value={pickerQuery} onChange={e => setPickerQuery(e.target.value)} />
                            </span>
                          </div>
                          <div className="max-h-52 overflow-auto space-y-1 pr-1">
                            {pickerPool.slice(0, 80).map(p => (
                              <label key={p.key} className="flex items-center gap-2 text-xs py-1 cursor-pointer">
                                <input type="checkbox" checked={curKeys.includes(p.key)} onChange={() => toggleKey(m.reqIndex, p.key)} />
                                <Capsule color={kindColor(p.kind)}>{p.kind}</Capsule>
                                <Capsule color={statusBadgeColor(p.status)}>{p.status}</Capsule>
                                <span className="flex-1 min-w-0 truncate text-halo" title={p.text}>{p.text.slice(0, 48)}</span>
                                <span className="font-mono text-pewter shrink-0">{p.key.slice(0, 8)}…</span>
                              </label>
                            ))}
                            {pickerPool.length === 0 && <p className="m-0 text-xs text-pewter">没有匹配搜索词的经历或成果。</p>}
                          </div>
                        </div>
                      )}

                      <div className="space-y-1.5">
                        <div className="text-xs font-semibold text-pewter">本地匹配候选（按命中词列出，勾选后需确认并保存）</div>
                        {m.candidates.length === 0 ? (
                          <p className="m-0 text-xs text-pewter">本地未按关键词匹配到候选记录。关键词不命中不代表没有相关经历，可用上方「从全库选择依据」手动查找或补记新经历。</p>
                        ) : m.candidates.map(c => (
                          <CandidateRow key={c.key} c={c} checked={curKeys.includes(c.key)} all={all}
                            onToggle={() => toggleKey(m.reqIndex, c.key)} onOpen={select} />
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1 text-xs border-t border-[color:var(--line-1)]">
                        <span className="text-pewter">补证入口：</span>
                        <button type="button" className="action !py-1 !px-2.5 !text-xs" onClick={() => edit({ kind: "经历", links: [] })}>补记相关经历</button>
                        {startAchievement && (
                          <button type="button" className="action !py-1 !px-2.5 !text-xs" onClick={() => startAchievement(null)}>新建成果整理</button>
                        )}
                        {m.linkedEvidence.some(e => e.kind === "经历") && startAchievement && (
                          <button type="button" className="action !py-1 !px-2.5 !text-xs"
                            onClick={() => startAchievement(m.linkedEvidence.find(e => e.kind === "经历")!.key)}>
                            将所引经历整理为成果
                          </button>
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>
            </>
          )}
        </div>
      )}

      {editorSeed && (
        <JdEditorDialog seed={editorSeed} plainJobs={plainJobs} save={save}
          cancel={() => setEditorSeed(null)}
          saved={key => {
            const prevUid = editorSeed.previousKey && all[editorSeed.previousKey] ? all[editorSeed.previousKey].uid : editorSeed.uid
            const staysOnSameJob = !!displayRec && !!prevUid && prevUid === displayRec.uid
            if (!staysOnSameJob && isDirty) {
              const ok = canDiscardUnsaved(busy, isDirty, () =>
                window.confirm("新保存的岗位已写入档案，但当前岗位仍有未保存的匹配调整。切换到新岗位将丢弃这些未保存调整，确定切换吗？"))
              if (!ok) {
                setEditorSeed(null)
                setNotice("岗位 JD 已保存到档案；为保留当前未保存的匹配调整，已留在原岗位继续编辑。")
                return
              }
            }
            setEditorSeed(null)
            setWork(null)
            if (key) setPickedKey(key)
            setNotice("岗位 JD 已保存为新版本，可随时重开或修订。")
          }} />
      )}
    </Section>
  )
}

function CandidateRow({ c, checked, all, onToggle, onOpen }: {
  c: { key: string; kind: "成果" | "经历"; title: string; status: string; usable: boolean; reasons: string[]; matchedTerms: string[]; capability: string; capabilityStatus: string }
  checked: boolean; all: Record<string, SnapshotRecord>
  onToggle: () => void; onOpen: (key: string) => void
}) {
  const [open, setOpen] = useState(false)
  const rec = all[c.key]
  const termsText = c.matchedTerms.slice(0, 6).join("、") + (c.matchedTerms.length > 6 ? " 等" : "")
  return (
    <div className="rounded px-2.5 py-2 text-xs space-y-1" style={{ background: "var(--surface-1)" }}>
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-bone">
          <input type="checkbox" checked={checked} onChange={onToggle} />关联
        </label>
        <Capsule color={kindColor(c.kind)}>{c.kind}</Capsule>
        <Capsule color={statusBadgeColor(c.status)}>{c.status}</Capsule>
        <span className="text-pewter">命中词：{termsText || "（手动）"}</span>
      </div>
      <div className="text-ash break-words leading-snug">{c.title}</div>
      {!c.usable && c.reasons.length > 0 && (
        <div className="break-words leading-snug" style={{ color: WARN }}>不可直接判为已支持：{c.reasons[0]}</div>
      )}
      {c.capability && (
        <div className="text-pewter break-words">能力判断（推断）：{c.capability} · {c.capabilityStatus}</div>
      )}
      <div className="flex flex-wrap items-center gap-3 pt-0.5">
        <button type="button" className="font-semibold text-ash hover:text-halo" onClick={() => setOpen(v => !v)}>{open ? "收起摘要" : "查看依据详情"}</button>
        <button type="button" className="font-semibold text-ash hover:text-halo" onClick={() => onOpen(c.key)}><BookOpen size={11} className="inline mr-0.5" />打开精确版本</button>
      </div>
      {open && (
        <div className="rounded p-2 border border-[color:var(--line-1)] whitespace-pre-wrap break-words text-bone leading-relaxed" style={{ background: "var(--surface-2)" }}>
          {rec ? rec.body : c.title}
        </div>
      )}
    </div>
  )
}