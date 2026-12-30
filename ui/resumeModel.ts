import type { ResumeDraftInput, ResumeDraftItemInput, SnapshotRecord } from "./bridge"
import { canDiscardUnsaved, isAchievementBodyText, inlineText, isExactKey, isJobJdBody, type JobJdDraft, type RequirementMatch } from "./jobMatchModel"

export const RESUME_HEADER = "【MyLifeOS 简历草稿 v1】"
export const MAX_RESUME_ITEMS = 128
export const MAX_RESUME_TITLE_BYTES = 512
export const MAX_RESUME_TARGET_BYTES = 1024
export const MAX_RESUME_REQ_BYTES = 1024
export const MAX_RESUME_TEXT_BYTES = 8192
export const MAX_RESUME_NOTE_BYTES = 8192
export const MAX_RESUME_LINKS = 256

const P_TITLE = "- 简历标题："
const P_TARGET = "- 目标岗位："
const P_SOURCE = "- 来源岗位："
const P_REQ = "- 要求："
const P_TEXT = "- 条目："
const P_NOTE = "- 备注："
const P_CHECK = "- 核对："
const P_LINKS = "- 依据："

const encoder = new TextEncoder()
const byteLen = (s: string) => encoder.encode(s).length

export function isResumeBody(body: string): boolean {
  if (!body.startsWith(RESUME_HEADER)) return false
  if (body.length === RESUME_HEADER.length) return true
  const ch = body.charAt(RESUME_HEADER.length)
  return ch === "\n" || ch === "\r"
}

export function isResumeRecord(r: Pick<SnapshotRecord, "kind" | "body"> | undefined): boolean {
  return !!r && r.kind === "求职" && isResumeBody(r.body)
}

/** 普通求职记录：排除岗位 JD 与简历草稿，防止草稿私人备注混入 JD 拆解。 */
export function isPlainJobRecord(r: Pick<SnapshotRecord, "kind" | "body"> | undefined): boolean {
  return !!r && r.kind === "求职" && !isJobJdBody(r.body) && !isResumeBody(r.body)
}

/** 简历工作台跳转精确详情：目标存在且经 guardedLeave 放行时先 onClose 再 select；取消、busy 或目标不存在时两者均不调用。 */
export function runResumeDetailNav(
  key: string,
  targetExists: boolean,
  busy: boolean,
  dirty: boolean,
  confirmDiscard: () => boolean,
  onClose: () => void,
  select: (key: string) => void,
): void {
  if (!targetExists) return
  if (!canDiscardUnsaved(busy, dirty, confirmDiscard)) return
  onClose()
  select(key)
}

/** 目标岗位下拉取值：优先用户手动选择的下拉项；否则按当前草稿来源 JD 编号对齐（重开草稿后自动同步）。 */
export function targetJdDropdownKey(sourceKey: string, jds: ReadonlyArray<{ key: string; uid: string }>, overrideKey?: string | null): string {
  if (overrideKey && jds.some(j => j.key === overrideKey)) return overrideKey
  const uid = (sourceKey || "").slice(0, 16)
  return jds.find(j => j.uid === uid)?.key ?? ""
}

function cleanField(label: string, raw: string, maxBytes: number, allowEmpty: boolean, replaceNl: boolean): string {
  if (!replaceNl && (raw.includes("\n") || raw.includes("\r"))) throw new Error(`${label} 只能填写一行。`)
  if (raw.includes("\0")) throw new Error(`${label} 不能包含 NUL 字符。`)
  const v = replaceNl ? inlineText(raw) : raw.trim()
  if (!allowEmpty && !v) throw new Error(`${label} 不能为空。`)
  if (byteLen(v) > maxBytes) throw new Error(`${label} 过长（上限 ${maxBytes} 字节）。`)
  return v
}

function tryField(label: string, raw: string, maxBytes: number, allowEmpty: boolean): string | null {
  try { return cleanField(label, raw, maxBytes, allowEmpty, false) } catch { return null }
}

const cleanKeys = (keys: string[]) => Array.from(new Set(keys || []))

export function resumeLinks(draft: ResumeDraftInput): string[] {
  const out: string[] = []
  for (const item of draft.items || []) {
    for (const k of item.links || []) if (!out.includes(k)) out.push(k)
  }
  return out
}

export function formatResumeBody(draft: ResumeDraftInput): string {
  const title = cleanField("简历标题", draft.title, MAX_RESUME_TITLE_BYTES, false, true)
  const target = cleanField("目标岗位", draft.target_title || "", MAX_RESUME_TARGET_BYTES, true, true)
  const source = (draft.source_key || "").trim()
  if (source && !isExactKey(source)) throw new Error("来源岗位编号须为空或规范的精确版本编号。")
  const items = draft.items || []
  if (!items.length || items.length > MAX_RESUME_ITEMS) throw new Error("简历条目数量须为 1 至 128 条。")
  const allKeys = resumeLinks(draft)
  if (allKeys.length > MAX_RESUME_LINKS || allKeys.some(k => !isExactKey(k))) throw new Error("关联依据编号格式无效或总数超过 256 条上限。")

  const lines = [RESUME_HEADER, P_TITLE + title, P_TARGET + target, P_SOURCE + source]
  for (const item of items) {
    const req = cleanField("对应要求", item.requirement || "", MAX_RESUME_REQ_BYTES, true, true)
    const text = cleanField("条目正文", item.text || "", MAX_RESUME_TEXT_BYTES, true, true)
    const note = cleanField("内部备注", item.note || "", MAX_RESUME_NOTE_BYTES, true, true)
    const keys = cleanKeys(item.links)
    lines.push(P_REQ + req, P_TEXT + text, P_NOTE + note, P_CHECK + (item.confirmed ? "已核对" : "未核对"), P_LINKS + (keys.length ? keys.join(" ") : "-"))
  }
  return lines.join("\n")
}

export function parseResumeBody(body: string): ResumeDraftInput | null {
  if (!isResumeBody(body)) return null
  const nonEmpty = (body || "").replace(/\r\n?/g, "\n").split("\n").filter(l => l.trim().length > 0)
  if (nonEmpty.length < 9 || nonEmpty[0] !== RESUME_HEADER) return null
  if (!nonEmpty[1].startsWith(P_TITLE) || !nonEmpty[2].startsWith(P_TARGET) || !nonEmpty[3].startsWith(P_SOURCE)) return null
  const title = tryField("简历标题", nonEmpty[1].slice(P_TITLE.length), MAX_RESUME_TITLE_BYTES, false)
  if (!title) return null
  const target = tryField("目标岗位", nonEmpty[2].slice(P_TARGET.length), MAX_RESUME_TARGET_BYTES, true)
  if (target === null) return null
  const source = tryField("来源岗位", nonEmpty[3].slice(P_SOURCE.length), 64, true)
  if (source === null || (source && !isExactKey(source))) return null

  const rest = nonEmpty.length - 4
  if (rest % 5 !== 0) return null
  const groups = rest / 5
  if (groups < 1 || groups > MAX_RESUME_ITEMS) return null
  const items: ResumeDraftItemInput[] = []
  for (let g = 0; g < groups; g++) {
    const b = 4 + g * 5
    const l = nonEmpty.slice(b, b + 5)
    if (!l[0].startsWith(P_REQ) || !l[1].startsWith(P_TEXT) || !l[2].startsWith(P_NOTE) || !l[3].startsWith(P_CHECK) || !l[4].startsWith(P_LINKS)) return null
    const req = tryField("对应要求", l[0].slice(P_REQ.length), MAX_RESUME_REQ_BYTES, true)
    const text = tryField("条目正文", l[1].slice(P_TEXT.length), MAX_RESUME_TEXT_BYTES, true)
    const note = tryField("内部备注", l[2].slice(P_NOTE.length), MAX_RESUME_NOTE_BYTES, true)
    if (req === null || text === null || note === null) return null
    const cv = l[3].slice(P_CHECK.length).trim()
    if (cv !== "已核对" && cv !== "未核对") return null
    const rawKeys = l[4].slice(P_LINKS.length).trim()
    const links: string[] = []
    if (rawKeys !== "-") {
      if (!rawKeys) return null
      for (const tok of rawKeys.split(" ")) {
        const t = tok.trim()
        if (!t) continue
        if (!isExactKey(t)) return null
        if (!links.includes(t)) links.push(t)
      }
    }
    if (links.length > MAX_RESUME_LINKS) return null
    items.push({ requirement: req, text, note, confirmed: cv === "已核对", links })
  }
  return { title, target_title: target, source_key: source, items }
}

export function structuredResumeTitle(r: Pick<SnapshotRecord, "kind" | "body"> | undefined): string | null {
  if (!isResumeRecord(r)) return null
  const d = parseResumeBody(r.body!)
  return d ? `${d.title}（简历草稿）` : null
}

function updateItem(draft: ResumeDraftInput, index: number, fn: (it: ResumeDraftItemInput) => ResumeDraftItemInput): ResumeDraftInput {
  return { ...draft, items: draft.items.map((it, i) => (i === index ? fn(it) : it)) }
}

/** 编辑对外正文后必须重新核对（自动重置本人确认）。 */
export const editResumeItemText = (draft: ResumeDraftInput, index: number, text: string) =>
  updateItem(draft, index, it => ({ ...it, text, confirmed: false }))

/** 私人备注只存内部字段，不进入导出文本；编辑备注不影响对外条目核对。 */
export const editResumeItemNote = (draft: ResumeDraftInput, index: number, note: string) =>
  updateItem(draft, index, it => ({ ...it, note }))

export const editResumeItemRequirement = (draft: ResumeDraftInput, index: number, requirement: string) =>
  updateItem(draft, index, it => ({ ...it, requirement }))

export const setResumeItemConfirmed = (draft: ResumeDraftInput, index: number, confirmed: boolean) =>
  updateItem(draft, index, it => ({ ...it, confirmed }))

export const setResumeItemLinks = (draft: ResumeDraftInput, index: number, links: string[]) =>
  updateItem(draft, index, it => ({ ...it, links: cleanKeys(links), confirmed: false }))

export const switchResumeItemLink = (draft: ResumeDraftInput, index: number, fromKey: string, toKey: string) =>
  updateItem(draft, index, it => ({ ...it, links: cleanKeys(it.links.map(k => (k === fromKey ? toKey : k))), confirmed: false }))

export function moveResumeItem(draft: ResumeDraftInput, index: number, delta: number): ResumeDraftInput {
  const next = index + delta
  if (index < 0 || index >= draft.items.length || next < 0 || next >= draft.items.length) return draft
  const items = [...draft.items]
  const tmp = items[index]
  items[index] = items[next]
  items[next] = tmp
  return { ...draft, items }
}

export const addResumeItem = (draft: ResumeDraftInput, item?: Partial<ResumeDraftItemInput>) =>
  draft.items.length >= MAX_RESUME_ITEMS ? draft : {
    ...draft,
    items: [...draft.items, { requirement: "", text: "", note: "", confirmed: false, links: [], ...item }],
  }

export const removeResumeItem = (draft: ResumeDraftInput, index: number) =>
  ({ ...draft, items: draft.items.filter((_, i) => i !== index) })

/** 从岗位匹配结果生成定制草稿初稿：仅在该项要求为「已支持」时取已核对成果的本人填写草稿；待核实/缺少证据正文留空但保留精确版本链接，绝不从原文或要求文字编造成果；条目默认待本人核对。 */
export function buildResumeSeedFromMatch(jdKey: string, jdDraft: JobJdDraft, matches: RequirementMatch[], all: Record<string, SnapshotRecord>): ResumeDraftInput {
  const isAllowedLinkKey = (k: string) => {
    const r = all[k]
    return !!r && (r.kind === "经历" || (r.kind === "项目" && isAchievementBodyText(r.body)))
  }
  const items: ResumeDraftItemInput[] = matches.map(m => {
    const linkedAch = m.status === "已支持" ? m.linkedEvidence.find(e => e.usable && e.achievement)?.achievement : undefined
    const baseKeys = m.keys.filter(isAllowedLinkKey)
    if (linkedAch) {
      const srcExp = linkedAch.links.filter(k => all[k]?.kind === "经历")
      return {
        requirement: m.text,
        text: linkedAch.draft || [linkedAch.action, linkedAch.result].filter(Boolean).join("；"),
        note: "",
        confirmed: false,
        links: Array.from(new Set([linkedAch.key, ...srcExp, ...baseKeys])).filter(isAllowedLinkKey),
      }
    }
    return { requirement: m.text, text: "", note: "", confirmed: false, links: baseKeys }
  })
  return {
    title: `个人简历（应聘：${jdDraft.title}）`,
    target_title: jdDraft.title,
    source_key: jdKey,
    items: items.length ? items.slice(0, MAX_RESUME_ITEMS) : [{ requirement: "", text: "", note: "", confirmed: false, links: [] }],
  }
}