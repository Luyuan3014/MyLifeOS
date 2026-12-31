import {useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent} from "react"
import {ArrowRight, ChevronDown, FolderInput, FolderOpen, Lock, ShieldAlert, ShieldCheck} from "lucide-react"
import type {ArchiveEntryAction, Snapshot} from "./bridge"

export const folderLabel = (folder: string) => folder.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || folder

export const ARCHIVE_ENTRY_ITEMS: readonly {
  action: ArchiveEntryAction
  label: string
  description: string
  keywords: readonly string[]
}[] = [
  {
    action: "create",
    label: "创建加密档案",
    description: "在空文件夹新建原生加密档案（新建默认）",
    keywords: ["新建", "创建", "加密", "密码", "默认", "create", "vault", "encrypted"],
  },
  {
    action: "open",
    label: "打开已有档案",
    description: "打开加密档案（密码或恢复密钥）或旧版明文档案",
    keywords: ["选档", "切换档案", "打开档案", "文件夹", "密码", "恢复密钥", "open", "folder", "unlock"],
  },
  {
    action: "migrate",
    label: "导入旧版 Markdown 档案",
    description: "迁移旧明文档案到新空目录的加密库，源目录不变且仍为明文",
    keywords: ["迁移", "导入", "旧版", "明文", "Markdown", "migrate", "import"],
  },
]

export function ArchiveMenuPanel({disabled, onPick, itemRefs}: {
  disabled?: boolean
  onPick: (action: ArchiveEntryAction) => void
  itemRefs?: {current: Array<HTMLButtonElement | null>}
}) {
  return (
    <div role="menu" aria-label="档案打开与切换入口" className="py-1">
      {ARCHIVE_ENTRY_ITEMS.map((item, i) => {
        const Icon = item.action === "create" ? ShieldCheck : item.action === "open" ? FolderOpen : FolderInput
        return (
          <button key={item.action} ref={el => {if (itemRefs) itemRefs.current[i] = el}}
            type="button" role="menuitem" disabled={disabled}
            onClick={() => onPick(item.action)}
            className="w-full flex items-start gap-2.5 px-3 py-2.5 text-left hover:bg-[color:var(--surface-2)] focus:bg-[color:var(--surface-2)] outline-none border-l-2 border-transparent focus:border-[color:var(--hand)]">
            <Icon className="w-4 h-4 mt-0.5 shrink-0 text-ash" strokeWidth={1.7} />
            <span className="min-w-0 flex flex-col">
              <span className="text-[13px] leading-5 font-semibold text-halo">{item.label}</span>
              <span className="text-[11.5px] leading-[17px] text-ash break-words">{item.description}</span>
            </span>
          </button>
        )
      })}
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

  const statusTitle = book.encrypted
    ? "当前为原生加密档案，可切换打开、新建或导入旧库"
    : "当前为旧版明文档案（未加密），可切换档案或导入到加密库"

  return (
    <div ref={rootRef} className="relative shrink-0" data-archive-switch="true" data-archive-encrypted={book.encrypted ? "true" : "false"}>
      <button ref={triggerRef} type="button"
        onClick={() => open ? setOpen(false) : openAt(0)}
        onKeyDown={onTriggerKey}
        disabled={disabled}
        aria-haspopup="menu" aria-expanded={open}
        title={`${statusTitle}（当前：${book.folder}）`}
        aria-label={`档案切换菜单，当前 ${book.folder}，${book.encrypted ? "加密档案" : "旧版明文档案"}`}
        data-archive-encrypted={book.encrypted ? "true" : "false"}
        className={"action !min-h-[34px] !px-2 sm:!px-3 flex items-center gap-1.5 " + (open ? "!bg-[color:var(--surface-3)]" : "")}>
        <FolderOpen className="w-4 h-4 shrink-0" />
        <span className="hidden sm:inline max-w-[110px] truncate">
          {busy ? "正在处理…" : folderLabel(book.folder)}
        </span>
        {book.encrypted
          ? <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-ash whitespace-nowrap" title="当前档案已加密"><Lock className="w-3 h-3" />加密</span>
          : <span className="rounded px-1 py-0.5 text-[10.5px] font-semibold whitespace-nowrap" style={{color: "var(--warn)", background: "color-mix(in srgb, var(--warn) 14%, transparent)"}} title="旧版明文档案未加密，可导入到加密库">明文</span>}
        <ChevronDown className={"w-3.5 h-3.5 transition-transform " + (open ? "rotate-180" : "")} strokeWidth={1.8} />
      </button>
      {open && (
        <div onKeyDown={onPanelKey}
          className="glass-raised absolute right-0 top-[calc(100%+6px)] z-[90] w-72 rounded-xl overflow-hidden border border-[color:var(--line-1)]">
          <div className="px-3 py-2 border-b border-[color:var(--line-1)] text-[11.5px] text-ash flex items-center gap-1.5">
            {book.encrypted ? <ShieldCheck className="w-3.5 h-3.5 text-halo" /> : <ShieldAlert className="w-3.5 h-3.5" />}
            <span className="truncate">{book.encrypted ? "当前为加密档案" : "当前为明文档案（未加密）"}</span>
          </div>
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
    <div className="welcome-card">
      <p className="welcome-eyebrow">本地个人档案</p>
      <h1>打开我的档案</h1>
      <p className="welcome-copy">新建默认使用原生加密保存在所选空文件夹。可打开已有加密或旧版明文档案，也可把旧明文档案迁移到新的加密目录。</p>
      <button type="button" className="action primary welcome-primary" disabled={!ready || busy}
        data-archive-entry="create" onClick={() => onAction("create")}>
        <ShieldCheck size={18} />{busy ? "正在处理…" : "创建加密档案"}<ArrowRight size={16} />
      </button>
      <div className="welcome-secondary">
        <button type="button" className="action" disabled={!ready || busy} data-archive-entry="open" onClick={() => onAction("open")}>
          <FolderOpen size={16} />打开已有档案
        </button>
        <button type="button" className="action" disabled={!ready || busy} data-archive-entry="migrate" onClick={() => onAction("migrate")}>
          <FolderInput size={16} />导入旧版 Markdown 档案
        </button>
      </div>
      {!ready && <p className="welcome-note">请在 MyLifeOS 桌面应用中打开以访问本地目录。</p>}
      <p className="welcome-foot">原生加密 · 支持密码或恢复密钥解锁 · 修订保留历史版本</p>
      <p className="welcome-foot">密码与恢复密钥同时遗失无法找回；旧版明文库仅兼容打开并标明「明文」，不再默认新建明文。</p>
    </div>
  )
}
