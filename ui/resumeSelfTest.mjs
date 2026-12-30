import { test, after } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"

// 简历工作台、格式与内外分离预览渲染的离线自测：仅用虚构数据，不写工作区。
const uiDir = dirname(fileURLToPath(import.meta.url))
const require = createRequire(join(uiDir, "package.json"))
const esbuild = require("esbuild")

const entry = `
export * from "./resumeModel"
export { matchJobRequirements, canDiscardUnsaved, formatJobJdBody } from "./jobMatchModel"
export { ResumeWorkbenchDialog } from "./resumeWorkbench"
export { ResumePreviewPanel, canExportResume } from "./resumePreviewPanel"
export { WorkViews } from "./workViews"
export { renderToStaticMarkup } from "react-dom/server"
export { createElement } from "react"
`
const tmpDir = mkdtempSync(join(tmpdir(), "mylifeos-resume-test-"))
const outfile = join(tmpDir, "bundle.cjs")
esbuild.buildSync({
  stdin: { contents: entry, resolveDir: uiDir, loader: "tsx" },
  bundle: true, platform: "node", format: "cjs", outfile, jsx: "automatic",
  define: { "process.env.NODE_ENV": '"test"' }, logLevel: "silent",
})
after(() => rmSync(tmpDir, { recursive: true, force: true }))

const api = require(outfile)
const {
  RESUME_HEADER, formatResumeBody, parseResumeBody, isResumeBody, isResumeRecord, resumeLinks, structuredResumeTitle,
  editResumeItemText, editResumeItemNote, setResumeItemConfirmed, setResumeItemLinks, switchResumeItemLink,
  moveResumeItem, addResumeItem, removeResumeItem, buildResumeSeedFromMatch,
  formatJobJdBody, isPlainJobRecord, targetJdDropdownKey, canDiscardUnsaved, runResumeDetailNav, matchJobRequirements, ResumeWorkbenchDialog, ResumePreviewPanel, canExportResume, WorkViews, createElement: h, renderToStaticMarkup,
} = api

function rec({ uid, version = 1, kind, body = "", when = "", state = "", links = [], created = "2026-12-29T10:00:00", review = false }) {
  return { uid, version, kind, body, when, state, links, created, key: `${uid}.${version}`, review }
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

function fixture() {
  const person = rec({ uid: "aaaaaaaaaaaaaaaa", kind: "人物", body: "林晓华（化名）" })
  const exp1 = rec({ uid: "bbbbbbbbbbbbbbbb", version: 1, kind: "经历", body: "我和林晓华整理检查清单，两组采用。RAW_PRIVATE_原始备注", links: [person.key], created: "2026-12-20T10:00:00" })
  const exp2 = rec({ uid: "bbbbbbbbbbbbbbbb", version: 2, kind: "经历", body: "我编写检查清单，只有一组试用。", links: [person.key], created: "2026-12-28T10:00:00" })
  const judge = rec({ uid: "cccccccccccccccc", kind: "判断", state: "已确认", links: [exp2.key], body: "善于流程梳理" })
  const achRec = rec({
    uid: "dddddddddddddddd", kind: "项目", links: [exp2.key, judge.key],
    body: "【MyLifeOS 成果整理 v1】\n- 个人行动：编写交付检查清单\n- 结果：一组试用\n- 量化依据：\n- 能力判断：善于流程梳理",
  })
  const ach = {
    key: achRec.key, uid: achRec.uid, version: 1, created: achRec.created, when: "上月",
    action: "编写交付检查清单", result: "一组试用", quant: "", capability: "善于流程梳理",
    draft: "编写交付检查清单；一组试用", draft_source: "本人填写（个人行动与结果）", links: [exp2.key, judge.key], evidence: [],
    review: false, stale: false, withdrawn: false, ready: true, status: "已核对",
    quant_origin: "未填写", capability_status: "本人已确认（与关联判断一致）", unverified_numbers: [],
    questions: [], question_count: 0, blocking_count: 0,
  }
  const child = rec({ uid: "9999999999999991", kind: "经历", when: "小学时", body: "小学时写过清单心得，CHILDHOOD_UI_77" })
  const chat = rec({ uid: "9999999999999992", kind: "经历", when: "上周五晚", body: "交流中聊到清单与他人隐私争执，SECRET_CHAT_88 林晓华" })
  const all = {}
  for (const r of [person, exp1, exp2, judge, achRec, child, chat]) all[r.key] = r
  const rows = [person, exp2, judge, achRec, child, chat]
  return { person, exp1, exp2, judge, achRec, ach, child, chat, all, rows, achievements: [ach] }
}

test("简历草稿格式与 Blood 同构：精确序列化、往返、CRLF 与严格拒绝", () => {
  const k1 = "bbbbbbbbbbbbbbbb.2", k2 = "dddddddddddddddd.1"
  const body = formatResumeBody({
    title: "  个人简历  ", target_title: "流程专员", source_key: "eeeeeeeeeeeeeeee.1",
    items: [
      { requirement: "流程落地", text: "编写清单\n推动一组试用", note: "内部备注：别写进简历也行但要字段隔离", confirmed: true, links: [k2, k1, k2] },
      { requirement: "", text: "", note: "", confirmed: false, links: [] },
    ],
  })
  const expected = `${RESUME_HEADER}\n- 简历标题：个人简历\n- 目标岗位：流程专员\n- 来源岗位：eeeeeeeeeeeeeeee.1\n- 要求：流程落地\n- 条目：编写清单 推动一组试用\n- 备注：内部备注：别写进简历也行但要字段隔离\n- 核对：已核对\n- 依据：${k2} ${k1}\n- 要求：\n- 条目：\n- 备注：\n- 核对：未核对\n- 依据：-`
  assert.equal(body, expected)
  assert.ok(isResumeBody(body) && isResumeRecord({ kind: "求职", body }) && !isResumeRecord({ kind: "项目", body }))
  assert.equal(formatResumeBody(parseResumeBody(body)), body)
  assert.equal(formatResumeBody(parseResumeBody(body.replace(/\n/g, "\r\n") + "\r\n\r\n")), body)
  assert.deepEqual(resumeLinks({ title: "x", items: [{ links: [k1, k2, k1] }] }), [k1, k2])
  assert.equal(structuredResumeTitle({ kind: "求职", body }), "个人简历（简历草稿）")

  for (const bad of [
    "普通求职正文",
    `${RESUME_HEADER}\n- 简历标题：x`,
    `${RESUME_HEADER}\n- 简历标题：x\n- 目标岗位：y\n- 来源岗位：\n- 要求：r\n- 条目：t\n- 备注：n\n- 核对：也许\n- 依据：-`,
    `${RESUME_HEADER}\n- 简历标题：x\n- 目标岗位：y\n- 来源岗位：\n- 要求：r\n- 条目：t\n- 备注：n\n- 核对：未核对`,
    `${RESUME_HEADER}\n- 简历标题：x\n- 目标岗位：y\n- 来源岗位：badkey\n- 要求：r\n- 条目：t\n- 备注：n\n- 核对：未核对\n- 依据：-`,
    `${RESUME_HEADER}\n- 简历标题：x\n- 目标岗位：y\n- 来源岗位：\n- 条目：t\n- 要求：r\n- 备注：n\n- 核对：未核对\n- 依据：-`,
  ]) assert.equal(parseResumeBody(bad), null, `should reject: ${bad}`)

  assert.throws(() => formatResumeBody({ title: "", items: [{ text: "x" }] }))
  assert.throws(() => formatResumeBody({ title: "x", items: [] }))
  assert.throws(() => formatResumeBody({ title: "x", items: [{ text: "x", links: ["bad-key"] }] }))
})

test("草稿增删改排序与改引旧链接：编辑对外内容必重置本人核对", () => {
  let d = {
    title: "简历", target_title: "", source_key: "",
    items: [
      { requirement: "a", text: "正文A", note: "备注A", confirmed: true, links: ["1111111111111111.1"] },
      { requirement: "b", text: "正文B", note: "备注B", confirmed: true, links: ["2222222222222222.1"] },
    ],
  }
  d = editResumeItemNote(d, 0, "改了私人备注")
  assert.equal(d.items[0].confirmed, true, "私人备注不导出，编辑备注不改变已核对")

  d = editResumeItemText(d, 0, "正文A（改）")
  assert.equal(d.items[0].confirmed, false, "编辑对外正文后必须重置已核对")
  d = setResumeItemConfirmed(d, 0, true)
  assert.equal(d.items[0].confirmed, true)

  d = setResumeItemLinks(d, 0, ["1111111111111111.1", "1111111111111111.1", "3333333333333333.1"])
  assert.equal(d.items[0].confirmed, false)
  assert.deepEqual(d.items[0].links, ["1111111111111111.1", "3333333333333333.1"])
  d = setResumeItemConfirmed(d, 0, true)
  d = switchResumeItemLink(d, 0, "1111111111111111.1", "1111111111111111.2")
  assert.deepEqual(d.items[0].links, ["1111111111111111.2", "3333333333333333.1"])
  assert.equal(d.items[0].confirmed, false, "改引新版后必须重新核对")

  const moved = moveResumeItem(d, 0, 1)
  assert.equal(moved.items[0].text, d.items[1].text)
  assert.equal(moved.items[1].text, "正文A（改）")
  assert.equal(moveResumeItem(d, 0, -1), d)
  const added = addResumeItem(d)
  assert.equal(added.items.length, 3)
  assert.equal(added.items[2].confirmed, false)
  assert.equal(removeResumeItem(added, 1).items.length, 2)
})

test("从岗位匹配生成初稿：只取已核对成果文本、追溯原文版本且不含判断链接、未支持要求留空", () => {
  const f = fixture()
  const m = [
    {
      index: 0, reqIndex: 1, text: "编写交付检查清单", reviewed: true, keys: [f.ach.key], status: "已支持", statusReasons: [], questions: [],
      linkedEvidence: [{ key: f.ach.key, exists: true, kind: "项目", label: "清单", latestKey: f.ach.key, stale: false, status: "已核对", usable: true, reason: "", achievement: f.ach }],
      candidates: [],
    },
    {
      index: 1, reqIndex: 2, text: "完全缺乏证据的岗位方向", reviewed: false, keys: [f.exp1.key, "ffffffffffffffff.9"], status: "缺少证据", statusReasons: [], questions: [],
      linkedEvidence: [], candidates: [],
    },
  ]
  const seed = buildResumeSeedFromMatch("eeeeeeeeeeeeeeee.1", { title: "流程专员", requirements: ["编写交付检查清单", "完全缺乏证据的岗位方向"], checks: [] }, m, f.all)
  assert.equal(seed.target_title, "流程专员")
  assert.equal(seed.source_key, "eeeeeeeeeeeeeeee.1")
  assert.equal(seed.items.length, 2)
  assert.equal(seed.items[0].text, "编写交付检查清单；一组试用")
  assert.ok(seed.items[0].links.includes(f.ach.key) && seed.items[0].links.includes(f.exp2.key), "traces both achievement and 经历 exact version")
  assert.ok(!seed.items[0].links.includes(f.judge.key), "判断链接不混入简历条目依据")
  assert.equal(seed.items[0].confirmed, false)
  assert.equal(seed.items[1].text, "", "未支持要求不拿要求原文冒充成果")
  assert.deepEqual(seed.items[1].links, [f.exp1.key], "保留存在且允许的精确版本链接供回看复核，过滤不存在的 key")

  // VISION 用例：即使模糊日期童年回忆与含他人隐私的交流因共同词被本地匹配为“候选”，未人工关联/确认前绝不自动进入简历初稿
  const realMatches = matchJobRequirements(
    { title: "流程专员", requirements: ["编写交付检查清单"], checks: [] },
    { rows: f.rows, all: f.all, achievements: f.achievements },
  )
  const candidateKeys = realMatches[0].candidates.map(c => c.key)
  assert.ok(Array.isArray(candidateKeys))
  const unlinkedSeed = buildResumeSeedFromMatch(
    "eeeeeeeeeeeeeeee.2",
    { title: "流程专员", requirements: ["编写交付检查清单"], checks: [] },
    realMatches,
    f.all,
  )
  assert.deepEqual(unlinkedSeed.items[0].links, [], "未人工关联的候选（含童年回忆/第三人隐私交流）绝不自动进入简历依据")
  assert.equal(unlinkedSeed.items[0].text, "", "未人工关联的候选绝不自动摘句进简历正文")
  for (const it of unlinkedSeed.items) {
    assert.ok(!it.text.includes("CHILDHOOD_UI_77") && !it.text.includes("SECRET_CHAT_88") && !it.text.includes("林晓华"))
  }
})

test("canExportResume 门槛：预览新鲜、就绪、非空、隐私单独确认与空闲缺一不可", () => {
  const p = { export_text: "个人简历\n", exportable_count: 1, excluded_count: 0, item_count: 1, ready: true, header_issues: [], items: [] }
  assert.equal(canExportResume(p, true, true, false), true)
  assert.equal(canExportResume(null, true, true, false), false)
  assert.equal(canExportResume(p, false, true, false), false)
  assert.equal(canExportResume({ ...p, ready: false }, true, true, false), false)
  assert.equal(canExportResume({ ...p, exportable_count: 0 }, true, true, false), false)
  assert.equal(canExportResume(p, true, false, false), false)
  assert.equal(canExportResume(p, true, true, true), false)
})

test("SSR：预览区只展示 Blood export_text；私人备注/编号/第三人仅在内部区且导出按钮受控", () => {
  const cleanExport = "个人简历（应聘：流程专员）\n\n- 编写交付检查清单，一组试用\n"
  const p = {
    export_text: cleanExport, exportable_count: 1, excluded_count: 1, item_count: 2, ready: true, header_issues: [],
    items: [
      { index: 0, requirement: "r1", text: "编写交付检查清单，一组试用", exportable: true, reasons: [], unverified_numbers: [], links: ["bbbbbbbbbbbbbbbb.2"], evidence: [] },
      { index: 1, requirement: "r2", text: "和林晓华合作提升30%", exportable: false, reasons: ["疑似包含第三人身份「林晓华」", "数字「30%」未见于当前有效原文依据"], unverified_numbers: ["30%"], links: [], evidence: [] },
    ],
  }
  const html = renderToStaticMarkup(h(ResumePreviewPanel, {
    preview: p, fresh: true, busy: false, privacyAck: false, onPrivacyAck: () => {}, onPreview: () => {}, onExport: () => {},
  }))
  const preMatch = html.match(/<pre[^>]*data-resume-export="1"[^>]*>([\s\S]*?)<\/pre>/)
  assert.ok(preMatch, "must render <pre data-resume-export>")
  assert.equal(preMatch[1], cleanExport, "pre content is byte-exact export_text")
  assert.ok(!preMatch[1].includes("林晓华") && !preMatch[1].includes("30%"))
  assert.ok(html.includes("疑似包含第三人身份「林晓华」"), "excluded reason shown in internal area")
  const exportBtn = html.match(/<button[^>]*>导出 UTF-8 简历文件…<\/button>/)
  assert.ok(exportBtn && exportBtn[0].includes("disabled"), "export button disabled without privacy confirmation")

  const htmlAck = renderToStaticMarkup(h(ResumePreviewPanel, {
    preview: p, fresh: true, busy: false, privacyAck: true, onPrivacyAck: () => {}, onPreview: () => {}, onExport: () => {},
  }))
  const exportBtn2 = htmlAck.match(/<button[^>]*>导出 UTF-8 简历文件…<\/button>/)
  assert.ok(exportBtn2 && !exportBtn2[0].includes("disabled"))

  // 预览过期：不显示旧 <pre>，拒绝导出
  const staleHtml = renderToStaticMarkup(h(ResumePreviewPanel, {
    preview: p, fresh: false, busy: false, privacyAck: true, onPrivacyAck: () => {}, onPreview: () => {}, onExport: () => {},
  }))
  assert.ok(!staleHtml.includes('data-resume-export="1"'), "stale preview text not shown as current export")
  assert.ok(staleHtml.includes("预览已失效") || staleHtml.includes("预览已"))
  assertNoNestedButtons(html)
})

test("SSR：工作台初始不自动预览/导出、展示精确旧链接与重开列表；求职页挂载入口", () => {
  const f = fixture()
  const savedDraftRec = rec({
    uid: "eeeeeeeeeeeeeeee", kind: "求职",
    body: formatResumeBody({
      title: "已保存的流程简历", target_title: "流程专员", source_key: "",
      items: [{ requirement: "流程", text: "编写交付检查清单", note: "PRIVATE_NOTE_UI_99", confirmed: true, links: [f.exp2.key] }],
    }),
    links: [f.exp2.key],
  })
  const all = { ...f.all, [savedDraftRec.key]: savedDraftRec }
  const rows = [...f.rows, savedDraftRec]
  let previewCalls = 0, exportCalls = 0
  const seed = {
    previousKey: savedDraftRec.key, baseLabel: "重开测试", when: "",
    draft: {
      title: "已保存的流程简历", target_title: "流程专员", source_key: "",
      items: [{ requirement: "流程", text: "编写交付检查清单", note: "PRIVATE_NOTE_UI_99", confirmed: true, links: [f.exp1.key] }],
    },
  }
  const html = renderToStaticMarkup(h(ResumeWorkbenchDialog, {
    seed, book: { folder: "虚构", kinds: [], states: [], records: Object.values(all), latest: rows.map(r => r.key), selected: null, achievements: f.achievements },
    rows, all, select: () => {}, save: async () => ({ ok: true, key: "x" }),
    onPreview: async () => { previewCalls++; return { error: "不应在渲染时调用" } },
    onExport: async () => { exportCalls++; return { error: "不应在渲染时调用" } },
    onClose: () => {},
  }))
  assert.equal(previewCalls, 0, "rendering must not auto-trigger preview")
  assert.equal(exportCalls, 0, "rendering must not auto-trigger export")
  assert.ok(!html.includes('data-resume-export="1"'), "no export pre before preview generated")
  assert.ok(html.includes("简历工作台") && html.includes("PRIVATE_NOTE_UI_99") && html.includes(f.exp1.key), "internal note and stale exact link visible in internal view")
  assert.ok(html.includes("人工核对后改引新版") && html.includes("已保存的流程简历") && html.includes("上移") && html.includes("下移"))
  assert.ok(!html.includes("href=") && !html.includes("NaN") && !html.includes(">undefined<"))
  assertNoNestedButtons(html)

  const jdBody = `【MyLifeOS 岗位JD v1】\n- 岗位名称：流程专员\n- 要求：编写交付检查清单`
  const jdRec = rec({ uid: "1212121212121212", kind: "求职", body: jdBody })
  const all2 = { ...all, [jdRec.key]: jdRec }
  const rows2 = [...rows, jdRec]
  const jHtml = renderToStaticMarkup(h(WorkViews, {
    filter: "求职", matches: rows2.filter(r => r.kind === "求职"), rows: rows2, all: all2,
    book: { folder: "虚构", kinds: ["求职"], states: [], records: rows2, latest: rows2.map(r => r.key), selected: null, achievements: f.achievements },
    select: () => {}, edit: () => {},
  }))
  assert.ok(jHtml.includes("进入简历工作台") && jHtml.includes("简历工作台"))
  assertNoNestedButtons(jHtml)
})
test("详情跳转生产函数：放行先关闭再选中精确 key，取消/busy/目标不存在均不触发", () => {
  const f = fixture()
  const key = f.ach.key
  const invoke = (targetKey, busy, dirty, confirmRet) => {
    const events = []
    let closeCount = 0, selectCount = 0, confirmCount = 0
    runResumeDetailNav(
      targetKey, !!f.all[targetKey], busy, dirty,
      () => { confirmCount++; return confirmRet },
      () => { closeCount++; events.push("close") },
      k => { selectCount++; events.push("select:" + k) },
    )
    return { events, closeCount, selectCount, confirmCount }
  }

  // 干净且目标存在：放行 -> 关闭恰好一次，再选中精确 key
  assert.deepEqual(invoke(key, false, false, false), {
    events: ["close", `select:${key}`], closeCount: 1, selectCount: 1, confirmCount: 0,
  })
  // 有未保存修改但本人确认放弃：放行 -> 关闭一次再选中精确 key
  assert.deepEqual(invoke(key, false, true, true), {
    events: ["close", `select:${key}`], closeCount: 1, selectCount: 1, confirmCount: 1,
  })
  // 取消确认：两者都不调用，不丢稿
  assert.deepEqual(invoke(key, false, true, false), {
    events: [], closeCount: 0, selectCount: 0, confirmCount: 1,
  })
  // busy：两者都不调用且不弹确认
  assert.deepEqual(invoke(key, true, true, true), {
    events: [], closeCount: 0, selectCount: 0, confirmCount: 0,
  })
  // 目标不存在：两者都不调用（即使脏状态且 confirm 会同意也不关闭、不跳转）
  const missingKey = "9999999999999999.1"
  assert.deepEqual(invoke(missingKey, false, true, true), {
    events: [], closeCount: 0, selectCount: 0, confirmCount: 0,
  })
})

test("重开同步目标下拉", () => {

  const jdA = { key: "1111111111111111.3", uid: "1111111111111111" }
  const jdB = { key: "2222222222222222.1", uid: "2222222222222222" }
  const jds = [jdA, jdB]
  assert.equal(targetJdDropdownKey(jdA.key, jds, null), jdA.key)
  assert.equal(targetJdDropdownKey(jdB.uid + ".1", jds, null), jdB.key, "重开来源为 B 的草稿后下拉指向 B 而非 A")
  assert.equal(targetJdDropdownKey(jdA.uid + ".1", jds, null), jdA.key, "来源为历史版本编号时也按 uid 对齐到对应岗位")
  assert.equal(targetJdDropdownKey(jdB.uid + ".1", jds, jdA.key), jdA.key, "用户手动切换下拉时尊重手动选择")
  assert.equal(targetJdDropdownKey("", jds, null), "", "无来源岗位时不回退到无关的第一份 JD")
})

test("普通求职正文提取排除简历草稿与岗位 JD，私人备注不进入拆解源", () => {
  const normalJob = rec({ uid: "aaaa1111aaaa1111", kind: "求职", body: "普通求职进展：投递流程岗，完成初面。" })
  const jdRec = rec({ uid: "bbbb1111bbbb1111", kind: "求职", body: formatJobJdBody({ title: "流程岗", requirements: ["梳理流程"], checks: [] }) })
  const resumeRec = rec({
    uid: "cccc1111cccc1111", kind: "求职",
    body: formatResumeBody({
      title: "个人简历", items: [{ requirement: "x", text: "编写清单", note: "私人备注 PRIVATE_RESUME_NOTE_99 林晓华", confirmed: true, links: [] }],
    }),
  })
  assert.equal(isPlainJobRecord(normalJob), true)
  assert.equal(isPlainJobRecord(jdRec), false)
  assert.equal(isPlainJobRecord(resumeRec), false, "简历草稿不作为普通求职记录提取正文")
})
test("初稿预填回归：待核实（未确认或有失效链接）不预填正文但保留链接，已支持才预填", () => {
  const f = fixture()
  const ctx = { rows: f.rows, all: f.all, achievements: f.achievements }
  const jdD = { title: "流程专员", requirements: ["编写交付检查清单"], checks: [] }

  // 情形 1：关联了可用已核对成果，但本人未确认匹配 -> status=待核实 -> 正文留空
  const unconfirmedM = matchJobRequirements({ ...jdD, checks: [{ reqIndex: 1, reviewed: false, keys: [f.ach.key] }] }, ctx)
  assert.equal(unconfirmedM[0].status, "待核实")
  const s1 = buildResumeSeedFromMatch("eeeeeeeeeeeeeeee.3", jdD, unconfirmedM, f.all)
  assert.equal(s1.items[0].text, "", "未确认匹配的要求即使有可用成果也不预填正文")
  assert.ok(s1.items[0].links.includes(f.ach.key), "待核实的关联链接保留供核对")
  assert.equal(s1.items[0].confirmed, false)

  // 情形 2：本人已确认匹配，但同时关联了旧版（失效待复核）依据 exp1 -> status=待核实 -> 正文留空、两类链接都保留
  const mixedM = matchJobRequirements({ ...jdD, checks: [{ reqIndex: 1, reviewed: true, keys: [f.ach.key, f.exp1.key] }] }, ctx)
  assert.equal(mixedM[0].status, "待核实")
  assert.ok(mixedM[0].linkedEvidence.some(e => e.usable && e.key === f.ach.key), "确认混合场景确实含可用成果（旧逻辑会因此误预填）")
  const s2 = buildResumeSeedFromMatch("eeeeeeeeeeeeeeee.3", jdD, mixedM, f.all)
  assert.equal(s2.items[0].text, "", "同时存在失效依据时不预填正文")
  assert.ok(s2.items[0].links.includes(f.ach.key) && s2.items[0].links.includes(f.exp1.key), "有效成果链接与旧版链接均保留")

  // 对照：已支持时正常预填已核对成果的本人填写文本
  const okM = matchJobRequirements({ ...jdD, checks: [{ reqIndex: 1, reviewed: true, keys: [f.ach.key] }] }, ctx)
  assert.equal(okM[0].status, "已支持")
  const s3 = buildResumeSeedFromMatch("eeeeeeeeeeeeeeee.3", jdD, okM, f.all)
  assert.equal(s3.items[0].text, f.ach.draft)
})