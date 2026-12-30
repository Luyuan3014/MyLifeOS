// Pure AI front-end logic: settings and key rules, prompt preview, streaming decode, suggestion validation.
import { isExactKey } from "./jobMatchModel"
import { formatActionBody, validateActionValues } from "./todayModel"
import type { AiConfig, SaveValues } from "./bridge"

export const MAX_PROMPT_BYTES = 16 * 1024
export const MAX_RESPONSE_BYTES = 1024 * 1024
export const AI_FIELD_LIMIT = 300

export const AI_TEST_PROMPT = "这是一次连接测试，请只回复：连接正常"

export const AI_SUGGESTION_INSTRUCTION = [
  "你是 MyLifeOS 的今日行动助手。请根据用户给出的那句话，帮用户想清楚今天可以迈出的第一步。",
  "只输出下面 5 行纯文本，不要使用 Markdown、代码块、编号或额外说明：",
  "重点：<今天想推进的重点，一句话>",
  "下一步：<今天可以立刻开始的具体行动，一句话>",
  "目标：<可选，一句目标草稿，不确定就留空>",
  "项目：<可选，一句项目草稿，不确定就留空>",
  "里程碑：<可选，一句里程碑草稿，不确定就留空>",
].join("\n")

const encoder = new TextEncoder()

export function utf8ByteLength(value: string): number {
  return encoder.encode(value).length
}

export function buildSuggestionPrompt(text: string): string {
  return `${AI_SUGGESTION_INSTRUCTION}\n\n用户的话：\n${(text || "").trim()}`
}

export function validateChatPrompt(prompt: string): string {
  if (!prompt || !prompt.trim()) return "请先填写想推进的事。"
  if (utf8ByteLength(prompt) > MAX_PROMPT_BYTES) return "内容超过 16 KiB 上限，请精简后再试。"
  return ""
}

export function suggestionPromptError(text: string): string {
  if (!(text || "").trim()) return "请先填写想推进的事，或选一个方向。"
  return validateChatPrompt(buildSuggestionPrompt(text))
}

export function normalizeAiBaseUrl(raw: string): string {
  return (raw || "").trim().replace(/\/+$/, "")
}

export function validateAiSettings(baseUrlRaw: string, modelRaw: string): { ok: true; baseUrl: string; model: string } | { ok: false; error: string } {
  const baseUrl = normalizeAiBaseUrl(baseUrlRaw)
  const model = (modelRaw || "").trim()
  if (!baseUrl) return { ok: false, error: "请填写接口地址。" }
  if (baseUrl.length > 2048) return { ok: false, error: "接口地址过长。" }
  if (/\s/.test(baseUrl)) return { ok: false, error: "接口地址不能包含空白字符。" }
  let url: URL
  try { url = new URL(baseUrl) } catch { return { ok: false, error: "接口地址格式无效，请填写以 http:// 或 https:// 开头的完整地址。" } }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, error: "接口地址需以 http:// 或 https:// 开头。" }
  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) return { ok: false, error: "非本机地址请使用 https://；仅 localhost、127.0.0.1、::1 等回环地址允许 http://。" }
  if (url.username || url.password) return { ok: false, error: "接口地址不要包含账号或密码，密钥请填在密钥栏。" }
  if (url.search || url.hash) return { ok: false, error: "接口地址不要包含查询参数或锚点。" }
  if (!model) return { ok: false, error: "请填写模型名称。" }
  if (model.length > 200) return { ok: false, error: "模型名称过长。" }
  return { ok: true, baseUrl, model }
}

function isLoopbackHost(hostname: string): boolean {
  const host = (hostname || "").toLowerCase()
  return host === "localhost" || host === "[::1]" || host === "::1" || /^127(?:\.\d{1,3}){3}$/.test(host)
}

export function buildChatEndpoint(baseUrl: string): string {
  return `${normalizeAiBaseUrl(baseUrl)}/chat/completions`
}

export type AiKeyResolution = { ok: true; apiKey: string | null } | { ok: false; error: string }

/** 勾选无密钥时绝不发送草稿或旧密钥（空串）；否则非空草稿优先；空草稿仅在同一地址时沿用已保存密钥（null）。 */
export function resolveAiConfigureKey(input: { saved: AiConfig | null; baseUrl: string; model: string; keyDraft: string; explicitNoKey: boolean }): AiKeyResolution {
  if (input.explicitNoKey) return { ok: true, apiKey: "" }
  const key = (input.keyDraft || "").trim()
  if (key) return { ok: true, apiKey: key }
  const sameAddress = !!input.saved && input.saved.baseUrl === input.baseUrl
  if (sameAddress) return { ok: true, apiKey: input.saved!.hasKey ? null : "" }
  return { ok: false, error: input.saved && input.saved.baseUrl ? "接口地址已变更：请重新填写密钥，或勾选「此地址不使用密钥」。" : "请填写密钥，或勾选「此地址不使用密钥」。" }
}

/** 配置未加载或读取失败时，即使内存里还留着旧配置也不得据此发送。 */
export function aiConfigReady(config: AiConfig | null, loaded: boolean, error: string): boolean {
  return loaded && !error && !!config && !!config.baseUrl && !!config.model
}

/** 设置表单与已保存配置不一致时，连接测试只能针对已保存配置，需先保存。 */
export function aiSettingsDirty(config: AiConfig | null, baseUrlDraft: string, modelDraft: string, keyDraft: string, explicitNoKey: boolean): boolean {
  if (!config) return false
  return normalizeAiBaseUrl(baseUrlDraft) !== config.baseUrl || (modelDraft || "").trim() !== config.model ||
    (keyDraft || "").trim() !== "" || explicitNoKey
}

/** 改写文字后，旧记录的精确版本不再代表这句话，来源引用随之解除。 */
export function sourceKeyForText(sourceKey: string | undefined, nextText: string, originText: string): string | undefined {
  if (!sourceKey) return undefined
  return nextText === originText ? sourceKey : undefined
}

export type AiSuggestion = { focus: string; next: string; goal: string; project: string; milestone: string }

const SUGGESTION_FIELDS: Record<string, keyof AiSuggestion> = {
  "重点": "focus", "今日重点": "focus",
  "下一步": "next", "下一步行动": "next", "第一步": "next",
  "目标": "goal", "项目": "project", "里程碑": "milestone",
}
const EMPTY_MARKERS = new Set(["", "无", "暂无", "没有", "（无）", "(无)", "-", "—", "－", "n/a", "N/A", "none", "None"])

function cleanSuggestionValue(raw: string): string {
  let value = (raw || "").replace(/\*\*/g, "").replace(/__/g, "").replace(/`/g, "").replace(/\s+/g, " ").trim()
  if (EMPTY_MARKERS.has(value)) return ""
  if (value.length > AI_FIELD_LIMIT) value = value.slice(0, AI_FIELD_LIMIT - 1).trimEnd() + "…"
  return value
}

/** 纯文本校验：只认固定字段行，必须给出非空的「重点」与「下一步」；其余内容按纯文本处理。 */
export function parseAiSuggestion(raw: string): { ok: true; suggestion: AiSuggestion } | { ok: false; error: string } {
  let text = (raw || "").replace(/\r\n?/g, "\n").trim()
  const fenced = /^```[^\n]*\n([\s\S]*?)\n```$/.exec(text)
  if (fenced) text = fenced[1].trim()
  const found: Partial<Record<keyof AiSuggestion, string>> = {}
  for (const rawLine of text.split("\n")) {
    let line = rawLine.trim()
    if (!line) continue
    line = line.replace(/^#{1,6}\s*/, "").replace(/^[-*•·]\s+/, "").replace(/^\d+[.、)）]\s*/, "").trim()
    const match = /^([^：:]{1,12})\s*[：:]\s*(.*)$/.exec(line)
    if (!match) continue
    const label = match[1].replace(/\*\*/g, "").replace(/__/g, "").replace(/[【】\[\]]/g, "").trim()
    const field = SUGGESTION_FIELDS[label]
    if (!field || found[field] !== undefined) continue
    found[field] = cleanSuggestionValue(match[2])
  }
  const suggestion: AiSuggestion = {
    focus: found.focus || "", next: found.next || "", goal: found.goal || "", project: found.project || "", milestone: found.milestone || "",
  }
  if (!suggestion.focus || !suggestion.next) return { ok: false, error: "AI 返回的内容缺少「重点」或「下一步」，请重试。" }
  return { ok: true, suggestion }
}

/** 采纳时只把「重点/下一步」用现有今日行动格式写入一条记录；sourceKey 作为精确版本关联保留。 */
export function buildAdoptedAction(values: { focus: string; next: string }, sourceKey?: string): SaveValues {
  const invalid = validateActionValues({ focus: values.focus, next: values.next, status: "进行中" })
  if (invalid) throw new Error(invalid)
  const links: string[] = []
  const key = (sourceKey || "").trim()
  if (key) {
    if (!isExactKey(key)) throw new Error("来源记录编号格式无效，未写入；请重新选择记录。")
    links.push(key)
  }
  return {
    kind: "项目", when: "", state: "",
    body: formatActionBody({ focus: values.focus, next: values.next, status: "进行中", review: "" }),
    links,
  }
}

export type AiStreamDecoder = {
  push: (chunkBase64: string) => { error: string | null; text: string }
  finish: () => { ok: true; content: string } | { ok: false; error: string }
  text: () => string
}

const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
const STREAM_FORMAT_ERROR = "AI 返回格式无法识别，请重试。"
const STREAM_EMPTY_ERROR = "AI 没有返回可用内容，请重试。"
const STREAM_TRUNCATED_ERROR = "AI 回复不完整（连接提前结束），请重试。"
const STREAM_SIZE_ERROR = "AI 回复超过 1 MiB 上限，已停止接收。"
const STREAM_SERVICE_ERROR = "AI 服务返回了错误，请检查配置后重试。"
const SSE_PREFIXES = ["data:", "event:", "id:", "retry:", ":"]

function decodeBase64Strict(value: string): Uint8Array | null {
  if (typeof value !== "string" || !BASE64_RE.test(value)) return null
  let binary: string
  try { binary = atob(value) } catch { return null }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function hasServiceError(obj: Record<string, unknown>): boolean {
  return obj.error !== undefined && obj.error !== null && obj.error !== false && obj.error !== ""
}

/** 解码桥返回的独立 Base64 分块，按 SSE（choices[0].delta.content + [DONE]）或普通 JSON（choices[0].message.content）解析；错误与截断一律拒收。 */
export function createAiStreamDecoder(): AiStreamDecoder {
  const utf8 = new TextDecoder("utf-8")
  let byteCount = 0
  let buffer = ""
  let carry = ""
  let mode: "unknown" | "sse" | "json" = "unknown"
  let content = ""
  let done = false
  let failure: string | null = null

  function fail(message: string) {
    if (!failure) failure = message
  }

  function detectMode() {
    if (mode !== "unknown" || failure) return
    const trimmed = buffer.replace(/^[\s\uFEFF]+/, "")
    if (!trimmed) return
    if (trimmed[0] === "{") { mode = "json"; return }
    if (SSE_PREFIXES.some(prefix => trimmed.startsWith(prefix))) { mode = "sse"; return }
    // 首包可能只有 "d"、"da" 等前缀碎片，等到能判定字段名后再选模式。
    if (SSE_PREFIXES.some(prefix => prefix.startsWith(trimmed))) return
    fail(STREAM_FORMAT_ERROR)
  }

  function applySseData(rawData: string) {
    if (failure || done) return
    const data = rawData.trim()
    if (!data) return
    if (data === "[DONE]") { done = true; return }
    let parsed: unknown
    try { parsed = JSON.parse(data) } catch { fail(STREAM_FORMAT_ERROR); return }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) { fail(STREAM_FORMAT_ERROR); return }
    const obj = parsed as Record<string, unknown>
    if (hasServiceError(obj)) { fail(STREAM_SERVICE_ERROR); return }
    if (!("choices" in obj)) return
    const choices = obj.choices
    if (!Array.isArray(choices)) { fail(STREAM_FORMAT_ERROR); return }
    if (choices.length === 0) return
    const first = choices[0]
    if (!first || typeof first !== "object") { fail(STREAM_FORMAT_ERROR); return }
    const choice = first as Record<string, unknown>
    const delta = choice.delta
    if (delta && typeof delta === "object") {
      const piece = (delta as Record<string, unknown>).content
      if (piece !== undefined && piece !== null) {
        if (typeof piece !== "string") { fail(STREAM_FORMAT_ERROR); return }
        content += piece
      }
    }
    const finish = choice.finish_reason
    if (finish === "length") fail("AI 回复被截断（达到长度上限），请重试。")
    else if (finish === "content_filter") fail("AI 回复被内容策略中止，请重试。")
  }

  function processSseEvent(event: string) {
    if (failure) return
    const dataLines: string[] = []
    for (const line of event.split("\n")) {
      if (!line || line.startsWith(":")) continue
      if (line.startsWith("data:")) {
        let value = line.slice(5)
        if (value.startsWith(" ")) value = value.slice(1)
        dataLines.push(value)
      }
    }
    if (dataLines.length === 0) return
    applySseData(dataLines.join("\n"))
  }

  function drainSseEvents() {
    let index = buffer.indexOf("\n\n")
    while (index !== -1 && !failure) {
      const event = buffer.slice(0, index)
      buffer = buffer.slice(index + 2)
      processSseEvent(event)
      index = buffer.indexOf("\n\n")
    }
  }

  function push(chunkBase64: string) {
    if (failure) return { error: failure, text: content }
    const bytes = decodeBase64Strict(chunkBase64)
    if (!bytes) { fail(STREAM_FORMAT_ERROR); return { error: failure, text: content } }
    byteCount += bytes.length
    if (byteCount > MAX_RESPONSE_BYTES) { fail(STREAM_SIZE_ERROR); return { error: failure, text: content } }
    if (bytes.length > 0) {
      let incoming = carry + utf8.decode(bytes, { stream: true })
      carry = ""
      if (incoming.endsWith("\r")) { carry = "\r"; incoming = incoming.slice(0, -1) }
      buffer += incoming.replace(/\r\n?/g, "\n")
    }
    detectMode()
    if (!failure && mode === "sse") drainSseEvents()
    return { error: failure, text: content }
  }

  function finish(): { ok: true; content: string } | { ok: false; error: string } {
    if (!failure) {
      let tail = carry + utf8.decode()
      carry = ""
      if (tail.endsWith("\r")) tail = tail.slice(0, -1)
      buffer += tail.replace(/\r\n?/g, "\n")
      detectMode()
      if (!failure && mode === "sse") {
        if (buffer.trim()) processSseEvent(buffer)
        buffer = ""
        if (!failure && !done) fail(STREAM_TRUNCATED_ERROR)
      } else if (!failure && mode === "json") {
        const text = buffer.trim()
        buffer = ""
        let parsed: unknown
        try { parsed = JSON.parse(text) } catch { fail(STREAM_FORMAT_ERROR) }
        if (!failure) {
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) fail(STREAM_FORMAT_ERROR)
          else {
            const obj = parsed as Record<string, unknown>
            if (hasServiceError(obj)) fail(STREAM_SERVICE_ERROR)
            else {
              const choices = obj.choices
              const first = Array.isArray(choices) && choices.length > 0 ? choices[0] : null
              const choice = first && typeof first === "object" ? first as Record<string, unknown> : null
              const message = choice ? choice.message : null
              const piece = message && typeof message === "object" ? (message as Record<string, unknown>).content : undefined
              if (typeof piece !== "string") fail(STREAM_FORMAT_ERROR)
              else if (choice!.finish_reason === "length") fail("AI 回复被截断（达到长度上限），请重试。")
              else if (choice!.finish_reason === "content_filter") fail("AI 回复被内容策略中止，请重试。")
              else content = piece
            }
          }
        }
      } else if (!failure && mode === "unknown") {
        fail(STREAM_EMPTY_ERROR)
      }
      if (!failure && !content.trim()) fail(STREAM_EMPTY_ERROR)
    }
    if (failure) return { ok: false, error: failure }
    return { ok: true, content }
  }

  return { push, finish, text: () => content }
}
