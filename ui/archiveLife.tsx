/* 「经历」 dashboard: fuzzy-time-aware timeline and linked achievements/backlinks.
 * References in artifacts/pulse-ref/src/: src/app/life/LifeViews.tsx (Region/Capsule/SegmentBar vocabulary),
 * src/app/synapse/SynapseViews.tsx (stream expander + detail inset, STREAM_PREVIEW), src/app/corpus/CorpusViews.tsx (Ring/Years marks),
 * and src/app/review/page.tsx (bounded list expansion + Pager). Adapted to MyLifeOS 经历 / AchievementView / links semantics. */
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, ArrowUpDown, BookOpen, ChevronDown, ChevronUp, CornerUpLeft, FileCheck2, History, Link2, Plus, Sparkles } from "lucide-react";
import type { SnapshotRecord } from "./bridge";
import {
  BAD, GOOD, QUIET, WARN, achievementsForExperience, buildAchievementLinkMap, evidenceStatusColor,
  headingOf, kindColor, listAchievements, parseFuzzyWhen, whenCategory, WHEN_CATEGORY_META,
  type ParsedWhen, type RelatedAchievement, type RelationIndex, type WhenCategory,
} from "./archiveModel";
import { Capsule, Section, SectionHead, SegmentBar, tint } from "./pulse/marks";
import { StatTile } from "./pulse/chrome";
import { DonutKey, FilterChip, PagedList, Pager, QuietGuide, slicePage } from "./pulse/ArchiveMarks";
import { SearchScopeNote, type InnerProps } from "./archiveCommon";

const GROUP_PAGE = 20;
const INITIAL_OPEN_BUDGET = 80;
const EXP_ACCENT = "var(--series-6)"; // matches main.tsx kinds["经历"] = var(--series-6)

function precisionColor(p: ParsedWhen): string {
  switch (whenCategory(p)) {
    case "exactDM": return EXP_ACCENT;
    case "yearApprox": return "var(--series-2)";
    case "range": return "var(--series-5)";
    case "stage": return "var(--series-8)";
    default: return QUIET;
  }
}

function TimelineMarker({ p }: { p: ParsedWhen }) {
  const c = precisionColor(p);
  const cat = whenCategory(p);
  if (cat === "exactDM") {
    return <span aria-hidden className="block w-[9px] h-[9px] rounded-full" style={{ background: c, boxShadow: `0 0 0 3px ${tint(c, 20)}` }} />;
  }
  if (p.precision === "span") {
    return <span aria-hidden className="block w-[14px] h-[6px] rounded-full" style={{ background: c }} />;
  }
  if (cat === "yearApprox") {
    return <span aria-hidden className="block w-[10px] h-[10px] rounded-full border-2" style={{ borderColor: c, background: "var(--midnight)" }} />;
  }
  return <span aria-hidden className="block w-[8px] h-[8px] rounded-[2px]" style={{ background: tint(c, 65), border: `1px solid ${c}` }} />;
}

function ExperienceCard({ r, p, ctx, select, expAchMap, expanded, onToggle }: {
  r: SnapshotRecord; p: ParsedWhen; ctx: RelationIndex; select: (key: string) => void;
  expAchMap: Map<string, RelatedAchievement[]>; expanded: boolean; onToggle: () => void;
}) {
  const achs = expAchMap.get(r.key) ?? [];
  const exactAch = achs.filter((x) => x.exact).length;
  const oldAch = achs.filter((x) => !x.exact && x.otherVersions.length > 0).length;
  const onlyLinkedAch = achs.length - exactAch - oldAch;
  const outRefs = ctx.outLinks.get(r.key) ?? [];
  const backlinks = ctx.uidBacklinks.get(r.uid) ?? [];
  const totalRel = achs.length + outRefs.length + backlinks.length;
  const lines = r.body.split(/\r?\n/);
  const firstLine = lines.find((l) => l.trim()) || "（正文为空）";
  const rest = lines.filter((l) => l.trim() && l.trim() !== firstLine).join(" ").trim();

  return (
    <article className="relative min-w-0 rounded-lg px-3 py-2.5 flex flex-col gap-1.5"
      style={{ background: "var(--surface-2)", boxShadow: "inset 0 0 0 1px var(--line-1)" }}>
      <span aria-hidden className="absolute -left-[24px] top-4 flex items-center justify-center w-[14px] h-[14px]">
        <TimelineMarker p={p} />
      </span>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] min-w-0">
        <span className="font-mono font-semibold" style={{ color: precisionColor(p) }} title={p.note}>{p.label}</span>
        {p.raw.trim() && p.raw.trim() !== p.label.replace(/[（）]/g, "") && p.precision !== "day" && (
          <span className="text-ash break-words">原话「{p.raw}」</span>
        )}
        {p.precision === "day" && p.raw.trim() !== p.label && (
          <span className="text-ash break-words">原话「{p.raw}」</span>
        )}
        <span className="ml-auto flex flex-wrap items-center gap-1.5">
          {exactAch > 0 && <Capsule color={GOOD} title="成果按当前精确版本引用本经历">成果引本版 {exactAch}</Capsule>}
          {oldAch > 0 && <Capsule color={WARN} title="成果引用的是本经历的其他版本（旧版）">成果引旧版 {oldAch}</Capsule>}
          {onlyLinkedAch > 0 && <Capsule color="var(--series-5)">关联成果 {onlyLinkedAch}</Capsule>}
          {outRefs.length > 0 && <span className="text-[11.5px] text-pewter whitespace-nowrap">关联 {outRefs.length}</span>}
          {backlinks.length > 0 && <span className="text-[11.5px] text-pewter whitespace-nowrap">被引 {backlinks.length}</span>}
        </span>
      </div>

      <button type="button" onClick={() => select(r.key)} title={`打开详情：${r.key}`} className="w-full text-left cursor-pointer min-w-0 group">
        <span className="block text-[14.5px] font-semibold text-bone group-hover:text-halo leading-snug break-words line-clamp-2">{firstLine}</span>
        {rest && <span className="block mt-1 text-[12.5px] text-ash leading-snug break-words line-clamp-2">{rest}</span>}
      </button>

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 pt-0.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-pewter">
          <span className="font-mono break-all">{r.key}</span>
          <span>保存 {r.created.slice(0, 10)} · v{r.version}</span>
          {exactAch === 0 && <span className="hidden sm:inline">详情页可「整理为成果」</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => select(r.key)} className="inline-flex items-center gap-1 text-[12px] font-semibold text-glow hover:underline cursor-pointer">
            原文详情 <ArrowRight size={12} />
          </button>
          <button type="button" aria-expanded={expanded} onClick={onToggle}
            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[12px] font-semibold text-ash hover:text-halo hover:bg-[color:var(--surface-3)] cursor-pointer"
            style={{ boxShadow: "inset 0 0 0 1px var(--line-2)" }}>
            {expanded ? "收起" : "关联与成果"} ({totalRel})
            {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="mt-1 pt-2.5 border-t border-[color:var(--line-1)] flex flex-col gap-3 min-w-0">
          <div className="flex flex-col gap-1.5 min-w-0">
            <div className="text-[12px] font-bold text-bone flex items-center gap-1.5">
              <FileCheck2 size={14} color={GOOD} />关联成果整理（{achs.length}）
            </div>
            {achs.length === 0 ? (
              <p className="m-0 text-[12.5px] text-ash">还没有成果记录引用本经历。在下方详情页点「整理为成果」，可把个人行动与结果整理成可核对草稿。</p>
            ) : (
              <PagedList items={achs} size={5} name={`exp-ach-${r.key}`} getKey={(x) => x.achievement.key}
                render={(x) => {
                  const a = x.achievement;
                  return (
                    <div key={a.key} className="rounded-md px-2.5 py-2 min-w-0 flex flex-col gap-1.5"
                      style={{ background: tint(evidenceStatusColor(a.status), 6), boxShadow: `inset 0 0 0 1px ${tint(evidenceStatusColor(a.status), 20)}` }}>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                        <Capsule color={evidenceStatusColor(a.status)}>{a.status}</Capsule>
                        {a.review && <Capsule color={WARN}>成果待复核</Capsule>}
                        {x.exact
                          ? <Capsule color={GOOD}>引用本版 v{r.version}</Capsule>
                          : x.otherVersions.length > 0
                            ? <Capsule color={WARN}>引用版本 {x.otherVersions.map((k) => `v${ctx.all[k]?.version ?? "?"}`).join("、")}</Capsule>
                            : <Capsule color="var(--series-5)">由本经历关联</Capsule>}
                      </div>
                      <div className="text-[13px] text-bone leading-snug break-words line-clamp-3">{a.draft || a.action || a.result || "（成果尚未填写行动与结果）"}</div>
                      {x.otherVersions.length > 0 && (
                        <p className="m-0 text-[11.5px] text-ash leading-relaxed">
                          该成果绑定的是经历编号 {a.uid.slice(0, 8)}… 的 {x.otherVersions.map((k) => `第 ${ctx.all[k]?.version} 版`).join("、")}，未自动替换为当前版；可在成果页修订时对照新旧原文。
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-2 text-[12px] pt-0.5">
                        <button type="button" className="font-semibold text-glow hover:underline cursor-pointer" onClick={() => select(a.key)}>打开成果记录</button>
                        {x.otherVersions.map((k) => (
                          <button key={k} type="button" className="text-pewter hover:text-halo hover:underline cursor-pointer" onClick={() => select(k)}>
                            查看被引旧版（{ctx.all[k]?.version}）
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                }} />
            )}
          </div>

          <div className="flex flex-col gap-1.5 min-w-0">
            <div className="text-[12px] font-bold text-bone flex items-center gap-1.5">
              <Link2 size={14} color="var(--series-2)" />本经历主动关联的记录（{outRefs.length}）
            </div>
            {outRefs.length === 0 ? <p className="m-0 text-[12.5px] text-pewter">本经历的「关联」字段为空。</p> : (
              <PagedList items={outRefs} size={6} name={`exp-out-${r.key}`} getKey={(l) => l.key}
                render={(l) => (
                  <div key={l.key} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-2 py-1.5 text-[12px] min-w-0"
                    style={{ boxShadow: "inset 0 0 0 1px var(--line-1)" }}>
                    {l.target ? <Capsule color={kindColor(l.target.kind)}>{l.target.kind}</Capsule> : <Capsule color={BAD}>缺失</Capsule>}
                    {l.target ? (
                      <button type="button" className="min-w-0 flex-1 text-left text-bone hover:text-halo cursor-pointer" onClick={() => select(l.key)} title={l.target.body}>
                        <span className="line-clamp-1 break-words">{headingOf(l.target.body)}</span>
                      </button>
                    ) : <span className="min-w-0 flex-1 font-mono break-all text-pewter">{l.key}</span>}
                    {l.self && <Capsule color={BAD}>自引用无效</Capsule>}
                    {l.target && (l.stale
                      ? <Capsule color={WARN}>旧版 v{l.target.version}</Capsule>
                      : <Capsule color={GOOD}>当前版 v{l.target.version}</Capsule>)}
                    <span className="flex items-center gap-2 text-[11.5px] ml-auto">
                      {l.exists && <button type="button" className="text-glow hover:underline cursor-pointer" onClick={() => select(l.key)}>所引版</button>}
                      {l.stale && l.latest && <button type="button" className="text-pewter hover:text-halo hover:underline cursor-pointer" onClick={() => select(l.latest!.key)}>最新 v{l.latest.version}</button>}
                    </span>
                  </div>
                )} />
            )}
          </div>

          <div className="flex flex-col gap-1.5 min-w-0">
            <div className="text-[12px] font-bold text-bone flex items-center gap-1.5">
              <CornerUpLeft size={14} color="var(--series-5)" />反向引用：引用本经历的最新记录（{backlinks.length}）
            </div>
            {backlinks.length === 0 ? <p className="m-0 text-[12.5px] text-pewter">当前没有最新版记录通过「关联」指向本经历。</p> : (
              <PagedList items={backlinks} size={6} name={`exp-bl-${r.key}`} getKey={(b) => b.src.key + b.citedKey}
                render={(b) => (
                  <div key={`${b.src.key}|${b.citedKey}`} className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-2 py-1.5 text-[12px] min-w-0"
                    style={{ boxShadow: "inset 0 0 0 1px var(--line-1)" }}>
                    <Capsule color={kindColor(b.src.kind)}>{b.src.kind}</Capsule>
                    <button type="button" className="min-w-0 flex-1 text-left text-bone hover:text-halo cursor-pointer" onClick={() => select(b.src.key)} title={b.src.body}>
                      <span className="line-clamp-1 break-words">{headingOf(b.src.body)}</span>
                    </button>
                    {b.citedKey === r.key
                      ? <Capsule color={GOOD}>引用本版 v{r.version}</Capsule>
                      : <Capsule color={WARN}>引用旧版 v{ctx.all[b.citedKey]?.version ?? "?"}</Capsule>}
                    <button type="button" className="text-glow hover:underline cursor-pointer text-[11.5px]" onClick={() => select(b.citedKey)}>被引版</button>
                  </div>
                )} />
            )}
            <p className="m-0 text-[11.5px] text-pewter">反向引用只统计当前最新版记录中的「关联」，不把历史旧版的重复引用重复计入；所有链接都打开其精确版本。</p>
          </div>
        </div>
      )}
    </article>
  );
}

interface TimeGroup {
  key: string;
  title: string;
  sub: string;
  items: SnapshotRecord[];
  kind: "year" | "range" | "stage" | "blank";
}

export function ExperienceArchiveView({ matches, rows, book, select, edit, ctx }: InnerProps) {
  const expAll = useMemo(() => rows.filter((r) => r.kind === "经历"), [rows]);
  const expMatches = useMemo(() => matches.filter((r) => r.kind === "经历"), [matches]);
  const achList = useMemo(() => listAchievements(book), [book]);
  const achMap = useMemo(() => buildAchievementLinkMap(achList, ctx.all), [achList, ctx.all]);
  const [catFilter, setCatFilter] = useState<"all" | WhenCategory>("all");
  const [order, setOrder] = useState<"desc" | "asc">("desc");
  const [openState, setOpenState] = useState<Record<string, boolean>>({});
  const [groupPages, setGroupPages] = useState<Record<string, number>>({});
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());

  const whenCache = useMemo(() => {
    const m = new Map<string, ParsedWhen>();
    for (const r of expAll) m.set(r.key, parseFuzzyWhen(r.when, r.created));
    return m;
  }, [expAll]);
  const parsedOf = (r: SnapshotRecord) => whenCache.get(r.key) ?? parseFuzzyWhen(r.when, r.created);

  const expAchMap = useMemo(() => {
    const m = new Map<string, RelatedAchievement[]>();
    for (const r of expAll) m.set(r.key, achievementsForExperience(r, achMap, ctx));
    return m;
  }, [expAll, achMap, ctx]);

  const catCounts = useMemo(() => {
    const counts: Record<string, number> = { all: expMatches.length, exactDM: 0, yearApprox: 0, range: 0, stage: 0, blank: 0 };
    for (const r of expMatches) counts[whenCategory(parsedOf(r))]++;
    return counts;
  }, [expMatches, whenCache]);

  const groups = useMemo(() => {
    const items = expMatches.filter((r) => catFilter === "all" || whenCategory(parsedOf(r)) === catFilter);
    const byYear = new Map<number, SnapshotRecord[]>();
    const range: SnapshotRecord[] = [], stage: SnapshotRecord[] = [], blank: SnapshotRecord[] = [];
    for (const r of items) {
      const p = parsedOf(r);
      if (p.axisYear !== null) {
        const arr = byYear.get(p.axisYear);
        if (arr) arr.push(r); else byYear.set(p.axisYear, [r]);
      } else if (p.precision === "span") range.push(r);
      else if (p.precision === "blank") blank.push(r);
      else stage.push(r);
    }
    const dir = order === "desc" ? -1 : 1;
    const cmpInYear = (a: SnapshotRecord, b: SnapshotRecord) => {
      const pa = parsedOf(a), pb = parsedOf(b);
      const va = [pa.axisYear ?? 0, pa.month ?? 0, pa.day ?? 0];
      const vb = [pb.axisYear ?? 0, pb.month ?? 0, pb.day ?? 0];
      for (let i = 0; i < 3; i++) if (va[i] !== vb[i]) return (va[i] - vb[i]) * dir;
      const c = (a.created || "").localeCompare(b.created || "");
      return c !== 0 ? c * dir : a.key.localeCompare(b.key);
    };
    const years = [...byYear.keys()].sort((a, b) => (a - b) * dir);
    const out: TimeGroup[] = years.map((y) => {
      const list = [...byYear.get(y)!].sort(cmpInYear);
      const ex = list.filter((r) => whenCategory(parsedOf(r)) === "exactDM").length;
      return { key: `y-${y}`, title: `${y} 年`, sub: `${list.length} 段 · 其中 ${ex} 段精确到月/日`, items: list, kind: "year" };
    });
    range.sort((a, b) => {
      const pa = parsedOf(a), pb = parsedOf(b);
      return ((pa.startYear ?? 0) - (pb.startYear ?? 0) || (pa.endYear ?? 0) - (pb.endYear ?? 0) || a.created.localeCompare(b.created)) * dir;
    });
    const cmpCreated = (a: SnapshotRecord, b: SnapshotRecord) => (b.created || "").localeCompare(a.created || "");
    stage.sort(cmpCreated);
    blank.sort(cmpCreated);
    if (range.length) out.push({ key: "g-range", title: "跨年份区间（保留起止）", sub: `${range.length} 段 · 不拆入单一年份，按起始年排序`, items: range, kind: "range" });
    if (stage.length) out.push({ key: "g-stage", title: "时期原话（未折算年份）", sub: `${stage.length} 段 · 如「小学时」等原文，原样展示不猜测`, items: stage, kind: "stage" });
    if (blank.length) out.push({ key: "g-blank", title: "未填发生时间", sub: `${blank.length} 段 · 发生时间留空，按保存时间排列`, items: blank, kind: "blank" });
    return out;
  }, [expMatches, catFilter, order, whenCache]);

  const defaultOpen = useMemo(() => {
    const s = new Set<string>();
    let budget = 0;
    for (const g of groups) {
      if (s.size > 0 && budget >= INITIAL_OPEN_BUDGET) break;
      s.add(g.key);
      budget += g.items.length;
    }
    return s;
  }, [groups]);

  useEffect(() => { setOpenState({}); setGroupPages({}); }, [catFilter, order]);

  const achStatusParts = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of achList) m.set(a.status, (m.get(a.status) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([status, value]) => ({ key: status, label: status, value, color: evidenceStatusColor(status) }));
  }, [achList]);

  const unlinked = useMemo(() => expMatches.filter((r) => (expAchMap.get(r.key) ?? []).length === 0)
    .sort((a, b) => (b.created || "").localeCompare(a.created || "")), [expMatches, expAchMap]);
  const expsWithAch = useMemo(() => expAll.filter((r) => (expAchMap.get(r.key) ?? []).length > 0).length, [expAll, expAchMap]);
  const yearPositionable = useMemo(() => expMatches.filter((r) => parsedOf(r).axisYear !== null).length, [expMatches, whenCache]);

  if (expAll.length === 0) {
    return (
      <QuietGuide icon={BookOpen} tone="quiet" title="还没有「经历」记录"
        body="经历时间轴与关联成果只使用真实记录绘制。你可以先写下一段经历，发生时间允许模糊表达或留空。"
        steps={[
          "发生时间可写具体日期（2023-05-14）、年份（约 2015 年）、相对时间（去年，会按本版保存日期推算），也可以写「小学时」或留空。",
          "写完后打开该经历详情，可点「整理为成果」把个人行动与结果整理为关联原文的成果草稿；成果会绑定所引用的精确版本。",
        ]}
        actions={<button type="button" className="action primary" onClick={() => edit({ kind: "经历" })}><Plus size={15} />写下第一段经历</button>} />
    );
  }

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };
  const anyOpen = groups.some((g) => (openState[g.key] ?? defaultOpen.has(g.key)));

  return (
    <div className="flex flex-col gap-5 min-w-0">
      <SearchScopeNote shown={expMatches.length} total={expAll.length} unit="条最新经历" />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 min-w-0">
        <StatTile label="当前经历记录" value={expAll.length} unit="条" icon={BookOpen} sub={`当前匹配范围 ${expMatches.length} 条`} />
        <StatTile label="可定位到公历年份" value={yearPositionable} unit="条" icon={History}
          sub={`当前范围精确到日/月 ${catCounts.exactDM} 条`} />
        <StatTile label="最新成果整理记录" value={achList.length} unit="条" icon={FileCheck2}
          sub={`已核对 ${achList.filter((a) => a.status === "已核对").length} · 成果待复核 ${achList.filter((a) => a.review).length}`} />
        <StatTile label="已被成果关联的经历" value={expsWithAch} unit="段" icon={Sparkles}
          sub={`全库 ${expAll.length} 段最新经历中被引用`} />
      </div>

      <Section name="exp-timeline" accent={EXP_ACCENT}>
        <SectionHead icon={History} accent={EXP_ACCENT} title="经历时间轴（按发生时间 when）"
          meta={`筛选后 ${groups.reduce((s, g) => s + g.items.length, 0)} / ${expMatches.length} 段`}
          actions={
            <>
              <button type="button" className="action !py-1 !px-2.5 text-xs" onClick={() => setOrder((o) => (o === "desc" ? "asc" : "desc"))}
                title="切换年份分组排序方向（组内月份/日期同步）">
                <ArrowUpDown size={13} />{order === "desc" ? "新 → 旧" : "旧 → 新"}
              </button>
              {anyOpen && (
                <button type="button" className="action !py-1 !px-2.5 text-xs"
                  onClick={() => { const all: Record<string, boolean> = {}; for (const g of groups) all[g.key] = false; setOpenState(all); }}>
                  全部收起
                </button>
              )}
            </>
          } />
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="按时间精度筛选经历">
            {WHEN_CATEGORY_META.map((m) => (
              <FilterChip key={m.key} label={m.label} count={catCounts[m.key] ?? 0} color={m.color}
                active={catFilter === m.key} onClick={() => setCatFilter(m.key)} />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-pewter" aria-label="时间轴符号说明">
            <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-[var(--series-6)]" />精确到日/月</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full border-2 border-[var(--series-2)]" />年份/约/推算</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-3 h-1.5 rounded-full bg-[var(--series-5)]" />跨年份区间</span>
          </div>
        </div>

        {expMatches.length === 0 ? (
          <QuietGuide icon={BookOpen} tone="warn" title="上方搜索没有匹配的经历"
            body={`全库仍有 ${expAll.length} 段最新经历；清空上方搜索框即可恢复完整时间轴。`}
            steps={["本面板只把搜索命中的最新经历放入时间轴；上方成果统计中的经历引用来自全库关联。"]} />
        ) : groups.length === 0 ? (
          <QuietGuide icon={BookOpen} title="该时间精度筛选下没有经历" tone="quiet"
            actions={<button type="button" className="action" onClick={() => setCatFilter("all")}>显示全部时间</button>} />
        ) : (
          <div className="flex flex-col gap-3 min-w-0">
            {groups.map((g) => {
              const isOpen = openState[g.key] ?? defaultOpen.has(g.key);
              const exactN = g.items.filter((r) => whenCategory(parsedOf(r)) === "exactDM").length;
              const otherN = g.items.length - exactN;
              const firstTitle = headingOf(g.items[0].body);
              return (
                <div key={g.key} className="min-w-0">
                  <button type="button" aria-expanded={isOpen}
                    onClick={() => setOpenState((prev) => ({ ...prev, [g.key]: !isOpen }))}
                    className="w-full text-left rounded-md px-2.5 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 hover:bg-[color:var(--surface-3)] cursor-pointer"
                    style={{ background: isOpen ? tint(EXP_ACCENT, 7) : "color-mix(in srgb, var(--surface-1) 70%, transparent)", boxShadow: `inset 0 0 0 1px ${isOpen ? tint(EXP_ACCENT, 25) : "var(--line-1)"}` }}>
                    {isOpen ? <ChevronUp size={15} className="text-ash shrink-0" /> : <ChevronDown size={15} className="text-ash shrink-0" />}
                    <span className="text-[15px] font-bold text-halo break-words">{g.title}</span>
                    <span className="font-mono text-[12px] text-pewter">{g.items.length} 段</span>
                    <span className="w-[72px] max-w-[28vw]" aria-hidden="true">
                      <SegmentBar name={`grp-${g.key}`} label={`${g.title} 精确度构成`} height={6}
                        parts={[
                          { key: "ex", label: "精确到月/日", value: g.kind === "year" ? exactN : 0, color: EXP_ACCENT },
                          { key: "ot", label: "模糊或原话", value: g.kind === "year" ? otherN : g.items.length, color: g.kind === "range" ? "var(--series-5)" : "var(--series-8)" },
                        ]} />
                    </span>
                    {!isOpen && <span className="w-full text-[12px] text-pewter truncate pl-7" title={firstTitle}>如：{firstTitle}</span>}
                  </button>
                  {isOpen && (
                    <div className="pt-2.5 pb-1 flex flex-col gap-2 min-w-0">
                      <p className="m-0 pl-1 text-[11.5px] text-pewter">{g.sub}</p>
                      {(() => {
                        const pg = slicePage(g.items, groupPages[g.key] ?? 0, GROUP_PAGE);
                        return (
                          <>
                            <div className="ml-2 border-l border-[color:var(--line-2)] pl-4 flex flex-col gap-2.5 min-w-0">
                              {pg.items.map((r) => (
                                <ExperienceCard key={r.key} r={r} p={parsedOf(r)} ctx={ctx} select={select}
                                  expAchMap={expAchMap} expanded={expandedKeys.has(r.key)} onToggle={() => toggleExpand(r.key)} />
                              ))}
                            </div>
                            <Pager page={pg.page} size={GROUP_PAGE} total={g.items.length}
                              onPage={(p) => setGroupPages((prev) => ({ ...prev, [g.key]: p }))} name={`group-${g.key}`} />
                          </>
                        );
                      })()}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        <Section name="exp-ach-overview" accent={GOOD}>
          <SectionHead icon={FileCheck2} accent={GOOD} title="成果引用与核对状态" meta={`${achList.length} 条最新成果`} />
          {achList.length === 0 ? (
            <QuietGuide icon={Sparkles} tone="quiet" title="还没有整理成果记录"
              body="成果不是凭空生成的指标：每一条都从一段真实经历手工整理而来，绑定所引用的精确版本。"
              steps={["在下方时间轴或列表中点开一段经历详情，点「整理为成果」。", "填写个人行动与结果后保存；成果记录属于「项目」类型，首行带专用标记，不会与普通项目混淆。"]} />
          ) : (
            <>
              <DonutKey parts={achStatusParts} name="exp-ach-status" size={116}
                centre={achList.length} sub="最新成果"
                label={"成果状态分布：" + achStatusParts.map((p) => `${p.label} ${p.value}`).join("，")} />
              <p className="m-0 text-[12.5px] leading-relaxed text-ash">
                成果绑定精确版本：经历修订出新版后，旧成果仍保留原链接并标为「待复核」，不会自动改引新版；只有本人修订该成果才改变引用。
                顶部「成果」标签页可逐项核对原文、追问与能力推断。
              </p>
            </>
          )}
        </Section>

        <Section name="exp-unlinked" accent="var(--series-5)">
          <SectionHead icon={Link2} accent="var(--series-5)" title="尚未关联成果的经历（可整理）"
            meta={`当前范围 ${unlinked.length} / 全库 ${expAll.filter((r) => (expAchMap.get(r.key) ?? []).length === 0).length} 段`} />
          {unlinked.length === 0 ? (
            <QuietGuide icon={FileCheck2} tone="good" title="当前范围内的经历都已关联成果" body="每段匹配的经历都至少被一条成果整理或本人关联引用。" />
          ) : (
            <>
              <p className="m-0 text-[12.5px] text-ash">点开任意一段查看详情，再点详情右上角「整理为成果」即可开始（不会修改原经历）。</p>
              <PagedList items={unlinked} size={6} name="exp-unlinked-list" getKey={(r) => r.key}
                render={(r) => {
                  const p = parsedOf(r);
                  return (
                    <button key={r.key} type="button" onClick={() => select(r.key)}
                      className="w-full text-left rounded-md px-2.5 py-2 min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1 hover:bg-[color:var(--surface-3)] cursor-pointer"
                      style={{ boxShadow: "inset 0 0 0 1px var(--line-1)" }}>
                      <span className="font-mono text-[11.5px] font-semibold" style={{ color: precisionColor(p) }}>{p.label}</span>
                      <span className="text-[13px] text-bone flex-1 min-w-[12rem] truncate">{headingOf(r.body)}</span>
                      <span className="text-[12px] text-glow font-semibold inline-flex items-center gap-1">去整理 <ArrowRight size={12} /></span>
                    </button>
                  );
                }} />
            </>
          )}
        </Section>
      </div>
    </div>
  );
}

