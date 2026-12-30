// Adapted from Daniel Miessler’s LifeOS Pulse (MIT, commit b0f3e245). See THIRD_PARTY_NOTICES.md.
// 上游布局与卡片来源：app/today/page.tsx (独立列栈、卡片按内容取高不拉伸)、
// app/today/sections.tsx (TodayGrid, InMotion, Blockers 无告警时平静绿)、app/today/call.tsx (重点块 + 一键展开 Why)、
// app/today/ontask.tsx (Line of sight 目标与关联缘由)、app/today/week.tsx (按日分组与 Show more)、
// app/work/WeekRing.tsx (24h 圆环刻度/扇形/指针交互语言)。
import { useMemo, useState } from "react"
import {
  ArrowRight, BookOpen, BriefcaseBusiness, CalendarDays, CheckCircle2, ChevronDown, Clock3, Compass, Crosshair,
  Disc3, History, Layers, ListChecks, Plus, Sparkles, SquarePen, Sun, Target, Users, type LucideIcon,
} from "lucide-react"
import { PageHeader } from "./pulse/chrome"
import { Capsule, Dot, Section, SectionHead, SegmentBar, tint, type Part } from "./pulse/marks"
import type { AchievementView, Snapshot, SnapshotRecord } from "./bridge"
import { TodayDayRing, WeekBars, Expander } from "./todayCharts"
import { ActionCenter, QuickCapture, RecentProgressSection, StaleRemindersSection, type TodaySave } from "./todayActions"
import {
  kindColor, kindLabel, agoLabel, localDayKey, localClockLabel, localDateTimeLabel, recordTitle, hourBucketsForDay,
  collectVersionEvents, buildWeekDays, buildReviewItems, buildFocusItems, buildArchiveParts, isAchievementRecord, buildActionItems,
  formatDayHeading, initialDayClock, resolveSelectedDay, applyDayPick, reconcileDayClock, applyHourSelect, applyHourHover,
  type VersionEvent, type ReviewItem, type FocusItem,
} from "./todayModel"

const KIND_ICON: Record<string, LucideIcon> = {
  经历: BookOpen, 人物: Users, 项目: Layers, 求职: BriefcaseBusiness, 判断: Sparkles, 目标: Target, 决策: Compass,
}

const CAPTURE_TEXT: Record<string, string> = {
  经历: "写下经历", 求职: "记录求职", 目标: "设定目标",
  人物: "记人物", 项目: "建项目", 判断: "写判断", 决策: "记决策",
}

export type TodayProps = {
  now: Date
  rows: SnapshotRecord[]
  parts?: Part[]
  edit: (draft: { kind: string }) => void
  view: (page: string, key?: string | null) => void
  select: (key: string) => void
  book?: Snapshot | null
  all?: Record<string, SnapshotRecord>
  save: TodaySave
}

const iconOf = (kind: string): LucideIcon => KIND_ICON[kind] || SquarePen

function VersionRow({ e, achievements, latestSet, nowMs, onOpen }: {
  e: VersionEvent; achievements: AchievementView[]; latestSet: Set<string>; nowMs: number; onOpen: (key: string) => void
}) {
  const c = kindColor(e.kind)
  const title = recordTitle(e.record, achievements)
  return (
    <button type="button" onClick={() => onOpen(e.key)}
      title={`打开第 ${e.version} 版（${e.key}） · ${localDateTimeLabel(e.ms)} 保存\n${title}`}
      className="w-full text-left rounded-md px-2 py-1.5 min-w-0 hover:bg-[var(--surface-1)] cursor-pointer">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-ash">
        <Dot color={c} size={6} />
        <span style={{ color: c }} className="font-semibold">{isAchievementRecord(e.record) ? "成果" : kindLabel(e.kind)}</span>
        <span className="font-mono text-bone">{localClockLabel(e.ms)}</span>
        <span>{e.version === 1 ? "初版" : `第 ${e.version} 版`}</span>
        {!latestSet.has(e.key) && <span className="text-pewter">历史版</span>}
        <span className="ml-auto text-pewter shrink-0">{agoLabel(e.ms, nowMs)}</span>
      </span>
      <span className="block text-[13px] leading-snug text-bone mt-0.5 break-words line-clamp-2">{title}</span>
    </button>
  )
}

function DayDetail({ buckets, dayKey, todayKey, hour, onClearHour, onGoToday, achievements, latestSet, nowMs, select, edit }: {
  buckets: ReturnType<typeof hourBucketsForDay>
  dayKey: string
  todayKey: string
  hour: number | null
  onClearHour: () => void
  onGoToday: () => void
  achievements: AchievementView[]
  latestSet: Set<string>
  nowMs: number
  select: (key: string) => void
  edit: (d: { kind: string }) => void
}) {
  const [allOpen, setAllOpen] = useState(false)
  const dayEvents = buckets.flatMap(b => b.events)
  const scoped = hour !== null ? buckets[hour].events : dayEvents
  const shown = allOpen ? scoped : scoped.slice(0, 3)
  const pad = (n: number) => String(n).padStart(2, "0")

  return (
    <div className="flex flex-col gap-1.5 pt-2 border-t border-[color:var(--line-1)] min-w-0">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs min-w-0">
        <span className="font-semibold text-bone text-[12.5px]">
          {hour !== null ? `${pad(hour)}:00–${pad((hour + 1) % 24)}:00 的版本保存` : `当天全部版本保存（${dayEvents.length}）`}
        </span>
        {hour !== null && scoped.length !== dayEvents.length && <span className="text-pewter">全天 {dayEvents.length}</span>}
        <span className="ml-auto flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
          {hour !== null && <button type="button" onClick={onClearHour} className="font-semibold text-glow hover:text-halo cursor-pointer">查看全天</button>}
          {dayKey !== todayKey && <button type="button" onClick={onGoToday} className="font-semibold text-glow hover:text-halo cursor-pointer">回到今天</button>}
        </span>
      </div>

      {dayEvents.length === 0 ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ash py-1">
          <span>{dayKey === todayKey ? "今天还没有版本保存" : "这一天没有版本保存"}，按保存时间统计、与发生时间分开。</span>
          {dayKey === todayKey && <button type="button" onClick={() => edit({ kind: "经历" })} className="font-semibold text-glow hover:text-halo cursor-pointer">现在写一条</button>}
        </div>
      ) : scoped.length === 0 ? (
        <p className="m-0 text-xs text-ash py-1">这一小时没有保存，可点其他时段或「查看全天」。</p>
      ) : (
        <div className="flex flex-col min-w-0 -mx-1">
          {shown.map(e => (
            <VersionRow key={e.key} e={e} achievements={achievements} latestSet={latestSet} nowMs={nowMs} onOpen={select} />
          ))}
          {scoped.length > 3 && (
            <div className="pt-1 px-1">
              <Expander open={allOpen} onToggle={() => setAllOpen(o => !o)}
                more={`展开其余 ${scoped.length - 3} 条`} less="收起" name="day-versions" />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function FocusRow({ item, nowMs, select, achievements }: {
  item: FocusItem; nowMs: number; select: (key: string) => void; achievements: AchievementView[]
}) {
  const [open, setOpen] = useState(false)
  const c = kindColor(item.kind)
  const bodyLines = (item.record.body || "").split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  const restBody = bodyLines.slice(1).join("\n")
  const block = {
    background: `linear-gradient(90deg, ${tint(c, 10)}, ${tint(c, 2)} 80%)`,
    boxShadow: `inset 0 0 0 1px ${tint(c, 18)}`,
  }
  return (
    <li className="flex flex-col gap-1.5 rounded-md py-2 px-2.5 min-w-0" style={block} data-focus={item.kind}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs min-w-0">
        <Capsule color={c}>{item.kind}</Capsule>
        {item.links.length > 0 && <span className="text-[11px] text-ash">关联依据 {item.links.length}</span>}
        <span className="ml-auto text-[11px] text-pewter">{agoLabel(item.createdMs, nowMs)}</span>
      </div>
      <button type="button" onClick={() => select(item.key)} title={`打开：${item.title}`}
        className="text-left min-w-0 break-words line-clamp-2 text-halo text-[13px] leading-snug font-semibold cursor-pointer hover:text-glow">
        {item.title}
      </button>
      {!open && restBody && <p className="m-0 text-xs text-ash leading-snug line-clamp-2 break-words">{restBody}</p>}
      <div className="flex items-center justify-end gap-3 pt-0.5 text-xs">
        <button type="button" onClick={() => select(item.key)} className="font-semibold text-ash hover:text-halo cursor-pointer">打开</button>
        <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)}
          className="inline-flex items-center gap-0.5 font-semibold text-pewter hover:text-halo cursor-pointer">
          缘由<ChevronDown size={12} style={{ transform: open ? "rotate(180deg)" : undefined }} />
        </button>
      </div>
      {open && (
        <div className="flex flex-col gap-2 pt-2 border-t border-[color:var(--line-1)] text-xs min-w-0">
          <div className="whitespace-pre-wrap break-words text-[12.5px] text-bone leading-relaxed">{item.record.body}</div>
          {item.links.length > 0 ? (
            <div className="flex flex-col gap-1">
              <span className="font-semibold text-ash">关联的缘由 / 依据（精确版本）</span>
              {item.links.map(link => {
                const r = link.record
                return (
                  <button key={link.key} type="button" onClick={() => select(link.key)} title={`打开精确版本 ${link.key}`}
                    className="w-full text-left rounded px-1.5 py-1 hover:bg-[var(--surface-1)] cursor-pointer min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-ash">
                      <Dot color={r ? kindColor(r.kind) : "var(--series-1)"} size={6} />
                      <span>{r ? r.kind : "依据缺失"}</span>
                      <span className="font-mono break-all">{link.key}</span>
                      {r && !link.isLatest && <span style={{ color: "var(--series-4)" }}>旧版</span>}
                    </span>
                    <span className="block text-bone mt-0.5 break-words line-clamp-2">{r ? recordTitle(r, achievements) : "当前快照中找不到该版本原文"}</span>
                  </button>
                )
              })}
            </div>
          ) : (
            <p className="m-0 text-pewter leading-snug">暂未关联依据。修订时可勾选经历或判断原文作为依据。</p>
          )}
          {item.inbound.length > 0 && (
            <div className="flex flex-col gap-1">
              <span className="font-semibold text-ash">引用它的最新记录（{item.inbound.length}）</span>
              <div className="flex flex-wrap gap-1.5">
                {item.inbound.slice(0, 4).map(r => (
                  <button key={r.key} type="button" onClick={() => select(r.key)} title={recordTitle(r, achievements)}
                    className="max-w-full text-left rounded-md px-2 py-0.5 text-[11px] text-bone hover:text-halo cursor-pointer break-words"
                    style={{ background: tint(kindColor(r.kind), 12), boxShadow: `inset 0 0 0 1px ${tint(kindColor(r.kind), 32)}` }}>
                    {r.kind} · {recordTitle(r, achievements)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </li>
  )
}

function ReviewRow({ item, all, nowMs, select, view }: {
  item: ReviewItem; all: Record<string, SnapshotRecord>; nowMs: number; select: (key: string) => void; view: (page: string, key?: string | null) => void
}) {
  const [open, setOpen] = useState(false)
  const statusColor = item.statusLabel === "待确认" ? "var(--series-1)" : item.statusLabel === "待补充" ? "var(--series-2)" : "var(--series-4)"
  const block = {
    background: `linear-gradient(90deg, ${tint(statusColor, 9)}, ${tint(statusColor, 2)} 80%)`,
    boxShadow: `inset 0 0 0 1px ${tint(statusColor, 16)}`,
  }
  return (
    <li className="relative flex flex-col gap-1 rounded-md py-1.5 pl-3 pr-2 min-w-0" style={block} data-review={item.statusLabel}>
      <span aria-hidden className="absolute left-0 top-0 bottom-0 w-[3px] rounded-l-md" style={{ background: statusColor }} />
      <div className="flex flex-wrap items-center gap-1.5 text-xs min-w-0">
        <Capsule color={item.badge === "成果整理" ? "var(--series-5)" : kindColor(item.badge)}>{item.badge}</Capsule>
        <Capsule color={statusColor}>{item.statusLabel}</Capsule>
        <span className="ml-auto text-[11px] text-pewter shrink-0">{agoLabel(item.createdMs, nowMs)}</span>
      </div>
      <button type="button" onClick={() => select(item.selectKey)}
        className="text-left min-w-0 break-words line-clamp-2 text-halo text-[13px] leading-snug font-semibold cursor-pointer hover:text-glow">
        {item.title}
      </button>
      <div className="flex flex-wrap items-center justify-end gap-x-2.5 gap-y-1 pt-0.5 text-[11.5px]">
        <button type="button" onClick={() => select(item.selectKey)}
          className="px-2 py-0.5 rounded font-semibold cursor-pointer"
          style={{ background: tint(statusColor, 20), color: "var(--halo)" }}>打开</button>
        {item.source === "achievement" && (
          <button type="button" onClick={() => view("成果", item.selectKey)}
            className="px-2 py-0.5 rounded font-semibold cursor-pointer"
            style={{ background: tint("var(--series-3)", 18), color: "var(--halo)" }}>去成果核对</button>
        )}
        <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)}
          className="inline-flex items-center gap-0.5 font-semibold text-pewter hover:text-halo cursor-pointer">
          明细<ChevronDown size={12} style={{ transform: open ? "rotate(180deg)" : undefined }} />
        </button>
      </div>
      {open && (
        <div className="flex flex-col gap-1.5 pt-1.5 mt-0.5 border-t border-[color:var(--line-1)] text-xs min-w-0">
          <p className="m-0 text-ash leading-relaxed break-words">{item.reason}</p>
          {item.stalePairs.length > 0 && (
            <div className="flex flex-col gap-1">
              {item.stalePairs.map(p => (
                <div key={`${p.cited}->${p.latest}`} className="flex flex-wrap items-center gap-2 rounded p-1.5" style={{ background: "var(--surface-1)" }}>
                  <button type="button" onClick={() => select(p.cited)} className="font-mono text-glow underline cursor-pointer">旧版 {p.cited}</button>
                  <ArrowRight size={11} className="text-pewter" />
                  <button type="button" onClick={() => select(p.latest)} className="font-mono text-glow underline cursor-pointer">新版 {p.latest}</button>
                </div>
              ))}
            </div>
          )}
          {item.basisLinks.length > 0 && item.source === "record" && (
            <div className="flex flex-col gap-1">
              <span className="font-semibold text-bone">所引依据（{item.basisLinks.length}）</span>
              {item.basisLinks.slice(0, 5).map(k => {
                const r = all?.[k]
                return (
                  <button key={k} type="button" onClick={() => select(k)} className="text-left rounded px-1.5 py-1 hover:bg-[var(--surface-1)] cursor-pointer min-w-0">
                    <span className="font-mono text-[11px] text-glow break-all mr-1.5">{k}</span>
                    <span className="text-bone break-words">{r ? recordTitle(r) : "未找到该版本"}</span>
                  </button>
                )
              })}
            </div>
          )}
          {item.unverifiedNumbers.length > 0 && <p className="m-0 break-words text-ash">待核数字：{item.unverifiedNumbers.join("、")}</p>}
          {item.questions.length > 0 && (
            <ul className="m-0 p-0 list-none flex flex-col gap-1">
              {item.questions.slice(0, 6).map((q, i) => (
                <li key={i} className="flex items-start gap-1.5 leading-snug break-words">
                  <span className="shrink-0 font-semibold" style={{ color: q.blocking ? statusColor : "var(--pewter)" }}>{q.blocking ? "必补" : "建议"}</span>
                  <span className="text-bone min-w-0 flex-1 break-words">{q.text}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  )
}

function ReviewList({ items, all, nowMs, select, view }: {
  items: ReviewItem[]; all: Record<string, SnapshotRecord>; nowMs: number; select: (key: string) => void; view: (page: string, key?: string | null) => void
}) {
  const [openAll, setOpenAll] = useState(false)
  const shown = openAll ? items : items.slice(0, 3)
  const nReview = items.filter(i => i.statusLabel === "依据待复核").length
  const nConfirm = items.filter(i => i.statusLabel === "待确认").length
  const nAch = items.filter(i => i.source === "achievement").length
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-ash">
        <span className="inline-flex items-center gap-1"><Dot color="var(--series-4)" size={6} />待复核 <b className="font-mono text-bone">{nReview}</b></span>
        <span className="inline-flex items-center gap-1"><Dot color="var(--series-1)" size={6} />判断待确认 <b className="font-mono text-bone">{nConfirm}</b></span>
        <span className="inline-flex items-center gap-1"><Dot color="var(--series-5)" size={6} />成果待核对 <b className="font-mono text-bone">{nAch}</b></span>
      </div>
      <ul className={"flex flex-col gap-1.5 m-0 p-0 list-none min-w-0" + (openAll ? " max-h-[360px] overflow-y-auto pr-1" : "")}>
        {shown.map(i => <ReviewRow key={i.id} item={i} all={all} nowMs={nowMs} select={select} view={view} />)}
      </ul>
      {items.length > 3 && (
        <Expander open={openAll} onToggle={() => setOpenAll(o => !o)}
          more={`展开其余 ${items.length - 3} 项`} less="只显示前 3 项" name="today-review-all" />
      )}
    </>
  )
}

function MotionRow({ e, nowMs, latestSet, achievements, onOpen }: {
  e: VersionEvent; nowMs: number; latestSet: Set<string>; achievements: AchievementView[]; onOpen: (key: string) => void
}) {
  const c = kindColor(e.kind)
  const title = recordTitle(e.record, achievements)
  return (
    <li className="min-w-0">
      <button type="button" onClick={() => onOpen(e.key)} title={`打开第 ${e.version} 版（${e.key}） · ${localDateTimeLabel(e.ms)} 保存`}
        className="w-full text-left rounded px-1.5 py-1 hover:bg-[var(--surface-1)] cursor-pointer min-w-0 flex items-start gap-2">
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] leading-snug text-bone line-clamp-2 break-words">{title}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-pewter">
            <Dot color={c} size={6} />
            <span style={{ color: c }}>{isAchievementRecord(e.record) ? "成果" : kindLabel(e.kind)}</span>
            <span>{e.version === 1 ? "初版" : `修订至第 ${e.version} 版`}</span>
            {!latestSet.has(e.key) && <span>· 历史版</span>}
          </span>
        </span>
        <span className="font-mono text-[11px] text-pewter shrink-0 pt-0.5">{agoLabel(e.ms, nowMs)}</span>
      </button>
    </li>
  )
}

export function Today({ now, rows = [], parts = [], edit, view, select, book, all, save }: TodayProps) {
  const safeRows = Array.isArray(rows) ? rows : []
  const safeAll = useMemo(() => {
    if (all && Object.keys(all).length > 0) return all
    const map: Record<string, SnapshotRecord> = {}
    for (const r of safeRows) if (r) map[r.key] = r
    return map
  }, [all, safeRows])
  const achievements = book?.achievements || []
  const kinds = book?.kinds || []
  const nowMs = now.getTime()
  const todayKey = localDayKey(now)
  const [dayClock, setDayClock] = useState(initialDayClock)
  const [prevTodayKey, setPrevTodayKey] = useState(todayKey)
  if (prevTodayKey !== todayKey) {
    // 渲染期同步上一次本地日期：跟随模式下跨午夜立刻落到新日期并清掉旧小时，不先渲染旧小时。
    setPrevTodayKey(todayKey)
    setDayClock(st => reconcileDayClock(st, prevTodayKey, todayKey))
  }
  const dayKey = resolveSelectedDay(dayClock, todayKey)
  const hour = dayClock.hour
  const hoverHour = dayClock.hoverHour
  const [motionAll, setMotionAll] = useState(false)

  const latestSet = useMemo(() => {
    if (book?.latest) return new Set(book.latest)
    const best = new Map<string, SnapshotRecord>()
    for (const r of Object.values(safeAll)) {
      const cur = best.get(r.uid)
      if (!cur || r.version > cur.version) best.set(r.uid, r)
    }
    return new Set([...best.values()].map(r => r.key))
  }, [book?.latest, safeAll])

  const { events, invalid } = useMemo(() => collectVersionEvents(safeAll, safeRows), [safeAll, safeRows])
  const buckets = useMemo(() => hourBucketsForDay(events, dayKey), [events, dayKey])
  const days = useMemo(() => buildWeekDays(events, now, 7), [events, now])
  const review = useMemo(() => buildReviewItems(safeRows, safeAll, achievements), [safeRows, safeAll, achievements])
  const focus = useMemo(() => buildFocusItems(safeRows, safeAll, book?.latest, 2), [safeRows, safeAll, book?.latest])
  const actionItems = useMemo(() => buildActionItems(safeRows, safeAll), [safeRows, safeAll])
  const todayEvents = useMemo(() => events.filter(e => e.dayKey === todayKey), [events, todayKey])

  const archiveParts: Part[] = useMemo(() => {
    if (parts && parts.length) return parts.map(p => ({ ...p, color: p.color || kindColor(p.key) }))
    return buildArchiveParts(safeRows, kinds)
  }, [parts, safeRows, kinds])
  const versionTotal = events.length + invalid.length
  const reviewAccent = review.length > 0 ? "var(--series-4)" : "var(--series-3)" // 上游 blockersAccent：无告警不画告警色框
  const dateLabel = now.toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric", weekday: "long" })

  const dayChange = (key: string | null) => setDayClock(st => applyDayPick(st, key, todayKey))
  const showKinds = (kinds.length ? kinds : ["经历", "求职", "目标", "人物", "项目", "判断", "决策"]) as string[]
  const primaryKinds = ["经历", "求职", "目标"].filter(k => showKinds.includes(k))
  const extraKinds = showKinds.filter(k => !primaryKinds.includes(k))
  const motionShown = motionAll ? events.slice(0, 24) : events.slice(0, 4)
  const stackCls = "flex flex-col gap-4 min-w-0 md:contents min-[1120px]:flex min-[1120px]:flex-col min-[1120px]:gap-4"

  return (
    <div className="flex flex-col gap-4 min-w-0" data-today-page>
      <PageHeader icon={Sun} title="今日" className="!pb-3" subtitle={`${dateLabel} · 本地时间 ${localClockLabel(nowMs)}`} actions={<>
        <Capsule color="var(--series-6)" title="今天保存或修订的版本总数（按保存时间统计）">今日保存 {todayEvents.length} 次</Capsule>
        {invalid.length > 0 && <Capsule color="var(--series-4)" title="部分版本的保存时间无法解析，未计入时间图">时间异常 {invalid.length}</Capsule>}
        <button type="button" className="action primary" onClick={() => edit({ kind: "经历" })}><Plus size={16} />新记录</button>
      </>} />

      <div data-today-hero className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] items-start gap-4 min-w-0">
        <ActionCenter rows={safeRows} all={safeAll} achievements={achievements} active={actionItems.active} done={actionItems.done}
          save={save} select={select} todayKey={todayKey} />
        <div className="flex flex-col gap-4 min-w-0">
          <QuickCapture save={save} select={select} />
          <Section name="review" accent={reviewAccent}>
            <SectionHead title="待处理判断与成果" icon={ListChecks} accent={reviewAccent} meta={review.length ? `${review.length} 项` : undefined} />
            {review.length === 0
              ? <div className="flex items-center gap-2 text-xs text-ash"><CheckCircle2 size={15} className="shrink-0" style={{ color: "var(--series-3)" }} /><span>暂无待复核、待确认判断或待核对成果</span></div>
              : <ReviewList items={review} all={safeAll} nowMs={nowMs} select={select} view={view} />}
          </Section>
        </div>
      </div>

      <div data-today-grid className="grid grid-cols-1 md:grid-cols-2 min-[1120px]:grid-cols-[minmax(0,0.95fr)_minmax(0,1.2fr)_minmax(0,1.05fr)] items-start gap-4 min-w-0">
        {/* DOM 前两张 = 桌面中列（order-2）与 md 首行：24h 表盘 + 周视图；手机最前 */}
        <div className={`${stackCls} min-[1120px]:order-2`} data-today-stack="center">
          <Section name="dayring" accent="var(--hand)">
            <SectionHead title="24 小时版本活动" icon={Clock3} accent="var(--hand)"
              meta={dayKey === todayKey ? "今天" : formatDayHeading(dayKey, todayKey).split(" ")[0]}
              actions={hoverHour !== null && hoverHour !== hour ? <span className="text-[11px] font-normal text-pewter">悬停预览中</span> : undefined} />
            <TodayDayRing now={now} dayKey={dayKey} buckets={buckets} selectedHour={hour} hoverHour={hoverHour}
              onSelectHour={h => setDayClock(st => applyHourSelect(st, h))}
              onHoverHour={h => setDayClock(st => applyHourHover(st, h))} />
            <DayDetail buckets={buckets} dayKey={dayKey} todayKey={todayKey} hour={hour}
              onClearHour={() => setDayClock(st => applyHourSelect(st, null))}
              onGoToday={() => dayChange(null)} achievements={achievements} latestSet={latestSet} nowMs={nowMs} select={select} edit={edit} />
          </Section>

          <Section name="week" accent="var(--series-6)">
            <SectionHead title="周视图" icon={CalendarDays} accent="var(--series-6)" meta="近 7 天" />
            <WeekBars days={days} selectedDay={dayKey} onSelectDay={dayChange} onOpenVersion={select} onCreate={k => edit({ kind: k })} />
          </Section>
        </div>

        {/* 桌面左列（order-1）：档案分布 + 快捷记录 */}
        <div className={`${stackCls} min-[1120px]:order-1`} data-today-stack="left">
          <Section name="archive" accent="var(--series-6)">
            <SectionHead title="档案分布" icon={Disc3} accent="var(--series-6)" meta={`${safeRows.length} 条`} />
            <div className="grid grid-cols-3 gap-1.5 min-w-0">
              {[
                { k: "记录", v: safeRows.length, c: "var(--series-6)", run: () => view("全部"), hint: "按最新版计数的记录数，点我打开全部档案" },
                { k: "版本", v: versionTotal, c: "var(--series-2)", run: undefined, hint: "含全部历史版本的保存次数" },
                { k: "成果", v: achievements.length, c: "var(--series-5)", run: () => view("成果"), hint: "已整理的成果数，点我打开成果页" },
              ].map(t => {
                const inner = (<>
                  <div className="text-[11px] text-pewter leading-tight">{t.k}</div>
                  <div className="font-sans font-light text-[22px] leading-tight tabular-nums" style={{ color: t.c }}>{t.v}</div>
                </>)
                const st = { background: tint(t.c, 10), boxShadow: `inset 0 0 0 1px ${tint(t.c, 22)}` }
                return t.run
                  ? <button key={t.k} type="button" title={t.hint} onClick={t.run} className="min-w-0 rounded px-2 py-1 text-left cursor-pointer hover:brightness-110" style={st}>{inner}</button>
                  : <div key={t.k} title={t.hint} className="min-w-0 rounded px-2 py-1" style={st}>{inner}</div>
              })}
            </div>

            {safeRows.length === 0 ? (
              <p className="m-0 text-xs text-ash leading-relaxed">档案还是空的，用下方快捷记录写下第一条即可开始统计。</p>
            ) : (
              <>
                <SegmentBar name="today-archive" height={8} parts={archiveParts}
                  label={archiveParts.map(p => `${p.label} ${p.value}`).join("，")} />
                <div className="grid grid-cols-2 gap-1 min-w-0">
                  {archiveParts.map(p => (
                    <button key={p.key} type="button" onClick={() => view(p.key)}
                      title={`${p.label} ${p.value} 条最新记录（占 ${safeRows.length ? Math.round((p.value / safeRows.length) * 100) : 0}%），点我打开列表`}
                      className="flex items-center gap-1.5 rounded px-1.5 py-1 text-xs min-w-0 text-left cursor-pointer hover:bg-[var(--surface-1)]"
                      style={{ opacity: p.value ? 1 : 0.6 }}>
                      <span aria-hidden className="w-2 h-2 rounded-[2px] shrink-0" style={{ background: p.color }} />
                      <span className="text-bone break-words">{p.label}</span>
                      <span className="ml-auto font-mono text-halo shrink-0">{p.value}</span>
                    </button>
                  ))}
                </div>
                <p className="m-0 text-[11px] text-pewter leading-snug">
                  按最新版计，点类型看列表{achievements.length > 0 ? `；项目含成果 ${achievements.length} 条` : ""}
                </p>
              </>
            )}
          </Section>

          <Section name="capture" accent="var(--hand)">
            <SectionHead title="快捷记录" icon={SquarePen} accent="var(--hand)" />
            <div className="flex flex-col gap-1.5 min-w-0">
              {primaryKinds.map(kind => {
                const Icon = iconOf(kind)
                return (
                  <button type="button" key={kind} onClick={() => edit({ kind })}
                    className="action justify-start w-full !py-1.5 !px-2.5 !text-xs">
                    <Icon size={14} color={kindColor(kind)} className="shrink-0" />
                    <span className="break-words text-left">{CAPTURE_TEXT[kind] || `记录${kind}`}</span>
                    <ArrowRight className="ml-auto shrink-0" size={13} />
                  </button>
                )
              })}
              {extraKinds.length > 0 && (
                <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                  {extraKinds.map(kind => {
                    const Icon = iconOf(kind)
                    return (
                      <button type="button" key={kind} onClick={() => edit({ kind })}
                        title={CAPTURE_TEXT[kind] ? `${kind}记录` : `记录${kind}`}
                        className="inline-flex items-center gap-1.5 rounded px-2 py-1.5 text-xs font-semibold text-bone hover:text-halo cursor-pointer min-w-0 text-left"
                        style={{ background: tint(kindColor(kind), 10), boxShadow: `inset 0 0 0 1px ${tint(kindColor(kind), 28)}` }}>
                        <Icon size={12} className="shrink-0" style={{ color: kindColor(kind) }} />
                        <span className="break-words">{CAPTURE_TEXT[kind] || `记${kind}`}</span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
            <button type="button" onClick={() => view("成果")} className="self-start inline-flex items-center gap-1 text-xs font-semibold text-glow hover:text-halo cursor-pointer">
              去成果页整理与核对<ArrowRight size={12} />
            </button>
          </Section>
        </div>

        {/* 桌面右列（order-3）：近期动态 + 重点与缘由 + 近期推进 + 长期未更新提醒 */}
        <div className={`${stackCls} min-[1120px]:order-3`} data-today-stack="right">
          <Section name="motion" accent="var(--series-2)">
            <SectionHead title="近期动态" icon={History} accent="var(--series-2)"
              meta={events.length ? `${events.length} 次保存` : undefined}
              actions={<button type="button" onClick={() => view("全部")} className="text-xs font-semibold text-ash hover:text-halo cursor-pointer">全部档案</button>} />
            {events.length === 0 ? (
              <p className="m-0 text-xs text-ash leading-relaxed">还没有保存动态，记录第一条后会按保存先后显示在这里。</p>
            ) : (
              <>
                <ul className="flex flex-col m-0 p-0 list-none min-w-0 -mx-1">
                  {motionShown.map(e => (
                    <MotionRow key={e.key} e={e} nowMs={nowMs} latestSet={latestSet} achievements={achievements} onOpen={select} />
                  ))}
                </ul>
                {events.length > 4 && (
                  <Expander open={motionAll} onToggle={() => setMotionAll(o => !o)}
                    more={`展开更多保存（共 ${events.length} 次）`} less="收起为最近 4 条" name="today-motion" />
                )}
              </>
            )}
          </Section>

          <Section name="focus" accent="var(--glow)" className="md:col-span-2 min-[1120px]:col-span-1">
            <SectionHead title="重点与缘由" icon={Crosshair} accent="var(--glow)"
              meta={focus.totalCount ? `${focus.goalCount} 目标 · ${focus.decisionCount} 决策` : undefined} />
            {focus.items.length === 0 ? (
              <div className="flex flex-col gap-2 text-xs text-ash">
                <span>还没有目标或决策记录；写下选择理由或目标后可在此对照关联依据。</span>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" className="action !py-1 !px-2.5 !text-xs" onClick={() => edit({ kind: "目标" })}>设定目标</button>
                  <button type="button" className="action !py-1 !px-2.5 !text-xs" onClick={() => edit({ kind: "决策" })}>记决策</button>
                </div>
              </div>
            ) : (
              <>
                <ul className="flex flex-col gap-1.5 m-0 p-0 list-none min-w-0">
                  {focus.items.map(item => (
                    <FocusRow key={item.key} item={item} nowMs={nowMs} select={select} achievements={achievements} />
                  ))}
                </ul>
                {focus.totalCount > focus.items.length && (
                  <div className="flex flex-wrap items-center gap-x-2 text-[11.5px] text-pewter">
                    <span>最近 2 条（共 {focus.totalCount} 条，按保存时间）</span>
                    {focus.goalCount > 0 && <button type="button" onClick={() => view("目标")} className="text-glow cursor-pointer">目标页</button>}
                    {focus.decisionCount > 0 && <button type="button" onClick={() => view("决策")} className="text-glow cursor-pointer">决策页</button>}
                  </div>
                )}
              </>
            )}
          </Section>
          <RecentProgressSection rows={safeRows} now={now} select={select} />
          <StaleRemindersSection rows={safeRows} now={now} select={select} />
        </div>
      </div>

      <details className="rounded-md px-3 py-1.5 text-xs text-ash" style={{ background: "var(--surface-1)" }} data-today-notes>
        <summary className="cursor-pointer select-none font-semibold text-pewter hover:text-halo">统计口径与图表说明</summary>
        <ul className="mt-2 mb-0 pl-4 list-disc space-y-1 leading-relaxed">
          <li>时间轴按版本「保存时间」（这一版写入的时刻，本机时区）统计，与记录里的「发生时间」分开；发生时间原文（如「小学时」）在详情中原样保留。</li>
          <li>圆环外圈每根刻度是一次保存、内圈刻度是修订版（第 2 版起），颜色对应记录类型；仅查看今天时显示指向当前时刻的指针。小时按钮与扇形都可用键盘或鼠标点选。</li>
          <li>档案分布每个编号只计最新版一次（「项目」包含成果整理记录）；保存活动按每一次版本保存计数，历史版本也可点开原文。</li>
          <li>「重点与缘由」按保存时间取最近的目标与决策，不代排优先级；待处理判断与成果状态直接采用本地 Blood 核对结果。全部指标离线计算，无示例数据。</li>
          <li>「今日重点与下一步」状态由本人选择，不按日期或文字猜测完成；未完成行动跨日保留，修订保留旧版。关联依据指向精确版本，依据有新版时保留旧引用并标「旧版」。</li>
          <li>「一句话记经历」只保存正文；提交失败会保留输入。</li>
          <li>「近期推进」按本地保存日期统计近 14 天的项目/求职；「长期未更新提醒」按本地保存日期提示满 14 天的目标与满 7 天的进行中行动/承诺，仅提示补记进展，不代表实际进度。</li>
        </ul>
      </details>
    </div>
  )
}
