import {after, test} from "node:test"
import assert from "node:assert/strict"
import {createRequire} from "node:module"
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs"
import {tmpdir} from "node:os"
import {dirname, join} from "node:path"
import {fileURLToPath} from "node:url"

const require = createRequire(import.meta.url)
const esbuild = require("esbuild")
const uiDir = dirname(fileURLToPath(import.meta.url))
const temp = mkdtempSync(join(tmpdir(), "mylifeos-shell-test-"))
const outfile = join(temp, "modules.cjs")
esbuild.buildSync({
  stdin: {
    contents: `
      export * from "./ThemePicker.tsx"
      export * from "./shellNav.tsx"
      export {buildPaletteResults} from "./CommandPalette.tsx"
    `,
    resolveDir: uiDir,
    loader: "tsx",
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile,
  logLevel: "silent",
})
const mod = require(outfile)
after(() => rmSync(temp, {recursive: true, force: true}))

const {THEMES, readChoice, balancedColumns, lastRowSpan, stepInGrid,
  searchLatest, versionsOf, fuzzyScore, recordMatchScore, buildPaletteResults, headingOf} = mod

const fakeRecord = (over) => ({
  uid: "u1", version: 1, kind: "经历", created: "2026-12-20T09:30:00",
  when: "2026年冬", state: "", links: [], body: "虚构标题\n虚构正文", key: "E1-1", review: false, ...over,
})

// WCAG contrast helpers for verifying the CSS token derivations below.
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
const channel = c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
const luminance = c => c.map(channel).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0)
const ratio = (a, b) => {
  const pair = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (pair[0] + 0.05) / (pair[1] + 0.05)
}
const mix = (a, b, weightA) => a.map((v, i) => v * weightA + b[i] * (1 - weightA))

test("26 themes × 2 modes are embedded verbatim from the palette catalog", () => {
  assert.equal(THEMES.length, 26)
  assert.equal(new Set(THEMES.map(t => t.id)).size, 26)
  const css = readFileSync(join(uiDir, "style.css"), "utf8")
  assert.ok(!css.includes("__THEMES_"))
  for (const t of THEMES) {
    for (const mode of ["dark", "light"]) {
      const selector = mode === "dark" && t.id === "halo"
        ? ":root," + "\n" + 'html[data-theme="halo"][data-mode="dark"]'
        : `html[data-theme="${t.id}"][data-mode="${mode}"]`
      assert.ok(css.includes(selector), `missing selector ${t.id} ${mode}`)
      const escapedId = t.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
      const re = new RegExp(`html\\[data-theme="${escapedId}"\\]\\[data-mode="${mode}"\\]\\s*\\{([^}]+)\\}`)
      const match = css.match(re)
      assert.ok(match, `missing block ${t.id} ${mode}`)
      const block = match[1]
      const p = t[mode]
      for (const key of ["abyss", "midnight", "navy", "lapis", "lead", "slate", "pewter", "ash", "bone", "halo", "hand", "flare", "warn", "glow"]) {
        assert.ok(block.includes(`--${key}: ${p[key]};`), `${t.id} ${mode} ${key} palette mismatch`)
      }
      p.series.forEach((color, i) => assert.ok(block.includes(`--series-${i + 1}: ${color};`), `${t.id} series-${i + 1}`))
    }
  }
})

test("theme choice validation falls back safely and grid helpers match layout", () => {
  assert.deepEqual(readChoice(null), {theme: "halo", mode: "dark"})
  assert.deepEqual(readChoice("{bad"), {theme: "halo", mode: "dark"})
  assert.deepEqual(readChoice(JSON.stringify({theme: "missing", mode: "light"})), {theme: "halo", mode: "light"})
  assert.deepEqual(readChoice(JSON.stringify({theme: "nord", mode: "sepia"})), {theme: "nord", mode: "dark"})
  assert.deepEqual(readChoice(JSON.stringify({theme: "flexoki", mode: "light"})), {theme: "flexoki", mode: "light"})

  assert.equal(balancedColumns(9, 4), 3)
  assert.equal(balancedColumns(8, 4), 4)
  assert.equal(balancedColumns(9, 2), 2)
  assert.equal(lastRowSpan(9, 2), 2)
  assert.equal(lastRowSpan(8, 3), 1)
  const boxes = [
    {x: 0, y: 0, w: 100, h: 50}, {x: 110, y: 0, w: 100, h: 50},
    {x: 0, y: 60, w: 100, h: 50}, {x: 110, y: 60, w: 100, h: 50},
  ]
  assert.equal(stepInGrid(boxes, 0, "right"), 1)
  assert.equal(stepInGrid(boxes, 1, "down"), 3)
  assert.equal(stepInGrid(boxes, 3, "left"), 2)
  assert.equal(stepInGrid(boxes, 2, "up"), 0)
  assert.equal(stepInGrid([], 0, "down"), -1)
})

test("theme picker card descriptions are concise Chinese and theme names stay unchanged", () => {
  assert.equal(THEMES.length, 26)
  for (const t of THEMES) {
    assert.ok(/[\u4e00-\u9fff]/.test(t.blurb), `missing Chinese blurb for ${t.id}`)
    assert.ok(t.blurb.length <= 22, `blurb too long for card: ${t.id} (${t.blurb.length})`)
    assert.ok(!/[a-z]{4,}\s+[a-z]{4,}/i.test(t.blurb), `blurb still contains English prose: ${t.id} -> ${t.blurb}`)
  }
  assert.ok(THEMES.some(t => t.name === "Synthwave '84") && THEMES.some(t => t.name === "Tokyo Night"))
})

test("all 52 themes keep derived small text, badges and primary actions >= 4.5:1", () => {
  const roles = ["hand", "flare", "warn", "glow"]
  for (const t of THEMES) {
    for (const mode of ["dark", "light"]) {
      const p = t[mode]
      const A = rgb(p.abyss), M = rgb(p.midnight), H = rgb(p.halo)
      const surfaces = mode === "light"
        ? [A, M, mix(A, M, 0.62), mix(rgb(p.navy), A, 0.7), mix(rgb(p.lapis), A, 0.5)]
        : [A, M, mix(rgb(p.navy), A, 0.42), mix(mix(rgb(p.navy), A, 0.42), M, 0.55), mix(rgb(p.lapis), A, 0.5)]
      const ink3 = mode === "light" ? rgb(p.ash) : mix(rgb(p.pewter), rgb(p.ash), 0.1)
      const alarm = mode === "light" ? mix(rgb(p.flare), H, 0.65) : mix(rgb(p.flare), H, 0.5)
      const warn = mode === "light" ? mix(rgb(p.warn), H, 0.65) : mix(rgb(p.warn), H, 0.5)
      const link = mix(rgb(p.glow), H, 0.5)
      for (const bg of surfaces) {
        for (const [name, color] of [["ash", rgb(p.ash)], ["halo", H], ["ink-3", ink3], ["alarm", alarm], ["warn", warn], ["link", link], ...p.series.map((c, i) => [`kind-ink-${i + 1}`, mix(rgb(c), H, 0.4)])]) {
          const value = ratio(color, bg)
          assert.ok(value >= 4.5, `${t.id} ${mode} ${name} contrast ${value.toFixed(2)}`)
        }
        const focus = ratio(rgb(p.hand), bg)
        assert.ok(focus >= 3, `${t.id} ${mode} focus ring ${focus.toFixed(2)}`)
      }
      assert.ok(ratio(A, rgb(p.hand)) >= 4.5, `${t.id} ${mode} primary action`)
      for (const c of [p.hand, p.flare, p.warn, p.glow, ...p.series, ...roles.map(r => p[r])]) {
        for (const base of [A, M]) {
          const capBg = mix(rgb(c), base, 0.14)
          const text = mix(rgb(c), H, 0.5)
          assert.ok(ratio(text, capBg) >= 4.5, `${t.id} ${mode} capsule ${c} ${ratio(text, capBg).toFixed(2)}`)
        }
      }
    }
  }
})

test("local filter searches latest records while precise jump keeps historical versions", () => {
  const v1 = fakeRecord({key: "E1-1", version: 1, body: "旧版项目复盘\n细节", created: "2026-12-19T10:00:00"})
  const v2 = fakeRecord({key: "E1-2", version: 2, body: "新版项目复盘\n协作与结果", links: [v1.key], created: "2026-12-21T10:00:00"})
  const person = fakeRecord({uid: "u2", kind: "人物", key: "P2-1", body: "一位合作者", state: "已确认"})
  const judgement = fakeRecord({uid: "u3", kind: "判断", key: "J3-1", body: "需要复核的判断", review: true, state: "待确认"})
  const rows = [v2, person, judgement]
  const all = {[v1.key]: v1, [v2.key]: v2, [person.key]: person, [judgement.key]: judgement}

  assert.deepEqual(searchLatest(rows, "经历", "项目").map(r => r.key), [v2.key])
  assert.deepEqual(searchLatest(rows, "经历", "项目 2026年冬").map(r => r.key), [v2.key])
  assert.deepEqual(searchLatest(rows, "经历", "合作者"), [])
  assert.deepEqual(searchLatest(rows, "全部", "待复核").map(r => r.key), [judgement.key])
  assert.deepEqual(versionsOf(v2, all).map(r => r.key), [v2.key, v1.key])
  assert.equal(all[v1.key].body, v1.body)
  assert.equal(versionsOf(undefined, all).length, 0)
})

test("global palette ranks pages, exact old keys and bodies offline", () => {
  assert.ok(fuzzyScore("经历", "经历") > fuzzyScore("经", "经历"))
  assert.equal(fuzzyScore("xyz", "经历"), 0)

  const v1 = fakeRecord({key: "E100-1", version: 1, body: "第一次虚构记录"})
  const v2 = fakeRecord({key: "E100-2", version: 2, body: "第二次虚构记录 流星雨"})
  const project = fakeRecord({uid: "u9", kind: "项目", key: "PRJ9-1", body: "离线工具项目"})
  const records = [v1, v2, project]
  const book = {
    folder: "D:/fake-vault", kinds: ["经历", "项目"], states: [], records,
    latest: [v2.key, project.key], selected: null, achievements: [],
  }
  assert.equal(recordMatchScore(v1, v1.key), 160)
  assert.ok(recordMatchScore(v1, v1.key) > recordMatchScore(v2, v1.key))

  const emptyQuery = buildPaletteResults("", book)
  assert.ok(emptyQuery.some(r => r.kind === "tab" && r.tab === "全部"))
  assert.ok(emptyQuery.some(r => r.kind === "tab" && r.tab === "成果"))
  assert.ok(emptyQuery.some(r => r.kind === "record" && r.record.key === v2.key))
  assert.ok(!emptyQuery.some(r => r.kind === "record" && r.record.key === v1.key), "empty recents only show latest")

  const exactOld = buildPaletteResults(v1.key, book)
  assert.equal(exactOld.find(r => r.kind === "record")?.record.key, v1.key)
  assert.equal(exactOld.find(r => r.kind === "record")?.oldVersion, true)

  const byBody = buildPaletteResults("流星雨", book)
  assert.ok(byBody.some(r => r.kind === "record" && r.record.key === v2.key))
  assert.equal(buildPaletteResults("完全不存在zzz", book).length, 0)
  assert.ok(buildPaletteResults("", null).some(r => r.action === "choose"))
  assert.ok(!buildPaletteResults("", null).some(r => r.kind === "tab"))
})

test("main shell obeys integration contract and leaves CSP unchanged", () => {
  const main = readFileSync(join(uiDir, "main.tsx"), "utf8")
  assert.ok(main.includes('import {Today} from "./today"'))
  assert.ok(!main.includes("function Today("))
  assert.ok(main.includes('import {ArchiveViews} from "./archiveViews"'))
  assert.ok(main.includes('import {WorkViews} from "./workViews"'))
  assert.ok(main.includes("PageHeader") && main.includes("<ArchiveViews") && main.includes("<WorkViews"))
  assert.ok(!readFileSync(join(uiDir, "style.css"), "utf8").includes("*, *::before, *::after { border-color"), "base border color must stay inside @layer base")
  const html = readFileSync(join(uiDir, "index.html"), "utf8")
  assert.ok(html.includes(`content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src data:; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'"`))
  const haloCss = readFileSync(join(uiDir, "pulse/halo.css"), "utf8")
  assert.ok(haloCss.includes("--alarm-ink: color-mix(in srgb, var(--flare) 50%, var(--halo));"))
  assert.ok(haloCss.includes("--alarm-ink: color-mix(in srgb, var(--flare) 65%, var(--halo));"))
  assert.ok(haloCss.includes("--warn-ink: color-mix(in srgb, var(--warn) 65%, var(--halo));"))
  assert.ok(haloCss.includes("--ink-3: color-mix(in srgb, var(--pewter) 10%, var(--ash));"))
})

test("headingOf 对严格行动记录显示本人填写的重点，其他记录保持首行", () => {
  const actionBody = "【MyLifeOS 今日行动 v1】\n- 重点：改好简历\n- 下一步：写第一条经历\n- 状态：进行中\n- 回看："
  assert.equal(headingOf(fakeRecord({ kind: "项目", body: actionBody })), "改好简历")
  assert.equal(headingOf(fakeRecord({ kind: "项目", body: "普通项目第一行\n" + actionBody })), "普通项目第一行")
  assert.equal(headingOf(fakeRecord({ kind: "经历", body: actionBody })), "【MyLifeOS 今日行动 v1】")
  assert.equal(headingOf(fakeRecord({ kind: "项目", body: "【MyLifeOS 今日行动 v1】\n- 重点：缺字段" })), "【MyLifeOS 今日行动 v1】")
})

test("Today 首页渲染：单一输入、空提醒隐藏、真实待复核可达、统计折叠", () => {
  const todayOutfile = join(temp, "today.cjs")
  esbuild.buildSync({
    stdin: {
      contents: `
        export {createElement} from "react"
        export {renderToStaticMarkup} from "react-dom/server"
        export {Today} from "./today.tsx"
        export {newActionSeed, actionSeedClearsComposer} from "./todayActions.tsx"
      `,
      resolveDir: uiDir,
      loader: "tsx",
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    jsx: "automatic",
    outfile: todayOutfile,
    logLevel: "silent",
  })
  const hadWindow = "window" in globalThis
  const previousWindow = globalThis.window
  if (!hadWindow) globalThis.window = { addEventListener() {}, removeEventListener() {} }
  let todayModule
  try { todayModule = require(todayOutfile) }
  finally {
    if (!hadWindow) delete globalThis.window
    else globalThis.window = previousWindow
  }
  const { createElement, renderToStaticMarkup, Today, newActionSeed, actionSeedClearsComposer } = todayModule
  const localIso = (y, m, d, h, min = 0) => new Date(y, m - 1, d, h, min, 0, 0).toISOString()
  const record = (o = {}) => ({
    uid: o.uid || "u1", version: o.version ?? 1, kind: o.kind || "经历",
    created: o.created || localIso(2026, 12, 30, 9, 0), when: o.when || "",
    state: o.state || "", links: o.links || [], body: o.body || "虚构正文",
    key: o.key || `${o.uid || "u1"}.${o.version ?? 1}`, review: o.review || false,
  })
  const actionBody = (focus, next, status, review = "") =>
    `【MyLifeOS 今日行动 v1】\n- 重点：${focus}\n- 下一步：${next}\n- 状态：${status}\n- 回看：${review}`
  const props = (rows, allRecords = rows) => {
    const all = Object.fromEntries(allRecords.map(r => [r.key, r]))
    return {
      now: new Date(2026, 11, 30, 10, 0),
      rows,
      parts: [],
      edit() {}, view() {}, select() {},
      save: async () => ({ ok: true, key: null }),
      book: {
        folder: "D:/虚构/首页测试", kinds: ["经历", "求职", "项目", "判断", "目标"],
        states: [], records: allRecords, latest: rows.map(r => r.key), selected: null, achievements: [],
      },
      all,
    }
  }

  const empty = renderToStaticMarkup(createElement(Today, props([])))
  assert.ok(empty.includes('data-today-composer'))
  assert.ok(empty.includes('id="today-composer-input"'))
  assert.ok(empty.includes('加入今日'))
  assert.ok(empty.includes('记一句经历'))
  assert.ok(empty.includes('data-ai-planner'))
  assert.ok(empty.includes('data-ai-settings'))
  assert.ok(empty.includes('AI 帮我想第一步'))
  assert.ok(empty.includes('AI 设置'))
  const actionRow = empty.match(/<div class="today-composer-actions"[^>]*>([\s\S]*?)<\/div>/)?.[1] || ""
  for (const label of ["AI 帮我想第一步", "AI 设置", "加入今日", "记一句经历"]) assert.ok(actionRow.includes(label), `操作行缺少 ${label}`)
  assert.ok(actionRow.includes('data-today-add') && actionRow.includes('data-today-experience'))
  assert.ok(actionRow.includes('title="回车加入今日，Shift+回车换行"'), "快捷键提示改为图标 title")
  assert.ok(!empty.includes('<form'), "首页输入区不包 form，避免与 AI 弹层嵌套")
  const heroCopy = empty.match(/<div class="today-hero-copy">([\s\S]*?)<\/div>/)?.[1] || ""
  assert.ok(!heroCopy.includes('<p'), "首页不再重复副标题")
  assert.ok(!empty.includes('data-today-actions'))
  assert.ok(!empty.includes('data-today-recent'))
  assert.ok(!empty.includes('data-today-notes'))
  assert.ok(!empty.includes('today-review-trigger'))

  const experience = record({ uid: "e1", key: "e1.1", created: localIso(2026, 12, 30, 9, 20), body: "和同事对齐首页评审\n先做离线流程" })
  const job = record({ uid: "j1", key: "j1.1", kind: "求职", created: localIso(2026, 12, 29, 16, 40), body: "投递产品经理岗位" })
  const active = record({
    uid: "a1", key: "a1.1", kind: "项目", created: localIso(2026, 12, 30, 9, 45), links: ["j1.1", "e1.1"],
    body: actionBody("把求职材料改到能投出去", "改完第一条项目经历", "进行中"),
  })
  const activeHtml = renderToStaticMarkup(createElement(Today, props([experience, job, active])))
  assert.ok(activeHtml.includes('今天先推进这一件'))
  assert.ok(activeHtml.includes('完成并回看'))
  assert.ok(activeHtml.includes('接着做'))
  assert.ok(activeHtml.includes('j1.1') && activeHtml.includes('e1.1'), "行动展示精确版本依据")
  assert.ok(activeHtml.includes('统计与旧活动'))
  const statsTag = activeHtml.match(/<details[^>]*data-today-notes[^>]*>/)?.[0] || ""
  assert.ok(statsTag.includes("today-more"), "统计与旧活动入口存在")
  assert.ok(!/\sopen(?:=|\s|>)/.test(statsTag), "统计与旧活动默认折叠")
  assert.ok(!activeHtml.includes('today-review-trigger'), "无真实待复核时不显示入口")
  assert.ok(!activeHtml.includes('data-section="stale"'), "空长期提醒不渲染")
  assert.ok(!activeHtml.includes('<form'))

  const historicalDone = record({
    uid: "a2", key: "a2.1", kind: "项目", created: localIso(2026, 12, 29, 9, 0),
    body: actionBody("整理旧作品集", "补两张图", "已完成", "已经补完两张图"),
  })
  const doneHtml = renderToStaticMarkup(createElement(Today, props([experience, historicalDone])))
  assert.ok(doneHtml.includes('没有进行中的行动'))
  assert.ok(!doneHtml.includes('今天的行动已完成'), "历史已完成不能冒充今天已完成")
  assert.ok(doneHtml.includes('继续下一步'))

  const resume = record({
    uid: "r1", key: "r1.1", kind: "求职", created: localIso(2026, 12, 30, 9, 30),
    body: "【MyLifeOS 简历草稿 v1】\n- 简历标题：产品简历\n- 目标岗位：产品经理\n- 来源岗位：0123456789abcdef.1\n- 要求：推动落地\n- 条目：完成流程梳理\n- 备注：内部私人备注不可发送\n- 核对：已核对\n- 依据：0123456789abcdef.1",
  })
  const structuredHtml = renderToStaticMarkup(createElement(Today, props([experience, resume])))
  assert.ok(!structuredHtml.includes('内部私人备注'), "简历内部备注不进入首页续做")
  assert.ok(!structuredHtml.includes('0123456789abcdef.1'), "结构化关联编号不进入首页续做")
  assert.ok(actionSeedClearsComposer(newActionSeed({ focus: "来自输入", fromComposer: true })))
  assert.ok(!actionSeedClearsComposer(newActionSeed({ focus: "编辑其他行动" })))

  const oldExperience = record({ uid: "e2", version: 1, key: "e2.1", created: localIso(2026, 12, 28, 9, 0), body: "旧版经历" })
  const newExperience = record({ uid: "e2", version: 2, key: "e2.2", created: localIso(2026, 12, 30, 9, 0), body: "新版经历" })
  const staleJudgment = record({
    uid: "j2", key: "j2.1", kind: "判断", created: localIso(2026, 12, 29, 9, 0),
    state: "已确认", review: true, links: ["e2.1"], body: "我适合做流程产品",
  })
  const reviewHtml = renderToStaticMarkup(createElement(Today, props([newExperience, staleJudgment], [oldExperience, newExperience, staleJudgment])))
  assert.ok(reviewHtml.includes('today-review-trigger'))
  assert.ok(reviewHtml.includes('aria-controls="today-review-panel"'))
  assert.ok(reviewHtml.includes('待处理 1'))

  const staleGoal = record({ uid: "g1", key: "g1.1", kind: "目标", created: localIso(2026, 12, 10, 9, 0), body: "保持每周两次运动" })
  const staleHtml = renderToStaticMarkup(createElement(Today, props([staleGoal, experience])))
  assert.ok(staleHtml.includes('data-section="stale"'))
  assert.ok(staleHtml.includes('长期未更新提醒'))
  assert.ok(/<details[^>]*data-today-notes[^>]*>/.test(staleHtml))
})


test("加密档案首页、切换菜单与快捷菜单入口一致且明确标示明文/加密", () => {
  const vaultOutfile = join(temp, "vault-entries.cjs")
  esbuild.buildSync({
    stdin: {
      contents: `
        export {createElement} from "react"
        export {renderToStaticMarkup} from "react-dom/server"
        export {ArchiveLanding, ArchiveSwitch, ArchiveMenuPanel, ARCHIVE_ENTRY_ITEMS} from "./vaultEntries.tsx"
        export {buildPaletteResults} from "./CommandPalette.tsx"
      `,
      resolveDir: uiDir,
      loader: "tsx",
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    jsx: "automatic",
    outfile: vaultOutfile,
    logLevel: "silent",
  })
  const {createElement: h, renderToStaticMarkup, ArchiveLanding, ArchiveSwitch, ArchiveMenuPanel, ARCHIVE_ENTRY_ITEMS, buildPaletteResults} = require(vaultOutfile)
  const labels = ["创建加密档案", "打开已有档案", "导入旧版 Markdown 档案"]
  assert.deepEqual(ARCHIVE_ENTRY_ITEMS.map(x => x.label), labels)
  assert.deepEqual(ARCHIVE_ENTRY_ITEMS.map(x => x.action), ["create", "open", "migrate"])

  const landing = renderToStaticMarkup(h(ArchiveLanding, {ready: true, busy: false, onAction: () => {}}))
  for (const label of labels) assert.ok(landing.includes(label), `landing missing ${label}`)
  const primaryTag = landing.match(/<button[^>]*data-archive-entry="create"[^>]*>/)?.[0] || ""
  assert.ok(primaryTag.includes("action primary welcome-primary"), "create is primary welcome action")
  assert.ok(!landing.includes("选择档案文件夹"), "old plaintext-default button removed")
  assert.ok(!landing.includes("Markdown 明文 · 修订"), "old plaintext foot removed")

  const landingBusy = renderToStaticMarkup(h(ArchiveLanding, {ready: false, busy: false, onAction: () => {}}))
  assert.equal((landingBusy.match(/disabled=""/g) || []).length, 3, "all three entries disabled when bridge unavailable")
  assert.ok(landingBusy.includes("welcome-note"))

  const fakeBook = {folder: "旧目录", kinds: ["经历"], states: [], records: [], latest: [], selected: null, achievements: []}
  const plainSwitch = renderToStaticMarkup(h(ArchiveSwitch, {book: fakeBook, busy: false, disabled: false, onAction: () => {}}))
  assert.ok(plainSwitch.includes('data-archive-encrypted="false"') && plainSwitch.includes("明文") && plainSwitch.includes("旧版明文档案"))
  const encSwitch = renderToStaticMarkup(h(ArchiveSwitch, {book: {...fakeBook, encrypted: true}, busy: false, disabled: false, onAction: () => {}}))
  assert.ok(encSwitch.includes('data-archive-encrypted="true"') && encSwitch.includes("加密"))

  const menu = renderToStaticMarkup(h(ArchiveMenuPanel, {onPick: () => {}}))
  assert.equal((menu.match(/role="menuitem"/g) || []).length, 3)
  for (const label of labels) assert.ok(menu.includes(label), `switch menu missing ${label}`)

  for (const book of [null, fakeBook]) {
    const res = buildPaletteResults("", book).filter(r => ["vault-create", "choose", "vault-migrate"].includes(r.action))
    assert.deepEqual(res.map(r => r.label), labels, "palette labels identical to landing")
    assert.deepEqual(res.map(r => r.id), ["action:vault-create", "action:choose", "action:vault-migrate"])
  }
  assert.ok(buildPaletteResults("恢复密钥", null).some(r => r.action === "choose"))
  assert.ok(buildPaletteResults("导入旧版", null).some(r => r.action === "vault-migrate"))
  assert.ok(buildPaletteResults("原生加密", null).some(r => r.action === "vault-create"))
})
