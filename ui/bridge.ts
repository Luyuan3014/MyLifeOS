import { createAiStreamDecoder, validateChatPrompt, type AiStreamDecoder } from "./aiModel"

export type SaveValues = {
  kind: string
  when: string
  state: string
  body: string
  links: string[]
}

export type SnapshotRecord = {
  uid: string
  version: number
  kind: string
  created: string
  when: string
  state: string
  links: string[]
  body: string
  key: string
  review: boolean
}

export type EvidenceItem = {
  key: string
  code: string
  uid: string
  version: number
  kind: string
  state: string
  when: string
  origin: string
  status: string
  latest_key: string
  exists: boolean
  record_valid: boolean
  is_latest: boolean
  stale: boolean
  withdrawn: boolean
  review: boolean
  usable: boolean
  confirmed: boolean
  blocking: boolean
  note: string
}

export type GapQuestion = {
  code: string
  field: string
  text: string
  blocking: boolean
}

export type AchievementView = {
  key: string
  uid: string
  version: number
  created: string
  when: string
  action: string
  result: string
  quant: string
  capability: string
  draft: string
  draft_source: string
  links: string[]
  evidence: EvidenceItem[]
  review: boolean
  stale: boolean
  withdrawn: boolean
  ready: boolean
  status: string
  quant_origin: string
  capability_status: string
  unverified_numbers: string[]
  questions: GapQuestion[]
  question_count: number
  blocking_count: number
}

export type Snapshot = {
  folder: string
  kinds: string[]
  states: string[]
  records: SnapshotRecord[]
  latest: string[]
  selected: string | null
  achievements?: AchievementView[]
  encrypted?: boolean
}

export type ResumeDraftItemInput = {
  requirement: string
  text: string
  note: string
  confirmed: boolean
  links: string[]
}

export type ResumeDraftInput = {
  title: string
  target_title: string
  source_key: string
  items: ResumeDraftItemInput[]
}

export type ResumeEvidenceView = {
  key: string
  kind: string
  status: string
  latest_key: string
  usable: boolean
  stale: boolean
  note: string
}

export type ResumeItemPreview = {
  index: number
  requirement: string
  text: string
  exportable: boolean
  reasons: string[]
  unverified_numbers: string[]
  links: string[]
  evidence: ResumeEvidenceView[]
}

export type ResumePreview = {
  export_text: string
  exportable_count: number
  excluded_count: number
  item_count: number
  ready: boolean
  header_issues: string[]
  items: ResumeItemPreview[]
}

export type ExportOutcome = {
  exported: boolean
  cancelled: boolean
  path: string
  bytes: number
  message: string
}

export type BridgeError = {error: string}
export type ChooseResult = Snapshot | null | BridgeError
export type SaveResult = Snapshot | BridgeError
export type PlanSaveItemInput = {
  item_id: string
  uid: string
  kind: string
  when: string
  state: string
  body: string
  links: string[]
}
export type PlanItemOutcome = {
  item_id: string
  ok: boolean
  reused: boolean
  key: string
  error: string
}
export type PlanSaveOutcome = {
  batch_id: string
  snapshot: Snapshot
  items: PlanItemOutcome[]
}
export type PlanSaveError = {error: string; uncertain?: boolean}
export type PlanSaveResult = PlanSaveOutcome | PlanSaveError
export type ResumePreviewResult = ResumePreview | BridgeError
export type ExportResumeResult = ExportOutcome | BridgeError
export type AiConfig = {baseUrl: string; model: string; hasKey: boolean}
export type AiConfigResult = AiConfig | BridgeError
export type AiChatParams = {baseUrl: string; model: string; prompt: string; confirmed: true}
export type AiChatOutcome = {ok: true; content: string} | {cancelled: true} | BridgeError
export type AiChatHandlers = {onText?: (text: string) => void; onId?: (id: string) => void}
export type AiCancelResult = true | BridgeError
export type BridgeMethod = "choose" | "save" | "plan_save" | "refresh" | "resume_preview" | "export_resume" | "ai_config" | "ai_configure" | "ai_chat" | "ai_cancel" | "vault_create" | "vault_migrate"
export type ArchiveEntryAction = "create" | "open" | "migrate"

type Pending = {
  method: BridgeMethod
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: number
  stream?: {decoder: AiStreamDecoder; onText?: (text: string) => void; lastText: string}
}

type WebViewHost = {
  postMessage: (message: string) => void
  addEventListener: (type: string, listener: (event: {data: unknown}) => void) => void
}

type BridgeResponse = {id?: unknown; ok?: unknown; data?: unknown; error?: unknown; chunk?: unknown}

declare global {
  interface Window {
    chrome?: {webview?: WebViewHost}
  }
}

const host = window.chrome?.webview
export const available = !!host && typeof host.postMessage === "function"
const pending = new Map<string, Pending>()
const timedOutChoose = new Set<string>()
let nextId = 0
let chooseUncertain = false

function isSnapshot(value: unknown): value is Snapshot {
  if (!value || typeof value !== "object") return false
  const snapshot = value as Partial<Snapshot>
  return typeof snapshot.folder === "string" && Array.isArray(snapshot.kinds) &&
    Array.isArray(snapshot.states) && Array.isArray(snapshot.records) &&
    Array.isArray(snapshot.latest) && (snapshot.selected === null || typeof snapshot.selected === "string") &&
    (snapshot.achievements === undefined || Array.isArray(snapshot.achievements)) &&
    (snapshot.encrypted === undefined || typeof snapshot.encrypted === "boolean")
}

function isArchiveSwitchMethod(method: BridgeMethod): boolean {
  return method === "choose" || method === "vault_create" || method === "vault_migrate"
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(v => typeof v === "string")
}

function isResumeEvidence(value: unknown): value is ResumeEvidenceView {
  if (!value || typeof value !== "object") return false
  const e = value as Record<string, unknown>
  return typeof e.key === "string" && typeof e.kind === "string" && typeof e.status === "string" &&
    typeof e.latest_key === "string" && typeof e.usable === "boolean" && typeof e.stale === "boolean" && typeof e.note === "string"
}

function isPlanItemOutcome(value: unknown): value is PlanItemOutcome {
  if (!value || typeof value !== "object") return false
  const it = value as Partial<PlanItemOutcome>
  return typeof it.item_id === "string" && typeof it.ok === "boolean" && typeof it.reused === "boolean" &&
    typeof it.key === "string" && (it.ok ? it.key.length > 0 : it.key === "") && typeof it.error === "string"
}

function isPlanSaveOutcome(value: unknown): value is PlanSaveOutcome {
  if (!value || typeof value !== "object") return false
  const o = value as Partial<PlanSaveOutcome>
  return typeof o.batch_id === "string" && isSnapshot(o.snapshot) &&
    Array.isArray(o.items) && o.items.every(isPlanItemOutcome)
}

function isResumeItemPreview(value: unknown): value is ResumeItemPreview {
  if (!value || typeof value !== "object") return false
  const it = value as Record<string, unknown>
  return typeof it.index === "number" && typeof it.requirement === "string" && typeof it.text === "string" &&
    typeof it.exportable === "boolean" && isStringArray(it.reasons) && isStringArray(it.unverified_numbers) &&
    isStringArray(it.links) && Array.isArray(it.evidence) && it.evidence.every(isResumeEvidence)
}

function isResumePreview(value: unknown): value is ResumePreview {
  if (!value || typeof value !== "object") return false
  const p = value as Record<string, unknown>
  return typeof p.export_text === "string" && typeof p.exportable_count === "number" &&
    typeof p.excluded_count === "number" && typeof p.item_count === "number" && typeof p.ready === "boolean" &&
    isStringArray(p.header_issues) && Array.isArray(p.items) && p.items.every(isResumeItemPreview)
}

function isExportOutcome(value: unknown): value is ExportOutcome {
  if (!value || typeof value !== "object") return false
  const o = value as Record<string, unknown>
  return typeof o.exported === "boolean" && typeof o.cancelled === "boolean" &&
    typeof o.path === "string" && typeof o.bytes === "number" && typeof o.message === "string"
}

function isAiConfig(value: unknown): value is AiConfig {
  if (!value || typeof value !== "object") return false
  const c = value as Record<string, unknown>
  return typeof c.baseUrl === "string" && typeof c.model === "string" && typeof c.hasKey === "boolean"
}

function errorText(value: unknown, fallback: string): string {
  return typeof value === "string" && value ? value : fallback
}

function cleanup(reason: string) {
  for (const [id, entry] of pending) {
    clearTimeout(entry.timer)
    pending.delete(id)
    if (isArchiveSwitchMethod(entry.method)) chooseUncertain = true
    entry.reject(new Error(reason))
  }
}

if (host?.addEventListener) {
  host.addEventListener("message", (event) => {
    if (typeof event.data !== "string") return
    let response: BridgeResponse
    try { response = JSON.parse(event.data) } catch { return }
    if (!response || typeof response.id !== "string") return
    const id = response.id
    const entry = pending.get(id)
    if (!entry) {
      if (timedOutChoose.has(id)) {
        timedOutChoose.delete(id)
        chooseUncertain = true
      }
      return
    }
    if (entry.method === "ai_chat") {
      onAiChatMessage(id, entry, response)
      return
    }
    clearTimeout(entry.timer)
    pending.delete(id)
    if (entry.method === "ai_config" || entry.method === "ai_configure") {
      const resolve = entry.resolve as (value: AiConfigResult) => void
      if (response.ok === true && isAiConfig(response.data)) resolve(response.data)
      else if (response.ok === false) resolve({error: errorText(response.error, "AI 配置操作失败，请重试。")})
      else resolve({error: entry.method === "ai_config" ? "未能读取 AI 配置，请重试。" : "未能确认配置保存结果，请重试。"})
      return
    }
    if (entry.method === "ai_cancel") {
      const resolve = entry.resolve as (value: AiCancelResult) => void
      if (response.ok === true && response.data === true) resolve(true)
      else if (response.ok === false) resolve({error: errorText(response.error, "停止请求失败。")})
      else resolve({error: "未能确认停止请求。"})
      return
    }
    if (isArchiveSwitchMethod(entry.method)) {
      const resolve = entry.resolve as (value: ChooseResult) => void
      if (response.ok === true) {
        if (response.data === null) {
          resolve(null)
        } else if (isSnapshot(response.data)) {
          chooseUncertain = false
          timedOutChoose.clear()
          resolve(response.data)
        } else {
          chooseUncertain = true
          resolve({error: "未能确认档案状态，请重新选择档案文件夹。"})
        }
      } else if (response.ok === false) {
        resolve({error: errorText(response.error, "操作失败，请重试。")})
      } else {
        chooseUncertain = true
        resolve({error: "未能确认档案状态，请重新选择档案文件夹。"})
      }
      return
    }
    if (entry.method === "save") {
      const resolve = entry.resolve as (value: SaveResult) => void
      if (response.ok === true) {
        if (isSnapshot(response.data)) resolve(response.data)
        else resolve({error: "无法确认保存结果，请保留正文并检查档案。"})
      } else if (response.ok === false) {
        resolve({error: errorText(response.error, "操作失败，请重试。")})
      } else {
        resolve({error: "无法确认保存结果，请保留正文并检查档案。"})
      }
      return
    }
    if (entry.method === "resume_preview") {
      const resolve = entry.resolve as (value: ResumePreviewResult) => void
      if (response.ok === true && isResumePreview(response.data)) resolve(response.data)
      else if (response.ok === false) resolve({error: errorText(response.error, "预览失败，请重试。")})
      else resolve({error: "未能确认预览结果，请重试。"})
      return
    }
    if (entry.method === "refresh") {
      const resolve = entry.resolve as (value: Snapshot | BridgeError) => void
      if (response.ok === true && isSnapshot(response.data)) resolve(response.data)
      else if (response.ok === false) resolve({error: errorText(response.error, "重新读取档案失败，请重试。")})
      else resolve({error: "无法确认刷新结果，请重试。"})
      return
    }
    if (entry.method === "plan_save") {
      const resolve = entry.resolve as (value: PlanSaveResult) => void
      if (response.ok === true) {
        if (isPlanSaveOutcome(response.data)) resolve(response.data)
        else resolve({error: "规划保存返回格式无法确认，请保留草稿并用原批次重试核对。", uncertain: true})
      } else if (response.ok === false) {
        const err = errorText(response.error, "规划保存失败，未确认已写入项。")
        if (err.includes("无法确认规划批次保存结果")) resolve({error: err, uncertain: true})
        else resolve({error: err})
      } else {
        resolve({error: "规划保存响应无法识别，结果不确定；请用原批次重试核对。", uncertain: true})
      }
      return
    }
    const resolveExport = entry.resolve as (value: ExportResumeResult) => void
    if (response.ok === true && isExportOutcome(response.data)) resolveExport(response.data)
    else if (response.ok === false) resolveExport({error: errorText(response.error, "导出失败，未写入文件。")})
    else resolveExport({error: "无法确认导出结果，请检查目标位置是否已生成文件；草稿未受影响。"})
  })
}

function cancelNativeRequest(requestId: string) {
  void request<AiCancelResult>("ai_cancel", {requestId}, 15000).catch(() => {})
}

function pushAiText(stream: NonNullable<Pending["stream"]>, finalContent?: string) {
  const latest = finalContent === undefined ? stream.decoder.text() : finalContent
  if (latest === stream.lastText) return
  stream.lastText = latest
  try { stream.onText?.(latest) } catch { /* 界面回调失败不影响流处理 */ }
}

function onAiChatMessage(id: string, entry: Pending, response: BridgeResponse) {
  const stream = entry.stream!
  const resolve = entry.resolve as (value: AiChatOutcome) => void
  if (response.ok !== true && response.ok !== false) {
    if (typeof response.chunk !== "string") {
      clearTimeout(entry.timer)
      pending.delete(id)
      cancelNativeRequest(id)
      resolve({error: "AI 返回格式无法识别，请重试。"})
      return
    }
    const fed = stream.decoder.push(response.chunk)
    if (fed.error) {
      clearTimeout(entry.timer)
      pending.delete(id)
      cancelNativeRequest(id)
      resolve({error: fed.error})
      return
    }
    pushAiText(stream)
    return
  }
  clearTimeout(entry.timer)
  pending.delete(id)
  if (response.ok === false) {
    resolve({error: errorText(response.error, "AI 请求失败，请重试。")})
    return
  }
  if (response.data !== true) {
    resolve({error: "AI 返回格式无法识别，请重试。"})
    return
  }
  const result = stream.decoder.finish()
  if ("error" in result) {
    resolve({error: result.error})
    return
  }
  pushAiText(stream, result.content)
  resolve({ok: true, content: result.content})
}

window.addEventListener("pagehide", () => cleanup("窗口已关闭。"))
window.addEventListener("beforeunload", () => cleanup("窗口已关闭。"))

function request<T>(method: BridgeMethod, params: unknown, timeoutMs: number): Promise<T> {
  if (!available || !host) return Promise.reject(new Error("桌面桥不可用。"))
  const id = `req-${++nextId}`
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(id)
      if (isArchiveSwitchMethod(method)) {
        chooseUncertain = true
        timedOutChoose.add(id)
      }
      reject(new Error(method === "export_resume"
        ? "导出请求超时，请检查目标位置是否已生成文件；草稿未受影响。"
        : method === "plan_save"
          ? "规划保存请求超时，部分条目可能已写入；请保留草稿并用原批次重试核对。"
          : (method === "vault_create" || method === "vault_migrate")
            ? "请求超时。加密档案操作结果可能不确定，请勿重复提交；请通过「打开已有档案」重新同步。"
            : "请求超时。"))
    }, timeoutMs)
    pending.set(id, {method, resolve: (v: unknown) => resolve(v as T), reject, timer})
    try {
      host.postMessage(JSON.stringify({id, method, params}))
    } catch (error) {
      clearTimeout(timer)
      pending.delete(id)
      if (isArchiveSwitchMethod(method)) chooseUncertain = true
      reject(error instanceof Error ? error : new Error("无法发送请求。"))
    }
  })
}

export const bridge = {
  available,
  choose: (): Promise<ChooseResult> => request<ChooseResult>("choose", {}, 300000),
  createVault: (): Promise<ChooseResult> => request<ChooseResult>("vault_create", {}, 300000),
  migrateVault: (): Promise<ChooseResult> => request<ChooseResult>("vault_migrate", {}, 300000),
  save: (values: SaveValues, previous: string | null): Promise<SaveResult> => {
    if (chooseUncertain) return Promise.resolve({error: "档案状态不确定，请重新选择档案文件夹。"})
    return request<SaveResult>("save", {values, previous}, 30000)
  },
  refresh: (): Promise<Snapshot | BridgeError> => {
    if (chooseUncertain) return Promise.resolve({error: "档案状态不确定，请重新选择档案文件夹。"})
    return request<Snapshot | BridgeError>("refresh", {}, 30000)
      .catch(error => ({error: error instanceof Error && error.message ? error.message : "重新读取档案失败，请重试。"}))
  },
  planSave: (input: {batchId: string; items: PlanSaveItemInput[]; confirmed: boolean}): Promise<PlanSaveResult> => {
    if (!input || input.confirmed !== true) return Promise.resolve({error: "需要本人明确确认后才能写入规划。"})
    if (chooseUncertain) return Promise.resolve({error: "档案状态不确定，请重新选择档案文件夹。"})
    const outgoing = {batch_id: input.batchId, confirmed: true as const, items: input.items}
    return request<PlanSaveResult>("plan_save", outgoing, 120000)
      .catch(error => ({error: error instanceof Error && error.message ? error.message : "无法确认规划保存结果，请用原批次重试核对。", uncertain: true}))
  },
  resumePreview: (draft: ResumeDraftInput): Promise<ResumePreviewResult> => {
    if (chooseUncertain) return Promise.resolve({error: "档案状态不确定，请重新选择档案文件夹。"})
    return request<ResumePreviewResult>("resume_preview", {draft}, 30000)
  },
  exportResume: (draft: ResumeDraftInput, expectedText: string, confirmed: boolean): Promise<ExportResumeResult> => {
    if (chooseUncertain) return Promise.resolve({error: "档案状态不确定，请重新选择档案文件夹。"})
    return request<ExportResumeResult>("export_resume", {draft, expected_text: expectedText, confirmed}, 300000)
  },
  aiConfig: (): Promise<AiConfigResult> => request<AiConfigResult>("ai_config", {}, 15000),
  aiConfigure: (baseUrl: string, model: string, apiKey: string | null): Promise<AiConfigResult> =>
    request<AiConfigResult>("ai_configure", {baseUrl, model, apiKey}, 30000),
  aiChat: (params: AiChatParams, handlers?: AiChatHandlers): Promise<AiChatOutcome> => {
    if (!params || params.confirmed !== true) return Promise.resolve({error: "需要本人明确确认后才能发送。"})
    if (chooseUncertain) return Promise.resolve({error: "档案状态不确定，请重新选择档案文件夹。"})
    const invalid = validateChatPrompt(params.prompt)
    if (invalid) return Promise.resolve({error: invalid})
    if (!available || !host) return Promise.reject(new Error("桌面桥不可用。"))
    const id = `req-${++nextId}`
    handlers?.onId?.(id)
    const decoder = createAiStreamDecoder()
    const outgoing = {baseUrl: params.baseUrl, model: params.model, prompt: params.prompt, confirmed: true}
    return new Promise<AiChatOutcome>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        if (!pending.has(id)) return
        pending.delete(id)
        cancelNativeRequest(id)
        reject(new Error("AI 请求超时，请重试。"))
      }, 300000)
      pending.set(id, {
        method: "ai_chat", resolve: (value: unknown) => resolve(value as AiChatOutcome), reject, timer,
        stream: {decoder, onText: handlers?.onText, lastText: ""},
      })
      try {
        host.postMessage(JSON.stringify({id, method: "ai_chat", params: outgoing}))
      } catch (error) {
        clearTimeout(timer)
        pending.delete(id)
        reject(error instanceof Error ? error : new Error("无法发送请求。"))
      }
    })
  },
  aiCancel: (requestId: string): Promise<AiCancelResult> => {
    const entry = pending.get(requestId)
    if (entry && entry.method === "ai_chat") {
      clearTimeout(entry.timer)
      pending.delete(requestId)
      const resolve = entry.resolve as (value: AiChatOutcome) => void
      resolve({cancelled: true})
    }
    if (!available || !host) return Promise.resolve({error: "桌面桥不可用。"})
    return request<AiCancelResult>("ai_cancel", {requestId}, 15000)
      .catch(error => ({error: error instanceof Error && error.message ? error.message : "停止请求发送失败。"}))
  },
}

export function runArchiveEntry(action: ArchiveEntryAction): Promise<ChooseResult> {
  if (action === "create") return bridge.createVault()
  if (action === "migrate") return bridge.migrateVault()
  return bridge.choose()
}
