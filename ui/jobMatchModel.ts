import type { AchievementView, SnapshotRecord } from "./bridge"

export const JOB_JD_HEADER = "【MyLifeOS 岗位JD v1】"
export const MAX_JD_REQUIREMENTS = 64
export const MAX_JD_TITLE_BYTES = 512
export const MAX_JD_REQ_BYTES = 1024

export type JdReqCheck = { reqIndex: number; reviewed: boolean; keys: string[] }
export type JobJdDraft = { title: string; requirements: string[]; checks: JdReqCheck[] }

const TITLE_PREFIX = "- 岗位名称："
const REQ_PREFIX = "- 要求："
const CHECK_PREFIX = "- 核对："
const encoder = new TextEncoder()
const byteLen = (s: string) => encoder.encode(s).length

export const inlineText = (v: string) => (v || "").replace(/\r\n?/g, "\n").replace(/\n/g, " ").trim()

export const isExactKey = (s: string): boolean => {
  if (!/^[0-9a-f]{16}\.[1-9][0-9]*$/.test(s)) return false
  const v = s.slice(17)
  return v.length < 20 || (v.length === 20 && v <= "18446744073709551615")
}

export const ACHIEVEMENT_BODY_HEADER = "【MyLifeOS 成果整理 v1】"
export function isAchievementBodyText(body: string): boolean {
  if (!body.startsWith(ACHIEVEMENT_BODY_HEADER)) return false
  if (body.length === ACHIEVEMENT_BODY_HEADER.length) return true
  const ch = body.charAt(ACHIEVEMENT_BODY_HEADER.length)
  return ch === "\n" || ch === "\r"
}

export function isJobJdBody(body: string): boolean {
  if (!body.startsWith(JOB_JD_HEADER)) return false
  if (body.length === JOB_JD_HEADER.length) return true
  const ch = body.charAt(JOB_JD_HEADER.length)
  return ch === "\n" || ch === "\r"
}

export function isJobJdRecord(r: Pick<SnapshotRecord, "kind" | "body"> | undefined): boolean {
  return !!r && r.kind === "求职" && isJobJdBody(r.body)
}

function cleanField(label: string, raw: string, maxBytes: number, allowEmpty: boolean, replaceNewlines: boolean): string {
  if (!replaceNewlines && (raw.includes("\n") || raw.includes("\r"))) throw new Error(`${label} 只能填写一行。`)
  if (raw.includes("\0")) throw new Error(`${label} 不能包含 NUL 字符。`)
  const v = replaceNewlines ? inlineText(raw) : raw.trim()
  if (!allowEmpty && !v) throw new Error(`${label} 不能为空。`)
  if (byteLen(v) > maxBytes) throw new Error(`${label} 过长（上限 ${maxBytes} 字节）。`)
  return v
}

function cleanKeys(keys: string[]): string[] {
  const out: string[] = []
  for (const k of keys || []) if (!out.includes(k)) out.push(k)
  return out
}

export function jdCheckAt(draft: JobJdDraft, reqIndex: number): JdReqCheck {
  const found = (draft.checks || []).find(c => c.reqIndex === reqIndex)
  return found ? { reqIndex, reviewed: found.reviewed, keys: [...found.keys] } : { reqIndex, reviewed: false, keys: [] }
}

export function formatJobJdBody(draft: JobJdDraft): string {
  const title = cleanField("岗位名称", draft.title, MAX_JD_TITLE_BYTES, false, true)
  const requirements = (draft.requirements || []).map(r => cleanField("要求", r, MAX_JD_REQ_BYTES, false, true))
  if (!requirements.length || requirements.length > MAX_JD_REQUIREMENTS) {
    throw new Error("岗位要求数量须为 1 至 64 条。")
  }
  const seen = new Set<number>()
  for (const c of draft.checks || []) {
    if (!Number.isInteger(c.reqIndex) || c.reqIndex < 1 || c.reqIndex > requirements.length) throw new Error("核对条目序号超出要求范围。")
    if (seen.has(c.reqIndex)) throw new Error("同一要求不能有多条核对记录。")
    seen.add(c.reqIndex)
    const keys = cleanKeys(c.keys)
    if (keys.length > 256 || keys.some(k => !isExactKey(k))) throw new Error("核对依据编号格式无效或数量超限。")
  }
  const lines = [JOB_JD_HEADER, TITLE_PREFIX + title]
  for (const r of requirements) lines.push(REQ_PREFIX + r)
  for (let i = 1; i <= requirements.length; i++) {
    const c = jdCheckAt(draft, i)
    if (c.reviewed || c.keys.length > 0) {
      const keys = cleanKeys(c.keys)
      lines.push(`${CHECK_PREFIX}${i}|${c.reviewed ? "已确认" : "待核实"}|${keys.length ? keys.join(" ") : "-"}`)
    }
  }
  return lines.join("\n")
}

function parseField(label: string, raw: string, maxBytes: number, allowEmpty: boolean): string | null {
  try { return cleanField(label, raw, maxBytes, allowEmpty, false) } catch { return null }
}

export function parseJobJdBody(body: string): JobJdDraft | null {
  if (!isJobJdBody(body)) return null
  const nonEmpty = (body || "").replace(/\r\n?/g, "\n").split("\n").filter(l => l.trim().length > 0)
  if (nonEmpty.length < 3 || nonEmpty[0] !== JOB_JD_HEADER) return null
  if (!nonEmpty[1].startsWith(TITLE_PREFIX)) return null
  const title = parseField("岗位名称", nonEmpty[1].slice(TITLE_PREFIX.length), MAX_JD_TITLE_BYTES, false)
  if (title === null) return null

  const requirements: string[] = []
  const checks: JdReqCheck[] = []
  let inChecks = false
  for (let i = 2; i < nonEmpty.length; i++) {
    const line = nonEmpty[i]
    if (line.startsWith(REQ_PREFIX)) {
      if (inChecks) return null
      const rv = parseField("要求", line.slice(REQ_PREFIX.length), MAX_JD_REQ_BYTES, false)
      if (rv === null || requirements.length >= MAX_JD_REQUIREMENTS) return null
      requirements.push(rv)
    } else if (line.startsWith(CHECK_PREFIX)) {
      inChecks = true
      const parts = line.slice(CHECK_PREFIX.length).split("|")
      if (parts.length !== 3) return null
      const idxStr = parts[0].trim()
      if (!/^[1-9][0-9]*$/.test(idxStr)) return null
      const reqIndex = Number(idxStr)
      if (!Number.isSafeInteger(reqIndex) || reqIndex < 1 || reqIndex > requirements.length) return null
      if (checks.some(c => c.reqIndex === reqIndex)) return null
      const st = parts[1].trim()
      if (st !== "已确认" && st !== "待核实") return null
      const rawKeys = parts[2].trim()
      const keys: string[] = []
      if (rawKeys !== "-") {
        if (!rawKeys) return null
        for (const tok of rawKeys.split(" ")) {
          const t = tok.trim()
          if (!t) continue
          if (!isExactKey(t)) return null
          if (!keys.includes(t)) keys.push(t)
        }
      }
      if (keys.length > 256) return null
      checks.push({ reqIndex, reviewed: st === "已确认", keys })
    } else {
      return null
    }
  }
  return requirements.length ? { title, requirements, checks } : null
}

export function jdDraftLinks(draft: JobJdDraft): string[] {
  const out: string[] = []
  for (let i = 1; i <= draft.requirements.length; i++) {
    for (const k of jdCheckAt(draft, i).keys) if (!out.includes(k)) out.push(k)
  }
  return out
}

export function setRequirementKeys(draft: JobJdDraft, reqIndex: number, keys: string[]): JobJdDraft {
  const nextKeys = cleanKeys(keys)
  const checks = (draft.checks || []).filter(c => c.reqIndex !== reqIndex)
  checks.push({ reqIndex, reviewed: false, keys: nextKeys })
  return { ...draft, checks }
}

export function setRequirementReviewed(draft: JobJdDraft, reqIndex: number, reviewed: boolean): JobJdDraft {
  const cur = jdCheckAt(draft, reqIndex)
  const checks = (draft.checks || []).filter(c => c.reqIndex !== reqIndex)
  checks.push({ reqIndex, reviewed: reviewed && cur.keys.length > 0, keys: cur.keys })
  return { ...draft, checks }
}

export function structuredJobTitle(r: Pick<SnapshotRecord, "kind" | "body"> | undefined): string | null {
  if (!r || r.kind !== "求职") return null
  const d = parseJobJdBody(r.body)
  return d ? `${d.title}（岗位 JD）` : null
}

// 本地拆解：纯离线按行/项目符号/编号拆分，去掉纯栏目标题，保留可人工校正的候选要求。
const SECTION_ONLY = /^(岗位职责|工作职责|工作内容|任职要求|岗位要求|任职资格|职位要求|职位描述|岗位描述|职责描述|优先条件|加分项|qualifications|responsibilities|requirements|job description|about the role)\s*[:：]?\s*$/i
const SECTION_PREFIX = /^(岗位职责|工作职责|工作内容|任职要求|岗位要求|任职资格|职位要求|职位描述|职责|要求)\s*[:：]\s*/

export function decomposeJdText(raw: string): string[] {
  const out: string[] = []
  const lines = (raw || "").replace(/\r\n?/g, "\n").split("\n")
  for (const rawLine of lines) {
    let s = rawLine.trim()
    if (!s) continue
    s = s.replace(/^(?:[-*•·▪◦]|\d{1,2}[.、）)]|[（(]\d{1,2}[)）]|第[一二三四五六七八九十百]+[条点])\s*/, "").trim()
    if (!s || SECTION_ONLY.test(s)) continue
    s = s.replace(SECTION_PREFIX, "").trim()
    if (!s) continue
    if (Array.from(s).length < 2) continue
    if (!out.includes(s)) out.push(s)
    if (out.length >= MAX_JD_REQUIREMENTS) break
  }
  return out
}

const ASCII_STOP = new Set(["and", "the", "for", "with", "you", "are", "can", "will", "our", "all", "not", "but", "from", "have", "has", "any"])
const BI_STOP = new Set(["以上", "以下", "优先", "相关", "工作", "岗位", "职责", "要求", "任职", "具备", "以及", "进行", "熟悉", "精通", "良好", "负责", "完成", "具有", "经验", "能力", "使用", "能够", "学习", "较好", "扎实", "熟练", "独立", "按时"])
const BI_BREAK = new Set(["的", "和", "与", "及", "在", "为", "对", "或", "了", "等", "并", "把", "被", "是"])

export function extractRequirementTerms(text: string): string[] {
  const terms: string[] = []
  const push = (t: string) => { if (t && !terms.includes(t) && terms.length < 48) terms.push(t) }
  const ascii = (text || "").toLowerCase().match(/[a-z][a-z0-9+#.-]{1,24}/g) || []
  for (const w of ascii) {
    const clean = w.replace(/[.-]+$/, "")
    if (clean.length >= 2 && !ASCII_STOP.has(clean)) push(clean)
  }
  const runs = (text || "").match(/[\u4e00-\u9fff]{2,}/g) || []
  for (const run of runs) {
    const chars = Array.from(run)
    if (chars.length <= 6) push(run)
    for (let i = 0; i + 2 <= chars.length; i++) {
      const bi = chars[i] + chars[i + 1]
      if (BI_STOP.has(bi) || BI_BREAK.has(chars[i]) || BI_BREAK.has(chars[i + 1])) continue
      push(bi)
    }
  }
  return terms
}

export type EvidenceCandidate = {
  key: string
  kind: "成果" | "经历"
  title: string
  status: string
  usable: boolean
  reasons: string[]
  matchedTerms: string[]
  capability: string
  capabilityStatus: string
  sourceLinks: string[]
  uid: string
  version: number
}

export type LinkedEvidenceView = {
  key: string
  exists: boolean
  kind: string
  label: string
  latestKey: string
  stale: boolean
  status: string
  usable: boolean
  reason: string
  achievement?: AchievementView
  record?: SnapshotRecord
}

export type RequirementStatus = "已支持" | "待核实" | "缺少证据"

export type RequirementMatch = {
  index: number
  reqIndex: number
  text: string
  reviewed: boolean
  keys: string[]
  status: RequirementStatus
  statusReasons: string[]
  questions: string[]
  linkedEvidence: LinkedEvidenceView[]
  candidates: EvidenceCandidate[]
}

export type MatchContext = {
  rows: SnapshotRecord[]        // 最新版记录
  all: Record<string, SnapshotRecord>
  achievements: AchievementView[]
}

const firstLineOf = (body: string) => (body || "").trim().split("\n").find(l => l.trim())?.trim() || "（正文为空）"

export function achievementBlockingReasons(a: AchievementView): string[] {
  const out: string[] = []
  const staleEvs = a.evidence.filter(e => e.stale || e.withdrawn || !e.exists || e.code === "bad_key")
  for (const ev of staleEvs.slice(0, 2)) out.push(ev.note || `${ev.key}：${ev.status}`)
  if (a.unverified_numbers.length) out.push(`无依据数字「${a.unverified_numbers.slice(0, 4).join("、")}」未见于当前有效原文`)
  for (const q of a.questions.filter(q => q.blocking).slice(0, 2)) {
    if (!out.includes(q.text)) out.push(q.text)
  }
  if (!out.length && !a.ready) out.push(`成果核对状态为「${a.status}」，尚未达到可引用结论。`)
  return out
}

export function resolveLinkedEvidence(key: string, ctx: MatchContext): LinkedEvidenceView {
  const rec = ctx.all[key]
  if (!rec) {
    return { key, exists: false, kind: "", label: key, latestKey: "", stale: false, status: "依据缺失", usable: false, reason: `未找到所引精确版本 ${key}，缺失依据不能作为有效依据；请移除或重新选择存在的版本。` }
  }
  const latestRec = ctx.rows.find(r => r.uid === rec.uid)
  const latestKey = latestRec ? latestRec.key : key
  const stale = latestKey !== key
  const label = firstLineOf(rec.body)
  if (rec.kind === "经历") {
    if (stale) {
      return { key, exists: true, kind: rec.kind, label, latestKey, stale, status: "待复核", usable: false, record: rec, reason: `经历 ${key} 是旧版（已有新版 ${latestKey}），旧链接保留不自动替换；请回看新旧两版原文后手工决定是否改引。` }
    }
    return { key, exists: true, kind: rec.kind, label, latestKey, stale, status: "原文当前版", usable: true, record: rec, reason: "" }
  }
  if (rec.kind === "项目" && isAchievementBodyText(rec.body)) {
    if (stale) {
      return { key, exists: true, kind: rec.kind, label, latestKey, stale, status: "待复核", usable: false, record: rec, reason: `成果旧版 ${key} 已有新版 ${latestKey}，不作为有效结论；请查看新版成果并手工改引。` }
    }
    const a = ctx.achievements.find(item => item.key === key)
    if (!a || !a.ready || a.review || a.status !== "已核对") {
      const reasons = a ? achievementBlockingReasons(a) : ["成果格式无效或未通过核对。"]
      return { key, exists: true, kind: rec.kind, label, latestKey, stale, status: a ? a.status : "格式无效", usable: false, record: rec, achievement: a, reason: `成果「${label.slice(0, 24)}」：${reasons.join("；")}` }
    }
    return { key, exists: true, kind: rec.kind, label: a.draft || label, latestKey, stale, status: "已核对", usable: true, record: rec, achievement: a, reason: "" }
  }
  return { key, exists: true, kind: rec.kind, label, latestKey, stale, status: "不支持此类依据", usable: false, record: rec, reason: `关联记录 ${key} 类型为「${rec.kind}」，岗位要求只关联经历原文或成果整理记录。` }
}

function candidateFromAchievement(a: AchievementView, matched: string[]): EvidenceCandidate {
  const reasons = achievementBlockingReasons(a)
  return {
    key: a.key, kind: "成果", title: a.draft || firstLineOf(a.action), status: a.status,
    usable: a.ready && !a.review && a.status === "已核对",
    reasons: (a.ready && !a.review && a.status === "已核对") ? [] : reasons,
    matchedTerms: matched, capability: a.capability, capabilityStatus: a.capability_status,
    sourceLinks: [...a.links], uid: a.uid, version: a.version,
  }
}

function candidateFromExperience(r: SnapshotRecord, matched: string[]): EvidenceCandidate {
  return {
    key: r.key, kind: "经历", title: firstLineOf(r.body), status: "原文当前版", usable: true, reasons: [],
    matchedTerms: matched, capability: "", capabilityStatus: "", sourceLinks: [], uid: r.uid, version: r.version,
  }
}

export function matchRequirementAt(draft: JobJdDraft, index: number, ctx: MatchContext): RequirementMatch {
  const text = draft.requirements[index] || ""
  const reqIndex = index + 1
  const check = jdCheckAt(draft, reqIndex)
  const terms = extractRequirementTerms(text)
  const candidates: EvidenceCandidate[] = []

  for (const a of ctx.achievements) {
    const hay = [a.action, a.result, a.capability].join("\n").toLowerCase()
    const matched = terms.filter(t => hay.includes(t.toLowerCase()))
    if (!isRelevantMatch(matched)) continue
    candidates.push(candidateFromAchievement(a, matched))
  }
  for (const r of ctx.rows) {
    if (r.kind !== "经历") continue
    const hay = r.body.toLowerCase()
    const matched = terms.filter(t => hay.includes(t.toLowerCase()))
    if (!isRelevantMatch(matched)) continue
    candidates.push(candidateFromExperience(r, matched))
  }
  candidates.sort((a, b) => {
    if (a.usable !== b.usable) return a.usable ? -1 : 1
    return b.matchedTerms.length - a.matchedTerms.length
  })

  const linkedEvidence = check.keys.map(k => resolveLinkedEvidence(k, ctx))
  const usableLinked = linkedEvidence.filter(e => e.usable)
  const problemLinked = linkedEvidence.filter(e => !e.usable)
  let status: RequirementStatus
  const statusReasons: string[] = []
  const questions: string[] = []

  if (check.keys.length === 0) {
    status = "缺少证据"
    statusReasons.push("尚未为该要求关联任何经历原文或已核对成果。缺少证据只表示当前档案暂无可引用依据，不等于你不具备这项能力。")
    const top = candidates[0]
    if (top) questions.push(`本地匹配到疑似相关记录「${top.title.slice(0, 32)}」但未确认关联：请核对其中是否有你本人针对此要求的真实行动与结果。`)
    questions.push(`针对「${text.slice(0, 50)}」，你在过去具体承担了哪一步行动、产生了什么结果？可先补记一段经历原文。`)
    questions.push("是否有可回看的项目复盘、交付记录或他人反馈原文能支持这一要求？找到后可关联精确版本。")
  } else if (problemLinked.length > 0) {
    status = "待核实"
    for (const ev of problemLinked) statusReasons.push(ev.reason)
    if (problemLinked.some(e => e.stale || e.status === "待复核")) {
      questions.push("旧链接指向的原文已有新版：请对照新旧两版原文（确认事实是否变化，如采用范围是否缩小）后手工改引新版，并重新核对结论。")
    }
    if (problemLinked.some(e => e.achievement?.unverified_numbers.length || e.status === "数字待核")) {
      questions.push("成果或条目中存在未见于原文的数字：请补充记载该数据的原文精确版本，或删去无依据数字后再核对。")
    }
    questions.push(`核对这些依据是否直接说明了你满足「${text.slice(0, 40)}」：区分你本人的行动与团队整体表现，必要时点击「整理为成果」或补记经历。`)
  } else if (check.reviewed) {
    status = "已支持"
    statusReasons.push("已关联当前有效依据，且本人已确认此要求的匹配结论。")
  } else {
    status = "待核实"
    statusReasons.push("已找到当前有效依据并关联，但本人尚未确认；请核对依据是否直接支撑该要求后点击「确认匹配」。")
    questions.push(`确认这些经历/成果能直接回答「${text.slice(0, 50)}」吗？如有差距请补记经历或调整表述边界。`)
  }

  return {
    index, reqIndex, text, reviewed: check.reviewed, keys: check.keys,
    status, statusReasons, questions,
    linkedEvidence, candidates: candidates.slice(0, 8),
  }
}

function isRelevantMatch(matched: string[]): boolean {
  if (matched.length >= 2) return true
  return matched.some(t => /^[a-z0-9]/i.test(t) || Array.from(t).length >= 3)
}

export function matchJobRequirements(draft: JobJdDraft, ctx: MatchContext): RequirementMatch[] {
  return draft.requirements.map((_, i) => matchRequirementAt(draft, i, ctx))
}

/** 未保存内容离开/切换保护：busy 时拒绝且不弹确认，未保存修改需本人确认，干净状态直接放行。 */
export function canDiscardUnsaved(busy: boolean, dirty: boolean, confirmDiscard: () => boolean): boolean {
  if (busy) return false
  return dirty ? confirmDiscard() : true
}