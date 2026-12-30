import type { KeyboardEvent as ReactKeyboardEvent, ReactNode, Ref } from "react"
import {
  ArrowRight, ArrowUpRight, BookOpen, BriefcaseBusiness, Compass, Keyboard, Layers, Link2, Sparkles, SquarePen, Target, Users, X,
  type LucideIcon,
} from "lucide-react"
import type { AchievementView } from "./bridge"
import { agoLabel, kindColor, recordTitle, type RecentRecordItem } from "./todayModel"

const KIND_ICON: Record<string, LucideIcon> = {
  经历: BookOpen, 人物: Users, 项目: Layers, 求职: BriefcaseBusiness, 判断: Sparkles, 目标: Target, 决策: Compass,
}

const iconOf = (kind: string): LucideIcon => KIND_ICON[kind] || SquarePen

export function TodayHorizon() {
  return (
    <svg className="today-horizon" viewBox="0 0 250 114" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="today-ridge" x2="0" y2="1">
          <stop stopColor="var(--hand)" stopOpacity=".18" />
          <stop offset="1" stopColor="var(--hand)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <circle cx="177" cy="51" r="35" fill="var(--hand)" opacity=".06" />
      <circle cx="177" cy="51" r="27" stroke="var(--hand)" opacity=".28" />
      <path d="M0 99Q39 62 72 71T141 60Q170 38 200 60T250 73V114H0" fill="url(#today-ridge)" />
      <path d="M0 99Q39 62 72 71T141 60Q170 38 200 60T250 73M30 111Q125 65 165 85T250 84" stroke="var(--hand)" strokeOpacity=".38" />
      <path d="M30 94C84 57 91 116 124 79S153 63 177 51" stroke="var(--glow)" strokeOpacity=".7" strokeWidth="1.7" strokeDasharray="4 5" />
      <circle cx="30" cy="94" r="4" fill="var(--glow)" />
      <circle cx="124" cy="79" r="3.5" fill="var(--hand)" />
      <path d="M177 51V18" stroke="var(--glow)" strokeWidth="2" />
      <path d="M177 18l22 7-22 8" fill="var(--hand)" />
    </svg>
  )
}

export type ComposerNotice = { key: string | null; text: string } | null

export function TodayComposer({ text, sourceKey, sourceTitle, activeCount, busy, error, notice, textareaRef,
  onChange, onKeyDown, onAddAction, onSaveExperience, onClearSource, onOpenNotice, planner }: {
  text: string
  sourceKey: string | null
  sourceTitle: string
  activeCount: number
  busy: boolean
  error: string
  notice: ComposerNotice
  textareaRef: Ref<HTMLTextAreaElement>
  onChange: (value: string) => void
  onKeyDown: (e: ReactKeyboardEvent<HTMLTextAreaElement>) => void
  onAddAction: () => void
  onSaveExperience: () => void
  onClearSource: () => void
  onOpenNotice: (key: string) => void
  planner?: ReactNode
}) {
  const empty = !text.trim()
  return (
    <section className="today-composer" data-today-composer aria-label="今日输入">
      <div className="today-composer-body">
        <label htmlFor="today-composer-input" className="sr-only">想推进的事或一句经历</label>
        <textarea id="today-composer-input" ref={textareaRef} value={text} disabled={busy}
          rows={sourceKey ? 3 : 1}
          placeholder={activeCount ? "再添加一件事，或记一句经历…" : "写下一句话，或一个想推进的想法…"}
          onChange={e => onChange(e.target.value)} onKeyDown={onKeyDown}
          className="today-composer-input" autoComplete="off" />
        {sourceKey && (
          <div className="today-source" data-today-source={sourceKey}>
            <Link2 size={14} className="shrink-0" />
            <span className="min-w-0 flex-1 break-words">接着：{sourceTitle}</span>
            <span className="today-source-key">{sourceKey}</span>
            <button type="button" className="today-icon-button" aria-label="取消接着这条记录（保留输入）"
              title="取消接着这条记录（保留输入）" onClick={onClearSource} disabled={busy}><X size={14} /></button>
          </div>
        )}
        <div className="today-composer-actions">
          {planner}
          <button type="button" className="action" data-today-add disabled={busy || empty} onClick={onAddAction}>
            <ArrowRight size={16} />加入今日
          </button>
          <button type="button" className="action" data-today-experience disabled={busy || empty} onClick={onSaveExperience}>
            <BookOpen size={15} />{busy ? "保存中…" : "记一句经历"}
          </button>
          <span className="today-composer-note" title="回车加入今日，Shift+回车换行">
            <Keyboard size={15} aria-hidden />
            <span className="sr-only">回车加入今日，Shift+回车换行</span>
          </span>
        </div>
      </div>
      {error && <p role="alert" className="today-feedback today-feedback-error">{error}</p>}
      {notice && !error && (
        <p role="status" className="today-feedback">
          {notice.text}
          {notice.key && (
            <button type="button" className="today-feedback-link" onClick={() => onOpenNotice(notice.key!)}>
              打开<ArrowRight size={12} />
            </button>
          )}
        </p>
      )}
    </section>
  )
}

export function RecentRecords({ items, achievements, nowMs, onOpen, onViewAll, onPick }: {
  items: RecentRecordItem[]
  achievements: AchievementView[]
  nowMs: number
  onOpen: (key: string) => void
  onViewAll: () => void
  onPick: (item: RecentRecordItem) => void
}) {
  if (items.length === 0) return null
  return (
    <section className="today-recent" data-today-recent aria-labelledby="today-recent-title">
      <div className="today-section-head">
        <h2 id="today-recent-title">最近记录</h2>
        <button type="button" className="today-text-link" onClick={onViewAll}>全部档案<ArrowRight size={13} /></button>
      </div>
      <ul className="today-recent-list">
        {items.map(item => {
          const Icon = iconOf(item.kind)
          const title = recordTitle(item.record, achievements)
          const meta = [item.kind, item.createdMs ? agoLabel(item.createdMs, nowMs) : "时间未知"].filter(Boolean).join(" · ")
          return (
            <li key={item.key} className="today-recent-row" data-recent-key={item.key}>
              <button type="button" className="today-recent-main" onClick={() => onOpen(item.key)} title={`打开精确版本 ${item.key}`}>
                <span aria-hidden className="today-recent-icon" style={{ color: kindColor(item.kind) }}><Icon size={17} /></span>
                <span className="min-w-0 flex-1">
                  <span className="today-recent-title">{title}</span>
                  <span className="today-recent-meta">{meta}</span>
                </span>
              </button>
              <button type="button" className="today-recent-continue" onClick={() => onPick(item)}
                title={`把 ${item.key} 的正文带入输入框，并把该精确版本作为依据`}>
                接着做<ArrowUpRight size={14} />
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
