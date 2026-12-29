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
}

export type BridgeError = {error: string}
export type ChooseResult = Snapshot | null | BridgeError
export type SaveResult = Snapshot | BridgeError

type Pending = {
  method: "choose" | "save"
  resolve: (value: ChooseResult | SaveResult) => void
  reject: (error: Error) => void
  timer: number
}

type WebViewHost = {
  postMessage: (message: string) => void
  addEventListener: (type: string, listener: (event: {data: unknown}) => void) => void
}

type BridgeResponse = {id?: unknown; ok?: unknown; data?: unknown; error?: unknown}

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
    (snapshot.achievements === undefined || Array.isArray(snapshot.achievements))
}

function errorText(value: unknown, fallback: string): string {
  return typeof value === "string" && value ? value : fallback
}

function cleanup(reason: string) {
  for (const [id, entry] of pending) {
    clearTimeout(entry.timer)
    pending.delete(id)
    if (entry.method === "choose") chooseUncertain = true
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
    clearTimeout(entry.timer)
    pending.delete(id)
    if (entry.method === "choose") {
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
    const resolve = entry.resolve as (value: SaveResult) => void
    if (response.ok === true) {
      if (isSnapshot(response.data)) resolve(response.data)
      else resolve({error: "无法确认保存结果，请保留正文并检查档案。"})
    } else if (response.ok === false) {
      resolve({error: errorText(response.error, "操作失败，请重试。")})
    } else {
      resolve({error: "无法确认保存结果，请保留正文并检查档案。"})
    }
  })
}

window.addEventListener("pagehide", () => cleanup("窗口已关闭。"))
window.addEventListener("beforeunload", () => cleanup("窗口已关闭。"))

function request<T extends ChooseResult | SaveResult>(method: "choose" | "save", params: unknown, timeoutMs: number): Promise<T> {
  if (!available || !host) return Promise.reject(new Error("桌面桥不可用。"))
  const id = `req-${++nextId}`
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(id)
      if (method === "choose") {
        chooseUncertain = true
        timedOutChoose.add(id)
      }
      reject(new Error("请求超时。"))
    }, timeoutMs)
    pending.set(id, {method, resolve: resolve as Pending["resolve"], reject, timer})
    try {
      host.postMessage(JSON.stringify({id, method, params}))
    } catch (error) {
      clearTimeout(timer)
      pending.delete(id)
      if (method === "choose") chooseUncertain = true
      reject(error instanceof Error ? error : new Error("无法发送请求。"))
    }
  })
}

export const bridge = {
  available,
  choose: (): Promise<ChooseResult> => request<ChooseResult>("choose", {}, 300000),
  save: (values: SaveValues, previous: string | null): Promise<SaveResult> => {
    if (chooseUncertain) return Promise.resolve({error: "档案状态不确定，请重新选择档案文件夹。"})
    return request<SaveResult>("save", {values, previous}, 30000)
  },
}
