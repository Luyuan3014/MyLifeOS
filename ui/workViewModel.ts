import type { AchievementView, BridgeError, ExportOutcome, ResumeDraftInput, ResumePreview, SaveValues, Snapshot, SnapshotRecord } from "./bridge"
import { structuredJobTitle } from "./jobMatchModel"
import { structuredResumeTitle } from "./resumeModel"
import { actionTitle } from "./todayModel"
import { planDisplayTitle } from "./planFormat"

// Pure derivations for WorkViews. Uses only structured fields (kind, state, version,
// created, verbatim when, links, review, AchievementView) — never keyword inference on body/when.
export type WorkTab = "项目" | "求职" | "目标" | "决策"
export type EditSeed = { kind: string; links?: string[]; when?: string }
export type WorkViewProps = {
  filter: string
  matches: SnapshotRecord[]
  rows: SnapshotRecord[]
  all: Record<string, SnapshotRecord>
  book: Snapshot
  select: (key: string) => void
  edit: (seed: EditSeed) => void
  save?: (values: SaveValues, previous: string | null) => Promise<{ ok: true; key: string | null } | { ok: false; error: string }>
  startAchievement?: (key: string | null) => void
  resumePreview?: (draft: ResumeDraftInput) => Promise<ResumePreview | BridgeError>
  resumeExport?: (draft: ResumeDraftInput, expectedText: string, confirmed: boolean) => Promise<ExportOutcome | BridgeError>
}

export const KIND_ORDER = ["经历", "人物", "项目", "求职", "判断", "目标", "决策"] as const
export const KIND_COLORS: Record<string, string> = {
  经历: "var(--series-6)", 人物: "var(--series-5)", 项目: "var(--series-2)",
  求职: "var(--series-4)", 判断: "var(--series-1)", 目标: "var(--series-3)", 决策: "var(--series-8)",
}
export const WARN = "var(--series-4)"
export const QUIET = "var(--pewter)"
export const GOOD = "var(--series-6)"
export const ACH_HEADER = "【MyLifeOS 成果整理 v1】"
export const kindColor = (kind: string) => KIND_COLORS[kind] || "var(--glow)"

// Same status palette as ui/achievements.tsx so a status reads identically across tabs.
export function statusAccent(status: string): string {
  if (status === "已核对" || status === "原文当前版" || status === "已确认判断") return GOOD
  if (status === "待复核" || status === "数字待核" || status === "含已撤回依据") return WARN
  if (status === "已撤回" || status === "依据缺失" || status === "引用格式无效" || status === "格式无效") return "var(--series-1)"
  return "var(--series-2)"
}

export function judgmentAccent(state: string): string {
  if (state === "已确认") return GOOD
  if (state === "已撤回") return "var(--series-1)"
  if (state === "待确认") return WARN
  return QUIET
}

export const sortByCreatedDesc = (a: SnapshotRecord, b: SnapshotRecord) =>
  b.created.localeCompare(a.created) || b.version - a.version || a.key.localeCompare(b.key)

export type ResolvedLink = {
  ref: string
  record?: SnapshotRecord
  latest?: SnapshotRecord
  stale: boolean
  missing: boolean
}

export type ArchiveIndex = {
  all: Record<string, SnapshotRecord>
  latestByUid: Map<string, SnapshotRecord>
  versionsByUid: Map<string, SnapshotRecord[]>
  incomingByUid: Map<string, SnapshotRecord[]>
  achievementByKey: Map<string, AchievementView>
  achievementByUid: Map<string, AchievementView>
  achievements: AchievementView[]
}

export function buildIndex(rows: SnapshotRecord[], all: Record<string, SnapshotRecord>, book: Snapshot): ArchiveIndex {
  const versionsByUid = new Map<string, SnapshotRecord[]>()
  const seen = new Set<string>()
  const pushVersion = (r: SnapshotRecord | undefined) => {
    if (!r || !r.key || seen.has(r.key)) return
    seen.add(r.key)
    const list = versionsByUid.get(r.uid) || []
    list.push(r)
    versionsByUid.set(r.uid, list)
  }
  Object.values(all || {}).forEach(pushVersion)
  ;(rows || []).forEach(pushVersion)
  const latestByUid = new Map<string, SnapshotRecord>()
  for (const [uid, list] of versionsByUid) {
    list.sort((a, b) => a.version - b.version || a.created.localeCompare(b.created))
    latestByUid.set(uid, list[list.length - 1])
  }
  for (const r of rows || []) latestByUid.set(r.uid, r)

  const incomingSets = new Map<string, Map<string, SnapshotRecord>>()
  for (const r of rows || []) {
    for (const key of r.links || []) {
      const target = (all || {})[key]
      if (!target || target.uid === r.uid) continue
      let byKey = incomingSets.get(target.uid)
      if (!byKey) { byKey = new Map(); incomingSets.set(target.uid, byKey) }
      byKey.set(r.key, r)
    }
  }
  const incomingByUid = new Map<string, SnapshotRecord[]>()
  for (const [uid, byKey] of incomingSets) {
    incomingByUid.set(uid, [...byKey.values()].sort(sortByCreatedDesc))
  }

  const achievements = Array.isArray(book?.achievements) ? book.achievements : []
  const achievementByKey = new Map<string, AchievementView>()
  const achievementByUid = new Map<string, AchievementView>()
  for (const a of achievements) {
    achievementByKey.set(a.key, a)
    achievementByUid.set(a.uid, a)
  }
  return { all: all || {}, latestByUid, versionsByUid, incomingByUid, achievementByKey, achievementByUid, achievements }
}

export function versionsOf(uid: string, idx: ArchiveIndex): SnapshotRecord[] {
  return idx.versionsByUid.get(uid) || []
}

export function resolveLinks(r: SnapshotRecord, idx: ArchiveIndex): ResolvedLink[] {
  return (r.links || []).map(ref => {
    const record = idx.all[ref]
    const latest = record ? idx.latestByUid.get(record.uid) : undefined
    const stale = !!record && !!latest && latest.key !== record.key
    return { ref, record, latest, stale, missing: !record }
  })
}

export function incomingOf(r: SnapshotRecord, idx: ArchiveIndex): Array<{ record: SnapshotRecord; stale: boolean; ref: string }> {
  const list = idx.incomingByUid.get(r.uid) || []
  return list.map(src => {
    const exact = (src.links || []).includes(r.key)
    const ref = exact ? r.key : (src.links || []).find(k => idx.all[k]?.uid === r.uid) || src.key
    return { record: src, stale: !exact, ref }
  })
}

export function titleOf(r: SnapshotRecord | undefined, fallback = "（记录缺失）"): string {
  if (!r) return fallback
  const actionTitleText = actionTitle(r)
  if (actionTitleText) return actionTitleText
  const planTitleText = planDisplayTitle(r)
  if (planTitleText) return planTitleText
  const structuredTitle = structuredJobTitle(r) || structuredResumeTitle(r)
  if (structuredTitle) return structuredTitle
  const lines = (r.body || "").split("\n").map(s => s.trim()).filter(Boolean)
  if (!lines.length) return fallback
  if (lines[0] === ACH_HEADER) {
    const action = lines.find(l => l.startsWith("- 个人行动：") && l.slice(7).trim())
    const result = lines.find(l => l.startsWith("- 结果：") && l.slice(5).trim())
    if (action) return action.slice(7).trim()
    if (result) return result.slice(5).trim()
    return lines[1] || "成果整理"
  }
  return lines[0]
}

export function achievementTitle(a: AchievementView): string {
  return a.action || a.result || "成果整理"
}

export function linkCountByKind(links: ResolvedLink[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const l of links) {
    const k = l.record?.kind || "缺失"
    out[k] = (out[k] || 0) + 1
  }
  return out
}

export function linkKindSummary(links: ResolvedLink[]): string {
  const counts = linkCountByKind(links)
  const parts = KIND_ORDER.filter(k => counts[k]).map(k => `${k} ${counts[k]}`)
  if (counts["缺失"]) parts.push(`未找到 ${counts["缺失"]}`)
  return parts.length ? parts.join(" · ") : "无关联"
}

// ── Projects ─────────────────────────────────────────────────────────────

export type ProjectGroupMode = "links" | "versions"
export type ProjectSort = "recent" | "links" | "versions"
export type BoardGroup = { key: string; label: string; color: string; hint: string }

export const PROJECT_LINK_GROUPS: BoardGroup[] = [
  { key: "achievement", label: "成果整理", color: GOOD, hint: "当前最新版已整理为规范成果的「项目」记录，卡片标注后端核对状态" },
  { key: "exp", label: "已关联经历", color: "var(--series-2)", hint: "尚未整理为成果，但关联了至少一条「经历」原文版本" },
  { key: "other", label: "有其他关联", color: "var(--series-5)", hint: "有关联记录（如判断、人物、目标），但未直接关联「经历」" },
  { key: "none", label: "暂无关联", color: QUIET, hint: "未填写任何关联记录（不推测项目阶段）" },
]

export const PROJECT_VERSION_GROUPS: BoardGroup[] = [
  { key: "revised", label: "多版本修订", color: "var(--series-3)", hint: "当前版本号大于 1，至少保存过一次修订" },
  { key: "cited", label: "单版 · 被引用", color: "var(--series-2)", hint: "仅有 1 个版本，且被其他最新记录通过关联引用" },
  { key: "single", label: "单版 · 未被引用", color: QUIET, hint: "仅有 1 个版本，且尚未被其他最新记录引用" },
]

export function projectGroupKey(r: SnapshotRecord, idx: ArchiveIndex, mode: ProjectGroupMode): string {
  if (mode === "versions") {
    if (versionsOf(r.uid, idx).length > 1 || r.version > 1) return "revised"
    return (idx.incomingByUid.get(r.uid)?.length || 0) > 0 ? "cited" : "single"
  }
  if (idx.achievementByKey.get(r.key)) return "achievement"
  const links = resolveLinks(r, idx)
  if (links.some(l => l.record?.kind === "经历")) return "exp"
  return (r.links?.length || 0) > 0 ? "other" : "none"
}

export function groupProjects(items: SnapshotRecord[], idx: ArchiveIndex, mode: ProjectGroupMode, sort: ProjectSort) {
  const defs = mode === "links" ? PROJECT_LINK_GROUPS : PROJECT_VERSION_GROUPS
  const sorter = sort === "links"
    ? (a: SnapshotRecord, b: SnapshotRecord) => (b.links?.length || 0) - (a.links?.length || 0) || sortByCreatedDesc(a, b)
    : sort === "versions"
      ? (a: SnapshotRecord, b: SnapshotRecord) => (versionsOf(b.uid, idx).length - versionsOf(a.uid, idx).length) || sortByCreatedDesc(a, b)
      : sortByCreatedDesc
  return defs.map(g => ({
    ...g,
    cards: items.filter(r => projectGroupKey(r, idx, mode) === g.key).sort(sorter),
  }))
}

export type ProjectGapKey = "noLinks" | "stale" | "achAttention" | "unreferenced"

export function projectMatchesGap(r: SnapshotRecord, gap: ProjectGapKey | null, idx: ArchiveIndex): boolean {
  if (!gap) return true
  if (gap === "noLinks") return !(r.links?.length)
  if (gap === "unreferenced") return !(idx.incomingByUid.get(r.uid)?.length)
  if (gap === "stale") return resolveLinks(r, idx).some(l => l.stale)
  const a = idx.achievementByKey.get(r.key)
  return !!a && (a.status !== "已核对" || a.review || !a.ready)
}

// ── Activity ring (data model of upstream WeekRing) ──────────────────────

export type ActivityDay = {
  start: number; end: number; label: string; long: string; today: boolean
  created: SnapshotRecord[]; revised: SnapshotRecord[]
}

export const DAY_MS = 86_400_000
const WEEKDAY_SHORT = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"]
const WEEKDAY_LONG = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"]

export function buildActivityDays(versions: SnapshotRecord[], nowMs: number, count = 7): ActivityDay[] {
  const midnight = new Date(nowMs)
  midnight.setHours(0, 0, 0, 0)
  const days: ActivityDay[] = []
  for (let k = count - 1; k >= 0; k--) {
    const s = new Date(midnight)
    s.setDate(s.getDate() - k)
    const e = new Date(s)
    e.setDate(e.getDate() + 1)
    days.push({
      start: s.getTime(), end: e.getTime(),
      label: k === 0 ? "今天" : `${WEEKDAY_SHORT[s.getDay()]} ${s.getDate()}`,
      long: k === 0 ? "今天" : `${s.getMonth() + 1}月${s.getDate()}日 · ${WEEKDAY_LONG[s.getDay()]}`,
      today: k === 0, created: [], revised: [],
    })
  }
  for (const r of versions) {
    const t = Date.parse(r.created)
    if (!Number.isFinite(t)) continue
    const d = days.find(x => t >= x.start && t < x.end)
    if (!d) continue
    if (r.version > 1) d.revised.push(r)
    else d.created.push(r)
  }
  for (const d of days) {
    d.created.sort(sortByCreatedDesc)
    d.revised.sort(sortByCreatedDesc)
  }
  return days
}

// ── Job hunting ──────────────────────────────────────────────────────────

export type MatrixCol = { key: string; label: string; short?: string; color: string; test: (l: ResolvedLink) => boolean }

export function makeJobMatrixCols(idx: ArchiveIndex): MatrixCol[] {
  return [
    { key: "exp", label: "经历原文", color: KIND_COLORS["经历"], test: l => l.record?.kind === "经历" },
    {
      key: "achOk", label: "已核对成果", short: "已核成果", color: GOOD,
      test: l => {
        if (!l.record || l.stale) return false
        const a = idx.achievementByUid.get(l.record.uid)
        return !!a && a.status === "已核对"
      },
    },
    { key: "jOk", label: "已确认判断", color: GOOD, test: l => l.record?.kind === "判断" && l.record.state === "已确认" },
    { key: "person", label: "关联人物", color: KIND_COLORS["人物"], test: l => l.record?.kind === "人物" },
    { key: "stale", label: "旧版引用", color: WARN, test: l => l.stale },
  ]
}

export function jobGapMatch(r: SnapshotRecord, gap: string | null, idx: ArchiveIndex): boolean {
  if (!gap) return true
  const links = resolveLinks(r, idx)
  if (gap === "noLinks") return links.length === 0
  if (gap === "noExp") return !links.some(l => l.record?.kind === "经历")
  if (gap === "stale") return links.some(l => l.stale)
  if (gap === "achOk") return links.some(l => l.record && !l.stale && idx.achievementByUid.get(l.record.uid)?.status === "已核对")
  return true
}

export type TrackPoint = { x: number; y: number; rec: SnapshotRecord; t: number }

export function versionTrackPoints(versions: SnapshotRecord[], min: number, max: number, width = 220, height = 36): TrackPoint[] {
  const pad = 12
  const span = max - min
  const baseY = height / 2
  const out: TrackPoint[] = []
  let lastX = -100
  let flip = false
  for (const rec of [...versions].sort((a, b) => a.version - b.version || a.created.localeCompare(b.created))) {
    const t = Date.parse(rec.created)
    const valid = Number.isFinite(t)
    const frac = span > 0 && valid ? Math.max(0, Math.min(1, (t - min) / span)) : (versions.length <= 1 ? 0.5 : out.length / (versions.length - 1))
    const x = pad + frac * (width - pad * 2)
    if (x - lastX < 9) { flip = !flip; out.push({ x, y: baseY + (flip ? -7 : 7), rec, t }) }
    else { out.push({ x, y: baseY, rec, t }); flip = false }
    lastX = x
  }
  return out
}

// ── Goals ────────────────────────────────────────────────────────────────

export type GoalEdge = { from: string; to: string; ref: string; stale: boolean }

export function goalEdges(goals: SnapshotRecord[], idx: ArchiveIndex): GoalEdge[] {
  const inSet = new Set(goals.map(g => g.uid))
  const edges: GoalEdge[] = []
  for (const g of goals) {
    for (const l of resolveLinks(g, idx)) {
      if (l.record?.kind !== "目标" || !l.latest) continue
      if (l.latest.uid === g.uid || !inSet.has(l.latest.uid)) continue
      edges.push({ from: g.uid, to: l.latest.uid, ref: l.ref, stale: l.stale })
    }
  }
  return edges
}

export type TreeLayer = { key: string; label: string; color: string; items: SnapshotRecord[] }

// Top-down layers by goal-to-goal reference (A → B means A.links cites B). Cycle-safe BFS.
export function goalTreeLayers(goals: SnapshotRecord[], idx: ArchiveIndex): TreeLayer[] {
  const edges = goalEdges(goals, idx)
  const inDegree = new Map<string, number>(goals.map(g => [g.uid, 0]))
  for (const e of edges) inDegree.set(e.to, (inDegree.get(e.to) || 0) + 1)
  const outMap = new Map<string, string[]>()
  for (const e of edges) {
    const list = outMap.get(e.from) || []
    if (!list.includes(e.to)) list.push(e.to)
    outMap.set(e.from, list)
  }
  const depth = new Map<string, number>()
  const queue: string[] = []
  for (const g of goals) {
    if ((inDegree.get(g.uid) || 0) === 0) { depth.set(g.uid, 0); queue.push(g.uid) }
  }
  while (queue.length) {
    const u = queue.shift()!
    const d = depth.get(u) || 0
    for (const v of outMap.get(u) || []) {
      if (!depth.has(v)) { depth.set(v, d + 1); queue.push(v) }
    }
  }
  const maxShownDepth = 3
  const buckets = new Map<string, SnapshotRecord[]>()
  for (const g of goals) {
    const hasRel = (outMap.get(g.uid)?.length || 0) > 0 || (inDegree.get(g.uid) || 0) > 0
    const d = depth.get(g.uid)
    const key = !hasRel ? "isolated" : d === undefined ? "cycle" : d > maxShownDepth ? "deep" : `d${d}`
    const list = buckets.get(key) || []
    list.push(g)
    buckets.set(key, list)
  }
  const order: Array<{ key: string; label: string; color: string }> = []
  const presentD = [...buckets.keys()].filter(k => k.startsWith("d")).map(k => Number(k.slice(1))).sort((a, b) => a - b)
  for (const d of presentD) {
    order.push({
      key: `d${d}`,
      label: d === 0 ? "入口目标（无其他目标指向）" : `第 ${d} 层被引用目标`,
      color: d === 0 ? "var(--series-3)" : `var(--series-${(d % 4) + 2})`,
    })
  }
  if (buckets.has("deep")) order.push({ key: "deep", label: "更深层引用目标（第 4 层及以后）", color: "var(--series-5)" })
  if (buckets.has("cycle")) order.push({ key: "cycle", label: "循环或交叉引用目标", color: WARN })
  if (buckets.has("isolated")) order.push({ key: "isolated", label: "独立目标（暂无目标间关联）", color: QUIET })
  return order.map(o => ({ ...o, items: buckets.get(o.key) || [] }))
}

export function goalStats(goals: SnapshotRecord[], idx: ArchiveIndex) {
  let action = 0, rel = 0, basis = 0
  for (const g of goals) {
    const links = resolveLinks(g, idx)
    if (links.some(l => l.record?.kind === "项目" || l.record?.kind === "求职")) action++
    if (links.some(l => l.record?.kind === "目标") || (idx.incomingByUid.get(g.uid) || []).some(r => r.kind === "目标")) rel++
    if (links.some(l => l.record?.kind === "经历" || l.record?.kind === "判断")) basis++
  }
  return { total: goals.length, action, rel, basis }
}

// ── Decisions ────────────────────────────────────────────────────────────

export type BasisStats = {
  total: number
  byKind: Record<string, number>
  confirmed: number
  pending: number
  withdrawn: number
  stale: number
  reviewJudgment: number
}

export function basisStats(r: SnapshotRecord, idx: ArchiveIndex): BasisStats {
  const links = resolveLinks(r, idx)
  const s: BasisStats = { total: links.length, byKind: linkCountByKind(links), confirmed: 0, pending: 0, withdrawn: 0, stale: 0, reviewJudgment: 0 }
  for (const l of links) {
    if (l.stale) s.stale++
    if (l.record?.kind === "判断") {
      if (l.record.state === "已确认") s.confirmed++
      else if (l.record.state === "待确认") s.pending++
      else if (l.record.state === "已撤回") s.withdrawn++
      if (l.record.review) s.reviewJudgment++
    }
  }
  return s
}

export type DecisionGapKey = "noBasis" | "withdrawn" | "pending" | "stale" | "reviewJudgment"

export function decisionMatchesGap(r: SnapshotRecord, gap: DecisionGapKey | null, idx: ArchiveIndex): boolean {
  if (!gap) return true
  const s = basisStats(r, idx)
  if (gap === "noBasis") return s.total === 0
  if (gap === "withdrawn") return s.withdrawn > 0
  if (gap === "pending") return s.pending > 0
  if (gap === "stale") return s.stale > 0
  return s.reviewJudgment > 0
}

export const DECISION_MATRIX_COLS: MatrixCol[] = [
  { key: "jOk", label: "已确认判断", color: GOOD, test: l => l.record?.kind === "判断" && l.record.state === "已确认" },
  { key: "jPending", label: "待确认判断", color: WARN, test: l => l.record?.kind === "判断" && l.record.state === "待确认" },
  { key: "jNo", label: "已撤回判断", color: "var(--series-1)", test: l => l.record?.kind === "判断" && l.record.state === "已撤回" },
  { key: "exp", label: "经历原文", color: KIND_COLORS["经历"], test: l => l.record?.kind === "经历" },
  { key: "work", label: "项目与目标", color: KIND_COLORS["项目"], test: l => l.record?.kind === "项目" || l.record?.kind === "目标" },
  { key: "stale", label: "旧版引用", color: WARN, test: l => l.stale },
]

export type SharedBasisItem = {
  uid: string
  target: SnapshotRecord
  cites: Array<{ decisionUid: string; ref: string; record?: SnapshotRecord; stale: boolean }>
  mismatch: boolean
}

export function sharedBasis(decisions: SnapshotRecord[], idx: ArchiveIndex): SharedBasisItem[] {
  const byUid = new Map<string, SharedBasisItem>()
  for (const d of decisions) {
    for (const l of resolveLinks(d, idx)) {
      if (!l.record) continue
      let item = byUid.get(l.record.uid)
      if (!item) {
        item = { uid: l.record.uid, target: l.latest || l.record, cites: [], mismatch: false }
        byUid.set(l.record.uid, item)
      }
      if (!item.cites.some(c => c.decisionUid === d.uid)) {
        item.cites.push({ decisionUid: d.uid, ref: l.ref, record: l.record, stale: l.stale })
      }
    }
  }
  return [...byUid.values()]
    .filter(item => item.cites.length >= 2)
    .map(item => ({ ...item, mismatch: new Set(item.cites.map(c => c.ref)).size > 1 }))
    .sort((a, b) => b.cites.length - a.cites.length)
}

export type LinkDiff = { added: string[]; removed: string[]; kept: string[]; bodyChanged: boolean; whenChanged: boolean }

export function linkDiff(prev: SnapshotRecord, cur: SnapshotRecord): LinkDiff {
  const a = new Set(prev.links || [])
  const b = new Set(cur.links || [])
  return {
    added: (cur.links || []).filter(k => !a.has(k)),
    removed: (prev.links || []).filter(k => !b.has(k)),
    kept: (cur.links || []).filter(k => a.has(k)),
    bodyChanged: (prev.body || "") !== (cur.body || ""),
    whenChanged: (prev.when || "") !== (cur.when || ""),
  }
}
export const BASIS_FILTERS: Array<{ key: string; label: string; color: string }> = [
  { key: "all", label: "全部依据", color: "var(--halo)" },
  { key: "kind:经历", label: "经历原文", color: KIND_COLORS["经历"] },
  { key: "state:已确认", label: "已确认判断", color: GOOD },
  { key: "state:待确认", label: "待确认判断", color: WARN },
  { key: "state:已撤回", label: "已撤回判断", color: "var(--series-1)" },
  { key: "work", label: "项目与目标", color: KIND_COLORS["项目"] },
  { key: "stale", label: "旧版引用", color: WARN },
]

export function matchBasisFilter(l: ResolvedLink, filter: string | null): boolean {
  if (!filter || filter === "all") return true
  if (filter === "stale") return l.stale
  if (filter === "work") return l.record?.kind === "项目" || l.record?.kind === "目标"
  if (filter.startsWith("kind:")) return l.record?.kind === filter.slice(5)
  if (filter.startsWith("state:")) return l.record?.kind === "判断" && l.record.state === filter.slice(6)
  return true
}

export function basisFilterLabel(filter: string | null): string {
  if (!filter || filter === "all") return "全部依据"
  const found = BASIS_FILTERS.find(f => f.key === filter)
  if (found) return found.label
  if (filter.startsWith("kind:")) return `类型：${filter.slice(5)}`
  return filter
}

export const DECISION_MATRIX_TO_FILTER: Record<string, string> = {
  jOk: "state:已确认", jPending: "state:待确认", jNo: "state:已撤回",
  exp: "kind:经历", work: "work", stale: "stale",
}
