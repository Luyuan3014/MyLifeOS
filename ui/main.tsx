import {useCallback, useEffect, useMemo, useRef, useState, type FormEvent} from "react"
import {createRoot} from "react-dom/client"
import {ArrowRight, BookOpen, FolderOpen, History, Layers, Plus, Search, Sparkles, SquarePen, X} from "lucide-react"
import jura from "@fontsource-variable/jura/files/jura-latin-wght-normal.woff2"
import geist from "@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2"
import {EmptyState, PageHeader, PageShell} from "./pulse/chrome"
import {Section, SectionHead, Capsule, Dot} from "./pulse/marks"
import {bridge, type SaveValues, type Snapshot, type SnapshotRecord} from "./bridge"
import {AchievementsPage, AchievementEditor, seedForEdit, seedForNew, type AchFormSeed} from "./achievements"
import {Today} from "./today"
import {ArchiveViews} from "./archiveViews"
import {WorkViews} from "./workViews"
import {PlanPage} from "./planView"
import {mergeSelectedLinksPreserveOrder} from "./planModel"
import {canChangeArchiveOrTab, canStartPlanWrite, shouldApplyRefreshSnapshot, type PlanBatchFn, type PlanRefreshFn} from "./planViewModel"
import {validatePlanBatchOutcomeMatch} from "./planReview"
import type {PlanSaveItemInput, PlanSaveResult} from "./bridge"
import {AppHeader} from "./AppHeader"
import {CommandPalette} from "./CommandPalette"
import {isArchiveTab, isLibraryTab, isWorkTab, KIND_META, SHELL_ITEMS,
  headingOf, isInLibraryFilter, kindColor, kindIcon, kindInk, searchLatest, statusOf, tabTitle, versionsOf} from "./shellNav"

try {
  for (const [name, url] of [["Jura", jura], ["Geist Mono", geist]])
    document.fonts.add(new FontFace(name, "url(" + url + ")", {weight: "300 700"}))
} catch { /* system fallbacks in --jura / --mono */ }

const warning = "var(--series-4)"
const status = (r: SnapshotRecord) => statusOf(r)
const createdLabel = (value: string) => value ? value.slice(0, 16).replace("T", " ") : "时间未知"

type Draft = Partial<SnapshotRecord> & {kind?: string}

function Editor({original, book, rows, all, cancel, saved}: {
  original: Draft; book: Snapshot; rows: SnapshotRecord[]; all: Record<string, SnapshotRecord>
  cancel: () => void; saved: (result: Snapshot) => void
}) {
  const dialog = useRef<HTMLDialogElement | null>(null)
  const [kind, change] = useState(original.kind || "经历")
  const [error, fail] = useState("")
  const [busy, setBusy] = useState(false)
  const [dirty, touch] = useState(false)
  useEffect(() => {
    const el = dialog.current
    if (el && !el.open) el.showModal()
  }, [])
  const close = () => {
    if (!busy && (!dirty || window.confirm("放弃未保存的修改？"))) cancel()
  }
  const options = rows.filter(r => r.uid !== original.uid)
  const seen = new Set(options.map(r => r.key))
  for (const key of original.links || []) {
    const item = all[key]
    if (item && !book.latest.includes(key) && !seen.has(key)) {
      options.push(item)
      seen.add(key)
    }
  }
  const kindOptions = book.kinds.length ? book.kinds : ["经历", "人物", "项目", "求职", "判断", "目标", "决策"]
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const values: SaveValues = {
      kind,
      when: String(form.get("when") ?? ""),
      state: String(form.get("state") ?? ""),
      body: String(form.get("body") ?? ""),
      links: mergeSelectedLinksPreserveOrder(original.links, form.getAll("refs").map(String)),
    }
    setBusy(true)
    try {
      const result = await bridge.save(values, original.key || null)
      if ("error" in result) fail(result.error)
      else saved(result)
    } catch {
      fail("无法确认保存结果，请保留正文并检查档案。")
    } finally {
      setBusy(false)
    }
  }
  return (
    <dialog ref={dialog} className="glass-raised rounded-xl w-[680px] p-4 sm:p-6" aria-label="记录编辑"
      onCancel={e => {e.preventDefault(); close()}}>
      <form onSubmit={submit} onChange={() => touch(true)} className="flex flex-col gap-5">
        <SectionHead icon={SquarePen} accent="var(--hand)" title={original.key ? "修订记录 · 保留旧版" : "新记录"}
          actions={<button type="button" className="action !p-2 !min-h-[34px]" aria-label="关闭编辑器" onClick={close}><X size={18} /></button>} />
        {original.key && <p className="m-0 text-xs text-ash">正在修订 <span className="font-mono text-halo">{original.key}</span>；保存后会生成新版本，旧版本仍可随时查看。</p>}
        <div className="flex flex-wrap gap-3 text-sm">
          <label className="min-w-[132px]">类型
            <select className="mt-1 block w-full" value={kind} disabled={!!original.key} onChange={e => change(e.target.value)}>
              {kindOptions.map(k => <option key={k} value={k}>{k}</option>)}
            </select>
          </label>
          <label className="flex-1 min-w-[180px]">发生时间
            <input name="when" className="block w-full mt-1" placeholder="可留空，也可写「小学时」" defaultValue={original.when || ""} />
          </label>
          {kind === "判断" && (
            <label className="min-w-[132px]">状态
              <select className="block w-full mt-1" name="state" defaultValue={original.state || undefined}>
                {book.states.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          )}
        </div>
        <label className="text-sm">正文
          <textarea autoFocus required name="body" rows={7} defaultValue={original.body || ""}
            placeholder="写下想记住的事…" className="mt-1 block w-full text-base leading-7" />
        </label>
        {(options.length > 0 || kind === "判断") && (
          <fieldset className="m-0 p-0 border-0 min-w-0">
            <legend className="text-sm mb-2 p-0">关联记录{kind === "判断" ? " · 至少选择一条经历作为依据" : " · 可多选，链接指向精确版本"}</legend>
            <div className="max-h-[24vh] overflow-auto rounded-md border border-[color:var(--line-1)] p-1.5">
              {!options.length && <span className="block text-ash text-sm p-2">请先保存一条经历。</span>}
              {options.map(r => (
                <label key={r.key} className="flex items-center flex-wrap gap-2 text-sm py-2 px-1.5 cursor-pointer rounded hover:bg-[color:var(--surface-3)]">
                  <input type="checkbox" name="refs" value={r.key} defaultChecked={original.links?.includes(r.key)} />
                  <span style={{color: kindInk(r.kind)}} className="shrink-0">{r.kind}{book.latest.includes(r.key) ? "" : " · 旧版"}</span>
                  <span className="flex-1 min-w-[120px] break-words text-halo" title={headingOf(r)}>{headingOf(r)}</span>
                  <span className="ml-auto shrink-0 text-xs text-pewter font-mono">{r.created.slice(0, 10)} · v{r.version}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {error && <p role="alert" className="m-0 text-flare break-words">{error}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" className="action" disabled={busy} onClick={close}>取消</button>
          <button type="submit" className="action primary" disabled={busy}>{busy ? "保存中…" : "保存"}</button>
        </div>
      </form>
    </dialog>
  )
}

function Row({record: r, select, active = false}: {record: SnapshotRecord; select: (key: string) => void; active?: boolean}) {
  return (
    <button type="button" className="row" aria-current={active} onClick={() => select(r.key)} title={`${headingOf(r)}（${r.key} v${r.version}）`}>
      <span className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-xs text-ash">
        <Dot color={kindColor(r.kind)} />
        <span style={{color: kindInk(r.kind)}} className="font-semibold">{r.kind}</span>
        {status(r) && <span className="text-bone">{status(r)}</span>}
        {r.version > 1 && <span className="font-mono text-pewter">v{r.version}</span>}
        <span className="ml-auto font-mono text-pewter">{r.created.slice(0, 10)}</span>
      </span>
      <span className="block text-[14.5px] leading-snug mt-1.5 text-halo line-clamp-2 break-words">{headingOf(r)}</span>
    </button>
  )
}

function Library({tab, rows, all, book, initial, edit, startAchievement, save}: {
  tab: string; rows: SnapshotRecord[]; all: Record<string, SnapshotRecord>; book: Snapshot
  initial: string | null
  edit: (draft: Draft) => void
  startAchievement: (key: string | null) => void
  save: (values: SaveValues, previous: string | null) => Promise<{ ok: true; key: string | null } | { ok: false; error: string }>
}) {
  const [q, setQ] = useState("")
  const [picked, pick] = useState<string | null>(initial)
  const [shouldReveal, setShouldReveal] = useState(Boolean(initial && all[initial]))
  const detailRef = useRef<HTMLDivElement>(null)
  const matches = useMemo(() => searchLatest(rows, tab, q), [rows, tab, q])
  const r = (picked && all[picked]) || matches[0]
  const versions = useMemo(() => versionsOf(r, all), [r, all])
  const latestForRecord = versions.find(v => book.latest.includes(v.key)) || versions[0]

  useEffect(() => {
    if (!shouldReveal || !r) return
    const id = requestAnimationFrame(() => {
      setShouldReveal(false)
      const el = detailRef.current
      if (!el) return
      el.scrollIntoView({block: "start", behavior: "auto"})
      el.focus({preventScroll: true})
    })
    return () => cancelAnimationFrame(id)
  }, [picked, r, shouldReveal])

  const openExact = useCallback((key: string) => {
    if (!all[key]) return
    pick(key)
    setShouldReveal(true)
  }, [all])

  const HeaderIcon = tab === "全部" ? BookOpen : kindIcon(tab)
  const accent = tab === "全部" ? "var(--series-6)" : kindColor(tab)
  const typedRows = rows.filter(item => isInLibraryFilter(item, tab))
  const defaultKind = isArchiveTab(tab) ? (tab === "全部" ? "经历" : tab) : (isWorkTab(tab) ? tab : "经历")
  const inCurrentFilter = r ? matches.some(m => m.uid === r.uid) : false
  const dashboardProps = {filter: tab, matches, rows, all, book, select: openExact, edit, save, startAchievement, resumePreview: bridge.resumePreview, resumeExport: bridge.exportResume}

  return (
    <>
      <PageHeader icon={HeaderIcon} title={tabTitle(tab)}
        subtitle={`最新记录 ${typedRows.length} 条 · 当前匹配 ${matches.length} 条 · 点击上方图表或下方列表可查看精确版本`}
        actions={<>
          <label className="relative flex items-center flex-1 sm:flex-initial min-w-[190px] text-ash">
            <Search size={15} className="absolute left-3 shrink-0 pointer-events-none text-pewter" />
            <input type="search" placeholder="搜索当前分类正文、时间或编号" aria-label="搜索当前分类记录"
              className="w-full sm:w-60 !pl-9" value={q} onChange={e => {setQ(e.target.value); pick(null)}} />
          </label>
          {q && <button type="button" className="action !px-2.5" onClick={() => {setQ(""); pick(null)}} aria-label="清空搜索">清空</button>}
          <button type="button" className="action primary" onClick={() => edit({kind: defaultKind})}><Plus size={17} />新记录</button>
        </>} />

      {isArchiveTab(tab) ? <ArchiveViews {...dashboardProps} /> : isWorkTab(tab) ? <WorkViews {...dashboardProps} /> : null}

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(240px,300px)_minmax(0,1fr)] gap-5 items-start min-w-0">
        <Section name="matches" accent={accent}>
          <SectionHead title="记录列表" icon={Layers} accent={accent} meta={String(matches.length)} />
          <div className="overflow-auto max-h-[44vh] lg:max-h-[60vh] -mx-1 px-1 space-y-1 overscroll-contain">
            {matches.map(item => (
              <Row key={item.key} record={item} select={openExact} active={!!r && item.uid === r.uid} />
            ))}
            {!matches.length && (
              <div className="py-5 px-2 space-y-3 text-sm text-ash">
                {q ? (
                  <>
                    <p className="m-0 break-words">当前分类下没有匹配「{q}」的记录。</p>
                    <button type="button" className="action" onClick={() => {setQ(""); pick(null)}}>清空搜索</button>
                  </>
                ) : (
                  <>
                    <p className="m-0">{rows.length ? `还没有「${tabTitle(tab)}」记录。` : "档案还没有记录。先写下第一条，或在顶部切换已有档案。"}</p>
                    <button type="button" className="action primary" onClick={() => edit({kind: defaultKind})}>
                      <Plus size={16} />新建{tab === "全部" ? "经历" : tabTitle(tab)}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </Section>

        <div ref={detailRef} tabIndex={-1} className="min-w-0 scroll-mt-44 outline-none focus:outline-none">
          {r ? (
            <Section name="detail" accent={kindColor(r.kind)}>
              <SectionHead
                title={<span className="break-words">{r.kind}{!book.latest.includes(r.key) ? " · 历史版本" : ""}</span>}
                icon={kindIcon(r.kind)} accent={kindColor(r.kind)}
                actions={<>
                  {versions.length > 1 && (
                    <label className="flex items-center gap-1.5 text-xs text-ash">
                      <History size={14} className="shrink-0" />
                      <select aria-label="历史版本" value={r.key} onChange={e => openExact(e.target.value)}
                        className="!py-1.5 !px-2 text-xs max-w-full sm:max-w-[240px]">
                        {versions.map(v => (
                          <option key={v.key} value={v.key}>
                            第 {v.version} 版{book.latest.includes(v.key) ? " · 当前" : " · 历史"} · {createdLabel(v.created)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {!book.latest.includes(r.key) && latestForRecord && (
                    <button type="button" className="action !py-1.5 !px-2.5 text-xs" onClick={() => openExact(latestForRecord.key)}>打开最新版</button>
                  )}
                  {r.kind === "经历" && (
                    <button type="button" className="action !py-1.5 !px-2.5 text-xs" onClick={() => startAchievement(r.key)}>
                      <Sparkles size={14} />整理为成果
                    </button>
                  )}
                  {book.latest.includes(r.key) && (
                    <button type="button" className="action !py-1.5 !px-2.5 text-xs" onClick={() => edit(r)}>
                      <SquarePen size={14} />修订
                    </button>
                  )}
                </>} />

              <div className="flex items-center flex-wrap gap-2.5 text-sm text-ash">
                {status(r) && <Capsule color={r.review ? warning : "var(--glow)"}>{status(r)}</Capsule>}
                <Capsule color={kindColor(r.kind)}>v{r.version}{book.latest.includes(r.key) ? " · 最新" : " · 旧版"}</Capsule>
                {r.when && <span className="break-words">发生于 {r.when}</span>}
                <span className="font-mono text-xs break-all">{r.key}</span>
                <span className="text-xs text-pewter">保存于 {createdLabel(r.created)}</span>
              </div>
              {!book.latest.includes(r.key) && (
                <div className="rounded-md px-3 py-2 text-xs text-ash leading-6 border border-[color:var(--line-1)]" style={{background: "var(--surface-1)"}}>
                  正在查看不可变的历史版本；修订请打开最新版。旧版仍保留其当时的关联版本，不会自动替换为新引用。
                </div>
              )}
              {picked && !inCurrentFilter && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ash">
                  <span>当前详情来自精确跳转，不在上方列表的当前筛选结果中。</span>
                  {q && <button type="button" className="text-glow underline cursor-pointer" onClick={() => {setQ(""); pick(r.key)}}>清空搜索并在列表中定位</button>}
                </div>
              )}
              <article className="py-3 whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-8 text-[15.5px] text-bone">{r.body}</article>
              {(r.links?.length || 0) > 0 && (
                <div className="border-t border-[color:var(--line-1)] pt-3 space-y-2">
                  <p className="m-0 text-sm text-ash">关联的精确原始版本{r.review ? " · 部分依据已有新版或待核对，引用保持不变" : ""}</p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {r.links.map(key => all[key]
                      ? <Row key={key} record={all[key]} select={openExact} />
                      : <p key={key} className="m-0 text-xs text-flare break-all p-2">关联版本 {key} 不在当前快照中</p>)}
                  </div>
                </div>
              )}
            </Section>
          ) : (
            <Section name="detail-empty" accent={accent}>
              <EmptyState icon={kindIcon(tab === "全部" ? "经历" : tab)}
                title={q ? "没有可显示匹配详情的记录" : "选择一条记录查看详情"}
                hint="也可以点击上方仪表卡片或按 Ctrl+K 全局搜索任意版本。" />
            </Section>
          )}
        </div>
      </div>
    </>
  )
}

function App() {
  const [now, tick] = useState(() => new Date())
  const [book, load] = useState<Snapshot | null>(null)
  const [tab, setTab] = useState("今日")
  const [initial, pickInitial] = useState<string | null>(null)
  const [jumpSeq, bumpJump] = useState(0)
  const [bookEpoch, setBookEpoch] = useState(0)
  const scrollTopOnNav = useRef(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [achSeed, setAchSeed] = useState<AchFormSeed | null>(null)
  const [error, fail] = useState("")
  const [busy, setBusy] = useState(false)
  const [activeSaves, setActiveSaves] = useState(0)
  const savingRef = useRef(0)
  const choosingRef = useRef(false)
  const archiveToken = useRef(0)
  const dataVersionRef = useRef(0)
  const refreshingRef = useRef(false)
  const [ready, enable] = useState(bridge.available)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [navLocked, setNavLockedState] = useState(false)
  const navLockRef = useRef(false)
  const setNavLock = useCallback((locked: boolean) => { navLockRef.current = locked; setNavLockedState(locked) }, [])

  useEffect(() => {
    const timer = window.setInterval(() => tick(new Date()), 10000)
    if (bridge.available) enable(true)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        if (navLockRef.current || document.querySelector("dialog[open]")) return
        e.preventDefault()
        setPaletteOpen(open => !open)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const all = useMemo(() => {
    const map: Record<string, SnapshotRecord> = {}
    for (const r of book?.records || []) map[r.key] = r
    return map
  }, [book])
  const rows = useMemo(() => (book?.latest || []).flatMap(k => all[k] ? [all[k]] : []), [book, all])
  const parts = useMemo(() => (book?.kinds?.length ? book.kinds : Object.keys(KIND_META)).map(k => ({
    key: k, label: k, color: kindColor(k), value: rows.filter(r => r.kind === k).length,
  })), [book, rows])
  const counts = useMemo(() => {
    const out: Record<string, number> = {"全部": rows.length, "成果": (book?.achievements || []).length}
    for (const p of parts) out[p.key] = p.value
    out["项目"] = rows.filter(r => isInLibraryFilter(r, "项目")).length
    return out
  }, [rows, parts, book])

  function view(page: string, key: string | null = null) {
    if (!canChangeArchiveOrTab({savingCount: savingRef.current, uiLocked: navLockRef.current})) return
    const requested = page === "全部档案" ? "全部" : page
    const next = SHELL_ITEMS.some(item => item.id === requested) ? requested : "全部"
    scrollTopOnNav.current = key == null
    setTab(next)
    pickInitial(key)
    bumpJump(n => n + 1)
  }
  const select = useCallback((key: string) => {
    if (!canChangeArchiveOrTab({savingCount: savingRef.current, uiLocked: navLockRef.current})) return
    scrollTopOnNav.current = false
    setTab("全部")
    pickInitial(key)
    bumpJump(n => n + 1)
  }, [])
  const edit = useCallback((next: Draft = {}) => setDraft(next), [])
  const applySnapshot = useCallback((next: Snapshot) => {
    dataVersionRef.current += 1
    load(next)
  }, [])
  const saveToday = useCallback(async (values: SaveValues, previous: string | null = null): Promise<{ ok: true; key: string | null } | { ok: false; error: string }> => {
    if (!book) return { ok: false, error: "请先打开档案。" }
    if (!canStartPlanWrite({savingCount: savingRef.current, choosing: busy || choosingRef.current})) return { ok: false, error: "正在切换档案或已有保存正在进行，请稍候再保存。" }
    const token = archiveToken.current
    savingRef.current += 1
    setActiveSaves(n => n + 1)
    try {
      const result = await bridge.save(values, previous)
      if (token !== archiveToken.current) return { ok: false, error: "档案已切换，未应用这次保存结果。" }
      if ("error" in result) return { ok: false, error: result.error }
      applySnapshot(result)
      return { ok: true, key: result.selected ?? null }
    } catch {
      return { ok: false, error: "无法确认保存结果，请保留输入并检查档案。" }
    } finally {
      savingRef.current -= 1
      setActiveSaves(n => Math.max(0, n - 1))
    }
  }, [book, busy, applySnapshot])
  const planBatchSave = useCallback(async (input: {batchId: string; items: PlanSaveItemInput[]; confirmed: boolean}): Promise<PlanSaveResult> => {
    if (!book) return {error: "请先打开档案。"}
    if (!canStartPlanWrite({savingCount: savingRef.current, choosing: busy || choosingRef.current})) {
      return {error: "正在切换档案或已有保存正在进行，本批尚未提交；请稍候用原草稿重试。"}
    }
    const token = archiveToken.current
    savingRef.current += 1
    setActiveSaves(n => n + 1)
    try {
      const result = await bridge.planSave(input)
      if (token !== archiveToken.current) return {error: "档案已切换，未应用这次保存结果，请在新档案中重新核对。", uncertain: true}
      if (!("error" in result)) {
        const mismatch = validatePlanBatchOutcomeMatch(input.batchId, input.items, result)
        if (mismatch) return {error: `规划批次返回未通过核对（${mismatch}），结果不确定，未加载该快照；请用原条目重试核对。`, uncertain: true}
        applySnapshot(result.snapshot)
      }
      return result
    } catch {
      return {error: "无法确认规划批次保存结果，请保留草稿并用原条目重试核对。", uncertain: true}
    } finally {
      savingRef.current = Math.max(0, savingRef.current - 1)
      setActiveSaves(n => Math.max(0, n - 1))
    }
  }, [book, busy, applySnapshot])

  const refreshArchive = useCallback(async () => {
    if (!book) return {error: "请先打开档案。"}
    if (refreshingRef.current) return {error: "正在执行只读刷新，请稍候再试。"}
    if (choosingRef.current || savingRef.current > 0) return {error: "正在切换档案或保存进行中，请稍后再刷新。"}
    const tokenAtStart = archiveToken.current
    const versionAtStart = dataVersionRef.current
    refreshingRef.current = true
    try {
      const snap = await bridge.refresh()
      if ("error" in snap) return snap
      if (!shouldApplyRefreshSnapshot({
        tokenAtStart, tokenNow: archiveToken.current,
        versionAtStart, versionNow: dataVersionRef.current,
        savingCount: savingRef.current, choosing: choosingRef.current,
      })) {
        return {error: "只读刷新期间档案已切换、有并发保存或新快照更新，已丢弃过期刷新结果，未覆盖当前界面；请重新只读核对。"}
      }
      applySnapshot(snap)
      return snap
    } catch {
      return {error: "只读刷新请求失败，未改动当前界面。"}
    } finally {
      refreshingRef.current = false
    }
  }, [book, applySnapshot])

  const startAchievement = useCallback((key: string | null) => {
    setAchSeed(seedForNew(key, all))
  }, [all])

  async function choose() {
    if (busy || choosingRef.current || !canChangeArchiveOrTab({savingCount: savingRef.current, uiLocked: navLockRef.current})) return
    choosingRef.current = true
    setBusy(true)
    fail("")
    try {
      const result = await bridge.choose()
      if (!result) { /* folder picker cancelled */ }
      else if ("error" in result) fail(result.error)
      else {
        archiveToken.current += 1
        applySnapshot(result)
        setBookEpoch(n => n + 1)
        setDraft(null)
        setAchSeed(null)
        view("今日")
      }
    } catch {
      fail("未能打开本地目录，请重新选择。")
    } finally {
      choosingRef.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    document.title = book ? `MyLifeOS · ${tabTitle(tab)}` : "MyLifeOS · Pulse"
  }, [book, tab])

  useEffect(() => {
    if (!scrollTopOnNav.current) return
    scrollTopOnNav.current = false
    window.scrollTo({top: 0, left: 0, behavior: "auto"})
  }, [tab, jumpSeq, bookEpoch])

  return (
    <div className={book ? "min-h-screen" : "welcome min-h-screen"}>
      <a href="#content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[1000] focus:rounded-md focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:bg-[var(--midnight)] focus:text-[var(--halo)] focus:outline focus:outline-2 focus:outline-[var(--hand)]">
        跳到主要内容
      </a>
      <AppHeader book={book} tab={tab} now={now} counts={counts} chooseBusy={busy} canChoose={ready}
        saving={activeSaves > 0 || navLocked} onTab={page => view(page)} onChoose={choose} onSearch={() => setPaletteOpen(true)} />

      {error && (
        <div className="max-w-[1680px] mx-auto px-4 sm:px-8 pt-4">
          <div role="alert" className="glass-raised rounded-lg px-4 py-3 flex items-start gap-3 text-flare">
            <span className="min-w-0 flex-1 break-words leading-6">{error}</span>
            <button type="button" className="shrink-0 p-1 text-ash hover:text-halo" aria-label="关闭提示" onClick={() => fail("")}><X size={16} /></button>
          </div>
        </div>
      )}

      {book ? (
        <main id="content" tabIndex={-1} className="outline-none focus:outline-none min-h-[70vh]">
          <PageShell key={bookEpoch}>
            {tab === "规划" ? (
              <PlanPage book={book} rows={rows} all={all} save={saveToday} planBatch={planBatchSave}
                refreshArchive={refreshArchive} select={select} editRaw={edit} view={view} onLockChange={setNavLock} />
            ) : tab === "今日" ? (
              <Today now={now} rows={rows} parts={parts} edit={edit} view={view} select={select} book={book} all={all} save={saveToday}
                planBatch={planBatchSave} refreshArchive={refreshArchive} onPlanLockChange={setNavLock} />
            ) : tab === "成果" ? (
              <AchievementsPage book={book} all={all} select={select} initial={initial}
                onNew={key => startAchievement(key)} onEdit={a => setAchSeed(seedForEdit(a))} />
            ) : isLibraryTab(tab) ? (
              <Library key={tab + ":" + jumpSeq + ":" + (initial ?? "")} tab={tab} rows={rows} all={all} book={book}
                initial={initial} edit={edit} startAchievement={key => startAchievement(key)} save={saveToday} />
            ) : null}
          </PageShell>
        </main>
      ) : (
        <main id="content" tabIndex={-1} className="landing outline-none focus:outline-none">
          <div className="welcome-card">
            <p className="welcome-eyebrow">本地个人档案</p>
            <h1>打开我的档案</h1>
            <p className="welcome-copy">选择已有档案，或选一个空文件夹开始。档案以 Markdown 文件保存在所选目录。</p>
            <button type="button" className="action primary welcome-primary" disabled={!ready || busy} onClick={choose}>
              <FolderOpen size={18} />{busy ? "正在选择…" : "选择档案文件夹"}<ArrowRight size={16} />
            </button>
            {!ready && <p className="welcome-note">请在 MyLifeOS 桌面应用中打开以访问本地目录。</p>}
            <p className="welcome-foot">Markdown 明文 · 修订保留历史版本</p>
          </div>
        </main>
      )}

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} book={book}
        onTab={page => view(page)} onSelect={select} onChoose={choose} onNew={kind => edit({kind: kind || "经历"})} />

      {draft && book && (
        <Editor original={draft} book={book} rows={rows} all={all} cancel={() => setDraft(null)}
          saved={result => {
            applySnapshot(result)
            setDraft(null)
            if (result.selected) select(result.selected)
          }} />
      )}
      {achSeed && book && (
        <AchievementEditor seed={achSeed} book={book} all={all} cancel={() => setAchSeed(null)}
          saved={result => {applySnapshot(result); setAchSeed(null)}} />
      )}
    </div>
  )
}

createRoot(document.getElementById("root")!).render(<App />)
