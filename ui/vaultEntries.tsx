import {useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent} from "react"
import {ChevronDown, FolderLock, FolderOpen, FolderPlus, LoaderCircle, LockKeyhole} from "lucide-react"
import type {ArchiveEntryAction, Snapshot} from "./bridge"

export const folderLabel = (folder: string) => folder.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || folder

export const ARCHIVE_ENTRY_ITEMS: readonly {
  action: ArchiveEntryAction
  label: string
  icon: typeof FolderOpen
  description: string
  keywords: readonly string[]
}[] = [
  {
    action: "create",
    label: "创建加密档案",
    icon: FolderPlus,
    description: "选择空文件夹",
    keywords: ["新建", "创建", "加密", "密码", "原生加密", "create", "vault", "encrypted"],
  },
  {
    action: "open",
    label: "打开已有档案",
    icon: FolderOpen,
    description: "用密码或恢复密钥解锁",
    keywords: ["选档", "切换档案", "打开档案", "文件夹", "密码", "恢复密钥", "open", "folder", "unlock"],
  },
]

export function ArchiveMenuPanel({disabled, onPick, itemRefs}: {
  disabled?: boolean
  onPick: (action: ArchiveEntryAction) => void
  itemRefs?: {current: Array<HTMLButtonElement | null>}
}) {
  return (
    <div role="menu" aria-label="档案打开与切换入口" className="py-1">
      {ARCHIVE_ENTRY_ITEMS.map(({action, label, icon: Icon}, i) => (
        <button key={action} ref={el => {if (itemRefs) itemRefs.current[i] = el}}
          type="button" role="menuitem" disabled={disabled}
          onClick={() => onPick(action)}
          className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left text-sm text-halo hover:bg-[color:var(--surface-2)] focus:bg-[color:var(--surface-2)] outline-none border-l-2 border-transparent focus:border-[color:var(--hand)]">
          <Icon size={17} aria-hidden="true" />{label}
        </button>
      ))}
    </div>
  )
}

export function ArchiveSwitch({book, busy, disabled, onAction}: {
  book: Snapshot
  busy: boolean
  disabled: boolean
  onAction: (action: ArchiveEntryAction) => void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])
  const pendingFocus = useRef<number | null>(null)

  useEffect(() => {
    if (!open) return
    const idx = pendingFocus.current
    pendingFocus.current = null
    if (idx !== null) itemRefs.current[idx]?.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("mousedown", onDown)
      document.removeEventListener("keydown", onKey)
    }
  }, [open])

  const openAt = (index: number) => {
    if (disabled) return
    pendingFocus.current = index
    setOpen(true)
  }

  const onTriggerKey = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown") {e.preventDefault(); openAt(0)}
    else if (e.key === "ArrowUp") {e.preventDefault(); openAt(ARCHIVE_ENTRY_ITEMS.length - 1)}
  }

  const onPanelKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const active = itemRefs.current.findIndex(el => el === document.activeElement)
    if (e.key === "ArrowDown") {
      e.preventDefault()
      itemRefs.current[(active + 1) % ARCHIVE_ENTRY_ITEMS.length]?.focus()
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      itemRefs.current[(active <= 0 ? ARCHIVE_ENTRY_ITEMS.length : active) - 1]?.focus()
    } else if (e.key === "Home") {
      e.preventDefault()
      itemRefs.current[0]?.focus()
    } else if (e.key === "End") {
      e.preventDefault()
      itemRefs.current[ARCHIVE_ENTRY_ITEMS.length - 1]?.focus()
    }
  }

  return (
    <div ref={rootRef} className="relative shrink-0" data-archive-switch="true">
      <button ref={triggerRef} type="button"
        onClick={() => open ? setOpen(false) : openAt(0)}
        onKeyDown={onTriggerKey}
        disabled={disabled}
        aria-haspopup="menu" aria-expanded={open}
        title={book.folder}
        aria-label={`切换加密档案，当前 ${book.folder}`}
        className={"action !min-h-[34px] !px-2 sm:!px-3 flex items-center gap-1.5 " + (open ? "!bg-[color:var(--surface-3)]" : "")}>
        <FolderLock className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline max-w-[110px] truncate">
          {busy ? "正在处理…" : folderLabel(book.folder)}
        </span>
        <ChevronDown className={"w-3.5 h-3.5 transition-transform " + (open ? "rotate-180" : "")} strokeWidth={1.8} />
      </button>
      {open && (
        <div onKeyDown={onPanelKey}
          className="glass-raised absolute right-0 top-[calc(100%+6px)] z-[90] w-44 rounded-xl overflow-hidden border border-[color:var(--line-1)]">
          <ArchiveMenuPanel disabled={disabled} itemRefs={itemRefs} onPick={action => {
            setOpen(false)
            onAction(action)
          }} />
        </div>
      )}
    </div>
  )
}

export function ArchiveLanding({ready, busy, onAction}: {
  ready: boolean
  busy: boolean
  onAction: (action: ArchiveEntryAction) => void
}) {
  return (
    <div className="welcome-card" aria-busy={busy}>
      <div className="welcome-mark" aria-hidden="true">
        {busy ? <LoaderCircle size={40} className="motion-safe:animate-spin" /> : <LockKeyhole size={38} strokeWidth={1.6} />}
      </div>
      <h1>{busy ? "正在处理…" : "我的档案"}</h1>
      {ARCHIVE_ENTRY_ITEMS.map(({action, label, icon: Icon}) => (
        <button key={action} type="button" className={action === "create" ? "action primary" : "action"}
          disabled={!ready || busy} data-archive-entry={action} onClick={() => onAction(action)}>
          <Icon size={19} aria-hidden="true" />{label}
        </button>
      ))}
      {!ready && <p role="status" className="text-sm text-ash">请在桌面应用中打开</p>}
    </div>
  )
}
