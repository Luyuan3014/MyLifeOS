// Adapted from Daniel Miessler’s LifeOS Pulse (MIT, commit b0f3e245). See THIRD_PARTY_NOTICES.md.
// 纯数据口径与聚合：Today 的今日行动/版本活动/周视图/重点与缘由/待处理事项/近期推进/长期提醒，
// 以及经历成果页的能力分布、证据完整度与缺口、成果矩阵。所有函数只读真实字段，不推测自由文本结构。
// 行动与成果仅按固定首行标记严格解析（见 parseActionBody），不从普通正文猜状态。
// 参考上游时间聚合与统计口径：app/today/sections.tsx (ago, workParts, blockersAccent)、
// app/work/WeekRing.tsx (buildDays)、app/prioritize/PrioritizeViews.tsx (priorityParts)、
// app/skills/skillsData.ts 与 app/hillclimb/hillclimbData.ts (tally, stateParts)。

import type { AchievementView, EvidenceItem, SnapshotRecord } from "./bridge"
import { MILESTONE_HEADER, PLAN_GOAL_HEADER, PLAN_PROJECT_HEADER, isMilestoneMarker, isPlanGoalMarker, isPlanProjectMarker, planDisplayTitle } from "./planFormat.ts"

export const SERIES = [
  "var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)",
  "var(--series-5)", "var(--series-6)", "var(--series-7)", "var(--series-8)",
]

export const KIND_ORDER = ["经历", "人物", "项目", "求职", "判断", "目标", "决策"]

export const KIND_COLOR: Record<string, string> = {
  经历: "var(--series-6)",
  人物: "var(--series-5)",
  项目: "var(--series-2)",
  求职: "var(--series-4)",
  判断: "var(--series-1)",
  目标: "var(--series-3)",
  决策: "var(--series-8)",
}

export function kindColor(kind: string): string {
  if (KIND_COLOR[kind]) return KIND_COLOR[kind]
  let h = 0
  for (let i = 0; i < (kind || "").length; i++) h = (h * 31 + kind.charCodeAt(i)) >>> 0
  return SERIES[h % SERIES.length]
}

export function kindLabel(kind: string): string {
  return kind || "记录"
}

export const ACHIEVEMENT_HEADER = "【MyLifeOS 成果整理 v1】"
const JOB_JD_HEADER = "【MyLifeOS 岗位JD v1】"
const RESUME_HEADER = "【MyLifeOS 简历草稿 v1】"

export function isAchievementRecord(r: SnapshotRecord | undefined): boolean {
  return !!r && r.kind === "项目" && (r.body || "").trim().split(/\r?\n/)[0] === ACHIEVEMENT_HEADER
}

// ── 今日行动：带固定首行标记的普通「项目」记录，严格识别，不改档案格式 ──

export const ACTION_HEADER = "【MyLifeOS 今日行动 v1】"
export const ACTION_STATUSES = ["进行中", "已完成"] as const
export type ActionStatus = (typeof ACTION_STATUSES)[number]
export const ALL_ACTION_STATUSES = ["进行中", "已完成", "已归档"] as const
export type ActionBodyStatus = ActionStatus | "已归档"

export interface ActionBody {
  focus: string
  next: string
  status: ActionBodyStatus
  review: string
}

const ACTION_PREFIX = {
  focus: "- 重点：",
  next: "- 下一步：",
  status: "- 状态：",
  review: "- 回看：",
} as const

const singleActionLine = (value: string) => (value || "").replace(/[\r\n]+/g, " ").trim()

export function validateActionValues(values: { focus: string; next: string; status: string }, allowArchived = false): string {
  if (!singleActionLine(values.focus)) return "请填写今日重点。"
  if (!singleActionLine(values.next)) return "请填写下一步行动。"
  const allowed: readonly string[] = allowArchived ? ALL_ACTION_STATUSES : ACTION_STATUSES
  if (!allowed.includes(values.status)) return allowArchived ? "请选择明确的行动状态（进行中、已完成或已归档）。" : "请选择明确的行动状态（进行中或已完成）。"
  return ""
}

export function formatActionBody(values: { focus: string; next: string; status: string; review: string }): string {
  const invalid = validateActionValues(values, true)
  if (invalid) throw new Error(invalid)
  return [
    ACTION_HEADER,
    ACTION_PREFIX.focus + singleActionLine(values.focus),
    ACTION_PREFIX.next + singleActionLine(values.next),
    ACTION_PREFIX.status + values.status,
    ACTION_PREFIX.review + singleActionLine(values.review),
  ].join("\n")
}

/** 严格识别：仅首行完整等于标记、其后恰好四个固定字段行且状态明确时才视为行动。 */
export function parseActionBody(body: string): ActionBody | null {
  const raw = (body || "").replace(/\r\n?/g, "\n")
  const lines = raw.split("\n")
  while (lines.length > 5 && lines[lines.length - 1] === "") lines.pop()
  if (lines.length !== 5 || lines[0] !== ACTION_HEADER) return null
  if (!lines[1].startsWith(ACTION_PREFIX.focus) || !lines[2].startsWith(ACTION_PREFIX.next) ||
      !lines[3].startsWith(ACTION_PREFIX.status) || !lines[4].startsWith(ACTION_PREFIX.review)) return null
  const focus = singleActionLine(lines[1].slice(ACTION_PREFIX.focus.length))
  const next = singleActionLine(lines[2].slice(ACTION_PREFIX.next.length))
  const status = lines[3].slice(ACTION_PREFIX.status.length).trim()
  const review = singleActionLine(lines[4].slice(ACTION_PREFIX.review.length))
  if (!focus || !next || !ALL_ACTION_STATUSES.includes(status as ActionBodyStatus)) return null
  return { focus, next, status: status as ActionBodyStatus, review }
}

export function isActionRecord(r: Pick<SnapshotRecord, "kind" | "body"> | undefined): boolean {
  return !!r && r.kind === "项目" && parseActionBody(r.body) !== null
}

/** 行动记录在列表里的标题：只取本人填写的「重点」，不是行动时返回 null。 */
export function actionTitle(r: Pick<SnapshotRecord, "kind" | "body"> | undefined): string | null {
  if (!r || r.kind !== "项目") return null
  const action = parseActionBody(r.body)
  if (!action) return null
  return action.focus.length > 96 ? action.focus.slice(0, 95) + "…" : action.focus
}

const pad2 = (n: number) => String(n).padStart(2, "0")

/** 本地日历日 YYYY-MM-DD（不使用 UTC 切片，避免跨时区把凌晨记录归到前一天）。 */
export function localDayKey(d: Date): string {
  if (!d || !Number.isFinite(d.getTime())) return ""
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

export function parseDayKey(key: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || "")
  if (!m) return new Date(NaN)
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0)
}

export function addLocalDays(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, 0, 0, 0, 0)
}

/** 两个本地日历日相差的天数（按年月日归一，避免夏令时造成 23/25 小时误差）。 */
export function localDayDiff(fromKey: string, toKey: string): number {
  const from = parseDayKey(fromKey)
  const to = parseDayKey(toKey)
  if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime())) return NaN
  return Math.round((Date.UTC(to.getFullYear(), to.getMonth(), to.getDate()) - Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) / 86400000)
}

export function localClockLabel(ms: number): string {
  const d = new Date(ms)
  if (!Number.isFinite(d.getTime())) return "–"
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export function localDateTimeLabel(ms: number): string {
  const d = new Date(ms)
  if (!Number.isFinite(d.getTime())) return "–"
  return `${localDayKey(d)} ${localClockLabel(ms)}`
}

/** 24 小时圆环角度：0 点在十二点方向，顺时针每小时 15°。 */
export function hourAngle(hour: number, minute = 0): number {
  const h = ((hour % 24) + 24) % 24
  return ((h + minute / 60) / 24) * 360
}

export function nowAngle(now: Date): number {
  return hourAngle(now.getHours(), now.getMinutes() + now.getSeconds() / 60)
}

/** 上游 sections.tsx 的 ago 中文版；未来时间戳按「刚刚」处理。 */
export function agoLabel(isoOrMs: string | number, nowMs: number): string {
  const t = typeof isoOrMs === "string" ? Date.parse(isoOrMs) : isoOrMs
  if (!Number.isFinite(t)) return ""
  const m = Math.round((nowMs - t) / 60000)
  if (m < 1) return "刚刚"
  if (m < 60) return `${m} 分钟前`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} 小时前`
  const d = Math.round(h / 24)
  if (d < 30) return `${d} 天前`
  return localDayKey(new Date(t))
}

export function firstLine(body: string, max = 96): string {
  const text = (body || "").trim()
  if (!text) return "（未写正文）"
  const line = text.split(/\r?\n/)[0].trim()
  if (!line) return "（未写正文）"
  return line.length > max ? line.slice(0, max - 1) + "…" : line
}

/** 成果整理记录首行是固定格式标记，列表里显示本人填写的行动/草稿而不是格式头。 */
export function recordTitle(r: SnapshotRecord, achievements?: AchievementView[]): string {
  const action = actionTitle(r)
  if (action) return action
  const planTitle = planDisplayTitle(r)
  if (planTitle) return planTitle
  if (isAchievementRecord(r)) {
    const found = achievements?.find(a => a.key === r.key)
    const draft = (found?.draft || found?.action || "").trim()
    if (draft) return draft.length > 96 ? draft.slice(0, 95) + "…" : draft
    const lines = (r.body || "").split(/\r?\n/).slice(1)
      .map(s => s.trim().replace(/^-\s*(个人行动|结果)[:：]\s*/, ""))
      .filter(Boolean)
    if (lines.length && lines[0]) return lines[0].length > 96 ? lines[0].slice(0, 95) + "…" : lines[0]
    return "成果整理记录"
  }
  return firstLine(r.body)
}

export function formatDayHeading(key: string, todayKey: string): string {
  const d = parseDayKey(key)
  if (!Number.isFinite(d.getTime())) return key
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"]
  const datePart = `${d.getMonth() + 1}月${d.getDate()}日`
  if (key === todayKey) return `今天 · ${datePart} ${weekdays[d.getDay()]}`
  const y = localDayKey(addLocalDays(d, 1))
  if (y === todayKey) return `昨天 · ${datePart}`
  return `${datePart} ${weekdays[d.getDay()]}`
}

// ── 版本活动时间轴（只依据 created 的本地时刻，不把 created 当作事件发生时间） ──

export interface VersionEvent {
  key: string
  uid: string
  version: number
  kind: string
  created: string
  ms: number
  dayKey: string
  hour: number
  minute: number
  record: SnapshotRecord
}

export interface ActivityData {
  events: VersionEvent[]
  invalid: SnapshotRecord[]
}

export function collectVersionEvents(
  all?: Record<string, SnapshotRecord> | null,
  rows: SnapshotRecord[] = [],
): ActivityData {
  const source = all && Object.keys(all).length > 0 ? Object.values(all) : rows
  const events: VersionEvent[] = []
  const invalid: SnapshotRecord[] = []
  const seen = new Set<string>()
  for (const r of source) {
    if (!r || seen.has(r.key)) continue
    seen.add(r.key)
    const ms = Date.parse(r.created)
    if (!Number.isFinite(ms)) {
      invalid.push(r)
      continue
    }
    const d = new Date(ms)
    events.push({
      key: r.key, uid: r.uid, version: r.version, kind: r.kind, created: r.created,
      ms, dayKey: localDayKey(d), hour: d.getHours(), minute: d.getMinutes(), record: r,
    })
  }
  events.sort((a, b) => b.ms - a.ms || b.version - a.version || a.key.localeCompare(b.key))
  invalid.sort((a, b) => a.key.localeCompare(b.key))
  return { events, invalid }
}

export interface HourBucket {
  hour: number
  events: VersionEvent[]
  count: number
}

export function hourBucketsForDay(events: VersionEvent[], dayKey: string): HourBucket[] {
  const out: HourBucket[] = Array.from({ length: 24 }, (_, hour) => ({ hour, events: [], count: 0 }))
  for (const e of events) {
    if (e.dayKey === dayKey && e.hour >= 0 && e.hour < 24) out[e.hour].events.push(e)
  }
  for (const b of out) b.count = b.events.length
  return out
}

export interface WeekDay {
  key: string
  label: string
  shortLabel: string
  fullLabel: string
  events: VersionEvent[]
  count: number
  isToday: boolean
}

/** 近 N 天（含今日）逐日版本保存活动；与上游 WeekRing.buildDays 同为本地零点切分。 */
export function buildWeekDays(events: VersionEvent[], now: Date, n = 7): WeekDay[] {
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0)
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"]
  const days: WeekDay[] = []
  for (let i = n - 1; i >= 0; i--) {
    const d = addLocalDays(todayStart, -i)
    const key = localDayKey(d)
    days.push({
      key,
      label: i === 0 ? "今日" : i === 1 ? "昨日" : weekdays[d.getDay()],
      shortLabel: `${d.getMonth() + 1}/${d.getDate()}`,
      fullLabel: `${d.getMonth() + 1}月${d.getDate()}日 ${weekdays[d.getDay()]}`,
      events: [],
      count: 0,
      isToday: i === 0,
    })
  }
  const byKey = new Map(days.map(d => [d.key, d]))
  for (const e of events) {
    const day = byKey.get(e.dayKey)
    if (day) day.events.push(e)
  }
  for (const d of days) d.count = d.events.length
  return days
}

/** 今日页日期与小时选择状态：pickedDay 为 null 表示跟随当前本地今天。 */
export interface DayClockState {
  pickedDay: string | null
  hour: number | null
  hoverHour: number | null
}

export function initialDayClock(): DayClockState {
  return { pickedDay: null, hour: null, hoverHour: null }
}

export function resolveSelectedDay(st: DayClockState, todayKey: string): string {
  return st.pickedDay ?? todayKey
}

/** 手动选某天或「回到今天」（nextDayKey 传 null 或当前今天即恢复跟随）：始终清空小时与悬停。 */
export function applyDayPick(st: DayClockState, nextDayKey: string | null, todayKey: string): DayClockState {
  const pickedDay = nextDayKey === null || nextDayKey === todayKey ? null : nextDayKey
  return { pickedDay, hour: null, hoverHour: null }
}

/** 本地日期变化时调用：跟随模式下跨午夜落到新本地日并清掉旧小时；固定历史日时保持日期与小时不动。 */
export function reconcileDayClock(st: DayClockState, prevTodayKey: string, todayKey: string): DayClockState {
  if (st.pickedDay === null && prevTodayKey !== todayKey) return { ...st, hour: null, hoverHour: null }
  return st
}

export function applyHourSelect(st: DayClockState, hour: number | null): DayClockState {
  return st.hour === hour ? st : { ...st, hour }
}

export function applyHourHover(st: DayClockState, hoverHour: number | null): DayClockState {
  return st.hoverHour === hoverHour ? st : { ...st, hoverHour }
}

// ── 需处理事项（复核 / 待确认判断 / 成果核对缺口，口径与 Blood 的 review、state、ready 对齐） ──

export interface StalePair {
  cited: string
  latest: string
  latestRecord?: SnapshotRecord
}

export interface ReviewItem {
  id: string
  source: "record" | "achievement"
  selectKey: string
  title: string
  badge: string
  statusLabel: string
  severity: number
  reason: string
  createdMs: number
  stalePairs: StalePair[]
  basisLinks: string[]
  missingLinks: string[]
  questions: Array<{ text: string; blocking: boolean }>
  unverifiedNumbers: string[]
  achievement?: AchievementView
  record?: SnapshotRecord
}

export function latestByUid(all: Record<string, SnapshotRecord> | undefined, uid: string, fallback?: SnapshotRecord): SnapshotRecord | undefined {
  let best: SnapshotRecord | undefined = fallback
  for (const r of Object.values(all || {})) {
    if (!r || r.uid !== uid) continue
    if (!best || r.version > best.version) best = r
  }
  return best
}

/** 一次扫描得到 uid -> 最新版 key，避免在列表渲染或聚合中按每个链接重复扫描全库。 */
export function latestKeyMap(all: Record<string, SnapshotRecord> | undefined): Map<string, string> {
  const best = new Map<string, SnapshotRecord>()
  for (const r of Object.values(all || {})) {
    if (!r) continue
    const cur = best.get(r.uid)
    if (!cur || r.version > cur.version) best.set(r.uid, r)
  }
  const out = new Map<string, string>()
  for (const [uid, r] of best) out.set(uid, r.key)
  return out
}

function linkInfo(links: string[], all: Record<string, SnapshotRecord>) {
  const stalePairs: StalePair[] = []
  const missingLinks: string[] = []
  const seenPair = new Set<string>()
  for (const key of links || []) {
    const rec = all?.[key]
    if (!rec) {
      missingLinks.push(key)
      continue
    }
    const latest = latestByUid(all, rec.uid)
    if (latest && latest.key !== key) {
      const pairId = `${key}->${latest.key}`
      if (!seenPair.has(pairId)) {
        seenPair.add(pairId)
        stalePairs.push({ cited: key, latest: latest.key, latestRecord: latest })
      }
    }
  }
  return { stalePairs, missingLinks }
}

function achSeverity(status: string): number {
  if (status === "格式无效") return 50
  if (status === "待复核") return 40
  if (status === "含已撤回依据") return 35
  if (status === "数字待核") return 30
  return 25
}

export function buildReviewItems(
  rows: SnapshotRecord[],
  all: Record<string, SnapshotRecord>,
  achievements: AchievementView[] = [],
): ReviewItem[] {
  const out: ReviewItem[] = []
  for (const r of rows || []) {
    if (!r || isAchievementRecord(r)) continue
    const isJudgment = r.kind === "判断"
    const reviewFlag = !!r.review
    const unconfirmed = isJudgment && r.state === "待确认"
    if (!reviewFlag && !unconfirmed) continue
    const { stalePairs, missingLinks } = reviewFlag ? linkInfo(r.links || [], all || {}) : { stalePairs: [], missingLinks: [] }
    const statusLabel = reviewFlag ? "依据待复核" : "待确认"
    const severity = reviewFlag ? 40 : 20
    const reason = reviewFlag
      ? `这条${isJudgment ? "判断" : "记录"}引用的依据已有新版本，旧链接未自动替换；对照新旧原文后再决定是否修订。`
      : "这是一条尚未确认的本人推断（判断）。核对下方所引经历后，可决定是否采纳或修订。"
    out.push({
      id: `rec-${r.key}`,
      source: "record",
      selectKey: r.key,
      title: recordTitle(r),
      badge: isJudgment ? "判断" : r.kind,
      statusLabel,
      severity,
      reason,
      createdMs: Number.isFinite(Date.parse(r.created)) ? Date.parse(r.created) : 0,
      stalePairs,
      basisLinks: isJudgment ? (r.links || []) : [],
      missingLinks,
      questions: [],
      unverifiedNumbers: [],
      record: r,
    })
  }
  for (const a of achievements || []) {
    if (!a || (!a.review && a.status === "已核对" && !(a.blocking_count > 0))) continue
    const qs: Array<{ text: string; blocking: boolean }> = (a.questions || []).map(q => ({ text: q.text, blocking: q.blocking }))
    qs.sort((x, y) => Number(y.blocking) - Number(x.blocking))
    const evidenceIssues = (a.evidence || []).filter(e => e.note && !qs.some(q => q.text === e.note))
    for (const e of evidenceIssues) qs.push({ text: e.note, blocking: e.blocking })
    out.push({
      id: `ach-${a.key}`,
      source: "achievement",
      selectKey: a.key,
      title: (a.draft || a.action || "（尚未填写行动与结果）").trim(),
      badge: "成果整理",
      statusLabel: a.status || "待核对",
      severity: a.review ? Math.max(40, achSeverity(a.status)) : achSeverity(a.status),
      reason: a.status === "格式无效"
        ? "成果正文不是规范的 v1 四行格式，需通过成果修订恢复后再核对。"
        : (a.review || a.blocking_count > 0 || (a.unverified_numbers || []).length > 0)
          ? `成果核对尚未通过（${a.status || "待核对"}）。展开查看 Blood 给出的具体待补问题与依据状态。`
          : `成果带有核对提示（${a.status}），使用前先打开核对。`,
      createdMs: Number.isFinite(Date.parse(a.created)) ? Date.parse(a.created) : 0,
      stalePairs: (a.evidence || []).filter((e: EvidenceItem) => e.stale && e.latest_key && e.latest_key !== e.key)
        .map(e => ({ cited: e.key, latest: e.latest_key, latestRecord: all?.[e.latest_key] })),
      basisLinks: a.links || [],
      missingLinks: [],
      questions: qs.map(q => ({ text: q.text, blocking: q.blocking })),
      unverifiedNumbers: a.unverified_numbers || [],
      achievement: a,
    })
  }
  out.sort((a, b) => b.severity - a.severity || b.createdMs - a.createdMs || a.id.localeCompare(b.id))
  return out
}

// ── 重点与缘由：取自真实「目标」与「决策」，缘由来自正文与其精确版本关联 ──

export interface FocusLink {
  key: string
  record?: SnapshotRecord
  isLatest: boolean
}

export interface FocusItem {
  key: string
  kind: string
  record: SnapshotRecord
  title: string
  links: FocusLink[]
  inbound: SnapshotRecord[]
  createdMs: number
}

export function buildFocusItems(
  rows: SnapshotRecord[],
  all: Record<string, SnapshotRecord>,
  latestKeys?: string[],
  limit = 4,
): { items: FocusItem[]; goalCount: number; decisionCount: number; totalCount: number } {
  const latestSet = new Set(latestKeys || [])
  const pool = (rows || []).filter(r => r && (r.kind === "目标" || r.kind === "决策"))
  const sorted = [...pool].sort((a, b) => {
    const ta = Date.parse(a.created), tb = Date.parse(b.created)
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0) || a.key.localeCompare(b.key)
  })
  const items = sorted.slice(0, Math.max(0, limit)).map(r => {
    const links: FocusLink[] = (r.links || []).map(key => {
      const rec = all?.[key]
      const latest = rec ? latestByUid(all, rec.uid) : undefined
      return { key, record: rec, isLatest: rec ? (!!latest && latest.key === key || (!latest && latestSet.has(key))) : false }
    })
    const inbound = (rows || []).filter(x => x && x.key !== r.key && (x.links || []).some(k => all?.[k]?.uid === r.uid))
      .sort((a, b) => (Date.parse(b.created) || 0) - (Date.parse(a.created) || 0))
    return {
      key: r.key,
      kind: r.kind,
      record: r,
      title: planDisplayTitle(r) ?? firstLine(r.body),
      links,
      inbound,
      createdMs: Number.isFinite(Date.parse(r.created)) ? Date.parse(r.created) : 0,
    }
  })
  return {
    items,
    goalCount: pool.filter(r => r.kind === "目标").length,
    decisionCount: pool.filter(r => r.kind === "决策").length,
    totalCount: pool.length,
  }
}

// ── 今日行动 / 近期推进 / 长期未更新提醒：只读显式标记、状态与本地保存日期 ──

export interface ActionBasisLink {
  key: string
  record?: SnapshotRecord
  latestKey?: string
  isLatest: boolean
  missing: boolean
}

export interface ActionItem {
  key: string
  uid: string
  version: number
  kind: string
  created: string
  createdMs: number
  dayKey: string
  record: SnapshotRecord
  focus: string
  next: string
  status: ActionStatus
  review: string
  links: ActionBasisLink[]
}

export type HomeStage = "empty" | "ready" | "active" | "done"

export const HOME_HEADINGS: Record<HomeStage, { title: string }> = {
  empty: { title: "今天想推进什么？" },
  ready: { title: "今天想推进什么？" },
  active: { title: "今天先推进这一件" },
  done: { title: "没有进行中的行动" },
}

export function resolveHomeStage(rows: SnapshotRecord[], activeCount: number, doneCount: number): HomeStage {
  if (activeCount > 0) return "active"
  if (doneCount > 0) return "done"
  return rows.length > 0 ? "ready" : "empty"
}

export interface RecentRecordItem {
  key: string
  uid: string
  kind: string
  title: string
  createdMs: number
  dayKey: string
  record: SnapshotRecord
}

/** 严格行动、成果、岗位 JD 与简历草稿含内部元数据或关联编号，不进入续做输入或 AI。 */
export function isStructuredContinuationRecord(r: Pick<SnapshotRecord, "kind" | "body"> | undefined): boolean {
  if (!r) return false
  const body = (r.body || "").replace(/\r\n?/g, "\n")
  const structuredHeader = [ACHIEVEMENT_HEADER, JOB_JD_HEADER, RESUME_HEADER, PLAN_GOAL_HEADER, PLAN_PROJECT_HEADER, MILESTONE_HEADER]
    .some(header => body === header || body.startsWith(header + "\n"))
  return isActionRecord(r) || structuredHeader
}

/** 最新记录里可继续的条目：排除结构化条目，保留精确 key 与完整正文供带入输入框。 */
export function buildRecentRecords(rows: SnapshotRecord[], limit = 4): RecentRecordItem[] {
  const createdMs = (r: SnapshotRecord) => {
    const value = Date.parse(r.created)
    return Number.isFinite(value) ? value : 0
  }
  const latest = [...latestRowsByUid(rows).values()].filter(r => !isStructuredContinuationRecord(r))
  latest.sort((a, b) => createdMs(b) - createdMs(a) || b.version - a.version || a.key.localeCompare(b.key))
  return latest.slice(0, Math.max(0, limit)).map(r => {
    const ms = createdMs(r)
    return {
      key: r.key,
      uid: r.uid,
      kind: r.kind,
      title: recordTitle(r),
      createdMs: ms,
      dayKey: ms ? localDayKey(new Date(ms)) : "",
      record: r,
    }
  })
}

function latestRowsByUid(rows: SnapshotRecord[]): Map<string, SnapshotRecord> {
  const map = new Map<string, SnapshotRecord>()
  for (const r of rows || []) {
    if (!r) continue
    const cur = map.get(r.uid)
    if (!cur || r.version > cur.version) map.set(r.uid, r)
  }
  return map
}

function actionBasisLinks(links: string[], all: Record<string, SnapshotRecord>, latestKeys: Map<string, string>): ActionBasisLink[] {
  return (links || []).map(key => {
    const rec = all?.[key]
    if (!rec) return { key, record: undefined, latestKey: undefined, isLatest: false, missing: true }
    const latestKey = latestKeys.get(rec.uid)
    return {
      key,
      record: rec,
      latestKey,
      isLatest: !latestKey || latestKey === key,
      missing: false,
    }
  })
}

/** 只读最新版中严格合法的行动记录；状态全部来自本人填写的「状态」字段，不猜完成。 */
export function buildActionItems(
  rows: SnapshotRecord[],
  all: Record<string, SnapshotRecord> = {},
): { active: ActionItem[]; done: ActionItem[] } {
  const index = all && Object.keys(all).length ? all : Object.fromEntries((rows || []).filter(Boolean).map(r => [r.key, r]))
  const latestRows = latestRowsByUid(rows)
  const latestKeys = latestKeyMap(index)
  const items: ActionItem[] = []
  for (const r of latestRows.values()) {
    if (r.kind !== "项目" || isAchievementRecord(r)) continue
    const action = parseActionBody(r.body)
    if (!action) continue
    if (action.status !== "进行中" && action.status !== "已完成") continue
    const ms = Date.parse(r.created)
    items.push({
      key: r.key,
      uid: r.uid,
      version: r.version,
      kind: r.kind,
      created: r.created,
      createdMs: Number.isFinite(ms) ? ms : 0,
      dayKey: Number.isFinite(ms) ? localDayKey(new Date(ms)) : "",
      record: r,
      focus: action.focus,
      next: action.next,
      status: action.status,
      review: action.review,
      links: actionBasisLinks(r.links || [], index, latestKeys),
    })
  }
  const sortDesc = (a: ActionItem, b: ActionItem) =>
    b.createdMs - a.createdMs || b.version - a.version || a.key.localeCompare(b.key)
  return {
    active: items.filter(i => i.status === "进行中").sort(sortDesc),
    done: items.filter(i => i.status === "已完成").sort(sortDesc),
  }
}

export const RECENT_PROGRESS_DAYS = 14

export interface ProgressItem {
  key: string
  kind: string
  title: string
  version: number
  created: string
  createdMs: number
  dayKey: string
  days: number
  record: SnapshotRecord
}

/** 近 N 天内保存过新版本的项目与求职记录；排除行动、规划项目与里程碑，按保存日期（本地日）筛选。 */
export function buildRecentProgress(
  rows: SnapshotRecord[],
  now: Date,
  days = RECENT_PROGRESS_DAYS,
): ProgressItem[] {
  const todayKey = localDayKey(now)
  const out: ProgressItem[] = []
  for (const r of rows || []) {
    if (!r || (r.kind !== "项目" && r.kind !== "求职") || isActionRecord(r)) continue
    if (r.kind === "项目" && (isPlanProjectMarker(r.body) || isMilestoneMarker(r.body))) continue
    const ms = Date.parse(r.created)
    if (!Number.isFinite(ms)) continue
    const dayKey = localDayKey(new Date(ms))
    const age = localDayDiff(dayKey, todayKey)
    if (!Number.isFinite(age) || age < 0 || age >= days) continue
    out.push({
      key: r.key,
      kind: r.kind,
      title: recordTitle(r),
      version: r.version,
      created: r.created,
      createdMs: ms,
      dayKey,
      days: age,
      record: r,
    })
  }
  out.sort((a, b) => b.createdMs - a.createdMs || b.version - a.version || a.key.localeCompare(b.key))
  return out
}

export const STALE_GOAL_DAYS = 14
export const STALE_ACTION_DAYS = 7

export interface StaleReminder {
  id: string
  source: "goal" | "action"
  sourceLabel: string
  key: string
  kind: string
  title: string
  savedDay: string
  days: number
  thresholdDays: number
  message: string
  record: SnapshotRecord
}

/** 按本地保存日期提示长期未更新的普通目标与进行中行动；结构化规划目标在规划页管理，不进入本提醒。 */
export function buildStaleReminders(
  rows: SnapshotRecord[],
  now: Date,
  goalDays = STALE_GOAL_DAYS,
  actionDays = STALE_ACTION_DAYS,
): StaleReminder[] {
  const todayKey = localDayKey(now)
  const out: StaleReminder[] = []
  for (const r of latestRowsByUid(rows).values()) {
    const ms = Date.parse(r.created)
    if (!Number.isFinite(ms)) continue
    const savedDay = localDayKey(new Date(ms))
    const age = localDayDiff(savedDay, todayKey)
    if (!Number.isFinite(age)) continue
    if (r.kind === "目标") {
      if (isPlanGoalMarker(r.body)) continue
      if (age < goalDays) continue
      out.push({
        id: `goal-${r.key}`,
        source: "goal",
        sourceLabel: "目标",
        key: r.key,
        kind: r.kind,
        title: recordTitle(r),
        savedDay,
        days: age,
        thresholdDays: goalDays,
        message: `保存日 ${savedDay} · 阈值 ${goalDays} 天，仅提示补记进展。`,
        record: r,
      })
      continue
    }
    if (r.kind !== "项目" || isAchievementRecord(r)) continue
    const action = parseActionBody(r.body)
    if (!action || action.status !== "进行中" || age < actionDays) continue
    out.push({
      id: `action-${r.key}`,
      source: "action",
      sourceLabel: "行动 / 承诺",
      key: r.key,
      kind: r.kind,
      title: action.focus,
      savedDay,
      days: age,
      thresholdDays: actionDays,
      message: `保存日 ${savedDay} · 阈值 ${actionDays} 天，仅提示补记进展。`,
      record: r,
    })
  }
  out.sort((a, b) => b.days - a.days || a.id.localeCompare(b.id))
  return out
}

// ── 档案分布与近期动态 ──

export interface KindPart { key: string; label: string; value: number; color: string }

export function buildArchiveParts(rows: SnapshotRecord[], kinds?: string[], colorOf?: (k: string) => string): KindPart[] {
  const labels: string[] = []
  for (const k of [...(kinds || []), ...rows.map(r => r?.kind || "")]) {
    if (k && !labels.includes(k)) labels.push(k)
  }
  return labels.map(k => ({
    key: k,
    label: k,
    value: rows.filter(r => r && r.kind === k).length,
    color: colorOf ? colorOf(k) : kindColor(k),
  }))
}

// ── 经历成果：能力分布、证据完整度与缺口、成果矩阵（均基于 AchievementView 真实字段） ──

export const ACH_STATUS_ORDER = ["已核对", "待复核", "待补充", "数字待核", "含已撤回依据", "格式无效"]

export function achievementStatuses(list: AchievementView[]): string[] {
  const found = [...new Set((list || []).map(a => a.status || "未标注"))]
  return [...ACH_STATUS_ORDER.filter(s => found.includes(s)), ...found.filter(s => !ACH_STATUS_ORDER.includes(s)).sort()]
}

export type CapStatusBucket = "supported" | "inferred" | "unfilled"

/** Blood capability_status 的真实三种归类，不解析 capability 自由文本本身。 */
export function capabilityBucket(a: AchievementView): CapStatusBucket {
  const s = a.capability_status || ""
  if (s === "由关联已确认判断支撑" || s === "本人已确认（与关联判断一致）") return "supported"
  if (s === "待确认推断（本人填写）") return "inferred"
  if (s === "未填写") return "unfilled"
  return a.capability && a.capability.trim() ? "inferred" : "unfilled"
}

export interface CapabilityGroup {
  key: string
  label: string
  count: number
  items: AchievementView[]
  supported: number
  inferred: number
  unfilled: number
}

export function capabilityGroups(list: AchievementView[]): {
  groups: CapabilityGroup[]
  totals: Record<CapStatusBucket, number>
} {
  const map = new Map<string, AchievementView[]>()
  const totals: Record<CapStatusBucket, number> = { supported: 0, inferred: 0, unfilled: 0 }
  for (const a of list || []) {
    if (!a) continue
    const norm = (a.capability || "").trim().replace(/\s+/g, " ")
    if (!map.has(norm)) map.set(norm, [])
    map.get(norm)!.push(a)
    totals[capabilityBucket(a)]++
  }
  const groups: CapabilityGroup[] = [...map.entries()].map(([key, items]) => ({
    key,
    label: key || "未填写能力判断",
    count: items.length,
    items,
    supported: items.filter(a => capabilityBucket(a) === "supported").length,
    inferred: items.filter(a => capabilityBucket(a) === "inferred").length,
    unfilled: items.filter(a => capabilityBucket(a) === "unfilled").length,
  }))
  groups.sort((a, b) => {
    if (!!a.key !== !!b.key) return a.key ? -1 : 1
    return b.count - a.count || a.label.localeCompare(b.label, "zh-CN")
  })
  return { groups, totals }
}

export interface CompletenessDimension {
  key: string
  label: string
  note: string
  optional: boolean
  done: number
  total: number
  missing: AchievementView[]
}

export function completenessStats(list: AchievementView[]): CompletenessDimension[] {
  const all = list || []
  const defs: Array<Omit<CompletenessDimension, "done" | "total" | "missing"> & { ok: (a: AchievementView) => boolean }> = [
    { key: "action", label: "个人行动", note: "本人已填写", optional: false, ok: a => !!(a.action || "").trim() },
    { key: "result", label: "实际结果", note: "本人已填写", optional: false, ok: a => !!(a.result || "").trim() },
    { key: "experience", label: "可用经历原文", note: "当前有效版本", optional: false,
      ok: a => (a.evidence || []).some(e => e.kind === "经历" && e.exists && e.usable && !e.stale && !e.withdrawn) },
    { key: "quant", label: "量化依据", note: "可选，无数据可留空", optional: true, ok: a => !!(a.quant || "").trim() },
    { key: "capability", label: "能力判断", note: "本人推断，可与已确认判断关联", optional: true, ok: a => !!(a.capability || "").trim() },
    { key: "ready", label: "必填项核对通过", note: "Blood ready = 无必补问题", optional: false, ok: a => !!a.ready },
  ]
  return defs.map(d => {
    const missing = all.filter(a => a && !d.ok(a))
    return { key: d.key, label: d.label, note: d.note, optional: d.optional, done: all.length - missing.length, total: all.length, missing }
  })
}

export function evidenceBreakdown(list: AchievementView[]): { parts: Array<{ key: string; label: string; value: number; color: string }>; total: number } {
  const counts: Record<string, number> = {}
  for (const a of list || []) {
    for (const e of a.evidence || []) {
      let k = "other"
      if (!e.exists) k = "missing"
      else if (e.withdrawn) k = "withdrawn"
      else if (!e.record_valid) k = "invalid"
      else if (e.stale || e.review) k = "stale"
      else if (e.kind === "经历" && e.usable) k = "experience"
      else if (e.kind === "判断" && e.confirmed) k = "confirmed"
      else if (e.kind === "判断") k = "unconfirmed"
      counts[k] = (counts[k] || 0) + 1
    }
  }
  const defs = [
    { key: "experience", label: "当前经历原文", color: "var(--series-3)" },
    { key: "confirmed", label: "已确认判断", color: "var(--series-2)" },
    { key: "unconfirmed", label: "待确认判断", color: "var(--series-5)" },
    { key: "stale", label: "旧版待复核", color: "var(--series-4)" },
    { key: "withdrawn", label: "已撤回", color: "var(--series-1)" },
    { key: "missing", label: "依据缺失", color: "var(--series-1)" },
    { key: "invalid", label: "记录无效", color: "var(--series-7)" },
    { key: "other", label: "非经历/判断依据", color: "var(--series-8)" },
  ]
  const parts = defs.map(d => ({ key: d.key, label: d.label, value: counts[d.key] || 0, color: d.color }))
    .filter(p => p.value > 0)
  return { parts, total: Object.values(counts).reduce((s, n) => s + n, 0) }
}

export const GAP_CODE_LABEL: Record<string, string> = {
  bad_format: "成果格式无效",
  evidence_none: "未关联原文证据",
  evidence_no_experience: "未关联经历类原文",
  action_missing: "个人行动未填",
  result_missing: "实际结果未填",
  quant_number_not_in_source: "量化数字未见于原文",
  unverified_number: "结果/行动数字缺出处",
  quant_extra_number: "量化依据含原文外数字",
  time_basis_missing: "效率/工时变化缺工时依据",
  quant_optional: "量化依据未填（可选建议）",
  capability_inferred: "能力判断属待确认推断",
  missing: "精确版本依据缺失",
  invalid_record: "依据记录本身校验无效",
  withdrawn: "关联判断已撤回",
  unsupported_kind: "关联类型非经历/判断",
  stale: "所引原文已有新版",
  judgment_review: "关联判断的依据有新版",
  judgment_unconfirmed: "关联判断仍为待确认",
}

export interface GapGroup {
  code: string
  label: string
  field: string
  blocking: boolean
  items: AchievementView[]
  samples: string[]
  occurrences: number
}

export function gapGroups(list: AchievementView[]): GapGroup[] {
  const map = new Map<string, GapGroup & { itemSet: Set<string> }>()
  for (const a of list || []) {
    if (!a) continue
    for (const q of a.questions || []) {
      let g = map.get(q.code)
      if (!g) {
        g = {
          code: q.code,
          label: GAP_CODE_LABEL[q.code] || `核对项 ${q.code}`,
          field: q.field || "",
          blocking: !!q.blocking,
          items: [],
          samples: [],
          occurrences: 0,
          itemSet: new Set<string>(),
        }
        map.set(q.code, g)
      }
      if (q.blocking) g.blocking = true
      g.occurrences++
      if (q.text && !g.samples.includes(q.text) && g.samples.length < 12) g.samples.push(q.text)
      if (!g.itemSet.has(a.key)) {
        g.itemSet.add(a.key)
        g.items.push(a)
      }
    }
  }
  const out = [...map.values()]
  for (const g of out) delete (g as Partial<typeof g>).itemSet
  out.sort((a, b) => Number(b.blocking) - Number(a.blocking) || b.items.length - a.items.length || a.label.localeCompare(b.label, "zh-CN"))
  return out
}

export interface AchievementMatrixData {
  rows: Array<{ key: string; label: string; items: AchievementView[]; colorIndex: number }>
  cols: string[]
  value: (rowKey: string, col: string) => number
  cellItems: (rowKey: string, col: string) => AchievementView[]
}

export function achievementMatrix(list: AchievementView[]): AchievementMatrixData {
  const { groups } = capabilityGroups(list)
  const cols = achievementStatuses(list)
  const byRow = new Map(groups.map(g => [g.key, g.items]))
  return {
    rows: groups.map((g, i) => ({ key: g.key, label: g.label, items: g.items, colorIndex: i })),
    cols,
    value: (rowKey, col) => (byRow.get(rowKey) || []).filter(a => (a.status || "未标注") === col).length,
    cellItems: (rowKey, col) => (byRow.get(rowKey) || []).filter(a => (a.status || "未标注") === col),
  }
}
