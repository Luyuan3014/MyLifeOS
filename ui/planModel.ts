// Pure offline plan domain model: classification, hierarchy, exact-version links,
// validation and lifecycle transitions. Writes only via SaveValues built here.
import type { PlanSaveItemInput, SaveValues, SnapshotRecord } from "./bridge"
import { isAchievementRecord, parseActionBody } from "./todayModel.ts"
import {
  MILESTONE_HEADER, PLAN_ACTION_HEADER, PLAN_PROJECT_HEADER, PLAN_STATUSES,
  cleanPlanField, cleanPlanWhenInput, formatPlanActionBody, formatPlanGoalBody,
  formatPlanMilestoneBody, formatPlanProjectBody, isMilestoneMarker,
  isPlanExactKey, isPlanGoalMarker, isPlanProjectMarker, isPlanActionMarker,
  isPlanStatus, parsePlanGoalBody, parsePlanMilestoneBody, parsePlanProjectBody,
  planParentOfBody,
  type PlanStatus,
} from "./planFormat.ts"

export type PlanType = "goal" | "project" | "milestone" | "action"
export const PLAN_TYPE_LABEL: Record<PlanType, string> = { goal: "目标", project: "项目", milestone: "里程碑", action: "行动" }
export const PLAN_TYPE_ORDER: PlanType[] = ["goal", "project", "milestone", "action"]

export const PLAN_STATUS_BUCKETS = ["进行中", "已完成", "已归档", "普通"] as const
export type PlanStatusBucket = (typeof PLAN_STATUS_BUCKETS)[number]
export type PlanStatusFilter = "全部" | PlanStatusBucket
export type PlanTypeFilter = "全部" | PlanType

export interface PlanItemInfo {
  record: SnapshotRecord
  key: string
  uid: string
  type: PlanType
  typeLabel: string
  title: string
  status: PlanStatusBucket
  rawStatus?: PlanStatus
  progress: number | null
  schedule: string
  note: string
  result: string
  condition: string
  step: string
  parentKey: string
  valid: boolean
  legacy: boolean
  structured: boolean
  invalidFormat: boolean
}

export interface PlanFormValues {
  type: PlanType
  title: string
  status: PlanStatus
  progress: number
  when: string
  note: string
  condition: string
  result: string
  step: string
  parentKey: string
  linkKeys: string[]
}

export interface PlanParentLink {
  key: string
  record?: SnapshotRecord
  latestKey?: string
  stale: boolean
  missing: boolean
  isStructural: boolean
}

export interface PlanIndex {
  all: Record<string, SnapshotRecord>
  items: PlanItemInfo[]
  byUid: Map<string, PlanItemInfo>
  latestByUid: Map<string, SnapshotRecord>
  childrenByUid: Map<string, PlanItemInfo[]>
  parentUidByItemUid: Map<string, string>
}

export interface PlanFilter {
  type: PlanTypeFilter
  status: PlanStatusFilter
  query: string
}

function firstLineOf(body: string): string {
  const line = (body || "").replace(/\r\n?/g, "\n").split("\n")[0].trim()
  return line || "（正文为空）"
}

function restBodyLines(body: string): string {
  return (body || "").replace(/\r\n?/g, "\n").split("\n").slice(1).map(s => s.trim()).filter(Boolean).join(" ")
}

function fieldFallback(body: string, prefix: string): string {
  for (const raw of (body || "").replace(/\r\n?/g, "\n").split("\n")) {
    if (raw.startsWith(prefix)) {
      const v = raw.slice(prefix.length).trim()
      if (v) return v
    }
  }
  return ""
}

/** 与 Blood is_project_container 一致：普通/规划项目且非里程碑、非今日行动（含首行标记）、非成果整理。 */
export function isProjectContainerRecord(r: SnapshotRecord | undefined): boolean {
  return !!r && r.kind === "项目" && !isAchievementRecord(r) && !isMilestoneMarker(r.body) && !isPlanActionMarker(r.body)
}

export function isMilestoneRecordLike(r: SnapshotRecord | undefined): boolean {
  return !!r && r.kind === "项目" && isMilestoneMarker(r.body)
}

function isActionParentTarget(r: SnapshotRecord | undefined): boolean {
  return !!r && (r.kind === "目标" || isProjectContainerRecord(r) || isMilestoneRecordLike(r))
}

/** 行动上级：关联首位若是里程碑/项目/目标则为上级；否则依次取首个里程碑、项目容器、目标关联。 */
export function actionParentKeyOf(r: Pick<SnapshotRecord, "links">, all: Record<string, SnapshotRecord>): string {
  const links = r.links || []
  if (links.length > 0 && isActionParentTarget(all[links[0]])) return links[0]
  for (const k of links) if (isMilestoneRecordLike(all[k])) return k
  for (const k of links) if (isProjectContainerRecord(all[k])) return k
  for (const k of links) if (all[k]?.kind === "目标") return k
  return ""
}

/** 记录自身的结构父链接键（用于树上溯与校验；目标为顶层不取父）。 */
export function structuralParentKeyOf(r: SnapshotRecord | undefined, all: Record<string, SnapshotRecord>): string {
  if (!r) return ""
  if (r.kind === "目标") return ""
  if (isMilestoneMarker(r.body)) {
    const pk = planParentOfBody(r.body) || fieldFallback(r.body, "- 上级：")
    return isPlanExactKey(pk) ? pk : ""
  }
  if (isPlanProjectMarker(r.body)) {
    const pk = planParentOfBody(r.body) || fieldFallback(r.body, "- 上级：")
    return isPlanExactKey(pk) ? pk : ""
  }
  if (r.kind !== "项目") return ""
  if (isPlanActionMarker(r.body)) return actionParentKeyOf(r, all)
  if (isAchievementRecord(r)) return ""
  for (const k of r.links || []) if (all[k]?.kind === "目标") return k
  return ""
}

export function classifyPlanRecord(r: SnapshotRecord | undefined, all: Record<string, SnapshotRecord> = {}): PlanItemInfo | null {
  if (!r) return null
  const base = {
    record: r, key: r.key, uid: r.uid, schedule: r.when || "", links: r.links,
  }
  if (r.kind === "目标") {
    if (isPlanGoalMarker(r.body)) {
      const d = parsePlanGoalBody(r.body)
      if (d) {
        return {
          ...base, type: "goal", typeLabel: "目标", title: d.title, status: d.status, rawStatus: d.status,
          progress: d.progress, note: d.note, result: d.result, condition: "", step: "", parentKey: "",
          valid: true, legacy: false, structured: true, invalidFormat: false,
        }
      }
      return {
        ...base, type: "goal", typeLabel: "目标", title: fieldFallback(r.body, "- 标题：") || "规划目标（格式无效）",
        status: "普通", progress: null, note: "", result: "", condition: "", step: "", parentKey: "",
        valid: false, legacy: false, structured: true, invalidFormat: true,
      }
    }
    return {
      ...base, type: "goal", typeLabel: "目标", title: firstLineOf(r.body), status: "普通", progress: null,
      note: "", result: "", condition: "", step: "", parentKey: "",
      valid: true, legacy: true, structured: false, invalidFormat: false,
    }
  }
  if (r.kind !== "项目") return null
  if (isAchievementRecord(r)) return null

  if (isMilestoneMarker(r.body)) {
    const d = parsePlanMilestoneBody(r.body)
    if (d) {
      return {
        ...base, type: "milestone", typeLabel: "里程碑", title: d.title, status: d.status, rawStatus: d.status,
        progress: d.progress, note: "", condition: d.condition, result: d.result, step: "",
        parentKey: d.parentKey === "-" ? "" : d.parentKey,
        valid: true, legacy: false, structured: true, invalidFormat: false,
      }
    }
    return {
      ...base, type: "milestone", typeLabel: "里程碑", title: fieldFallback(r.body, "- 标题：") || "里程碑（格式无效）",
      status: "普通", progress: null, note: "", condition: fieldFallback(r.body, "- 达成条件："),
      result: fieldFallback(r.body, "- 结果："), step: "", parentKey: "",
      valid: false, legacy: false, structured: true, invalidFormat: true,
    }
  }
  if (isPlanProjectMarker(r.body)) {
    const d = parsePlanProjectBody(r.body)
    if (d) {
      return {
        ...base, type: "project", typeLabel: "项目", title: d.title, status: d.status, rawStatus: d.status,
        progress: d.progress, note: d.note, result: d.result, condition: "", step: "",
        parentKey: d.parentKey === "-" ? "" : d.parentKey,
        valid: true, legacy: false, structured: true, invalidFormat: false,
      }
    }
    return {
      ...base, type: "project", typeLabel: "项目", title: fieldFallback(r.body, "- 标题：") || "规划项目（格式无效）",
      status: "普通", progress: null, note: fieldFallback(r.body, "- 说明："), result: fieldFallback(r.body, "- 结果："),
      condition: "", step: "", parentKey: "",
      valid: false, legacy: false, structured: true, invalidFormat: true,
    }
  }
  if (isPlanActionMarker(r.body)) {
    const a = parseActionBody(r.body)
    const pk = actionParentKeyOf(r, all)
    if (a) {
      return {
        ...base, type: "action", typeLabel: "行动", title: a.focus, status: a.status, rawStatus: a.status,
        progress: null, note: "", result: a.review, condition: "", step: a.next, parentKey: pk,
        valid: true, legacy: false, structured: true, invalidFormat: false,
      }
    }
    return {
      ...base, type: "action", typeLabel: "行动", title: fieldFallback(r.body, "- 重点：") || "行动（格式无效）",
      status: "普通", progress: null, note: "", result: fieldFallback(r.body, "- 回看："),
      condition: "", step: fieldFallback(r.body, "- 下一步："), parentKey: pk,
      valid: false, legacy: false, structured: true, invalidFormat: true,
    }
  }
  // 旧普通项目：只在关联里取首个目标作为查看用上级，不改动原正文或链接。
  const legacyPk = structuralParentKeyOf(r, all)
  return {
    ...base, type: "project", typeLabel: "项目", title: firstLineOf(r.body), status: "普通", progress: null,
    note: "", result: "", condition: "", step: "", parentKey: legacyPk,
    valid: true, legacy: true, structured: false, invalidFormat: false,
  }
}

function allowedStructuralParent(childType: PlanType, target: SnapshotRecord): boolean {
  if (childType === "project") return target.kind === "目标"
  if (childType === "milestone") return isProjectContainerRecord(target)
  if (childType === "action") return isActionParentTarget(target)
  return false
}

export function buildPlanIndex(rows: SnapshotRecord[], all: Record<string, SnapshotRecord> = {}): PlanIndex {
  const recMap: Record<string, SnapshotRecord> = all && Object.keys(all).length
    ? { ...all }
    : Object.fromEntries((rows || []).filter(Boolean).map(r => [r.key, r]))
  const latestByUid = new Map<string, SnapshotRecord>()
  for (const r of Object.values(recMap)) {
    if (!r) continue
    const cur = latestByUid.get(r.uid)
    if (!cur || r.version > cur.version || (r.version === cur.version && r.created > cur.created)) latestByUid.set(r.uid, r)
  }
  for (const r of rows || []) {
    if (!r) continue
    const cur = latestByUid.get(r.uid)
    if (!cur || r.version >= cur.version) {
      latestByUid.set(r.uid, r)
      if (!recMap[r.key]) recMap[r.key] = r
    }
  }

  const items: PlanItemInfo[] = []
  const byUid = new Map<string, PlanItemInfo>()
  for (const r of latestByUid.values()) {
    const info = classifyPlanRecord(r, recMap)
    if (info) {
      items.push(info)
      byUid.set(info.uid, info)
    }
  }
  items.sort((a, b) => (b.record.created || "").localeCompare(a.record.created || "") || a.key.localeCompare(b.key))

  const childrenByUid = new Map<string, PlanItemInfo[]>()
  const parentUidByItemUid = new Map<string, string>()
  for (const info of items) {
    parentUidByItemUid.set(info.uid, "")
    childrenByUid.set(info.uid, [])
  }
  for (const info of items) {
    if (!info.parentKey) continue
    const target = recMap[info.parentKey]
    if (!target || target.uid === info.uid || !allowedStructuralParent(info.type, target)) continue
    parentUidByItemUid.set(info.uid, target.uid)
    const list = childrenByUid.get(target.uid) || []
    list.push(info)
    childrenByUid.set(target.uid, list)
  }
  for (const list of childrenByUid.values()) {
    list.sort((a, b) => PLAN_TYPE_ORDER.indexOf(a.type) - PLAN_TYPE_ORDER.indexOf(b.type) || a.title.localeCompare(b.title))
  }
  return { all: recMap, items, byUid, latestByUid, childrenByUid, parentUidByItemUid }
}

export function parentLinkOf(info: PlanItemInfo, idx: PlanIndex): PlanParentLink | null {
  if (info.type === "goal" || !info.parentKey) return null
  const rec = idx.all[info.parentKey]
  const latest = rec ? idx.latestByUid.get(rec.uid) : undefined
  return {
    key: info.parentKey,
    record: rec,
    latestKey: latest?.key,
    stale: !!(latest && rec && latest.key !== rec.key),
    missing: !rec,
    isStructural: idx.parentUidByItemUid.get(info.uid) === (rec?.uid ?? "\u0000missing"),
  }
}

export interface PlanAncestorItem {
  key: string
  record?: SnapshotRecord
  info?: PlanItemInfo
  stale: boolean
  missing: boolean
}

/** 精确版本上级链：每一级都显示当时链接的精确版本，不自动替换为最新版；环安全。 */
export function ancestorsOf(info: PlanItemInfo, idx: PlanIndex): PlanAncestorItem[] {
  const out: PlanAncestorItem[] = []
  for (const node of exactAncestorChain(info.record, idx.all, idx.latestByUid)) {
    out.push({ key: node.key, record: node.record, info: node.record ? idx.byUid.get(node.record.uid) : undefined, stale: node.stale, missing: node.missing })
  }
  return out
}

/** 从任意精确版本（含历史版本）自身的上级链接逐层上溯，绝不借用该 uid 最新版的父关系替换。 */
export function exactAncestorChain(rec: SnapshotRecord, all: Record<string, SnapshotRecord>, latestByUid?: Map<string, SnapshotRecord>): Array<{
  key: string; record?: SnapshotRecord; latestKey?: string; stale: boolean; missing: boolean
}> {
  const latestMap = latestByUid || (() => {
    const m = new Map<string, SnapshotRecord>()
    for (const r of Object.values(all || {})) {
      const cur = m.get(r.uid)
      if (!cur || r.version > cur.version) m.set(r.uid, r)
    }
    return m
  })()
  const out: Array<{ key: string; record?: SnapshotRecord; latestKey?: string; stale: boolean; missing: boolean }> = []
  const seenKeys = new Set<string>([rec.key])
  let curKey = structuralParentKeyOf(rec, all)
  for (let i = 0; i < 64 && curKey; i++) {
    if (seenKeys.has(curKey)) break
    seenKeys.add(curKey)
    const target = all[curKey]
    if (!target) {
      out.push({ key: curKey, record: undefined, stale: false, missing: true })
      break
    }
    const latest = latestMap.get(target.uid)
    const latestKey = latest?.key
    out.push({ key: target.key, record: target, latestKey, stale: Boolean(latestKey && latestKey !== target.key), missing: false })
    curKey = structuralParentKeyOf(target, all)
  }
  return out
}

export function descendantsOf(uid: string, idx: PlanIndex): PlanItemInfo[] {
  const out: PlanItemInfo[] = []
  const seen = new Set<string>([uid])
  const queue = [uid]
  while (queue.length) {
    const cur = queue.shift()!
    for (const child of idx.childrenByUid.get(cur) || []) {
      if (seen.has(child.uid)) continue
      seen.add(child.uid)
      out.push(child)
      queue.push(child.uid)
    }
  }
  return out
}

export interface PlanProgressSummary {
  direct: { total: number; active: number; done: number; archived: number; legacy: number }
  actions: { total: number; done: number; active: number; archived: number; other: number }
}

/** 下级进展只按最新版下级状态计数；与本人手填的进度百分比分开显示，互不冒充。 */
export function progressSummaryOf(info: PlanItemInfo, idx: PlanIndex): PlanProgressSummary {
  const direct = idx.childrenByUid.get(info.uid) || []
  const bucket = (s: PlanStatusBucket) => direct.filter(d => d.status === s).length
  const descendants = descendantsOf(info.uid, idx).filter(d => d.type === "action")
  const aCount = (s: PlanStatusBucket) => descendants.filter(d => d.status === s).length
  return {
    direct: {
      total: direct.length,
      active: bucket("进行中"),
      done: bucket("已完成"),
      archived: bucket("已归档"),
      legacy: bucket("普通"),
    },
    actions: {
      total: descendants.length,
      done: aCount("已完成"),
      active: aCount("进行中"),
      archived: aCount("已归档"),
      other: aCount("普通"),
    },
  }
}

export function relatedLinksOf(r: Pick<SnapshotRecord, "links">, all: Record<string, SnapshotRecord>, latestKeys?: Map<string, string>) {
  const map = latestKeys || (() => {
    const m = new Map<string, SnapshotRecord>()
    for (const rec of Object.values(all || {})) {
      const cur = m.get(rec.uid)
      if (!cur || rec.version > cur.version) m.set(rec.uid, rec)
    }
    return new Map([...m.values()].map(rec => [rec.uid, rec.key]))
  })()
  return (r.links || []).map(key => {
    const record = all?.[key]
    const latestKey = record ? map.get(record.uid) : undefined
    return { key, record, latestKey, missing: !record, isLatest: !!latestKey && latestKey === key }
  })
}

export function newPlanForm(type: PlanType, overrides: Partial<PlanFormValues> = {}): PlanFormValues {
  return {
    type, title: "", status: "进行中", progress: 0, when: "", note: "", condition: "",
    result: "", step: "", parentKey: "", linkKeys: [], ...overrides,
  }
}

export function formFromRecord(info: PlanItemInfo): PlanFormValues {
  const r = info.record
  const parentKey = info.type === "goal" ? "" : info.parentKey
  const baseLinks = (r.links || []).filter(k => k !== parentKey)
  if (info.legacy) {
    return newPlanForm(info.type, {
      title: info.title === "（正文为空）" ? "" : info.title,
      status: "进行中",
      progress: 0,
      when: r.when || "",
      note: restBodyLines(r.body),
      parentKey: info.type === "project" ? parentKey : "",
      linkKeys: baseLinks,
    })
  }
  if (info.invalidFormat) {
    return newPlanForm(info.type, {
      title: info.title.includes("格式无效") ? "" : info.title,
      status: "进行中",
      progress: 0,
      when: r.when || "",
      note: fieldFallback(r.body, "- 说明："),
      condition: info.condition,
      result: info.result,
      step: info.step,
      parentKey: info.type === "goal" ? "" : parentKey,
      linkKeys: baseLinks,
    })
  }
  return newPlanForm(info.type, {
    title: info.title,
    status: info.rawStatus || (PLAN_STATUSES.includes(info.status as PlanStatus) ? info.status as PlanStatus : "进行中"),
    progress: info.progress ?? 0,
    when: r.when || "",
    note: info.note,
    condition: info.condition,
    result: info.result,
    step: info.step,
    parentKey,
    linkKeys: baseLinks,
  })
}

function parentChainHasCycle(selfUid: string | undefined, parentKey: string, all: Record<string, SnapshotRecord>): string {
  if (!parentKey) return ""
  const visited = new Set<string>()
  let key = parentKey
  for (let i = 0; i < 128; i++) {
    const rec = all[key]
    if (!rec) return ""
    if (selfUid && rec.uid === selfUid) return "上级关联会形成循环（指回本记录），已拒绝。"
    if (visited.has(rec.key)) return "上级关联链存在循环，已拒绝。"
    visited.add(rec.key)
    const next = structuralParentKeyOf(rec, all)
    if (!next || !all[next]) return ""
    key = next
  }
  return "上级层级超过 128 层上限，已拒绝。"
}

export function validatePlanForm(v: PlanFormValues, all: Record<string, SnapshotRecord>, selfUid?: string): string {
  try {
    if (!PLAN_STATUSES.includes(v.status)) return "状态只能是进行中、已完成或已归档。"
    cleanPlanWhenInput(v.when)
    if (v.parentKey) {
      if (!isPlanExactKey(v.parentKey)) return "上级必须是精确版本编号。"
      const target = all[v.parentKey]
      if (!target) return "上级指向的版本不在当前档案中，请重新选择。"
      if (selfUid && target.uid === selfUid) return "上级不能指向本记录自身。"
      if (v.type === "goal") return "规划目标为顶层条目，上级请留空；其他关系可勾选参考关联。"
      if (v.type === "project" && target.kind !== "目标") return "规划项目的上级必须是一条目标记录。"
      if (v.type === "milestone" && !isProjectContainerRecord(target)) return "里程碑的上级必须是普通项目或规划项目（不能是里程碑、行动或成果整理）。"
      if (v.type === "action" && !isActionParentTarget(target)) return "行动的上级须为里程碑、项目或目标记录。"
      const cyc = parentChainHasCycle(selfUid, v.parentKey, all)
      if (cyc) return cyc
    }
    const linkKeys = v.parentKey && v.type !== "goal" ? [v.parentKey, ...v.linkKeys] : [...v.linkKeys]
    const dedup = [...new Set(linkKeys)]
    if (dedup.length > 256) return "关联记录最多 256 条。"
    for (const k of dedup) {
      if (!isPlanExactKey(k) || !all[k]) return `关联版本 ${k} 不在当前档案中。`
      if (selfUid && all[k].uid === selfUid) return "关联不能指向本记录自身。"
    }
    if (v.type === "goal") {
      formatPlanGoalBody({ title: v.title, status: v.status, progress: v.progress, note: v.note, result: v.result })
    } else if (v.type === "project") {
      formatPlanProjectBody({ title: v.title, status: v.status, progress: v.progress, parentKey: v.parentKey || "-", note: v.note, result: v.result })
    } else if (v.type === "milestone") {
      formatPlanMilestoneBody({ title: v.title, status: v.status, progress: v.progress, condition: v.condition, result: v.result, parentKey: v.parentKey || "-" })
    } else if (v.type === "action") {
      formatPlanActionBody({ focus: v.title, next: v.step, status: v.status, review: v.result })
    } else {
      return "请选择规划类型。"
    }
    return ""
  } catch (e) {
    return e instanceof Error ? e.message : "内容校验失败。"
  }
}

/** 表单勾选合并：保留原有已选链接的相对顺序，新勾选的链接追加在后；防止 DOM 排序悄悄改变行动上级。 */
export function mergeSelectedLinksPreserveOrder(originalLinks: readonly string[] | undefined, checkedValues: Iterable<string>): string[] {
  const checkedSet = new Set<string>(checkedValues)
  const out: string[] = []
  const seen = new Set<string>()
  for (const k of originalLinks || []) {
    if (!checkedSet.has(k) || seen.has(k)) continue
    seen.add(k)
    out.push(k)
  }
  for (const k of checkedSet) {
    if (seen.has(k)) continue
    seen.add(k)
    out.push(k)
  }
  return out
}

function syntheticRecordForBatchItem(item: PlanSaveItemInput): SnapshotRecord {
  return {
    uid: item.uid, version: 1, key: `${item.uid}.1`, kind: item.kind,
    created: "2099-01-01T00:00:00+00:00", when: item.when || "", state: item.state || "",
    links: item.links || [], body: item.body || "", review: false,
  }
}

/** 预览视图（档案已有精确版本 + 本批待建 <uid>.1 记录）的查询表，供按重开同语义推导批内链接目标。 */
export function batchPreviewAllMap(batchItems: PlanSaveItemInput[], all: Record<string, SnapshotRecord>): Record<string, SnapshotRecord> {
  const map: Record<string, SnapshotRecord> = { ...(all || {}) }
  for (const item of batchItems || []) map[`${item.uid}.1`] = syntheticRecordForBatchItem(item)
  return map
}

/** 按档案重开后的同一 structuralParentKeyOf 规则计算批次项的实际结构上级键（行动取首位父类型链接等规则）。 */
export function effectiveParentKeyForBatchItem(
  item: PlanSaveItemInput,
  batchItems: PlanSaveItemInput[],
  all: Record<string, SnapshotRecord>,
): string {
  if (item.kind === "目标") return ""
  const viewAll = batchPreviewAllMap(batchItems, all)
  return structuralParentKeyOf(syntheticRecordForBatchItem(item), viewAll)
}
export function buildPlanSaveValues(
  v: PlanFormValues,
  all: Record<string, SnapshotRecord>,
  selfUid?: string,
): { ok: true; values: SaveValues } | { ok: false; error: string } {
  const err = validatePlanForm(v, all, selfUid)
  if (err) return { ok: false, error: err }
  let body = ""
  if (v.type === "goal") {
    body = formatPlanGoalBody({ title: v.title, status: v.status, progress: v.progress, note: v.note, result: v.result })
  } else if (v.type === "project") {
    body = formatPlanProjectBody({ title: v.title, status: v.status, progress: v.progress, parentKey: v.parentKey || "-", note: v.note, result: v.result })
  } else if (v.type === "milestone") {
    body = formatPlanMilestoneBody({ title: v.title, status: v.status, progress: v.progress, condition: v.condition, result: v.result, parentKey: v.parentKey || "-" })
  } else {
    body = formatPlanActionBody({ focus: v.title, next: v.step, status: v.status, review: v.result })
  }
  const links: string[] = []
  const ordered = v.parentKey && v.type !== "goal" ? [v.parentKey, ...v.linkKeys] : [...v.linkKeys]
  for (const k of ordered) if (!links.includes(k)) links.push(k)
  return {
    ok: true,
    values: { kind: v.type === "goal" ? "目标" : "项目", when: cleanPlanWhenInput(v.when), state: "", body, links },
  }
}

export type PlanLifecycleAction = "complete" | "reopen" | "archive" | "restore"

export function transitionPlanForm(v: PlanFormValues, action: PlanLifecycleAction): PlanFormValues {
  if (action === "complete") return { ...v, status: "已完成", progress: 100 }
  if (action === "archive") return { ...v, status: "已归档" }
  // reopen / restore：回到进行中，100% 进度归零，结果/回看文字保留。
  return { ...v, status: "进行中", progress: v.progress === 100 ? 0 : v.progress }
}

export function parentCandidatesFor(type: PlanType, idx: PlanIndex, selfUid?: string): PlanItemInfo[] {
  const desc = new Set(selfUid ? descendantsOf(selfUid, idx).map(d => d.uid) : [])
  if (selfUid) desc.add(selfUid)
  const latestItems: PlanItemInfo[] = []
  for (const rec of idx.latestByUid.values()) {
    const info = classifyPlanRecord(rec, idx.all)
    if (info) latestItems.push(info)
  }
  return latestItems.filter(info => {
    if (desc.has(info.uid)) return false
    if (type === "project") return info.type === "goal"
    if (type === "milestone") return isProjectContainerRecord(info.record)
    if (type === "action") return isActionParentTarget(info.record)
    return false
  })
}

export function planMatchesFilter(info: PlanItemInfo, filter: PlanFilter): boolean {
  if (filter.type !== "全部" && info.type !== filter.type) return false
  if (filter.status !== "全部" && info.status !== filter.status) return false
  const terms = (filter.query || "").trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length) return true
  const text = info.invalidFormat
    ? [info.title, info.record.body, info.record.key].join("\n").toLowerCase()
    : [info.title, info.typeLabel, info.status, info.schedule, info.note, info.condition, info.result, info.step, info.record.key].join("\n").toLowerCase()
  return terms.every(t => text.includes(t))
}

/** 当前筛选结果里的树行：父节点也在筛选结果中时不重复列根，由缩进层级展开。 */
export function planTreeRoots(filtered: PlanItemInfo[], idx: PlanIndex): PlanItemInfo[] {
  const set = new Set(filtered.map(i => i.uid))
  return filtered.filter(i => {
    const p = idx.parentUidByItemUid.get(i.uid) || ""
    return !p || !set.has(p)
  })
}

export function depthInTree(info: PlanItemInfo, idx: PlanIndex): number {
  let depth = 0
  let cur: PlanItemInfo | undefined = info
  const seen = new Set<string>([info.uid])
  while (cur) {
    const p = idx.parentUidByItemUid.get(cur.uid) || ""
    if (!p || seen.has(p)) break
    seen.add(p)
    const parentInfo = idx.byUid.get(p)
    if (!parentInfo) break
    depth++
    cur = parentInfo
  }
  return depth
}
