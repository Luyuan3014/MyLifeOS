// 自测只用虚构数据，不读取任何私人档案。运行：node --test ui/todayModel.test.mjs
import test from "node:test"
import assert from "node:assert/strict"
import {
  localDayKey, parseDayKey, addLocalDays, hourAngle, nowAngle, agoLabel, recordTitle,
  collectVersionEvents, hourBucketsForDay, buildWeekDays, buildReviewItems, buildFocusItems,
  buildArchiveParts, isAchievementRecord, capabilityGroups, capabilityBucket, completenessStats,
  evidenceBreakdown, gapGroups, achievementMatrix, achievementStatuses,
  initialDayClock, resolveSelectedDay, applyDayPick, reconcileDayClock, applyHourSelect, applyHourHover,
  ACTION_HEADER, ACTION_STATUSES, localDayDiff, validateActionValues, formatActionBody, parseActionBody,
  isActionRecord, actionTitle, latestKeyMap, buildActionItems, buildRecentProgress, buildStaleReminders,
  RECENT_PROGRESS_DAYS, STALE_GOAL_DAYS, STALE_ACTION_DAYS,
  buildRecentRecords, resolveHomeStage, HOME_HEADINGS, isStructuredContinuationRecord,
} from "./todayModel.ts"

const localIso = (y, m, d, h, min = 0) => new Date(y, m - 1, d, h, min, 0, 0).toISOString()

function rec(o = {}) {
  const uid = o.uid || "u1"
  const version = o.version ?? 1
  return {
    uid, version, kind: o.kind || "经历",
    created: o.created || localIso(2026, 12, 29, 9, 0),
    when: o.when || "", state: o.state || "", links: o.links || [],
    body: o.body || "示例正文", key: o.key || `${uid}.${version}`, review: o.review || false,
  }
}

function ach(o = {}) {
  return {
    key: o.key || "a.1", uid: o.uid || "a", version: o.version || 1,
    created: o.created || localIso(2026, 12, 29, 10, 0), when: o.when || "",
    action: o.action ?? "编写检查清单", result: o.result ?? "按时交付", quant: o.quant ?? "",
    capability: o.capability ?? "", draft: o.draft ?? (o.action || ""), draft_source: "本人填写",
    links: o.links || [], evidence: o.evidence || [],
    review: o.review || false, stale: o.stale || false, withdrawn: o.withdrawn || false,
    ready: o.ready ?? true, status: o.status || "已核对",
    quant_origin: o.quant_origin || "未填写", capability_status: o.capability_status || "未填写",
    unverified_numbers: o.unverified_numbers || [], questions: o.questions || [],
    question_count: (o.questions || []).length, blocking_count: o.blocking_count || 0,
  }
}

function evItem(o = {}) {
  return {
    key: o.key || "e.1", code: o.code || "", uid: o.uid || "e", version: o.version || 1,
    kind: o.kind || "经历", state: o.state || "", when: "", origin: "原文证据",
    status: o.status || "原文当前版", latest_key: o.latest_key || o.key || "e.1",
    exists: o.exists ?? true, record_valid: o.record_valid ?? true, is_latest: o.is_latest ?? true,
    stale: o.stale || false, withdrawn: o.withdrawn || false, review: o.review || false,
    usable: o.usable ?? false, confirmed: o.confirmed || false, blocking: o.blocking ?? false, note: o.note || "",
  }
}

test("本地日历日切分与 24 小时角度按本地时刻计算", () => {
  const d = new Date(2026, 11, 29, 0, 15)
  assert.equal(localDayKey(d), "2026-12-29")
  assert.equal(localDayKey(new Date(d.getTime() - 20 * 60000)), "2026-12-28")
  assert.equal(localDayKey(addLocalDays(parseDayKey("2026-12-29"), -1)), "2026-12-28")
  assert.equal(hourAngle(0), 0)
  assert.equal(hourAngle(6), 90)
  assert.equal(hourAngle(12), 180)
  assert.equal(hourAngle(18), 270)
  assert.equal(hourAngle(3, 30), 52.5)
  assert.equal(nowAngle(new Date(2026, 11, 29, 6, 0, 0)), 90)
  assert.equal(agoLabel(localIso(2026, 12, 29, 11, 50), new Date(2026, 11, 29, 12, 0).getTime()), "10 分钟前")
})

test("版本活动使用全部版本与 created，绝不把自由文本 when 当作保存时间", () => {
  const r1 = rec({ uid: "x", version: 1, created: localIso(2026, 12, 29, 8, 15), when: "小学时", body: "第一版" })
  const r2 = rec({ uid: "x", version: 2, created: localIso(2026, 12, 29, 14, 45), when: "2020-01-01", body: "第二版" })
  const bad = rec({ uid: "y", version: 1, created: "不是时间", key: "y.1" })
  const all = { "x.1": r1, "x.2": r2, "y.1": bad }
  const { events, invalid } = collectVersionEvents(all, [r2])
  assert.equal(events.length, 2)
  assert.equal(invalid.length, 1)
  assert.deepEqual(events.map(e => e.key), ["x.2", "x.1"])
  assert.equal(events[1].dayKey, localDayKey(new Date(2026, 11, 29)))

  const buckets = hourBucketsForDay(events, localDayKey(new Date(2026, 11, 29)))
  assert.equal(buckets.length, 24)
  assert.equal(buckets[8].count, 1)
  assert.equal(buckets[14].count, 1)
  assert.equal(buckets[0].count, 0)
})

test("近 7 天周视图跨零点正确归属并给出相对日标签", () => {
  const now = new Date(2026, 11, 29, 10, 0)
  const evs = collectVersionEvents({
    "a.1": rec({ uid: "a", created: localIso(2026, 12, 29, 0, 1) }),
    "b.1": rec({ uid: "b", created: localIso(2026, 12, 28, 23, 59) }),
    "c.1": rec({ uid: "c", created: localIso(2026, 12, 20, 12, 0) }),
  }).events
  const days = buildWeekDays(evs, now, 7)
  assert.equal(days.length, 7)
  assert.equal(days[6].label, "今日")
  assert.equal(days[6].count, 1)
  assert.equal(days[5].label, "昨日")
  assert.equal(days[5].count, 1)
  assert.equal(days.reduce((s, d) => s + d.count, 0), 2)
})

test("需处理事项：判断待确认、旧版依据待复核与成果缺口，不重复列成果记录", () => {
  const e1 = rec({ uid: "e", version: 1, created: localIso(2026, 12, 28, 9, 0), body: "旧经历" })
  const e2 = rec({ uid: "e", version: 2, created: localIso(2026, 12, 29, 9, 0), body: "新经历" })
  const jConfirm = rec({ uid: "j1", kind: "判断", state: "待确认", links: ["e.2"], body: "待确认判断", created: localIso(2026, 12, 29, 11, 0) })
  const jStale = rec({ uid: "j2", kind: "判断", state: "已确认", review: true, links: ["e.1"], body: "依据已更新判断", created: localIso(2026, 12, 28, 10, 0) })
  const jWithdrawn = rec({ uid: "j3", kind: "判断", state: "已撤回", review: false, links: ["e.2"], body: "已撤回" })
  const achRec = rec({ uid: "a", kind: "项目", body: "【MyLifeOS 成果整理 v1】\n- 个人行动：x", review: true })
  assert.equal(isAchievementRecord(achRec), true)

  const aPending = ach({
    key: "a.1", status: "待补充", ready: false, blocking_count: 1,
    questions: [{ code: "quant_optional", field: "quant", text: "可选问题", blocking: false },
                { code: "action_missing", field: "action", text: "必补行动", blocking: true }],
    evidence: [evItem({ note: "可选问题", key: "e.1" })],
  })
  const aOk = ach({ key: "a2.1", uid: "a2", status: "已核对", ready: true })
  const all = { "e.1": e1, "e.2": e2, "j1.1": jConfirm, "j2.1": jStale, "j3.1": jWithdrawn, "a.1": achRec }
  const items = buildReviewItems([jConfirm, jStale, jWithdrawn, achRec], all, [aPending, aOk])

  assert.equal(items.length, 3)
  assert.equal(items[0].source, "record")
  assert.equal(items[0].statusLabel, "依据待复核")
  assert.deepEqual(items[0].stalePairs.map(p => [p.cited, p.latest]), [["e.1", "e.2"]])
  const achItem = items.find(i => i.source === "achievement")
  assert.ok(achItem, "成果通过 review items 单独出现一次")
  assert.equal(achItem.questions[0].blocking, true)
  assert.equal(achItem.questions.filter(q => q.text === "可选问题").length, 1)
  assert.ok(!items.some(i => i.title === "已撤回"))
})

test("重点与缘由：只取目标与决策，缘由保留精确版本旧链接与双向关联", () => {
  const g1 = rec({ uid: "g", version: 1, created: localIso(2026, 12, 27, 9, 0), kind: "目标", body: "旧目标" })
  const g2 = rec({ uid: "g", version: 2, created: localIso(2026, 12, 29, 8, 0), kind: "目标", body: "新目标", links: ["e.1"] })
  const dec = rec({ uid: "d", version: 1, created: localIso(2026, 12, 29, 9, 0), kind: "决策", body: "选择方案 A，因为成本可控", links: ["gone.1"] })
  const eOld = rec({ uid: "e", version: 1, created: localIso(2026, 12, 26, 9, 0), body: "旧缘由" })
  const eNew = rec({ uid: "e", version: 2, created: localIso(2026, 12, 28, 9, 0), body: "新缘由" })
  const proj = rec({ uid: "p", version: 1, created: localIso(2026, 12, 29, 10, 0), kind: "项目", links: ["g.1"], body: "推进项目" })
  const all = { "g.1": g1, "g.2": g2, "d.1": dec, "e.1": eOld, "e.2": eNew, "p.1": proj }
  const res = buildFocusItems([g2, dec, proj, eNew], all, ["g.2", "d.1", "p.1", "e.2"], 4)
  assert.equal(res.goalCount, 1)
  assert.equal(res.decisionCount, 1)
  assert.equal(res.totalCount, 2)
  assert.deepEqual(res.items.map(i => i.key), ["d.1", "g.2"])
  assert.equal(res.items[0].links[0].record, undefined)
  assert.equal(res.items[1].links[0].key, "e.1")
  assert.equal(res.items[1].links[0].isLatest, false)
  assert.deepEqual(res.items[1].inbound.map(r => r.key), ["p.1"])
})

test("成果能力分布按原文归组，状态桶为完备划分", () => {
  const list = [
    ach({ key: "a1.1", uid: "a1", capability: " 交付管理 ", capability_status: "本人已确认（与关联判断一致）" }),
    ach({ key: "a2.1", uid: "a2", capability: "交付管理", capability_status: "待确认推断（本人填写）" }),
    ach({ key: "a3.1", uid: "a3", capability: "", capability_status: "由关联已确认判断支撑" }),
    ach({ key: "a4.1", uid: "a4", capability: "", capability_status: "未填写" }),
  ]
  assert.equal(capabilityBucket(list[0]), "supported")
  assert.equal(capabilityBucket(list[1]), "inferred")
  assert.equal(capabilityBucket(list[2]), "supported")
  assert.equal(capabilityBucket(list[3]), "unfilled")
  const { groups, totals } = capabilityGroups(list)
  assert.equal(groups.length, 2)
  assert.equal(groups[0].label, "交付管理")
  assert.equal(groups[0].count, 2)
  assert.equal(groups[1].label, "未填写能力判断")
  assert.equal(totals.supported + totals.inferred + totals.unfilled, list.length)
  assert.equal(totals.supported, 2)
  assert.equal(totals.inferred, 1)
  assert.equal(totals.unfilled, 1)
})

test("证据完整度、原文构成、缺口聚合与矩阵合计守恒", () => {
  const a1 = ach({
    key: "a1.1", action: "做A", result: "成A", quant: "10%", capability: "执行", capability_status: "待确认推断（本人填写）",
    status: "已核对", ready: true, links: ["e1.1"],
    evidence: [evItem({ key: "e1.1", kind: "经历", usable: true })],
  })
  const a2 = ach({
    key: "a2.1", action: "", result: "", quant: "", capability: "执行", capability_status: "待确认推断（本人填写）",
    status: "待复核", ready: false, review: true, blocking_count: 1,
    questions: [
      { code: "action_missing", field: "action", text: "补行动", blocking: true },
      { code: "stale", field: "evidence", text: "依据 e2.1 是旧版", blocking: true },
      { code: "stale", field: "evidence", text: "另一个证据也说明旧版", blocking: true },
    ],
    evidence: [
      evItem({ key: "e2.1", kind: "经历", stale: true, usable: false, note: "旧版", blocking: true }),
      evItem({ key: "j1.1", kind: "判断", confirmed: true, state: "已确认" }),
      evItem({ key: "gone.1", exists: false, usable: false }),
    ],
  })
  const list = [a1, a2]

  const dims = completenessStats(list)
  const byKey = Object.fromEntries(dims.map(d => [d.key, d]))
  assert.equal(byKey.action.done, 1)
  assert.deepEqual(byKey.action.missing.map(a => a.key), ["a2.1"])
  assert.equal(byKey.experience.done, 1)
  assert.equal(byKey.quant.done, 1)
  assert.equal(byKey.capability.done, 2)
  assert.equal(byKey.ready.done, 1)

  const ev = evidenceBreakdown(list)
  assert.equal(ev.total, 4)
  assert.deepEqual(Object.fromEntries(ev.parts.map(p => [p.key, p.value])), { experience: 1, confirmed: 1, stale: 1, missing: 1 })

  const gaps = gapGroups(list)
  const staleGap = gaps.find(g => g.code === "stale")
  assert.equal(staleGap.items.length, 1)
  assert.equal(staleGap.occurrences, 2)
  assert.ok(gaps[0].blocking)

  assert.deepEqual(achievementStatuses(list), ["已核对", "待复核"])
  const m = achievementMatrix(list)
  let sum = 0
  for (const r of m.rows) for (const c of m.cols) sum += m.value(r.key, c)
  assert.equal(sum, list.length)
  assert.equal(m.cellItems("执行", "待复核").length, 1)
})

test("档案分布与成果标题兜底：格式头不直接当标题展示", () => {
  const rows = [rec({ uid: "1", kind: "经历" }), rec({ uid: "2", kind: "经历" }), rec({ uid: "3", kind: "项目" })]
  const parts = buildArchiveParts(rows, ["经历", "人物", "项目"])
  assert.deepEqual(parts.map(p => [p.label, p.value]), [["经历", 2], ["人物", 0], ["项目", 1]])
  const aRec = rec({ kind: "项目", body: "【MyLifeOS 成果整理 v1】\n- 个人行动：搭建交付清单\n- 结果：通过" })
  assert.equal(recordTitle(aRec), "搭建交付清单")
  assert.equal(recordTitle(rec({ body: "\n第一行正文\n第二行" })), "第一行正文")
})
test("Today 跨午夜跟随与手动历史日保留、回今天及切日清小时", () => {
  const k0 = localDayKey(new Date(2026, 11, 27, 0, 0))
  const k1 = localDayKey(new Date(2026, 11, 28, 0, 0))
  const k2 = localDayKey(new Date(2026, 11, 29, 0, 0))
  const k3 = localDayKey(new Date(2026, 11, 30, 0, 0))

  // 默认跟随本地今天
  let st = initialDayClock()
  assert.equal(resolveSelectedDay(st, k1), k1)
  st = applyHourHover(st, 21)
  st = applyHourSelect(st, 22)

  // 同一天内 10 秒时钟刷新不清掉已选小时
  const sameDay = reconcileDayClock(st, k1, k1)
  assert.equal(sameDay, st)
  assert.equal(sameDay.hour, 22)

  // 跨午夜且未手动固定：自动切到新本地日并清掉过期小时/悬停
  const afterMidnight = reconcileDayClock(st, k1, k2)
  assert.equal(resolveSelectedDay(afterMidnight, k2), k2)
  assert.equal(afterMidnight.hour, null)
  assert.equal(afterMidnight.hoverHour, null)

  // 手动选历史日：固定该日期，清小时；之后再跨午夜仍停留在历史日
  let pinned = applyDayPick(afterMidnight, k0, k2)
  assert.equal(pinned.pickedDay, k0)
  assert.equal(pinned.hour, null)
  pinned = applyHourSelect(pinned, 14)
  const pinnedNextDay = reconcileDayClock(pinned, k2, k3)
  assert.equal(resolveSelectedDay(pinnedNextDay, k3), k0)
  assert.equal(pinnedNextDay.hour, 14)

  // 回到今天：恢复跟随当前本地今天（而非上一个午夜前的旧日期），并清小时
  const backToday = applyDayPick(pinnedNextDay, null, k3)
  assert.equal(backToday.pickedDay, null)
  assert.equal(resolveSelectedDay(backToday, k3), k3)
  assert.equal(backToday.hour, null)
  assert.equal(resolveSelectedDay(backToday, localDayKey(new Date(2026, 11, 31, 0, 0))), localDayKey(new Date(2026, 11, 31, 0, 0)))

  // 手动点今天这一列同样等价于跟随今天
  const pickTodayCol = applyDayPick(applyHourSelect(backToday, 9), k3, k3)
  assert.equal(pickTodayCol.pickedDay, null)
  assert.equal(pickTodayCol.hour, null)
})

function actionRec(o = {}) {
  const status = o.status || "进行中"
  const focus = o.focus ?? "完成简历初稿"
  const next = o.next ?? "重写第一条项目经历"
  const review = o.review ?? ""
  const body = o.body ?? `【MyLifeOS 今日行动 v1】\n- 重点：${focus}\n- 下一步：${next}\n- 状态：${status}\n- 回看：${review}`
  return rec({ kind: "项目", ...o, body })
}

test("今日行动：严格格式生成、校验与识别，不误认无关原文也不冒充成果", () => {
  const body = formatActionBody({ focus: "  改简历\n第一行  ", next: "发给朋友\n看一眼", status: "进行中", review: "" })
  assert.equal(body, `${ACTION_HEADER}\n- 重点：改简历 第一行\n- 下一步：发给朋友 看一眼\n- 状态：进行中\n- 回看：`)
  assert.deepEqual(parseActionBody(body), { focus: "改简历 第一行", next: "发给朋友 看一眼", status: "进行中", review: "" })
  assert.deepEqual(parseActionBody(body.replace(/\n/g, "\r\n")), { focus: "改简历 第一行", next: "发给朋友 看一眼", status: "进行中", review: "" })
  const doneBody = formatActionBody({ focus: "改简历", next: "发给朋友", status: "已完成", review: "朋友已反馈" })
  assert.equal(parseActionBody(doneBody).status, "已完成")
  assert.equal(parseActionBody(doneBody).review, "朋友已反馈")
  assert.equal(validateActionValues({ focus: " ", next: "做", status: "进行中" }), "请填写今日重点。")
  assert.equal(validateActionValues({ focus: "做", next: "", status: "进行中" }), "请填写下一步行动。")
  assert.equal(validateActionValues({ focus: "做", next: "做", status: "待定" }), "请选择明确的行动状态（进行中或已完成）。")
  assert.throws(() => formatActionBody({ focus: "", next: "做", status: "进行中", review: "" }))

  const okRec = actionRec({ uid: "act", body })
  assert.equal(isActionRecord(okRec), true)
  assert.equal(isAchievementRecord(okRec), false)
  assert.equal(recordTitle(okRec), "改简历 第一行")
  assert.equal(actionTitle(okRec), "改简历 第一行")

  // 仅首行完整等于标记且四行精确匹配才算行动
  assert.equal(isActionRecord(rec({ kind: "经历", body })), false, "其他类型不识别")
  assert.equal(isActionRecord(rec({ kind: "项目", body: `说明\n${body}` })), false, "标记不在首行不识别")
  assert.equal(isActionRecord(rec({ kind: "项目", body: `${ACTION_HEADER}\n- 重点：x\n- 下一步：y\n- 回看：` })), false, "缺字段不识别")
  assert.equal(isActionRecord(rec({ kind: "项目", body: `${ACTION_HEADER}\n- 重点：x\n- 下一步：y\n- 状态：待定\n- 回看：` })), false, "状态不明确不识别")
  assert.equal(isActionRecord(rec({ kind: "项目", body: `${body}\n额外一行` })), false, "多余内容不识别")
  assert.equal(isActionRecord(rec({ kind: "项目", body: `${ACTION_HEADER} 说明\n- 重点：x\n- 下一步：y\n- 状态：进行中\n- 回看：` })), false, "首行带额外文字不识别")
  const ach = rec({ kind: "项目", body: "【MyLifeOS 成果整理 v1】\n- 个人行动：写清单\n- 结果：交付\n- 量化依据：\n- 能力判断：" })
  assert.equal(isActionRecord(ach), false)
  assert.equal(isAchievementRecord(ach), true)
  assert.ok(ACTION_STATUSES.includes("已完成"))
})

test("今日行动：状态转换、跨日保留、旧版保留与精确依据", () => {
  const today = new Date(2026, 11, 29, 10, 0)
  const todayKey = localDayKey(today)
  const v1 = actionRec({ uid: "a1", version: 1, key: "a1.1", created: localIso(2026, 12, 20, 9, 0), focus: "投递简历", next: "改第一条", status: "进行中" })
  const basisOld = rec({ uid: "g", version: 1, key: "g.1", kind: "目标", created: localIso(2026, 12, 1, 9, 0), body: "换成产品岗" })
  const basisNew = rec({ uid: "g", version: 2, key: "g.2", kind: "目标", created: localIso(2026, 12, 28, 9, 0), body: "换成产品岗（更新）" })
  const all1 = { "a1.1": v1, "g.1": basisOld, "g.2": basisNew }
  const active1 = buildActionItems([v1], all1)
  assert.deepEqual(active1.done, [])
  assert.equal(active1.active.length, 1)
  assert.equal(active1.active[0].status, "进行中")
  assert.equal(active1.active[0].dayKey, "2026-12-20")
  assert.equal(localDayDiff(active1.active[0].dayKey, todayKey), 9, "未完成行动跨日保留，不按日期自动完成")

  // 关联精确旧版依据：保留 g.1 并标明非最新，缺失链接单独标记
  const withLink = actionRec({ uid: "a2", version: 1, key: "a2.1", created: localIso(2026, 12, 29, 8, 0), status: "进行中", links: ["g.1", "gone.1", "a1.1"] })
  const all2 = { ...all1, "a2.1": withLink }
  const active2 = buildActionItems([v1, withLink], all2).active
  const a2 = active2.find(i => i.key === "a2.1")
  assert.ok(a2)
  assert.deepEqual(a2.links.map(l => [l.key, l.missing, l.isLatest, l.latestKey]), [
    ["g.1", false, false, "g.2"],
    ["gone.1", true, false, undefined],
    ["a1.1", false, true, "a1.1"],
  ])
  assert.equal(latestKeyMap(all2).get("g"), "g.2")

  // 完成后修订：同 uid 追加 v2，旧 v1 仍在 all，最新列表只出现已完成项与回看结果
  const v2 = actionRec({ uid: "a1", version: 2, key: "a1.2", created: localIso(2026, 12, 29, 9, 30), focus: "投递简历", next: "改第一条", status: "已完成", review: "已投出 3 家" })
  const all3 = { ...all1, "a1.1": v1, "a1.2": v2, "g.2": basisNew }
  const res3 = buildActionItems([v1, v2], all3)
  assert.equal(res3.active.length, 0)
  assert.equal(res3.done.length, 1)
  assert.equal(res3.done[0].key, "a1.2")
  assert.equal(res3.done[0].review, "已投出 3 家")
  assert.equal(all3["a1.1"].body, v1.body, "旧版本不被覆盖")

  // 继续下一步：创建新行动并关联上一行动与依据精确版本
  const follow = actionRec({ uid: "a3", version: 1, key: "a3.1", created: localIso(2026, 12, 29, 9, 45), focus: "投递简历", next: "补齐作品集链接", status: "进行中", links: ["a1.2", "g.1"] })
  const res4 = buildActionItems([v2, follow], { ...all3, "a3.1": follow })
  assert.equal(res4.done.length, 1)
  assert.equal(res4.active.length, 1)
  assert.equal(res4.active[0].key, "a3.1")
  assert.equal(res4.active[0].links[0].key, "a1.2")
  assert.equal(res4.active[0].links[0].isLatest, true)
})

test("今日行动：空库、无行动档案、无效记录与需处理/成果隔离", () => {
  const empty = buildActionItems([], {})
  assert.deepEqual(empty, { active: [], done: [] })
  const plain = [
    rec({ uid: "p", version: 1, kind: "项目", body: "普通项目正文，不是行动" }),
    rec({ uid: "e", version: 1, kind: "经历", body: "普通经历" }),
    rec({ uid: "bad", version: 1, kind: "项目", body: "【MyLifeOS 今日行动 v1】\n但格式不对" }),
  ]
  assert.deepEqual(buildActionItems(plain, Object.fromEntries(plain.map(r => [r.key, r]))), { active: [], done: [] })
  // 行动记录不进入需处理/复核列表，也不被识别为成果
  const processed = actionRec({ uid: "act", version: 1, key: "act.1", created: localIso(2026, 12, 20, 9, 0), links: ["e.1"] })
  const all = { "act.1": processed, "e.1": plain[1] }
  assert.equal(isAchievementRecord(processed), false)
  assert.deepEqual(buildReviewItems([processed], all, []), [])
  // 无效 created 不进入提醒或近期推进
  const invalidTime = actionRec({ uid: "x", version: 1, key: "x.1", created: "不是时间" })
  assert.equal(buildActionItems([invalidTime], { "x.1": invalidTime }).active[0].dayKey, "")
  assert.deepEqual(buildStaleReminders([invalidTime], new Date(2026, 11, 29, 10, 0)), [])
})

test("近期推进：按本地区间筛选项目/求职，排除行动与旧记录", () => {
  const now = new Date(2026, 11, 29, 10, 0)
  const rows = [
    rec({ uid: "p1", key: "p1.1", kind: "项目", created: localIso(2026, 12, 29, 9, 0), body: "项目 A" }),
    rec({ uid: "j1", key: "j1.1", kind: "求职", version: 2, created: localIso(2026, 12, 24, 9, 0), body: "岗位 B" }),
    rec({ uid: "p13", key: "p13.1", kind: "项目", created: localIso(2026, 12, 16, 23, 59), body: "第 13 天项目" }),
    rec({ uid: "p14", key: "p14.1", kind: "项目", created: localIso(2026, 12, 15, 0, 1), body: "第 14 天项目" }),
    rec({ uid: "p2", key: "p2.1", kind: "项目", created: localIso(2026, 12, 10, 9, 0), body: "项目 C（过旧）" }),
    rec({ uid: "e1", key: "e1.1", kind: "经历", created: localIso(2026, 12, 29, 8, 0), body: "经历" }),
    actionRec({ uid: "act", key: "act.1", created: localIso(2026, 12, 29, 8, 30) }),
    rec({ uid: "bad", key: "bad.1", kind: "项目", created: "坏时间", body: "坏" }),
  ]
  const items = buildRecentProgress(rows, now)
  assert.deepEqual(items.map(i => i.key), ["p1.1", "j1.1", "p13.1"])
  assert.equal(items[0].days, 0)
  assert.equal(items[1].days, 5)
  assert.equal(items[2].days, 13, "含今天的 14 个自然日包含第 13 天")
  assert.equal(items.some(i => i.key === "p14.1"), false, "第 14 天（age=14）已在 14 天窗口外")
  assert.equal(items[1].title, "岗位 B")
  assert.equal(items.some(i => i.key === "act.1"), false)
  assert.deepEqual(buildRecentProgress([], now), [])
  assert.equal(RECENT_PROGRESS_DAYS, 14)
})

test("长期未更新提醒：目标与进行中行动按本地保存日期给可解释口径", () => {
  const now = new Date(2026, 11, 29, 10, 0)
  const rows = [
    rec({ uid: "g1", key: "g1.1", kind: "目标", created: localIso(2026, 12, 14, 9, 0), body: "三个月内换到产品岗" }),
    rec({ uid: "g2", key: "g2.1", kind: "目标", created: localIso(2026, 12, 20, 9, 0), body: "保持运动" }),
    rec({ uid: "g3", version: 1, key: "g3.1", kind: "目标", created: localIso(2026, 11, 20, 9, 0), body: "旧版目标" }),
    rec({ uid: "g3", version: 2, key: "g3.2", kind: "目标", created: localIso(2026, 12, 28, 9, 0), body: "刚更新的目标" }),
    actionRec({ uid: "a1", key: "a1.1", created: localIso(2026, 12, 21, 9, 0), focus: "整理作品集", next: "补两张图", status: "进行中" }),
    actionRec({ uid: "a2", key: "a2.1", created: localIso(2026, 12, 28, 9, 0), focus: "近期行动", next: "做", status: "进行中" }),
    actionRec({ uid: "a3", key: "a3.1", created: localIso(2026, 11, 1, 9, 0), focus: "早已完成", next: "做", status: "已完成", review: "完成" }),
  ]
  const items = buildStaleReminders(rows, now)
  assert.deepEqual(items.map(i => i.key).sort(), ["a1.1", "g1.1"])
  const goal = items.find(i => i.key === "g1.1")
  assert.equal(goal.sourceLabel, "目标")
  assert.equal(goal.days, 15)
  assert.ok(goal.message.includes("保存日 2026-12-14"))
  assert.ok(goal.message.includes("阈值 14 天"))
  assert.ok(goal.message.includes("仅提示补记进展"))
  const action = items.find(i => i.key === "a1.1")
  assert.equal(action.sourceLabel, "行动 / 承诺")
  assert.equal(action.days, 8)
  assert.ok(action.message.includes("保存日 2026-12-21"))
  assert.ok(action.message.includes("阈值 7 天"))
  assert.ok(!items.some(i => i.key === "g3.1" || i.key === "g3.2"), "同一目标只按最新版计算")
  assert.deepEqual(buildStaleReminders([], now), [])
  assert.equal(STALE_GOAL_DAYS, 14)
  assert.equal(STALE_ACTION_DAYS, 7)
  // 未完成跨日保留但日期按本地日历日计算
  assert.equal(localDayDiff("2026-12-29", "2026-12-29"), 0)
  assert.equal(localDayDiff("2026-12-28", "2026-12-29"), 1)
  assert.ok(Number.isNaN(localDayDiff("bad", "2026-12-29")))
})

test("首页阶段：空库、少量记录、进行中与已完成状态自然切换", () => {
  assert.equal(resolveHomeStage([], 0, 0), "empty")
  assert.equal(resolveHomeStage([rec()], 0, 0), "ready")
  assert.equal(resolveHomeStage([rec()], 1, 0), "active")
  assert.equal(resolveHomeStage([rec()], 0, 1), "done")
  assert.equal(resolveHomeStage([], 0, 1), "done")
  assert.equal(HOME_HEADINGS.empty.title, "今天想推进什么？")
  assert.equal(HOME_HEADINGS.active.title, "今天先推进这一件")
  assert.equal(HOME_HEADINGS.done.title, "没有进行中的行动")
  assert.ok(!HOME_HEADINGS.done.title.includes("今天"), "历史已完成不冒充今天已完成")
})

test("最近记录续做：按最新版排序、排除行动记录并保留精确 key 与完整正文", () => {
  const rows = [
    rec({ uid: "e1", key: "e1.1", version: 1, created: localIso(2026, 12, 20, 9, 0), body: "旧版经历" }),
    rec({ uid: "e1", key: "e1.2", version: 2, created: localIso(2026, 12, 29, 9, 0), body: "新版经历\n第二行" }),
    rec({ uid: "j1", key: "j1.1", kind: "求职", created: localIso(2026, 12, 28, 9, 0), body: "投递产品经理" }),
    rec({ uid: "bad", key: "bad.1", kind: "项目", created: "不是时间", body: "坏时间记录" }),
    actionRec({ uid: "act", key: "act.1", created: localIso(2026, 12, 30, 9, 0) }),
  ]
  const items = buildRecentRecords(rows, 3)
  assert.deepEqual(items.map(i => i.key), ["e1.2", "j1.1", "bad.1"])
  assert.equal(items[0].title, "新版经历")
  assert.equal(items[0].record.body, "新版经历\n第二行")
  assert.equal(items[0].dayKey, "2026-12-29")
  assert.equal(items[1].dayKey, "2026-12-28")
  assert.equal(items[2].createdMs, 0)
  assert.equal(items[2].dayKey, "")
  assert.ok(!items.some(i => i.key === "act.1"))
  assert.deepEqual(buildRecentRecords([], 4), [])
  assert.equal(buildRecentRecords(rows, 0).length, 0)
})

test("最近记录续做：排除简历草稿、岗位 JD 与成果结构化条目，防止内部备注和关联编号泄露", () => {
  const resume = rec({
    uid: "resume", key: "resume.1", kind: "求职", body: [
      "【MyLifeOS 简历草稿 v1】", "- 简历标题：产品简历", "- 目标岗位：产品经理", "- 来源岗位：0123456789abcdef.1",
      "- 要求：推动落地", "- 条目：完成流程梳理", "- 备注：内部私人备注不可发送", "- 核对：已核对", "- 依据：0123456789abcdef.1",
    ].join("\n"),
  })
  const jd = rec({
    uid: "jd", key: "jd.1", kind: "求职", body: [
      "【MyLifeOS 岗位JD v1】", "- 岗位名称：产品经理", "- 要求：推动落地", "- 核对：1|已确认|0123456789abcdef.1",
    ].join("\n"),
  })
  const achievement = rec({
    uid: "ach", key: "ach.1", kind: "项目", body: "【MyLifeOS 成果整理 v1】\n- 个人行动：完成流程梳理\n- 结果：两组采用\n- 量化依据：两组\n- 能力判断：流程改进",
  })
  const plainJob = rec({ uid: "job", key: "job.1", kind: "求职", created: localIso(2026, 12, 29, 9, 0), body: "投递产品经理岗位" })
  const plainExperience = rec({ uid: "exp", key: "exp.1", created: localIso(2026, 12, 30, 9, 0), body: "整理首页评审节奏" })
  const rows = [resume, jd, achievement, plainJob, plainExperience]
  assert.equal(isStructuredContinuationRecord(resume), true)
  assert.equal(isStructuredContinuationRecord(jd), true)
  assert.equal(isStructuredContinuationRecord(achievement), true)
  assert.equal(isStructuredContinuationRecord(plainJob), false)
  assert.equal(isStructuredContinuationRecord(plainExperience), false)
  const items = buildRecentRecords(rows, 10)
  assert.deepEqual(items.map(i => i.key), ["exp.1", "job.1"])
  const serialized = JSON.stringify(items)
  for (const forbidden of ["内部私人备注", "0123456789abcdef.1", "岗位JD", "成果整理"]) {
    assert.ok(!serialized.includes(forbidden), `续做条目不应包含 ${forbidden}`)
  }
})

test("今日行动「已归档」兼容：严格识别但不在今日列表，普通目标与规划目标提醒口径分离", () => {
  const body = formatActionBody({ focus: "归档行动", next: "下一步", status: "已归档", review: "已转规划管理" })
  const p = parseActionBody(body)
  assert.equal(p.status, "已归档")
  assert.equal(isActionRecord(rec({ kind: "项目", body })), true)
  assert.equal(validateActionValues({ focus: "a", next: "b", status: "已归档" }), "请选择明确的行动状态（进行中或已完成）。")
  assert.equal(validateActionValues({ focus: "a", next: "b", status: "已归档" }, true), "")
  const r = rec({ key: "aa.1", uid: "aa", kind: "项目", body, created: "2026-11-01T10:00:00+08:00" })
  const items = buildActionItems([r])
  assert.equal(items.active.length, 0)
  assert.equal(items.done.length, 0)
  assert.equal(buildRecentRecords([r]).length, 0)
  assert.equal(buildStaleReminders([r], new Date(2026, 11, 30, 10, 0)).length, 0)

  const planGoal = rec({
    uid: "bb", key: "bb.1", kind: "目标", created: "2026-11-01T10:00:00+08:00",
    body: "【MyLifeOS 规划目标 v1】\n- 标题：规划目标甲\n- 状态：进行中\n- 进度：0\n- 说明：\n- 结果：",
  })
  const plainGoal = rec({ uid: "cc", key: "cc.1", kind: "目标", created: "2026-11-01T10:00:00+08:00", body: "普通目标：读书" })
  assert.equal(isStructuredContinuationRecord(planGoal), true)
  assert.equal(isStructuredContinuationRecord(plainGoal), false)
  const reminders = buildStaleReminders([planGoal, plainGoal], new Date(2026, 11, 30, 10, 0))
  assert.deepEqual(reminders.map(x => x.key), ["cc.1"])
})