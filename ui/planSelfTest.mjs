import { test, after } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"

// 规划模型、批次审阅/重试状态机、桥客户端与非污染口径自测：只用虚构数据与假 WebView 宿主，不触碰真实档案、不联网、不写工作区。
const uiDir = dirname(fileURLToPath(import.meta.url))
const require = createRequire(join(uiDir, "package.json"))
const esbuild = require("esbuild")

const entry = `
export * from "./planFormat"
export * from "./planModel"
export * from "./planReview"
export { bridge } from "./bridge"
export { headingOf, matchesQuery, searchLatest, isInLibraryFilter, recordMatchScore } from "./shellNav"
export { titleOf } from "./workViewModel"
export { WorkViews } from "./workViews"
export { buildAdoptedAction } from "./aiModel"
export {
  isStructuredContinuationRecord, buildRecentRecords, buildRecentProgress, buildStaleReminders,
  buildActionItems, parseActionBody, formatActionBody, isActionRecord, isAchievementRecord,
} from "./todayModel"
export { renderToStaticMarkup } from "react-dom/server"
export { createElement } from "react"
`
const tmpDir = mkdtempSync(join(tmpdir(), "mylifeos-plan-selftest-"))
const outfile = join(tmpDir, "bundle.cjs")
esbuild.buildSync({
  stdin: { contents: entry, resolveDir: uiDir, loader: "tsx" },
  bundle: true, platform: "node", format: "cjs", outfile, jsx: "automatic",
  define: { "process.env.NODE_ENV": '"test"' }, logLevel: "silent",
})
after(() => rmSync(tmpDir, { recursive: true, force: true }))

const posted = []
const listeners = []
const timers = new Map()
const timerDelays = new Map()
let timerSeq = 0
globalThis.window = {
  chrome: { webview: {
    postMessage(raw) { posted.push(JSON.parse(raw)) },
    addEventListener(type, fn) { if (type === "message") listeners.push(fn) },
  } },
  addEventListener() {},
  setTimeout: (fn, ms) => { const id = ++timerSeq; timers.set(id, fn); timerDelays.set(id, ms); return id },
  clearTimeout: (id) => { timers.delete(id) },
}

const api = require(outfile)
const {
  PLAN_GOAL_HEADER, PLAN_PROJECT_HEADER, MILESTONE_HEADER, PLAN_ACTION_HEADER, PLAN_STATUSES,
  formatPlanGoalBody, parsePlanGoalBody, formatPlanProjectBody, parsePlanProjectBody,
  formatPlanMilestoneBody, parsePlanMilestoneBody, formatPlanActionBody, parsePlanActionBody,
  planDisplayTitle, planSearchBody, planParentOfBody, isPlanUid, isPlanExactKey, hasPlanHeader, isPlanGoalMarker, validatePlanWhenStrict,
  buildPlanIndex, classifyPlanRecord, isProjectContainerRecord, isMilestoneRecordLike, actionParentKeyOf, mergeSelectedLinksPreserveOrder, effectiveParentKeyForBatchItem,
  parentLinkOf, ancestorsOf, descendantsOf, progressSummaryOf, relatedLinksOf,
  newPlanForm, formFromRecord, validatePlanForm, buildPlanSaveValues, transitionPlanForm,
  parentCandidatesFor, planMatchesFilter, planTreeRoots, depthInTree,
  createReviewItemsFromSuggestion, updateReviewItem, validateReviewBatch, buildPlanBatchItems, buildRetryReviewBatchItems,
  initBatchProgress, applyBatchOutcome, applyBatchUncertain, reconcileBatchWithSnapshot,
  buildPendingRetryItems, batchProgressSummary, isBatchInteractionLocked, canEditBatchItem,
  bridge, headingOf, matchesQuery, searchLatest, isInLibraryFilter, recordMatchScore, titleOf, WorkViews,
  buildAdoptedAction, isStructuredContinuationRecord, buildRecentRecords, buildRecentProgress, buildStaleReminders,
  buildActionItems, parseActionBody, formatActionBody, isActionRecord, isAchievementRecord,
  renderToStaticMarkup, createElement: h,
} = api

const U = (n) => BigInt(n).toString(16).padStart(16, "0")
const rec = (o = {}) => {
  const uid = o.uid || U(1)
  const version = o.version ?? 1
  return {
    uid, version, kind: o.kind || "经历", created: o.created || "2026-12-01T09:00:00+08:00",
    when: o.when || "", state: o.state || "", links: o.links || [], body: o.body || "虚构正文",
    key: o.key || `${uid}.${version}`, review: o.review || false,
  }
}
const respond = (obj) => { for (const fn of listeners) fn({ data: JSON.stringify(obj) }) }
const lastPosted = () => posted[posted.length - 1]
const planMessages = () => posted.filter(m => m.method === "plan_save")

function deterministicRand(seedStart = 1) {
  let s = seedStart >>> 0
  return () => {
    const out = new Uint8Array(8)
    for (let i = 0; i < 8; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; out[i] = (s >>> 24) & 0xff }
    return out
  }
}

function makeArchiveFixture() {
  const exp = rec({ uid: U(1), kind: "经历", body: "虚构经历：和同事甲整理了试点清单", when: "2026 年秋" })
  const legacyGoalV1 = rec({ uid: U(2), version: 1, kind: "目标", body: "旧普通目标：锻炼身体\n保持每周三次", when: "今年" })
  const legacyGoalV2 = rec({ uid: U(2), version: 2, kind: "目标", body: "旧普通目标：锻炼身体与体能", when: "今年" })
  const legacyProj = rec({ uid: U(3), version: 1, kind: "项目", body: "旧普通项目：整理公开笔记\n第二行细节", when: "2026 年冬", links: [legacyGoalV1.key] })
  const goal = rec({ uid: U(10), kind: "目标", body: formatPlanGoalBody({ title: "换到更合适的发展轨道", status: "进行中", progress: 30, note: "真实备注关键字bluebird", result: "" }), when: "2027 年春", links: [exp.key] })
  const proj = rec({ uid: U(11), kind: "项目", body: formatPlanProjectBody({ title: "公开作品集筹备", status: "进行中", progress: 20, parentKey: goal.key, note: "项目说明", result: "" }), when: "2027 春季", links: [goal.key, exp.key] })
  const mile = rec({ uid: U(12), kind: "项目", body: formatPlanMilestoneBody({ title: "完成第一轮外部试用", status: "进行中", progress: 10, condition: "完成 3 次用户内测并记录反馈", result: "", parentKey: proj.key }), when: "2027-03-31", links: [proj.key] })
  const actA = rec({ uid: U(13), kind: "项目", body: formatActionBody({ focus: "发第一封邀约邮件", next: "先列联系人名单", status: "进行中", review: "" }), when: "2027-03-01", links: [mile.key], created: "2026-11-01T09:00:00+08:00" })
  const actB = rec({ uid: U(14), kind: "项目", body: formatActionBody({ focus: "完成内测脚本", next: "整理反馈", status: "已完成", review: "三位试用者都完成流程" }), when: "", links: [mile.key], created: "2026-11-02T09:00:00+08:00" })
  const actArch = rec({ uid: U(15), kind: "项目", body: formatActionBody({ focus: "已暂停的旧方向调研", next: "暂不推进", status: "已归档", review: "方向已调整" }), when: "", links: [mile.key], created: "2026-10-01T09:00:00+08:00" })
  const ach = rec({ uid: U(16), kind: "项目", body: "【MyLifeOS 成果整理 v1】\n- 个人行动：编写检查清单\n- 结果：两个小组采用\n- 量化依据：\n- 能力判断：", links: [exp.key] })
  const jd = rec({ uid: U(17), kind: "求职", body: "【MyLifeOS 岗位JD v1】\n- 岗位名称：流程专员\n- 要求：梳理流程", links: [] })
  const resume = rec({ uid: U(18), kind: "求职", body: "【MyLifeOS 简历草稿 v1】\n- 简历标题：简历", links: [] })
  const badMile = rec({ uid: U(19), kind: "项目", body: `${MILESTONE_HEADER}\n- 标题：损坏里程碑待修复\n- 状态：未知状态`, links: [proj.key] })
  const badAct = rec({ uid: U(20), kind: "项目", body: `${PLAN_ACTION_HEADER}\n- 重点：损坏行动\n- 状态：已删除`, links: [] })
  const person = rec({ uid: U(21), kind: "人物", body: "同事甲代称" })
  const decision = rec({ uid: U(22), kind: "决策", body: "当时决定先做小步验证" })
  const allRows = [exp, legacyGoalV1, legacyGoalV2, legacyProj, goal, proj, mile, actA, actB, actArch, ach, jd, resume, badMile, badAct, person, decision]
  const all = Object.fromEntries(allRows.map(r => [r.key, r]))
  const latestMap = new Map()
  for (const r of allRows) {
    const cur = latestMap.get(r.uid)
    if (!cur || r.version > cur.version) latestMap.set(r.uid, r)
  }
  const rows = [...latestMap.values()]
  const book = { folder: "虚构规划档案", encrypted: true, kinds: ["经历", "人物", "项目", "求职", "判断", "目标", "决策"], states: ["待确认", "已确认", "已撤回"], records: allRows, latest: rows.map(r => r.key), selected: null, achievements: [] }
  return { exp, legacyGoalV1, legacyGoalV2, legacyProj, goal, proj, mile, actA, actB, actArch, ach, jd, resume, badMile, badAct, person, decision, all, rows, book }
}

test("规划正文格式与 Blood 同构：精确序列化、CRLF 往返与严格拒绝", () => {
  const gb = formatPlanGoalBody({ title: "换到更适合的方向", status: "进行中", progress: 25, note: "为什么想变", result: "" })
  assert.equal(gb, `${PLAN_GOAL_HEADER}\n- 标题：换到更适合的方向\n- 状态：进行中\n- 进度：25\n- 说明：为什么想变\n- 结果：`)
  assert.deepEqual(parsePlanGoalBody(gb), { title: "换到更适合的方向", status: "进行中", progress: 25, note: "为什么想变", result: "" })
  assert.deepEqual(parsePlanGoalBody(gb.replace(/\n/g, "\r\n") + "\r\n"), parsePlanGoalBody(gb))

  const pb = formatPlanProjectBody({ title: "求职准备项目", status: "进行中", progress: 10, parentKey: "1111111111111111.1", note: "分三步", result: "" })
  assert.equal(pb, `${PLAN_PROJECT_HEADER}\n- 标题：求职准备项目\n- 状态：进行中\n- 进度：10\n- 上级：1111111111111111.1\n- 说明：分三步\n- 结果：`)
  assert.equal(planParentOfBody(pb), "1111111111111111.1")
  assert.deepEqual(parsePlanProjectBody(pb).parentKey, "1111111111111111.1")

  const mb = formatPlanMilestoneBody({ title: "完成第一轮投递", status: "进行中", progress: 0, condition: "投出 5 份定制简历并登记反馈", result: "", parentKey: "2222222222222222.1" })
  assert.equal(mb, `${MILESTONE_HEADER}\n- 标题：完成第一轮投递\n- 状态：进行中\n- 进度：0\n- 达成条件：投出 5 份定制简历并登记反馈\n- 结果：\n- 上级：2222222222222222.1`)
  assert.ok(parsePlanMilestoneBody(mb))

  const doneM = formatPlanMilestoneBody({ title: "完成第一轮投递", status: "已完成", progress: 100, condition: "条件", result: "实际投出并收到回复", parentKey: "-" })
  assert.ok(parsePlanMilestoneBody(doneM))
  assert.equal(planParentOfBody(doneM), "")
  assert.equal(planParentOfBody(gb), "")

  for (const status of ["进行中", "已完成", "已归档"]) {
    const ab = formatPlanActionBody({ focus: "重点甲", next: "下一步乙", status, review: "回看丙" })
    assert.equal(parsePlanActionBody(ab).status, status)
  }
  assert.equal(formatPlanActionBody({ focus: "a", next: "b", status: "已完成", review: "r" }), formatActionBody({ focus: "a", next: "b", status: "已完成", review: "r" }))

  const badGoals = [
    "", "普通目标正文", `${PLAN_GOAL_HEADER}`, `${PLAN_GOAL_HEADER}附加字`,
    `${PLAN_GOAL_HEADER}\n- 标题：\n- 状态：进行中\n- 进度：0\n- 说明：\n- 结果：`,
    `${PLAN_GOAL_HEADER}\n- 标题： 前后空格 \n- 状态：进行中\n- 进度：0\n- 说明：\n- 结果：`,
    `${PLAN_GOAL_HEADER}\n- 标题：甲\n- 状态：待确认\n- 进度：0\n- 说明：\n- 结果：`,
    `${PLAN_GOAL_HEADER}\n- 标题：甲\n- 状态：进行中\n- 进度：101\n- 说明：\n- 结果：`,
    `${PLAN_GOAL_HEADER}\n- 标题：甲\n- 状态：进行中\n- 进度：01\n- 说明：\n- 结果：`,
    `${PLAN_GOAL_HEADER}\n- 标题：甲\n\n- 状态：进行中\n- 进度：0\n- 说明：\n- 结果：`,
    `${PLAN_GOAL_HEADER}\n- 标题：甲\n- 状态：进行中\n- 进度：0\n- 说明：\n- 结果：\n- 多余：行`,
  ]
  for (const bad of badGoals) {
    assert.equal(parsePlanGoalBody(bad), null, bad)
  }
  assert.equal(isPlanGoalMarker(`${PLAN_GOAL_HEADER}附加字`), false, "首行多出文字按普通记录处理")
  assert.throws(() => formatPlanMilestoneBody({ title: "甲", status: "已完成", progress: 100, condition: "条件", result: "", parentKey: "-" }), /必须填写实际结果/)
  assert.throws(() => formatPlanMilestoneBody({ title: "甲", status: "进行中", progress: 0, condition: "", result: "", parentKey: "-" }), /达成条件 不能为空/)
  assert.equal(parsePlanMilestoneBody(`${MILESTONE_HEADER}\n- 标题：甲\n- 状态：进行中\n- 进度：0\n- 达成条件：条件\n- 结果：\n- 上级：BAD.1`), null)
  assert.throws(() => formatPlanGoalBody({ title: "第一行\n- 状态：已归档", status: "进行中", progress: 0, note: "", result: "" }), /不能换行/)
  assert.throws(() => formatPlanGoalBody({ title: "含\u0000NUL", status: "进行中", progress: 0, note: "", result: "" }), /NUL/)
  assert.ok(formatPlanGoalBody({ title: "字".repeat(170), status: "进行中", progress: 0, note: "", result: "" }))
  assert.throws(() => formatPlanGoalBody({ title: "字".repeat(171), status: "进行中", progress: 0, note: "", result: "" }), /512/)
  assert.equal(validatePlanWhenStrict(" 2027 春"), "时间安排首尾不能有多余空白。")
  assert.equal(validatePlanWhenStrict("2027 春"), "")
  assert.equal(validatePlanWhenStrict("a\nb").length > 0, true)
  assert.equal(isPlanUid("0123456789abcdef"), true)
  assert.equal(isPlanUid("0123456789abcdeF"), false)
  assert.equal(isPlanExactKey("0123456789abcdef.18446744073709551615"), true)
  assert.equal(isPlanExactKey("0123456789abcdef.18446744073709551616"), false)
})
test("严格分类：旧普通目标/项目可用，行动、成果、JD、简历、里程碑互不混类", () => {
  const f = makeArchiveFixture()
  assert.equal(classifyPlanRecord(f.exp, f.all), null)
  assert.equal(classifyPlanRecord(f.ach, f.all), null)
  assert.equal(classifyPlanRecord(f.jd, f.all), null)
  assert.equal(classifyPlanRecord(f.resume, f.all), null)
  assert.equal(classifyPlanRecord(f.person, f.all), null)
  assert.equal(classifyPlanRecord(f.decision, f.all), null)

  const lg = classifyPlanRecord(f.legacyGoalV2, f.all)
  assert.equal(lg.type, "goal"); assert.equal(lg.legacy, true); assert.equal(lg.status, "普通"); assert.equal(lg.progress, null); assert.equal(lg.valid, true)
  const lp = classifyPlanRecord(f.legacyProj, f.all)
  assert.equal(lp.type, "project"); assert.equal(lp.legacy, true); assert.equal(lp.status, "普通"); assert.equal(lp.progress, null)
  assert.equal(isProjectContainerRecord(f.legacyProj), true)

  const m = classifyPlanRecord(f.mile, f.all)
  assert.equal(m.type, "milestone"); assert.equal(isMilestoneRecordLike(f.mile), true); assert.equal(isProjectContainerRecord(f.mile), false)
  const archAct = classifyPlanRecord(f.actArch, f.all)
  assert.equal(archAct.type, "action"); assert.equal(archAct.status, "已归档"); assert.equal(isProjectContainerRecord(f.actArch), false)
  assert.equal(isProjectContainerRecord(f.ach), false)

  const bm = classifyPlanRecord(f.badMile, f.all)
  assert.equal(bm.type, "milestone"); assert.equal(bm.invalidFormat, true); assert.equal(bm.status, "普通")
  assert.equal(isProjectContainerRecord(f.badMile), false, "格式损坏的里程碑也不能冒充普通项目做里程碑上级")
  const ba = classifyPlanRecord(f.badAct, f.all)
  assert.equal(ba.type, "action"); assert.equal(ba.invalidFormat, true)
  assert.equal(isProjectContainerRecord(f.badAct), false, "首行是行动标记的损坏文件也不能冒充项目做里程碑上级")

  const idx = buildPlanIndex(f.rows, f.all)
  assert.equal(idx.items.length, f.rows.filter(r => classifyPlanRecord(r, f.all)).length)
  for (const info of idx.items) {
    assert.notEqual(info.record.kind, "经历")
    assert.notEqual(info.record.kind, "求职")
    assert.equal(isAchievementRecord(info.record), false)
  }
  const counts = { goal: 0, project: 0, milestone: 0, action: 0 }
  for (const i of idx.items) counts[i.type]++
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), idx.items.length)
  assert.equal(counts.milestone, 2)
  assert.equal(counts.action, 4)
})

test("表单校验、保存值、完成/重开/归档/恢复与旧普通记录转换保真", () => {
  const f = makeArchiveFixture()
  const form = newPlanForm("project", {
    title: "  关联旧目标的新项目  ", when: " 2027-06 ", parentKey: f.legacyGoalV2.key,
    note: "备注", linkKeys: [f.exp.key, f.legacyGoalV2.key, f.exp.key],
  })
  const built = buildPlanSaveValues(form, f.all)
  assert.equal(built.ok, true)
  assert.equal(built.values.kind, "项目")
  assert.equal(built.values.when, "2027-06")
  assert.equal(built.values.state, "")
  assert.deepEqual(built.values.links, [f.legacyGoalV2.key, f.exp.key])
  const pp = parsePlanProjectBody(built.values.body)
  assert.equal(pp.parentKey, f.legacyGoalV2.key)
  assert.equal(pp.title, "关联旧目标的新项目")

  assert.equal(buildPlanSaveValues({ ...form, title: "  " }, f.all).ok, false)
  assert.equal(buildPlanSaveValues({ ...form, parentKey: f.exp.key }, f.all).ok, false, "经历不能做规划项目上级")
  assert.equal(buildPlanSaveValues({ ...form, when: "2027\n2028" }, f.all).ok, false)
  assert.equal(buildPlanSaveValues({ ...form, progress: 120 }, f.all).ok, false)
  assert.equal(buildPlanSaveValues(newPlanForm("milestone", { title: "M", condition: "条件", parentKey: f.mile.key }), f.all).ok, false, "里程碑不能挂在另一里程碑下")
  assert.equal(buildPlanSaveValues(newPlanForm("milestone", { title: "M", condition: "条件", parentKey: f.actA.key }), f.all).ok, false, "里程碑不能挂在行动下")
  assert.equal(buildPlanSaveValues(newPlanForm("milestone", { title: "M", condition: "条件", parentKey: f.goal.key }), f.all).ok, false, "里程碑上级不能是目标")
  assert.equal(buildPlanSaveValues(newPlanForm("action", { title: "A", step: "S", parentKey: f.exp.key }), f.all).ok, false)
  assert.equal(buildPlanSaveValues(form, f.all, f.legacyGoalV2.uid).ok, false, "selfUid 与上级记录 uid 相同时拒写")

  const pSpecial = rec({ uid: U(40), kind: "项目", body: formatPlanProjectBody({ title: "P40", status: "进行中", progress: 0, parentKey: f.legacyGoalV2.key, note: "", result: "" }), links: [f.legacyGoalV2.key] })
  const chainAll = { ...f.all, [pSpecial.key]: pSpecial }
  assert.match(validatePlanForm(newPlanForm("action", { title: "A", step: "B", parentKey: pSpecial.key }), chainAll, f.legacyGoalV2.uid), /循环/)
  assert.equal(validatePlanForm(newPlanForm("goal", { title: "G", parentKey: f.legacyGoalV2.key }), f.all), "规划目标为顶层条目，上级请留空；其他关系可勾选参考关联。")

  const projForm = formFromRecord(classifyPlanRecord(f.proj, f.all))
  const doneProj = transitionPlanForm(projForm, "complete")
  assert.equal(doneProj.status, "已完成"); assert.equal(doneProj.progress, 100)
  const archivedProj = transitionPlanForm(doneProj, "archive")
  assert.equal(archivedProj.status, "已归档"); assert.equal(archivedProj.progress, 100)
  const restoredProj = transitionPlanForm(archivedProj, "restore")
  assert.equal(restoredProj.status, "进行中"); assert.equal(restoredProj.progress, 0)
  const reopenedProj = transitionPlanForm(doneProj, "reopen")
  assert.equal(reopenedProj.progress, 0); assert.equal(reopenedProj.result, projForm.result)

  const mInfo = classifyPlanRecord(f.mile, f.all)
  const mBase = formFromRecord(mInfo)
  const mDoneEmpty = buildPlanSaveValues(transitionPlanForm(mBase, "complete"), f.all, mInfo.uid)
  assert.equal(mDoneEmpty.ok, false, "里程碑无结果时快速完成不写入")
  const mDoneOk = buildPlanSaveValues(transitionPlanForm({ ...mBase, result: "三位内测者均完成" }, "complete"), f.all, mInfo.uid)
  assert.equal(mDoneOk.ok, true)
  assert.equal(parsePlanMilestoneBody(mDoneOk.values.body).result, "三位内测者均完成")
  assert.equal(parsePlanMilestoneBody(mDoneOk.values.body).progress, 100)

  const actArchSave = buildPlanSaveValues(transitionPlanForm(formFromRecord(classifyPlanRecord(f.actA, f.all)), "archive"), f.all, f.actA.uid)
  assert.equal(actArchSave.ok, true)
  assert.equal(parseActionBody(actArchSave.values.body).status, "已归档")
  assert.equal(actArchSave.values.when, f.actA.when)

  const legacyInfo = classifyPlanRecord(f.legacyProj, f.all)
  const legacyForm = formFromRecord(legacyInfo)
  assert.ok(legacyForm.note.includes("第二行细节"))
  const legacySave = buildPlanSaveValues({ ...legacyForm, title: "旧普通项目转规划项目" }, f.all, legacyInfo.uid)
  assert.equal(legacySave.ok, true)
  assert.ok(f.legacyProj.body.includes("第二行细节"), "旧普通记录原正文未被修改")
  assert.ok(legacySave.values.links.includes(f.legacyGoalV1.key))
  assert.ok(parsePlanProjectBody(legacySave.values.body))

  const badForm = formFromRecord(classifyPlanRecord(f.badMile, f.all))
  const fixedBad = buildPlanSaveValues({ ...badForm, condition: badForm.condition || "补齐达成条件" }, f.all, f.badMile.uid)
  assert.equal(fixedBad.ok, true)
  assert.ok(parsePlanMilestoneBody(fixedBad.values.body))
})

test("上下级树、旧版精确链接与最新提示、子孙进展及重开快照一致性", () => {
  const f = makeArchiveFixture()
  const idx = buildPlanIndex(f.rows, f.all)
  const goalInfo = idx.byUid.get(f.goal.uid)
  const projInfo = idx.byUid.get(f.proj.uid)
  const mileInfo = idx.byUid.get(f.mile.uid)

  assert.ok(idx.childrenByUid.get(goalInfo.uid).some(c => c.uid === f.proj.uid))
  assert.ok(idx.childrenByUid.get(projInfo.uid).some(c => c.uid === f.mile.uid))
  assert.ok(idx.childrenByUid.get(f.legacyGoalV2.uid).some(c => c.uid === f.legacyProj.uid), "旧普通项目关联旧目标也出现在该目标（uid 维度）下级中")
  assert.equal(parentLinkOf(idx.byUid.get(f.legacyProj.uid), idx).stale, true, "旧普通项目链接目标 v1 而目标最新为 v2 时提示旧版链接")
  assert.ok(!idx.childrenByUid.get(projInfo.uid).some(c => c.uid === f.badMile.uid), "缺有效 - 上级 的损坏里程碑不算项目结构下级")

  const ps = progressSummaryOf(goalInfo, idx)
  assert.equal(ps.actions.total, 3)
  assert.equal(ps.actions.done, 1)
  assert.equal(ps.actions.active, 1)
  assert.equal(ps.actions.archived, 1)
  assert.equal(ps.actions.done + ps.actions.active + ps.actions.archived + ps.actions.other, ps.actions.total)
  assert.equal(goalInfo.progress, 30, "手填进度与下级统计互不覆盖")
  assert.equal(progressSummaryOf(mileInfo, idx).direct.total, 3)

  const goalV2 = rec({ uid: f.goal.uid, version: 2, kind: "目标", body: formatPlanGoalBody({ title: "规划目标第二版", status: "进行中", progress: 40, note: "", result: "" }), links: [] })
  const rowsAfterRev = f.rows.map(r => r.uid === f.goal.uid ? goalV2 : r)
  const allAfterRev = { ...f.all, [goalV2.key]: goalV2 }
  const idxRev = buildPlanIndex(rowsAfterRev, allAfterRev)
  const pAfter = idxRev.byUid.get(f.proj.uid)
  const pl = parentLinkOf(pAfter, idxRev)
  assert.equal(pl.key, f.goal.key)
  assert.equal(pl.record.version, 1)
  assert.equal(pl.stale, true)
  assert.equal(pl.latestKey, goalV2.key)
  const anc = ancestorsOf(idxRev.byUid.get(f.mile.uid), idxRev)
  assert.equal(anc.length, 2)
  assert.equal(anc[1].key, f.goal.key, "里程碑的上级链显示当时精确链接的目标 v1 而非最新 v2")
  assert.ok(idxRev.childrenByUid.get(goalV2.uid).some(c => c.uid === f.proj.uid))
  assert.ok(!parentCandidatesFor("project", idxRev, f.proj.uid).some(c => c.uid === f.proj.uid))
  assert.ok(parentCandidatesFor("milestone", idxRev, f.mile.uid).every(c => !descendantsOf(f.mile.uid, idxRev).some(d => d.uid === c.uid)))

  const rel = relatedLinksOf(f.legacyProj, allAfterRev)
  const goalRel = rel.find(l => l.key === f.legacyGoalV1.key)
  assert.equal(goalRel.isLatest, false)
  assert.equal(goalRel.latestKey, f.legacyGoalV2.key)

  const reopenedAll = Object.fromEntries(Object.values(allAfterRev).map(r => [r.key, { ...r }]))
  const reopenedRows = Object.values(reopenedAll).filter(r => rowsAfterRev.some(l => l.key === r.key))
  const idxReopen = buildPlanIndex(reopenedRows, reopenedAll)
  assert.equal(idxReopen.items.length, idxRev.items.length)
  assert.deepEqual(progressSummaryOf(idxReopen.byUid.get(goalInfo.uid), idxReopen), progressSummaryOf(idxRev.byUid.get(goalInfo.uid), idxRev))
  assert.equal(depthInTree(idxReopen.byUid.get(f.mile.uid), idxReopen), 2)
})
test("筛选、树展平与搜索只匹配语义字段不碰格式元数据", () => {
  const f = makeArchiveFixture()
  const idx = buildPlanIndex(f.rows, f.all)
  const base = { type: "全部", status: "全部", query: "" }
  const types = ["goal", "project", "milestone", "action"]
  const tCounts = types.map(t => idx.items.filter(i => planMatchesFilter(i, { ...base, type: t })).length)
  assert.equal(tCounts.reduce((a, b) => a + b, 0), idx.items.length)
  const buckets = ["进行中", "已完成", "已归档", "普通"]
  const sCounts = buckets.map(s => idx.items.filter(i => planMatchesFilter(i, { ...base, status: s })).length)
  assert.equal(sCounts.reduce((a, b) => a + b, 0), idx.items.length, "四个状态桶为完备互斥分区（含普通/格式无效）")

  for (const metaTerm of ["MyLifeOS", "【", "】", "规划目标 v1", "- 进度：", "- 状态：进行中"]) {
    const hits = idx.items.filter(i => planMatchesFilter(i, { ...base, query: metaTerm }) && i.type !== "action" && !i.invalidFormat)
    assert.equal(hits.length, 0, `元数据词「${metaTerm}」不应命中结构化规划条目`)
  }
  assert.ok(idx.items.filter(i => planMatchesFilter(i, { ...base, query: "bluebird" })).some(i => i.key === f.goal.key), "说明里的真实词可检索")
  assert.ok(idx.items.filter(i => planMatchesFilter(i, { ...base, type: "milestone", query: "内测 反馈" })).some(i => i.key === f.mile.key), "里程碑按达成条件多词检索")
  assert.ok(idx.items.filter(i => planMatchesFilter(i, { ...base, query: "损坏里程碑" })).length >= 1, "损坏格式可按原文检索以便修复")

  const onlyMiles = idx.items.filter(i => planMatchesFilter(i, { ...base, type: "milestone" }))
  assert.ok(onlyMiles.every(i => i.type === "milestone"))
  const roots = planTreeRoots(onlyMiles, idx)
  assert.equal(roots.length, onlyMiles.length, "父项目不在筛选结果中，所有命中里程碑都作为根展示不丢失")
})

test("今日续做/近期推进/长期提醒/导航项目口径不被新规划条目污染", () => {
  const f = makeArchiveFixture()
  const now = new Date(2026, 11, 30, 12, 0)
  for (const r of [f.goal, f.proj, f.mile, f.actA, f.actB, f.actArch]) {
    assert.equal(isStructuredContinuationRecord(r), true, `${r.key} 不应进入最近续做`)
  }
  assert.equal(isStructuredContinuationRecord(f.legacyGoalV2), false)
  assert.equal(isStructuredContinuationRecord(f.legacyProj), false)
  const recent = buildRecentRecords(f.rows, 50).map(r => r.key)
  assert.ok(!recent.includes(f.goal.key) && !recent.includes(f.proj.key) && !recent.includes(f.mile.key))
  assert.ok(!recent.includes(f.actArch.key) && !recent.includes(f.actA.key))
  assert.ok(recent.includes(f.legacyGoalV2.key) && recent.includes(f.legacyProj.key))

  const progress = buildRecentProgress(f.rows, now, 999).map(p => p.key)
  assert.ok(!progress.includes(f.proj.key) && !progress.includes(f.mile.key), "规划项目与里程碑不进旧近期推进")
  assert.ok(progress.includes(f.legacyProj.key), "旧普通项目保留在近期推进")

  const stale = buildStaleReminders(f.rows, now)
  assert.ok(stale.some(s => s.key === f.legacyGoalV2.key), "旧普通目标仍保留原有 14 天提醒")
  assert.ok(stale.some(s => s.key === f.actA.key), "进行中行动仍保留原有 7 天提醒")
  assert.ok(!stale.some(s => s.key === f.goal.key), "结构化规划目标不进入旧长期提醒")
  assert.ok(!stale.some(s => s.key === f.actArch.key) && !stale.some(s => s.key === f.actB.key), "已归档与已完成行动不提醒")

  const ai = buildActionItems(f.rows, f.all)
  assert.deepEqual(ai.active.map(i => i.key), [f.actA.key])
  assert.deepEqual(ai.done.map(i => i.key), [f.actB.key])

  assert.equal(headingOf(f.goal), "换到更合适的发展轨道")
  assert.equal(titleOf(f.mile), "完成第一轮外部试用")
  assert.equal(headingOf(f.actArch), "已暂停的旧方向调研")
  assert.ok(!headingOf(f.badMile).includes("MyLifeOS"))
  const projTab = searchLatest(f.rows, "项目", "")
  assert.ok(!projTab.some(r => r.key === f.mile.key || r.key === f.badMile.key), "项目 tab 列表不含里程碑")
  assert.ok(projTab.some(r => r.key === f.proj.key) && projTab.some(r => r.key === f.legacyProj.key))
  assert.ok(searchLatest(f.rows, "全部", "").some(r => r.key === f.mile.key), "全部档案仍可查里程碑")
  assert.equal(matchesQuery(f.goal, "MyLifeOS"), false)
  assert.equal(matchesQuery(f.goal, "标题"), false)
  assert.equal(matchesQuery(f.goal, "bluebird 2027"), true)
  assert.equal(recordMatchScore(f.goal, "MyLifeOS"), 0)
  assert.ok(recordMatchScore(f.goal, "更合适的发展轨道") > 0)
  assert.ok(recordMatchScore(f.mile, "里程碑") > 0)
  assert.ok(recordMatchScore(f.mile, "里程碑") > recordMatchScore(f.goal, "里程碑"))

  const html = renderToStaticMarkup(h(WorkViews, {
    filter: "项目", matches: f.rows.filter(r => isInLibraryFilter(r, "项目")), rows: f.rows, all: f.all,
    book: f.book, select: () => {}, edit: () => {},
  }))
  assert.ok(html.includes("公开作品集筹备"), "规划项目仍在项目看板可见")
  assert.ok(html.includes("旧普通项目：整理公开笔记"), "旧普通项目仍在项目看板可见")
  assert.ok(!html.includes("完成第一轮外部试用"), "里程碑标题不进入旧项目看板渲染")
  assert.ok(html.length > 500 && !html.includes("NaN"))
})

test("AI 建议审阅：逐项修改、选用/跳过、关联已有、来源精确键与零写取消", () => {
  const f = makeArchiveFixture()
  const source = { goal: "转行到流程改进方向", project: "三个月求职冲刺", milestone: "完成 10 次面试复盘", focus: "先写岗位差距清单", next: "对照一条 JD 列三条差距" }
  let review = createReviewItemsFromSuggestion(source, { rand: deterministicRand(77) })
  assert.deepEqual(review.map(r => r.slot), ["goal", "project", "milestone", "action"])
  assert.ok(review.every(r => isPlanUid(r.uid)))
  assert.equal(new Set(review.map(r => r.uid)).size, 4)
  assert.equal(review[2].condition, source.milestone)

  review = updateReviewItem(review, "goal", { title: "本人修改后的目标", when: "2027 Q1", note: "背景" })
  review = updateReviewItem(review, "project", { title: "本人修改后的项目" })
  review = updateReviewItem(review, "milestone", { condition: "累计完成 10 次复盘并归档记录" })
  review = updateReviewItem(review, "action", { title: "先改标题的行动重点", step: "修改后的下一步", when: "2027-01-10" })
  review = updateReviewItem(review, "milestone", { extraLinks: [f.exp.key] })
  assert.equal(planMessages().length, 0, "编辑、选用、跳过过程绝不写盘")

  const built = buildPlanBatchItems(review, f.all, f.exp.key)
  assert.equal(built.ok, true)
  assert.equal(built.items.length, 4)
  assert.deepEqual(built.items.map(i => i.item_id), ["goal", "project", "milestone", "action"])
  assert.deepEqual(built.items.map(i => i.uid), review.map(r => r.uid))
  for (const it of built.items) {
    assert.equal(it.state, "")
    assert.equal(new Set(it.links).size, it.links.length, "链接去重")
  }
  const [gi, pi, mi, ai] = built.items
  assert.equal(gi.kind, "目标")
  assert.equal(pi.kind, "项目"); assert.equal(mi.kind, "项目"); assert.equal(ai.kind, "项目")
  assert.equal(pi.links[0], `${gi.uid}.1`)
  assert.equal(planParentOfBody(pi.body), `${gi.uid}.1`)
  assert.equal(mi.links[0], `${pi.uid}.1`)
  assert.ok(mi.links.includes(f.exp.key))
  assert.equal(ai.links[0], `${mi.uid}.1`)
  assert.ok(ai.links.includes(f.exp.key), "来源精确版本键保留在行动 links 中")
  assert.ok(parsePlanGoalBody(gi.body) && parsePlanProjectBody(pi.body) && parsePlanMilestoneBody(mi.body) && parseActionBody(ai.body))
  assert.equal(parseActionBody(ai.body).focus, "先改标题的行动重点")
  assert.equal(parseActionBody(ai.body).next, "修改后的下一步")
  assert.equal(ai.when, "2027-01-10")
  assert.equal(validateReviewBatch(review, f.all, f.exp.key), "")

  const partialSource = { goal: "", project: "只选项目", milestone: "", focus: "只做这一件事", next: "马上开始" }
  let skipRev = createReviewItemsFromSuggestion(partialSource, { rand: deterministicRand(500) })
  assert.deepEqual(skipRev.map(r => r.mode), ["skip", "new", "skip", "new"])
  const bSkip = buildPlanBatchItems(skipRev, f.all, f.exp.key)
  assert.equal(bSkip.ok, true)
  assert.deepEqual(bSkip.items.map(i => i.item_id), ["project", "action"])
  assert.equal(planParentOfBody(bSkip.items[0].body), "", "目标跳过后项目无上级")
  assert.equal(bSkip.items[1].links[0], `${skipRev[1].uid}.1`, "里程碑跳过后行动直接关联项目锚点")

  skipRev = updateReviewItem(skipRev, "project", { mode: "skip" })
  const bOnlyAction = buildPlanBatchItems(skipRev, f.all, f.exp.key)
  assert.equal(bOnlyAction.ok, true)
  assert.equal(bOnlyAction.items.length, 1)
  assert.equal(parseActionBody(bOnlyAction.items[0].body).focus, "只做这一件事")
  assert.equal(bOnlyAction.items[0].links.includes(`${skipRev[1].uid}.1`), false, "跳过的项目不生成不存在链接")

  const allSkip = review.map(r => ({ ...r, mode: "skip" }))
  assert.equal(buildPlanBatchItems(allSkip, f.all).ok, false)

  let existRev = createReviewItemsFromSuggestion(source, { rand: deterministicRand(900) })
  existRev = updateReviewItem(existRev, "goal", { mode: "existing", existingKey: f.legacyGoalV1.key })
  existRev = updateReviewItem(existRev, "project", { mode: "existing", existingKey: f.legacyProj.key })
  existRev = updateReviewItem(existRev, "milestone", { mode: "existing", existingKey: f.mile.key })
  const bExist = buildPlanBatchItems(existRev, f.all, f.exp.key)
  assert.equal(bExist.ok, true)
  assert.deepEqual(bExist.items.map(i => i.item_id), ["action"])
  assert.deepEqual(bExist.items[0].links, [f.mile.key, f.exp.key])

  existRev = updateReviewItem(existRev, "project", { mode: "new", title: "挂在已有目标下的新项目" })
  existRev = updateReviewItem(existRev, "milestone", { mode: "skip" })
  const bMix = buildPlanBatchItems(existRev, f.all)
  assert.equal(bMix.ok, true)
  assert.deepEqual(bMix.items.map(i => i.item_id), ["project", "action"])
  assert.equal(planParentOfBody(bMix.items[0].body), f.legacyGoalV1.key)
  assert.equal(bMix.items[1].links[0], `${bMix.items[0].uid}.1`)
  const skipBothRev = updateReviewItem(existRev, "project", { mode: "skip" })
  const bSkipBoth = buildPlanBatchItems(skipBothRev, f.all)
  assert.equal(bSkipBoth.ok, true)
  assert.deepEqual(bSkipBoth.items.map(i => i.item_id), ["action"])
  assert.equal(bSkipBoth.items[0].links[0], f.legacyGoalV1.key, "项目与里程碑都跳过后，行动关联到最近未跳过的已有目标锚点")

  existRev = updateReviewItem(existRev, "goal", { mode: "existing" })
  existRev = updateReviewItem(existRev, "project", { mode: "existing", existingKey: f.legacyProj.key })
  existRev = updateReviewItem(existRev, "milestone", { mode: "existing", existingKey: f.mile.key })
  existRev = updateReviewItem(existRev, "action", { extraLinks: [f.legacyProj.key, f.goal.key] })
  const bLinksAll = buildPlanBatchItems(existRev, f.all)
  assert.equal(bLinksAll.ok, true)
  assert.ok(bLinksAll.items[0].links.includes(f.legacyProj.key) && bLinksAll.items[0].links.includes(f.goal.key) && bLinksAll.items[0].links.includes(f.mile.key))

  const beforeMsg = planMessages().length
  const invalidCases = [
    updateReviewItem(existRev, "goal", { mode: "existing", existingKey: f.exp.key }),
    updateReviewItem(existRev, "project", { mode: "existing", existingKey: f.mile.key }),
    updateReviewItem(existRev, "milestone", { mode: "existing", existingKey: f.proj.key }),
    updateReviewItem(existRev, "action", { mode: "existing", existingKey: f.actA.key }),
    updateReviewItem(existRev, "action", { mode: "new", title: "重点\n- 状态：已完成" }),
    updateReviewItem(existRev, "action", { mode: "new", step: "" }),
    updateReviewItem(existRev, "milestone", { mode: "new", condition: "" }),
    updateReviewItem(existRev, "milestone", { mode: "new", when: "2027\n2028" }),
    updateReviewItem(existRev, "action", { mode: "new", uid: f.legacyProj.uid }),
  ]
  for (const bad of invalidCases) {
    assert.equal(buildPlanBatchItems(bad, f.all).ok, false, JSON.stringify(bad))
  }
  assert.equal(buildPlanBatchItems(review, f.all, "not-a-key").ok, false)
  assert.equal(buildPlanBatchItems(review, f.all, `${U(99)}.1`).ok, false, "来源不在当前档案时拒绝静默丢弃")
  assert.equal(planMessages().length, beforeMsg, "所有无效审阅均未向桥发送写盘请求")

  for (let seed = 1; seed <= 80; seed++) {
    const r = deterministicRand(seed * 31)
    const baseItems = createReviewItemsFromSuggestion(source, { rand: r })
    const items = baseItems.map((it, idx) => {
      const pick = (seed + idx) % 5 === 0 && it.slot !== "action" ? "existing" : ((seed + idx) % 3 === 0 ? "skip" : "new")
      const existingKey = it.slot === "goal" ? f.legacyGoalV2.key : it.slot === "project" ? f.legacyProj.key : f.mile.key
      return { ...it, mode: pick, existingKey }
    })
    const b = buildPlanBatchItems(items, f.all, f.exp.key)
    if (b.ok) {
      for (let i = 0; i < b.items.length; i++) {
        for (const k of b.items[i].links) {
          assert.ok(isPlanExactKey(k))
          const owner = b.items.findIndex(x => `${x.uid}.1` === k)
          if (owner !== -1) assert.ok(owner < i, "批内父引用必定排在子项之前")
        }
      }
    }
  }
})
test("桥端到端模拟：快捷路径不变、部分失败与重试、真实超时/中断语义与只读核对恢复", async () => {
  const f = makeArchiveFixture()
  // 只加今日快捷路径仍生成单条标准进行中今日行动（AiPlanner 快捷按钮继续使用它）
  const quick = buildAdoptedAction({ focus: "只加今日重点", next: "只做这一步" }, f.exp.key)
  assert.equal(quick.kind, "项目")
  assert.deepEqual(quick.links, [f.exp.key])
  assert.equal(parseActionBody(quick.body).status, "进行中")

  // 服务端内存「磁盘」模拟（Blood 真实写盘与重开已在 core/plan_session_tests.blood 与 core_rollback_test.c 验证；
  // 此处专注验证 TS 模型/桥客户端在部分失败、超时、trap、重试与重开返回下的行为）。
  const storedVersions = f.book.records.map(r => ({ ...r }))
  let simulatedNewWrites = 0
  function serverSnapshot() {
    const byUid = new Map()
    for (const r of storedVersions) {
      const cur = byUid.get(r.uid)
      if (!cur || r.version > cur.version) byUid.set(r.uid, r)
    }
    const latest = [...byUid.values()].map(r => r.key)
    return { ...f.book, records: storedVersions.map(r => ({ ...r })), latest, selected: null }
  }
  function simulateServerPlanSave(params, opts = {}) {
    if (params.confirmed !== true) return { error: "未确认" }
    const failIds = opts.failIds || new Set()
    const stopAfter = opts.stopAfter ?? Infinity
    const out = []
    const failedUids = new Set()
    let processed = 0
    for (const it of params.items) {
      if (processed >= stopAfter) break
      processed++
      const exists = storedVersions.find(r => r.uid === it.uid && r.version === 1)
      if (exists) {
        const same = exists.kind === it.kind && exists.when === it.when && exists.body === it.body &&
          exists.links.length === it.links.length && exists.links.every(k => it.links.includes(k))
        if (same) out.push({ item_id: it.item_id, ok: true, reused: true, key: exists.key, error: "" })
        else { out.push({ item_id: it.item_id, ok: false, reused: false, key: "", error: "内容不一致" }); failedUids.add(it.uid) }
        continue
      }
      const depFailed = it.links.some(k => failedUids.has(k.slice(0, 16)))
      const missingLink = it.links.some(k => !storedVersions.some(r => r.key === k))
      if (failIds.has(it.item_id) || depFailed || missingLink) {
        const error = failIds.has(it.item_id) ? "模拟磁盘 I/O 写入失败" : "依赖或关联的批次条目未成功写入，本项未写入"
        out.push({ item_id: it.item_id, ok: false, reused: false, key: "", error })
        failedUids.add(it.uid)
        continue
      }
      simulatedNewWrites++
      const r = rec({ uid: it.uid, version: 1, kind: it.kind, when: it.when, body: it.body, links: it.links, created: "2026-12-30T12:00:00+08:00" })
      storedVersions.push(r)
      out.push({ item_id: it.item_id, ok: true, reused: false, key: r.key, error: "" })
    }
    return { batch_id: params.batch_id, snapshot: serverSnapshot(), items: out }
  }

  // 场景 A：部分失败 -> 明示成功/失败项 -> 只重试未完成项 -> 不重复写已成功项
  const review = createReviewItemsFromSuggestion(
    { goal: "新目标甲", project: "新项目甲", milestone: "新里程碑甲", focus: "新行动甲", next: "第一步" },
    { rand: deterministicRand(4242) },
  )
  const built = buildPlanBatchItems(review, f.all, f.exp.key)
  assert.equal(built.ok, true)
  const batchItems = built.items
  const batchId = "batch-e2e-1"
  let progress = initBatchProgress(batchItems)
  const beforeA = simulatedNewWrites

  const req1 = bridge.planSave({ batchId, items: batchItems, confirmed: true })
  const msg1 = lastPosted()
  assert.equal(msg1.method, "plan_save")
  assert.equal(msg1.params.confirmed, true)
  assert.deepEqual(msg1.params.items, batchItems)
  const outcome1 = simulateServerPlanSave(msg1.params, { failIds: new Set(["milestone"]) })
  respond({ id: msg1.id, ok: true, data: outcome1 })
  const res1 = await req1
  assert.ok(!("error" in res1))
  progress = applyBatchOutcome(progress, res1, batchItems.map(i => i.item_id))
  const sum = batchProgressSummary(progress)
  assert.equal(sum.saved, 2); assert.equal(sum.failed, 2); assert.equal(sum.allSaved, false)
  assert.equal(simulatedNewWrites - beforeA, 2)
  assert.equal(progress.find(p => p.itemId === "goal").key, `${batchItems[0].uid}.1`)
  assert.equal(progress.find(p => p.itemId === "project").key, `${batchItems[1].uid}.1`)
  assert.ok(progress.filter(p => p.phase === "failed").every(p => p.error.length > 0 && canEditBatchItem(p)))

  const stickyCheck = applyBatchOutcome(progress, { batch_id: batchId, snapshot: serverSnapshot(), items: [{ item_id: "goal", ok: false, reused: false, key: "", error: "迟到假失败" }] }, ["goal"])
  assert.equal(stickyCheck.find(p => p.itemId === "goal").phase, "saved")

  const retry1 = buildPendingRetryItems(batchItems, progress)
  assert.deepEqual(retry1.map(i => i.item_id), ["milestone", "action"])
  const req2 = bridge.planSave({ batchId, items: retry1, confirmed: true })
  const outcome2 = simulateServerPlanSave(lastPosted().params)
  respond({ id: lastPosted().id, ok: true, data: outcome2 })
  const res2 = await req2
  assert.ok(!("error" in res2))
  progress = applyBatchOutcome(progress, res2, retry1.map(i => i.item_id))
  assert.equal(batchProgressSummary(progress).allSaved, true)
  assert.equal(simulatedNewWrites - beforeA, 4, "目标与项目未重写，四项合计恰好四个新文件")
  assert.equal(storedVersions.filter(r => r.version === 2 && batchItems.some(b => b.uid === r.uid)).length, 0)
  assert.equal(isBatchInteractionLocked(progress, false), false)

  // 场景 B：JS 侧超时触发时服务端只写完第 1 项，随后宿主继续写完全部；用户只读 refresh 核对，零额外写盘
  const itemsB = buildPlanBatchItems(createReviewItemsFromSuggestion(
    { goal: "第二目标", project: "", milestone: "第二里程碑", focus: "第二行动", next: "第二步" },
    { rand: deterministicRand(5555) },
  ), f.all).items
  assert.equal(itemsB.length, 3)
  let progB = initBatchProgress(itemsB)
  const timerBeforeB = new Set(timers.keys())
  const reqB = bridge.planSave({ batchId: "batch-slow", items: itemsB, confirmed: true })
  const tid = [...timers.keys()].find(id => !timerBeforeB.has(id))
  assert.ok(tid && timerDelays.get(tid) === 120000)
  simulateServerPlanSave({ batch_id: "batch-slow", confirmed: true, items: itemsB }, { stopAfter: 1 })
  timers.get(tid)()
  timers.delete(tid)
  const resB = await reqB
  assert.ok("error" in resB && resB.uncertain === true, "超时必须解析为 uncertain 错误对象")
  assert.ok(/超时/.test(resB.error))
  progB = applyBatchUncertain(progB, itemsB.map(i => i.item_id), resB.error)
  assert.ok(progB.every(p => p.phase === "unknown"))
  assert.equal(isBatchInteractionLocked(progB, false), true)

  simulateServerPlanSave({ batch_id: "batch-slow", confirmed: true, items: itemsB })
  const writesBeforeRefresh = simulatedNewWrites
  const reqRefreshB = bridge.refresh()
  const msgRefB = lastPosted()
  assert.equal(msgRefB.method, "refresh")
  assert.deepEqual(msgRefB.params, {})
  respond({ id: msgRefB.id, ok: true, data: serverSnapshot() })
  const snapB = await reqRefreshB
  assert.ok(!("error" in snapB))
  progB = reconcileBatchWithSnapshot(progB, itemsB, snapB.records)
  assert.ok(progB.every(p => p.phase === "saved"), "后台已写完时只读核对直接恢复 saved，无需重试")
  assert.ok(progB.every(p => p.key.length > 0))
  assert.equal(simulatedNewWrites, writesBeforeRefresh, "核对磁盘后未发生任何额外写入")
  assert.equal(isBatchInteractionLocked(progB, false), false)

  // 场景 C：宿主中途 trap 永久中止只落盘第 1 项 -> uncertain；先只读核对再重试未完成项，原编号不重复
  const itemsE = buildPlanBatchItems(createReviewItemsFromSuggestion(
    { goal: "最终E目标", project: "最终E项目", milestone: "最终E里程碑", focus: "最终E行动", next: "E下一步" },
    { rand: deterministicRand(10101) },
  ), f.all).items
  const beforeE = simulatedNewWrites
  simulateServerPlanSave({ batch_id: "batch-e-trap", confirmed: true, items: itemsE }, { stopAfter: 1 })
  const reqE = bridge.planSave({ batchId: "batch-e-trap", items: itemsE, confirmed: true })
  const msgE = lastPosted()
  respond({ id: msgE.id, ok: false, error: "无法确认规划批次保存结果，请保留草稿并用原批次重试核对" })
  const resE = await reqE
  assert.ok("error" in resE && resE.uncertain === true)
  let progE = applyBatchUncertain(initBatchProgress(itemsE), itemsE.map(i => i.item_id), resE.error)
  progE = reconcileBatchWithSnapshot(progE, itemsE, serverSnapshot().records)
  assert.equal(progE[0].phase, "saved")
  assert.equal(progE[1].phase, "unsent")
  assert.equal(isBatchInteractionLocked(progE, false), false)

  const retryE = buildPendingRetryItems(itemsE, progE)
  assert.deepEqual(retryE.map(i => i.item_id), ["project", "milestone", "action"])
  const reqE2 = bridge.planSave({ batchId: "batch-e-trap", items: retryE, confirmed: true })
  const outcomeE2 = simulateServerPlanSave(lastPosted().params)
  respond({ id: lastPosted().id, ok: true, data: outcomeE2 })
  const resE2 = await reqE2
  assert.ok(!("error" in resE2))
  progE = applyBatchOutcome(progE, resE2, retryE.map(i => i.item_id))
  assert.ok(progE.every(p => p.phase === "saved"))
  assert.equal(itemsE[0].uid + ".1", progE[0].key)
  assert.equal(simulatedNewWrites - beforeE, 4, "场景 E 四项最终各只写一次，无重复版本")
  assert.equal(storedVersions.filter(r => r.uid === itemsE[0].uid).length, 1)

  // 重开后仍可管理与追溯
  const snapAll = serverSnapshot()
  const allMap = Object.fromEntries(snapAll.records.map(r => [r.key, r]))
  const idx = buildPlanIndex(snapAll.latest.map(k => allMap[k]), allMap)
  assert.equal(idx.byUid.get(itemsE[0].uid).type, "goal")
  assert.ok(idx.childrenByUid.get(itemsE[0].uid).some(c => c.uid === itemsE[1].uid))
  assert.ok(idx.childrenByUid.get(itemsE[1].uid).some(c => c.uid === itemsE[2].uid))
  assert.ok(idx.childrenByUid.get(itemsE[2].uid).some(c => c.uid === itemsE[3].uid))
  assert.equal(ancestorsOf(idx.byUid.get(itemsE[3].uid), idx).length, 3)
})

test("部分失败后修改失败项再重试：排除已存项并用真实已存键作父锚点", () => {
  const f = makeArchiveFixture()
  const source = { goal: "目标G", project: "项目P", milestone: "里程碑M", focus: "行动A", next: "步骤S" }
  const review = createReviewItemsFromSuggestion(source, { rand: deterministicRand(123) })
  const first = buildPlanBatchItems(review, f.all, f.exp.key)
  assert.equal(first.ok, true)
  const gKey = first.items[0].uid + ".1"
  const pKey = first.items[1].uid + ".1"
  const allAfter = { ...f.all }
  allAfter[gKey] = rec({ uid: first.items[0].uid, version: 1, kind: "目标", body: first.items[0].body, when: first.items[0].when, links: first.items[0].links })
  allAfter[pKey] = rec({ uid: first.items[1].uid, version: 1, kind: "项目", body: first.items[1].body, when: first.items[1].when, links: first.items[1].links })
  const edited = updateReviewItem(review, "milestone", { title: "改过的里程碑标题", condition: "改过的达成条件" })
  const completed = new Map([["goal", gKey], ["project", pKey]])
  const retry = buildRetryReviewBatchItems(edited, completed, allAfter, f.exp.key)
  assert.equal(retry.ok, true)
  assert.deepEqual(retry.items.map(i => i.item_id), ["milestone", "action"])
  assert.equal(planParentOfBody(retry.items[0].body), pKey)
  assert.ok(retry.items[0].body.includes("改过的达成条件"))
  assert.equal(retry.items[1].links[0], retry.items[0].uid + ".1")
  assert.equal(buildRetryReviewBatchItems(review.map(r => ({ ...r, mode: "skip" })), completed, allAfter).ok, false)
})
test("行动链接顺序保留与顺序敏感幂等核对：跨入口不漂移上级（纯模型）", () => {
  const f = makeArchiveFixture()
  // 模拟 DOM 把目标排在里程碑前：原顺序 [里程碑, 目标]，合并后仍保持原顺序并追加新选项
  const merged = mergeSelectedLinksPreserveOrder([f.mile.key, f.goal.key], [f.goal.key, f.mile.key, f.exp.key])
  assert.deepEqual(merged, [f.mile.key, f.goal.key, f.exp.key])
  assert.equal(actionParentKeyOf({ links: merged }, f.all), f.mile.key, "保留原顺序后重开上级仍是里程碑而非目标")
  assert.deepEqual(mergeSelectedLinksPreserveOrder([f.mile.key, f.goal.key], [f.goal.key]), [f.goal.key])
  assert.deepEqual(mergeSelectedLinksPreserveOrder([f.exp.key, f.mile.key], [f.mile.key, f.exp.key, f.mile.key]), [f.exp.key, f.mile.key])

  const aUid = "abcdefabcdefab01"
  const aItem = {
    item_id: "act", uid: aUid, kind: "项目", when: "2027-03-01", state: "",
    body: formatPlanActionBody({ focus: "上级顺序测试", next: "一步", status: "进行中", review: "" }),
    links: [f.mile.key, f.goal.key],
  }
  const unknownProg = [{ itemId: "act", uid: aUid, phase: "unknown", key: "", reused: false, error: "模拟超时" }]
  const diskReordered = [rec({ uid: aUid, version: 1, kind: "项目", when: aItem.when, body: aItem.body, links: [f.goal.key, f.mile.key] })]
  const recBad = reconcileBatchWithSnapshot(unknownProg, [aItem], diskReordered)
  assert.equal(recBad[0].phase, "failed", "磁盘同 uid 版本链接顺序不同不算相同，不能把错误顺序误核为成功")
  assert.equal(recBad[0].key, "")
  assert.ok(recBad[0].error.includes("不同内容"))

  const diskSame = [rec({ uid: aUid, version: 1, kind: "项目", when: aItem.when, body: aItem.body, links: [f.mile.key, f.goal.key] })]
  const recOk = reconcileBatchWithSnapshot(unknownProg, [aItem], diskSame)
  assert.equal(recOk[0].phase, "saved")
  assert.equal(recOk[0].key, `${aUid}.1`)

  // 批内新建父项解析（尚不在 all 中）与顺序规则
  const bMile = { item_id: "m", uid: "1111222233334444", kind: "项目", when: "", state: "", body: formatPlanMilestoneBody({ title: "批内M", status: "进行中", progress: 0, condition: "条件", result: "", parentKey: "-" }), links: [] }
  const bAct = { ...aItem, uid: "5555666677778888", links: [`${bMile.uid}.1`, f.goal.key] }
  assert.equal(effectiveParentKeyForBatchItem(bAct, [bMile, bAct], f.all), `${bMile.uid}.1`)
  assert.equal(effectiveParentKeyForBatchItem({ ...bAct, links: [f.goal.key, `${bMile.uid}.1`] }, [bMile, bAct], f.all), f.goal.key)
})
