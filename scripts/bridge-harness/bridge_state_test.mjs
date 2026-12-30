import assert from "node:assert/strict"
import {pathToFileURL} from "node:url"

const modPath = process.argv[2]
assert.ok(modPath, "bridge bundle path required")

const timers = new Map()
const timerDelays = new Map()
let timerSeq = 0
const posted = []
let listener = null
const host = {
  postMessage: (message) => { posted.push(JSON.parse(message)) },
  addEventListener: (type, fn) => { if (type === "message") listener = fn },
}
globalThis.window = {
  chrome: {webview: host},
  setTimeout: (fn, ms) => { const id = ++timerSeq; timers.set(id, fn); timerDelays.set(id, ms); return id },
  clearTimeout: (id) => { timers.delete(id); timerDelays.delete(id) },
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

const achItem = {
  key: "0123456789abcdef.1", uid: "0123456789abcdef", version: 1,
  draft: "编写清单；两组采用", status: "待复核", review: true, ready: false,
  links: ["1111111111111111.1"], evidence: [], questions: [], unverified_numbers: [],
}
const withAch = (achievements) => ({...snapshot("己"), achievements})
const pAch1 = bridge.save(values, null)
respond({id: last().id, ok: true, data: withAch([achItem])})
const rAch1 = await pAch1
assert.equal(rAch1.achievements.length, 1)
assert.equal(rAch1.achievements[0].status, "待复核")
assert.equal(rAch1.achievements[0].links[0], "1111111111111111.1")
ok("achievement snapshot passes save bridge")

const pAch2 = bridge.save(values, null)
respond({id: last().id, ok: true, data: withAch("not-an-array")})
const rAch2 = await pAch2
assert.ok("error" in rAch2 && rAch2.error.includes("无法确认保存结果"))
const pAch3 = bridge.save(values, null)
respond({id: last().id, ok: true, data: snapshot("己")})
await pAch3
ok("malformed achievements array rejected on save")

const pAch4 = bridge.choose()
respond({id: last().id, ok: true, data: withAch({bad: 1})})
const rAch4 = await pAch4
assert.ok("error" in rAch4)
const beforeAchBlock = count()
assert.ok("error" in (await bridge.save(values, null)))
assert.equal(count(), beforeAchBlock)
const pAch5 = bridge.choose()
respond({id: last().id, ok: true, data: withAch([achItem])})
const rAch5 = await pAch5
assert.equal(rAch5.achievements[0].key, achItem.key)
ok("malformed achievements on choose blocks save until resync")

const rDraft = {
  title: "个人简历", target_title: "流程专员", source_key: "6666666666666666.1",
  items: [{ requirement: "推动落地", text: "编写清单，两组采用", note: "私人备注", confirmed: true, links: ["1111111111111111.1"] }],
}
const rPreview = {
  export_text: "个人简历\n\n- 编写清单，两组采用\n", exportable_count: 1, excluded_count: 0, item_count: 1,
  ready: true, header_issues: [],
  items: [{
    index: 0, requirement: "推动落地", text: "编写清单，两组采用", exportable: true, reasons: [],
    unverified_numbers: [], links: ["1111111111111111.1"],
    evidence: [{ key: "1111111111111111.1", kind: "经历", status: "原文当前版", latest_key: "1111111111111111.1", usable: true, stale: false, note: "" }],
  }],
}

const rp1 = bridge.resumePreview(rDraft)
assert.equal(last().method, "resume_preview")
assert.deepEqual(last().params, { draft: rDraft })
respond({ id: last().id, ok: true, data: rPreview })
assert.deepEqual(await rp1, rPreview)
ok("resumePreview normal roundtrip")

const rp2 = bridge.resumePreview(rDraft)
respond({ id: last().id, ok: true, data: { export_text: 5 } })
assert.ok("error" in (await rp2))
const rp3 = bridge.resumePreview(rDraft)
respond({ id: last().id, ok: false, error: "请先打开档案。" })
assert.deepEqual(await rp3, { error: "请先打开档案。" })
ok("resumePreview malformed and error responses")

const ex1 = bridge.exportResume(rDraft, rPreview.export_text, true)
assert.equal(last().method, "export_resume")
assert.equal(last().params.expected_text, rPreview.export_text)
assert.equal(last().params.confirmed, true)
respond({ id: last().id, ok: true, data: { exported: true, cancelled: false, path: "D:\\虚构\\简历.md", bytes: 30, message: "ok" } })
const exr1 = await ex1
assert.equal(exr1.exported, true)

const ex2 = bridge.exportResume(rDraft, rPreview.export_text, true)
respond({ id: last().id, ok: true, data: { exported: false, cancelled: true, path: "", bytes: 0, message: "已取消" } })
assert.equal((await ex2).cancelled, true)

const ex3 = bridge.exportResume(rDraft, rPreview.export_text, true)
respond({ id: last().id, ok: true, data: { exported: "yes", cancelled: false } })
const exMalformed = await ex3
assert.ok("error" in exMalformed && exMalformed.error.includes("无法确认导出结果"))
ok("exportResume response validation and cancel")

const beforeTimerSet = new Set(timers.keys())
const exTimeoutP = bridge.exportResume(rDraft, "x", true)
const exTimerId = [...timers.keys()].find((k) => !beforeTimerSet.has(k))
assert.equal(timerDelays.get(exTimerId), 300000)
timers.get(exTimerId)()
await assert.rejects(exTimeoutP, /导出请求超时/)
const afterExTimeoutSave = bridge.save(values, null)
assert.equal(last().method, "save")
respond({ id: last().id, ok: true, data: snapshot("导") })
assert.equal((await afterExTimeoutSave).folder, "导")
ok("export timeout does not block archive save")

const expChooseTimeout = armChoose()
timers.get(expChooseTimeout.timerId)()
await assert.rejects(expChooseTimeout.pending, /请求超时/)
const countBeforeUncertainOps = count()
const blockedPreview = await bridge.resumePreview(rDraft)
const blockedExport = await bridge.exportResume(rDraft, rPreview.export_text, true)
assert.ok("error" in blockedPreview && blockedPreview.error.includes("重新选择"))
assert.ok("error" in blockedExport && blockedExport.error.includes("重新选择"))
assert.equal(count(), countBeforeUncertainOps)
const resync = bridge.choose()
respond({ id: last().id, ok: true, data: snapshot("复") })
await resync
const afterResyncPreview = bridge.resumePreview(rDraft)
respond({ id: last().id, ok: true, data: rPreview })
assert.deepEqual(await afterResyncPreview, rPreview)
ok("chooseUncertain blocks preview and export until resync")
console.log(JSON.stringify({passed: true, checks}))
