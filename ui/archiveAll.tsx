/* 「全部」 archive dashboard.
 * Ported/adapted from LifeOS Pulse (b0f3e245) in artifacts/pulse-ref/src/:
 *   app/corpus/page.tsx          (two-column EverythingPublished + side band grid)
 *   app/corpus/CorpusViews.tsx   (YearsRing, KindStrip, ChannelRow, RecencyStrip, HitYears)
 *   app/review/ReviewViews.tsx   (Columns usage)
 *   app/atlas/atlasMarks.tsx     (HeatMatrix, Pager — interactive adaptation in ui/pulse/ArchiveMarks.tsx)
 * All numbers come from real SnapshotRecord fields; fuzzy `when` is never forced onto a single month. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, BookOpen, Database, Grid3X3, History, Layers, Link2, RotateCcw, Sparkles } from "lucide-react";
import type { SnapshotRecord } from "./bridge";
import {
  BAD, GOOD, QUIET, WARN, buildHeatmap, kindColor, kindStats, parseFuzzyWhen, recencyLanes, recencyPos,
  WHEN_CATEGORY_META, whenCategory, clip, type Granularity, type KindStat, type ParsedWhen, type TimeBasis,
} from "./archiveModel";
import { Capsule, Legend, Section, SectionHead, SegmentBar, tint } from "./pulse/marks";
import { StatTile } from "./pulse/chrome";
import {
  Columns, DonutKey, FilterChip, HeatMatrix, Pager, QuietGuide, RecordLine, slicePage,
} from "./pulse/ArchiveMarks";
import { agoWords, SearchScopeNote, kindIcon, type InnerProps } from "./archiveCommon";

const DAY = 86_400_000;
const MAX_COLS = 24;
const PAGE_SIZE = 20;
const RING = 320, RC = RING / 2, SWEEP = 280;
const rPolar = (r: number, deg: number) => [RC + r * Math.sin((deg * Math.PI) / 180), RC - r * Math.cos((deg * Math.PI) / 180)] as const;
function rArc(r: number, a0: number, a1: number) {
  const span = Math.max(0.1, a1 - a0);
  const [x0, y0] = rPolar(r, a0), [x1, y1] = rPolar(r, a0 + span);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${span > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

interface RingTrack {
  key: string; color: string; a0: number; a1: number | null; fallback: number | null; count: number; spanText: string;
}

function YearsRing({ tracks, total, span }: {
  tracks: RingTrack[]; total: number; span: { from: number; to: number } | null;
}) {
  if (!tracks.length || !span) return null;
  const years = Math.max(1, span.to - span.from + 1);
  const angle = (y: number) => -SWEEP / 2 + (Math.max(0, Math.min(years, y - span.from)) / years) * SWEEP;
  const outer = 122, step = tracks.length > 7 ? Math.min(7, 58 / tracks.length) : 9;
  const candidates = [span.from, Math.ceil(span.from / 10) * 10, Math.floor(span.to / 10) * 10, span.to].filter((y) => y >= span.from && y <= span.to);
  const marks = [...new Set(candidates)].sort((a, b) => a - b);
  const label = `各类型年份跨度环：覆盖 ${span.from} 至 ${span.to} 年，共 ${total} 条最新记录`;
  return (
    <svg data-years-ring={`${span.from}-${span.to}`} viewBox={`0 0 ${RING} ${RING}`} className="w-full max-w-[280px] h-auto shrink-0 mx-auto" role="img" aria-label={label}>
      <title>{label}</title>
      {marks.map((y, i) => {
        const a = angle(y + (i === marks.length - 1 ? 0.99 : 0));
        const [x1, y1] = rPolar(outer + 5, a), [x2, y2] = rPolar(outer + 10, a), [lx, ly] = rPolar(outer + 22, a);
        return (
          <g key={y}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--pewter)" strokeWidth={1.2} />
            <text x={lx} y={ly + 4.5} textAnchor="middle" fontSize={13} fill="var(--ash)" fontFamily="var(--mono)">{y}</text>
          </g>
        );
      })}
      {tracks.map((t, i) => {
        const r = outer - i * step;
        return (
          <g key={t.key} data-track={t.key}>
              <path d={rArc(r, -SWEEP / 2, SWEEP / 2)} fill="none" stroke={tint(t.color, 18)} strokeWidth={5} strokeLinecap="round">
                <title>{`${t.key}：${t.spanText}`}</title>
              </path>
            {t.a0 !== null && t.a1 !== null && (
              <path d={rArc(r, angle(t.a0), Math.max(angle(t.a0) + 2, angle(t.a1)))} fill="none" stroke={t.color} strokeWidth={5} strokeLinecap="round">
                <title>{`${t.key} 发生年份跨度：${t.spanText}（${t.count} 条）`}</title>
              </path>
            )}
            {t.fallback !== null && (
              (() => {
                const [x, y] = rPolar(r, angle(t.fallback + 0.5));
                return (
                  <circle cx={x} cy={y} r={3.4} fill="var(--midnight)" stroke={t.color} strokeWidth={2}>
                    <title>{`${t.key}：无精确到年以外的发生时间定位，空心圆标在最近保存年份 ${t.fallback}`}</title>
                  </circle>
                );
              })()
            )}
          </g>
        );
      })}
      <text x={RC} y={RC - 4} textAnchor="middle" fontSize={30} fontWeight={300} fill="var(--halo)" fontFamily="var(--sans)">{total.toLocaleString("en-US")}</text>
      <text x={RC} y={RC + 18} textAnchor="middle" fontSize={13} fill="var(--ash)">条当前记录</text>
      <text x={RC} y={RC + 36} textAnchor="middle" fontSize={12} fill="var(--pewter)" fontFamily="var(--mono)">{span.from}–{span.to}</text>
    </svg>
  );
}

function RecencyStrip({ stats, activeKind, onPick }: { stats: KindStat[]; activeKind: string | null; onPick: (k: string | null) => void }) {
  const dated = stats.filter((s) => s.count > 0 && s.daysSinceSave !== null).sort((a, b) => a.daysSinceSave! - b.daysSinceSave!);
  const REC_W = 280, REC_PAD = 10;
  const ticks: Array<[number, string]> = [[0, "今天"], [7, "1周"], [30, "1月"], [182, "半年"], [730, "2年+"]];
  const xOf = (d: number) => REC_PAD + recencyPos(d) * (REC_W - REC_PAD * 2);
  const lanes = recencyLanes(dated.map((x) => xOf(x.daysSinceSave!)), 13, 4);
  const axisY = 26 + Math.max(0, ...lanes) * 14;
  if (!dated.length) return <p className="text-[13px] text-ash m-0">还没有带有效保存时间的记录。</p>;
  const label = "各类型距离最近一次保存的天数（对数刻度）";
  return (
    <svg data-recency={dated.length} viewBox={`0 0 ${REC_W} ${axisY + 24}`} className="w-full max-w-[280px] h-auto" role="img" aria-label={label}>
      <title>{label}</title>
      <line x1={REC_PAD} y1={axisY} x2={REC_W - REC_PAD} y2={axisY} stroke="var(--line-2)" strokeWidth={1} />
      {ticks.map(([d, w], i) => {
        const x = xOf(d);
        return (
          <g key={w}>
            <line x1={x} y1={axisY - 4} x2={x} y2={axisY + 4} stroke="var(--pewter)" strokeWidth={1} />
            <text x={x} y={axisY + 17} textAnchor={i === 0 ? "start" : i === ticks.length - 1 ? "end" : "middle"} fontSize={11.5} fill="var(--pewter)" fontFamily="var(--mono)">{w}</text>
          </g>
        );
      })}
      {dated.map((s, i) => {
        const x = xOf(s.daysSinceSave!), y = axisY - 12 - lanes[i] * 14;
        const on = activeKind === s.key;
        return (
          <g key={s.key} role="button" tabIndex={0} aria-label={`${s.key}，最近保存于 ${s.daysSinceSave} 天前`} className="cursor-pointer"
            onClick={() => onPick(on ? null : s.key)}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(on ? null : s.key); } }}>
            <title>{`${s.key}：最近保存 ${agoWords(s.daysSinceSave)}（点击${on ? "取消" : "筛选"}该类型）`}</title>
            <circle cx={x} cy={y} r={9} fill="transparent" />
            <circle cx={x} cy={y} r={on ? 6 : 4.5} fill={s.key && stats.length ? kindColor(s.key) : "var(--halo)"} stroke={on ? "var(--hand)" : "var(--midnight)"} strokeWidth={on ? 2 : 1.5} />
          </g>
        );
      })}
    </svg>
  );
}

function categoryColor(p: ParsedWhen): string {
  switch (whenCategory(p)) {
    case "exactDM": return GOOD;
    case "yearApprox": return "var(--series-2)";
    case "range": return "var(--series-5)";
    case "stage": return "var(--series-8)";
    default: return QUIET;
  }
}

export function AllArchiveView({ matches, rows, all, book, select, edit, ctx }: InnerProps) {
  const now = useMemo(() => Date.now(), [rows]);
  const [basis, setBasis] = useState<TimeBasis>("created");
  const [gran, setGran] = useState<Granularity>("month");
  const [scope, setScope] = useState<"latest" | "all">("latest");
  const [sel, setSel] = useState<{ row: string | null; col: string | null }>({ row: null, col: null });
  const [page, setPage] = useState(0);
  const drillRef = useRef<HTMLDivElement | null>(null);

  const kindOrder = useMemo(() => [...new Set([...(ctx.kinds || []), ...(book.kinds || [])])], [ctx.kinds, book.kinds]);
  const allVersions = useMemo(() => Object.values(all), [all]);
  const whenCache = useMemo(() => {
    const m = new Map<string, ParsedWhen>();
    for (const r of allVersions) m.set(r.key, parseFuzzyWhen(r.when, r.created));
    return m;
  }, [allVersions]);
  const parsedOf = (r: SnapshotRecord) => whenCache.get(r.key) ?? parseFuzzyWhen(r.when, r.created);
  const scopedLatest = useMemo(() => matches.filter((r) => r && r.key), [matches]);
  const sourceRecords = useMemo(() => (scope === "all" ? allVersions : scopedLatest), [scope, allVersions, scopedLatest]);
  const model = useMemo(
    () => buildHeatmap(sourceRecords, kindOrder, { basis, gran, maxCols: MAX_COLS, whenCache }),
    [sourceRecords, kindOrder, basis, gran, whenCache],
  );
  const stats = useMemo(() => kindStats(scopedLatest, kindOrder, now, ctx), [scopedLatest, kindOrder, now, ctx]);
  const statsByKind = useMemo(() => new Map(stats.map((s) => [s.key, s])), [stats]);
  const presentKinds = useMemo(() => stats.filter((s) => s.count > 0), [stats]);

  useEffect(() => {
    setSel({ row: null, col: null });
    setPage(0);
  }, [basis, gran, scope]);
  useEffect(() => { setPage(0); }, [sel.row, sel.col]);

  const ringData = useMemo(() => {
    const byKind = new Map<string, SnapshotRecord[]>();
    for (const r of scopedLatest) {
      const arr = byKind.get(r.kind);
      if (arr) arr.push(r); else byKind.set(r.kind, [r]);
    }
    let minFrac = Infinity, maxFrac = -Infinity;
    const raw = presentKinds.map((s) => {
      const list = byKind.get(s.key) ?? [];
      let lo = Infinity, hi = -Infinity, anyYear = false;
      for (const r of list) {
        const p = parsedOf(r);
        if (p.axisYear === null) continue;
        anyYear = true;
        const y0 = p.axisYear + (p.month ? (p.month - 1) / 12 : 0);
        const y1 = p.axisYear + (p.month ? p.month / 12 : 1);
        lo = Math.min(lo, y0); hi = Math.max(hi, y1);
      }
      let fallback: number | null = null;
      if (!anyYear) {
        let newest = -Infinity;
        for (const r of list) { const t = Date.parse(r.created); if (!Number.isNaN(t)) newest = Math.max(newest, t); }
        if (Number.isFinite(newest)) fallback = new Date(newest).getFullYear() + 0.5;
      }
      if (anyYear) { minFrac = Math.min(minFrac, lo); maxFrac = Math.max(maxFrac, hi); }
      if (fallback !== null) { minFrac = Math.min(minFrac, fallback); maxFrac = Math.max(maxFrac, fallback + 0.5); }
      const spanText = anyYear
        ? (Math.floor(lo) === Math.ceil(hi) - 1 ? `${Math.floor(lo)} 年` : `${Math.floor(lo)}–${Math.ceil(hi) - 1}`)
        : fallback !== null ? `仅保存于 ${Math.floor(fallback)} 年（发生时间未定位）` : "暂无可用时间";
      return {
        key: s.key, color: kindColor(s.key), a0: anyYear ? lo : null, a1: anyYear ? hi : null,
        fallback: anyYear ? null : fallback, count: s.count, spanText,
      } as RingTrack;
    });
    const span = Number.isFinite(minFrac) && Number.isFinite(maxFrac)
      ? { from: Math.floor(minFrac), to: Math.max(Math.floor(minFrac), Math.ceil(maxFrac) - 1) }
      : null;
    return { tracks: raw, span };
  }, [presentKinds, scopedLatest, whenCache]);

  const summary = useMemo(() => {
    let exact = 0, fuzzy = 0, outLinks = 0, isolated = 0, review = 0, recentWeek = 0;
    const weekAgo = now - 7 * DAY;
    for (const r of rows) {
      const p = whenCache.get(r.key) ?? parseFuzzyWhen(r.when, r.created);
      if (whenCategory(p) === "exactDM") exact++; else fuzzy++;
      outLinks += (r.links || []).length;
      if ((r.links || []).length === 0 && (ctx.uidBacklinks.get(r.uid)?.length ?? 0) === 0) isolated++;
      if (r.review) review++;
      const t = Date.parse(r.created);
      if (!Number.isNaN(t) && t >= weekAgo) recentWeek++;
    }
    const precisionCounts: Record<string, number> = { exactDM: 0, yearApprox: 0, range: 0, stage: 0, blank: 0 };
    for (const r of scopedLatest) precisionCounts[whenCategory(parsedOf(r))]++;
    return { exact, fuzzy, outLinks, isolated, review, recentWeek, precisionCounts };
  }, [rows, scopedLatest, whenCache, now, ctx]);

  const colLabel = (key: string | null) => {
    if (!key) return "全部时段";
    return model.cols.find((c) => c.key === key)?.label ?? (key === "__older" ? "更早" : key === "__undated" ? (basis === "created" ? "无法解析" : "模糊/未填") : key);
  };

  const drillList = useMemo(() => {
    if (!sel.row && !sel.col) return null;
    let list: SnapshotRecord[];
    if (sel.col) {
      const inCol = model.colRecords.get(sel.col) ?? [];
      list = sel.row ? inCol.filter((r) => r.kind === sel.row) : [...inCol];
    } else {
      list = sourceRecords.filter((r) => r.kind === sel.row).sort((a, b) => (b.created || "").localeCompare(a.created || ""));
    }
    return list;
  }, [sel, model, sourceRecords]);

  const trendParts = useMemo(() => model.cols.map((c) => ({
    key: c.key,
    label: c.special === "older" ? "更早" : c.special === "undated" ? (basis === "created" ? "异常" : "模糊") : gran === "year" ? c.key : c.key.slice(2).replace("-", gran === "quarter" ? "Q" : "-"),
    fullLabel: colLabel(c.key),
    value: sel.row ? (model.cells.get(`${sel.row}|${c.key}`)?.length ?? 0) : (model.colTotals.get(c.key) ?? 0),
    color: sel.row ? kindColor(sel.row) : c.special === "undated" ? WARN : c.special === "older" ? QUIET : GOOD,
  })), [model, sel.row, basis, gran]);

  const scrollToDrill = () => {
    if (typeof requestAnimationFrame !== "function") return;
    requestAnimationFrame(() => {
      try { drillRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch { /* older WebView */ }
    });
  };
  const pickCell = (row: string | null, col: string | null) => {
    setSel((prev) => {
      if (row === prev.row && col === prev.col) return { row: null, col: null };
      if (row !== null && col === null && prev.col !== null) return { row, col: null };
      return { row, col };
    });
    scrollToDrill();
  };
  const clearSel = () => { setSel({ row: null, col: null }); setPage(0); };

  if (rows.length === 0) {
    const firstKind = kindOrder.includes("经历") ? "经历" : (kindOrder[0] || "经历");
    return (
      <QuietGuide icon={BookOpen} title="全部档案还是空的"
        body="这里的热力图、发生时间跨度、版本留存与关联结构都只根据真实记录计算，不会填入示例或伪造指标。"
        steps={["写下一段经历或一位人物；发生时间可以留空，也可以写「去年」「约 2020 年」「小学时」等模糊描述。", "修订只新增版本、不覆盖旧版；保存后即可在上方查看时间分布与关联。"]}
        actions={<button type="button" className="action primary" onClick={() => edit({ kind: firstKind })}>写一条新记录</button>} />
    );
  }

  return (
    <div className="flex flex-col gap-5 min-w-0">
      <SearchScopeNote shown={matches.length} total={rows.length} unit="条最新记录" />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 min-w-0">
        <StatTile label="当前最新记录" value={rows.length} unit="条" icon={Layers}
          sub={`含全部版本共 ${allVersions.length} 个文件 · 近 7 天保存 ${summary.recentWeek} 条`} />
        <StatTile label="发生时间可精确到月/日" value={summary.exact} unit="条" icon={History}
          sub={`约年份/区间/原话/未填 ${summary.fuzzy} 条`} onClick={() => { setBasis("when"); setGran("year"); }}
          active={basis === "when"} />
        <StatTile label="记录间关联（links）" value={summary.outLinks} unit="条" icon={Link2}
          sub={`无关联且未被引用 ${summary.isolated} 条`} />
        <StatTile label="标记待复核" value={summary.review} unit="条" icon={Sparkles}
          sub="判断依据有新版或成果证据待核" />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] gap-5 items-start">
        <Section name="archive-corpus" accent="var(--series-6)">
          <SectionHead icon={Database} accent="var(--series-6)" title="全库构成与时间跨度"
            meta={`${scopedLatest.length} 条 · ${presentKinds.length}/${stats.length} 类有记录`} />
          <p className="m-0 text-[13.5px] leading-relaxed text-ash">
            {summary.recentWeek > 0 ? `近 7 天保存了 ${summary.recentWeek} 条最新记录。` : "近 7 天还没有新保存的记录。"}
            {" "}点选类型可联动下方热力图与下钻列表；年份跨度按可解析的「发生时间」绘制，不含区间与时期原话。
          </p>
          <div className="grid gap-5 grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)] items-start">
            <div className="flex flex-col gap-4 min-w-0">
              {ringData.span ? <YearsRing tracks={ringData.tracks} total={scopedLatest.length} span={ringData.span} /> : null}
              <div className="flex flex-col gap-2 min-w-0">
                <span className="text-[12px] font-semibold text-pewter">类型占比</span>
                <SegmentBar name="archive-kinds" label="各类型当前记录占比" height={9}
                  parts={presentKinds.map((s) => ({ key: s.key, label: s.key, value: s.count, color: kindColor(s.key) }))} />
                <Legend parts={presentKinds.map((s) => ({ key: s.key, label: s.key, value: s.count, color: kindColor(s.key) }))} />
              </div>
              <div className="flex flex-col gap-1.5 min-w-0">
                <span className="text-[12px] font-semibold text-pewter">各类型最近一次保存（对数刻度）</span>
                <RecencyStrip stats={presentKinds} activeKind={sel.row} onPick={(k) => pickCell(k, null)} />
              </div>
            </div>

            <ul className="flex flex-col gap-1 min-w-0 m-0 p-0 list-none" aria-label="各类型记录">
              <li className="min-w-0">
                <button type="button" aria-pressed={sel.row === null}
                  onClick={() => { setSel({ row: null, col: sel.col }); setPage(0); }}
                  className="w-full text-left flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-md px-2.5 py-1.5 cursor-pointer min-w-0"
                  style={{ background: sel.row === null ? tint("var(--halo)", 8) : "transparent", boxShadow: sel.row === null ? "inset 0 0 0 1px var(--line-2)" : undefined }}>
                  <Database className="w-4 h-4 shrink-0 self-center text-halo" strokeWidth={1.8} aria-hidden="true" />
                  <span className="text-[14px] font-bold text-halo">全部类型</span>
                  <span className="ml-auto font-mono text-[14px] text-halo tabular-nums">{scopedLatest.length}</span>
                  <span className="font-mono text-[12px] text-pewter w-[38px] text-right">100%</span>
                </button>
              </li>
              {stats.map((s) => {
                const Icon = kindIcon(s.key);
                const active = sel.row === s.key;
                const share = scopedLatest.length ? Math.round((s.count / scopedLatest.length) * 100) : 0;
                return (
                  <li key={s.key} className="min-w-0">
                    <button type="button" aria-pressed={active} onClick={() => pickCell(active ? null : s.key, null)}
                      title={`筛选类型：${s.key}（再次点击取消）`}
                      className="w-full text-left flex flex-col gap-1 rounded-md px-2.5 py-1.5 cursor-pointer min-w-0 transition-colors hover:bg-[color:var(--surface-3)]"
                      style={{ background: active ? tint(kindColor(s.key), 14) : "transparent", boxShadow: active ? `inset 0 0 0 1px ${tint(kindColor(s.key), 45)}` : undefined }}>
                      <span className="flex items-baseline gap-2 min-w-0">
                        <Icon className="w-4 h-4 shrink-0 self-center" strokeWidth={1.8} style={{ color: kindColor(s.key) }} aria-hidden="true" />
                        <span className="text-[14px] font-semibold text-bone min-w-0">{s.key}</span>
                        <span className="ml-auto font-mono text-[14px] text-halo tabular-nums whitespace-nowrap">{s.count}</span>
                        <span className="font-mono text-[12px] text-pewter w-[38px] text-right whitespace-nowrap">{share}%</span>
                      </span>
                      <span className="block h-[5px] rounded-full overflow-hidden" style={{ background: tint(kindColor(s.key), 12) }} aria-hidden="true">
                        <span className="block h-full rounded-full" style={{ width: `${s.count ? Math.max(3, share) : 0}%`, background: kindColor(s.key) }} />
                      </span>
                      <span className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[12px] text-ash leading-snug">
                        <span className="whitespace-nowrap">发生 {s.minWhenYear !== null ? `${s.minWhenYear}${s.maxWhenYear !== s.minWhenYear ? `–${s.maxWhenYear}` : ""}` : "未标年份"}</span>
                        <span className="whitespace-nowrap">{s.daysSinceSave === null ? "保存时间未知" : `最近保存 ${agoWords(s.daysSinceSave)}`}</span>
                        {s.approxOrMissingWhen > 0 && <span className="whitespace-nowrap text-pewter">{s.approxOrMissingWhen} 条时间非精确到月/日</span>}
                        {s.citedIn > 0 && <span className="whitespace-nowrap text-pewter">被引用 {s.citedIn} 次</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </Section>

        <Section name="archive-preserve" accent="var(--series-4)">
          <SectionHead icon={History} accent="var(--series-4)" title="时间精度与版本留存" meta="真实字段 · 不猜测" />
          <div className="flex flex-col gap-2 min-w-0">
            <span className="text-[12px] font-semibold text-pewter">发生时间（when）在原话中的精度分布</span>
            <Columns name="when-precision" label="发生时间精度分布" height={86}
              parts={WHEN_CATEGORY_META.filter((m) => m.key !== "all").map((m) => ({
                key: m.key, label: m.label, value: summary.precisionCounts[m.key] ?? 0, color: m.color,
              }))} />
            <p className="m-0 text-[12px] leading-relaxed text-pewter">
              「精确到日/月」只统计能解析到月或日的原话；约年份、跨年份区间、如「小学时」的时期原话与未填各归其类，不会硬折算成某一天。
            </p>
          </div>
          <div className="border-t border-[color:var(--line-1)] pt-3 min-w-0">
            <DonutKey name="versions" size={104} centre={Math.max(allVersions.length, rows.length)} sub="文件版本"
              label={`全库共 ${Math.max(allVersions.length, rows.length)} 个版本，其中当前最新 ${rows.length} 个、历史旧版 ${Math.max(0, allVersions.length - rows.length)} 个`}
              parts={[
                { key: "latest", label: "当前最新版", value: rows.length, color: GOOD },
                { key: "old", label: "历史旧版本", value: Math.max(0, allVersions.length - rows.length), color: WARN },
              ]} />
            <p className="m-0 mt-3 text-[12px] leading-relaxed text-pewter">
              修订只新增版本、不覆盖旧版。下方热力图可切换「含历史版本」，按每个版本的保存时间查看全库变更节奏。
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 border-t border-[color:var(--line-1)] pt-3 text-[12px] min-w-0">
            <div className="min-w-0">
              <div className="text-pewter">被其他最新记录引用</div>
              <div className="font-mono text-[16px] text-halo">{rows.filter((r) => (ctx.uidBacklinks.get(r.uid)?.length ?? 0) > 0).length} <span className="text-pewter text-xs">条</span></div>
            </div>
            <div className="min-w-0">
              <div className="text-pewter">孤立记录（无关联也未被引）</div>
              <div className="font-mono text-[16px] text-halo">{summary.isolated} <span className="text-pewter text-xs">条</span></div>
            </div>
          </div>
        </Section>
      </div>

      <Section name="archive-heatmap" accent="var(--hand)">
        <SectionHead icon={Grid3X3} accent="var(--hand)" title="全库热力与趋势分布"
          meta={`${basis === "created" ? "按记录保存时间" : "按发生时间"} · ${scope === "all" ? `${sourceRecords.length} 个版本` : `${sourceRecords.length} 条最新版`}`}
          actions={sel.row || sel.col ? (
            <button type="button" className="action !py-1 !px-2.5 text-xs" onClick={clearSel}><RotateCcw size={13} />清除选中</button>
          ) : undefined} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="时间依据">
            <span className="text-[12px] font-semibold text-pewter">时间依据</span>
            <FilterChip label="保存时间 created" active={basis === "created"} color={GOOD} onClick={() => setBasis("created")}
              title="每条记录版本的保存时间戳，精确且所有记录都有" />
            <FilterChip label="发生时间 when" active={basis === "when"} color="var(--series-5)"
              onClick={() => { setBasis("when"); if (gran === "month") setGran("year"); }}
              title="记录中填写的发生时间原话；模糊/区间/时期原话不会硬塞入具体年月" />
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="时间粒度">
            <span className="text-[12px] font-semibold text-pewter">粒度</span>
            {(["month", "quarter", "year"] as Granularity[]).map((g) => (
              <FilterChip key={g} label={g === "month" ? "月" : g === "quarter" ? "季度" : "年"} active={gran === g}
                color="var(--series-2)" onClick={() => setGran(g)} />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="版本范围">
            <span className="text-[12px] font-semibold text-pewter">版本</span>
            <FilterChip label="最新版" active={scope === "latest"} color={GOOD} onClick={() => setScope("latest")}
              title="当前最新版记录（受上方搜索筛选影响）" />
            <FilterChip label="含历史版本" active={scope === "all"} color={WARN} onClick={() => setScope("all")}
              title="全库所有文件版本，按每个版本自身的保存/发生时间计入" />
          </div>
        </div>

        {sourceRecords.length === 0 ? (
          <QuietGuide icon={Grid3X3} title="当前范围没有可统计的记录" tone="warn"
            body={rows.length > 0 && matches.length === 0
              ? "上方搜索没有匹配到任何记录；清空搜索词即可恢复全库统计。"
              : "请切换版本范围或先写一条记录。"}
            steps={rows.length > 0 && matches.length === 0 ? ["清空页面顶部的搜索框后，仪表盘会自动恢复全部记录。"] : undefined} />
        ) : (
          <>
            <div className="flex flex-col gap-6 min-w-0">
              <div className="flex flex-col gap-2.5 min-w-0">
                <HeatMatrix name="archive-heat" label="各类型在不同时段内的记录数量热力图"
                  rows={model.rowKinds} cols={model.cols}
                  count={(r, c) => model.cells.get(`${r}|${c}`)?.length ?? 0}
                  colorOf={kindColor} rowLabel={(r) => r} onPick={pickCell} active={sel} />
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-pewter leading-snug">
                  <span>色深按本图单格最大值 {model.max} 条的平方根递增；数字为空表示该格无记录。</span>
                  {model.foldedOlder > 0 && <span>较早记录合并入左端「更早」列（{model.foldedOlder} 条）。</span>}
                </div>
                {model.undatedBreakdown.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="text-[12px] text-pewter">「模糊/未填」列包含：</span>
                    {model.undatedBreakdown.map((b) => (
                      <Capsule key={b.label} color={b.color}>{b.label} {b.value}</Capsule>
                    ))}
                    <span className="text-[12px] text-pewter">点该列标题可逐条核对原话。</span>
                  </div>
                )}
              </div>
              <div className="flex flex-col gap-2.5 min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="text-[12px] font-semibold text-pewter">
                    {sel.row ? `「${sel.row}」各时段记录数` : "全部类型各时段记录数"}
                  </span>
                  <span className="font-mono text-[12px] text-ash tabular-nums">
                    合计 {trendParts.reduce((s, p) => s + p.value, 0)} 条
                  </span>
                </div>
                <Columns name="archive-trend" label="各时段记录数量趋势" height={104} parts={trendParts}
                  activeKey={sel.col} onPick={(colKey) => pickCell(sel.row, colKey === sel.col ? null : colKey)} />
                <p className="m-0 text-[12px] leading-relaxed text-pewter">
                  {basis === "created"
                    ? "按每版记录的保存时间分桶；点任一柱或热力格可下钻查看具体记录。"
                    : gran === "year"
                      ? "按发生时间原话的年份分桶：「约」与相对时间（如「去年」按本版保存日期推算）落入对应年份并保留原话；区间、时期原话与未填统一放入「模糊/未填」列。"
                      : "按月/季度分桶时，只有原话明确到月的发生时间才进入对应月格；仅年份、区间、时期原话与未填统一放入「模糊/未填」列。"}
                </p>
              </div>
            </div>
          </>
        )}
      </Section>

      <div ref={drillRef} className="scroll-mt-4 min-w-0">
        <Section name="archive-drill" accent={sel.row || sel.col ? "var(--series-3)" : "var(--series-2)"}>
          <SectionHead icon={Activity} accent={sel.row || sel.col ? "var(--series-3)" : "var(--series-2)"}
            title={sel.row || sel.col ? `下钻：${sel.row ?? "全部类型"} × ${colLabel(sel.col)}` : "近期记录预览"}
            meta={drillList ? `${drillList.length} 条` : "未选择筛选 · 显示最新 8 条"}
            actions={sel.row || sel.col ? (
              <button type="button" className="action !py-1 !px-2.5 text-xs" onClick={clearSel}><RotateCcw size={13} />清除下钻</button>
            ) : undefined} />
          {drillList ? (
            drillList.length === 0 ? (
              <QuietGuide icon={Grid3X3} title="该组合下暂无记录" tone="quiet"
                body="当前类型与时段（或当前搜索/版本范围）没有同时命中的记录。"
                actions={<button type="button" className="action" onClick={clearSel}>清除下钻</button>} />
            ) : (
              <>
                {sel.col === "__undated" && (
                  <p className="m-0 text-[12.5px] leading-relaxed text-ash">
                    此列保留的是尚未定位到单个时间格的真实记录；每行都显示发生时间原话，未做猜测。
                  </p>
                )}
                {(() => {
                  const pg = slicePage(drillList, page, PAGE_SIZE);
                  return (
                    <>
                      <div className="flex flex-col gap-1.5 min-w-0">
                        {pg.items.map((r) => {
                          const p = parsedOf(r);
                          const latest = ctx.latestByUid.get(r.uid);
                          const isOld = !!latest && latest.key !== r.key;
                          return (
                            <RecordLine key={r.key} record={r} onOpen={select}
                              dateField={basis === "when" ? "when" : "created"}
                              versionTag={isOld ? `旧版 v${r.version} · 当前 v${latest!.version}` : undefined}
                              badges={
                                <>
                                  {r.review && <Capsule color={WARN}>待复核</Capsule>}
                                  {basis === "when" && <Capsule color={categoryColor(p)}>{p.label}</Capsule>}
                                  {(basis === "when" ? p.raw : "").trim() !== (basis === "when" ? p.label : "") && basis === "when" && p.precision === "text" && (
                                    <span className="text-[11.5px] text-pewter break-words">原话保留，未折算公历年份</span>
                                  )}
                                </>
                              } />
                          );
                        })}
                      </div>
                      <Pager page={pg.page} size={PAGE_SIZE} total={drillList.length} onPage={setPage} name="archive-drill" />
                      <p className="m-0 text-[12px] text-pewter">点击任意记录可打开对应精确版本（旧版也会原样打开）。</p>
                    </>
                  );
                })()}
              </>
            )
          ) : (
            <>
              <div className="flex flex-col gap-1.5 min-w-0">
                {scopedLatest.slice(0, 8).map((r) => (
                  <RecordLine key={r.key} record={r} onOpen={select} dateField={basis === "when" ? "when" : "created"}
                    badges={r.review ? <Capsule color={WARN}>待复核</Capsule> : undefined} />
                ))}
              </div>
              {scopedLatest.length === 0 && (
                <QuietGuide icon={Grid3X3} title="当前搜索没有匹配的记录" tone="warn"
                  body="清空上方搜索框即可查看全库记录；也可以直接点上方新记录按钮写下一条。" />
              )}
              <p className="m-0 text-[12px] text-pewter">
                点上方热力格、行名、列标题或趋势柱可下钻到对应记录；点下方类型通道可只看该类型。
              </p>
            </>
          )}
        </Section>
      </div>
    </div>
  );
}


