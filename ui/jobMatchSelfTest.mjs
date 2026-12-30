import { test, after } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"

// 岗位 JD 拆解与匹配的离线自测：只使用虚构数据，不写工作区。
const uiDir = dirname(fileURLToPath(import.meta.url))
const require = createRequire(join(uiDir, "package.json"))
const esbuild = require("esbuild")

const entry = `
export * from "./jobMatchModel"
export { JobMatchSection, JdEditorDialog, remapChecks } from "./jobMatchViews"
export { WorkViews } from "./workViews"
export { renderToStaticMarkup } from "react-dom/server"
export { createElement } from "react"
`
const tmpDir = mkdtempSync(join(tmpdir(), "mylifeos-jobmatch-test-"))
const outfile = join(tmpDir, "bundle.cjs")
esbuild.buildSync({
  stdin: { contents: entry, resolveDir: uiDir, loader: "tsx" },
  bundle: true, platform: "node", format: "cjs", outfile, jsx: "automatic",
  define: { "process.env.NODE_ENV": '"test"' }, logLevel: "silent",
})
after(() => rmSync(tmpDir, { recursive: true, force: true }))

const api = require(outfile)
const {
  JOB_JD_HEADER, formatJobJdBody, parseJobJdBody, isJobJdBody, isJobJdRecord, decomposeJdText,
  extractRequirementTerms, matchJobRequirements, resolveLinkedEvidence, setRequirementKeys,
  setRequirementReviewed, jdDraftLinks, jdCheckAt, remapChecks, structuredJobTitle,
  canDiscardUnsaved, JobMatchSection, JdEditorDialog, WorkViews, createElement: h, renderToStaticMarkup,
} = api

function rec({ uid, version = 1, kind, body = "", when = "", state = "", links = [], created = "2026-12-29T10:00:00", review = false }) {
  return { uid, version, kind, body, when, state, links, created, key: `${uid}.${version}`, review }
}

function makeFixture() {
  const expA = rec({ uid: "1111111111111111", kind: "经历", body: "上个月我编写交付检查清单并跟进落地，后来两组采用了我的清单。SECRET_SOURCE_RAW_甲", when: "上月" })
  const expB1 = rec({ uid: "2222222222222222", version: 1, kind: "经历", body: "我和同事甲梳理跨团队交付流程，后来两组都采用了流程规范。", when: "去年", created: "2026-12-20T10:00:00" })
  const expB2 = rec({ uid: "2222222222222222", version: 2, kind: "经历", body: "我编写了流程规范，后来只有一组试用过。", when: "上周", created: "2026-12-28T10:00:00" })
  const person = rec({ uid: "4444444444444444", kind: "人物", body: "同事甲（化名）", links: [expA.key] })
  const plainJob = rec({ uid: "5555555555555555", kind: "求职", body: "普通求职记录：应聘虚构公司流程专员，已完成一面。", when: "本周" })

  const achARec = rec({
    uid: "3333333333333331", kind: "项目", links: [expA.key],
    body: "【MyLifeOS 成果整理 v1】\n- 个人行动：编写交付检查清单\n- 结果：两组采用了清单\n- 量化依据：\n- 能力判断：善于梳理流程",
  })
  const achA = {
    key: achARec.key, uid: achARec.uid, version: 1, created: achARec.created, when: "上月",
    action: "编写交付检查清单", result: "两组采用了清单", quant: "", capability: "善于梳理流程",
    draft: "编写交付检查清单；两组采用了清单", draft_source: "本人填写（个人行动与结果）", links: [expA.key], evidence: [],
    review: false, stale: false, withdrawn: false, ready: true, status: "已核对",
    quant_origin: "未填写", capability_status: "待确认推断（本人填写）", unverified_numbers: [],
    questions: [], question_count: 0, blocking_count: 0,
  }
  const achBRec = rec({
    uid: "3333333333333332", kind: "项目", links: [expB1.key],
    body: "【MyLifeOS 成果整理 v1】\n- 个人行动：梳理跨团队流程\n- 结果：两组采用流程规范\n- 量化依据：\n- 能力判断：",
  })
  const achB = {
    ...achA, key: achBRec.key, uid: achBRec.uid, action: "梳理跨团队流程", result: "两组采用流程规范",
    draft: "梳理跨团队流程；两组采用流程规范", links: [expB1.key], review: true, stale: true, ready: false, status: "待复核",
    evidence: [{ key: expB1.key, stale: true, exists: true, withdrawn: false, code: "stale", note: `依据 ${expB1.key} 是旧版（最新 ${expB2.key}）` }],
    questions: [{ code: "stale", field: "links", text: "旧版依据待复核", blocking: true }], question_count: 1, blocking_count: 1,
  }
  const achQRec = rec({ uid: "3333333333333333", kind: "项目", links: [expA.key], body: "【MyLifeOS 成果整理 v1】\n- 个人行动：整理交付清单并提效\n- 结果：效率提升30%\n- 量化依据：30%\n- 能力判断：" })
  const achQ = {
    ...achA, key: achQRec.key, uid: achQRec.uid, action: "整理交付清单并提效", result: "效率提升30%",
    draft: "整理交付清单并提效；效率提升30%", status: "数字待核", ready: false, review: false, unverified_numbers: ["30%"],
    questions: [{ code: "unverified_number", field: "result", text: "数字「30%」缺乏依据", blocking: true }], blocking_count: 1,
  }
  const all = {}
  for (const r of [expA, expB1, expB2, person, plainJob, achARec, achBRec, achQRec]) all[r.key] = r
  const rows = [expA, expB2, person, plainJob, achARec, achBRec, achQRec]
  const ctx = { rows, all, achievements: [achA, achB, achQ] }
  return { expA, expB1, expB2, person, plainJob, achARec, achBRec, achQRec, achA, achB, achQ, all, rows, ctx }
}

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

test("岗位 JD 格式与 Blood 同构：精确序列化、CRLF 往返与严格拒绝", () => {
  const e1 = "1111111111111111.1", a1 = "3333333333333331.1"
  const d = {
    title: "  流程改进专员（虚构）  ",
    requirements: ["梳理跨团队|流程：落地", "用数据定位交付瓶颈"],
    checks: [
      { reqIndex: 2, reviewed: false, keys: [e1] },
      { reqIndex: 1, reviewed: true, keys: [a1, e1] },
    ],
  }
  const body = formatJobJdBody(d)
  const expected = `${JOB_JD_HEADER}\n- 岗位名称：流程改进专员（虚构）\n- 要求：梳理跨团队|流程：落地\n- 要求：用数据定位交付瓶颈\n- 核对：1|已确认|${a1} ${e1}\n- 核对：2|待核实|${e1}`
  assert.equal(body, expected)
  assert.ok(isJobJdBody(body))
  assert.deepEqual(parseJobJdBody(body), {
    title: "流程改进专员（虚构）", requirements: d.requirements,
    checks: [{ reqIndex: 1, reviewed: true, keys: [a1, e1] }, { reqIndex: 2, reviewed: false, keys: [e1] }],
  })
  const crlf = (body + "\n\n").replace(/\n/g, "\r\n")
  assert.equal(formatJobJdBody(parseJobJdBody(crlf)), body)

  for (const bad of [
    "普通求职正文",
    `${JOB_JD_HEADER}`,
    `${JOB_JD_HEADER}\n- 岗位名称：甲`,
    `${JOB_JD_HEADER}\n- 岗位名称：\n- 要求：做事`,
    `${JOB_JD_HEADER}\n- 岗位名称：甲\n- 要求：`,
    `${JOB_JD_HEADER}\n- 岗位名称：甲\n- 要求：做事\n- 备注：多余行`,
    `${JOB_JD_HEADER}\n- 岗位名称：甲\n- 核对：1|已确认|-\n- 要求：做事`,
    `${JOB_JD_HEADER}\n- 岗位名称：甲\n- 要求：做事\n- 核对：0|已确认|-`,
    `${JOB_JD_HEADER}\n- 岗位名称：甲\n- 要求：做事\n- 核对：01|已确认|-`,
    `${JOB_JD_HEADER}\n- 岗位名称：甲\n- 要求：做事\n- 核对：1|已核对|-`,
    `${JOB_JD_HEADER}\n- 岗位名称：甲\n- 要求：做事\n- 核对：1|已确认|badkey`,
    `${JOB_JD_HEADER}\n- 岗位名称：甲\n- 要求：做事\n- 核对：1|已确认|-\n- 核对：1|待核实|-`,
  ]) assert.equal(parseJobJdBody(bad), null, `should reject: ${bad}`)

  assert.throws(() => formatJobJdBody({ title: "", requirements: ["x"] }))
  assert.throws(() => formatJobJdBody({ title: "甲", requirements: [] }))
  assert.throws(() => formatJobJdBody({ title: "甲", requirements: Array.from({ length: 65 }, (_, i) => `要求${i}`) }))
  assert.throws(() => formatJobJdBody({ title: "甲", requirements: ["a"], checks: [{ reqIndex: 2, reviewed: true, keys: [] }] }))
})

test("本地拆解：剥离栏目头/列表编号、去重与保留可校正的原文", () => {
  const raw = [
    "虚构公司 · 流程改进专员（紧急）",
    "岗位职责：",
    "1. 负责梳理跨部门交付流程，并推动检查清单落地。",
    "• 用数据定位交付瓶颈",
    "（3）编写 SQL 查询分析交付周期",
    "- 负责梳理跨部门交付流程，并推动检查清单落地。",
    "；",
    "任职要求：",
    "熟悉流程管理与跨团队协作，SQL 优先",
  ].join("\r\n")
  const list = decomposeJdText(raw)
  assert.deepEqual(list, [
    "虚构公司 · 流程改进专员（紧急）",
    "负责梳理跨部门交付流程，并推动检查清单落地。",
    "用数据定位交付瓶颈",
    "编写 SQL 查询分析交付周期",
    "熟悉流程管理与跨团队协作，SQL 优先",
  ])
  const inline = decomposeJdText("岗位职责：负责编写检查清单\n任职要求：熟悉跨团队流程")
  assert.deepEqual(inline, ["负责编写检查清单", "熟悉跨团队流程"])
})

test("三态能力区分、命中原因、无总分与「缺少证据不等于没能力」", () => {
  const f = makeFixture()
  const draft = {
    title: "流程改进专员",
    requirements: ["编写交付检查清单推动落地", "梳理跨团队流程", "数据提效分析", "完全陌生的量子计算方向"],
    checks: [
      { reqIndex: 1, reviewed: true, keys: [f.achA.key] },
      { reqIndex: 2, reviewed: false, keys: [f.expB1.key] },
      { reqIndex: 3, reviewed: false, keys: [f.achQ.key] },
    ],
  }
  const m = matchJobRequirements(draft, f.ctx)
  assert.equal(m.length, 4)
  assert.equal(m[0].status, "已支持")
  assert.equal(m[1].status, "待核实")
  assert.ok(m[1].statusReasons.join(" ").includes(f.expB2.key), "stale reason names latest version")
  assert.ok(m[1].questions.some(q => q.includes("新旧两版")))
  assert.equal(m[2].status, "待核实")
  assert.ok(m[2].statusReasons.join(" ").includes("30%"), "unverified number surfaced")
  assert.equal(m[3].status, "缺少证据")
  assert.ok(m[3].statusReasons.join(" ").includes("不等于你不具备这项能力"))
  assert.ok(m[3].questions.length >= 2)
  for (const item of m) {
    assert.ok(!("score" in item) && !("totalScore" in item))
  }

  const unreviewed = matchJobRequirements({ ...draft, checks: [{ reqIndex: 1, reviewed: false, keys: [f.achA.key] }] }, f.ctx)[0]
  assert.equal(unreviewed.status, "待核实")

  const m1Full = matchJobRequirements({ ...draft, requirements: [draft.requirements[0]] }, f.ctx)[0]
  assert.ok(m1Full.candidates.length > 0)
  assert.ok(m1Full.candidates.some(c => c.kind === "成果" && c.matchedTerms.length > 0 && c.title.includes("清单")))
  assert.ok(extractRequirementTerms("编写 SQL 查询与检查清单").includes("sql"))

  // 人物记录不是岗位成果/原文依据
  const personLink = resolveLinkedEvidence(f.person.key, f.ctx)
  assert.equal(personLink.usable, false)
  assert.equal(personLink.status, "不支持此类依据")
})

test("旧链接保留与手工复核改引：两组改为一组试用不会自动换版", () => {
  const f = makeFixture()
  let d = { title: "流程改进专员", requirements: ["梳理跨团队流程"], checks: [{ reqIndex: 1, reviewed: true, keys: [f.expB1.key] }] }
  const before = matchJobRequirements(d, f.ctx)[0]
  assert.equal(before.status, "待核实") // 即使 reviewed 为 true，旧版依据也使状态退回待核实
  assert.equal(before.keys[0], f.expB1.key, "旧链接保留")

  // 手工改引新版经历：当前版原文可用，但 reviewed 已被重置
  d = setRequirementKeys(d, 1, [f.expB2.key])
  const afterSwitch = matchJobRequirements(d, f.ctx)[0]
  assert.equal(afterSwitch.keys[0], f.expB2.key)
  assert.equal(afterSwitch.status, "待核实")
  d = setRequirementReviewed(d, 1, true)
  assert.equal(matchJobRequirements(d, f.ctx)[0].status, "已支持")

  // 若改引的成果本身处于待复核（achB 因旧原文未修订），即使标记已确认也仍是待核实
  let d2 = setRequirementKeys({ title: "x", requirements: ["流程"], checks: [] }, 1, [f.achB.key])
  d2 = setRequirementReviewed(d2, 1, true)
  assert.equal(jdCheckAt(d2, 1).reviewed, true)
  assert.equal(matchJobRequirements(d2, f.ctx)[0].status, "待核实")

  // 无关联依据时不能仅置 reviewed 变成已支持
  const emptyConfirmed = setRequirementReviewed({ title: "x", requirements: ["a"], checks: [] }, 1, true)
  assert.equal(emptyConfirmed.checks[0].reviewed, false)
  assert.deepEqual(jdDraftLinks(d), [f.expB2.key])
})

test("校正要求文本自动清除旧核对，纯删改顺序保留对应文本核对", () => {
  const old = { title: "岗", requirements: ["甲要求", "乙要求"], checks: [{ reqIndex: 1, reviewed: true, keys: ["1111111111111111.1"] }, { reqIndex: 2, reviewed: false, keys: ["2222222222222222.1"] }] }
  const afterEdit = remapChecks(old, ["甲要求（改过）", "乙要求"])
  assert.deepEqual(afterEdit, [{ reqIndex: 2, reviewed: false, keys: ["2222222222222222.1"] }])
  assert.deepEqual(remapChecks(old, ["乙要求", "甲要求"]), [
    { reqIndex: 1, reviewed: false, keys: ["2222222222222222.1"] },
    { reqIndex: 2, reviewed: true, keys: ["1111111111111111.1"] },
  ])
  assert.equal(structuredJobTitle(rec({ uid: "abcdefabcdef1234", kind: "求职", body: formatJobJdBody({ title: "数据专员", requirements: ["做表"] }) })), "数据专员（岗位 JD）")
})

function makeProps(bookRecords, achievements, extra = {}) {
  const all = {}
  for (const r of bookRecords) all[r.key] = r
  const latestMap = new Map()
  for (const r of bookRecords) if (!latestMap.has(r.uid) || r.version > latestMap.get(r.uid).version) latestMap.set(r.uid, r)
  const rows = [...latestMap.values()]
  return {
    filter: "求职", matches: rows.filter(r => r.kind === "求职"), rows, all,
    book: { folder: "虚构档案", kinds: ["经历", "项目", "求职"], states: ["待确认"], records: bookRecords, latest: rows.map(r => r.key), selected: null, achievements },
    select: () => {}, edit: () => {}, ...extra,
  }
}

test("SSR：求职页挂载岗位匹配区、三态与补证入口、无总分/无嵌套按钮/离线无链接", () => {
  const f = makeFixture()
  const jdRec = rec({
    uid: "6666666666666666", kind: "求职",
    body: formatJobJdBody({
      title: "流程改进专员", requirements: ["编写检查清单推动两组落地", "梳理跨团队流程", "完全陌生方向"],
      checks: [{ reqIndex: 1, reviewed: true, keys: [f.achA.key] }, { reqIndex: 2, reviewed: false, keys: [f.expB1.key] }],
    }),
    links: [f.achA.key, f.expB1.key],
  })
  const bookRecords = [f.expA, f.expB1, f.expB2, f.person, f.plainJob, f.achARec, f.achBRec, f.achQRec, jdRec]
  const props = makeProps(bookRecords, [f.achA, f.achB, f.achQ], { startAchievement: () => {}, onOpenResume: undefined })
  const html = renderToStaticMarkup(h(WorkViews, props))
  for (const needle of ["岗位 JD 与要求匹配", "录入岗位 JD", "流程改进专员", "已支持", "待核实", "缺少证据", "不计算岗位总分", "不等于不具备该能力", "补证入口", "具体追问 / 补证提示", "命中词：", "JD 版本（重开历史）"]) {
    assert.ok(html.includes(needle), `missing in rendered JobsView: ${needle}`)
  }
  assert.ok(!html.includes("href="), "must not render href links")
  assert.ok(!html.includes("NaN") && !html.includes(">undefined<"))
  assertNoNestedButtons(html)

  const withResumeBtn = renderToStaticMarkup(h(JobMatchSection, { ...props, onOpenResume: () => {} }))
  assert.ok(withResumeBtn.includes("进入简历工作台"))

  // 空档案也显示岗位录入入口且保留原有空引导
  const emptyProps = makeProps([], [], {})
  const emptyHtml = renderToStaticMarkup(h(WorkViews, emptyProps))
  assert.ok(emptyHtml.includes("岗位 JD 与要求匹配") && emptyHtml.includes("还没有「求职」与经历证据记录"))
  assertNoNestedButtons(emptyHtml)

  // 旧档案碰巧同首行的坏格式 JD 不崩溃且提供修复入口
  const badJd = rec({ uid: "7777777777777777", kind: "求职", body: `${JOB_JD_HEADER}\n- 岗位名称：只有一行` })
  const badHtml = renderToStaticMarkup(h(JobMatchSection, makeProps([...f.rows, badJd], [f.achA], {})))
  assert.ok(badHtml.includes("不符合规范格式") && badHtml.includes("修复并另存新版本"))
  assertNoNestedButtons(badHtml)
})

test("SSR：岗位编辑器含本地拆解与可校正条目输入、JD 重开提示", () => {
  const seed = {
    previousKey: "6666666666666666.1", baseLabel: "v1", uid: "6666666666666666", when: "",
    draft: { title: "流程改进专员", requirements: ["梳理流程", "数据分析"], checks: [] },
  }
  const html = renderToStaticMarkup(h(JdEditorDialog, { seed, plainJobs: [], cancel: () => {}, saved: () => {} }))
  for (const needle of ["岗位 JD 编辑", "本地拆解要求", "岗位要求 1", "岗位要求 2", "旧版本与旧关联全部保留", "本地拆解仅在当前页面完成"]) {
    assert.ok(html.includes(needle), `editor missing ${needle}`)
  }
  assertNoNestedButtons(html)
})
test("未保存匹配离开/切换保护：busy 禁止且取消保留内容，校正沿用未保存调整", () => {
  let asked = 0
  const no = () => { asked++; return false }
  assert.equal(canDiscardUnsaved(true, true, no), false)
  assert.equal(canDiscardUnsaved(true, false, no), false)
  assert.equal(asked, 0, "busy 时不弹确认也不执行离开")
  assert.equal(canDiscardUnsaved(false, true, no), false, "用户取消则保留未保存内容")
  assert.equal(asked, 1)
  assert.equal(canDiscardUnsaved(false, true, () => true), true)
  assert.equal(canDiscardUnsaved(false, false, no), true, "干净内容直接放行不弹确认")
  assert.equal(asked, 1)

  const work = {
    title: "流程专员", requirements: ["编写检查清单", "数据分析"],
    checks: [{ reqIndex: 1, reviewed: true, keys: ["1111111111111111.1"] }, { reqIndex: 2, reviewed: false, keys: ["2222222222222222.1"] }],
  }
  const afterEdit = remapChecks(work, ["编写检查清单", "数据分析（加 SQL）"])
  assert.deepEqual(afterEdit, [{ reqIndex: 1, reviewed: true, keys: ["1111111111111111.1"] }])
})