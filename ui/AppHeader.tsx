/* Adapted from Daniel Miessler’s LifeOS Pulse (b0f3e245):
   src/components/AppHeader.tsx and src/components/nav/GroupNav.tsx.
   Routes are replaced by MyLifeOS local tabs; pinning/Ask/network modules are omitted. */
import {useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent} from "react"
import {ChevronDown, FolderOpen, Search} from "lucide-react"
import type {Snapshot} from "./bridge"
import {ThemePicker} from "./ThemePicker"
import {NAV_GROUPS, tabTitle, type NavGroup} from "./shellNav"

const BrandMark = () => (
  <svg viewBox="0 0 24 24" className="w-6 h-6 shrink-0" aria-hidden>
    <circle cx="12" cy="12" r="9.5" fill="none" stroke="var(--halo)" strokeWidth="1.6" />
    <line x1="12" y1="1" x2="12" y2="8.5" stroke="var(--hand)" strokeWidth="2.6" />
  </svg>
)

const shortDayFmt = new Intl.DateTimeFormat("zh-CN", {month: "numeric", day: "numeric", weekday: "short"})
export const folderLabel = (folder: string) => folder.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || folder

function GroupNav({groups, tab, counts, onTab}: {
  groups: readonly NavGroup[]; tab: string; counts: Record<string, number>; onTab: (tab: string) => void
}) {
  const [openId, setOpenId] = useState<string | null>(null)
  const [maxHeight, setMaxHeight] = useState<number | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const panels = useRef(new Map<string, HTMLDivElement>())
  const pendingFocus = useRef<"first" | "last" | null>(null)
  const here = groups.find(g => g.items.some(i => i.id === tab))

  useEffect(() => {setOpenId(null)}, [tab])

  const close = useCallback((refocus: boolean) => {
    setOpenId(was => {
      if (was && refocus) buttons.current.get(was)?.focus()
      return null
    })
  }, [])

  useEffect(() => {
    if (!openId) {setMaxHeight(null); return}
    const top = panels.current.get(openId)?.getBoundingClientRect().top ?? 0
    setMaxHeight(Math.max(180, Math.floor(window.innerHeight - top - 10)))
    if (pendingFocus.current) {
      const items = [...(panels.current.get(openId)?.querySelectorAll<HTMLButtonElement>("[data-nav-item]") ?? [])]
      const target = pendingFocus.current === "first" ? items[0] : items[items.length - 1]
      target?.focus()
      pendingFocus.current = null
    }
  }, [openId])

  useEffect(() => {
    if (!openId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {e.preventDefault(); close(true)}
    }
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) close(false)
    }
    const y0 = window.scrollY
    const onScroll = () => {if (Math.abs(window.scrollY - y0) > 48) close(false)}
    document.addEventListener("keydown", onKey)
    document.addEventListener("pointerdown", onDown)
    window.addEventListener("scroll", onScroll, {passive: true})
    return () => {
      document.removeEventListener("keydown", onKey)
      document.removeEventListener("pointerdown", onDown)
      window.removeEventListener("scroll", onScroll)
    }
  }, [openId, close])

  const onButtonKey = (e: ReactKeyboardEvent<HTMLButtonElement>, id: string) => {
    const ids = groups.map(g => g.id)
    const at = ids.indexOf(id)
    const move = (to: number) => {
      e.preventDefault()
      buttons.current.get(ids[(to + ids.length) % ids.length])?.focus()
    }
    if (e.key === "ArrowRight") move(at + 1)
    else if (e.key === "ArrowLeft") move(at - 1)
    else if (e.key === "Home") move(0)
    else if (e.key === "End") move(ids.length - 1)
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault()
      pendingFocus.current = e.key === "ArrowDown" ? "first" : "last"
      if (openId === id) {
        const items = [...(panels.current.get(id)?.querySelectorAll<HTMLButtonElement>("[data-nav-item]") ?? [])]
        const target = e.key === "ArrowDown" ? items[0] : items[items.length - 1]
        target?.focus()
        pendingFocus.current = null
      } else setOpenId(id)
    }
  }

  const onPanelKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("[data-nav-item]")]
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    if (at < 0 || !items.length) return
    const to = e.key === "ArrowDown" || e.key === "ArrowRight" ? (at + 1) % items.length
      : e.key === "ArrowUp" || e.key === "ArrowLeft" ? (at - 1 + items.length) % items.length
      : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : -1
    if (to < 0) return
    e.preventDefault()
    items[to].focus()
  }

  return (
    <div ref={rootRef} className="relative pb-2.5 pt-0.5">
      <nav aria-label="主导航" className="relative">
        <ul className="grid grid-cols-3 gap-1.5 sm:flex sm:flex-wrap sm:gap-1.5 list-none m-0 p-0">
          {groups.map(g => {
            const Icon = g.icon
            const lit = here?.id === g.id
            const isOpen = openId === g.id
            return (
              <li key={g.id} className="min-w-0 sm:min-w-[148px]"
                style={{"--accent": g.accent} as CSSProperties}
                onBlur={e => {
                  if (isOpen && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) setOpenId(null)
                }}>
                <button type="button"
                  ref={el => {if (el) buttons.current.set(g.id, el); else buttons.current.delete(g.id)}}
                  aria-expanded={isOpen} aria-controls={`pulse-nav-panel-${g.id}`}
                  aria-current={lit ? "true" : undefined}
                  aria-label={`${g.label}，${g.items.length} 个栏目${lit ? "，当前分组" : ""}`}
                  onClick={() => setOpenId(isOpen ? null : g.id)}
                  onKeyDown={e => onButtonKey(e, g.id)}
                  className={"w-full flex items-center gap-1.5 sm:gap-2.5 rounded-md border min-h-[50px] sm:min-h-[44px] px-2 sm:px-3 text-left " +
                    (lit
                      ? "border-[color:color-mix(in_srgb,var(--hand)_45%,transparent)] bg-[color:color-mix(in_srgb,var(--hand)_7%,transparent)] text-hand"
                      : isOpen
                        ? "border-[color:var(--accent)] bg-[color:var(--surface-3)] text-halo"
                        : "border-[color:color-mix(in_srgb,var(--accent)_28%,transparent)] text-bone hover:bg-[color:var(--surface-3)]")}>
                  <Icon aria-hidden className="w-[18px] h-[18px] shrink-0" style={{color: lit ? "var(--hand)" : g.accent}} strokeWidth={1.7} />
                  <span className="min-w-0 flex flex-col text-left">
                    <span className={"text-[13.5px] sm:text-[14.5px] leading-5 whitespace-nowrap " + (lit ? "font-bold" : "font-semibold")}>{g.label}</span>
                    <span className={"text-[12px] leading-4 truncate max-w-[78px] sm:max-w-[150px] " + (lit ? "text-hand font-semibold" : "text-pewter")}>
                      {lit ? tabTitle(tab) : `${g.items.length} 个栏目`}
                    </span>
                  </span>
                  <ChevronDown aria-hidden className={"ml-auto w-4 h-4 shrink-0 text-pewter max-sm:hidden " + (isOpen ? "rotate-180 text-halo" : "")} />
                </button>

                <div id={`pulse-nav-panel-${g.id}`} hidden={!isOpen}
                  ref={el => {if (el) panels.current.set(g.id, el); else panels.current.delete(g.id)}}
                  className="absolute left-0 right-0 top-full z-50 mt-1.5">
                  <div onKeyDown={onPanelKey}
                    className="glass-raised rounded-lg px-2 py-2 sm:px-4 sm:py-3 overflow-y-auto overscroll-contain"
                    style={{maxHeight: maxHeight ?? undefined, borderColor: `color-mix(in srgb, ${g.accent} 45%, transparent)`}}>
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 px-2 pb-2 mb-1.5 border-b border-[color:var(--line-1)]">
                      <Icon aria-hidden className="self-center w-4 h-4 shrink-0" style={{color: g.accent}} />
                      <span className="text-[16px] leading-6 font-bold text-halo">{g.label}</span>
                      <span className="text-[13px] text-ash min-w-0">{g.blurb}</span>
                      <span className="ml-auto font-mono text-[11px] text-pewter">Esc 关闭</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1" role="group" aria-label={`${g.label}栏目`}>
                      {g.items.map(item => {
                        const ItemIcon = item.icon
                        const current = item.id === tab
                        return (
                          <button key={item.id} type="button" data-nav-item={item.id}
                            aria-current={current ? "page" : undefined}
                            onClick={() => {
                              onTab(item.id)
                              close(false)
                              buttons.current.get(g.id)?.focus({preventScroll: true})
                            }}
                            className={"group flex items-center gap-2.5 min-h-[52px] px-2.5 py-2 rounded-md border-b-2 text-left min-w-0 " +
                              (current
                                ? "text-hand border-[color:var(--hand)] bg-[color:color-mix(in_srgb,var(--hand)_8%,transparent)]"
                                : "text-bone border-transparent hover:bg-[color:var(--surface-3)]")}>
                            <span aria-hidden className="grid place-items-center w-8 h-8 shrink-0 rounded-md border"
                              style={{
                                color: current ? "var(--hand)" : g.accent,
                                borderColor: current ? "var(--hand)" : `color-mix(in srgb, ${g.accent} 40%, transparent)`,
                                background: `color-mix(in srgb, ${g.accent} 10%, transparent)`,
                              }}>
                              <ItemIcon className="w-4 h-4" strokeWidth={1.7} />
                            </span>
                            <span className="min-w-0 flex flex-col flex-1">
                              <span className="flex items-baseline gap-2 text-[14.5px] leading-5 font-semibold">
                                <span>{item.label}</span>
                                {counts[item.id] !== undefined && <span className="font-mono text-[12px] text-pewter font-normal">{counts[item.id]}</span>}
                              </span>
                              <span className="text-[12.5px] leading-[18px] text-ash break-words">{item.description}</span>
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      </nav>
    </div>
  )
}

export function AppHeader({book, tab, now, counts, chooseBusy, saving = false, canChoose, onTab, onChoose, onSearch}: {
  book: Snapshot | null; tab: string; now: Date; counts: Record<string, number>
  chooseBusy: boolean; saving?: boolean; canChoose: boolean
  onTab: (tab: string) => void; onChoose: () => void; onSearch: () => void
}) {
  const pageTitle = book ? tabTitle(tab) : "欢迎"
  const brandInner = (
    <>
      <BrandMark />
      <span className="hidden sm:inline shrink-0 text-[20px] leading-7 font-bold tracking-[0.03em] text-halo">MyLifeOS</span>
      <span className="hidden md:inline text-[14px] text-ash pl-2.5 border-l border-[color:var(--line-2)]">Pulse</span>
      <span className="sm:pl-2.5 sm:border-l border-[color:var(--line-2)] text-[17px] sm:text-[20px] leading-7 font-normal text-halo truncate max-w-[42vw] sm:max-w-none" title={pageTitle}>
        {pageTitle}
      </span>
    </>
  )

  return (
    <header className="pulse-app-header relative lg:sticky lg:top-0 z-40">
      <div className="max-w-[1680px] mx-auto px-3 sm:px-8">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-2.5 pb-2 sm:pt-3 sm:pb-2.5">
          {book
            ? <button type="button" onClick={() => onTab("今日")} aria-label="MyLifeOS Pulse，返回今日"
                className="flex items-center gap-2 sm:gap-2.5 min-w-0 text-left rounded-md">{brandInner}</button>
            : <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">{brandInner}</div>}

          <div className="order-2 sm:order-2 flex items-center gap-2 text-[12px] text-ash whitespace-nowrap max-sm:hidden">
            <span>{shortDayFmt.format(now)}</span>
            <span className="text-pewter" aria-hidden>·</span>
            <span className="font-mono text-halo">{now.toTimeString().slice(0, 5)}</span>
          </div>

          <div className="order-3 ml-auto flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <button type="button" onClick={onSearch} title="全局快速查找与跳转 (Ctrl+K)" aria-label="全局快速查找与跳转，快捷键 Ctrl+K"
              className="flex items-center justify-center gap-2 h-9 px-2 sm:px-2.5 rounded-md text-ash hover:text-halo hover:bg-[color:var(--surface-3)] border border-transparent hover:border-[color:var(--line-1)]">
              <Search className="w-4 h-4 shrink-0" strokeWidth={1.7} />
              <kbd className="hidden md:inline font-mono text-[11px] text-pewter">Ctrl K</kbd>
            </button>
            <ThemePicker />
            <button type="button" onClick={onChoose} disabled={!canChoose || chooseBusy || saving}
              title={saving ? "正在保存今日记录，请稍候再切换档案" : book ? `切换档案目录（当前：${book.folder}）` : "选择本地档案目录"}
              aria-label={book ? `切换档案目录，当前 ${book.folder}` : "选择档案目录"}
              className={"action !min-h-[36px] !px-2 sm:!px-3 max-w-[120px] sm:max-w-[230px] " + (book ? "" : "primary")}>
              <FolderOpen className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline truncate">
                {chooseBusy ? "正在选择…" : saving ? "正在保存…" : book ? folderLabel(book.folder) : "选择档案"}
              </span>
            </button>
          </div>
        </div>
        {book && <GroupNav groups={NAV_GROUPS} tab={tab} counts={counts} onTab={onTab} />}
      </div>
    </header>
  )
}
