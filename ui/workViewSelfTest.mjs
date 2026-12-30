import { test, after } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"

// Self-test for ui/workViews.tsx and workViewModel.ts. Uses ONLY fictional data and writes nothing to the workspace.
const uiDir = dirname(fileURLToPath(import.meta.url))
const require = createRequire(join(uiDir, "package.json"))
const esbuild = require("esbuild")

const entry = `
export { WorkViews } from "./workViews"
export * from "./workViewModel"
export { renderToStaticMarkup } from "react-dom/server"
export { createElement } from "react"
`
const tmpDir = mkdtempSync(join(tmpdir(), "mylifeos-workview-test-"))
const outfile = join(tmpDir, "bundle.cjs")
const result = esbuild.buildSync({
  stdin: { contents: entry, resolveDir: uiDir, loader: "tsx" },
  bundle: true, platform: "node", format: "cjs", outfile, jsx: "automatic",
  define: { "process.env.NODE_ENV": '"test"' }, metafile: true, logLevel: "silent",
})
after(() => rmSync(tmpDir, { recursive: true, force: true }))

const api = require(outfile)
const {
  WorkViews, createElement: h, renderToStaticMarkup,
  buildIndex, resolveLinks, incomingOf, versionsOf, titleOf, projectGroupKey, groupProjects, projectMatchesGap,
  buildActivityDays, versionTrackPoints, goalEdges, goalTreeLayers, goalStats, basisStats, decisionMatchesGap,
  sharedBasis, linkDiff, matchBasisFilter, makeJobMatrixCols, jobGapMatch, ACH_HEADER,
} = api

function rec({ uid, version = 1, kind, body = "", when = "", state = "", links = [], created = "2026-12-29T10:00:00", review = false }) {
  return { uid, version, kind, body, when, state, links, created, key: `${uid}.${version}`, review }
}
function evidenceItem(recItem, over = {}) {
  return {
    key: recItem.key, code: "ok", uid: recItem.uid, version: recItem.version, kind: recItem.kind,
    state: recItem.state, when: recItem.when, origin: "虚构原文", status: "原文当前版", latest_key: recItem.key,
    exists: true, record_valid: true, is_latest: true, stale: false, withdrawn: false, review: false,
    usable: true, confirmed: recItem.kind === "判断" ? recItem.state === "已确认" : true,
    blocking: false, note: "", ...over,
  }
}
function achView(recItem, fields, over = {}) {
  return {
    key: recItem.key, uid: recItem.uid, version: recItem.version, created: recItem.created, when: recItem.when,
    action: fields.action || "", result: fields.result || "", quant: fields.quant || "", capability: fields.capability || "",
    draft: fields.action || "", draft_source: "本人", links: recItem.links, evidence: fields.evidence || [],
    review: false, stale: false, withdrawn: false, ready: true, status: "已核对", quant_origin: "原文证据支持",
    capability_status: "未填写", unverified_numbers: [], questions: [], question_count: 0, blocking_count: 0, ...over,
  }
}

const U = {
  exp1: "f000000000000001", exp2: "f000000000000002", jOk: "f000000000000003", jPend: "f000000000000004",
  jNo: "f000000000000005", person: "f000000000000006", ach1: "f000000000000007", ach2: "f000000000000008",
  p1: "f000000000000009", p2: "f00000000000000a", p3: "f00000000000000b", job1: "f00000000000000c",
  job2: "f00000000000000d", goal1: "f00000000000000e", goal2: "f00000000000000f", goal3: "f000000000000010",
  gcA: "f000000000000011", gcB: "f000000000000012", dec1: "f000000000000013", dec2: "f000000000000014",
  dec3: "f000000000000015",
}

const exp1v1 = rec({ uid: U.exp1, version: 1, kind: "经历", body: "虚构经历：重构订单导出模块，耗时从 20 分钟降到 4 分钟。", when: "2026 年初", created: "2026-12-26T10:00:00" })
const exp1v2 = rec({ uid: U.exp1, version: 2, kind: "经历", body: "虚构经历：重构订单导出模块，耗时从 20 分钟降到 3 分 50 秒。", when: "2026 年初", created: "2026-12-29T10:30:00" })
const exp2 = rec({ uid: U.exp2, kind: "经历", body: "虚构经历：独立完成收银机离线支付对接。", created: "2026-12-28T09:00:00" })
const jOk = rec({ uid: U.jOk, kind: "判断", state: "已确认", body: "虚构判断：擅长跨团队推进复杂模块落地。", links: [exp1v2.key], created: "2026-12-28T11:00:00" })
const jPend = rec({ uid: U.jPend, kind: "判断", state: "待确认", body: "虚构判断：可能在性能优化方向有优势。", links: [exp1v1.key], review: true, created: "2026-12-28T12:00:00" })
const jNo = rec({ uid: U.jNo, kind: "判断", state: "已撤回", body: "虚构判断：曾以为不适合技术管理。", links: [exp1v1.key], created: "2026-12-27T12:00:00" })
const person = rec({ uid: U.person, kind: "人物", body: "虚构人物：面试官王工", created: "2026-12-27T10:00:00" })

const ach1Rec = rec({
  uid: U.ach1, kind: "项目", links: [exp1v2.key, jOk.key], created: "2026-12-28T15:00:00",
  body: [ACH_HEADER, "- 个人行动：虚构：重构订单导出链路", "- 结果：导出耗时从 20 分钟降至 3 分 50 秒", "- 量化依据：20 分钟 → 3 分 50 秒", "- 能力判断：擅长跨团队推进复杂模块落地。"].join("\n"),
})
const ach1View = achView(ach1Rec, {
  action: "虚构：重构订单导出链路", result: "导出耗时从 20 分钟降至 3 分 50 秒", quant: "20 分钟 → 3 分 50 秒",
  capability: "擅长跨团队推进复杂模块落地。",
  evidence: [evidenceItem(exp1v2), evidenceItem(jOk, { status: "已确认判断", confirmed: true })],
}, { capability_status: "本人已确认（与关联判断一致）" })

const ach2Rec = rec({
  uid: U.ach2, kind: "项目", links: [person.key], created: "2026-12-28T16:00:00",
  body: [ACH_HEADER, "- 个人行动：虚构：整理组件库", "- 结果：", "- 量化依据：", "- 能力判断："].join("\n"),
})
const ach2View = achView(ach2Rec, { action: "虚构：整理组件库", evidence: [evidenceItem(person)] }, {
  ready: false, status: "待补充", blocking_count: 1, question_count: 2,
  questions: [{ code: "result_missing", field: "result", text: "虚构追问：请补充实际结果，不要编造数字。", blocking: true }],
})

const p1 = rec({ uid: U.p1, version: 2, kind: "项目", links: [exp1v1.key], when: "小学时", body: "虚构项目：校园义卖收银工具第二版", created: "2026-12-29T09:00:00" })
const p2 = rec({ uid: U.p2, kind: "项目", links: [], body: "虚构项目：已完成上线，进度 100%，offer 通过，面试成功", created: "2026-12-29T08:00:00" })
const p3 = rec({ uid: U.p3, kind: "项目", links: [jPend.key], body: "虚构项目：" + "很长的中文项目名称用于测试窄屏换行和标题截断体验".repeat(8), created: "2026-12-27T08:00:00" })
const job1v1 = rec({ uid: U.job1, version: 1, kind: "求职", links: [ach1Rec.key, exp1v1.key, jPend.key, person.key], when: "2026 年 3 月", body: "虚构求职：星辰科技 · 高级前端工程师\n投递并附作品集。", created: "2026-12-27T14:00:00" })
const job1v2 = rec({ uid: U.job1, version: 2, kind: "求职", links: [ach1Rec.key, exp1v2.key, jOk.key], when: "2026 年 3 月", body: "虚构求职：星辰科技 · 高级前端工程师\n完成两轮面试，等待反馈。", created: "2026-12-29T08:00:00" })
const job2 = rec({ uid: U.job2, kind: "求职", links: [], when: "约 2026 年春", body: "虚构求职：已拿到 offer，确定入职，阶段已结束", created: "2026-12-29T06:00:00" })

const goal1 = rec({ uid: U.goal1, version: 1, kind: "目标", links: [p1.key, ach1Rec.key, exp1v2.key], body: "虚构目标：2028 年前把交付效率提升 50%", created: "2026-12-26T09:00:00" })
const goal1v2 = rec({ uid: U.goal1, version: 2, kind: "目标", links: [p1.key, ach1Rec.key, exp1v2.key], body: "虚构目标：持续提升交付质量与可核对成果", created: "2026-12-29T07:00:00" })
const goal2 = rec({ uid: U.goal2, kind: "目标", links: [goal1v1Key(goal1), job2.key], body: "虚构目标：沉淀两个可复用工具", created: "2026-12-27T09:00:00" })
function goal1v1Key(g) { return `${g.uid}.1` }
const goal3 = rec({ uid: U.goal3, kind: "目标", links: [], body: "虚构目标：暂无关联的独立目标", created: "2026-12-25T09:00:00" })
const gcA = rec({ uid: U.gcA, kind: "目标", links: [], body: "虚构目标：循环引用 A", created: "2026-12-25T10:00:00" })
const gcB = rec({ uid: U.gcB, kind: "目标", links: [gcA.key], body: "虚构目标：循环引用 B", created: "2026-12-25T10:05:00" })
gcA.links = [gcB.key]

const dec1v1 = rec({ uid: U.dec1, version: 1, kind: "决策", links: [jOk.key, exp1v1.key], when: "约 2026 年初", body: "虚构决策：选择加入星辰科技而非继续外包\n理由：技术成长方向匹配。", created: "2026-12-26T18:00:00" })
const dec1v2 = rec({ uid: U.dec1, version: 2, kind: "决策", links: [jOk.key, exp1v2.key, jPend.key], when: "约 2026 年初", body: "虚构决策：选择加入星辰科技\n理由：补充了最新经历数据，并保留待确认判断。", created: "2026-12-29T07:00:00" })
const dec2 = rec({ uid: U.dec2, kind: "决策", links: [jNo.key, exp1v1.key], body: "虚构决策：选择外包项目", created: "2026-12-27T18:00:00" })
const dec3 = rec({ uid: U.dec3, kind: "决策", links: [], body: "虚构决策：选择暂缓跳槽", created: "2026-12-28T18:00:00" })

const rows = [
  exp1v2, exp2, jOk, jPend, jNo, person, ach1Rec, ach2Rec, p1, p2, p3, job1v2, job2,
  goal1v2, goal2, goal3, gcA, gcB, dec1v2, dec2, dec3,
]
const allList = [
  ...rows, exp1v1, job1v1, dec1v1, goal1,
]
const all = Object.fromEntries(allList.map(r => [r.key, r]))
const book = {
  folder: "虚构档案目录", kinds: ["经历", "人物", "项目", "求职", "判断", "目标", "决策"],
  states: ["待确认", "已确认", "已撤回"], records: allList, latest: rows.map(r => r.key), selected: null,
  achievements: [ach1View, ach2View],
}

function noop() {}
function propsFor(filter, override = {}) {
  const matches = rows.filter(r => filter === "全部" || r.kind === filter)
  return { filter, matches, rows, all, book, select: noop, edit: noop, ...override }
}
const NOW = new Date(2026, 11, 29, 12, 0, 0).getTime()

test("离线隔离：workViews 打包不包含桌面桥运行时代码或私有访问", () => {
  const inputs = Object.keys(result.metafile.inputs)
  assert.ok(!inputs.some(p => p.replace(/\\/g, "/").endsWith("ui/bridge.ts")), `bundle should not include bridge.ts runtime: ${inputs}`)
})

test("版本索引与引用新旧判定：精确解析 all[key]，标记非最新版与缺失引用", () => {
  const idx = buildIndex(rows, all, book)
  const links = resolveLinks(p1, idx)
  assert.equal(links.length, 1)
  assert.equal(links[0].stale, true)
  assert.equal(links[0].latest.key, exp1v2.key)
  const direct = resolveLinks(ach1Rec, idx)
  assert.ok(direct.every(l => !l.stale))
  const missing = resolveLinks(rec({ uid: "f000000000000099", kind: "项目", links: ["missing.9"] }), idx)
  assert.equal(missing[0].missing, true)
  assert.equal(missing[0].stale, false)
  assert.deepEqual(versionsOf(U.exp1, idx).map(r => r.version), [1, 2])
  const inP1 = incomingOf(p1, idx)
  assert.ok(inP1.some(x => x.record.uid === U.goal1))
})

test("不从关键词猜测：项目/求职/目标正文中出现 offer、100%、年份均不改变分组或统计", () => {
  const idx = buildIndex(rows, all, book)
  assert.equal(projectGroupKey(p2, idx, "links"), "none")
  assert.equal(projectMatchesGap(p2, "noLinks", idx), true)
  assert.equal(jobGapMatch(job2, "noLinks", idx), true)
  assert.equal(jobGapMatch(job2, "noExp", idx), true)
  const gStats = goalStats([rec({ uid: "f0000000000000aa", kind: "目标", body: "2028 年前减肥 50%，已完成" })], idx)
  assert.deepEqual(gStats, { total: 1, action: 0, rel: 0, basis: 0 })
})

test("项目分组与缺口：成果整理状态、经历关联、其他关联、暂无关联互斥且总和守恒", () => {
  const idx = buildIndex(rows, all, book)
  const projects = rows.filter(r => r.kind === "项目")
  assert.equal(projectGroupKey(ach1Rec, idx, "links"), "achievement")
  assert.equal(projectGroupKey(ach2Rec, idx, "links"), "achievement")
  assert.equal(projectGroupKey(p1, idx, "links"), "exp")
  assert.equal(projectGroupKey(p3, idx, "links"), "other")
  assert.equal(projectGroupKey(p2, idx, "links"), "none")
  for (const mode of ["links", "versions"]) {
    const groups = groupProjects(projects, idx, mode, "recent")
    assert.equal(groups.reduce((s, g) => s + g.cards.length, 0), projects.length)
    const keys = groups.flatMap(g => g.cards.map(c => c.key))
    assert.equal(new Set(keys).size, projects.length)
  }
  assert.equal(projectMatchesGap(ach1Rec, "achAttention", idx), false)
  assert.equal(projectMatchesGap(ach2Rec, "achAttention", idx), true)
  assert.equal(projectMatchesGap(p1, "stale", idx), true)
})

test("近 7 日活动数据：本地自然日分桶，version=1 计新建，version>1 计修订，超窗与非法时间不计", () => {
  const items = [
    rec({ uid: "a1", version: 1, kind: "项目", created: "2026-12-29T08:00:00" }),
    rec({ uid: "a2", version: 2, kind: "项目", created: "2026-12-29T11:00:00" }),
    rec({ uid: "a3", version: 1, kind: "项目", created: "2026-12-28T23:59:00" }),
    rec({ uid: "a4", version: 1, kind: "项目", created: "2026-12-20T09:00:00" }),
    rec({ uid: "a5", version: 1, kind: "项目", created: "无效日期" }),
  ]
  const days = buildActivityDays(items, NOW, 7)
  assert.equal(days.length, 7)
  assert.equal(days[6].today, true)
  assert.equal(days[6].created.length, 1)
  assert.equal(days[6].revised.length, 1)
  assert.equal(days[5].created.length, 1)
  assert.equal(days.reduce((s, d) => s + d.created.length, 0), 2)
  assert.equal(days.reduce((s, d) => s + d.revised.length, 0), 1)
})

test("求职版本轨迹点：同时间戳不产生 NaN，密集点错开纵坐标，按版本号排序", () => {
  const v1 = rec({ uid: "v", version: 1, kind: "求职", created: "2026-12-01T10:00:00" })
  const v2 = rec({ uid: "v", version: 2, kind: "求职", created: "2026-12-01T10:00:00" })
  const v3 = rec({ uid: "v", version: 3, kind: "求职", created: "2026-12-01T10:00:00" })
  const t = Date.parse(v1.created)
  const pts = versionTrackPoints([v3, v1, v2], t, t, 200, 36)
  assert.equal(pts.length, 3)
  assert.ok(pts.every(p => Number.isFinite(p.x) && Number.isFinite(p.y)))
  assert.equal(new Set(pts.map(p => `${p.x.toFixed(2)}:${p.y.toFixed(2)}`)).size, 3)
  assert.deepEqual(pts.map(p => p.rec.version), [1, 2, 3])
  const diff = linkDiff(job1v1, job1v2)
  assert.deepEqual(diff.added, [exp1v2.key, jOk.key].filter(k => !job1v1.links.includes(k)))
  assert.ok(diff.removed.includes(exp1v1.key))
  assert.equal(diff.bodyChanged, true)
})

test("求职证据矩阵：已核对成果必须是当前版且状态已核对，旧版引用不计入", () => {
  const idx = buildIndex(rows, all, book)
  const cols = makeJobMatrixCols(idx)
  const achCol = cols.find(c => c.key === "achOk")
  const good = resolveLinks(job1v2, idx).find(l => l.record?.uid === U.ach1)
  assert.equal(achCol.test(good), true)
  // Explicit link to an old version key of ach1 (not the current a.key)
  const fakeOldKey = `${U.ach1}.0`
  const all2 = { ...all, [fakeOldKey]: { ...ach1Rec, version: 0, key: fakeOldKey } }
  const idx2 = buildIndex(rows, all2, book)
  const staleLink = resolveLinks(rec({ uid: "f0000000000000ab", kind: "求职", links: [fakeOldKey] }), idx2)[0]
  assert.equal(staleLink.stale, true)
  assert.equal(makeJobMatrixCols(idx2).find(c => c.key === "achOk").test(staleLink), false)
  assert.equal(jobGapMatch(rec({ uid: "f0000000000000ab", kind: "求职", links: [fakeOldKey] }), "achOk", idx2), false)
})

test("目标层级与星图边：方向 A→B、循环安全、深层折叠、每个目标恰好出现一次、旧版引用映射到目标节点", () => {
  const idx = buildIndex(rows, all, book)
  const goals = rows.filter(r => r.kind === "目标")
  const edges = goalEdges(goals, idx)
  assert.ok(edges.some(e => e.from === U.goal2 && e.to === U.goal1))
  const layers = goalTreeLayers(goals, idx)
  const allItems = layers.flatMap(l => l.items)
  assert.equal(allItems.length, goals.length)
  assert.equal(new Set(allItems.map(g => g.uid)).size, goals.length)
  const findLayer = uid => layers.find(l => l.items.some(g => g.uid === uid))?.key
  assert.equal(findLayer(U.goal2), "d0")
  assert.equal(findLayer(U.goal1), "d1")
  assert.equal(findLayer(U.gcA), "cycle")
  assert.equal(findLayer(U.gcB), "cycle")
  assert.equal(findLayer(U.goal3), "isolated")

  const chain = Array.from({ length: 6 }, (_, i) => rec({
    uid: `f1000000000000${i}`, kind: "目标", links: i < 5 ? [`f1000000000000${i + 1}.1`] : [],
    body: `虚构链式目标 ${i}`,
  }))
  const chainIdx = buildIndex(chain, Object.fromEntries(chain.map(r => [r.key, r])), { ...book, achievements: [] })
  const cl = goalTreeLayers(chain, chainIdx)
  const allChain = cl.flatMap(l => l.items).map(g => g.uid)
  assert.equal(new Set(allChain).size, 6)
  assert.ok(cl.some(l => l.key === "deep"))

  // Link to an older version of another goal resolves to latest goal uid with stale=true
  const oldGoalLink = rec({ uid: "f200000000000001", kind: "目标", links: [goal1.key], body: "引用 goal1 的第 1 版" })
  const e2 = goalEdges([goal1v2, oldGoalLink], buildIndex([goal1v2, oldGoalLink], all, book))
  assert.ok(e2.some(e => e.from === oldGoalLink.uid && e.to === U.goal1 && e.stale === true))
})

test("决策依据统计、缺口、筛选、共同引用版本差异与相邻版本 diff", () => {
  const idx = buildIndex(rows, all, book)
  const s1 = basisStats(dec1v2, idx)
  assert.equal(s1.confirmed, 1)
  assert.equal(s1.pending, 1)
  assert.equal(s1.total, 3)
  const s2 = basisStats(dec2, idx)
  assert.equal(s2.withdrawn, 1)
  assert.equal(decisionMatchesGap(dec2, "withdrawn", idx), true)
  assert.equal(decisionMatchesGap(dec3, "noBasis", idx), true)
  assert.equal(decisionMatchesGap(dec1v1, "stale", idx), true)
  assert.equal(decisionMatchesGap(jPendOwnerLinkRec(), "reviewJudgment", idx), true)
  function jPendOwnerLinkRec() { return rec({ uid: "f300000000000001", kind: "决策", links: [jPend.key] }) }

  const fReview = decisionMatchesGap(jPendOwnerLinkRec(), "reviewJudgment", idx)
  assert.equal(fReview, true)
  assert.equal(matchBasisFilter(resolveLinks(dec1v2, idx)[0], "kind:判断"), true)
  assert.equal(matchBasisFilter(resolveLinks(dec1v2, idx).find(l => l.record.uid === U.jPend), "state:待确认"), true)
  assert.equal(matchBasisFilter(resolveLinks(dec1v2, idx).find(l => l.record.uid === U.jPend), "state:已撤回"), false)

  const shared = sharedBasis([dec1v2, dec2], idx)
  const sharedExp = shared.find(s => s.uid === U.exp1)
  assert.ok(sharedExp)
  assert.equal(sharedExp.cites.length, 2)
  assert.equal(sharedExp.mismatch, true, "dec1v2 cites exp v2 while dec2 cites exp v1")

  const d = linkDiff(dec1v1, dec1v2)
  assert.deepEqual(d.added, [exp1v2.key, jPend.key])
  assert.deepEqual(d.removed, [exp1v1.key])
  assert.deepEqual(d.kept, [jOk.key])
  assert.equal(d.bodyChanged, true)
})

function assertNoNestedButtons(html) {
  let pos = 0, depth = 0
  while (pos < html.length) {
    const open = html.indexOf("<button", pos)
    const close = html.indexOf("</button>", pos)
    if (close !== -1 && (open === -1 || close < open)) {
      depth--
      assert.ok(depth >= 0, "unbalanced </button>")
      pos = close + 9
    } else if (open !== -1) {
      const end = html.indexOf(">", open)
      assert.ok(end !== -1)
      if (html[end - 1] !== "/") {
        depth++
        assert.equal(depth, 1, `nested <button detected near: ${html.slice(open, open + 160)}`)
      }
      pos = end + 1
    } else break
  }
  assert.equal(depth, 0, "unclosed <button>")
}

test("SSR 渲染：四个仪表盘及「全部」回退均正常渲染，HTML 无 NaN、无嵌套按钮、无外部链接", () => {
  const expectations = {
    项目: ["项目看板", "项目关联星图", "项目档案活动环"],
    求职: ["成果与经历证据池", "求职跟进与版本轨迹", "求职 × 证据覆盖矩阵"],
    目标: ["目标层级与行动关联", "目标结构与行动追踪", "行动关联近况"],
    决策: ["引用依据构成", "决策比较台", "依据回看与版本演变"],
  }
  for (const filter of ["项目", "求职", "目标", "决策", "全部"]) {
    const html = renderToStaticMarkup(h(WorkViews, propsFor(filter)))
    assert.ok(html.length > 1000)
    assert.ok(!html.includes("NaN"), `${filter} contains NaN`)
    assert.ok(!html.includes(">undefined<"), `${filter} contains undefined`)
    assert.ok(!html.includes("href="), `${filter} renders links; must stay offline`)
    assertNoNestedButtons(html)
    const keys = expectations[filter] || expectations["项目"]
    for (const k of keys) assert.ok(html.includes(k), `${filter} missing heading: ${k}`)
  }
})

test("SSR 渲染：空档案与搜索筛选为空时给出可操作引导且无报错", () => {
  const emptyBook = { ...book, records: [], latest: [], achievements: [] }
  const emptyText = { 项目: "还没有「项目」记录", 求职: "还没有「求职」", 目标: "还没有「目标」", 决策: "还没有「决策」" }
  for (const filter of ["项目", "求职", "目标", "决策"]) {
    const html = renderToStaticMarkup(h(WorkViews, propsFor(filter, { rows: [], matches: [], all: {}, book: emptyBook })))
    assert.ok(html.includes(emptyText[filter]), `${filter} empty guide missing`)
    assert.ok(!html.includes("NaN") && !html.includes(">undefined<"))
    assertNoNestedButtons(html)

    const filteredOut = renderToStaticMarkup(h(WorkViews, propsFor(filter, { matches: [] })))
    assert.ok(filteredOut.includes("当前搜索或筛选条件下没有"), `${filter} search-empty hint missing`)
    assertNoNestedButtons(filteredOut)
  }
})

test("titleOf 对成果整理正文跳过规范标题行，取个人行动", () => {
  assert.equal(titleOf(ach1Rec), "虚构：重构订单导出链路")
  const actionRec = rec({ uid: "f000000000000099", kind: "项目", body: "【MyLifeOS 今日行动 v1】\n- 重点：改好简历\n- 下一步：写第一条\n- 状态：进行中\n- 回看：" })
  assert.equal(titleOf(actionRec), "改好简历")
  assert.equal(titleOf(rec({ uid: "f000000000000098", kind: "经历", body: "【MyLifeOS 今日行动 v1】\n- 重点：不误认" })), "【MyLifeOS 今日行动 v1】")
})
