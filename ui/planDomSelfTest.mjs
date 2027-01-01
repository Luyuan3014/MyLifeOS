import assert from "node:assert/strict"
import { test } from "node:test"
import { createServer } from "node:http"
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"

// 真实 React DOM（本机 Edge 无头 + CDP）+ 真实 bridge.ts（经模拟 window.chrome.webview 传输）+ 本机 HTTP 模拟 AI + 隔离临时目录落盘的交互回归。
// 仅写 OS 临时目录，不触碰用户档案、Windows 凭据或真实外部 AI，不新增生产依赖。
const uiDir = dirname(fileURLToPath(import.meta.url))
const require = createRequire(join(uiDir, "package.json"))
const esbuild = require("esbuild")

function findEdge() {
  const candidates = [
    process.env["ProgramFiles(x86)"] ? join(process.env["ProgramFiles(x86)"], "Microsoft", "Edge", "Application", "msedge.exe") : "",
    process.env.ProgramFiles ? join(process.env.ProgramFiles, "Microsoft", "Edge", "Application", "msedge.exe") : "",
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "Microsoft", "Edge", "Application", "msedge.exe") : "",
  ].filter(Boolean)
  const found = candidates.find(p => existsSync(p))
  if (!found) throw new Error("未找到本机 Microsoft Edge，无法运行真实 DOM 交互回归。")
  return found
}

const tmpDir = mkdtempSync(join(tmpdir(), "mylifeos-plan-dom-test-"))
const archiveDir = join(tmpDir, "isolated-archive")
const profileDir = join(tmpDir, "edge-profile")
const outFile = join(tmpDir, "app.js")
const sourceKeySeed = "1111111111111111.1"

function entryFor(item) {
  return {
    uid: item.uid, version: 1, key: `${item.uid}.1`, kind: item.kind || "经历",
    created: "2026-12-30T12:00:00+08:00", when: item.when || "", state: item.state || "",
    links: [...(item.links || [])], body: item.body || "", review: false,
  }
}
function isPlanUid(value) {
  return typeof value === "string" && /^[0-9a-f]{16}$/.test(value)
}
function writeRecord(rec) {
  if (!rec || !isPlanUid(rec.uid) || !Number.isInteger(rec.version) || rec.version < 1 || rec.key !== `${rec.uid}.${rec.version}`) {
    throw new Error("拒绝写入非法版本记录标识")
  }
  const fileName = `${rec.uid}.${rec.version}.md`
  if (!/^[0-9a-f]{16}\.[1-9][0-9]*\.md$/.test(fileName)) throw new Error("拒绝写入非法版本文件名")
  mkdirSync(archiveDir, { recursive: true })
  writeFileSync(join(archiveDir, fileName), rec.body, { encoding: "utf8", flag: "wx" })
  const indexFile = join(archiveDir, "index.json")
  const list = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, "utf8")) : []
  list.push(rec)
  writeFileSync(indexFile, JSON.stringify(list, null, 2), "utf8")
}
function readIndex() {
  const indexFile = join(archiveDir, "index.json")
  return existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, "utf8")) : []
}
function readSnapshot() {
  const records = readIndex().filter(r => existsSync(join(archiveDir, `${r.key}.md`)))
  return { folder: "隔离规划测试档案", encrypted: true, kinds: [], states: [], records, latest: records.map(r => r.key), selected: null }
}

let server = null
let edgeProc = null
let cdpWs = null

async function cleanup() {
  try { cdpWs?.close() } catch {}
  if (edgeProc && edgeProc.exitCode === null) {
    try { edgeProc.kill() } catch {}
  }
  await new Promise(r => setTimeout(r, 300))
  if (server) await new Promise(r => server.close(r))
  try { rmSync(tmpDir, { recursive: true, force: true }) } catch {}
}

test("AiPlanner 真实 DOM：确认发送后四行可见、编辑预览一次写入四项落盘、关闭重开无陈旧来源", { timeout: 90000 }, async () => {
  try {
    writeRecord(entryFor({ uid: "1111111111111111", kind: "经历", body: "前期调研经历原文" }))

    const entry = `
import { useEffect, useMemo, useState } from "react"
import { createRoot } from "react-dom/client"
import { AiPlanner } from "./AiPlanner"
import { bridge } from "./bridge"
import { validatePlanBatchOutcomeMatch } from "./planReview"

function Harness() {
  const [snap, setSnap] = useState(() => window.__INITIAL_SNAPSHOT__)
  const [composerText, setComposerText] = useState("推进季度产品发布")
  const [sourceKey, setSourceKey] = useState(${JSON.stringify(sourceKeySeed)})
  useEffect(() => { window.__harnessReady = true }, [])
  const all = useMemo(() => {
    const m = {}
    for (const r of snap.records) m[r.key] = r
    return m
  }, [snap])
  const save = async (values, prev) => {
    const r = await bridge.save(values, prev ?? null)
    if ("error" in r) return { ok: false, error: r.error }
    setSnap(r)
    return { ok: true, key: r.selected ?? null }
  }
  const planBatch = async input => {
    const r = await bridge.planSave(input)
    if (!("error" in r)) {
      const mismatch = validatePlanBatchOutcomeMatch(input.batchId, input.items, r)
      if (mismatch) return { error: mismatch, uncertain: true }
      setSnap(r.snapshot)
    }
    return r
  }
  const refreshArchive = async () => {
    const r = await bridge.refresh()
    if (!("error" in r)) setSnap(r)
    return r
  }
  return (
    <div>
      <output data-test-composer>{composerText}</output>
      <output data-test-source>{sourceKey}</output>
      <output data-test-record-count>{snap.records.length}</output>
      <AiPlanner
        text={composerText}
        sourceKey={sourceKey || undefined}
        save={save}
        onSaved={() => { setComposerText(""); setSourceKey("") }}
        book={snap}
        rows={snap.records}
        all={all}
        planBatch={planBatch}
        refreshArchive={refreshArchive}
        defaultFullPlan={true}
        triggerLabel="AI 帮我想第一步"
      />
    </div>
  )
}
createRoot(document.getElementById("root")).render(<Harness />)
`
    esbuild.buildSync({
      stdin: { contents: entry, resolveDir: uiDir, loader: "tsx" },
      bundle: true, platform: "browser", format: "iife", outfile: outFile, jsx: "automatic", logLevel: "silent",
    })

    const mockSuggestion = "目标：推出首个付费版本\n项目：发布冲刺项目\n里程碑：完成内测发布\n重点：整理发布清单\n下一步：核对安装包签名"
    const aiHttpRequests = []
    const htmlPage = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>Plan DOM SelfTest</title></head>
<body><div id="root"></div>
<script>
window.__INITIAL_SNAPSHOT__ = ${JSON.stringify(readSnapshot())};
window.__hostCalls = [];
window.confirm = msg => { (window.__confirmCalls = window.__confirmCalls || []).push(String(msg)); return false };
(function () {
  const listeners = new Set();
  const emit = obj => { const raw = JSON.stringify(obj); for (const fn of [...listeners]) fn({ data: raw }); };
  const b64 = bytes => { let s = ""; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s); };
  async function handle(msg) {
    const { id, method, params } = msg;
    window.__hostCalls.push({ method, params });
    if (method === "ai_config") {
      emit({ id, ok: true, data: { baseUrl: location.origin + "/v1", model: "local-mock-plan", hasKey: false } });
      return;
    }
    if (method === "ai_cancel") { emit({ id, ok: true, data: true }); return; }
    if (method === "ai_chat") {
      try {
        const res = await fetch(params.baseUrl + "/chat/completions", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ model: params.model, stream: true, messages: [{ role: "user", content: params.prompt }] }),
        });
        if (!res.ok) { emit({ id, ok: false, error: "模拟 AI HTTP " + res.status }); return; }
        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          for (let off = 0; off < value.length; off += 17) emit({ id, chunk: b64(value.subarray(off, Math.min(off + 17, value.length))) });
        }
        emit({ id, ok: true, data: true });
      } catch (e) { emit({ id, ok: false, error: String((e && e.message) || e) }); }
      return;
    }
    if (method === "plan_save" || method === "save") {
      const r = await fetch("/__host/" + method, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(params) });
      const payload = await r.json();
      emit(Object.assign({ id }, payload));
      return;
    }
    if (method === "refresh") {
      const r = await fetch("/__host/refresh");
      const payload = await r.json();
      emit(Object.assign({ id }, payload));
    }
  }
  const webview = {
    addEventListener(type, fn) { if (type === "message") listeners.add(fn); },
    removeEventListener(type, fn) { listeners.delete(fn); },
    postMessage(raw) { handle(JSON.parse(raw)).catch(e => console.error(e)); },
  };
  window.chrome = Object.assign(window.chrome || {}, { webview });
})();
</script>
<script src="/app.js"></script>
</body></html>`

    const postRoutes = new Set(["/v1/chat/completions", "/__host/plan_save", "/__host/save"])
    const sendJson = (res, status, obj) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" })
      res.end(JSON.stringify(obj))
    }
    server = createServer(async (req, res) => {
      try {
        const method = req.method || "GET"
        const expectedHost = `127.0.0.1:${server.address().port}`
        const expectedOrigin = `http://${expectedHost}`
        if (method !== "GET" && method !== "POST") return sendJson(res, 405, { ok: false, error: "仅允许 GET 或 POST" })
        if (req.headers.host !== expectedHost) return sendJson(res, 403, { ok: false, error: "拒绝非本服务 Host" })
        if (method === "POST") {
          if (req.headers.origin !== expectedOrigin) return sendJson(res, 403, { ok: false, error: "仅允许本次本机页面同源 POST" })
          const pathname = new URL(req.url || "/", expectedOrigin).pathname
          if (!postRoutes.has(pathname)) return sendJson(res, 404, { ok: false, error: "未知 POST 路径" })
        } else if (!["/", "/app.js", "/__host/refresh"].includes(new URL(req.url || "/", expectedOrigin).pathname)) {
          return sendJson(res, 404, { ok: false, error: "未知 GET 路径" })
        }
        const chunks = []
        for await (const c of req) chunks.push(c)
        const rawBody = Buffer.concat(chunks).toString("utf8")
        const url = new URL(req.url || "/", expectedOrigin)
        const parseJsonBody = () => {
          try {
            const v = JSON.parse(rawBody)
            return v && typeof v === "object" && !Array.isArray(v) ? v : null
          } catch { return null }
        }

        if (method === "GET" && url.pathname === "/") {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
          res.end(htmlPage)
          return
        }
        if (method === "GET" && url.pathname === "/app.js") {
          res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" })
          res.end(readFileSync(outFile))
          return
        }
        if (method === "POST" && url.pathname === "/v1/chat/completions") {
          const parsed = parseJsonBody()
          if (!parsed) return sendJson(res, 400, { ok: false, error: "AI 请求 JSON 非法" })
          aiHttpRequests.push(parsed)
          const sse = `data: ${JSON.stringify({ choices: [{ delta: { content: mockSuggestion } }] })}\n\ndata: [DONE]\n\n`
          const bytes = Buffer.from(sse, "utf8")
          res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" })
          for (let off = 0; off < bytes.length; off += 23) {
            if (res.destroyed) return
            res.write(bytes.subarray(off, Math.min(off + 23, bytes.length)))
            await new Promise(r => setTimeout(r, 4))
          }
          res.end()
          return
        }
        if (method === "POST" && url.pathname === "/__host/plan_save") {
          const input = parseJsonBody()
          if (!input) return sendJson(res, 400, { ok: false, error: "plan_save JSON 非法" })
          // 整批预检先于任何写盘：任一条目 uid 非 16 位小写十六进制或重复即整批拒绝、零写入
          if (input.confirmed !== true || !Array.isArray(input.items) || input.items.length < 1 || input.items.length > 64 ||
              input.items.some(it => !it || typeof it !== "object" || !isPlanUid(it.uid)) ||
              new Set(input.items.map(it => it.uid)).size !== input.items.length) {
            return sendJson(res, 400, { ok: false, error: "整批预检失败：uid 须为 16 位小写十六进制且不重复，已拒绝写入" })
          }
          const items = []
          for (const it of input.items) {
            const key = `${it.uid}.1`
            const existing = readIndex().find(r => r.key === key)
            if (existing) {
              const same = existing.kind === it.kind && (existing.when || "") === (it.when || "") &&
                (existing.state || "") === (it.state || "") && existing.body === it.body &&
                JSON.stringify(existing.links || []) === JSON.stringify(it.links || [])
              items.push(same
                ? { item_id: it.item_id, ok: true, reused: true, key, error: "" }
                : { item_id: it.item_id, ok: false, reused: false, key: "", error: "同编号已存在不同内容" })
              continue
            }
            try {
              writeRecord(entryFor(it))
            } catch (e) {
              items.push({ item_id: it.item_id, ok: false, reused: false, key: "", error: `版本文件写入被拒绝（${e && e.code ? e.code : "error"}）` })
              continue
            }
            items.push({ item_id: it.item_id, ok: true, reused: false, key, error: "" })
          }
          return sendJson(res, 200, { ok: true, data: { batch_id: input.batch_id, snapshot: readSnapshot(), items } })
        }
        if (method === "POST" && url.pathname === "/__host/save") {
          const body = parseJsonBody()
          if (!body || !body.values || typeof body.values !== "object") return sendJson(res, 400, { ok: false, error: "save JSON 非法" })
          const values = body.values
          const uid = (0x2222222222222222n + BigInt(readIndex().length)).toString(16).padStart(16, "0")
          writeRecord(entryFor({ uid, kind: values.kind, when: values.when, state: values.state, body: values.body, links: values.links }))
          return sendJson(res, 200, { ok: true, data: readSnapshot() })
        }
        if (method === "GET" && url.pathname === "/__host/refresh") {
          return sendJson(res, 200, { ok: true, data: readSnapshot() })
        }
        return sendJson(res, 404, { ok: false, error: "未知请求" })
      } catch (err) {
        if (!res.headersSent) sendJson(res, 500, { ok: false, error: `模拟服务捕获异常：${err && err.code ? err.code : "internal"}` })
        else res.destroy()
      }
    })
    await new Promise(r => server.listen(0, "127.0.0.1", r))
    const origin = `http://127.0.0.1:${server.address().port}`

    // 极小安全断言：任何探针都不得新增/覆盖档案文件，非法 JSON 与异常请求后服务仍存活
    const seedFile = join(archiveDir, sourceKeySeed + ".md")
    const mdCount = () => readdirSync(archiveDir).filter(f => f.endsWith(".md")).length
    const probeItem = { item_id: "probe1", uid: "abcdef0123456789", kind: "目标", when: "", state: "", body: "探针条目", links: [] }
    const postProbe = (path, body, headers = {}) => fetch(origin + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, ...headers }, body })

    assert.equal((await postProbe("/__host/plan_save", JSON.stringify({ batch_id: "evil", confirmed: true, items: [probeItem] }), { Origin: "https://evil.example" })).status, 403, "跨源 Origin 的 POST 必须拒绝")
    assert.equal((await fetch(origin + "/__host/plan_save", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ batch_id: "no-origin", confirmed: true, items: [probeItem] }) })).status, 403, "缺少 Origin 的 POST 必须拒绝")
    assert.equal((await fetch(origin + "/__host/plan_save")).status, 404, "非 POST 请求 plan_save 不得进入写盘分支")
    assert.equal(mdCount(), 1, "来源与非法方法探针零写入")

    for (const [badPath, badBody] of [["/__host/plan_save", "{not-json"], ["/__host/plan_save", "null"], ["/v1/chat/completions", "[1,2]"]]) {
      const r = await postProbe(badPath, badBody)
      assert.equal(r.status, 400, "非法 JSON 返回 400 而非崩溃")
      const j = await r.json()
      assert.equal(j.ok, false)
    }
    assert.equal(aiHttpRequests.length, 0, "非法 AI JSON 未计入有效请求")
    assert.equal(mdCount(), 1, "非法 JSON 探针零写入")

    const badUids = ["../../evil", "ABCDEF0123456789", "123456789012345", "g123456789012345", "12345678901234567"]
    for (const badUid of badUids) {
      // 第 1 条合法、第 2 条 uid 非法：验证整批预检在循环写盘前拦截，前面合法项也不写
      const r = await postProbe("/__host/plan_save", JSON.stringify({ batch_id: "bad-uid", confirmed: true, items: [probeItem, { ...probeItem, item_id: "probe2", uid: badUid }] }))
      assert.equal(r.status, 400, `非法 uid ${badUid} 整批拒绝`)
      const j = await r.json()
      assert.equal(j.ok, false)
      assert.ok(typeof j.error === "string" && j.error.length > 0)
      assert.equal(mdCount(), 1, `非法 uid ${badUid} 批次零写入（合法首项也未落盘）`)
    }
    const dupRes = await postProbe("/__host/plan_save", JSON.stringify({ batch_id: "dup-uid", confirmed: true, items: [probeItem, { ...probeItem }] }))
    assert.equal(dupRes.status, 400, "批内重复 uid 同样整批零写拒绝")
    assert.equal(mdCount(), 1)

    assert.throws(() => writeRecord(entryFor({ uid: "1111111111111111", kind: "经历", body: "覆盖尝试" })), err => err && err.code === "EEXIST", "writeRecord 用 wx 拒绝覆盖已有精确版本文件")
    assert.equal(readFileSync(seedFile, "utf8"), "前期调研经历原文", "种子文件字节未被覆盖")
    const alive = await (await fetch(origin + "/__host/refresh")).json()
    assert.equal(alive.ok, true)
    assert.equal(alive.data.records.length, 1, "全部恶意/异常探针后模拟服务仍正常响应")

    edgeProc = spawn(findEdge(), [
      "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
      "--disable-background-networking", "--remote-debugging-port=0", `--user-data-dir=${profileDir}`, "about:blank",
    ], { stdio: "ignore", windowsHide: true })

    const portFile = join(profileDir, "DevToolsActivePort")
    for (let i = 0; i < 120 && !existsSync(portFile); i++) await new Promise(r => setTimeout(r, 50))
    assert.ok(existsSync(portFile), "Edge DevToolsActivePort 已生成")
    const cdpPort = readFileSync(portFile, "utf8").split(/\r?\n/)[0].trim()
    let pageTarget = null
    for (let i = 0; i < 60 && !pageTarget; i++) {
      const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()
      pageTarget = targets.find(t => t.type === "page")
      if (!pageTarget) await new Promise(r => setTimeout(r, 50))
    }
    assert.ok(pageTarget, "取得 Edge 页面 CDP 目标")
    cdpWs = new WebSocket(pageTarget.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => { cdpWs.onopen = resolve; cdpWs.onerror = reject })
    let msgSeq = 0
    const pendingCdp = new Map()
    cdpWs.onmessage = e => {
      const m = JSON.parse(typeof e.data === "string" ? e.data : Buffer.from(e.data).toString("utf8"))
      if (m.id && pendingCdp.has(m.id)) { pendingCdp.get(m.id)(m); pendingCdp.delete(m.id) }
    }
    const cdpSend = (method, params = {}) => new Promise(resolve => {
      const id = ++msgSeq
      pendingCdp.set(id, resolve)
      cdpWs.send(JSON.stringify({ id, method, params }))
    })
    const pageEval = async (expression) => {
      const r = await cdpSend("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })
      if (r.result?.exceptionDetails) {
        const desc = r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text
        throw new Error("页面脚本异常: " + desc)
      }
      return r.result?.result?.value
    }

    await cdpSend("Page.enable")
    await cdpSend("Runtime.enable")
    await cdpSend("Page.navigate", { url: origin + "/" })
    await pageEval(`(async () => {
      for (let i = 0; i < 200 && !window.__harnessReady; i++) await new Promise(r => setTimeout(r, 25));
      window.__t = {
        waitFor: async (fn, label, timeout = 12000) => {
          const start = performance.now();
          while (performance.now() - start < timeout) {
            try { const v = fn(); if (v) return v; } catch (e) {}
            await new Promise(r => setTimeout(r, 30));
          }
          const dlg = document.querySelector("dialog");
          throw new Error("waitFor 超时 [" + label + "] dialog=" + (dlg ? dlg.textContent.slice(0, 300) : "none"));
        },
        btn: (text, root = document) => [...root.querySelectorAll("button")].find(b => b.textContent.replace(/\\s+/g, "").includes(text)),
        setInput: (el, value) => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
          el.dispatchEvent(new Event("input", { bubbles: true }));
        },
      };
      return !!window.__harnessReady;
    })()`)

    // 1) 打开 AiPlanner（今日带 composer 文本与来源精确键），进入发送前确认
    const opened = await pageEval(`(async () => {
      document.querySelector("button[data-ai-planner]").click();
      await __t.waitFor(() => document.querySelector("[data-ai-user-text]"), "发送前确认视图");
      await __t.waitFor(() => { const b = __t.btn("确认发送"); return b && !b.disabled; }, "AI 配置就绪");
      const dlg = document.querySelector("dialog");
      return { userText: document.querySelector("[data-ai-user-text]").textContent, hasSource: dlg.textContent.includes(${JSON.stringify(sourceKeySeed)}), open: dlg.open };
    })()`)
    assert.equal(opened.open, true, "dialog.showModal 打开")
    assert.equal(opened.userText, "推进季度产品发布")
    assert.equal(opened.hasSource, true, "发送前展示原今日来源精确键")

    // 2) 确认发送 -> 本机模拟 AI SSE -> 真实 bridge.ts 解码与校验 -> 四行审阅可见
    const aiResult = await pageEval(`(async () => {
      __t.btn("确认发送").click();
      await __t.waitFor(() => document.querySelector("[data-plan-review-panel]"), "AI 返回后审阅面板出现");
      const slots = [...document.querySelectorAll("[data-review-slot]")].map(el => el.dataset.reviewSlot);
      const cardInputs = s => { const el = document.querySelector('[data-review-slot="' + s + '"]'); return el ? [...el.querySelectorAll("input:not([type=\\"checkbox\\"])")].map(i => i.value) : []; };
      return { slots, goal: cardInputs("goal")[0], project: cardInputs("project")[0], milestone: cardInputs("milestone")[0], action: cardInputs("action"), panelText: document.querySelector("[data-plan-review-panel]").textContent.slice(0, 200) };
    })()`)
    assert.deepEqual(aiResult.slots, ["goal", "project", "milestone", "action"], `AI 成功后必须渲染四条规划行，实际 ${JSON.stringify(aiResult.slots)}（面板：${aiResult.panelText}）`)
    assert.equal(aiResult.goal, "推出首个付费版本")
    assert.equal(aiResult.project, "发布冲刺项目")
    assert.equal(aiResult.milestone, "完成内测发布")
    assert.deepEqual(aiResult.action.slice(0, 2), ["整理发布清单", "核对安装包签名"])

    // 3) 在审阅行改行动 -> 快捷草稿同步、预览显示改后内容且快捷锁定
    const preview = await pageEval(`(async () => {
      const card = document.querySelector('[data-review-slot="action"]');
      const inputs = card.querySelectorAll("input:not([type=\\"checkbox\\"])");
      __t.setInput(inputs[0], "改后的发布重点");
      __t.setInput(inputs[1], "改后的签名核对步骤");
      await __t.waitFor(() => {
        const f = [...document.querySelectorAll("dialog form")].find(x => x.textContent.includes("采纳并加入今日"));
        return f && f.querySelectorAll("input")[0].value === "改后的发布重点" && f.querySelectorAll("input")[1].value === "改后的签名核对步骤";
      }, "顶部快捷输入同步行动修改");
      document.querySelector("[data-plan-go-confirm]").click();
      await __t.waitFor(() => document.querySelector("[data-plan-confirm-view]"), "写回确认视图");
      const items = [...document.querySelectorAll("[data-confirm-item]")].map(li => ({ id: li.dataset.confirmItem, text: li.textContent }));
      const actConfirm = items.find(x => x.id === "action");
      return {
        count: items.length, ids: items.map(x => x.id),
        actionConfirmText: actConfirm ? actConfirm.text : "",
        quickLock: document.querySelector("[data-quick-path-lock]").dataset.quickPathLock,
        quickSubmitDisabled: __t.btn("采纳并加入今日").disabled,
      };
    })()`)
    assert.equal(preview.count, 4)
    assert.deepEqual(preview.ids, ["goal", "project", "milestone", "action"])
    assert.ok(preview.actionConfirmText.includes("改后的发布重点"), "确认预览展示修改后的行动重点")
    assert.equal(preview.quickLock, "1", "确认页快捷路径锁定")
    assert.equal(preview.quickSubmitDisabled, true, "确认页快捷采纳按钮禁用")

    // 4) 勾选确认并写入一次 -> 四项均 saved、只发一次 plan_save、今日 composer 与来源按原规则清空
    const saved = await pageEval(`(async () => {
      const box = document.querySelector('[data-plan-confirm-view] input[type="checkbox"]');
      box.click();
      await __t.waitFor(() => { const b = document.querySelector("[data-plan-confirm-save]"); return b && !b.disabled; }, "确认按钮可点击");
      document.querySelector("[data-plan-confirm-save]").click();
      await __t.waitFor(() => document.querySelectorAll('[data-review-phase="saved"]').length === 4, "四项全部确认写入 saved");
      return {
        savedCount: document.querySelectorAll('[data-review-phase="saved"]').length,
        composer: document.querySelector("[data-test-composer]").textContent,
        source: document.querySelector("[data-test-source]").textContent,
        recordCount: document.querySelector("[data-test-record-count]").textContent,
        retryButtons: document.querySelectorAll("[data-plan-retry-edited]").length,
        quickSubmitDisabled: __t.btn("采纳并加入今日").disabled,
        confirmCalls: (window.__confirmCalls || []).length,
      };
    })()`)
    assert.equal(saved.savedCount, 4)
    assert.equal(saved.composer, "", "批次行动确认 saved 后按原规则清空今日输入")
    assert.equal(saved.source, "", "批次行动确认 saved 后来源引用清空")
    assert.equal(saved.recordCount, "5", "快照更新为 1 条来源 + 4 条规划记录")
    assert.equal(saved.retryButtons, 0, "全部写入成功无重试按钮")
    assert.equal(saved.quickSubmitDisabled, true, "批次提交后快捷路径保持锁定防重复新增")
    assert.equal(saved.confirmCalls, 0, "全部写入成功无需放弃草稿确认弹窗")

    // 5) 关闭重开：不带旧来源、不带上一次旧输入；新输入进预览也不带旧来源
    const reopened = await pageEval(`(async () => {
      [...document.querySelectorAll("[data-plan-review-panel] button")].find(b => b.textContent.trim() === "关闭").click();
      await __t.waitFor(() => !document.querySelector('dialog[aria-label="AI 规划与今日建议"]'), "弹层关闭卸载");
      document.querySelector("button[data-ai-planner]").click();
      await __t.waitFor(() => document.querySelector('dialog[aria-label="AI 规划与今日建议"] input'), "重开后进入输入步");
      const dlg1 = document.querySelector('dialog[aria-label="AI 规划与今日建议"]');
      const firstInputVal = dlg1.querySelector("input").value;
      const firstHasOldSource = dlg1.textContent.includes(${JSON.stringify(sourceKeySeed)});
      __t.setInput(dlg1.querySelector("input"), "全新规划主题");
      __t.btn("下一步：预览").click();
      await __t.waitFor(() => document.querySelector("[data-ai-user-text]"), "新输入进入预览");
      const dlg2 = document.querySelector('dialog[aria-label="AI 规划与今日建议"]');
      return {
        firstInputVal, firstHasOldSource,
        previewText: document.querySelector("[data-ai-user-text]").textContent,
        previewHasOldSource: dlg2.textContent.includes(${JSON.stringify(sourceKeySeed)}),
        confirmCalls: (window.__confirmCalls || []).length,
      };
    })()`)
    assert.equal(reopened.firstInputVal, "", "重开不带已清空的旧 draftText")
    assert.equal(reopened.firstHasOldSource, false, "重开不带已清空的旧来源键")
    assert.equal(reopened.previewText, "全新规划主题")
    assert.equal(reopened.previewHasOldSource, false, "新预览不携带已清空的旧 originKey")
    assert.equal(reopened.confirmCalls, 0, "全部写入成功后关闭重开未弹放弃草稿确认")

    const hostCalls = await pageEval("window.__hostCalls")
    const planSaveCalls = hostCalls.filter(c => c.method === "plan_save")
    const quickSaveCalls = hostCalls.filter(c => c.method === "save")
    assert.equal(planSaveCalls.length, 1, "整个路径只调用一次 plan_save")
    assert.equal(quickSaveCalls.length, 0, "完整规划路径不触发快捷 save 重复写行动")
    const submitted = planSaveCalls[0].params
    assert.equal(submitted.confirmed, true)
    assert.deepEqual(submitted.items.map(i => i.item_id), ["goal", "project", "milestone", "action"])
    const actItem = submitted.items.find(i => i.item_id === "action")
    assert.ok(actItem.body.includes("改后的发布重点") && !actItem.body.includes("整理发布清单"), "实际提交载荷写入改后行动内容")
    assert.ok(actItem.links.includes(sourceKeySeed), "批次行动保留来源参考精确链接")

    assert.equal(aiHttpRequests.length, 1, "本机模拟 AI HTTP 只收到一次请求")
    assert.equal(aiHttpRequests[0].model, "local-mock-plan")
    assert.equal(aiHttpRequests[0].stream, true)
    assert.ok(aiHttpRequests[0].messages[0].content.includes("推进季度产品发布"), "发送给本机模拟 AI 的是确认页用户原句与固定指令")

    // 真实落盘证据：隔离临时档案目录存在 5 个精确版本文件，正文与请求一致，原记录未被覆盖
    const mdFiles = readdirSync(archiveDir).filter(f => f.endsWith(".md")).sort()
    assert.equal(mdFiles.length, 5, "隔离目录落盘 5 个 .md 版本文件（1 来源 + 4 新建）")
    assert.ok(mdFiles.every(f => /^[0-9a-f]{16}\.1\.md$/.test(f)), "所有新建文件均为 <uid>.1.md 精确版本格式")
    assert.equal(readFileSync(join(archiveDir, sourceKeySeed + ".md"), "utf8"), "前期调研经历原文", "已有来源版本文件原样保留未覆盖")
    assert.equal(readFileSync(join(archiveDir, `${actItem.uid}.1.md`), "utf8"), actItem.body, "行动版本文件字节内容与请求一致")

    console.log(`✔ 真实 Edge DOM 交互证据：四行渲染=${aiResult.slots.join(",")}，一次 plan_save 写入=${submitted.items.length} 项，隔离目录 .md 文件=${mdFiles.length} 个，重开后 draftText 为空且旧来源 ${sourceKeySeed} 不再出现`)
  } finally {
    await cleanup()
  }
})
