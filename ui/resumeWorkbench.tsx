import { useEffect, useMemo, useRef, useState } from "react"
import { ChevronDown, ChevronUp, Plus, SquarePen, X } from "lucide-react"
import { SectionHead, Capsule } from "./pulse/marks"
import type { BridgeError, ExportOutcome, ResumeDraftInput, ResumePreview, Snapshot, SnapshotRecord } from "./bridge"
import { matchJobRequirements, parseJobJdBody, resolveLinkedEvidence, isJobJdRecord, canDiscardUnsaved } from "./jobMatchModel"
import { EvidenceSourcePeek, statusBadgeColor, type SaveFn } from "./jobMatchViews"
import {
  addResumeItem, buildResumeSeedFromMatch, editResumeItemNote, editResumeItemRequirement, editResumeItemText,
  formatResumeBody, isResumeRecord, moveResumeItem, parseResumeBody, removeResumeItem, resumeLinks,
  runResumeDetailNav, setResumeItemConfirmed, setResumeItemLinks, switchResumeItemLink, targetJdDropdownKey,
} from "./resumeModel"
import { ResumePreviewPanel } from "./resumePreviewPanel"
import { GOOD, WARN, QUIET, kindColor } from "./workViewModel"

export type ResumeOpenSeed = {
  draft: ResumeDraftInput
  previousKey: string | null
  baseLabel: string
  when?: string
}

const cloneDraft = (d: ResumeDraftInput): ResumeDraftInput => ({
  title: d.title, target_title: d.target_title, source_key: d.source_key,
  items: d.items.map(it => ({ ...it, links: [...it.links] })),
})

export function ResumeWorkbenchDialog({ seed, book, rows, all, select, save, onPreview, onExport, onClose }: {
  seed: ResumeOpenSeed
  book: Snapshot
  rows: SnapshotRecord[]
  all: Record<string, SnapshotRecord>
  select: (key: string) => void
  save?: SaveFn
  onPreview?: (draft: ResumeDraftInput) => Promise<ResumePreview | BridgeError>
  onExport?: (draft: ResumeDraftInput, expectedText: string, confirmed: boolean) => Promise<ExportOutcome | BridgeError>
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement | null>(null)
  useEffect(() => { const el = dialog.current; if (el && !el.open) el.showModal() }, [])

  const [draft, setDraft] = useState<ResumeDraftInput>(() => cloneDraft(seed.draft))
  const [prevKey, setPrevKey] = useState<string | null>(seed.previousKey)
  const [when, setWhen] = useState(seed.when || "")
  const [dirtyLocal, setDirtyLocal] = useState(false)
  const [reopenKey, setReopenKey] = useState(seed.previousKey || "")
  const [pickerIdx, setPickerIdx] = useState<number | null>(null)
  const [pickerQuery, setPickerQuery] = useState("")
  const [preview, setPreview] = useState<ResumePreview | null>(null)
  const [previewSig, setPreviewSig] = useState<string | null>(null)
  const [ackSig, setAckSig] = useState<string | null>(null)
  const [busy, setBusy] = useState<"" | "save" | "preview" | "export">("")
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")

  const sig = useMemo(() => JSON.stringify(draft), [draft])
  const fresh = preview !== null && previewSig === sig
  const privacyAck = ackSig !== null && ackSig === sig && fresh

  const draftRef = useRef(draft)
  useEffect(() => { draftRef.current = draft }, [draft])

  const confirmLeave = () =>
    window.confirm("当前有未保存的草稿修改，离开将丢弃这些修改（已保存版本不受影响）。确定继续吗？")
  const close = () => { if (canDiscardUnsaved(busy !== "", dirtyLocal, confirmLeave)) onClose() }
  const leaveTo = (key: string) =>
    runResumeDetailNav(key, !!all[key], busy !== "", dirtyLocal, confirmLeave, onClose, select)

  const touchDraft = (next: ResumeDraftInput) => {
    if (busy) return
    setDraft(next)
    setDirtyLocal(true)
    setError("")
  }

  const targetJds = useMemo(() => rows.filter(isJobJdRecord).map(r => ({ rec: r, parsed: parseJobJdBody(r.body) })).filter(x => x.parsed), [rows])
  const [targetOverride, setTargetOverride] = useState<string | null>(null)
  const targetJdKey = targetJdDropdownKey(draft.source_key, targetJds.map(j => j.rec), targetOverride)
  const savedDrafts = useMemo(() => rows.filter(isResumeRecord).map(r => ({ rec: r, parsed: parseResumeBody(r.body) })), [rows])

  const ctx = useMemo(() => ({ rows, all, achievements: book.achievements || [] }), [rows, all, book])

  const reseedFromTarget = () => {
    if (busy) return
    const t = targetJds.find(j => j.rec.key === targetJdKey)
    if (!t || !t.parsed) { setError("请先选择一份有效的岗位 JD。"); return }
    if (!canDiscardUnsaved(busy !== "", dirtyLocal, () => window.confirm("用所选目标岗位的匹配结果重新生成草稿初稿？当前未保存的修改将被替换。"))) return
    const matches = matchJobRequirements(t.parsed, ctx)
    setDraft(buildResumeSeedFromMatch(t.rec.key, t.parsed, matches, all))
    setTargetOverride(null)
    setPrevKey(null)
    setReopenKey("")
    setDirtyLocal(true)
    setError("")
    setNotice(`已按岗位「${t.parsed.title}」与当前匹配结果生成草稿初稿（新草稿，保存后生成新记录；所有条目默认待本人核对）。`)
  }

  const loadSavedDraft = (key: string) => {
    if (busy) return
    const found = savedDrafts.find(s => s.rec.key === key)
    if (!found || !found.parsed) return
    if (!canDiscardUnsaved(busy !== "", dirtyLocal, () => window.confirm("重开所选草稿会替换当前未保存的草稿修改，确定继续？"))) return
    setDraft(cloneDraft(found.parsed))
    setTargetOverride(null)
    setPrevKey(found.rec.key)
    setWhen(found.rec.when)
    setReopenKey(found.rec.key)
    setDirtyLocal(false)
    setError("")
    setNotice(`已重开草稿 ${found.rec.key}（保存将追加到第 ${found.rec.version + 1} 版并保留旧版）。`)
  }

  async function doSave() {
    if (busy) return
    setError(""); setNotice("")
    let body: string
    const toSave = cloneDraft(draft)
    try { body = formatResumeBody(toSave) } catch (e) { setError(e instanceof Error ? e.message : "草稿格式无效。"); return }
    const links = resumeLinks(toSave)
    if (links.length > 256) { setError("关联依据总数超过 256 条上限，请减少关联。"); return }
    if (!save) { setError("桌面保存接口未连接，请在桌面应用内保存。"); return }
    const savingSig = JSON.stringify(toSave)
    setBusy("save")
    try {
      const res = await save({ kind: "求职", when, state: "", body, links }, prevKey)
      if ("error" in res) { setError(res.error); return }
      const nextKey = res.key || prevKey
      setPrevKey(nextKey)
      if (nextKey) setReopenKey(nextKey)
      if (JSON.stringify(draftRef.current) === savingSig) setDirtyLocal(false)
      setNotice(`草稿已保存为新版本${nextKey ? `（${nextKey}）` : ""}，旧版本完整保留。`)
    } catch {
      setError("无法确认保存结果，请保留正文并检查档案。")
    } finally {
      setBusy("")
    }
  }

  async function doPreview() {
    if (busy) return
    if (!onPreview) { setError("桌面预览接口未连接，请在桌面应用内预览。"); return }
    setError(""); setNotice(""); setBusy("preview")
    try {
      const res = await onPreview(cloneDraft(draft))
      if ("error" in res) { setError(res.error); return }
      setPreview(res)
      setPreviewSig(JSON.stringify(draft))
      setAckSig(null)
    } catch {
      setError("生成预览失败，请重试；草稿内容已保留。")
    } finally {
      setBusy("")
    }
  }

  async function doExport() {
    if (busy) return
    if (!preview || !fresh || !preview.ready || !privacyAck) return
    if (!onExport) { setError("桌面导出接口未连接，请在桌面应用内导出。"); return }
    setError(""); setNotice(""); setBusy("export")
    try {
      const res = await onExport(cloneDraft(draft), preview.export_text, true)
      if ("error" in res) { setError(res.error); return }
      if (res.exported) setNotice(`${res.message} 保存位置：${res.path}（${res.bytes} 字节）`)
      else setNotice(res.message || "已取消导出，未写入任何文件。")
    } catch {
      setError("无法确认导出结果，请检查目标位置是否已生成文件；草稿未受影响。")
    } finally {
      setBusy("")
      setAckSig(null)
    }
  }

  const pickerPool = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase()
    const pool: Array<{ key: string; kind: string; text: string; status: string }> = []
    for (const a of book.achievements || []) pool.push({ key: a.key, kind: "成果", text: a.draft || a.action, status: a.status })
    for (const r of rows) if (r.kind === "经历") pool.push({ key: r.key, kind: "经历", text: r.body, status: "原文当前版" })
    return pool.filter(p => !q || p.text.toLowerCase().includes(q) || p.key.toLowerCase().includes(q))
  }, [book.achievements, rows, pickerQuery])
  return (
    <dialog ref={dialog} className="glass-raised rounded-xl w-[1040px] p-4 sm:p-6" aria-label="简历工作台"
      onCancel={e => { e.preventDefault(); close() }}>
      <div className="flex flex-col gap-4">
        <SectionHead icon={SquarePen} accent="var(--hand)" title="简历工作台 · 按岗位定制草稿"
          actions={<button type="button" className="action !p-2 !min-h-[34px]" aria-label="关闭简历工作台" onClick={close}><X size={18} /></button>} />

        <p className="m-0 text-xs text-ash leading-6">
          基于 {seed.baseLabel}。每条只取你填写并核对过的对外条目文字；「回看原文」和「私人备注」仅供内部核对，绝不写入导出文件。
          编辑条目正文、修改关联或改引新版后会自动取消该条「已核对」，必须重新核对确认并由 Blood 复核通过后才可导出。
        </p>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 rounded-lg border border-[color:var(--line-1)] p-3 text-xs" style={{ background: "var(--surface-1)" }}>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-ash shrink-0">目标岗位</span>
              <select aria-label="简历目标岗位" className="flex-1 min-w-[160px] !py-1.5 !px-2" value={targetJdKey} disabled={busy !== ""} onChange={e => setTargetOverride(e.target.value || null)}>
                <option value="">{targetJds.length === 0 ? "（尚未保存岗位 JD）" : "（未指定目标岗位）"}</option>
                {targetJds.map(j => <option key={j.rec.key} value={j.rec.key}>{j.parsed!.title} · 当前 v{j.rec.version}</option>)}
              </select>
              <button type="button" className="action !py-1 !px-2.5" disabled={!targetJds.length || busy !== ""} onClick={reseedFromTarget}>按岗位匹配生成初稿</button>
            </div>
            <p className="m-0 text-pewter leading-relaxed">初稿仅在要求为「已支持」（关联均为当前有效依据且本人已确认）时预填成果的本人行动与结果；待核实要求保留链接但正文留空，不会把岗位要求当成既有成果。</p>
          </div>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-ash shrink-0">保存重开</span>
              <select aria-label="重开已保存简历草稿" className="flex-1 min-w-[160px] !py-1.5 !px-2" disabled={busy !== ""} value={reopenKey && savedDrafts.some(s => s.rec.key === reopenKey) ? reopenKey : ""}
                onChange={e => { if (e.target.value) loadSavedDraft(e.target.value) }}>
                <option value="">选择已保存的简历草稿…</option>
                {savedDrafts.map(s => <option key={s.rec.key} value={s.rec.key}>{s.parsed ? s.parsed.title : "草稿"} · v{s.rec.version}</option>)}
              </select>
              {reopenKey && all[reopenKey] && (
                <button type="button" className="action !py-1 !px-2.5" disabled={busy !== ""} onClick={() => leaveTo(reopenKey)}>历史版本详情</button>
              )}
            </div>
            <p className="m-0 text-pewter leading-relaxed">重开会载入该草稿的最新已保存版本；下方保存会在此基础上追加新版本，旧版可在「历史版本详情」中回看。</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="flex-1 min-w-[220px] text-xs text-ash">简历标题（对外首行）
            <input className="block w-full mt-1" disabled={busy !== ""} value={draft.title} onChange={e => touchDraft({ ...draft, title: e.target.value })} />
          </label>
          {draft.source_key && (
            <div className="text-[11px] text-pewter font-mono pt-4">来源 JD：{draft.source_key}</div>
          )}
        </div>

        {notice && <p className="m-0 text-xs leading-6 rounded px-3 py-2 border border-[color:var(--line-1)] text-bone" style={{ background: "var(--surface-1)" }}>{notice}</p>}
        {error && <p role="alert" className="m-0 text-xs text-flare break-words">{error}</p>}

        <div className="space-y-3 min-w-0">
          {draft.items.map((item, idx) => {
            const pvItem = fresh && preview ? preview.items.find(p => p.index === idx) : undefined
            return (
              <article key={idx} className="rounded-lg border border-[color:var(--line-1)] p-3.5 space-y-2.5 min-w-0" style={{ background: "var(--surface-2)" }}>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono text-pewter">#{idx + 1}</span>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-bone">
                    <input type="checkbox" disabled={busy !== ""} checked={item.confirmed} onChange={e => touchDraft(setResumeItemConfirmed(draft, idx, e.target.checked))} />
                    已核对
                  </label>
                  {pvItem
                    ? <Capsule color={pvItem.exportable ? GOOD : WARN}>{pvItem.exportable ? "可导出（已复核）" : "不纳入导出"}</Capsule>
                    : <Capsule color={QUIET}>未刷新预览</Capsule>}
                  <div className="ml-auto flex flex-wrap items-center gap-1.5">
                    <button type="button" className="action !py-1 !px-2 !text-xs" disabled={busy !== "" || idx === 0} onClick={() => touchDraft(moveResumeItem(draft, idx, -1))}><ChevronUp size={12} />上移</button>
                    <button type="button" className="action !py-1 !px-2 !text-xs" disabled={busy !== "" || idx === draft.items.length - 1} onClick={() => touchDraft(moveResumeItem(draft, idx, 1))}><ChevronDown size={12} />下移</button>
                    <button type="button" className="action !py-1 !px-2 !text-xs" disabled={busy !== "" || draft.items.length <= 1} title={draft.items.length <= 1 ? "草稿至少保留一条（可清空正文）" : "删除此条目"}
                      onClick={() => touchDraft(removeResumeItem(draft, idx))}>删除</button>
                  </div>
                </div>

                <label className="block text-[11px] text-pewter">对应岗位要求（内部提示，不导出）
                  <input className="block w-full mt-1 text-xs" disabled={busy !== ""} value={item.requirement} onChange={e => touchDraft(editResumeItemRequirement(draft, idx, e.target.value))} />
                </label>
                <label className="block text-xs font-semibold text-halo">条目正文（对外表述，数字须有当前原文出处）
                  <textarea aria-label={`条目正文 ${idx + 1}`} rows={2} disabled={busy !== ""} className="block w-full mt-1 text-sm font-normal" value={item.text}
                    onChange={e => touchDraft(editResumeItemText(draft, idx, e.target.value))}
                    placeholder="填写具体行动与结果；只写有当前有效原文支撑的数字，不估算节省工时。" />
                </label>
                <label className="block text-xs text-ash">私人备注（仅内部字段保存与查看，绝不进入预览和导出文件）
                  <input aria-label={`私人备注 ${idx + 1}`} className="block w-full mt-1 text-xs font-normal" disabled={busy !== ""} value={item.note} onChange={e => touchDraft(editResumeItemNote(draft, idx, e.target.value))}
                    placeholder="如：面试口头补充、内部提醒（不导出）" />
                </label>

                {pvItem && !pvItem.exportable && (
                  <ul className="m-0 pl-4 text-xs leading-relaxed" style={{ color: WARN }}>
                    {pvItem.reasons.map((r, i) => <li key={i} className="break-words">{r}</li>)}
                  </ul>
                )}

                <div className="space-y-1.5 pt-1 border-t border-[color:var(--line-1)]">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-pewter">精确版本依据（内部追溯，编号不导出，共 {item.links.length}）</span>
                    <button type="button" className="action !py-0.5 !px-2 !text-xs" disabled={busy !== ""}
                      onClick={() => { setPickerIdx(p => p === idx ? null : idx); setPickerQuery("") }}>
                      {pickerIdx === idx ? "收起依据选择器" : "选择 / 调整依据"}
                    </button>
                  </div>
                  {item.links.map(k => {
                    const ev = resolveLinkedEvidence(k, ctx)
                    return (
                      <EvidenceSourcePeek key={k} ev={ev} all={all} busy={busy !== ""} onOpen={leaveTo}
                        onSwitchLatest={(from, to) => {
                          touchDraft(switchResumeItemLink(draft, idx, from, to))
                          setNotice(`已将旧链接 ${from} 手工改引为 ${to}，并已重置该条「已核对」，请复核后重新勾选。`)
                        }}
                        onRemove={key => touchDraft(setResumeItemLinks(draft, idx, item.links.filter(x => x !== key)))} />
                    )
                  })}
                  {item.links.length === 0 && <p className="m-0 text-xs text-pewter">尚未关联成果或经历精确版本；未关联依据的条目不能导出。</p>}

                  {pickerIdx === idx && (
                    <div className="rounded-md border border-[color:var(--line-1)] p-2.5 space-y-2" style={{ background: "var(--surface-1)" }}>
                      <input aria-label={`搜索第 ${idx + 1} 条依据`} className="w-full !py-1 text-xs" disabled={busy !== ""} placeholder="搜索成果或经历正文、编号" value={pickerQuery} onChange={e => setPickerQuery(e.target.value)} />
                      <div className="max-h-44 overflow-auto space-y-1 pr-1">
                        {pickerPool.slice(0, 80).map(p => (
                          <label key={p.key} className="flex items-center gap-2 text-xs py-1 cursor-pointer">
                            <input type="checkbox" disabled={busy !== ""} checked={item.links.includes(p.key)}
                              onChange={() => {
                                const next = item.links.includes(p.key) ? item.links.filter(x => x !== p.key) : [...item.links, p.key]
                                touchDraft(setResumeItemLinks(draft, idx, next))
                              }} />
                            <Capsule color={kindColor(p.kind)}>{p.kind}</Capsule>
                            <Capsule color={statusBadgeColor(p.status)}>{p.status}</Capsule>
                            <span className="flex-1 min-w-0 truncate text-halo" title={p.text}>{p.text.slice(0, 46)}</span>
                          </label>
                        ))}
                        {pickerPool.length === 0 && <p className="m-0 text-xs text-pewter">没有匹配的依据。</p>}
                      </div>
                    </div>
                  )}
                </div>
              </article>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="action" disabled={busy !== "" || draft.items.length >= 128}
            onClick={() => touchDraft(addResumeItem(draft))}><Plus size={14} />添加空白条目</button>
          <div className="ml-auto flex items-center gap-2">
            <button type="button" className="action primary" disabled={busy !== ""} onClick={doSave}>
              {busy === "save" ? "保存中…" : prevKey ? "保存草稿（追加新版本）" : "保存为新简历草稿"}
            </button>
          </div>
        </div>

        <ResumePreviewPanel preview={preview} fresh={fresh} busy={busy !== ""} privacyAck={privacyAck}
          onPrivacyAck={checked => setAckSig(checked ? sig : null)}
          onPreview={doPreview} onExport={doExport} />
      </div>
    </dialog>
  )
}

export default ResumeWorkbenchDialog