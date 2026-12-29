import assert from "node:assert/strict"
import {pathToFileURL} from "node:url"

const modPath = process.argv[2]
assert.ok(modPath, "bridge bundle path required")

const timers = new Map()
let timerSeq = 0
const posted = []
let listener = null
const host = {
  postMessage: (message) => { posted.push(JSON.parse(message)) },
  addEventListener: (type, fn) => { if (type === "message") listener = fn },
}
globalThis.window = {
  chrome: {webview: host},
  setTimeout: (fn, ms) => { const id = ++timerSeq; timers.set(id, fn); return id },
  clearTimeout: (id) => { timers.delete(id) },
  addEventListener: () => {},
}
const {bridge, available} = await import(pathToFileURL(modPath).href)
assert.equal(available, true)
const respond = (obj) => listener({data: JSON.stringify(obj)})
const snapshot = (folder) => ({
  folder, kinds: ["经历"], states: ["待确认", "已确认", "已撤回"],
  records: [], latest: [], selected: null,
})
const values = {kind: "经历", when: "", state: "", body: "x", links: []}
const last = () => posted[posted.length - 1]
const count = () => posted.length
const checks = []
const ok = (name) => checks.push(name)
const armChoose = () => {
  const before = new Set(timers.keys())
  const pending = bridge.choose()
  const id = last().id
  const timerId = [...timers.keys()].find((key) => !before.has(key))
  return {pending, id, timerId}
}

const p1 = bridge.choose()
assert.equal(last().method, "choose")
respond({id: last().id, ok: true, data: snapshot("甲")})
assert.equal((await p1).folder, "甲")
const p2 = bridge.save(values, null)
assert.equal(last().method, "save")
respond({id: last().id, ok: true, data: snapshot("甲")})
assert.equal((await p2).folder, "甲")
ok("normal choose/save")

const p3 = bridge.choose()
respond({id: last().id, ok: true, data: null})
assert.equal(await p3, null)
const p4 = bridge.save(values, null)
assert.equal(last().method, "save")
respond({id: last().id, ok: true, data: snapshot("甲")})
assert.equal((await p4).folder, "甲")
ok("normal cancel keeps session")

const p5 = bridge.choose()
respond({id: last().id, ok: false, error: "不能相同或互相包含。"})
assert.deepEqual(await p5, {error: "不能相同或互相包含。"})
const p6 = bridge.save(values, null)
assert.equal(last().method, "save")
respond({id: last().id, ok: true, data: snapshot("甲")})
assert.equal((await p6).folder, "甲")
ok("explicit choose error does not block")

const timeout1 = armChoose()
timers.get(timeout1.timerId)()
await assert.rejects(timeout1.pending, /请求超时/)
const postedBeforeBlockedSave = count()
const blocked1 = await bridge.save(values, null)
assert.ok("error" in blocked1 && blocked1.error.includes("重新选择"))
assert.equal(count(), postedBeforeBlockedSave)
respond({id: timeout1.id, ok: true, data: snapshot("乙")})
const blocked2 = await bridge.save(values, null)
assert.ok("error" in blocked2)
assert.equal(count(), postedBeforeBlockedSave)
const p8 = bridge.choose()
respond({id: last().id, ok: true, data: snapshot("丙")})
assert.equal((await p8).folder, "丙")
const p9 = bridge.save(values, null)
assert.equal(last().method, "save")
respond({id: last().id, ok: true, data: snapshot("丙")})
assert.equal((await p9).folder, "丙")
ok("timeout and late response block save until resync")

const p10 = bridge.choose()
respond({id: last().id, ok: true, data: "bad"})
assert.ok("error" in (await p10))
const beforeMalformedSave = count()
assert.ok("error" in (await bridge.save(values, null)))
assert.equal(count(), beforeMalformedSave)
const p11 = bridge.choose()
respond({id: last().id, ok: true, data: snapshot("丁")})
assert.equal((await p11).folder, "丁")
ok("malformed choose response blocks until resync")

const timeout2 = armChoose()
timers.get(timeout2.timerId)()
await assert.rejects(timeout2.pending, /请求超时/)
const p12 = bridge.choose()
respond({id: last().id, ok: true, data: null})
assert.equal(await p12, null)
const beforeCancelSave = count()
assert.ok("error" in (await bridge.save(values, null)))
assert.equal(count(), beforeCancelSave)
const p13 = bridge.choose()
respond({id: last().id, ok: true, data: snapshot("戊")})
assert.equal((await p13).folder, "戊")
respond({id: timeout2.id, ok: true, data: snapshot("旧")})
const p14 = bridge.save(values, null)
assert.equal(last().method, "save")
respond({id: last().id, ok: true, data: snapshot("戊")})
assert.equal((await p14).folder, "戊")
ok("cancel while uncertain keeps block; late response after resync ignored")

console.log(JSON.stringify({passed: true, checks}))
