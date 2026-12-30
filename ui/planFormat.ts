// Pure plan body format shared by UI and tests, structurally mirroring core/plan.blood.
// No UI imports so todayModel/shellNav can import marker predicates without cycles.

export const PLAN_GOAL_HEADER = "【MyLifeOS 规划目标 v1】"
export const PLAN_PROJECT_HEADER = "【MyLifeOS 规划项目 v1】"
export const MILESTONE_HEADER = "【MyLifeOS 里程碑 v1】"
export const PLAN_ACTION_HEADER = "【MyLifeOS 今日行动 v1】"

export const PLAN_STATUSES = ["进行中", "已完成", "已归档"] as const
export type PlanStatus = (typeof PLAN_STATUSES)[number]

export const MAX_PLAN_TITLE_BYTES = 512
export const MAX_PLAN_FIELD_BYTES = 4096
export const MAX_PLAN_WHEN_BYTES = 1024
export const MAX_PLAN_LINKS = 256

export type PlanGoalBody = {
  title: string
  status: PlanStatus
  progress: number
  note: string
  result: string
}

export type PlanProjectBody = {
  title: string
  status: PlanStatus
  progress: number
  parentKey: string
  note: string
  result: string
}

export type PlanMilestoneBody = {
  title: string
  status: PlanStatus
  progress: number
  condition: string
  result: string
  parentKey: string
}

export type PlanActionBody = {
  focus: string
  next: string
  status: PlanStatus
  review: string
}

const PREFIX = {
  title: "- 标题：",
  status: "- 状态：",
  progress: "- 进度：",
  parent: "- 上级：",
  note: "- 说明：",
  result: "- 结果：",
  condition: "- 达成条件：",
  focus: "- 重点：",
  next: "- 下一步：",
  review: "- 回看：",
} as const

export function planUtf8Bytes(value: string): number {
  return new TextEncoder().encode(value || "").length
}

export function isPlanUid(value: string): boolean {
  return /^[0-9a-f]{16}$/.test(value || "")
}

export function isPlanExactKey(value: string): boolean {
  if (!/^[0-9a-f]{16}\.[1-9][0-9]*$/.test(value || "")) return false
  const v = value.slice(17)
  return v.length < 20 || (v.length === 20 && v <= "18446744073709551615")
}

export function hasPlanHeader(body: string, header: string): boolean {
  const b = body || ""
  if (!b.startsWith(header)) return false
  if (b.length === header.length) return true
  const next = b.charCodeAt(header.length)
  return next === 10 || next === 13
}

export function isPlanGoalMarker(body: string): boolean {
  return hasPlanHeader(body, PLAN_GOAL_HEADER)
}

export function isPlanProjectMarker(body: string): boolean {
  return hasPlanHeader(body, PLAN_PROJECT_HEADER)
}

export function isMilestoneMarker(body: string): boolean {
  return hasPlanHeader(body, MILESTONE_HEADER)
}

export function isPlanActionMarker(body: string): boolean {
  return hasPlanHeader(body, PLAN_ACTION_HEADER)
}

export function isPlanStatus(value: string): value is PlanStatus {
  return (PLAN_STATUSES as readonly string[]).includes(value)
}

function hasNul(value: string): boolean {
  return value.includes("\u0000")
}

export function cleanPlanField(label: string, raw: string, maxBytes: number, allowEmpty: boolean): string {
  const text = raw ?? ""
  if (text.includes("\n") || text.includes("\r") || hasNul(text)) {
    throw new Error(`${label} 只能填写单行文字，不能换行或包含 NUL。`)
  }
  const v = text.trim()
  if (!allowEmpty && v.length === 0) throw new Error(`${label} 不能为空。`)
  if (planUtf8Bytes(v) > maxBytes) throw new Error(`${label} 过长（上限 ${maxBytes} 字节）。`)
  return v
}

function cleanProgress(progress: number): number {
  if (!Number.isInteger(progress) || progress < 0 || progress > 100) {
    throw new Error("进度须为 0 至 100 的整数。")
  }
  return progress
}

function cleanParent(parentKey: string | undefined): string {
  const pk = !parentKey || parentKey === "-" ? "-" : parentKey
  if (pk !== "-" && !isPlanExactKey(pk)) throw new Error("上级必须是精确版本编号或「-」。")
  return pk
}

/** 用户输入的时间安排：去掉首尾空白后返回单行文本；长度/换行/NUL 非法时抛错。 */
export function cleanPlanWhenInput(when: string): string {
  return cleanPlanField("时间安排", when || "", MAX_PLAN_WHEN_BYTES, true)
}

/** 与 Blood validate_plan_when 一致：已存储值必须首尾无空白且不超过 1024 字节。 */
export function validatePlanWhenStrict(when: string): string {
  const text = when || ""
  if (text.includes("\n") || text.includes("\r") || hasNul(text)) return "时间安排只能填写单行文字，不能换行或包含 NUL。"
  if (text.trim() !== text) return "时间安排首尾不能有多余空白。"
  if (planUtf8Bytes(text) > MAX_PLAN_WHEN_BYTES) return `时间安排过长（上限 ${MAX_PLAN_WHEN_BYTES} 字节）。`
  return ""
}

export function formatPlanGoalBody(d: PlanGoalBody): string {
  const title = cleanPlanField("标题", d.title, MAX_PLAN_TITLE_BYTES, false)
  if (!isPlanStatus(d.status)) throw new Error("目标状态只能是进行中、已完成或已归档。")
  const progress = cleanProgress(d.progress)
  const note = cleanPlanField("说明", d.note || "", MAX_PLAN_FIELD_BYTES, true)
  const result = cleanPlanField("结果", d.result || "", MAX_PLAN_FIELD_BYTES, true)
  return [PLAN_GOAL_HEADER, PREFIX.title + title, PREFIX.status + d.status, PREFIX.progress + progress, PREFIX.note + note, PREFIX.result + result].join("\n")
}

export function formatPlanProjectBody(d: PlanProjectBody): string {
  const title = cleanPlanField("标题", d.title, MAX_PLAN_TITLE_BYTES, false)
  if (!isPlanStatus(d.status)) throw new Error("项目状态只能是进行中、已完成或已归档。")
  const progress = cleanProgress(d.progress)
  const pk = cleanParent(d.parentKey)
  const note = cleanPlanField("说明", d.note || "", MAX_PLAN_FIELD_BYTES, true)
  const result = cleanPlanField("结果", d.result || "", MAX_PLAN_FIELD_BYTES, true)
  return [PLAN_PROJECT_HEADER, PREFIX.title + title, PREFIX.status + d.status, PREFIX.progress + progress, PREFIX.parent + pk, PREFIX.note + note, PREFIX.result + result].join("\n")
}

export function formatPlanMilestoneBody(d: PlanMilestoneBody): string {
  const title = cleanPlanField("标题", d.title, MAX_PLAN_TITLE_BYTES, false)
  if (!isPlanStatus(d.status)) throw new Error("里程碑状态只能是进行中、已完成或已归档。")
  const progress = cleanProgress(d.progress)
  const condition = cleanPlanField("达成条件", d.condition, MAX_PLAN_FIELD_BYTES, false)
  const result = cleanPlanField("结果", d.result || "", MAX_PLAN_FIELD_BYTES, true)
  if (d.status === "已完成" && result.length === 0) throw new Error("里程碑标记为已完成时必须填写实际结果。")
  const pk = cleanParent(d.parentKey)
  return [MILESTONE_HEADER, PREFIX.title + title, PREFIX.status + d.status, PREFIX.progress + progress, PREFIX.condition + condition, PREFIX.result + result, PREFIX.parent + pk].join("\n")
}

export function formatPlanActionBody(d: PlanActionBody): string {
  const focus = cleanPlanField("重点", d.focus, MAX_PLAN_FIELD_BYTES, false)
  const next = cleanPlanField("下一步", d.next, MAX_PLAN_FIELD_BYTES, false)
  if (!isPlanStatus(d.status)) throw new Error("行动状态只能是进行中、已完成或已归档。")
  const review = cleanPlanField("回看", d.review || "", MAX_PLAN_FIELD_BYTES, true)
  return [PLAN_ACTION_HEADER, PREFIX.focus + focus, PREFIX.next + next, PREFIX.status + d.status, PREFIX.review + review].join("\n")
}

function exactPlanLines(body: string, count: number): string[] | null {
  const raw = (body || "").replace(/\r\n?/g, "\n").split("\n")
  if (raw.length < count) return null
  const out: string[] = []
  for (let i = 0; i < count; i++) {
    if (!raw[i].trim()) return null
    out.push(raw[i])
  }
  for (let j = count; j < raw.length; j++) if (raw[j].length !== 0) return null
  return out
}

function fieldOpt(line: string, prefix: string, maxBytes: number, allowEmpty: boolean): string | null {
  if (!line.startsWith(prefix)) return null
  const raw = line.slice(prefix.length)
  try {
    const v = cleanPlanField("字段", raw, maxBytes, allowEmpty)
    return v === raw ? v : null
  } catch {
    return null
  }
}

function statusOpt(line: string): PlanStatus | null {
  const v = fieldOpt(line, PREFIX.status, 16, false)
  return v && isPlanStatus(v) ? v : null
}

function progressOpt(line: string): number | null {
  if (!line.startsWith(PREFIX.progress)) return null
  const raw = line.slice(PREFIX.progress.length)
  if (!/^(0|[1-9][0-9]*)$/.test(raw)) return null
  const n = Number(raw)
  return Number.isSafeInteger(n) && n <= 100 ? n : null
}

function parentOpt(line: string): string | null {
  if (!line.startsWith(PREFIX.parent)) return null
  const raw = line.slice(PREFIX.parent.length)
  return raw === "-" || isPlanExactKey(raw) ? raw : null
}

function canonicalMatches<T>(draft: T, lines: string[], format: (d: T) => string): T | null {
  try {
    return format(draft) === lines.join("\n") ? draft : null
  } catch {
    return null
  }
}

export function parsePlanGoalBody(body: string): PlanGoalBody | null {
  if (!isPlanGoalMarker(body)) return null
  const lines = exactPlanLines(body, 6)
  if (!lines || lines[0] !== PLAN_GOAL_HEADER) return null
  const title = fieldOpt(lines[1], PREFIX.title, MAX_PLAN_TITLE_BYTES, false)
  const status = statusOpt(lines[2])
  const progress = progressOpt(lines[3])
  const note = fieldOpt(lines[4], PREFIX.note, MAX_PLAN_FIELD_BYTES, true)
  const result = fieldOpt(lines[5], PREFIX.result, MAX_PLAN_FIELD_BYTES, true)
  if (title === null || !status || progress === null || note === null || result === null) return null
  return canonicalMatches({ title, status, progress, note, result }, lines, formatPlanGoalBody)
}

export function parsePlanProjectBody(body: string): PlanProjectBody | null {
  if (!isPlanProjectMarker(body)) return null
  const lines = exactPlanLines(body, 7)
  if (!lines || lines[0] !== PLAN_PROJECT_HEADER) return null
  const title = fieldOpt(lines[1], PREFIX.title, MAX_PLAN_TITLE_BYTES, false)
  const status = statusOpt(lines[2])
  const progress = progressOpt(lines[3])
  const parentKey = parentOpt(lines[4])
  const note = fieldOpt(lines[5], PREFIX.note, MAX_PLAN_FIELD_BYTES, true)
  const result = fieldOpt(lines[6], PREFIX.result, MAX_PLAN_FIELD_BYTES, true)
  if (title === null || !status || progress === null || parentKey === null || note === null || result === null) return null
  return canonicalMatches({ title, status, progress, parentKey, note, result }, lines, formatPlanProjectBody)
}

export function parsePlanMilestoneBody(body: string): PlanMilestoneBody | null {
  if (!isMilestoneMarker(body)) return null
  const lines = exactPlanLines(body, 7)
  if (!lines || lines[0] !== MILESTONE_HEADER) return null
  const title = fieldOpt(lines[1], PREFIX.title, MAX_PLAN_TITLE_BYTES, false)
  const status = statusOpt(lines[2])
  const progress = progressOpt(lines[3])
  const condition = fieldOpt(lines[4], PREFIX.condition, MAX_PLAN_FIELD_BYTES, false)
  const result = fieldOpt(lines[5], PREFIX.result, MAX_PLAN_FIELD_BYTES, true)
  const parentKey = parentOpt(lines[6])
  if (title === null || !status || progress === null || condition === null || result === null || parentKey === null) return null
  return canonicalMatches({ title, status, progress, condition, result, parentKey }, lines, formatPlanMilestoneBody)
}

export function parsePlanActionBody(body: string): PlanActionBody | null {
  if (!isPlanActionMarker(body)) return null
  const lines = exactPlanLines(body, 5)
  if (!lines || lines[0] !== PLAN_ACTION_HEADER) return null
  const focus = fieldOpt(lines[1], PREFIX.focus, MAX_PLAN_FIELD_BYTES, false)
  const next = fieldOpt(lines[2], PREFIX.next, MAX_PLAN_FIELD_BYTES, false)
  const status = statusOpt(lines[3])
  const review = fieldOpt(lines[4], PREFIX.review, MAX_PLAN_FIELD_BYTES, true)
  if (focus === null || next === null || !status || review === null) return null
  return canonicalMatches({ focus, next, status, review }, lines, formatPlanActionBody)
}

export function planParentOfBody(body: string): string {
  const m = parsePlanMilestoneBody(body)
  if (m) return m.parentKey === "-" ? "" : m.parentKey
  const p = parsePlanProjectBody(body)
  if (p) return p.parentKey === "-" ? "" : p.parentKey
  return ""
}

function fieldLineValue(body: string, prefix: string): string {
  for (const raw of (body || "").replace(/\r\n?/g, "\n").split("\n")) {
    if (raw.startsWith(prefix)) {
      const v = raw.slice(prefix.length).trim()
      if (v) return v
    }
  }
  return ""
}

export function planDisplayTitle(r: { kind: string; body: string }): string | null {
  if (!r) return null
  if (r.kind === "目标" && isPlanGoalMarker(r.body)) {
    return parsePlanGoalBody(r.body)?.title || fieldLineValue(r.body, PREFIX.title) || "规划目标（格式无效）"
  }
  if (r.kind === "项目" && isPlanProjectMarker(r.body)) {
    return parsePlanProjectBody(r.body)?.title || fieldLineValue(r.body, PREFIX.title) || "规划项目（格式无效）"
  }
  if (r.kind === "项目" && isMilestoneMarker(r.body)) {
    return parsePlanMilestoneBody(r.body)?.title || fieldLineValue(r.body, PREFIX.title) || "里程碑（格式无效）"
  }
  return null
}

/** 规划条目的类型展示标签（里程碑独立，不标成项目）。 */
export function planKindLabel(r: { kind: string; body: string }): string | null {
  if (!r) return null
  if (r.kind === "目标" && isPlanGoalMarker(r.body)) return "目标"
  if (r.kind === "项目" && isMilestoneMarker(r.body)) return "里程碑"
  if (r.kind === "项目" && isPlanProjectMarker(r.body)) return "规划项目"
  return null
}
/** 规划结构化条目的可搜索语义文本：不含格式头、字段前缀或链接键元数据；格式损坏时回退原文便于修复检索。 */
export function planSearchBody(r: { kind: string; body: string }): string | null {
  if (!r) return null
  if (r.kind === "目标" && isPlanGoalMarker(r.body)) {
    const d = parsePlanGoalBody(r.body)
    if (!d) return r.body
    return [planKindLabel(r)!, d.title, d.status, d.note, d.result].filter(Boolean).join("\n")
  }
  if (r.kind === "项目" && isPlanProjectMarker(r.body)) {
    const d = parsePlanProjectBody(r.body)
    if (!d) return r.body
    return [planKindLabel(r)!, d.title, d.status, d.note, d.result].filter(Boolean).join("\n")
  }
  if (r.kind === "项目" && isMilestoneMarker(r.body)) {
    const d = parsePlanMilestoneBody(r.body)
    if (!d) return r.body
    return [planKindLabel(r)!, d.title, d.status, d.condition, d.result].filter(Boolean).join("\n")
  }
  return null
}
