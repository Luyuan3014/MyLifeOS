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
  executePlanBatchAttempt, applyBatchUncertain, initBatchProgress, applyBatchOutcome, validatePlanBatchOutcomeMatch, reconcileBatchWithSnapshot, syncReviewActionDraft, syncProgressWithReviewModes, hasPendingNewReviewItems, batchActionSavedKey, isQuickPlanPathLocked, shouldApplyRefreshSnapshot,
  buildPendingRetryItems, createReviewItemsFromSuggestion, updateReviewItem, buildPlanBatchItems,
  buildRetryReviewBatchItems, batchProgressSummary,
  PlanPage, PlanEditorDialog, PlanReviewPanel, reviewCandidatesForSlot, reviewItemStatusText, confirmItemParentDisplay, AiPlanner,
  renderToStaticMarkup, createElement: h,
} = api

function snapshotForOutcomes(outcomes, lookupItems) {
  const records = []
  for (const o of outcomes) {
    if (!o.ok) continue
    const it = lookupItems.find(i => i.item_id === o.item_id)
    if (!it) continue
    const version = Number((o.key || ".1").split(".")[1]) || 1
    records.push({ uid: it.uid, version, kind: it.kind, created: "2026-12-30T12:00:00+08:00", when: it.when || "", state: it.state || "", links: [...(it.links || [])], body: it.body, key: o.key, review: false })
  }
  return { folder: "mock档案", kinds: [], states: [], records, latest: records.map(r => r.key), selected: null }
}
function outcomeWithSnapshot(batchId, outcomes, lookupItems) {
  return { batch_id: batchId, snapshot: snapshotForOutcomes(outcomes, lookupItems), items: outcomes }
}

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
  const okOut = outcomeWithSnapshot("b1", items.map(i => ({ item_id: i.item_id, ok: true, reused: false, key: `${i.uid}.1`, error: "" })), items)
  const r1 = await executePlanBatchAttempt({ progress: [], items, batchId: "b1", send: async req => { calls.push(req); return okOut } })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].confirmed, true)
  assert.equal(r1.uncertain, false)
  assert.deepEqual(r1.savedKeys, items.map(i => `${i.uid}.1`))
  assert.ok(r1.progress.every(p => p.phase === "saved"))

  // 2) 部分失败：goal 成功 project 失败 -> buildPendingRetryItems 只重试 project；重试后 savedKeys 只含新成功项
  const items2 = [...items.map(i => ({ ...i, uid: i.uid.replace(/a/g, "c") }))]
  items2[1] = { ...items2[1], uid: "dddddddddddddddd", body: formatPlanProjectBody({ title: "P2", status: "进行中", progress: 0, parentKey: `${items2[0].uid}.1`, note: "", result: "" }), links: [`${items2[0].uid}.1`] }
  const partial = outcomeWithSnapshot("b2", [
    { item_id: "goal", ok: true, reused: false, key: `${items2[0].uid}.1`, error: "" },
    { item_id: "project", ok: false, reused: false, key: "", error: "模拟写盘失败" },
  ], items2)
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
    send: async req => { sentRetry = req; return outcomeWithSnapshot("b2", [{ item_id: "project", ok: true, reused: false, key: items2[1].uid + ".1", error: "" }], items2) },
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
    send: async req => outcomeWithSnapshot(req.batchId, req.items.map(i => ({ item_id: i.item_id, ok: true, reused: i.item_id === "goal", key: i.uid + ".1", error: "" })), items),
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
test("统一行动草稿与快捷锁定、仅行动确认写入才清理今日输入且来源冻结保留", () => {
  const f = fixture()
  const source = { goal: "G目标", project: "P项目", milestone: "M里程碑", focus: "AI原重点", next: "AI原下一步" }
  let review = createReviewItemsFromSuggestion(source, { rand: deterministicRand(501) })
  const synced = syncReviewActionDraft(review, "用户改过的重点", "用户改过的下一步")
  const b = buildPlanBatchItems(synced, f.all, f.exp.key)
  assert.equal(b.ok, true)
  const actPayload = b.items.find(i => i.item_id === "action")
  assert.equal(parsePlanActionBody(actPayload.body).focus, "用户改过的重点")
  assert.equal(parsePlanActionBody(actPayload.body).next, "用户改过的下一步")

  assert.equal(isQuickPlanPathLocked({saving: false, planSaving: false, reviewStep: "edit", batchAttempted: false}), false)
  assert.equal(isQuickPlanPathLocked({saving: false, planSaving: false, reviewStep: "confirm", batchAttempted: false}), true, "进入写回确认时快捷路径锁定")
  assert.equal(isQuickPlanPathLocked({saving: false, planSaving: false, reviewStep: "result", batchAttempted: true}), true, "已提交过批次后快捷路径仍锁定（即使剩余已全跳过）")
  assert.equal(isQuickPlanPathLocked({saving: true, planSaving: false, reviewStep: "edit", batchAttempted: false}), true)

  const okAct = { itemId: "action", uid: "1", phase: "saved", key: "1111111111111111.1", reused: false, error: "" }
  assert.equal(batchActionSavedKey([okAct]), "1111111111111111.1")
  assert.equal(batchActionSavedKey([{ ...okAct, phase: "failed" }]), null, "行动失败不清理今日输入")
  assert.equal(batchActionSavedKey([{ ...okAct, phase: "unknown" }]), null, "行动结果不确定不清理今日输入")
  assert.equal(batchActionSavedKey([]), null, "行动被跳过不清理今日输入")

  // 模拟行动已保存而项目失败：行动成功后今日输入已清理（来源引用在 props 中已清空），但重试失败项仍用冻结的来源精确键
  const first = buildPlanBatchItems(review, f.all, f.exp.key)
  const progPartial = applyBatchOutcome(initBatchProgress(first.items), outcomeWithSnapshot("b", [
    { item_id: "goal", ok: false, reused: false, key: "", error: "失败" },
    { item_id: "project", ok: false, reused: false, key: "", error: "失败" },
    { item_id: "milestone", ok: false, reused: false, key: "", error: "失败" },
    { item_id: "action", ok: true, reused: false, key: first.items[3].uid + ".1", error: "" },
  ], first.items), first.items.map(i => i.item_id))
  const savedActKey = batchActionSavedKey(progPartial)
  assert.ok(savedActKey)
  const completed = new Map(progPartial.filter(p => p.phase === "saved").map(p => [p.itemId, p.key]))
  const allAfter = { ...f.all }
  allAfter[savedActKey] = { uid: first.items[3].uid, version: 1, key: savedActKey, kind: "行动", created: "2026-12-30T12:00:00+08:00", when: "", state: "", links: first.items[3].links, body: first.items[3].body, review: false }
  // 用户修改失败目标后重走预览（传入冻结来源 f.exp.key 而非已清空的当前 originKey）
  const edited = updateReviewItem(review, "goal", { title: "修改后重试的目标" })
  const retryBuilt = buildRetryReviewBatchItems(edited, completed, allAfter, f.exp.key)
  assert.equal(retryBuilt.ok, true)
  assert.deepEqual(retryBuilt.items.map(i => i.item_id), ["goal", "project", "milestone"])
  assert.ok(retryBuilt.items.every(i => i.links.includes(f.exp.key)), "失败项重试保留最初冻结的来源精确键")
  assert.ok(!retryBuilt.items.some(i => i.item_id === "action"), "已保存行动不进入重试写入（冻结）")
  const aSlot = retryBuilt.items.find(i => i.item_id === "goal")
  assert.ok(aSlot.links.length >= 1)

  // 源码契约：AiPlanner 顶部快捷输入与审阅 action 行双向同步，且快捷按钮受 quickLocked 控制，行动成功才调一次 onSaved
  const aiSrc = readFileSync(join(uiDir, "AiPlanner.tsx"), "utf8")
  assert.ok(aiSrc.includes('updateReviewItem(prev, "action", {title: value})') && aiSrc.includes('updateReviewItem(prev, "action", {step: value})'))
  assert.ok(aiSrc.includes("setFocus(act.title); setNext(act.step)"))
  assert.ok(aiSrc.includes("disabled={quickLocked}") && aiSrc.includes("data-quick-path-lock"))
  assert.ok(aiSrc.includes("if (key && !actionCleanedRef.current)") && aiSrc.includes("onSavedRef.current()"))
  assert.ok(aiSrc.includes("isQuickPlanPathLocked(") && aiSrc.includes("batchOriginRef.current"))
})

test("失败项改跳过或关联已有不再计入失败/待写、已保存冻结与全跳过干净收尾", () => {
  const f = fixture()
  const review = createReviewItemsFromSuggestion({ goal: "G", project: "P", milestone: "M", focus: "A", next: "B" }, { rand: deterministicRand(601) })
  const batch = buildPlanBatchItems(review, f.all).items
  const partialOut = outcomeWithSnapshot("b", [
    { item_id: "goal", ok: true, reused: false, key: batch[0].uid + ".1", error: "" },
    { item_id: "project", ok: false, reused: false, key: "", error: "P失败" },
    { item_id: "milestone", ok: false, reused: false, key: "", error: "M失败" },
    { item_id: "action", ok: false, reused: false, key: "", error: "A失败" },
  ], batch)
  const prog = applyBatchOutcome(initBatchProgress(batch), partialOut, batch.map(i => i.item_id))

  // 修改处理方式：project 改 skip、milestone 改 existing、action 改 skip -> 非 saved 进度立即移除
  let nextReview = updateReviewItem(review, "project", { mode: "skip" })
  nextReview = updateReviewItem(nextReview, "milestone", { mode: "existing", existingKey: f.mile.key })
  nextReview = updateReviewItem(nextReview, "action", { mode: "skip" })
  const cleaned = syncProgressWithReviewModes(nextReview, prog)
  assert.equal(cleaned.length, 1, "只剩已保存 goal 一项在跟踪进度中")
  assert.equal(cleaned[0].itemId, "goal")
  assert.equal(cleaned[0].phase, "saved")
  assert.equal(batchProgressSummary(cleaned).failed, 0, "跳过项不再计入失败")
  assert.equal(cleaned.filter(p => p.phase !== "saved").length, 0)
  assert.equal(hasPendingNewReviewItems(nextReview, cleaned), false, "无剩余待写新建项")
  const completedAfter = new Map(cleaned.filter(p => p.phase === "saved").map(p => [p.itemId, p.key]))
  const editedRetryPayload = buildRetryReviewBatchItems(nextReview, completedAfter, f.all, f.exp.key)
  assert.equal(editedRetryPayload.ok, false, "编辑重试构造器对零待写新建返回 ok:false 而不写盘")

  // 已保存项即使外部误传 skip 模式仍被保护留在进度中
  const malicious = nextReview.map(r => r.itemId === "goal" ? { ...r, mode: "skip" } : r)
  assert.equal(syncProgressWithReviewModes(malicious, cleaned).length, 1, "saved 项进度不受 mode 变更清除")

  // 全部跳过且 0 成功时：progress 清空，面板在 batchAttempted=true 下给出干净收尾文案、无重试按钮、关闭可用
  const allSkipReview = nextReview.map(r => ({ ...r, mode: "skip" }))
  const allFailedProg = prog.map(p => ({ ...p, phase: "failed", key: "", error: "失败" }))
  const allSkipProg = syncProgressWithReviewModes(allSkipReview, allFailedProg)
  assert.equal(allSkipProg.length, 0)
  assert.equal(hasPendingNewReviewItems(allSkipReview, allSkipProg), false)
  const baseProps = {
    bookFolder: f.book.folder, all: f.all, rows: f.rows, step: "result", reviewItems: allSkipReview,
    batchItems: batch, saving: false, confirmedChecked: false, error: "", notice: "",
    onUpdate: () => {}, onGoConfirm: () => {}, onBackEdit: () => {}, onToggleConfirm: () => {},
    onConfirmSave: () => {}, onRetryEdited: () => {}, onRefreshReconcile: () => {}, onRetryOriginal: () => {},
    onDiscardDraft: () => {}, onOpenKey: () => {}, onClose: () => {},
  }
  const zeroHtml = plainHtml(renderToStaticMarkup(h(PlanReviewPanel, { ...baseProps, progress: [], batchAttempted: true })))
  assert.ok(zeroHtml.includes("剩余草稿已全部跳过或关联已有"), "0 成功全跳过显示明确收尾标题")
  assert.ok(!zeroHtml.includes("data-plan-retry-edited"), "全跳过无待写时不显示重试按钮")
  assert.ok(zeroHtml.includes(">关闭</button>") && zeroHtml.includes("本次没有向档案写入新版本"))
  assertNoNestedButtons(zeroHtml)

  // 有部分已保存 + 其余全跳过的收尾显示
  const oneSavedHtml = plainHtml(renderToStaticMarkup(h(PlanReviewPanel, { ...baseProps, progress: cleaned, reviewItems: nextReview, batchAttempted: true })))
  assert.ok(oneSavedHtml.includes("规划批次已收尾（无剩余待写入项）") && oneSavedHtml.includes("未写入失败 0 项"))
  assert.ok(!oneSavedHtml.includes("data-plan-retry-edited") && oneSavedHtml.includes(batch[0].uid + ".1"))

  // 部分失败结果页重试按钮文案明确指向预览确认
  const failHtml = plainHtml(renderToStaticMarkup(h(PlanReviewPanel, { ...baseProps, progress: prog, reviewItems: review, batchAttempted: true })))
  assert.ok(failHtml.includes("预览并确认重试（3）") && failHtml.includes("data-plan-retry-edited"))

  // retryPlanEdited 源码契约：重走预览确认并勾选确认，函数体内绝不直接调用 runPlanBatchItems；全跳过直接收尾
  const aiSrc = readFileSync(join(uiDir, "AiPlanner.tsx"), "utf8")
  const rStart = aiSrc.indexOf("  function retryPlanEdited() {")
  const rEnd = aiSrc.indexOf("  function retryPlanOriginal()", rStart)
  const rBody = aiSrc.slice(rStart, rEnd)
  assert.ok(rStart >= 0 && rEnd > rStart)
  assert.ok(rBody.includes('setReviewStep("confirm")') && rBody.includes("setConfirmedChecked(false)"))
  assert.ok(!rBody.includes("runPlanBatchItems("), "retryPlanEdited 不得绕过确认直接写盘")
  assert.ok(rBody.includes("hasPendingNewReviewItems"))
  assert.ok(aiSrc.includes("batchAttempted={batchAttempted}"))
})
test("批次响应核对与 executePlanBatchAttempt：batch_id、逐项 ID、成功 key 与快照内容任一不符均转不确定且不报成功", async () => {
  const items = [
    { item_id: "goal", uid: "aaaaaaaaaaaaaaaa", kind: "目标", when: "2027-01-01", state: "", body: formatPlanGoalBody({ title: "核对G", status: "进行中", progress: 0, note: "", result: "" }), links: [] },
    { item_id: "project", uid: "bbbbbbbbbbbbbbbb", kind: "项目", when: "", state: "", body: formatPlanProjectBody({ title: "核对P", status: "进行中", progress: 0, note: "", result: "", goalKey: "aaaaaaaaaaaaaaaa.1" }), links: ["aaaaaaaaaaaaaaaa.1", "cccccccccccccccc.3"] },
  ]
  const batchId = "batch-verify-1"
  const goodOut = outcomeWithSnapshot(batchId, [
    { item_id: "goal", ok: true, reused: false, key: "aaaaaaaaaaaaaaaa.1", error: "" },
    { item_id: "project", ok: true, reused: false, key: "bbbbbbbbbbbbbbbb.1", error: "" },
  ], items)
  assert.equal(validatePlanBatchOutcomeMatch(batchId, items, goodOut), "", "合法批次响应通过核对")

  const clone = () => JSON.parse(JSON.stringify(goodOut))
  const cases = [
    ["batch_id 不符", o => { o.batch_id = "batch-other" }],
    ["缺少逐项 item_id", o => { o.items.pop() }],
    ["多出未提交 item_id", o => { o.items[1].item_id = "rogue" }],
    ["重复 item_id", o => { o.items[1].item_id = "goal" }],
    ["失败项携带 key", o => { o.items[1] = { item_id: "project", ok: false, reused: false, key: "bbbbbbbbbbbbbbbb.1", error: "x" } }],
    ["成功 key 不在快照 records", o => { o.items[1].key = "bbbbbbbbbbbbbbbb.2" }],
    ["快照 rec.key 与 uid.version 不符", o => { o.snapshot.records[0].key = "aaaaaaaaaaaaaaaa.9" }],
    ["快照 uid 与请求不符", o => { o.snapshot.records[0].uid = "dddddddddddddddd" }],
    ["快照正文与请求不符", o => { o.snapshot.records[0].body = o.snapshot.records[0].body + "\n篡改" }],
    ["快照 when 与请求不符", o => { o.snapshot.records[0].when = "2027-12-31" }],
    ["快照 links 顺序颠倒", o => { o.snapshot.records[1].links.reverse() }],
    ["快照 records 缺失", o => { delete o.snapshot.records }],
  ]
  for (const [name, mutate] of cases) {
    const bad = clone()
    mutate(bad)
    assert.notEqual(validatePlanBatchOutcomeMatch(batchId, items, bad), "", `${name} 应被核对函数拒绝`)
    const r = await executePlanBatchAttempt({ progress: initBatchProgress(items), items, batchId, send: async () => bad })
    assert.equal(r.uncertain, true, `${name}：executePlanBatchAttempt 必须标 uncertain`)
    assert.equal(r.rejected, false, `${name} 不能当整批零写入拒绝`)
    assert.equal(r.result.uncertain, true, `${name}：返回结果改写为 uncertain`)
    assert.ok(r.progress.every(p => p.phase === "unknown"), `${name}：不得把任何本次条目误报 saved`)
    assert.deepEqual(r.savedKeys, [], `${name}：不返回 savedKeys`)
  }

  // 已 saved 的旧项在后续响应异常时仍保持冻结 saved
  const preSaved = [{ itemId: "goal", uid: items[0].uid, phase: "saved", key: "aaaaaaaaaaaaaaaa.1", reused: false, error: "" }]
  const retryItems = [items[1]]
  const badForRetry = outcomeWithSnapshot(batchId, [{ item_id: "project", ok: true, reused: false, key: "bbbbbbbbbbbbbbbb.1", error: "" }], retryItems)
  badForRetry.batch_id = "wrong"
  const r2 = await executePlanBatchAttempt({ progress: preSaved, items: retryItems, batchId, send: async () => badForRetry })
  assert.equal(r2.progress.find(p => p.itemId === "goal").phase, "saved")
  assert.equal(r2.progress.find(p => p.itemId === "project").phase, "unknown")
  assert.deepEqual(r2.savedKeys, [])

  // 合法响应正常报 saved 并透传真实 key
  const okRun = await executePlanBatchAttempt({ progress: initBatchProgress(items), items, batchId, send: async () => clone() })
  assert.equal(okRun.uncertain, false)
  assert.deepEqual(okRun.savedKeys, ["aaaaaaaaaaaaaaaa.1", "bbbbbbbbbbbbbbbb.1"])

  // 静态契约：main.tsx 先核对 outcome 再 applySnapshot，不直接调用裸 load；refreshArchive 先过迟到门禁再应用快照
  const mainSrc = readFileSync(join(uiDir, "main.tsx"), "utf8")
  const ps = mainSrc.indexOf("const planBatchSave = useCallback(")
  const pe = mainSrc.indexOf("const refreshArchive = useCallback(", ps)
  const planSaveSrc = mainSrc.slice(ps, pe)
  assert.ok(ps >= 0 && pe > ps)
  const vIdx = planSaveSrc.indexOf("validatePlanBatchOutcomeMatch(input.batchId, input.items, result)")
  const aIdx = planSaveSrc.indexOf("applySnapshot(result.snapshot)")
  assert.ok(vIdx >= 0 && aIdx > vIdx, "planBatchSave 必须先核对再加载快照")
  assert.ok(planSaveSrc.slice(vIdx, aIdx).includes("uncertain: true") && planSaveSrc.slice(vIdx, aIdx).includes("return {error:"), "核对失败分支返回 uncertain 且不加载快照")
  assert.ok(!planSaveSrc.includes("load("), "planBatchSave 不直接调用裸 load")

  const rf = mainSrc.indexOf("const refreshArchive = useCallback(")
  const re = mainSrc.indexOf("const startAchievement", rf)
  const rfSrc = mainSrc.slice(rf, re)
  assert.ok(rfSrc.includes("refreshingRef.current") && rfSrc.includes("savingRef.current > 0"), "refreshArchive 前置拦截重入与保存中刷新")
  const gIdx = rfSrc.indexOf("shouldApplyRefreshSnapshot({")
  const raIdx = rfSrc.indexOf("applySnapshot(snap)")
  assert.ok(gIdx >= 0 && raIdx > gIdx, "refreshArchive 先过门禁再 applySnapshot")
  assert.ok(rfSrc.slice(gIdx, raIdx).includes("return {error:"), "过期刷新返回 error 而不把快照交给调用方")

  // 只读刷新纯门禁：切档 token、并发快照 version、保存中、选档中均拒绝
  const clean = { tokenAtStart: 2, tokenNow: 2, versionAtStart: 5, versionNow: 5, savingCount: 0, choosing: false }
  assert.equal(shouldApplyRefreshSnapshot(clean), true)
  assert.equal(shouldApplyRefreshSnapshot({ ...clean, tokenNow: 3 }), false)
  assert.equal(shouldApplyRefreshSnapshot({ ...clean, versionNow: 6 }), false)
  assert.equal(shouldApplyRefreshSnapshot({ ...clean, savingCount: 1 }), false)
  assert.equal(shouldApplyRefreshSnapshot({ ...clean, choosing: true }), false)
})

test("跳过/关联已有在面板视图层不计失败或待写；改回新建恢复待写计数；关闭与返回修改不绕过锁定", () => {
  const f = fixture()
  const review = createReviewItemsFromSuggestion({ goal: "G", project: "P", milestone: "M", focus: "A", next: "B" }, { rand: deterministicRand(701) })
  const batch = buildPlanBatchItems(review, f.all).items
  const partialOut = outcomeWithSnapshot("b", [
    { item_id: "goal", ok: true, reused: false, key: batch[0].uid + ".1", error: "" },
    { item_id: "project", ok: false, reused: false, key: "", error: "P失败" },
    { item_id: "milestone", ok: false, reused: false, key: "", error: "M失败" },
    { item_id: "action", ok: false, reused: false, key: "", error: "A失败" },
  ], batch)
  const prog = applyBatchOutcome(initBatchProgress(batch), partialOut, batch.map(i => i.item_id))
  const baseProps = {
    bookFolder: f.book.folder, all: f.all, rows: f.rows, step: "result", batchItems: batch,
    saving: false, confirmedChecked: false, error: "", notice: "",
    onUpdate: () => {}, onGoConfirm: () => {}, onBackEdit: () => {}, onToggleConfirm: () => {},
    onConfirmSave: () => {}, onRetryEdited: () => {}, onRefreshReconcile: () => {}, onRetryOriginal: () => {},
    onDiscardDraft: () => {}, onOpenKey: () => {}, onClose: () => {},
  }
  // 即使父组件尚未清理 progress，视图层也不把 skip/existing 计为失败或待写
  let mixed = updateReviewItem(review, "project", { mode: "skip" })
  mixed = updateReviewItem(mixed, "milestone", { mode: "existing", existingKey: f.mile.key })
  mixed = updateReviewItem(mixed, "action", { mode: "skip" })
  const mixedHtml = plainHtml(renderToStaticMarkup(h(PlanReviewPanel, { ...baseProps, reviewItems: mixed, progress: prog, batchAttempted: true })))
  assert.ok(mixedHtml.includes("规划批次已收尾（无剩余待写入项）") && mixedHtml.includes("未写入失败 0 项"), "未清理 progress 时视图层仍排除 skip/existing")
  assert.ok(!mixedHtml.includes("data-plan-retry-edited"), "仅余 goal saved 与其他 skip/existing 时无重试按钮")

  // 全部失败后 progress 被清空（全跳过），再把 project 改回新建：即使 progress 无该行也恢复待写计数与重试按钮
  const allSkip = review.map(r => ({ ...r, mode: "skip" }))
  const backToNew = updateReviewItem(allSkip, "project", { mode: "new" })
  const backHtml = plainHtml(renderToStaticMarkup(h(PlanReviewPanel, { ...baseProps, reviewItems: backToNew, progress: [], batchAttempted: true })))
  assert.ok(backHtml.includes("预览并确认重试（1）") && backHtml.includes("data-plan-retry-edited"), "改回新建恢复待写计数 1")
  assert.ok(!backHtml.includes("剩余草稿已全部跳过或关联已有"), "有 mode=new 未保存项时不得显示全跳过收尾")

  // 源码契约：closeDialog 不被 batchAttempted 永久锁死，有未写草稿先走显式确认；goInput 在确认/已提交后锁定；跳转先确认关闭成功
  const aiSrc = readFileSync(join(uiDir, "AiPlanner.tsx"), "utf8")
  const cStart = aiSrc.indexOf("  function closeDialog():")
  const cEnd = aiSrc.indexOf("  function goInput()", cStart)
  const cBody = aiSrc.slice(cStart, cEnd)
  assert.ok(cStart >= 0 && cEnd > cStart)
  assert.ok(cBody.includes("isBatchInteractionLocked(batchProgressRef.current, false)") && cBody.includes("return discardPlanDraft()"))
  assert.ok(!cBody.includes("if (savingRef.current || planSavingRef.current || reviewStep === \"confirm\" || batchAttemptedRef.current"), "closeDialog 不得再被 batchAttempted 永久锁死")
  const gBody = aiSrc.slice(cEnd, aiSrc.indexOf("  function submitInput", cEnd))
  assert.ok(gBody.includes('reviewStep === "confirm"') && gBody.includes("batchAttemptedRef.current"))
  assert.ok(aiSrc.includes("if (!reviewLocked && closeDialog())"), "onOpenKey / onOpenPlan 必须先确认 closeDialog 成功")
  assert.ok(aiSrc.includes('onClick={goInput} disabled={saving || reviewLocked || reviewStep === "confirm" || batchAttempted}'))
})
test("响应核对严格成功键为请求 uid.1，只读 reconcile 同时核对一致 key 与 state", () => {
  const items = [
    { item_id: "goal", uid: "aaaaaaaaaaaaaaaa", kind: "目标", when: "", state: "", body: formatPlanGoalBody({ title: "K", status: "进行中", progress: 0, note: "", result: "" }), links: [] },
  ]
  // 成功 key 指向 uid.2：即使快照里恰好有这条 .2 记录也不接受（plan_save 只写/复用 <uid>.1）
  const v2Rec = { uid: items[0].uid, version: 2, kind: items[0].kind, created: "2026-12-30T12:00:00+08:00", when: "", state: "", links: [], body: items[0].body, key: items[0].uid + ".2", review: false }
  const outV2 = { batch_id: "b", snapshot: { folder: "m", kinds: [], states: [], records: [v2Rec], latest: [v2Rec.key], selected: null }, items: [{ item_id: "goal", ok: true, reused: true, key: v2Rec.key, error: "" }] }
  assert.notEqual(validatePlanBatchOutcomeMatch("b", items, outV2), "", "成功 key 为 .2 即使快照有该记录也必须拒绝")

  // 只读 reconcile：磁盘存在同 uid v1 但 key 字符串不精确或 state 与请求不一致时不得标 saved
  const baseProg = [{ itemId: "goal", uid: items[0].uid, phase: "unknown", key: "", reused: false, error: "超时" }]
  const badKeyRec = { uid: items[0].uid, version: 1, kind: items[0].kind, created: "2026-12-30T12:00:00+08:00", when: "", state: "", links: [], body: items[0].body, key: "bbbbbbbbbbbbbbbb.1", review: false }
  const recBadKey = reconcileBatchWithSnapshot(baseProg, items, [badKeyRec])
  assert.notEqual(recBadKey[0].phase, "saved", "reconcile 不得接受与请求 uid.1 不一致的 key")

  const wrongStateRec = { ...badKeyRec, key: items[0].uid + ".1", state: "已完成" }
  const recBadState = reconcileBatchWithSnapshot(baseProg, items, [wrongStateRec])
  assert.notEqual(recBadState[0].phase, "saved", "reconcile 不得忽略 state 差异标 saved")

  const exactRec = { ...wrongStateRec, state: "" }
  const recOk = reconcileBatchWithSnapshot(baseProg, items, [exactRec])
  assert.equal(recOk[0].phase, "saved")
  assert.equal(recOk[0].key, items[0].uid + ".1", "核对一致后取真实精确版本键")

})