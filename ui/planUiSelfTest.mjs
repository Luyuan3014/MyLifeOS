import { test, after } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"

// 规划 UI、门禁、审阅面板状态与异步批量执行器自测：仅虚构数据与假 WebView 宿主，不触碰真实档案、不联网。
const uiDir = dirname(fileURLToPath(import.meta.url))
const require = createRequire(join(uiDir, "package.json"))
const esbuild = require("esbuild")

const entry = `
export * from "./planFormat"
export * from "./planModel"
export * from "./planReview"
export * from "./planViewModel"
export { PlanPage, PlanEditorDialog } from "./planView"
export { PlanReviewPanel, reviewCandidatesForSlot, reviewItemStatusText, confirmItemParentDisplay } from "./planReviewPanel"
export { AiPlanner } from "./AiPlanner"
export { NAV_GROUPS, SHELL_ITEMS, isLibraryTab, isWorkTab } from "./shellNav"
export { buildPaletteResults } from "./CommandPalette"
export { WorkViews } from "./workViews"
export { buildFocusItems } from "./todayModel"
export { buildSuggestionPrompt } from "./aiModel"
export { renderToStaticMarkup } from "react-dom/server"
export { createElement } from "react"
`
const tmpDir = mkdtempSync(join(tmpdir(), "mylifeos-plan-ui-test-"))
const outfile = join(tmpDir, "bundle.cjs")
esbuild.buildSync({
  stdin: { contents: entry, resolveDir: uiDir, loader: "tsx" },
  bundle: true, platform: "node", format: "cjs", outfile, jsx: "automatic",
  define: { "process.env.NODE_ENV": '"test"' }, logLevel: "silent",
})
after(() => rmSync(tmpDir, { recursive: true, force: true }))

globalThis.window = {
  addEventListener() {},
  dispatchEvent() { return true },
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: id => clearTimeout(id),
}
const api = require(outfile)
const {
  PLAN_GOAL_HEADER, PLAN_PROJECT_HEADER, MILESTONE_HEADER, PLAN_ACTION_HEADER,
  formatPlanGoalBody, formatPlanProjectBody, formatPlanMilestoneBody,
  parsePlanGoalBody, parsePlanProjectBody, parsePlanMilestoneBody, parsePlanActionBody,
  planParentOfBody, isPlanUid,
  buildPlanIndex, classifyPlanRecord, newPlanForm, formFromRecord,
  NAV_GROUPS, SHELL_ITEMS, isLibraryTab, isWorkTab, buildPaletteResults, WorkViews, buildFocusItems, buildSuggestionPrompt,
  canStartPlanWrite, canChangeArchiveOrTab, planQuickActionDecision, toSinglePlanItem, orderFilteredPlanTree,
  executePlanBatchAttempt, applyBatchUncertain, initBatchProgress, applyBatchOutcome,
  buildPendingRetryItems, createReviewItemsFromSuggestion, updateReviewItem, buildPlanBatchItems,
  PlanPage, PlanEditorDialog, PlanReviewPanel, reviewCandidatesForSlot, reviewItemStatusText, confirmItemParentDisplay, AiPlanner,
  renderToStaticMarkup, createElement: h,
} = api

function formatActionSafe(focus, next, status = "进行中", review = "") {
  return `${PLAN_ACTION_HEADER}\n- 重点：${focus}\n- 下一步：${next}\n- 状态：${status}\n- 回看：${review}`
}

function plainHtml(html) { return html.replace(/<!-- -->/g, "") }

function assertNoNestedButtons(html) {
  let depth = 0
  for (const m of html.matchAll(/<\/?button\b[^>]*>/g)) {
    const tag = m[0]
    if (tag.startsWith("</")) depth--
    else if (!tag.endsWith("/>")) {
      depth++
      assert.equal(depth, 1, `nested <button detected near: ${html.slice(m.index || 0, (m.index || 0) + 160)}`)
    }
  }
  assert.equal(depth, 0, "unclosed button")
}

function deterministicRand(seedStart = 1) {
  let s = seedStart >>> 0
  return () => {
    const out = new Uint8Array(8)
    for (let i = 0; i < 8; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; out[i] = (s >>> 24) & 0xff }
    return out
  }
}

const U = (n) => BigInt(n).toString(16).padStart(16, "0")
function rec(o = {}) {
  const uid = o.uid || U(1)
  const version = o.version ?? 1
  return {
    uid, version, kind: o.kind || "经历", created: o.created || "2026-12-20T10:00:00+08:00",
    when: o.when || "", state: o.state || "", links: o.links || [], body: o.body || "虚构正文",
    key: `${uid}.${version}`, review: false,
  }
}

function fixture() {
  const exp = rec({ uid: U(1), kind: "经历", body: "虚构经历：线下试点顺利" })
  const legacyGoal = rec({ uid: U(2), kind: "目标", body: "普通目标：坚持每周复盘", when: "今年" })
  const legacyProj = rec({ uid: U(3), kind: "项目", body: "普通项目：整理访谈记录", links: [legacyGoal.key] })
  const goal = rec({ uid: U(10), kind: "目标", body: formatPlanGoalBody({ title: "方向目标甲", status: "进行中", progress: 25, note: "说明", result: "" }), when: "2027 春", links: [] })
  const proj = rec({ uid: U(11), kind: "项目", body: formatPlanProjectBody({ title: "推进项目甲", status: "进行中", progress: 10, parentKey: goal.key, note: "", result: "" }), links: [goal.key] })
  const mile = rec({ uid: U(12), kind: "项目", body: formatPlanMilestoneBody({ title: "里程碑甲核对", status: "进行中", progress: 0, condition: "完成 3 次核对", result: "", parentKey: proj.key }), links: [proj.key] })
  const act = rec({ uid: U(13), kind: "项目", body: formatActionSafe("执行第一步", "打开文档写两行", "进行中", ""), links: [mile.key] })
  const actDone = rec({ uid: U(14), kind: "项目", body: formatActionSafe("已做完的一步", "记录结果", "已完成", "已归档记录"), links: [mile.key] })
  const actArch = rec({ uid: U(15), kind: "项目", body: formatActionSafe("归档的一步", "暂停", "已归档", "归档回看"), links: [mile.key] })
  const ach = rec({ uid: U(16), kind: "项目", body: "【MyLifeOS 成果整理 v1】\n- 个人行动：做A\n- 结果：成B\n- 量化依据：\n- 能力判断：", links: [exp.key] })
  const rows = [exp, legacyGoal, legacyProj, goal, proj, mile, act, actDone, actArch, ach]
  const all = Object.fromEntries(rows.map(r => [r.key, r]))
  const book = { folder: "UI虚构档案", kinds: ["经历", "项目", "目标"], states: [], records: rows, latest: rows.map(r => r.key), selected: null, achievements: [] }
  return { exp, legacyGoal, legacyProj, goal, proj, mile, act, actDone, actArch, ach, rows, all, book }
}

test("可发现的规划入口：主导航「工作」组、Ctrl+K 离线可搜，里程碑/行动在全局结果里不标成普通项目", () => {
  const f = fixture()
  const work = NAV_GROUPS.find(g => g.id === "work")
  assert.ok(work && work.items[0].id === "规划", "规划入口放在工作分组首位便于发现")
  assert.ok(SHELL_ITEMS.some(i => i.id === "规划"))
  assert.equal(isLibraryTab("规划"), false)
  assert.equal(isWorkTab("规划"), false)

  assert.ok(buildPaletteResults("规划", f.book).some(r => r.kind === "tab" && r.tab === "规划"), "Ctrl+K 搜「规划」出现规划页")
  assert.ok(buildPaletteResults("", f.book).some(r => r.kind === "tab" && r.tab === "规划"), "空查询页面列表含规划")
  const mileRes = buildPaletteResults(f.mile.key, f.book).find(r => r.kind === "record" && r.record.key === f.mile.key)
  assert.ok(mileRes && mileRes.label.includes("里程碑甲核对"), "里程碑显示真实标题而非格式头")
  assert.ok(mileRes.description.includes("里程碑"), "里程碑在全局结果描述里明确标里程碑")
  const actRes = buildPaletteResults(f.act.key, f.book).find(r => r.kind === "record" && r.record.key === f.act.key)
  assert.ok(actRes.description.includes("行动"), "今日行动在全局结果描述里标行动")

  const mainSrc = readFileSync(join(uiDir, "main.tsx"), "utf8")
  assert.ok(mainSrc.includes('import {PlanPage} from "./planView"'))
  assert.ok(mainSrc.includes('tab === "规划" ?'))
  assert.ok(mainSrc.includes("<PlanPage"))
  assert.ok(mainSrc.includes("planBatchSave") && mainSrc.includes("refreshArchive"))
  assert.ok(mainSrc.includes("canChangeArchiveOrTab") && mainSrc.includes("canStartPlanWrite"))
  const ciSrc = readFileSync(join(uiDir, "..", "scripts", "ci.ps1"), "utf8")
  assert.ok(ciSrc.includes("planUiSelfTest.mjs") && ciSrc.includes("planSelfTest.mjs"), "规划自测均接入 CI")
})

test("写前门禁、导航门禁与快捷生命周期纯决策", () => {
  assert.equal(canStartPlanWrite({ savingCount: 0, choosing: false }), true)
  assert.equal(canStartPlanWrite({ savingCount: 1, choosing: false }), false)
  assert.equal(canStartPlanWrite({ savingCount: 0, choosing: true }), false)
  assert.equal(canChangeArchiveOrTab({ savingCount: 0, uiLocked: false }), true)
  assert.equal(canChangeArchiveOrTab({ savingCount: 1, uiLocked: false }), false)
  assert.equal(canChangeArchiveOrTab({ savingCount: 0, uiLocked: true }), false)

  const f = fixture()
  const mileInfo = classifyPlanRecord(f.mile, f.all)
  const emptyComplete = planQuickActionDecision(mileInfo, "complete", f.all)
  assert.equal(emptyComplete.kind, "editor", "里程碑缺结果快捷完成转编辑器而不写盘")
  const doneMileRec = rec({ uid: U(30), kind: "项目", body: formatPlanMilestoneBody({ title: "已完成条件的里程碑", status: "进行中", progress: 50, condition: "3 次核对", result: "已达标 3 次", parentKey: f.proj.key }), links: [f.proj.key] })
  const fullAll = { ...f.all, [doneMileRec.key]: doneMileRec }
  const fullComplete = planQuickActionDecision(classifyPlanRecord(doneMileRec, f.all), "complete", fullAll)
  assert.equal(fullComplete.kind, "save")
  assert.equal(parsePlanMilestoneBody(fullComplete.values.body).status, "已完成")
  assert.equal(parsePlanMilestoneBody(fullComplete.values.body).progress, 100)

  const doneActInfo = classifyPlanRecord(f.actDone, f.all)
  const reopenAct = planQuickActionDecision(doneActInfo, "reopen", f.all)
  assert.equal(reopenAct.kind, "save")
  assert.equal(parseActionBodySafe(reopenAct.values.body).status, "进行中")

  const legacyInfo = classifyPlanRecord(f.legacyGoal, f.all)
  const legacyArchive = planQuickActionDecision(legacyInfo, "archive", f.all)
  assert.equal(legacyArchive.kind, "save")
  assert.equal(parsePlanGoalBody(legacyArchive.values.body).status, "已归档")

  const okSingle = toSinglePlanItem(newPlanForm("goal", { title: "单条目标" }), U(500), f.all)
  assert.equal(okSingle.ok, true)
  assert.equal(okSingle.item.item_id, "item")
  assert.equal(okSingle.item.uid, U(500))
  assert.equal(okSingle.item.state, "")
  assert.equal(toSinglePlanItem(newPlanForm("goal", { title: "单条目标" }), "bad-uid", f.all).ok, false)
})
function parseActionBodySafe(body) { return parsePlanActionBody(body) || {} }
test("executePlanBatchAttempt：成功、部分失败重试、预检拒绝、超时/抛错不自动重发、真实 key 透传", async () => {
  const items = [
    { item_id: "goal", uid: "aaaaaaaaaaaaaaaa", kind: "目标", when: "", state: "", body: formatPlanGoalBody({ title: "G", status: "进行中", progress: 0, note: "", result: "" }), links: [] },
    { item_id: "project", uid: "bbbbbbbbbbbbbbbb", kind: "项目", when: "", state: "", body: formatPlanProjectBody({ title: "P", status: "进行中", progress: 0, parentKey: "aaaaaaaaaaaaaaaa.1", note: "", result: "" }), links: ["aaaaaaaaaaaaaaaa.1"] },
  ]
  const calls = []
  // 1) 全成功：outcome 返回的真实 key 原样进入进度与 savedKeys
  const okOut = {
    batch_id: "b1", snapshot: null,
    items: items.map(i => ({ item_id: i.item_id, ok: true, reused: false, key: `${i.uid}.1`, error: "" })),
  }
  const r1 = await executePlanBatchAttempt({ progress: [], items, batchId: "b1", send: async req => { calls.push(req); return okOut } })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].confirmed, true)
  assert.equal(r1.uncertain, false)
  assert.deepEqual(r1.savedKeys, items.map(i => `${i.uid}.1`))
  assert.ok(r1.progress.every(p => p.phase === "saved"))

  // 2) 部分失败：goal 成功 project 失败 -> buildPendingRetryItems 只重试 project；重试后 savedKeys 只含新成功项
  const items2 = [...items.map(i => ({ ...i, uid: i.uid.replace(/a/g, "c") }))]
  items2[1] = { ...items2[1], uid: "dddddddddddddddd", body: formatPlanProjectBody({ title: "P2", status: "进行中", progress: 0, parentKey: `${items2[0].uid}.1`, note: "", result: "" }), links: [`${items2[0].uid}.1`] }
  const partial = {
    batch_id: "b2", snapshot: null,
    items: [
      { item_id: "goal", ok: true, reused: false, key: `${items2[0].uid}.1`, error: "" },
      { item_id: "project", ok: false, reused: false, key: "", error: "模拟写盘失败" },
    ],
  }
  const p1 = await executePlanBatchAttempt({ progress: [], items: items2, batchId: "b2", send: async () => partial })
  assert.equal(p1.uncertain, false)
  assert.equal(p1.progress[0].phase, "saved")
  assert.equal(p1.progress[1].phase, "failed")
  assert.equal(p1.progress[1].error, "模拟写盘失败")
  const retryItems = buildPendingRetryItems(items2, p1.progress)
  assert.deepEqual(retryItems.map(i => i.item_id), ["project"])
  let sentRetry = null
  const p2 = await executePlanBatchAttempt({
    progress: p1.progress, items: retryItems, batchId: "b2",
    send: async req => { sentRetry = req; return { batch_id: "b2", snapshot: null, items: [{ item_id: "project", ok: true, reused: false, key: items2[1].uid + ".1", error: "" }] } },
  })
  assert.deepEqual(sentRetry.items.map(i => i.item_id), ["project"])
  assert.deepEqual(p2.savedKeys, [items2[1].uid + ".1"], "重试 savedKeys 只含新成功项，不重复报告旧成功项")
  assert.ok(p2.progress.every(p => p.phase === "saved"))

  // 3) 预检拒绝（非 uncertain）：rejected=true、确定未写，未保存项 failed；先前 unknown 项保持 unknown
  const rRej = await executePlanBatchAttempt({ progress: p1.progress, items: retryItems, batchId: "b2", send: async () => ({ error: "整批预检失败（未写入）" }) })
  assert.equal(rRej.rejected, true)
  assert.equal(rRej.uncertain, false)
  assert.equal(rRej.progress.find(p => p.itemId === "project").phase, "failed")

  const priorUnknown = applyBatchUncertain(initBatchProgress(items2), ["goal"], "上次超时未确认")
  const rRej2 = await executePlanBatchAttempt({ progress: priorUnknown, items: items2, batchId: "b2", send: async () => ({ error: "整批预检失败" }) })
  assert.equal(rRej2.progress.find(p => p.itemId === "goal").phase, "unknown", "本次预检零写不能把上次 unknown 冒充成已确认未写")

  // 4) send 抛错与 trap uncertain：只调用 send 一次（绝不自动重发），全部标 unknown；后续原条目重试成功恢复真实 key
  let throwCalls = 0
  const rThrow = await executePlanBatchAttempt({
    progress: [], items, batchId: "b-throw",
    send: async () => { throwCalls++; throw new Error("宿主进程异常中断") },
  })
  assert.equal(throwCalls, 1)
  assert.equal(rThrow.uncertain, true)
  assert.ok(rThrow.progress.every(p => p.phase === "unknown"))

  const rTrap = await executePlanBatchAttempt({ progress: [], items, batchId: "b-trap", send: async () => ({ error: "无法确认规划批次保存结果", uncertain: true }) })
  assert.equal(rTrap.uncertain, true)
  assert.ok(rTrap.progress.every(p => p.phase === "unknown"))
  const rAfterTrap = await executePlanBatchAttempt({
    progress: rTrap.progress, items: buildPendingRetryItems(items, rTrap.progress), batchId: "b-trap",
    send: async req => ({ batch_id: req.batchId, snapshot: null, items: req.items.map(i => ({ item_id: i.item_id, ok: true, reused: i.item_id === "goal", key: i.uid + ".1", error: "" })) }),
  })
  assert.ok(rAfterTrap.progress.every(p => p.phase === "saved"))
  assert.equal(rAfterTrap.progress[0].reused, true)
})

test("PlanReviewPanel SSR：编辑、关联已有、写盘前确认门槛、部分失败、不确定锁定四态", () => {
  const f = fixture()
  const source = { goal: "AI 目标草稿", project: "AI 项目草稿", milestone: "AI 里程碑草稿", focus: "AI 行动重点", next: "AI 下一步" }
  let review = createReviewItemsFromSuggestion(source, { rand: deterministicRand(42) })

  const baseProps = {
    bookFolder: f.book.folder, all: f.all, rows: f.rows, originKey: f.exp.key,
    batchItems: [], progress: [], saving: false, confirmedChecked: false, error: "", notice: "",
    onUpdate: () => {}, onGoConfirm: () => {}, onBackEdit: () => {}, onToggleConfirm: () => {},
    onConfirmSave: () => {}, onRetryEdited: () => {}, onRefreshReconcile: () => {}, onRetryOriginal: () => {},
    onDiscardDraft: () => {}, onOpenKey: () => {}, onClose: () => {},
  }

  const editHtml = renderToStaticMarkup(h(PlanReviewPanel, { ...baseProps, step: "edit", reviewItems: review }))
  for (const slot of ["goal", "project", "milestone", "action"]) assert.ok(editHtml.includes(`data-review-slot="${slot}"`))
  assert.ok(editHtml.includes("预览并确认写入（4 项新建）"))
  assert.ok(!editHtml.includes('href='))
  assertNoNestedButtons(editHtml)

  // 关联已有候选与当前精确旧版选项保留
  const exMile = fixture().mile.key
  review = updateReviewItem(review, "milestone", { mode: "existing", existingKey: exMile })
  review = updateReviewItem(review, "goal", { mode: "existing", existingKey: f.legacyGoal.key })
  const exHtml = renderToStaticMarkup(h(PlanReviewPanel, { ...baseProps, step: "edit", reviewItems: review }))
  assert.ok(exHtml.includes('aria-label="关联已有目标"') && exHtml.includes('aria-label="关联已有里程碑"'))
  assert.ok(exHtml.includes(f.legacyGoal.key) && exHtml.includes(exMile))
  assert.ok(!exHtml.includes('aria-label="关联已有行动"'))
  const projCands = reviewCandidatesForSlot("project", f.rows, f.all, "")
  assert.ok(projCands.some(r => r.key === f.proj.key) && projCands.some(r => r.key === f.legacyProj.key))
  assert.ok(projCands.every(r => r.key !== f.mile.key && r.key !== f.ach.key && r.key !== f.act.key))
  const mileCands = reviewCandidatesForSlot("milestone", f.rows, f.all, "")
  assert.deepEqual(mileCands.map(r => r.key), [f.mile.key])
  assert.equal(reviewItemStatusText(review[0], undefined).includes("不新建"), true)

  // 确认步骤：未勾选确认时按钮 disabled，勾选后放开；列表含预定键与上级标题
  review = updateReviewItem(updateReviewItem(createReviewItemsFromSuggestion(source, { rand: deterministicRand(42) }), "goal", { mode: "new", title: "新G" }), "project", { mode: "new", title: "新P" })
  const built = buildPlanBatchItems(review, f.all, f.exp.key)
  assert.equal(built.ok, true)
  const confirmOff = plainHtml(renderToStaticMarkup(h(PlanReviewPanel, { ...baseProps, step: "confirm", reviewItems: review, batchItems: built.items, confirmedChecked: false })))
  assert.ok(confirmOff.includes("写回档案前确认") && confirmOff.includes(f.book.folder))
  assert.ok(confirmOff.includes("预定精确键：" + built.items[0].uid + ".1"))
  const btnOffTag = /<button[^>]*data-plan-confirm-save[^>]*>/.exec(confirmOff)[0]
  assert.ok(btnOffTag.includes("disabled"), "未勾选本人确认时写盘按钮必须禁用")
  const confirmOn = plainHtml(renderToStaticMarkup(h(PlanReviewPanel, { ...baseProps, step: "confirm", reviewItems: review, batchItems: built.items, confirmedChecked: true })))
  const btnOnTag = /<button[^>]*data-plan-confirm-save[^>]*>/.exec(confirmOn)[0]
  assert.ok(!btnOnTag.includes("disabled"), "勾选本人确认且空闲时写盘按钮放开")
  assertNoNestedButtons(confirmOn)

  // 部分失败结果：saved 项显示真实 key 且输入锁定，failed 项显示错误且输入可编辑
  const items = built.items
  const out = {
    batch_id: "b", snapshot: f.book,
    items: [
      { item_id: "goal", ok: true, reused: false, key: `${items[0].uid}.1`, error: "" },
      { item_id: "project", ok: true, reused: true, key: `${items[1].uid}.1`, error: "" },
      { item_id: "milestone", ok: false, reused: false, key: "", error: "模拟里程碑写盘失败" },
      { item_id: "action", ok: false, reused: false, key: "", error: "依赖未写入跳过" },
    ],
  }
  const prog = applyBatchOutcome(initBatchProgress(items), out, items.map(i => i.item_id))
  const resHtml = plainHtml(renderToStaticMarkup(h(PlanReviewPanel, { ...baseProps, step: "result", reviewItems: review, batchItems: items, progress: prog })))
  assert.ok(resHtml.includes("模拟里程碑写盘失败") && resHtml.includes(`${items[0].uid}.1`) && resHtml.includes("复用已有 1 项"))
  assert.ok(resHtml.includes("打开此精确版本"))
  const retryTag = /<button[^>]*data-plan-retry-edited[^>]*>/.exec(resHtml)[0]
  assert.ok(!retryTag.includes("disabled"))
  // 按 data-review-phase 定位每个卡片片段做精确断言
  const cardStart = resHtml.indexOf('data-review-phase="saved"')
  const nextCard = resHtml.indexOf('data-review-slot=', cardStart)
  const savedCardHtml = resHtml.slice(resHtml.lastIndexOf('data-review-slot=', cardStart), nextCard)
  const inputsInSaved = savedCardHtml.match(/<input\b[^>]*>/g) || []
  assert.ok(inputsInSaved.length > 0 && inputsInSaved.every(t => t.includes("disabled")), "saved 卡片中的文字输入全部锁定")
  const mStart = resHtml.lastIndexOf('data-review-slot=', resHtml.indexOf('data-review-phase="failed"'))
  const mNext = resHtml.indexOf('data-review-slot=', resHtml.indexOf('data-review-phase="failed"'))
  const failedCardHtml = resHtml.slice(mStart, mNext)
  const textInputsFailed = (failedCardHtml.match(/<input(?![^>]*type="checkbox")[^>]*>/g) || [])
  assert.ok(textInputsFailed.length >= 3 && textInputsFailed.every(t => !t.includes("disabled")), "failed 卡片文字输入保持可编辑以便修改后重试")
  assertNoNestedButtons(resHtml)

  // 不确定锁定态：所有 input 均 disabled，只有核对/重试/放弃入口
  const unkProg = applyBatchUncertain(prog, ["milestone", "action"], "模拟超时未确认")
  const unkHtml = plainHtml(renderToStaticMarkup(h(PlanReviewPanel, { ...baseProps, step: "result", reviewItems: review, batchItems: items, progress: unkProg })))
  assert.ok(unkHtml.includes('data-review-step="uncertain"') && unkHtml.includes("只读核对磁盘（不写文件）") && unkHtml.includes("按原条目重试"))
  const allInputs = unkHtml.match(/<input\b[^>]*>/g) || []
  assert.ok(allInputs.length > 0 && allInputs.every(t => t.includes("disabled")), "unknown 锁定态下所有输入（含勾选框）全部禁用")
  const refreshTag = /<button[^>]*data-plan-refresh-reconcile[^>]*>/.exec(unkHtml)[0]
  assert.ok(!refreshTag.includes("disabled"), "unknown 时只读核对按钮可用")
  assertNoNestedButtons(unkHtml)
  assert.ok(!unkHtml.includes('href='))
})

test("PlanPage / PlanEditorDialog / AiPlanner SSR：四类型入口、状态与旧普通标签、无假进度与嵌套按钮", () => {
  const f = fixture()
  const pageHtml = renderToStaticMarkup(h(PlanPage, {
    book: f.book, rows: f.rows, all: f.all,
    save: async () => ({ ok: true, key: null }), planBatch: async () => ({ error: "未调用" }), refreshArchive: async () => f.book,
    select: () => {}, editRaw: () => {}, view: () => {}, onLockChange: () => {},
  }))
  assert.ok(pageHtml.includes("data-plan-page") && pageHtml.includes("AI 规划建议"))
  for (const label of ["新建目标", "新建项目", "新建里程碑", "新建行动"]) assert.ok(pageHtml.includes(label), label)
  for (const t of ["goal", "project", "milestone", "action"]) assert.ok(pageHtml.includes(`data-plan-type="${t}"`), `列表包含类型 ${t}`)
  assert.ok(pageHtml.includes("里程碑") && pageHtml.includes('data-plan-status-filter="已归档"') && pageHtml.includes('data-plan-status-filter="普通"'))
  assert.ok(pageHtml.includes("未设百分比"), "旧普通条目明确显示未设百分比而不虚构 0%")
  assert.ok(!pageHtml.includes("NaN") && !pageHtml.includes('href='))
  assertNoNestedButtons(pageHtml)

  // 编辑器：新建里程碑字段齐全；旧普通条目修订带转换说明
  const idx = buildPlanIndex(f.rows, f.all)
  const mSeed = { id: 1, values: newPlanForm("milestone", { title: "新里程碑" }), previousKey: null }
  const mHtml = renderToStaticMarkup(h(PlanEditorDialog, {
    seed: mSeed, book: f.book, rows: f.rows, all: f.all, idx,
    save: async () => ({ ok: true }), planBatch: async () => ({ error: "未调用" }), refreshArchive: async () => f.book,
    onCancel: () => {}, onSaved: () => {},
  }))
  assert.ok(mHtml.includes("达成条件（必填") && mHtml.includes("本人填写进度") && mHtml.includes("确认新建并写入") && mHtml.includes("上级（精确版本链接"))
  assertNoNestedButtons(mHtml)

  const legacyInfo = classifyPlanRecord(f.legacyProj, f.all)
  const legSeed = { id: 2, values: formFromRecord(legacyInfo), previousKey: legacyInfo.key, notice: "这是旧普通记录（正文无规划首行标记）。原普通正文完整保留。" }
  const legHtml = renderToStaticMarkup(h(PlanEditorDialog, {
    seed: legSeed, book: f.book, rows: f.rows, all: f.all, idx,
    save: async () => ({ ok: true }), planBatch: async () => ({ error: "未调用" }), refreshArchive: async () => f.book,
    onCancel: () => {}, onSaved: () => {},
  }))
  assert.ok(legHtml.includes("旧普通") || legHtml.includes("旧普通记录") || legHtml.includes("原普通正文完整保留"))
  assert.ok(legHtml.includes("正在修订精确版本") && legHtml.includes("保存为新版本"))

  // AiPlanner 传 triggerLabel 后关闭态仍仅两个按钮
  const aiHtml = renderToStaticMarkup(h(AiPlanner, { text: "", save: async () => ({ ok: true }), onSaved: () => {}, triggerLabel: "AI 规划建议" }))
  assert.equal((aiHtml.match(/<button\b/g) || []).length, 2)
  assert.ok(aiHtml.includes("AI 规划建议") && aiHtml.includes("AI 设置"))
  assert.ok(!aiHtml.includes("<dialog"))

  // 今日「重点与缘由」显示规划目标标题而非格式头；目标×项目矩阵不列里程碑列
  const focus = buildFocusItems(f.rows, f.all, f.book.latest)
  const fg = focus.items.find(i => i.key === f.goal.key)
  assert.ok(fg && fg.title === "方向目标甲" && !fg.title.includes("MyLifeOS"), "重点与缘由取规划目标标题而非格式头")
  const goalDashHtml = renderToStaticMarkup(h(WorkViews, {
    filter: "目标", matches: f.rows.filter(r => r.kind === "目标"), rows: f.rows, all: f.all,
    book: f.book, select: () => {}, edit: () => {},
  }))
  assert.ok(!goalDashHtml.includes("里程碑甲核对"), "目标页的项目×目标矩阵不再把里程碑当项目列出")
  assertNoNestedButtons(goalDashHtml)
  const prompt = buildSuggestionPrompt("本人只想让模型看这一句")
  assert.ok(prompt.includes("本人只想让模型看这一句") && !prompt.includes("方向目标甲") && !prompt.includes("UI虚构档案") && !prompt.includes(f.goal.key), "AI 提示词最小发送范围不包含档案记录、路径或编号")
  // 树序辅助：筛选子集父先子后且不重复
  const idx2 = buildPlanIndex(f.rows, f.all)
  const subset = idx2.items.filter(i => i.type === "project" || i.type === "action")
  const orderedSub = orderFilteredPlanTree(subset, idx2)
  assert.equal(new Set(orderedSub.map(i => i.uid)).size, orderedSub.length)
  assert.equal(orderedSub.length, subset.length)
})

test("AI 确认页按重开语义显示行动实际父项并提示参考推断；手工编辑器同步警告；跨入口顺序契约", () => {
  const f = fixture()
  const baseProps = {
    bookFolder: f.book.folder, all: f.all, rows: f.rows,
    step: "confirm", progress: [], batchItems: [], saving: false, confirmedChecked: true, error: "", notice: "",
    onUpdate: () => {}, onGoConfirm: () => {}, onBackEdit: () => {}, onToggleConfirm: () => {},
    onConfirmSave: () => {}, onRetryEdited: () => {}, onRefreshReconcile: () => {}, onRetryOriginal: () => {},
    onDiscardDraft: () => {}, onOpenKey: () => {}, onClose: () => {},
  }
  const actionItemHtml = (html) => {
    const clean = plainHtml(html)
    const keyPos = clean.indexOf('data-confirm-item="action"')
    assert.ok(keyPos > 0, "确认页包含行动条目")
    return clean.slice(clean.lastIndexOf("<li", keyPos), clean.indexOf("</li>", keyPos) + 5)
  }

  // 1) 批内新建里程碑作为行动上级：行动确认项展示该批内里程碑与 <uid>.1，不再写「无结构上级」
  const r1 = createReviewItemsFromSuggestion({ goal: "", project: "", milestone: "批内里程碑专属名", focus: "批内行动重点", next: "批内下一步" }, { rand: deterministicRand(71) })
  const b1 = buildPlanBatchItems(r1, f.all)
  assert.equal(b1.ok, true)
  assert.deepEqual(b1.items.map(i => i.item_id), ["milestone", "action"])
  const li1 = actionItemHtml(renderToStaticMarkup(h(PlanReviewPanel, { ...baseProps, reviewItems: r1, batchItems: b1.items })))
  assert.ok(li1.includes(`data-confirm-parent="${r1[2].uid}.1"`), "批内新建里程碑精确键作为行动实际父项显示")
  assert.ok(li1.includes("批内里程碑专属名"))
  assert.ok(!li1.includes("实际结构上级：无"), "行动有上级时不再误报无结构上级")
  assert.ok(!li1.includes("data-confirm-inferred-parent"), "层级链父项不触发参考推断警告")
  assert.equal(confirmItemParentDisplay(b1.items[1], b1.items, f.all, r1).parentKey, `${r1[2].uid}.1`)
  assert.equal(confirmItemParentDisplay(b1.items[1], b1.items, f.all, r1).fromManualRef, false)

  // 2) 关联已有里程碑作为行动上级（批次只写行动一项）：确认页显示已有里程碑标题与精确键
  const r2raw = createReviewItemsFromSuggestion({ goal: "", project: "", milestone: "", focus: "关联已有父行动", next: "开始" }, { rand: deterministicRand(72) })
  const r2 = updateReviewItem(r2raw, "milestone", { mode: "existing", existingKey: f.mile.key })
  const b2 = buildPlanBatchItems(r2, f.all)
  assert.equal(b2.ok, true)
  assert.deepEqual(b2.items.map(i => i.item_id), ["action"])
  const li2 = actionItemHtml(renderToStaticMarkup(h(PlanReviewPanel, { ...baseProps, reviewItems: r2, batchItems: b2.items })))
  assert.ok(li2.includes(`data-confirm-parent="${f.mile.key}"`) && li2.includes("里程碑甲核对"))
  assert.equal(confirmItemParentDisplay(b2.items[0], b2.items, f.all, r2).fromManualRef, false)

  // 3) 手工参考链接被推断为上级：确认页明确显示实际被推断的上级并给警告，参考区不重复混入上级
  const r3raw = createReviewItemsFromSuggestion({ goal: "", project: "", milestone: "", focus: "只加参考的行动", next: "下一步" }, { rand: deterministicRand(73) })
  const r3 = updateReviewItem(r3raw, "action", { extraLinks: [f.goal.key, f.exp.key] })
  const b3 = buildPlanBatchItems(r3, f.all)
  assert.equal(b3.ok, true)
  const pinfo3 = confirmItemParentDisplay(b3.items[0], b3.items, f.all, r3)
  assert.equal(pinfo3.parentKey, f.goal.key)
  assert.equal(pinfo3.fromManualRef, true)
  assert.ok(!pinfo3.refLinks.includes(f.goal.key) && pinfo3.refLinks.includes(f.exp.key))
  const li3 = actionItemHtml(renderToStaticMarkup(h(PlanReviewPanel, { ...baseProps, reviewItems: r3, batchItems: b3.items, originKey: undefined })))
  assert.ok(li3.includes(`data-confirm-parent="${f.goal.key}"`) && li3.includes("data-confirm-inferred-parent") && li3.includes("推断为上述上级"))

  // 4) 手工编辑器实时上级预览：无显式上级但勾选里程碑参考时明确警告；显式选择上级后参考不改变上级
  const idx = buildPlanIndex(f.rows, f.all)
  const edCommon = {
    book: f.book, rows: f.rows, all: f.all, idx,
    save: async () => ({ ok: true }), planBatch: async () => ({ error: "未调用" }), refreshArchive: async () => f.book,
    onCancel: () => {}, onSaved: () => {},
  }
  const edForm1 = newPlanForm("action", { title: "行动参考", step: "下一步", parentKey: "", linkKeys: [f.mile.key] })
  const edHtml1 = plainHtml(renderToStaticMarkup(h(PlanEditorDialog, { ...edCommon, seed: { id: 91, values: edForm1, previousKey: null } })))
  assert.ok(edHtml1.includes("data-action-ref-inferred") && edHtml1.includes("会被推断为结构上级"))
  assert.ok(edHtml1.includes(`${f.mile.key}`) && edHtml1.includes("里程碑甲核对"))

  const edForm2 = newPlanForm("action", { title: "行动参考", step: "下一步", parentKey: f.mile.key, linkKeys: [f.goal.key] })
  const edHtml2 = plainHtml(renderToStaticMarkup(h(PlanEditorDialog, { ...edCommon, seed: { id: 92, values: edForm2, previousKey: null } })))
  assert.ok(!edHtml2.includes("data-action-ref-inferred") && edHtml2.includes("其余参考勾选排在首位上级之后"))

  // 5) 跨入口源码契约与 externalLocked 清理
  const taSrc = readFileSync(join(uiDir, "todayActions.tsx"), "utf8")
  const mainSrc = readFileSync(join(uiDir, "main.tsx"), "utf8")
  assert.ok(taSrc.includes("mergeSelectedLinksPreserveOrder(seed.links, form.getAll"), "今日行动弹窗使用保序合并")
  assert.ok(mainSrc.includes("mergeSelectedLinksPreserveOrder(original.links, form.getAll"), "通用编辑器使用保序合并")
  assert.ok(!readFileSync(join(uiDir, "planView.tsx"), "utf8").includes("externalLocked"), "externalLocked 空函数已移除")
})