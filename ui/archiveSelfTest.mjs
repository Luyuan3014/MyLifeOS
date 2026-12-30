// Self-test for the archive dashboards (全部 / 经历 / 人物 / 判断). Fictional data only; no private archive read.
// Run from repo root: `node ui/archiveSelfTest.mjs` (uses existing esbuild + Node built-in node:test; no new deps).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import Module, { createRequire } from "node:module";

const uiDir = fileURLToPath(new URL(".", import.meta.url));
const require = createRequire(import.meta.url);
const esbuild = require("esbuild");
const react = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mlos-archive-selftest-"));
process.on("exit", () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ } });

await esbuild.build({
  entryPoints: [path.join(uiDir, "archiveModel.ts")],
  bundle: true, format: "esm", platform: "node", target: "es2022",
  outfile: path.join(tmp, "model.mjs"), logLevel: "silent",
});
await esbuild.build({
  entryPoints: [path.join(uiDir, "archiveViews.tsx")],
  bundle: true, format: "cjs", platform: "node", target: "es2022", jsx: "automatic",
  external: ["react", "react-dom", "react-dom/server", "react/jsx-runtime", "lucide-react"],
  outfile: path.join(tmp, "views.cjs"), logLevel: "silent",
});

const M = await import(pathToFileURL(path.join(tmp, "model.mjs")).href);

function loadViewsCjs() {
  const file = path.join(tmp, "views.cjs");
  const m = new Module(file, null);
  m.filename = file;
  m.paths = require.resolve.paths("react");
  m._compile(fs.readFileSync(file, "utf8"), file);
  return m.exports;
}
const { ArchiveViews } = loadViewsCjs();

// ────────── Fictional fixtures (16-hex uids, exact keys uid.version) ──────────

const U = {
  e1: "1111111111111111", e2: "2222222222222222", e3: "3333333333333333", e4: "4444444444444444",
  p1: "aaaaaaaaaaaaaaa1", p2: "aaaaaaaaaaaaaaa2", p3: "aaaaaaaaaaaaaaa3", p4: "aaaaaaaaaaaaaaa4",
  j1: "bbbbbbbbbbbbbbb1", j2: "bbbbbbbbbbbbbbb2", j3: "bbbbbbbbbbbbbbb3", j4: "bbbbbbbbbbbbbbb4",
  j5: "bbbbbbbbbbbbbbb5", j6: "bbbbbbbbbbbbbbb6", jw: "bbbbbbbbbbbbbbfa",
  a1: "ccccccccccccccc1", a2: "ccccccccccccccc2", proj: "ddddddddddddddd1",
};
const k = (id, v = 1) => `${id}.${v}`;

function makeRec({ id, v = 1, kind = "经历", created = "2024-06-01T10:00:00+08:00", when = "", state = "", links = [], body = "正文", review = false }) {
  return { uid: id, version: v, kind, created, when, state, links, body, key: k(id, v), review };
}

function buildFixture() {
  const records = [];
  const add = (r) => { records.push(r); return r; };
  add(makeRec({ id: U.e1, v: 1, when: "2015 年", created: "2024-01-10T09:00:00+08:00", body: "第一次独立完成发布", links: [k(U.p1, 1)] }));
  add(makeRec({ id: U.e1, v: 2, when: "2015-05-20", created: "2025-03-01T09:00:00+08:00", body: "第一次独立完成发布（补充细节）", links: [k(U.p1, 2), k(U.p2, 1)] }));
  add(makeRec({ id: U.e2, v: 1, when: "小学时", created: "2025-05-02T10:00:00+08:00", body: "在小镇图书馆帮忙整理书架，认识林老师" }));
  add(makeRec({ id: U.e3, v: 1, when: "去年", created: "2024-08-15T10:00:00+08:00", body: "和陈同事一起赶项目上线" }));
  add(makeRec({ id: U.e4, v: 1, when: "2019 至 2021 年", created: "2023-11-11T10:00:00+08:00", body: "跨三年的长期合作", links: [k(U.p1, 1)] }));

  add(makeRec({ id: U.p1, v: 1, kind: "人物", when: "2015 年", created: "2024-01-05T10:00:00+08:00", body: "阿林（旧版代称）" }));
  add(makeRec({ id: U.p1, v: 2, kind: "人物", when: "2015 年", created: "2025-02-01T10:00:00+08:00", body: "林老师", links: [k(U.p3, 1)] }));
  add(makeRec({ id: U.p2, v: 1, kind: "人物", when: "", created: "2024-03-02T10:00:00+08:00", body: "陈同事", links: [k(U.e3, 1), k(U.e1, 1)] }));
  add(makeRec({ id: U.p3, v: 1, kind: "人物", when: "约 2018", created: "2024-04-03T10:00:00+08:00", body: "周工" }));
  add(makeRec({ id: U.p4, v: 1, kind: "人物", when: "小时候", created: "2024-05-03T10:00:00+08:00", body: "一位很久没联系的旧友（代称）" }));

  add(makeRec({ id: U.j1, kind: "判断", state: "待确认", when: "2024 年", created: "2024-06-01T10:00:00+08:00", links: [k(U.e1, 1)], body: "我擅长把经验整理成流程" }));
  add(makeRec({ id: U.j2, kind: "判断", state: "已确认", when: "2024-07", created: "2024-07-01T10:00:00+08:00", links: [k(U.e1, 2), k(U.e3, 1)], body: "我在协作中能推动交付" }));
  add(makeRec({ id: U.j3, kind: "判断", state: "待确认", when: "小学时", created: "2024-07-02T10:00:00+08:00", links: [k(U.e3, 1), k(U.jw, 1)], body: "我更喜欢独立研究（引用了已撤回判断）" }));
  add(makeRec({ id: U.j4, kind: "判断", state: "已确认", when: "", created: "2024-07-03T10:00:00+08:00", links: [k(U.j1, 1)], body: "下游判断只引用了上游判断（缺经历依据）" }));
  add(makeRec({ id: U.j5, kind: "判断", state: "已确认", when: "约 2022", created: "2024-07-04T10:00:00+08:00", links: [k(U.e2, 1), "ffffffffffffffff.9", k(U.proj, 1)], body: "手工损坏档案示例：含缺失编号与非经历关联" }));
  add(makeRec({ id: U.j6, kind: "判断", state: "待确认", when: "前天", created: "2026-12-20T08:00:00+08:00", links: [k(U.e2, 1), k(U.e1, 2)], body: "我喜欢在早晨阅读与复盘" }));
  add(makeRec({ id: U.jw, kind: "判断", state: "已撤回", when: "2015–2018", created: "2023-01-01T10:00:00+08:00", links: [k(U.e1, 1)], body: "撤回的判断：我以为自己不适合公开表达" }));

  add(makeRec({ id: U.proj, kind: "项目", when: "2025-05", created: "2025-05-20T10:00:00+08:00", links: [k(U.e1, 2)], body: "普通项目记录：网站改版上线" }));
  add(makeRec({ id: U.a1, v: 1, kind: "项目", when: "2015", created: "2025-03-05T10:00:00+08:00", links: [k(U.e1, 1)], body: "【MyLifeOS 成果整理 v1】\n- 个人行动：独立完成首次发布\n- 结果：按时上线\n- 量化依据：\n- 能力判断：" }));
  add(makeRec({ id: U.a2, v: 1, kind: "项目", when: "小学时", created: "2025-05-21T10:00:00+08:00", links: [k(U.e2, 1)], body: "【MyLifeOS 成果整理 v1】\n- 个人行动：连续一个月整理图书馆书架\n- 结果：馆员写表扬信\n- 量化依据：\n- 能力判断：" }));

  const latestByUid = new Map();
  for (const r of records) {
    const cur = latestByUid.get(r.uid);
    if (!cur || r.version > cur.version) latestByUid.set(r.uid, r);
  }
  const all = Object.fromEntries(records.map((r) => [r.key, r]));
  for (const r of records) {
    if (r.kind === "判断") {
      r.review = r.state !== "已撤回" && r.links.some((key) => all[key] && latestByUid.get(all[key].uid)?.key !== key);
    }
  }
  const latest = records.filter((r) => latestByUid.get(r.uid)?.key === r.key)
    .sort((a, b) => b.created.localeCompare(a.created)).map((r) => r.key);
  const rows = latest.map((key) => all[key]);
  const achievements = records.filter((r) => (r.key === k(U.a1, 1) || r.key === k(U.a2, 1))).map((a) => ({
    key: a.key, uid: a.uid, version: a.version, created: a.created, when: a.when,
    action: a.links[0] === k(U.e1, 1) ? "独立完成首次发布" : "连续一个月整理图书馆书架",
    result: "有结果", quant: "", capability: "", draft: a.links[0] === k(U.e1, 1) ? "独立完成首次发布并按时上线" : "整理书架获表扬",
    draft_source: "本人填写", links: [...a.links], evidence: [],
    review: a.review || a.links.some((key) => all[key] && latestByUid.get(all[key].uid)?.key !== key),
    stale: false, withdrawn: false, ready: false,
    status: a.links.some((key) => all[key] && latestByUid.get(all[key].uid)?.key !== key) ? "待复核" : "已核对",
    quant_origin: "无", capability_status: "待确认推断（本人填写）", unverified_numbers: [], questions: [], question_count: 0, blocking_count: 0,
  }));
  const book = {
    folder: "虚构测试档案", kinds: ["经历", "人物", "项目", "求职", "判断", "目标", "决策"],
    states: ["待确认", "已确认", "已撤回"], records, latest, selected: null, achievements,
  };
  return { records, all, latest, rows, book, latestByUid };
}

const F = buildFixture();
const ctx = M.buildRelationIndex(F.rows, F.all, F.book);

// ────────── Model tests ──────────

test("fuzzy when: exact day/month vs year/relative/span/life-stage/blank/invalid", () => {
  const d = M.parseFuzzyWhen("2023-05-14", "2024-06-01T10:00:00+08:00");
  assert.equal(d.precision, "day");
  assert.equal(d.axisYear, 2023);
  assert.equal(M.whenCategory(d), "exactDM");

  const m = M.parseFuzzyWhen("2023年5月", "2024-06-01T10:00:00+08:00");
  assert.equal(m.precision, "month");
  assert.equal(m.month, 5);
  assert.equal(M.whenCategory(m), "exactDM");

  const y = M.parseFuzzyWhen("约 2015 年", "2024-06-01T10:00:00+08:00");
  assert.equal(y.precision, "year");
  assert.equal(y.axisYear, 2015);
  assert.equal(y.approx, true);
  assert.equal(M.whenCategory(y), "yearApprox");

  const rel = M.parseFuzzyWhen("去年", "2024-06-01T12:00:00+08:00");
  assert.equal(rel.precision, "relative");
  assert.equal(rel.axisYear, 2023);
  assert.match(rel.note, /2024-06-01/);
  assert.equal(rel.raw, "去年");

  const relM = M.parseFuzzyWhen("去年5月", "2024-06-01T12:00:00+08:00");
  assert.equal(relM.axisYear, 2023);
  assert.equal(relM.month, 5);

  const cnRel = M.parseFuzzyWhen("三年前", "2024-06-01T12:00:00+08:00");
  assert.equal(cnRel.axisYear, 2021);

  const dayRel = M.parseFuzzyWhen("前天", "2026-12-20T08:00:00+08:00");
  assert.equal(dayRel.label, "≈ 2026-12-18");
  assert.equal(dayRel.precision, "relative");

  const span = M.parseFuzzyWhen("2018-2020", "2024-06-01T10:00:00+08:00");
  assert.equal(span.precision, "span");
  assert.equal(span.axisYear, null, "span must not get a single axis year");
  assert.equal(span.startYear, 2018);
  assert.equal(span.endYear, 2020);
  assert.equal(M.whenCategory(span), "range");

  const span2 = M.parseFuzzyWhen("2018-05-01 至 2020-06-01", "2024-06-01T10:00:00+08:00");
  assert.equal(span2.precision, "span");
  assert.equal(span2.startYear, 2018);
  assert.equal(span2.endYear, 2020);

  const stage = M.parseFuzzyWhen("小学时", "2024-06-01T10:00:00+08:00");
  assert.equal(stage.precision, "text");
  assert.equal(stage.axisYear, null);
  assert.equal(stage.raw, "小学时");
  assert.equal(M.whenCategory(stage), "stage");

  const blank = M.parseFuzzyWhen("", "2024-06-01T10:00:00+08:00");
  assert.equal(blank.precision, "blank");
  assert.equal(blank.axisYear, null);

  for (const bad of ["2023-02-30", "2023-13", "2023-05-"]) {
    const p = M.parseFuzzyWhen(bad, "2024-06-01T10:00:00+08:00");
    assert.equal(p.axisYear, null, `${bad} must not be forced to a year`);
    assert.equal(p.precision, "text");
  }

  const noRef = M.parseFuzzyWhen("去年", "not-a-date");
  assert.equal(noRef.axisYear, null, "relative time with unparseable created must not fall back to now");
});

test("模糊年份保留原始精度，不能借用保存月份或把年份尾数当成相对年", () => {
  const created = "2024-02-29T23:58:00-08:00";
  const years = [["约 2010 年前后", 2010], ["去年", 2023], ["三年前", 2021], ["10 年前", 2014]];
  const records = years.map(([when, year], i) => {
    const p = M.parseFuzzyWhen(when, created);
    assert.deepEqual([p.axisYear, p.month, p.day], [year, null, null], when);
    return makeRec({ id: String(i).padStart(16, "0"), kind: "经历", created, when });
  });
  for (const gran of ["month", "quarter", "year"]) {
    const heat = M.buildHeatmap(records, ["经历"], { basis: "when", gran });
    assert.equal(heat.colTotals.get("__undated") ?? 0, gran === "year" ? 0 : records.length);
  }
  const span = M.parseFuzzyWhen("去年到今年", created);
  assert.deepEqual([span.axisYear, span.startYear, span.endYear], [null, 2023, 2024]);
  assert.equal(M.parseFuzzyWhen("昨天", created).day, 28);
  assert.equal(M.parseFuzzyWhen("去年5月", created).month, 5);
});

test("relation index & evidence statuses match backend rules and exact versions", () => {
  assert.equal(F.all[k(U.j1)].review, true, "J1 cites old E1.1 -> review true");
  assert.equal(F.all[k(U.j3)].review, false, "J3 cites withdrawn Jw.1 which is still latest version -> review false");
  assert.equal(F.all[k(U.jw)].review, false, "withdrawn judgment never has review flag");

  const pJ1 = M.judgmentProfile(F.all[k(U.j1)], ctx);
  assert.equal(pJ1.lane, "review");
  assert.equal(pJ1.expStale, 1);
  assert.equal(pJ1.expCurrent, 0);
  assert.equal(pJ1.links[0].status, "待复核");
  assert.equal(pJ1.links[0].code, "stale");
  assert.equal(pJ1.links[0].latestKey, k(U.e1, 2));
  assert.equal(pJ1.links[0].color, M.WARN);

  const pJ2 = M.judgmentProfile(F.all[k(U.j2)], ctx);
  assert.equal(pJ2.lane, "confirmed");
  assert.equal(pJ2.expCurrent, 2);
  assert.ok(pJ2.links.every((l) => l.status === "原文当前版" && l.color === M.GOOD));

  const pJ3 = M.judgmentProfile(F.all[k(U.j3)], ctx);
  assert.equal(pJ3.review, false);
  assert.equal(pJ3.lane, "check", "withdrawn ref without r.review lands in 引用需检查");
  assert.equal(pJ3.withdrawnRefs, 1);
  const withdrawnLink = pJ3.links.find((l) => l.key === k(U.jw, 1));
  assert.equal(withdrawnLink.status, "已撤回");
  assert.equal(withdrawnLink.code, "withdrawn");
  assert.equal(withdrawnLink.color, M.BAD);

  const pJ4 = M.judgmentProfile(F.all[k(U.j4)], ctx);
  assert.equal(pJ4.lane, "check", "judgment without experience basis lands in check even if state is 已确认");
  assert.equal(pJ4.hasExpBasis, false);
  assert.equal(M.judgmentHasFlag(pJ4, "noExpBasis"), true);
  assert.equal(pJ4.links[0].status, "待复核");
  assert.equal(pJ4.links[0].code, "judgment_review", "upstream judgment J1 itself has review=true");

  const pJ5 = M.judgmentProfile(F.all[k(U.j5)], ctx);
  assert.equal(pJ5.review, false, "missing key is skipped by backend needs_review");
  assert.equal(pJ5.lane, "check");
  assert.equal(pJ5.missingRefs, 1);
  assert.equal(pJ5.nonExpRefs, 1);
  assert.equal(pJ5.hasExpBasis, true);

  const pJ6 = M.judgmentProfile(F.all[k(U.j6)], ctx);
  assert.equal(pJ6.lane, "pending");
  assert.equal(pJ6.expStale, 0);

  const pJw = M.judgmentProfile(F.all[k(U.jw)], ctx);
  assert.equal(pJw.lane, "withdrawn");

  const badFmt = ctx.evidenceLink(F.all[k(U.j2)], "not-a-valid-key");
  assert.equal(badFmt.status, "引用格式无效");
  assert.equal(badFmt.code, "bad_key");
  assert.equal(badFmt.color, M.BAD);
});

test("backlinks count latest records per uid without double counting, and preserve exact-version lookups", () => {
  const exactOld = ctx.exactBacklinks.get(k(U.e1, 1)).map((r) => r.key).sort();
  assert.deepEqual(exactOld, [k(U.a1, 1), k(U.j1, 1), k(U.jw, 1), k(U.p2, 1)].sort());
  const exactCur = ctx.exactBacklinks.get(k(U.e1, 2)).map((r) => r.key).sort();
  assert.deepEqual(exactCur, [k(U.j2, 1), k(U.j6, 1), k(U.proj, 1)].sort());

  const byUid = ctx.uidBacklinks.get(U.e1);
  const uniqueSrc = new Set(byUid.map((b) => b.src.key));
  assert.equal(uniqueSrc.size, byUid.length, "same latest record linking two versions is counted once per uid");
  assert.ok(byUid.some((b) => b.src.key === k(U.p2, 1) && b.citedKey === k(U.e1, 1) && b.staleCite === true));

  assert.ok(ctx.uidBacklinks.get(U.p1).some((b) => b.citedKey === k(U.p1, 1) && b.staleCite));
  assert.equal(ctx.generalLink(k(U.j2), k(U.e1, 2)).stale, false);
});

test("isRecordValid mirrors backend validate rules", () => {
  const kinds = F.book.kinds, states = F.book.states;
  assert.equal(M.isRecordValid(F.all[k(U.j2)], F.all, kinds, states), true);
  assert.equal(M.isRecordValid(F.all[k(U.j4)], F.all, kinds, states), false, "判断 without experience link is invalid");
  assert.equal(M.isRecordValid(F.all[k(U.j5)], F.all, kinds, states), false, "record with missing link is invalid");
  const selfLink = { ...F.all[k(U.j2)], links: [k(U.j2, 1)] };
  assert.equal(M.isRecordValid(selfLink, F.all, kinds, states), false);
  const stateOnExp = { ...F.all[k(U.e2)], state: "已确认" };
  assert.equal(M.isRecordValid(stateOnExp, F.all, kinds, states), false);
});

test("achievements link to experiences by exact version and surface old-version citations", () => {
  const amap = M.buildAchievementLinkMap(F.book.achievements, F.all);
  const latestE1 = F.all[k(U.e1, 2)];
  const rel = M.achievementsForExperience(latestE1, amap, ctx);
  const a1 = rel.find((x) => x.achievement.key === k(U.a1));
  assert.ok(a1, "A1 is related to E1 entity");
  assert.equal(a1.exact, false, "A1 cites E1.1 not current E1.2");
  assert.deepEqual(a1.otherVersions, [k(U.e1, 1)]);

  const oldE1 = F.all[k(U.e1, 1)];
  const relOld = M.achievementsForExperience(oldE1, amap, ctx);
  const a1Old = relOld.find((x) => x.achievement.key === k(U.a1));
  assert.equal(a1Old.exact, true, "querying the exact cited old version reports exact=true");

  const bookNoAch = { ...F.book, achievements: undefined };
  const list = M.listAchievements(bookNoAch);
  assert.equal(list.length, 2, "fallback finds both latest achievement records and excludes normal 项目");
});

test("heatmap is a disjoint, sum-preserving partition even with older folding and fuzzy when", () => {
  const sample = [];
  const kinds = ["经历", "人物", "判断"];
  const whens = ["2020-03-05", "2021-07", "约 2019 年", "2018-2020", "小学时", "", "去年", "2023-02-30", "2024年12月"];
  for (let i = 0; i < 240; i++) {
    const kind = kinds[i % kinds.length];
    const y = 2005 + (i % 20); // 2005..2024 > maxCols so older folding triggers
    sample.push(makeRec({
      id: i.toString(16).padStart(16, "0").slice(0, 16),
      kind,
      created: i % 97 === 0 ? "bad-date" : `${y}-${String((i % 12) + 1).padStart(2, "0")}-10T12:00:00+08:00`,
      when: whens[i % whens.length],
      state: kind === "判断" ? "待确认" : "",
      body: `第 ${i} 条虚构记录`,
    }));
  }
  for (const basis of ["created", "when"]) {
    for (const gran of ["month", "quarter", "year"]) {
      const hm = M.buildHeatmap(sample, kinds, { basis, gran, maxCols: 12 });
      assert.equal(hm.grandTotal, sample.length);
      const colSum = [...hm.colTotals.values()].reduce((a, b) => a + b, 0);
      assert.equal(colSum, sample.length, `colTotals sum preserved for ${basis}/${gran}`);
      let cellSum = 0;
      const seenKeys = new Set();
      for (const col of hm.cols) {
        for (const r of hm.colRecords.get(col.key) || []) {
          cellSum++;
          assert.ok(!seenKeys.has(r.key), `record ${r.key} must appear in exactly one column cell`);
          seenKeys.add(r.key);
        }
        for (const rk of hm.rowKinds) cellSum += 0;
      }
      assert.equal(cellSum, sample.length);
      assert.equal(seenKeys.size, sample.length);
      let matrixCells = 0;
      for (const rk of hm.rowKinds) {
        for (const col of hm.cols) matrixCells += hm.cells.get(`${rk}|${col.key}`)?.length ?? 0;
      }
      assert.equal(matrixCells, sample.length, "row x col matrix sum equals total");

      if (basis === "when") {
        const undatedList = hm.colRecords.get("__undated") ?? [];
        const undatedKeys = new Set(undatedList.map((r) => r.key));
        for (const r of sample) {
          const p = M.parseFuzzyWhen(r.when, r.created);
          if (p.axisYear === null) assert.ok(undatedKeys.has(r.key), `span/stage/blank ${p.raw} must land in undated, never a single year`);
          if (gran === "year" && p.axisYear !== null) assert.ok(!undatedKeys.has(r.key), "axisYear item must not be in undated on year granularity");
          if (gran !== "year" && p.month === null) assert.ok(undatedKeys.has(r.key), "month granularity only buckets explicit months");
        }
        const bdSum = hm.undatedBreakdown.reduce((s, b) => s + b.value, 0);
        assert.equal(bdSum, undatedList.length, "undated breakdown sums to undated column count");
      }
      if (hm.foldedOlder > 0) assert.ok(hm.cols.some((c) => c.key === "__older"), "folded older records get __older column");
    }
  }
});

test("recency lanes and columnHeight behave on boundaries", () => {
  const three = M.recencyLanes([10, 11, 12, 30, 31], 5, 3);
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) assert.notEqual(three[i], three[j], "touching dots stack into distinct lanes when capacity allows");
  const capped = M.recencyLanes([10, 11, 12], 5, 2);
  assert.ok(capped.every((l) => l >= 0 && l < 2), "lane indices stay capped so SVG height stays bounded");
  assert.equal(M.columnHeight(0, 10, 100), 0, "zero count draws zero height, never a fake stub");
  assert.ok(M.columnHeight(1, 100, 100) >= 4);
});

test("people graph: shared experiences via both directions, direct links, isolated people, version differences", () => {
  const pm = M.buildPeopleGraph(F.rows, ctx);
  assert.equal(pm.stats.totalPeople, 4);
  assert.equal(pm.stats.isolatedPeople, 1, "P4 has no links in or out and is isolated");
  assert.equal(pm.byUid.get(U.p1).key, k(U.p1, 2));

  const p1p2 = pm.edges.find((e) => (e.a === U.p1 && e.b === U.p2) || (e.a === U.p2 && e.b === U.p1));
  assert.ok(p1p2, "P1 and P2 are connected via shared E1 even though P2 cited old E1.1");
  assert.equal(p1p2.sharedExp, 1);

  const sh = M.sharedBetween(pm, U.p1, U.p2);
  assert.ok(sh.some((d) => d.uid === U.e1));
  const e1Shared = sh.find((d) => d.uid === U.e1);
  assert.equal(e1Shared.sameExactVersion, true, "both touch E1.2 through E1.2's current links");
  const p2Wit = e1Shared.fromB.witnesses.map((w) => w.direction).sort();
  assert.ok(p2Wit.includes("out") && p2Wit.includes("in"), "P2 both links to E1.1 (out) and is linked by E1.2 (in)");

  const p1p3 = pm.edges.find((e) => (e.a === U.p1 && e.b === U.p3) || (e.a === U.p3 && e.b === U.p1));
  assert.ok(p1p3 && p1p3.direct && p1p3.sharedExp === 0, "direct person-person link creates an edge with dashed/direct flag");

  // Pure cross-version witness difference: PA cites E1.1 in links, PB cites E1.2 in links, E does not link them.
  const idA = "eeeeeeeeeeeeeee1", idB = "eeeeeeeeeeeeeee2", idE = "fffffffffffff001";
  const recs = [
    makeRec({ id: idE, v: 1, body: "经历第一版" }),
    makeRec({ id: idE, v: 2, body: "经历第二版（当前）" }),
    makeRec({ id: idA, kind: "人物", links: [k(idE, 1)], body: "甲" }),
    makeRec({ id: idB, kind: "人物", links: [k(idE, 2)], body: "乙" }),
  ];
  const all = Object.fromEntries(recs.map((r) => [r.key, r]));
  const rows = [all[k(idE, 2)], all[k(idA, 1)], all[k(idB, 1)]];
  const c2 = M.buildRelationIndex(rows, all, F.book);
  const pm2 = M.buildPeopleGraph(rows, c2);
  const shared = M.sharedBetween(pm2, idA, idB);
  assert.equal(shared.length, 1);
  assert.equal(shared[0].sameExactVersion, false, "甲 cites v1 while 乙 cites v2 -> flagged as different versions");
  assert.ok(shared[0].fromA.citedNeighborKeys.has(k(idE, 1)));
});

test("lit neighborhood hops, layout determinism, CJK wrapping and non-overlapping labels", () => {
  const idA = "eeeeeeeeeeeee0a1", idB = "eeeeeeeeeeeee0b2", idC = "eeeeeeeeeeeee0c3", idE = "eeeeeeeeeeeee0d4";
  const recs = [
    makeRec({ id: idA, kind: "人物", links: [k(idB)], body: "甲" }),
    makeRec({ id: idB, kind: "人物", links: [k(idC)], body: "乙" }),
    makeRec({ id: idC, kind: "人物", body: "丙" }),
  ];
  const all = Object.fromEntries(recs.map((r) => [r.key, r]));
  const pm = M.buildPeopleGraph(recs, M.buildRelationIndex(recs, all, F.book));
  const adj = M.peopleAdjacency(pm);
  const one = M.litNeighborhood(adj, idA, 1);
  const two = M.litNeighborhood(adj, idA, 2);
  assert.deepEqual([...one].sort(), [idA, idB].sort());
  assert.deepEqual([...two].sort(), [idA, idB, idC].sort());
  assert.equal(M.litNeighborhood(adj, null, 1), null);

  const nodes = Array.from({ length: 28 }, (_, i) => ({ id: `n${i}`, degree: (i % 5) + 1 }));
  const edges = Array.from({ length: 30 }, (_, i) => ({ a: `n${i}`, b: `n${(i + 3) % 28}`, weight: (i % 4) + 1 }));
  const l1 = M.layoutPeopleNetwork(nodes, edges, { w: 760, h: 440 });
  const l2 = M.layoutPeopleNetwork(nodes, edges, { w: 760, h: 440 });
  assert.deepEqual([...l1.pos.entries()], [...l2.pos.entries()], "same graph and box always draws the same positions");
  for (const p of l1.pos.values()) {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
    assert.ok(p.x >= 0 && p.x <= 760 && p.y >= 0 && p.y <= 440);
  }

  const longCn = "这是一段非常非常长的人物名字或者关系代称描述用来验证在窄屏下仍然能够断行而不相互覆盖";
  const lines = M.wrapTitleLines(longCn, 12, 96);
  assert.ok(lines.length <= 2 && lines.length >= 1);
  for (const line of lines) assert.ok(M.estWidth(line, 12) <= 96 + 12, "wrapped line stays within width budget");

  const labelIds = nodes.map((n) => n.id);
  const titles = new Map(nodes.map((n) => [n.id, longCn + n.id]));
  const labels = M.placeNetworkLabels(l1, labelIds, (id) => titles.get(id), { maxLabels: 24, mustDrawIds: new Set(["n0"]), narrow: false });
  assert.ok(labels.some((l) => l.key === "n0"), "focused label is always drawn");
  const rectOf = (l) => {
    const w = Math.max(...l.lines.map((s) => M.estWidth(s, l.size)));
    const x0 = l.anchor === "start" ? l.x : l.anchor === "end" ? l.x - w : l.x - w / 2;
    return [x0 - 4, l.y - l.size * 0.9, x0 + w + 4, l.y - l.size * 0.9 + l.lines.length * l.size * 1.25 + 3];
  };
  const rects = labels.map(rectOf);
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j];
      const overlap = a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
      assert.ok(!overlap, `labels ${labels[i].key} and ${labels[j].key} must not overlap`);
    }
  }
});

test("judgment filters reconcile exactly with lane, age, matrix, experience-citation and chain counts", () => {
  const jAll = F.rows.filter((r) => r.kind === "判断");
  const profs = jAll.map((r) => M.judgmentProfile(r, ctx));
  const active = profs.filter((p) => p.lane !== "withdrawn");
  const now = Date.parse("2026-12-29T00:00:00Z");

  const laneSum = M.JUDGMENT_LANES.filter((l) => l.key !== "withdrawn").reduce((s, l) =>
    s + profs.filter((p) => M.matchBoardFilter(p, { kind: "lane", lane: l.key }, now)).length, 0);
  assert.equal(laneSum, active.length, "non-withdrawn lane filters partition active judgments without overlap");
  for (const l of ["review", "check", "pending", "confirmed"]) {
    const expected = l === "review" ? 1 : l === "check" ? 3 : l === "pending" ? 1 : 1;
    assert.equal(active.filter((p) => M.matchBoardFilter(p, { kind: "lane", lane: l }, now)).length, expected, `lane ${l} expected count`);
  }

  for (const part of M.createdAgeParts(active.map((p) => p.record), now)) {
    const matched = profs.filter((p) => M.matchBoardFilter(p, { kind: "age", bucket: part.key }, now)).length;
    assert.equal(matched, part.value, `age bucket ${part.key} matches Column bar count`);
  }

  for (const s of M.experienceCitationStats(jAll, ctx)) {
    assert.equal(profs.filter((p) => M.matchBoardFilter(p, { kind: "exp", uid: s.uid }, now)).length, s.activeCitations);
    assert.equal(profs.filter((p) => M.matchBoardFilter(p, { kind: "exp", uid: s.uid, mode: "current" }, now)).length, s.currentVersionCitations);
    assert.equal(profs.filter((p) => M.matchBoardFilter(p, { kind: "exp", uid: s.uid, mode: "stale" }, now)).length, s.staleInvolvedCitations);
  }

  for (const st of F.book.states) {
    for (const f of M.JUDGMENT_FLAGS) {
      const expected = profs.filter((p) => p.state === st && M.judgmentHasFlag(p, f.key)).length;
      assert.equal(profs.filter((p) => M.matchBoardFilter(p, { kind: "matrix", state: st, flag: f.key }, now)).length, expected);
    }
  }
});


// ────────── SSR smoke, HTML hygiene and bounded-DOM tests ──────────

function assertHtmlHealthy(html, label) {
  assert.ok(typeof html === "string" && html.length > 0, `${label} produced HTML`);
  assert.ok(!html.includes("NaN"), `${label} must not render NaN`);
  assert.ok(!html.includes(">undefined<"), `${label} must not render bare undefined`);

  const voidTags = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
  const blockInsideP = new Set(["div", "p", "article", "section", "ul", "ol", "li", "table", "h1", "h2", "h3", "h4", "h5", "h6", "fieldset"]);
  const stack = [];
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  let m;
  while ((m = tagRe.exec(html)) !== null) {
    const closing = m[1] === "/";
    const name = m[2].toLowerCase();
    const attrs = m[3] || "";
    const selfClose = /\/\s*$/.test(attrs) || voidTags.has(name);
    if (closing) {
      const idx = stack.lastIndexOf(name);
      if (idx >= 0) stack.length = idx;
      continue;
    }
    if (name === "button") {
      assert.ok(!stack.includes("button"), `${label}: nested <button> is invalid HTML`);
      assert.match(attrs, /\btype="button"/, `${label}: <button> should specify type="button"`);
    }
    if (blockInsideP.has(name)) assert.ok(!stack.includes("p"), `${label}: <${name}> inside <p> is invalid HTML`);
    if (!selfClose) stack.push(name);
  }
}

function ssr(props) {
  const warnings = [];
  const origError = console.error;
  console.error = (...args) => { warnings.push(args.map(String).join(" ")); };
  let html = "";
  try {
    html = renderToStaticMarkup(react.createElement(ArchiveViews, props));
  } finally {
    console.error = origError;
  }
  assert.deepEqual(warnings, [], `React console.error warnings during SSR: ${warnings.join(" | ")}`);
  return html;
}

function baseProps(overrides = {}) {
  return {
    filter: "全部", matches: F.rows, rows: F.rows, all: F.all, book: F.book,
    select: () => {}, edit: () => {},
    ...overrides,
  };
}

test("ArchiveViews renders all four tabs cleanly with expected landmarks and fuzzy/version details", () => {
  const landmarks = {
    全部: ["全库热力与趋势分布", "全库构成与时间跨度", "历史旧版本", "时间精度与版本留存"],
    经历: ["经历时间轴", "成果引用与核对状态", "小学时", "原话", "关联成果"],
    人物: ["人物关系星图", "人物关系检查器", "共同经历最多的人物组合", "孤立人物"],
    判断: ["判断复核看板", "引用需检查", "状态 × 依据特征", "判断间引用（推断链）", "经历证据被引排行", "已撤回判断"],
  };
  for (const [filter, marks] of Object.entries(landmarks)) {
    const html = ssr(baseProps({ filter }));
    assertHtmlHealthy(html, filter);
    for (const mark of marks) assert.ok(html.includes(mark), `${filter} HTML contains ${mark}`);
  }

  const expHtml = ssr(baseProps({ filter: "经历" }));
  assert.ok(expHtml.includes("成果引旧版"), "timeline shows achievements citing older versions");
  assert.ok(expHtml.includes("≈ 2023 年"), "「去年」relative to 2024-08 save date renders approx 2023");

  const jHtml = ssr(baseProps({ filter: "判断" }));
  assert.ok(jHtml.includes("缺经历依据"), "kanban surfaces judgments without experience basis");
  assert.ok(jHtml.includes("引撤回"), "kanban surfaces citations to withdrawn judgments");

  // Search narrowing & search-empty
  for (const filter of Object.keys(landmarks)) {
    const scopedKind = filter === "全部" ? null : filter;
    const pool = scopedKind ? F.rows.filter((r) => r.kind === scopedKind) : F.rows;
    const half = pool.filter((_, i) => i % 2 === 0);
    const narrowed = ssr(baseProps({ filter, matches: half }));
    assertHtmlHealthy(narrowed, filter + "-narrowed");
    assert.ok(narrowed.includes("搜索筛选中"), `${filter} shows search-scope notice when matches < rows`);

    const emptyMatch = ssr(baseProps({ filter, matches: [] }));
    assertHtmlHealthy(emptyMatch, filter + "-empty-matches");
    assert.ok(emptyMatch.includes("搜索"), `${filter} gives search guidance when no matches`);
  }
});

test("ArchiveViews handles truly empty archive, missing book.achievements and long Chinese text", () => {
  const emptyBook = { ...F.book, records: [], latest: [], selected: null, achievements: [] };
  const ctas = { 全部: "写一条新记录", 经历: "写下第一段经历", 人物: "记录第一位人物", 判断: "写一条判断" };
  for (const [filter, cta] of Object.entries(ctas)) {
    const html = ssr(baseProps({ filter, matches: [], rows: [], all: {}, book: emptyBook }));
    assertHtmlHealthy(html, filter + "-empty-archive");
    assert.ok(html.includes(cta), `${filter} empty state offers actionable CTA ${cta}`);
  }

  // book.achievements omitted exercises fallback discovery path
  const bookNoAch = { ...F.book, achievements: undefined };
  assertHtmlHealthy(ssr(baseProps({ filter: "经历", book: bookNoAch })), "经历 without book.achievements");

  const longCn = "那是一段发生在南方小城旧巷子里关于成长与选择的漫长记忆，细节很多但年份已经模糊";
  const longBody = longCn.repeat(40) + "\n" + "第二行细节".repeat(300);
  const longRecords = [
    makeRec({ id: "1234567890abcdef", kind: "经历", when: longCn.repeat(2), created: "2025-01-01T08:00:00+08:00", body: longBody }),
    makeRec({ id: "1234567890abcdee", kind: "人物", when: "小时候", created: "2025-01-02T08:00:00+08:00", body: longCn.repeat(30) }),
    makeRec({ id: "1234567890abcded", kind: "判断", state: "待确认", when: "约 2010 年前后", created: "2025-01-03T08:00:00+08:00", links: ["1234567890abcdef.1"], body: longBody }),
  ];
  const lAll = Object.fromEntries(longRecords.map((r) => [r.key, r]));
  const lBook = { ...emptyBook, records: longRecords, latest: longRecords.map((r) => r.key), achievements: [] };
  for (const filter of ["全部", "经历", "人物", "判断"]) {
    assertHtmlHealthy(ssr(baseProps({ filter, matches: longRecords, rows: longRecords, all: lAll, book: lBook })), filter + "-long-chinese");
  }
});

test("long lists keep DOM bounded and render fast (3000 fictional latest records)", () => {
  const big = [];
  const bigAll = {};

  for (let i = 0; i < 3000; i++) {
    const id = (i + 1).toString(16).padStart(16, "0");
    const kind = i < 2000 ? "经历" : i < 2600 ? "人物" : "判断";
    const links = [];
    if (kind === "经历" && i % 5 === 0) links.push(k(((2000 + (i % 600)) + 1).toString(16).padStart(16, "0")), 1);
    if (kind === "判断" && i % 2 === 0) links.push(k(((i % 2000) + 1).toString(16).padStart(16, "0")), 1);
    const state = kind === "判断" ? (i % 4 === 0 ? "已确认" : i % 6 === 0 ? "已撤回" : "待确认") : "";
    const r = makeRec({ id, kind, state, links, when: i % 3 === 0 ? "小学时" : `${2000 + (i % 25)} 年`, created: `202${i % 6}-0${(i % 9) + 1}-15T10:00:00+08:00`, body: `虚构长列表记录 ${i}\n详情文本` });
    big.push(r);
    bigAll[r.key] = r;
  }
  // Set realistic review flags
  const latestByUid = new Map(big.map((r) => [r.uid, r]));
  for (const r of big) if (r.kind === "判断") r.review = r.state !== "已撤回" && r.links.some((key) => bigAll[key] && latestByUid.get(bigAll[key].uid)?.key !== key);
  const bigBook = { ...F.book, records: big, latest: big.map((r) => r.key), achievements: [] };

  for (const filter of ["全部", "经历", "人物", "判断"]) {
    const t0 = performance.now();
    const html = ssr(baseProps({ filter, matches: big, rows: big, all: bigAll, book: bigBook }));
    const dt = performance.now() - t0;
    assertHtmlHealthy(html, `${filter}-3000`);
    assert.ok(dt < 4000, `${filter} 3000-record render took ${dt.toFixed(0)}ms (should stay well below 4s)`);
    const btnCount = (html.match(/<button\b/g) || []).length;
    assert.ok(btnCount < 1500, `${filter} rendered ${btnCount} buttons for 3000 records — should be bounded`);
    if (filter === "经历") {
      const articles = (html.match(/<article\b/g) || []).length;
      assert.ok(articles < 160, `timeline rendered ${articles} cards on initial paint (bounded by open-budget and group pager)`);
    }
    if (filter === "判断") {
      const articles = (html.match(/<article\b/g) || []).length;
      assert.ok(articles <= 40, `kanban rendered ${articles} cards at once (4 lanes x 8 page size = at most 32)`);
    }
    if (filter === "人物") {
      const nodeBtns = (html.match(/role="button"/g) || []).length;
      assert.ok(nodeBtns <= 160, `people graph rendered ${nodeBtns} SVG nodes (capped around MAX_GRAPH_NODES)`);
    }
    console.log(`    [perf] ${filter} 3000条渲染 ${dt.toFixed(1)}ms, buttons=${btnCount}, htmlKB=${(html.length / 1024).toFixed(0)}`);
  }
});
