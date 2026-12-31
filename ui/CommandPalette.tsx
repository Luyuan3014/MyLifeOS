/* Local-only command palette adapted from LifeOS Pulse (b0f3e245)
   src/components/palette/CommandPalette.tsx and src/lib/palette/fuzzy.ts.
   No network/wiki lane, no external router, no stored frecency. */
import {useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent} from "react"
import {FolderInput, FolderOpen, FolderSearch, Moon, Plus, Search, ShieldCheck, SquarePen, type LucideIcon} from "lucide-react"
import type {ArchiveEntryAction, Snapshot, SnapshotRecord} from "./bridge"
import {ARCHIVE_ENTRY_ITEMS} from "./vaultEntries"
import {applyChoice} from "./ThemePicker"
import {SHELL_ITEMS, fuzzyScore, headingOf, recordMatchScore, statusOf} from "./shellNav"
import {planKindLabel} from "./planFormat"
import {isActionRecord} from "./todayModel"

type ActionKind = "new" | "choose" | "theme" | "vault-create" | "vault-migrate"
type Result = {
  id: string
  lane: "页面与操作" | "档案记录"
  label: string
  description: string
  icon: LucideIcon
  kind: "tab" | "action" | "record"
  tab?: string
  action?: ActionKind
  record?: SnapshotRecord
  oldVersion?: boolean
}

function recordKindTag(r: SnapshotRecord): string {
  return planKindLabel(r) || (isActionRecord(r) ? "行动" : r.kind)
}

function toggleMode() {
  const el = document.documentElement
  applyChoice(el.dataset.theme || "halo", el.dataset.mode === "light" ? "dark" : "light")
}

export function buildPaletteResults(query: string, book: Snapshot | null): Result[] {
  const q = query.trim()
  const out: Result[] = []
  const actionMeta: Record<ArchiveEntryAction, {action: ActionKind; icon: LucideIcon}> = {
    create: {action: "vault-create", icon: ShieldCheck},
    open: {action: "choose", icon: FolderOpen},
    migrate: {action: "vault-migrate", icon: FolderInput},
  }
  const actions: {action: ActionKind; label: string; description: string; icon: LucideIcon; keywords: readonly string[]}[] = [
    ...(book ? [{action: "new" as const, label: "新建记录", description: "写一条新经历、人物、判断或工作记录", icon: Plus, keywords: ["新建", "新记录", "写", "create", "new"]}] : []),
    ...ARCHIVE_ENTRY_ITEMS.map(e => ({action: actionMeta[e.action].action, label: e.label, description: e.description, icon: actionMeta[e.action].icon, keywords: e.keywords})),
    {action: "theme" as const, label: "切换深色 / 浅色模式", description: "在当前主题的深浅版本之间切换", icon: Moon, keywords: ["主题", "深色", "浅色", "明暗", "mode", "theme"]},
  ]

  if (q) {
    const navMatches: {item: Result; score: number}[] = []
    if (book) {
      for (const item of SHELL_ITEMS) {
        const score = fuzzyScore(q, item.label, [item.title, item.description, ...item.keywords])
        if (score > 0) navMatches.push({score, item: {id: `tab:${item.id}`, lane: "页面与操作", label: item.label, description: item.description, icon: item.icon, kind: "tab", tab: item.id}})
      }
    }
    for (const a of actions) {
      const score = fuzzyScore(q, a.label, [a.description, ...a.keywords])
      if (score > 0) navMatches.push({score, item: {id: `action:${a.action}`, lane: "页面与操作", label: a.label, description: a.description, icon: a.icon, kind: "action", action: a.action}})
    }
    navMatches.sort((a, b) => b.score - a.score)
    out.push(...navMatches.slice(0, 8).map(m => m.item))

    if (book) {
      const byKey = new Map<string, SnapshotRecord>()
      for (const r of book.records) byKey.set(r.key, r)
      const latest = new Set(book.latest)
      const records = [...byKey.values()]
        .map(r => ({r, score: recordMatchScore(r, q)}))
        .filter(x => x.score > 0)
        .sort((a, b) => (b.score + (latest.has(b.r.key) ? 4 : 0)) - (a.score + (latest.has(a.r.key) ? 4 : 0)) || b.r.version - a.r.version || b.r.created.localeCompare(a.r.created))
        .slice(0, 8)
      for (const {r} of records) {
        out.push({
          id: `record:${r.key}`, lane: "档案记录", label: headingOf(r), icon: SHELL_ITEMS.find(i => i.id === r.kind)?.icon ?? FolderSearch,
          kind: "record", record: r, oldVersion: !latest.has(r.key),
          description: `${recordKindTag(r)} · v${r.version}${latest.has(r.key) ? "" : "（旧版）"}${statusOf(r) ? " · " + statusOf(r) : ""}${r.when ? " · " + r.when : ""}`,
        })
      }
    }
    return out
  }

  if (book) {
    for (const item of SHELL_ITEMS) {
      out.push({id: `tab:${item.id}`, lane: "页面与操作", label: item.label, description: item.description, icon: item.icon, kind: "tab", tab: item.id})
    }
  }
  for (const a of actions) {
    out.push({id: `action:${a.action}`, lane: "页面与操作", label: a.label, description: a.description, icon: a.icon, kind: "action", action: a.action})
  }
  if (book) {
    const recent = [...book.records]
      .filter(r => book.latest.includes(r.key))
      .sort((a, b) => b.created.localeCompare(a.created) || b.version - a.version)
      .slice(0, 5)
    for (const r of recent) {
      out.push({
        id: `record:${r.key}`, lane: "档案记录", label: headingOf(r), icon: SHELL_ITEMS.find(i => i.id === r.kind)?.icon ?? FolderSearch,
        kind: "record", record: r, description: `${recordKindTag(r)}${r.when ? " · " + r.when : ""} · ${r.created.slice(0, 10)}`,
      })
    }
  }
  return out
}

export function CommandPalette({open, onClose, book, onTab, onSelect, onArchiveAction, onNew}: {
  open: boolean
  onClose: () => void
  book: Snapshot | null
  onTab: (tab: string) => void
  onSelect: (key: string) => void
  onArchiveAction: (action: ArchiveEntryAction) => void
  onNew: (kind?: string) => void
}) {
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef(true)
  const results = useMemo(() => buildPaletteResults(query, book), [query, book])
  const index = Math.min(selected, Math.max(0, results.length - 1))

  const closePalette = useCallback((refocus: boolean) => {
    restoreFocus.current = refocus
    onClose()
  }, [onClose])

  useEffect(() => {
    if (!open) return
    restoreFocus.current = true
    setQuery("")
    setSelected(0)
    const previous = document.activeElement as HTMLElement | null
    const bodyOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    const raf = requestAnimationFrame(() => inputRef.current?.focus())
    return () => {
      cancelAnimationFrame(raf)
      document.body.style.overflow = bodyOverflow
      if (restoreFocus.current) previous?.focus?.({preventScroll: true})
      restoreFocus.current = true
    }
  }, [open])

  useEffect(() => {setSelected(0)}, [query])
  useEffect(() => {
    if (!open) return
    document.getElementById(`palette-result-${index}`)?.scrollIntoView({block: "nearest"})
  }, [index, open])

  if (!open) return null

  const activate = (item: Result | undefined) => {
    if (!item) return
    closePalette(item.kind === "action" && item.action === "theme")
    if (item.kind === "tab" && item.tab) {
      onTab(item.tab)
      requestAnimationFrame(() => document.getElementById("content")?.focus({preventScroll: true}))
    }
    else if (item.kind === "record" && item.record) onSelect(item.record.key)
    else if (item.action === "new") onNew("经历")
    else if (item.action === "choose") onArchiveAction("open")
    else if (item.action === "vault-create") onArchiveAction("create")
    else if (item.action === "vault-migrate") onArchiveAction("migrate")
    else if (item.action === "theme") toggleMode()
  }

  const onInputKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || (e.ctrlKey && e.key.toLowerCase() === "n")) {
      e.preventDefault()
      setSelected(results.length ? (index + 1) % results.length : 0)
    } else if (e.key === "ArrowUp" || (e.ctrlKey && e.key.toLowerCase() === "p")) {
      e.preventDefault()
      setSelected(results.length ? (index - 1 + results.length) % results.length : 0)
    } else if (e.key === "Enter") {
      e.preventDefault()
      activate(results[index])
    }
  }

  const onPanelKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault()
      e.stopPropagation()
      closePalette(true)
      return
    }
    if (e.key !== "Tab" || !panelRef.current) return
    const stops = [...panelRef.current.querySelectorAll<HTMLElement>("input, button:not([disabled])")]
    if (!stops.length) return
    const at = stops.indexOf(document.activeElement as HTMLElement)
    const next = e.shiftKey ? (at <= 0 ? stops.length - 1 : at - 1) : (at < 0 || at === stops.length - 1 ? 0 : at + 1)
    e.preventDefault()
    stops[next].focus()
  }

  let lastLane = ""
  return (
    <div className="fixed inset-0 z-[100] flex items-start justify-center pt-[9vh] sm:pt-[14vh] px-3"
      onMouseDown={e => {if (e.target === e.currentTarget) closePalette(true)}}>
      <div aria-hidden className="absolute inset-0" style={{background: "color-mix(in srgb, var(--abyss) 76%, transparent)", backdropFilter: "blur(4px)"}}
        onMouseDown={() => closePalette(true)} />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label="全局快速查找与跳转" onKeyDown={onPanelKey}
        className="relative w-full max-w-[680px] max-h-[82vh] glass-raised rounded-xl overflow-hidden flex flex-col">
        <div className="flex items-center gap-3 px-4 py-3 border-b border-[color:var(--line-1)] shrink-0">
          <Search className="w-4 h-4 text-ash shrink-0" />
          <input ref={inputRef} type="text" role="combobox" aria-expanded="true" aria-controls="palette-results"
            aria-autocomplete="list" aria-activedescendant={results.length ? `palette-result-${index}` : undefined}
            aria-label="搜索页面、操作或档案记录" autoComplete="off"
            value={query} onChange={e => setQuery(e.target.value)} onKeyDown={onInputKey}
            placeholder={book ? "搜索页面、操作、编号或正文…" : "搜索打开档案、主题…"}
            className="flex-1 !bg-transparent !border-0 !p-0 !text-[15px] text-halo placeholder:text-ash" />
          <kbd className="shrink-0 text-[11px] px-1.5 py-0.5 rounded border border-[color:var(--line-2)] text-ash font-mono">Esc</kbd>
        </div>

        <div id="palette-results" role="listbox" aria-label="搜索结果" className="overflow-y-auto overscroll-contain py-2 flex-1 min-h-[120px]">
          {results.map((item, i) => {
            const Icon = item.icon
            const active = i === index
            const heading = lastLane !== item.lane
            lastLane = item.lane
            return (
              <div key={item.id}>
                {heading && <div role="presentation" className="px-4 pt-2 pb-1 font-mono text-[11px] text-pewter">{item.lane}</div>}
                <button type="button" id={`palette-result-${i}`} role="option" aria-selected={active}
                  onMouseMove={() => {if (selected !== i) setSelected(i)}}
                  onClick={() => activate(item)}
                  className={"w-full text-left px-4 py-2.5 flex items-center gap-3 border-l-2 " +
                    (active ? "bg-[color:var(--surface-3)] border-[color:var(--hand)]" : "border-transparent hover:bg-[color:var(--surface-2)]")}>
                  <Icon className={"w-4 h-4 shrink-0 " + (active ? "text-halo" : "text-ash")} strokeWidth={1.7} />
                  <span className="flex-1 min-w-0 flex flex-col">
                    <span className={"text-[14px] leading-5 break-words " + (active ? "text-halo font-semibold" : "text-bone")}>{item.label}</span>
                    <span className="text-[12.5px] leading-[18px] text-ash break-words">{item.description}</span>
                  </span>
                  {item.record && (
                    <span className="shrink-0 max-w-[110px] font-mono text-[11px] text-pewter truncate" title={item.record.key}>
                      {item.oldVersion ? "旧 · " : ""}{item.record.key}
                    </span>
                  )}
                  {active && <kbd aria-hidden className="shrink-0 text-[12px] px-1.5 py-0.5 rounded border border-[color:var(--line-2)] text-ash font-mono">↵</kbd>}
                </button>
              </div>
            )
          })}
          {!results.length && (
            <div className="px-5 py-8 text-center space-y-3">
              <p className="m-0 text-sm text-ash break-words">没有找到与「{query}」匹配的页面、操作或记录。</p>
              <p className="m-0 text-xs text-pewter">可换用编号、标题片段、发生时间或类型关键词；旧版本也可按完整编号查找。</p>
              <button type="button" className="action" onClick={() => {setQuery(""); inputRef.current?.focus()}}>清空搜索</button>
            </div>
          )}
        </div>

        <div className="shrink-0 px-4 py-2 border-t border-[color:var(--line-1)] flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-pewter">
          <span>↑↓ 选择</span><span>Enter 打开</span><span>Esc 关闭</span>
          <span className="ml-auto inline-flex items-center gap-1.5"><SquarePen className="w-3 h-3" /> 完全离线检索本地数据</span>
        </div>
      </div>
    </div>
  )
}
