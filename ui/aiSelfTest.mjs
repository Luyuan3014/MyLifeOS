// AI 前端与桥客户端离线自测：只用虚构数据与假 WebView 宿主，不联网、不读档案、不写工作区。运行：node ui/aiSelfTest.mjs
import { test, after } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"

const uiDir = dirname(fileURLToPath(import.meta.url))
const require = createRequire(join(uiDir, "package.json"))
const esbuild = require("esbuild")

const entry = `
export * from "./aiModel"
export * from "./bridge"
export { AiPlanner } from "./AiPlanner"
export { formatActionBody, parseActionBody, validateActionValues, ACTION_HEADER } from "./todayModel"
export { renderToStaticMarkup } from "react-dom/server"
export { createElement } from "react"
`
const tmpDir = mkdtempSync(join(tmpdir(), "mylifeos-ai-test-"))
const outfile = join(tmpDir, "bundle.cjs")
esbuild.buildSync({
  stdin: { contents: entry, resolveDir: uiDir, loader: "tsx" },
  bundle: true, platform: "node", format: "cjs", outfile, jsx: "automatic",
  define: { "process.env.NODE_ENV": '"test"' }, logLevel: "silent",
})
after(() => rmSync(tmpDir, { recursive: true, force: true }))

const posted = []
const listeners = []
globalThis.window = {
  chrome: { webview: {
    postMessage(raw) { posted.push(JSON.parse(raw)) },
    addEventListener(type, fn) { if (type === "message") listeners.push(fn) },
  } },
  addEventListener() {},
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
}

const api = require(outfile)
const {
  MAX_PROMPT_BYTES, MAX_RESPONSE_BYTES, AI_FIELD_LIMIT, AI_TEST_PROMPT, AI_SUGGESTION_INSTRUCTION,
  utf8ByteLength, buildSuggestionPrompt, validateChatPrompt, suggestionPromptError, normalizeAiBaseUrl,
  validateAiSettings, buildChatEndpoint, resolveAiConfigureKey, parseAiSuggestion, buildAdoptedAction,
  aiConfigReady, aiSettingsDirty, sourceKeyForText, createAiStreamDecoder, bridge,
  formatActionBody, parseActionBody, ACTION_HEADER, AiPlanner, renderToStaticMarkup, createElement: h,
} = api

const flush = () => new Promise(resolve => setTimeout(resolve, 0))
const takePosted = () => posted.splice(0, posted.length)
function deliver(message) {
  const data = typeof message === "string" ? message : JSON.stringify(message)
  for (const listener of listeners) listener({ data })
}

const bytesOf = value => new TextEncoder().encode(value)
function b64(bytes) {
  let binary = ""
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}
const b64Text = value => b64(bytesOf(value))
function splitChunks(bytes, size) {
  const out = []
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.slice(i, i + size))
  return out
}
const sseEvent = obj => `data: ${JSON.stringify(obj)}\n\n`
const delta = text => sseEvent({ choices: [{ delta: { content: text }, finish_reason: null }] })

function assertNoNestedButtons(html) {
  let depth = 0
  for (const m of html.matchAll(/<\/?button\b[^>]*>/g)) {
    const tag = m[0]
    if (tag.startsWith("</")) depth--
    else if (!tag.endsWith("/>")) {
      depth++
      assert.equal(depth, 1, `nested <button>: ${tag}`)
    }
  }
  assert.equal(depth, 0)
}

test("ai_config / ai_configure：请求形状、结果校验、错误中文与 req-数字 连续", async () => {
  takePosted()
  const ids = []
  const callConfig = async (invoke, reply) => {
    const promise = invoke()
    await flush()
    const reqs = takePosted()
    assert.equal(reqs.length, 1)
    ids.push(reqs[0].id)
    assert.match(reqs[0].id, /^req-\d+$/)
    deliver({ id: reqs[0].id, ...reply })
    return { req: reqs[0], result: await promise }
  }

  let out = await callConfig(() => bridge.aiConfig(), { ok: true, data: { baseUrl: "https://api.example.com/v1", model: "demo-model", hasKey: true } })
  assert.equal(out.req.method, "ai_config")
  assert.deepEqual(out.req.params, {})
  assert.deepEqual(out.result, { baseUrl: "https://api.example.com/v1", model: "demo-model", hasKey: true })

  out = await callConfig(() => bridge.aiConfig(), { ok: true, data: { baseUrl: "https://api.example.com/v1", model: 7, hasKey: true } })
  assert.deepEqual(out.result, { error: "未能读取 AI 配置，请重试。" })

  out = await callConfig(() => bridge.aiConfig(), { ok: false, error: "无法读取配置，请稍后重试。" })
  assert.deepEqual(out.result, { error: "无法读取配置，请稍后重试。" })

  out = await callConfig(() => bridge.aiConfigure("https://api.example.com/v1", "demo-model", null), { ok: true, data: { baseUrl: "https://api.example.com/v1", model: "demo-model", hasKey: true } })
  assert.equal(out.req.method, "ai_configure")
  assert.deepEqual(out.req.params, { baseUrl: "https://api.example.com/v1", model: "demo-model", apiKey: null })
  assert.equal(out.result.hasKey, true)

  out = await callConfig(() => bridge.aiConfigure("https://api.example.com/v1", "demo-model", "sk-fake-demo-key"), { ok: true, data: { baseUrl: "https://api.example.com/v1", model: "demo-model", hasKey: true } })
  assert.deepEqual(out.req.params, { baseUrl: "https://api.example.com/v1", model: "demo-model", apiKey: "sk-fake-demo-key" })

  out = await callConfig(() => bridge.aiConfigure("https://api.example.com/v1", "demo-model", ""), { ok: true, data: { baseUrl: "https://api.example.com/v1", model: "demo-model", hasKey: false } })
  assert.deepEqual(out.req.params, { baseUrl: "https://api.example.com/v1", model: "demo-model", apiKey: "" })
  assert.equal(out.result.hasKey, false)

  out = await callConfig(() => bridge.aiConfigure("https://api.example.com/v1", "demo-model", ""), { ok: false, error: "保存配置失败，请重试。" })
  assert.deepEqual(out.result, { error: "保存配置失败，请重试。" })

  out = await callConfig(() => bridge.aiConfigure("https://api.example.com/v1", "demo-model", ""), { ok: true, data: { baseUrl: "", model: "", hasKey: false } })
  assert.deepEqual(out.result, { baseUrl: "", model: "", hasKey: false })

  const numbers = ids.map(id => Number(id.slice(4)))
  for (let i = 1; i < numbers.length; i++) assert.equal(numbers[i], numbers[i - 1] + 1)
})

test("配置密钥规则：同地址保留/替换/清除，地址变更必须重填或显式无密钥", () => {
  const saved = { baseUrl: "https://api.example.com/v1", model: "demo-model", hasKey: true }
  const base = { saved, baseUrl: "https://api.example.com/v1", model: "demo-model", keyDraft: "", explicitNoKey: false }
  assert.deepEqual(resolveAiConfigureKey(base), { ok: true, apiKey: null })
  assert.deepEqual(resolveAiConfigureKey({ ...base, keyDraft: "   " }), { ok: true, apiKey: null })
  assert.deepEqual(resolveAiConfigureKey({ ...base, model: "other-model" }), { ok: true, apiKey: null })
  assert.deepEqual(resolveAiConfigureKey({ ...base, keyDraft: "  sk-new  " }), { ok: true, apiKey: "sk-new" })

  const moved = { ...base, baseUrl: "https://other.example.com/v1" }
  const movedResult = resolveAiConfigureKey(moved)
  assert.equal(movedResult.ok, false)
  assert.match(movedResult.error, /接口地址已变更/)
  assert.deepEqual(resolveAiConfigureKey({ ...moved, explicitNoKey: true }), { ok: true, apiKey: "" })
  assert.deepEqual(resolveAiConfigureKey({ ...moved, keyDraft: "sk-fresh" }), { ok: true, apiKey: "sk-fresh" })
  assert.deepEqual(resolveAiConfigureKey({ ...moved, keyDraft: "sk-fresh", explicitNoKey: true }), { ok: true, apiKey: "" })
  assert.deepEqual(resolveAiConfigureKey({ ...moved, keyDraft: "sk-old-draft", explicitNoKey: true }), { ok: true, apiKey: "" })

  // 勾选不使用密钥时绝不发送草稿或旧密钥：同地址也以空串清除已保存密钥。
  assert.deepEqual(resolveAiConfigureKey({ ...base, explicitNoKey: true }), { ok: true, apiKey: "" })
  assert.deepEqual(resolveAiConfigureKey({ ...base, keyDraft: "sk-draft", explicitNoKey: true }), { ok: true, apiKey: "" })
  assert.deepEqual(resolveAiConfigureKey({ ...base, saved: { ...saved, hasKey: false }, explicitNoKey: true }), { ok: true, apiKey: "" })

  assert.deepEqual(resolveAiConfigureKey({ ...base, saved: { ...saved, hasKey: false } }), { ok: true, apiKey: "" })
  const fresh = { ...base, saved: null }
  assert.equal(resolveAiConfigureKey(fresh).ok, false)
  assert.deepEqual(resolveAiConfigureKey({ ...fresh, explicitNoKey: true }), { ok: true, apiKey: "" })
  assert.deepEqual(resolveAiConfigureKey({ ...fresh, keyDraft: "sk-first" }), { ok: true, apiKey: "sk-first" })
})

test("设置校验与请求地址：去尾斜线、仅 http/https、拒绝内嵌凭据与查询", () => {
  assert.deepEqual(validateAiSettings(" https://api.example.com/v1/// ", " demo-model "), { ok: true, baseUrl: "https://api.example.com/v1", model: "demo-model" })
  assert.deepEqual(validateAiSettings("http://localhost:8080/v1", "local-model"), { ok: true, baseUrl: "http://localhost:8080/v1", model: "local-model" })
  assert.deepEqual(validateAiSettings("http://127.0.0.1:11434/v1", "local-model"), { ok: true, baseUrl: "http://127.0.0.1:11434/v1", model: "local-model" })
  assert.deepEqual(validateAiSettings("http://127.0.0.2:11434/v1", "local-model"), { ok: true, baseUrl: "http://127.0.0.2:11434/v1", model: "local-model" })
  assert.deepEqual(validateAiSettings("http://[::1]:8080/v1", "local-model"), { ok: true, baseUrl: "http://[::1]:8080/v1", model: "local-model" })
  assert.equal(buildChatEndpoint("https://api.example.com/v1/"), "https://api.example.com/v1/chat/completions")
  assert.equal(buildChatEndpoint("https://api.example.com/v1///"), "https://api.example.com/v1/chat/completions")
  assert.equal(normalizeAiBaseUrl("  https://api.example.com/v1//  "), "https://api.example.com/v1")

  for (const [baseUrl, model] of [
    ["", "m"], ["   ", "m"], ["https://api.example.com/v1", ""], ["https://api.example.com/v1", "   "],
    ["ftp://api.example.com/v1", "m"], ["not a url", "m"], ["https://user:pass@api.example.com/v1", "m"],
    ["https://api.example.com/v1?x=1", "m"], ["https://api.example.com/v1#frag", "m"], ["https://api example.com/v1", "m"],
    ["javascript:alert(1)", "m"], ["https://api.example.com/" + "a".repeat(2050), "m"], ["https://api.example.com/v1", "m".repeat(201)],
    ["http://api.example.com/v1", "m"], ["http://192.168.1.10:8080/v1", "m"], ["http://localhost.evil.com/v1", "m"], ["http://127.0.0.1.evil.com/v1", "m"],
  ]) {
    const result = validateAiSettings(baseUrl, model)
    assert.equal(result.ok, false, `should reject: ${baseUrl} / ${model}`)
    assert.ok(typeof result.error === "string" && result.error.length > 0)
  }
})

test("配置就绪、表单未保存与来源引用：旧配置不可发送、脏表单不可测试、改写文字解除来源", () => {
  const config = { baseUrl: "https://api.example.com/v1", model: "demo-model", hasKey: true }
  assert.equal(aiConfigReady(config, true, ""), true)
  assert.equal(aiConfigReady(config, false, ""), false, "配置未加载时不得使用旧配置")
  assert.equal(aiConfigReady(config, true, "读取失败"), false, "配置读取失败时不得使用旧配置")
  assert.equal(aiConfigReady(null, true, ""), false)
  assert.equal(aiConfigReady({ baseUrl: "", model: "", hasKey: false }, true, ""), false)
  assert.equal(aiConfigReady({ baseUrl: "https://api.example.com/v1", model: "", hasKey: false }, true, ""), false)
  assert.equal(aiConfigReady({ baseUrl: "", model: "demo-model", hasKey: false }, true, ""), false)

  assert.equal(aiSettingsDirty(config, "https://api.example.com/v1", "demo-model", "", false), false)
  assert.equal(aiSettingsDirty(config, " https://api.example.com/v1/ ", " demo-model ", "   ", false), false)
  assert.equal(aiSettingsDirty(config, "https://other.example.com/v1", "demo-model", "", false), true, "改地址未保存")
  assert.equal(aiSettingsDirty(config, "https://api.example.com/v1", "other-model", "", false), true, "改模型未保存")
  assert.equal(aiSettingsDirty(config, "https://api.example.com/v1", "demo-model", "sk-typed", false), true, "输入了未保存密钥")
  assert.equal(aiSettingsDirty(config, "https://api.example.com/v1", "demo-model", "", true), true, "勾选无密钥未保存")
  assert.equal(aiSettingsDirty(null, "https://api.example.com/v1", "demo-model", "", false), false)

  assert.equal(sourceKeyForText("0123456789abcdef.2", "投简历", "投简历"), "0123456789abcdef.2")
  assert.equal(sourceKeyForText("0123456789abcdef.2", "投简历吧", "投简历"), undefined)
  assert.equal(sourceKeyForText("0123456789abcdef.2", "", "投简历"), undefined)
  assert.equal(sourceKeyForText(undefined, "投简历", "投简历"), undefined)
})

test("提示词预览：精确包含用户文字与固定指令，16 KiB UTF-8 上限", () => {
  const prompt = buildSuggestionPrompt("投简历")
  assert.ok(prompt.startsWith(AI_SUGGESTION_INSTRUCTION))
  assert.ok(prompt.endsWith("\n\n用户的话：\n投简历"))
  assert.equal(validateChatPrompt(prompt), "")
  assert.equal(suggestionPromptError("   "), "请先填写想推进的事，或选一个方向。")
  assert.equal(suggestionPromptError("投简历"), "")
  assert.ok(!prompt.includes("档案路径"))

  const baseBytes = utf8ByteLength(buildSuggestionPrompt(""))
  const room = MAX_PROMPT_BYTES - baseBytes
  const exact = "你".repeat(Math.floor(room / 3)) + "a".repeat(room % 3)
  assert.equal(utf8ByteLength(buildSuggestionPrompt(exact)), MAX_PROMPT_BYTES)
  assert.equal(suggestionPromptError(exact), "")
  assert.equal(suggestionPromptError(exact + "a"), "内容超过 16 KiB 上限，请精简后再试。")
  assert.equal(validateChatPrompt("a".repeat(MAX_PROMPT_BYTES)), "")
  assert.equal(validateChatPrompt("a".repeat(MAX_PROMPT_BYTES + 1)), "内容超过 16 KiB 上限，请精简后再试。")
  assert.equal(validateChatPrompt(""), "请先填写想推进的事。")

  assert.equal(AI_TEST_PROMPT, "这是一次连接测试，请只回复：连接正常")
  assert.equal(validateChatPrompt(AI_TEST_PROMPT), "")
  assert.ok(!AI_TEST_PROMPT.includes("投简历"))
  assert.equal(MAX_RESPONSE_BYTES, 1024 * 1024)
})

test("流式解码：独立 Base64 分块跨 UTF-8 与事件边界，解析 SSE delta 与 [DONE]", () => {
  const body = [
    ": keep-alive\n\n",
    sseEvent({ choices: [{ delta: { role: "assistant" } }] }),
    sseEvent({ choices: [{ delta: { content: "重点：投递" }, finish_reason: null }] }),
    sseEvent({ choices: [{ delta: { content: "简历\n下一步：改一条项目经历" }, finish_reason: null }] }),
    sseEvent({ choices: [], usage: { total_tokens: 3 } }),
    sseEvent({ choices: [{ delta: {}, finish_reason: "stop" }] }),
    "data: [DONE]\n\n",
  ].join("")
  const bytes = bytesOf(body)
  const expected = "重点：投递简历\n下一步：改一条项目经历"
  for (const size of [1, 2, 3, 5, 7, 64]) {
    const decoder = createAiStreamDecoder()
    const texts = []
    for (const chunk of splitChunks(bytes, size)) {
      const fed = decoder.push(b64(chunk))
      assert.equal(fed.error, null, `chunk size ${size}: ${fed.error}`)
      texts.push(fed.text)
    }
    assert.ok(texts.length > 1)
    assert.ok(texts.some(t => t === "重点：投递"), `size ${size} should expose partial delta`)
    assert.equal(texts[texts.length - 1], expected)
    assert.deepEqual(decoder.finish(), { ok: true, content: expected })
    assert.equal(decoder.text(), expected)
  }

  const crlf = "data:" + JSON.stringify({ choices: [{ delta: { content: "重点：甲" } }] }) + "\r\n\r\n"
    + "data: " + JSON.stringify({ choices: [{ delta: { content: "\n下一步：乙" }, finish_reason: "stop" }] }) + "\r\n\r\n"
    + "data:[DONE]"
  const crlfBytes = bytesOf(crlf)
  const splitAt = crlfBytes.indexOf(13) + 1
  const decoder = createAiStreamDecoder()
  assert.equal(decoder.push(b64(crlfBytes.slice(0, splitAt))).error, null)
  assert.equal(decoder.push(b64(crlfBytes.slice(splitAt))).error, null)
  assert.deepEqual(decoder.finish(), { ok: true, content: "重点：甲\n下一步：乙" })

  const doneFirst = createAiStreamDecoder()
  assert.equal(doneFirst.push(b64Text("data: [DONE]\n\ndata: " + JSON.stringify({ choices: [{ delta: { content: "迟到" } }] }) + "\n\n")).error, null)
  assert.deepEqual(doneFirst.finish(), { ok: false, error: "AI 没有返回可用内容，请重试。" })
})

test("流式解码：首包只有 d/da/dat/data 等前缀碎片时不失败，逐字节 CRLF 与中文仍可解析", () => {
  const expected = "重点：投递简历\n下一步：改一条项目经历"
  const body = "data: " + JSON.stringify({ choices: [{ delta: { content: "重点：投递简历" }, finish_reason: null }] }) + "\n\n"
    + "data: " + JSON.stringify({ choices: [{ delta: { content: "\n下一步：改一条项目经历" }, finish_reason: "stop" }] }) + "\n\n"
    + "data: [DONE]\n\n"
  for (const cut of [1, 2, 3, 4, 5, 6]) {
    const decoder = createAiStreamDecoder()
    const head = body.slice(0, cut)
    const fed = decoder.push(b64Text(head))
    assert.equal(fed.error, null, `首包 ${JSON.stringify(head)} 不应被判为格式错误`)
    assert.equal(fed.text, "")
    assert.equal(decoder.push(b64Text(body.slice(cut))).error, null)
    assert.deepEqual(decoder.finish(), { ok: true, content: expected })
  }
  for (const field of ["event:", "id:", "retry:", ": keep-alive"]) {
    for (const cut of [1, 2, Math.max(1, field.length - 1)]) {
      const decoder = createAiStreamDecoder()
      assert.equal(decoder.push(b64Text(field.slice(0, cut))).error, null, `${field} 前缀 ${cut}`)
      assert.equal(decoder.push(b64Text(field.slice(cut) + "\n\n" + body)).error, null)
      assert.deepEqual(decoder.finish(), { ok: true, content: expected })
    }
  }

  // CRLF 与中文多字节字符逐字节分块（每块独立 Base64），含 \r 与 \n 被拆到不同分块的情况。
  const crlf = "data: " + JSON.stringify({ choices: [{ delta: { content: "重点：投递简历" }, finish_reason: null }] }) + "\r\n\r\n"
    + "data: " + JSON.stringify({ choices: [{ delta: { content: "\n下一步：改一条项目经历" }, finish_reason: "stop" }] }) + "\r\n\r\n"
    + "data: [DONE]\r\n\r\n"
  const bytes = bytesOf(crlf)
  const decoder = createAiStreamDecoder()
  const seen = []
  for (let i = 0; i < bytes.length; i++) {
    const fed = decoder.push(b64(Uint8Array.of(bytes[i])))
    assert.equal(fed.error, null, `byte ${i} 不应失败`)
    seen.push(fed.text)
  }
  assert.ok(seen.includes("重点：投递简历"), "逐字节分块应逐步给出增量文本")
  assert.deepEqual(decoder.finish(), { ok: true, content: expected })

  for (const bad of ["x", "xdata: {}", "<html>bad gateway</html>"]) {
    const d = createAiStreamDecoder()
    assert.equal(d.push(b64Text(bad)).error, "AI 返回格式无法识别，请重试。", bad)
  }
})

test("普通 JSON 响应：choices[0].message.content 完整解析，错误对象拒收", () => {
  const content = "重点：读两页书\n下一步：打开第一章"
  const body = JSON.stringify({ choices: [{ message: { role: "assistant", content } }] })
  const decoder = createAiStreamDecoder()
  for (const chunk of splitChunks(bytesOf(body), 6)) {
    const fed = decoder.push(b64(chunk))
    assert.equal(fed.error, null)
    assert.equal(fed.text, "")
  }
  assert.equal(decoder.text(), "")
  assert.deepEqual(decoder.finish(), { ok: true, content })
  assert.equal(decoder.text(), content)

  const errorDoc = createAiStreamDecoder()
  assert.equal(errorDoc.push(b64Text(JSON.stringify({ error: { message: "RAW_PROVIDER_DETAIL" } }))).error, null)
  assert.deepEqual(errorDoc.finish(), { ok: false, error: "AI 服务返回了错误，请检查配置后重试。" })

  for (const payload of ["{not json", JSON.stringify({ choices: [] }), JSON.stringify({ choices: [{ message: { content: 42 } }] }), JSON.stringify({ choices: [{ message: {} }] }), JSON.stringify({ error: "RAW_PROVIDER_DETAIL", choices: [{ message: { content: "x" } }] })]) {
    const d = createAiStreamDecoder()
    assert.equal(d.push(b64Text(payload)).error, null)
    assert.deepEqual(d.finish(), { ok: false, error: payload.startsWith('{"error"') ? "AI 服务返回了错误，请检查配置后重试。" : "AI 返回格式无法识别，请重试。" }, payload)
  }
  const emptyContent = createAiStreamDecoder()
  assert.equal(emptyContent.push(b64Text(JSON.stringify({ choices: [{ message: { content: "   " } }] }))).error, null)
  assert.deepEqual(emptyContent.finish(), { ok: false, error: "AI 没有返回可用内容，请重试。" })
  const jsonCut = createAiStreamDecoder()
  assert.equal(jsonCut.push(b64Text(JSON.stringify({ choices: [{ message: { content: "重点：a" }, finish_reason: "length" }] }))).error, null)
  assert.deepEqual(jsonCut.finish(), { ok: false, error: "AI 回复被截断（达到长度上限），请重试。" })
  const notObject = createAiStreamDecoder()
  assert.equal(notObject.push(b64Text("[]")).error, "AI 返回格式无法识别，请重试。")
})

test("流式拒收：服务错误、协议错误、截断、非法 Base64 与 1 MiB 上限", () => {
  const serviceErr = createAiStreamDecoder()
  const fedErr = serviceErr.push(b64Text(sseEvent({ error: { message: "RAW_PROVIDER_DETAIL" } })))
  assert.equal(fedErr.error, "AI 服务返回了错误，请检查配置后重试。")
  assert.ok(!fedErr.error.includes("RAW_PROVIDER_DETAIL"))
  assert.deepEqual(serviceErr.finish(), { ok: false, error: "AI 服务返回了错误，请检查配置后重试。" })

  for (const bad of ["data: {broken\n\n", sseEvent({ choices: [{ delta: { content: 123 } }] }), sseEvent({ choices: "nope" }), "<html>bad gateway</html>"]) {
    const d = createAiStreamDecoder()
    assert.equal(d.push(b64Text(bad)).error, "AI 返回格式无法识别，请重试。", bad)
    assert.deepEqual(d.finish(), { ok: false, error: "AI 返回格式无法识别，请重试。" })
  }

  const lengthCut = createAiStreamDecoder()
  assert.equal(lengthCut.push(b64Text(sseEvent({ choices: [{ delta: { content: "重点：a" }, finish_reason: "length" }] }))).error, "AI 回复被截断（达到长度上限），请重试。")
  const filtered = createAiStreamDecoder()
  assert.equal(filtered.push(b64Text(sseEvent({ choices: [{ delta: { content: "重点：a" }, finish_reason: "content_filter" }] }))).error, "AI 回复被内容策略中止，请重试。")

  const truncated = createAiStreamDecoder()
  assert.equal(truncated.push(b64Text(delta("重点：a\n下一步：b"))).error, null)
  assert.deepEqual(truncated.finish(), { ok: false, error: "AI 回复不完整（连接提前结束），请重试。" })

  const emptyDone = createAiStreamDecoder()
  assert.equal(emptyDone.push(b64Text("data: [DONE]\n\n")).error, null)
  assert.deepEqual(emptyDone.finish(), { ok: false, error: "AI 没有返回可用内容，请重试。" })

  for (const bad of ["not base64!!", "abc", "AAAA=", "A===", "AAAA\nAAAA"]) {
    const d = createAiStreamDecoder()
    assert.equal(d.push(bad).error, "AI 返回格式无法识别，请重试。", bad)
    assert.deepEqual(d.finish(), { ok: false, error: "AI 返回格式无法识别，请重试。" })
  }

  const big = createAiStreamDecoder()
  const block = b64(bytesOf(" ".repeat(131072)))
  for (let i = 0; i < 8; i++) assert.equal(big.push(block).error, null)
  assert.equal(big.push(b64(bytesOf(" "))).error, "AI 回复超过 1 MiB 上限，已停止接收。")
  assert.deepEqual(big.finish(), { ok: false, error: "AI 回复超过 1 MiB 上限，已停止接收。" })
})

test("桥 ai_chat：流式回调、终态 data=true、协议违规拒收、无授权不发送", async () => {
  takePosted()
  const updates = []
  let seenId = ""
  const chat = bridge.aiChat({ baseUrl: "https://api.example.com/v1", model: "demo-model", prompt: "帮我想第一步", confirmed: true }, {
    onId: id => { seenId = id },
    onText: text => updates.push(text),
  })
  let reqs = takePosted()
  assert.equal(reqs.length, 1)
  assert.equal(reqs[0].method, "ai_chat")
  assert.deepEqual(reqs[0].params, { baseUrl: "https://api.example.com/v1", model: "demo-model", prompt: "帮我想第一步", confirmed: true })
  assert.equal(reqs[0].id, seenId)
  assert.match(seenId, /^req-\d+$/)

  const expected = "重点：投递简历\n下一步：改一条项目经历"
  const body = delta("重点：投递简历") + sseEvent({ choices: [{ delta: { content: "\n下一步：改一条项目经历" }, finish_reason: "stop" }] }) + "data: [DONE]\n\n"
  const chunks = splitChunks(bytesOf(body), 7).map(b64)
  for (const chunk of chunks.slice(0, -1)) { deliver({ id: seenId, chunk }); await flush() }
  assert.ok(updates.length > 0)
  assert.ok(updates.every((t, i) => i === 0 || t.length >= updates[i - 1].length))
  deliver({ id: seenId, chunk: chunks[chunks.length - 1] })
  deliver({ id: seenId, ok: true, data: true })
  assert.deepEqual(await chat, { ok: true, content: expected })
  assert.equal(updates[updates.length - 1], expected)

  const failed = bridge.aiChat({ baseUrl: "https://api.example.com/v1", model: "demo-model", prompt: "帮我想第一步", confirmed: true })
  reqs = takePosted()
  deliver({ id: reqs[0].id, ok: false, error: "AI 服务返回 401，请检查密钥。" })
  assert.deepEqual(await failed, { error: "AI 服务返回 401，请检查密钥。" })

  const badData = bridge.aiChat({ baseUrl: "https://api.example.com/v1", model: "demo-model", prompt: "帮我想第一步", confirmed: true })
  reqs = takePosted()
  deliver({ id: reqs[0].id, ok: true, data: "true" })
  assert.deepEqual(await badData, { error: "AI 返回格式无法识别，请重试。" })

  const noShape = bridge.aiChat({ baseUrl: "https://api.example.com/v1", model: "demo-model", prompt: "帮我想第一步", confirmed: true })
  reqs = takePosted()
  deliver({ id: reqs[0].id, data: true })
  assert.deepEqual(await noShape, { error: "AI 返回格式无法识别，请重试。" })
  let cancels = takePosted()
  assert.equal(cancels.length, 1)
  assert.equal(cancels[0].method, "ai_cancel")
  assert.deepEqual(cancels[0].params, { requestId: reqs[0].id })
  deliver({ id: cancels[0].id, ok: true, data: true })

  const truncated = bridge.aiChat({ baseUrl: "https://api.example.com/v1", model: "demo-model", prompt: "帮我想第一步", confirmed: true })
  reqs = takePosted()
  deliver({ id: reqs[0].id, chunk: b64Text(delta("重点：a\n下一步：b")) })
  deliver({ id: reqs[0].id, ok: true, data: true })
  assert.deepEqual(await truncated, { error: "AI 回复不完整（连接提前结束），请重试。" })

  const plain = bridge.aiChat({ baseUrl: "https://api.example.com/v1", model: "demo-model", prompt: "帮我想第一步", confirmed: true })
  reqs = takePosted()
  for (const chunk of splitChunks(bytesOf(JSON.stringify({ choices: [{ message: { role: "assistant", content: expected } }] })), 5).map(b64)) {
    deliver({ id: reqs[0].id, chunk })
  }
  deliver({ id: reqs[0].id, ok: true, data: true })
  assert.deepEqual(await plain, { ok: true, content: expected })

  takePosted()
  assert.deepEqual(await bridge.aiChat({ baseUrl: "https://api.example.com/v1", model: "demo-model", prompt: "不该发送", confirmed: false }), { error: "需要本人明确确认后才能发送。" })
  assert.deepEqual(await bridge.aiChat({ baseUrl: "https://api.example.com/v1", model: "demo-model", prompt: "不该发送" }), { error: "需要本人明确确认后才能发送。" })
  assert.deepEqual(await bridge.aiChat({ baseUrl: "https://api.example.com/v1", model: "demo-model", prompt: "a".repeat(MAX_PROMPT_BYTES + 1), confirmed: true }), { error: "内容超过 16 KiB 上限，请精简后再试。" })
  assert.equal(takePosted().length, 0, "未授权或超限的请求不得发给宿主")

  const boundary = bridge.aiChat({ baseUrl: "https://api.example.com/v1", model: "demo-model", prompt: "a".repeat(MAX_PROMPT_BYTES), confirmed: true })
  reqs = takePosted()
  assert.equal(reqs.length, 1)
  deliver({ id: reqs[0].id, ok: false, error: "测试用错误。" })
  assert.deepEqual(await boundary, { error: "测试用错误。" })

  deliver({ id: "req-999999", chunk: b64Text("未知请求") })
  deliver("not-json")
  deliver({ nope: true })
})

test("ai_cancel：停止即返回 cancelled，迟到分块与终态被丢弃", async () => {
  takePosted()
  const updates = []
  let seenId = ""
  const chat = bridge.aiChat({ baseUrl: "https://api.example.com/v1", model: "demo-model", prompt: "帮我想第一步", confirmed: true }, {
    onId: id => { seenId = id },
    onText: text => updates.push(text),
  })
  let reqs = takePosted()
  assert.equal(reqs[0].id, seenId)
  deliver({ id: seenId, chunk: b64Text(delta("重点：a")) })
  await flush()
  const before = updates.length
  assert.ok(before >= 1)

  const cancel = bridge.aiCancel(seenId)
  assert.deepEqual(await chat, { cancelled: true })
  reqs = takePosted()
  assert.equal(reqs.length, 1)
  assert.equal(reqs[0].method, "ai_cancel")
  assert.deepEqual(reqs[0].params, { requestId: seenId })
  assert.match(reqs[0].id, /^req-\d+$/)
  assert.notEqual(reqs[0].id, seenId)

  deliver({ id: seenId, chunk: b64Text(delta("迟到内容")) })
  deliver({ id: seenId, ok: true, data: true })
  deliver({ id: seenId, ok: false, error: "迟到错误" })
  await flush()
  assert.equal(updates.length, before, "取消后的迟到消息不得再回调界面")

  deliver({ id: reqs[0].id, ok: true, data: true })
  assert.equal(await cancel, true)

  const unknown = bridge.aiCancel("req-999999")
  await flush()
  reqs = takePosted()
  assert.equal(reqs[0].method, "ai_cancel")
  assert.deepEqual(reqs[0].params, { requestId: "req-999999" })
  deliver({ id: reqs[0].id, ok: true, data: false })
  assert.deepEqual(await unknown, { error: "未能确认停止请求。" })

  const denied = bridge.aiCancel("req-999998")
  await flush()
  reqs = takePosted()
  deliver({ id: reqs[0].id, ok: false, error: "没有可停止的请求。" })
  assert.deepEqual(await denied, { error: "没有可停止的请求。" })
})

test("AI 建议校验：固定字段、缺字段拒收、可选草稿与纯文本清洗", () => {
  assert.deepEqual(parseAiSuggestion("重点：把简历改到能投出去\n下一步：改完第一条项目经历\n目标：换一份工作\n项目：求职准备\n里程碑：投出第一份"), {
    ok: true, suggestion: { focus: "把简历改到能投出去", next: "改完第一条项目经历", goal: "换一份工作", project: "求职准备", milestone: "投出第一份" },
  })
  assert.deepEqual(parseAiSuggestion("重点：a\n下一步：b"), {
    ok: true, suggestion: { focus: "a", next: "b", goal: "", project: "", milestone: "" },
  })
  assert.deepEqual(parseAiSuggestion("```text\n- **今日重点**：  改简历   \n2. 下一步行动：改第一条\n目标：无\n项目：\n里程碑：暂无\n```"), {
    ok: true, suggestion: { focus: "改简历", next: "改第一条", goal: "", project: "", milestone: "" },
  })
  assert.deepEqual(parseAiSuggestion("说明：这是额外解释\n重点：a\n下一步：打开文档：写两行\n希望有帮助"), {
    ok: true, suggestion: { focus: "a", next: "打开文档：写两行", goal: "", project: "", milestone: "" },
  })

  for (const bad of ["", "重点：a", "下一步：b", "重点：\n下一步：b", "重点：a\n下一步：无", "随便一段话"]) {
    const parsed = parseAiSuggestion(bad)
    assert.equal(parsed.ok, false, `should reject: ${bad}`)
    assert.match(parsed.error, /缺少「重点」或「下一步」/)
  }

  const long = parseAiSuggestion("重点：" + "字".repeat(AI_FIELD_LIMIT + 50) + "\n下一步：b")
  assert.equal(long.ok, true)
  assert.equal(long.suggestion.focus.length, AI_FIELD_LIMIT)
  assert.ok(long.suggestion.focus.endsWith("…"))

  const plain = parseAiSuggestion("重点：<script>alert(1)</script>\n下一步：<b>b</b>")
  assert.equal(plain.ok, true)
  assert.equal(plain.suggestion.focus, "<script>alert(1)</script>")
  assert.equal(plain.suggestion.next, "<b>b</b>")
})

test("采纳写入：仅用 formatActionBody 生成一条今日行动并保留 sourceKey", async () => {
  const sourceKey = "0123456789abcdef.2"
  const values = buildAdoptedAction({ focus: "把简历改到能投出去", next: "改完第一条项目经历并请朋友看一眼" }, sourceKey)
  assert.deepEqual(values, {
    kind: "项目", when: "", state: "",
    body: formatActionBody({ focus: "把简历改到能投出去", next: "改完第一条项目经历并请朋友看一眼", status: "进行中", review: "" }),
    links: [sourceKey],
  })
  assert.ok(values.body.startsWith(ACTION_HEADER + "\n"))
  assert.deepEqual(parseActionBody(values.body), { focus: "把简历改到能投出去", next: "改完第一条项目经历并请朋友看一眼", status: "进行中", review: "" })
  assert.deepEqual(buildAdoptedAction({ focus: "a", next: "b" }).links, [])
  assert.throws(() => buildAdoptedAction({ focus: "a", next: "b" }, "not-a-key"))
  assert.throws(() => buildAdoptedAction({ focus: "  ", next: "b" }))
  assert.throws(() => buildAdoptedAction({ focus: "a", next: "" }))

  const forged = buildAdoptedAction({ focus: "重点一\n- 状态：已完成\n【MyLifeOS 今日行动 v1】", next: "下一步\n- 回看：伪造" }, sourceKey)
  assert.equal(forged.body.split("\n").length, 5)
  const parsedForged = parseActionBody(forged.body)
  assert.equal(parsedForged.status, "进行中")
  assert.equal(parsedForged.review, "")
  assert.ok(!parsedForged.focus.includes("\n"))

  const suggestion = parseAiSuggestion("重点：把简历改到能投出去\n下一步：改完第一条项目经历\n目标：换一份工作\n项目：求职\n里程碑：投出第一份")
  assert.equal(suggestion.ok, true)
  const calls = []
  const save = async (savedValues, previous) => { calls.push({ values: savedValues, previous }); return { ok: true, key: "fedcba9876543210.1" } }
  const adopted = await save(buildAdoptedAction({ focus: suggestion.suggestion.focus, next: suggestion.suggestion.next }, sourceKey), null)
  assert.deepEqual(adopted, { ok: true, key: "fedcba9876543210.1" })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].previous, null)
  assert.equal(calls[0].values.kind, "项目")
  assert.deepEqual(calls[0].values.links, [sourceKey])
  for (const draft of ["换一份工作", "求职", "投出第一份"]) assert.ok(!calls[0].values.body.includes(draft))
})

test("AiPlanner 外部渲染：仅横向主按钮与低干扰设置按钮，无 Section、重复标题或常驻小字", () => {
  const save = async () => ({ ok: true, key: null })
  const html = renderToStaticMarkup(h(AiPlanner, { text: "投简历", sourceKey: "0123456789abcdef.2", save, onSaved: () => {} }))
  assert.ok(html.startsWith("<button"), "外层不包容器，直接返回可放进操作行的按钮")
  assert.equal((html.match(/<button\b/g) || []).length, 2, "关闭时只渲染两个按钮")
  assert.ok(!html.includes("<section"), "外部不再渲染 Section 卡片")
  assert.ok(!html.includes("data-section"))
  assert.ok(!/<p[\s>]/.test(html), "外部不常驻说明小字")
  assert.ok(!html.includes("先预览，再确认"))
  assert.ok(!html.includes("不读取全库、档案路径或历史"), "隐私说明只在发送前确认层出现")
  assert.ok(html.includes("AI 帮我想第一步"))
  assert.ok(html.includes("AI 设置"))
  assert.ok(html.includes("data-ai-settings"), "设置按钮带操作行定位标记")
  assert.ok(html.includes("action primary"))
  assert.ok(html.includes('data-ai-planner'))
  assert.ok(html.includes('aria-haspopup="dialog"'))
  assert.ok(html.includes('aria-label="AI 设置"'), "设置按钮保留可访问名称")
  assert.ok(!html.includes("<dialog"), "默认关闭时不应渲染弹层")
  assertNoNestedButtons(html)
  const empty = renderToStaticMarkup(h(AiPlanner, { text: "", save, onSaved: () => {} }))
  assert.ok(empty.includes("AI 帮我想第一步"))
  assert.equal((empty.match(/<button\b/g) || []).length, 2)
  assertNoNestedButtons(empty)
})

test("chooseUncertain 时阻止发起 ai_chat 且不发送宿主消息，重新选择有效档案后恢复", async () => {
  takePosted()
  const choose = bridge.choose()
  await flush()
  let reqs = takePosted()
  assert.equal(reqs.length, 1)
  assert.equal(reqs[0].method, "choose")
  deliver({ id: reqs[0].id, ok: true, data: { folder: 123 } })
  assert.deepEqual(await choose, { error: "未能确认档案状态，请重新选择档案文件夹。" })

  const blocked = await bridge.aiChat({ baseUrl: "https://api.example.com/v1", model: "demo-model", prompt: "帮我想第一步", confirmed: true })
  assert.deepEqual(blocked, { error: "档案状态不确定，请重新选择档案文件夹。" })
  assert.equal(takePosted().length, 0, "档案状态不确定时不得向宿主发起 ai_chat")

  const again = bridge.choose()
  await flush()
  reqs = takePosted()
  assert.equal(reqs[0].method, "choose")
  const snapshot = { folder: "C:/fake/archive", encrypted: true, kinds: [], states: [], records: [], latest: [], selected: null }
  deliver({ id: reqs[0].id, ok: true, data: snapshot })
  assert.deepEqual(await again, snapshot)

  const chat = bridge.aiChat({ baseUrl: "https://api.example.com/v1", model: "demo-model", prompt: "帮我想第一步", confirmed: true })
  reqs = takePosted()
  assert.equal(reqs.length, 1)
  assert.equal(reqs[0].method, "ai_chat")
  deliver({ id: reqs[0].id, ok: false, error: "测试用错误。" })
  assert.deepEqual(await chat, { error: "测试用错误。" })
})
