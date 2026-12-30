/* Navigation model and local search helpers adapted from LifeOS Pulse b0f3e245
   src/lib/palette/nav-manifest.ts and src/lib/palette/fuzzy.ts. See THIRD_PARTY_NOTICES.md. */
import {BookOpen, BriefcaseBusiness, Compass, Layers, ListTree, Sparkles, Sun, Target, Users, type LucideIcon} from "lucide-react"
import type {SnapshotRecord} from "./bridge"
import {actionTitle} from "./todayModel"
import {structuredJobTitle} from "./jobMatchModel"
import {structuredResumeTitle} from "./resumeModel"
import {isMilestoneMarker, planDisplayTitle, planKindLabel, planSearchBody} from "./planFormat"

export type KindMeta = {icon: LucideIcon; color: string; description: string; keywords: string[]}
export const KIND_META: Record<string, KindMeta> = {
  经历: {icon: BookOpen, color: "var(--series-6)", description: "发生过的事与可核对的原文", keywords: ["经历", "原文", "故事", "experience", "event"]},
  人物: {icon: Users, color: "var(--series-5)", description: "重要的人与相关记录", keywords: ["人物", "人", "关系", "people", "person"]},
  项目: {icon: Layers, color: "var(--series-2)", description: "项目推进、节点与成果记录", keywords: ["项目", "工程", "project"]},
  求职: {icon: BriefcaseBusiness, color: "var(--series-4)", description: "投递、面试与求职进展", keywords: ["求职", "面试", "简历", "工作机会", "job", "interview"]},
  判断: {icon: Sparkles, color: "var(--series-1)", description: "基于经历形成的判断与复核状态", keywords: ["判断", "结论", "复核", "判断状态", "belief"]},
  目标: {icon: Target, color: "var(--series-3)", description: "阶段目标与推进记录", keywords: ["目标", "方向", "计划", "goal"]},
  决策: {icon: Compass, color: "var(--series-8)", description: "重要选择、背景与依据", keywords: ["决策", "选择", "决定", "decision"]},
}

export type NavItem = {id: string; label: string; title: string; icon: LucideIcon; description: string; keywords: string[]}
export type NavGroup = {id: string; label: string; icon: LucideIcon; blurb: string; accent: string; items: NavItem[]}

const navItem = (id: string, label: string, title: string, icon: LucideIcon, description: string, keywords: string[]): NavItem =>
  ({id, label, title, icon, description, keywords})

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: "overview", label: "总览", icon: Sun, blurb: "今天、本地时间与成果整理", accent: "var(--series-6)",
    items: [
      navItem("今日", "今日", "今日", Sun, "档案构成、快速记录与最近更新", ["today", "今天", "首页", "概览", "home"]),
      navItem("成果", "成果", "经历成果", BriefcaseBusiness, "从经历整理的可核对成果草稿", ["成果", "简历", "achievement", "career"]),
    ],
  },
  {
    id: "archive", label: "档案", icon: BookOpen, blurb: "全部记录与经历、人物、判断", accent: "var(--series-2)",
    items: [
      navItem("全部", "全部档案", "全部档案", BookOpen, "按类型浏览全部最新记录并查历史版本", ["全部", "所有", "档案", "archive", "all"]),
      navItem("经历", "经历", "经历", KIND_META.经历.icon, KIND_META.经历.description, KIND_META.经历.keywords),
      navItem("人物", "人物", "人物", KIND_META.人物.icon, KIND_META.人物.description, KIND_META.人物.keywords),
      navItem("判断", "判断", "判断", KIND_META.判断.icon, KIND_META.判断.description, KIND_META.判断.keywords),
    ],
  },
  {
    id: "work", label: "工作", icon: BriefcaseBusiness, blurb: "项目、求职、目标与决策", accent: "var(--series-3)",
    items: [
      navItem("规划", "规划", "规划管理", ListTree, "目标、项目、里程碑与行动的本地层级规划管理", ["规划", "计划", "规划管理", "里程碑", "目标管理", "plan", "roadmap"]),
      navItem("项目", "项目", "项目", KIND_META.项目.icon, KIND_META.项目.description, KIND_META.项目.keywords),
      navItem("求职", "求职", "求职", KIND_META.求职.icon, KIND_META.求职.description, KIND_META.求职.keywords),
      navItem("目标", "目标", "目标", KIND_META.目标.icon, KIND_META.目标.description, KIND_META.目标.keywords),
      navItem("决策", "决策", "决策", KIND_META.决策.icon, KIND_META.决策.description, KIND_META.决策.keywords),
    ],
  },
]

export const SHELL_ITEMS: readonly NavItem[] = NAV_GROUPS.flatMap(g => g.items)
export const ARCHIVE_FILTERS = ["全部", "经历", "人物", "判断"]
export const WORK_FILTERS = ["项目", "求职", "目标", "决策"]
export const isArchiveTab = (tab: string) => ARCHIVE_FILTERS.includes(tab)
export const isWorkTab = (tab: string) => WORK_FILTERS.includes(tab)
export const isLibraryTab = (tab: string) => isArchiveTab(tab) || isWorkTab(tab)
export const tabTitle = (tab: string) => SHELL_ITEMS.find(i => i.id === tab)?.title ?? tab

export const headingOf = (r: Pick<SnapshotRecord, "kind" | "body">) => actionTitle(r) ?? planDisplayTitle(r) ?? structuredJobTitle(r) ?? structuredResumeTitle(r) ?? (r.body.trim().split(/\r?\n/)[0] || "（正文为空）")
export const statusOf = (r: Pick<SnapshotRecord, "state" | "review">) => r.review ? "待复核" : r.state
export const kindColor = (kind: string) => KIND_META[kind]?.color ?? "var(--series-2)"
export const kindInk = (kind: string) => `color-mix(in srgb, ${kindColor(kind)} 40%, var(--halo))`
export const kindIcon = (kind: string): LucideIcon => KIND_META[kind]?.icon ?? BookOpen

export function matchesQuery(r: SnapshotRecord, query: string): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return true
  const semBody = planSearchBody(r)
  const text = [r.key, r.kind, r.when, r.created, semBody ?? r.body, statusOf(r)].join("\n").toLowerCase()
  return terms.every(term => text.includes(term))
}

/** 「项目」分类列表/计数排除里程碑（里程碑归入规划页，不当普通项目计）；「全部」仍包含所有类型。 */
export function isInLibraryFilter(r: Pick<SnapshotRecord, "kind" | "body">, filter: string): boolean {
  if (filter === "全部") return true
  if (filter === "项目") return r.kind === "项目" && !isMilestoneMarker(r.body)
  return r.kind === filter
}

/** Latest records in the active Chinese tab after the local search box filter. */
export function searchLatest(rows: readonly SnapshotRecord[], filter: string, query: string): SnapshotRecord[] {
  return rows.filter(r => isInLibraryFilter(r, filter) && matchesQuery(r, query))
}

/** Every stored version of one record uid, newest version number first and deduplicated by key. */
export function versionsOf(record: SnapshotRecord | undefined, all: Record<string, SnapshotRecord>): SnapshotRecord[] {
  if (!record) return []
  const byKey = new Map<string, SnapshotRecord>()
  for (const item of Object.values(all)) {
    if (item && item.uid === record.uid) byKey.set(item.key, item)
  }
  return [...byKey.values()].sort((a, b) => b.version - a.version || b.created.localeCompare(a.created) || a.key.localeCompare(b.key))
}

function subsequenceScore(query: string, text: string): number {
  let qi = 0, streak = 0, best = 0
  for (let ti = 0; ti < text.length && qi < query.length; ti++) {
    if (text[ti] === query[qi]) {
      qi++; streak++
      if (streak > best) best = streak
    } else streak = 0
  }
  return qi < query.length ? 0 : 30 + Math.min(20, best * 4)
}

function scoreOne(query: string, text: string): number {
  const t = text.toLowerCase()
  if (t === query) return 110
  if (t.startsWith(query)) return 100
  if (t.split(/[\s/_\-·]+/).some(w => w.startsWith(query))) return 80
  if (t.includes(query)) return 60
  return subsequenceScore(query, t)
}

/** 0 = no match; exact/prefix > word prefix > substring > subsequence (upstream fuzzy.ts). */
export function fuzzyScore(rawQuery: string, title: string, keywords?: readonly string[]): number {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return 0
  let score = scoreOne(query, title)
  for (const kw of keywords ?? []) score = Math.max(score, scoreOne(query, kw) * 0.8)
  return score
}

/** Palette score across exact keys, headings, time and full body; all stored versions are searchable. */
export function recordMatchScore(r: SnapshotRecord, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return 1
  const key = r.key.toLowerCase()
  if (key === q) return 160
  if (key.startsWith(q)) return 135
  const head = headingOf(r)
  const kindKw = planKindLabel(r)
  const extraKw = kindKw ? [kindKw, "规划"] : []
  let score = Math.max(
    fuzzyScore(q, r.key) * 1.15,
    fuzzyScore(q, head, [r.kind, r.when, ...extraKw]),
    fuzzyScore(q, r.when) * 0.9,
  )
  const semBody = planSearchBody(r)
  if ((semBody ?? r.body).toLowerCase().includes(q)) score = Math.max(score, q.length >= 2 ? 78 : 45)
  else if (matchesQuery(r, q)) score = Math.max(score, 62)
  return score
}
