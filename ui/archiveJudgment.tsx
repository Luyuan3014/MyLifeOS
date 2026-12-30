/* 「判断」 dashboard: status distribution, evidence relations and review kanban.
 * Ported/adapted from LifeOS Pulse (b0f3e245) in artifacts/pulse-ref/src/:
 *   app/review/page.tsx & ReviewViews.tsx (DonutKey, SourceBars, Columns/ageParts, queue filter chips, collapsed Closed, Pager)
 *   app/atlas/atlasMarks.tsx             (HeatMatrix, BarRow — interactive adaptations in ui/pulse/ArchiveMarks.tsx)
 *   app/risk/RiskViews.tsx               (CountTile/CoverBars status tone vocabulary)
 * Status semantics mirror core/archive.blood needs_review, core/evidence.blood resolve_evidence, and ui/achievements.tsx. */
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, BookOpen, ChevronDown, ChevronUp, GitBranch, Grid3X3, ListChecks, Scale, Sparkles } from "lucide-react";
import {
  BAD, GOOD, INFER, QUIET, WARN, JUDGMENT_FLAGS, JUDGMENT_LANES, boardFilterKey, clip, createdAgeParts,
  evidenceStatusColor, experienceCitationStats, headingOf, judgmentHasFlag, judgmentProfile, judgmentStateColor,
  matchBoardFilter,
  type BoardFilter, type EvidenceLink, type JudgmentFlagKey, type JudgmentLane, type JudgmentProfile, type RelationIndex,
} from "./archiveModel";
import { Capsule, Legend, Section, SectionHead, SegmentBar } from "./pulse/marks";
import { StatTile } from "./pulse/chrome";
import { BarRow, Columns, DonutKey, FilterChip, HeatMatrix, PagedList, QuietGuide, RecordLine, SourceBars } from "./pulse/ArchiveMarks";
import { SearchScopeNote, type InnerProps } from "./archiveCommon";
import type { SnapshotRecord } from "./bridge";

const LANE_PAGE = 8;

function laneMeta(lane: JudgmentLane) {
  return JUDGMENT_LANES.find((l) => l.key === lane) ?? JUDGMENT_LANES[1];
}

function EvidenceLinkRow({ l, select }: { l: EvidenceLink; select: (key: string) => void }) {
  const t = l.target;
  return (
    <div className="rounded-md px-2.5 py-2 min-w-0 flex flex-col gap-1"
      style={{ background: tintBg(l.color), boxShadow: `inset 0 0 0 1px ${tintBorder(l.color)}` }}>
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] min-w-0">
        <Capsule color={l.color} title={l.note}>{l.status}</Capsule>
        <span className="text-pewter break-words">{l.origin}</span>
        {t && <span className="ml-auto font-mono text-pewter">v{t.version}</span>}
      </div>
      {l.exists && t ? (
        <button type="button" className="text-left text-[12.5px] text-bone hover:text-halo cursor-pointer min-w-0" onClick={() => select(l.key)} title={`打开精确版本 ${l.key}`}>
          <span className="line-clamp-2 break-words">{headingOf(t.body)}</span>
        </button>
      ) : (
        <div className="font-mono text-[11.5px] text-pewter break-all">{l.key}</div>
      )}
      {l.role === "judgment" && t && (
        <span className="text-[11.5px] text-ash">该判断当前状态：{t.state}{t.review ? "（自身依据有新版待复核）" : ""}</span>
      )}
      {l.stale && t ? (
        <p className="m-0 text-[11.5px] leading-snug text-pewter break-words">
          所引为第 {t.version} 版，最新已是第 {l.latest?.version} 版。旧链接仍指向旧版，不会自动替换。
        </p>
      ) : l.note ? (
        <p className="m-0 text-[11.5px] leading-snug text-pewter break-words">{l.note}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3 text-[11.5px] pt-0.5">
        {l.exists && <button type="button" className="font-semibold text-glow hover:underline cursor-pointer" onClick={() => select(l.key)}>打开所引精确版</button>}
        {l.stale && l.latest && (
          <button type="button" className="text-pewter hover:text-halo hover:underline cursor-pointer" onClick={() => select(l.latest!.key)}>对照最新版 v{l.latest.version}</button>
        )}
      </div>
    </div>
  );
}

const tintBg = (c: string) => `color-mix(in srgb, ${c} 6%, transparent)`;
const tintBorder = (c: string) => `color-mix(in srgb, ${c} 20%, transparent)`;

function laneHint(p: JudgmentProfile): string | null {
  switch (p.lane) {
    case "review": return "直接引用的依据已有新版。在下方详情点「修订」，核对并另存新版本；不会自动改引。";
    case "check": return p.withdrawnRefs > 0
      ? "引用了已撤回的推断（后端 r.review 不检测此项）：撤回内容不能作为有效依据。"
      : !p.hasExpBasis ? "缺少经历类依据：判断需要至少一条关联的经历原文支撑。" : "含缺失或无效的关联编号，需重新核对选择。";
    case "pending": return "状态为「待确认」：属于本人尚未确认的推断。核对经历后可在修订时调整状态。";
    default: return null;
  }
}

function JudgmentCard({ p, select, expanded, onToggle }: {
  p: JudgmentProfile; select: (key: string) => void; expanded: boolean; onToggle: () => void;
}) {
  const lm = laneMeta(p.lane);
  const r = p.record;
  const lines = r.body.split(/\r?\n/);
  const first = lines.find((l) => l.trim()) || "（正文为空）";
  const rest = lines.filter((l) => l.trim() && l.trim() !== first).join(" ").trim();
  const hint = laneHint(p);
  return (
    <article className="rounded-lg p-3 min-w-0 flex flex-col gap-2"
      style={{ background: "var(--surface-2)", boxShadow: `inset 3px 0 0 ${lm.color}, inset 0 0 0 1px var(--line-1)` }}>
      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
        <Capsule color={judgmentStateColor(p.state)}>{p.state || "无状态"}</Capsule>
        {p.review && <Capsule color={WARN} title="后端 needs_review 标记：未撤回判断引用的精确版本已有新版">待复核</Capsule>}
        {p.withdrawnRefs > 0 && <Capsule color={BAD}>引撤回 {p.withdrawnRefs}</Capsule>}
        {!p.hasExpBasis && <Capsule color={BAD}>缺经历依据</Capsule>}
        {p.missingRefs > 0 && <Capsule color={BAD}>缺失 {p.missingRefs}</Capsule>}
        {p.expStale > 0 && <Capsule color={WARN}>旧版经历 {p.expStale}</Capsule>}
        {p.unconfirmedRefs > 0 && <Capsule color={INFER} title="引用了状态仍为「待确认」的判断">引未确认 {p.unconfirmedRefs}</Capsule>}
        <span className="ml-auto font-mono text-[11px] text-pewter">v{r.version}</span>
      </div>
      <button type="button" className="w-full text-left cursor-pointer min-w-0 group" onClick={() => select(r.key)} title={`打开判断详情：${r.key}`}>
        <span className="block text-[14px] font-semibold text-bone group-hover:text-halo leading-snug break-words line-clamp-2">{first}</span>
        {rest && <span className="block mt-1 text-[12px] text-ash leading-snug break-words line-clamp-2">{rest}</span>}
      </button>
      <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[11px] text-pewter">
        <span className="break-words">保存 {r.created.slice(0, 10)}</span>
        {r.when && <span className="break-words">发生：{r.when}</span>}
      </div>
      <div className="text-[11.5px] text-ash flex flex-wrap gap-x-2.5 gap-y-0.5">
        <span>经历依据 {p.expCount}（当前 {p.expCurrent} / 旧版 {p.expStale}）</span>
        {p.nonExpRefs > 0 && <span className="text-pewter">非经历补充 {p.nonExpRefs}</span>}
      </div>
      {hint && <p className="m-0 text-[11.5px] leading-snug text-ash rounded px-2 py-1" style={{ background: tintBg(lm.color) }}>{hint}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <button type="button" onClick={() => select(r.key)} className="inline-flex items-center gap-1 text-[12px] font-semibold text-glow hover:underline cursor-pointer">
          详情/修订 <ArrowRight size={12} />
        </button>
        <button type="button" aria-expanded={expanded} onClick={onToggle}
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[12px] font-semibold text-ash hover:text-halo hover:bg-[color:var(--surface-3)] cursor-pointer"
          style={{ boxShadow: "inset 0 0 0 1px var(--line-2)" }}>
          证据关系 ({p.links.length}) {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>
      </div>
      {expanded && (
        <div className="mt-1 pt-2 border-t border-[color:var(--line-1)] flex flex-col gap-2 min-w-0">
          {p.links.length === 0 ? (
            <p className="m-0 text-[12px] text-pewter">该记录没有任何「关联」。按档案规则，判断至少需要一条经历依据。</p>
          ) : (
            <PagedList items={p.links} size={5} name={`j-links-${r.key}`} getKey={(l) => l.key}
              render={(l) => <EvidenceLinkRow key={l.key} l={l} select={select} />} />
          )}
          <p className="m-0 text-[11px] text-pewter leading-snug">
            状态名称与配色同「成果」证据核对一致（core/evidence.blood）。所有按钮均打开精确版本（含旧版）；修改状态或引用请通过详情「修订」保存新版本。
          </p>
        </div>
      )}
    </article>
  );
}

interface JudgerCitedItem {
  uid: string;
  latest?: SnapshotRecord;
  activeCiters: number;
  staleCiters: number; // unique non-withdrawn citing judgments that referenced an older version of this judgment
}

export function JudgmentArchiveView({ matches, rows, book, select, edit, ctx }: InnerProps) {
  const jAll = useMemo(() => rows.filter((r) => r.kind === "判断"), [rows]);
  const jMatches = useMemo(() => matches.filter((r) => r.kind === "判断"), [matches]);
  const now = useMemo(() => Date.now(), [jAll]);
  const profiles = useMemo(() => jMatches.map((r) => judgmentProfile(r, ctx)), [jMatches, ctx]);
  const [boardFilter, setBoardFilter] = useState<BoardFilter>({ kind: "all" });
  const [expandedCards, setExpandedCards] = useState<Set<string>>(new Set());
  const [showWithdrawn, setShowWithdrawn] = useState(false);

  useEffect(() => { setBoardFilter({ kind: "all" }); }, [book.folder]);

  const stateOrder = useMemo(() => {
    const base = ctx.states?.length ? [...ctx.states] : ["待确认", "已确认", "已撤回"];
    for (const p of profiles) if (!base.includes(p.state)) base.push(p.state);
    return base;
  }, [ctx.states, profiles]);

  const activeProfiles = useMemo(() => profiles.filter((p) => p.lane !== "withdrawn"), [profiles]);
  const withdrawnProfiles = useMemo(() => profiles.filter((p) => p.lane === "withdrawn"), [profiles]);

  const stateParts = useMemo(() => stateOrder.map((s) => ({
    key: s, label: s, value: profiles.filter((p) => p.state === s).length, color: judgmentStateColor(s),
  })), [stateOrder, profiles]);

  const sourceRows = useMemo(() => JUDGMENT_LANES.filter((l) => l.key !== "withdrawn" && (l.key !== "other" || activeProfiles.some((p) => p.lane === "other")))
    .map((l) => ({ key: l.key, label: l.title, value: activeProfiles.filter((p) => p.lane === l.key).length, color: l.color, hint: l.hint })), [activeProfiles]);

  const laneSegmentParts = useMemo(() => [...JUDGMENT_LANES.filter((l) => l.key !== "withdrawn" && (l.key !== "other" || activeProfiles.some((p) => p.lane === "other")))
    .map((l) => ({ key: l.key, label: l.title, value: activeProfiles.filter((p) => p.lane === l.key).length, color: l.color })),
    ...(withdrawnProfiles.length > 0 ? [{ key: "withdrawn", label: "已撤回", value: withdrawnProfiles.length, color: QUIET }] : [])], [activeProfiles, withdrawnProfiles]);

  const ageParts = useMemo(() => createdAgeParts(activeProfiles.map((p) => p.record), now), [activeProfiles, now]);

  const matrixCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of profiles) {
      for (const f of JUDGMENT_FLAGS) {
        if (judgmentHasFlag(p, f.key)) {
          const k = `${p.state}|${f.key}`;
          m.set(k, (m.get(k) ?? 0) + 1);
        }
      }
    }
    return m;
  }, [profiles]);

  const expCitations = useMemo(() => experienceCitationStats(jAll, ctx).filter((s) => s.activeCitations > 0 || s.withdrawnCitations > 0), [jAll, ctx]);

  const citedJudgments = useMemo(() => {
    const acc = new Map<string, { active: Set<string>; stale: Set<string> }>();
    for (const r of jAll) {
      if (r.state === "已撤回") continue;
      const seen = new Set<string>();
      for (const k of r.links || []) {
        const t = ctx.all[k];
        if (!t || t.kind !== "判断" || t.uid === r.uid || seen.has(t.uid)) continue;
        seen.add(t.uid);
        let a = acc.get(t.uid);
        if (!a) { a = { active: new Set(), stale: new Set() }; acc.set(t.uid, a); }
        a.active.add(r.key);
        if (ctx.latestByUid.get(t.uid)?.key !== k) a.stale.add(r.key);
      }
    }
    const out: JudgerCitedItem[] = [];
    for (const [uid, a] of acc) {
      out.push({ uid, latest: ctx.latestByUid.get(uid), activeCiters: a.active.size, staleCiters: a.stale.size });
    }
    return out.sort((a, b) => b.activeCiters - a.activeCiters || (b.latest?.created ?? "").localeCompare(a.latest?.created ?? ""));
  }, [jAll, ctx]);

  const filteredActive = useMemo(() => activeProfiles.filter((p) => matchBoardFilter(p, boardFilter, now)), [activeProfiles, boardFilter, now]);
  const filteredWithdrawn = useMemo(() => withdrawnProfiles.filter((p) => matchBoardFilter(p, boardFilter, now)), [withdrawnProfiles, boardFilter, now]);

  const filterDescription = useMemo((): string => {
    const f = boardFilter;
    switch (f.kind) {
      case "all": return "";
      case "lane": return `复核分栏：${laneMeta(f.lane).title}`;
      case "state": return `判断状态：「${f.state}」`;
      case "flag": return `依据特征：${JUDGMENT_FLAGS.find((x) => x.key === f.flag)?.label ?? f.flag}`;
      case "matrix": return `「${f.state}」 × ${JUDGMENT_FLAGS.find((x) => x.key === f.flag)?.label ?? f.flag}`;
      case "age": return `保存时长：${ageParts.find((x) => x.key === f.bucket)?.label ?? f.bucket}`;
      case "exp": {
        const title = clip(headingOf(ctx.latestByUid.get(f.uid)?.body ?? f.uid), 22);
        const mode = f.mode === "current" ? "引用其当前版" : f.mode === "stale" ? "引用其旧版" : "引用其任一版本";
        return `经历「${title}」的未撤回${mode}判断`;
      }
      case "jref": {
        const title = clip(headingOf(ctx.latestByUid.get(f.uid)?.body ?? f.uid), 22);
        return `引用判断「${title}」的判断（推断链下游）`;
      }
    }
  }, [boardFilter, ageParts, ctx]);

  if (jAll.length === 0) {
    const canJudge = (book.kinds || []).includes("判断");
    return (
      <QuietGuide icon={Sparkles} tone="quiet" title="还没有「判断」记录"
        body="判断记录用于优势、偏好与其他推断。状态、证据链与复核看板只使用真实判断记录计算。"
        steps={[
          "判断状态有三种：待确认、已确认、已撤回，由本人在保存修订时选择。",
          "按档案规则，判断至少需要关联一条「经历」作为原文依据；若所引经历之后出了新版，未撤回的判断会标为「待复核」（r.review）。",
        ]}
        actions={canJudge ? <button type="button" className="action primary" onClick={() => edit({ kind: "判断" })}><Sparkles size={15} />写一条判断</button> : undefined} />
    );
  }

  const toggleCard = (key: string) => {
    setExpandedCards((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };
  const pickLane = (lane: JudgmentLane) => {
    setBoardFilter((prev) => (prev.kind === "lane" && prev.lane === lane ? { kind: "all" } : { kind: "lane", lane }));
  };
  const matrixActive = boardFilter.kind === "matrix"
    ? { row: boardFilter.state, col: boardFilter.flag }
    : boardFilter.kind === "state"
      ? { row: boardFilter.state, col: null }
      : boardFilter.kind === "flag"
        ? { row: null, col: boardFilter.flag }
        : { row: null, col: null };
  const hasAttention = activeProfiles.filter((p) => p.lane === "review" || p.lane === "check" || p.lane === "pending").length;

  return (
    <div className="flex flex-col gap-5 min-w-0">
      <SearchScopeNote shown={jMatches.length} total={jAll.length} unit="条最新判断" />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 min-w-0">
        <StatTile label="判断总数（当前范围）" value={profiles.length} unit="条" icon={Scale} sub={`全库最新判断 ${jAll.length} 条`} />
        <StatTile label="待复核（r.review）" value={activeProfiles.filter((p) => p.review).length} unit="条" icon={ListChecks}
          sub={`另 ${activeProfiles.filter((p) => p.lane === "check").length} 条引用需检查`} />
        <StatTile label="已确认" value={activeProfiles.filter((p) => p.state === "已确认").length} unit="条" icon={Sparkles}
          sub={`其中依据需核对 ${activeProfiles.filter((p) => p.state === "已确认" && (p.lane === "review" || p.lane === "check")).length} 条`} />
        <StatTile label="已撤回" value={withdrawnProfiles.length} unit="条" icon={BookOpen}
          sub="不作为有效依据，历史保留" onClick={() => setShowWithdrawn((v) => !v)} active={showWithdrawn} />
      </div>

      {jMatches.length === 0 ? (
        <QuietGuide icon={Scale} tone="warn" title="上方搜索没有匹配的判断"
          body={`全库仍有 ${jAll.length} 条最新判断。清空上方搜索词即可恢复判断状态与复核看板。`} />
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-5 items-start">
            <Section name="j-state" accent="var(--series-5)">
              <SectionHead icon={Scale} accent="var(--series-5)" title="判断状态与保存时长" meta={`${profiles.length} 条判断`} />
              <DonutKey parts={stateParts} name="j-states" size={120} centre={profiles.length} sub="当前判断"
                label={"判断状态分布：" + stateParts.map((p) => `${p.label} ${p.value}`).join("，")}
                activeKey={boardFilter.kind === "state" ? boardFilter.state : null}
                onPick={(s) => setBoardFilter((prev) => (prev.kind === "state" && prev.state === s ? { kind: "all" } : { kind: "state", state: s }))} />
              <div className="flex flex-col gap-2 pt-3 border-t border-[color:var(--line-1)] min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-[12px] font-semibold text-pewter">未撤回判断的本版保存时长</span>
                  <span className="font-mono text-[11.5px] text-ash">{activeProfiles.length} 条</span>
                </div>
                <Columns name="j-age" label="未撤回判断按保存时间距今天数分桶" height={72} parts={ageParts}
                  activeKey={boardFilter.kind === "age" ? boardFilter.bucket : null}
                  onPick={(k) => setBoardFilter((prev) => (prev.kind === "age" && prev.bucket === k ? { kind: "all" } : { kind: "age", bucket: k }))} />
                <p className="m-0 text-[11.5px] text-pewter">按本版保存时间 created 计算；判断何时发生不以保存时间代替。点击图例或柱形可筛选下方看板。</p>
              </div>
            </Section>

            <Section name="j-sources" accent={WARN}>
              <SectionHead icon={ListChecks} accent={WARN} title="复核队列来源（互斥分栏）" meta={`需关注 ${hasAttention} 条`} />
              <SourceBars rows={sourceRows} total={activeProfiles.length}
                active={boardFilter.kind === "lane" ? boardFilter.lane : null} onPick={(k) => pickLane(k as JudgmentLane)} />
              <div className="flex flex-col gap-2 pt-3 border-t border-[color:var(--line-1)] min-w-0">
                <SegmentBar name="j-lane-parts" label="判断按复核分栏分布" parts={laneSegmentParts} height={9} />
                <Legend parts={laneSegmentParts} />
                <p className="m-0 text-[12px] text-pewter leading-relaxed">
                  「依据有新版」完全对应后端 <code className="font-mono">r.review</code>（与主列表「待复核」一致）；「引用需检查」收编未被 r.review 标记但含撤回引用、缺失编号、无效记录或缺少经历依据的记录。点条可下钻筛选。
                </p>
              </div>
            </Section>

            <Section name="j-matrix" accent="var(--series-2)">
              <SectionHead icon={Grid3X3} accent="var(--series-2)" title="状态 × 依据特征" meta="点击格/标题下钻" />
              <HeatMatrix name="j-matrix" label="判断状态与依据特征交叉计数矩阵"
                rows={stateOrder} cols={JUDGMENT_FLAGS.map((f) => ({ key: f.key, label: f.short }))}
                count={(s, f) => matrixCounts.get(`${s}|${f}`) ?? 0}
                colorOf={(s) => judgmentStateColor(s)} rowLabel={(s) => s}
                active={matrixActive}
                onPick={(row, col) => {
                  setBoardFilter((prev) => {
                    if (row === null && col === null) return { kind: "all" };
                    if (row !== null && col !== null) {
                      if (prev.kind === "matrix" && prev.state === row && prev.flag === col) return { kind: "all" };
                      return { kind: "matrix", state: row, flag: col as JudgmentFlagKey };
                    }
                    if (row !== null) return prev.kind === "state" && prev.state === row ? { kind: "all" } : { kind: "state", state: row };
                    if (col !== null) return prev.kind === "flag" && prev.flag === col ? { kind: "all" } : { kind: "flag", flag: col as JudgmentFlagKey };
                    return { kind: "all" };
                  });
                }} />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1 text-[11.5px] text-pewter pt-1">
                {JUDGMENT_FLAGS.map((f) => (
                  <div key={f.key} className="flex items-center gap-1.5 min-w-0">
                    <span aria-hidden className="w-2 h-2 rounded-[2px] shrink-0" style={{ background: f.color }} />
                    <span className="font-semibold text-bone shrink-0">{f.short}</span>
                    <span className="break-words">= {f.label}</span>
                  </div>
                ))}
              </div>
              <p className="m-0 text-[11.5px] text-pewter">同一判断可同时命中多个特征列（列和可能大于总数）；左侧分栏互斥，加「已撤回」合计等于当前范围判断总数。</p>
            </Section>
          </div>

          <Section name="j-kanban" accent={WARN}>
            <SectionHead icon={ListChecks} accent={WARN} title="判断复核看板"
              meta={boardFilter.kind === "all" ? `${activeProfiles.length} 条未撤回` : `筛选命中 ${filteredActive.length} / ${activeProfiles.length}`}
              actions={boardFilter.kind !== "all" ? (
                <button type="button" className="action !py-1 !px-2.5 text-xs" onClick={() => setBoardFilter({ kind: "all" })}>
                  清除筛选 <span aria-hidden>×</span>
                </button>
              ) : undefined} />
            {boardFilter.kind !== "all" && (
              <div className="flex flex-wrap items-center gap-2 rounded-md px-3 py-2 text-[12.5px] text-ash"
                style={{ background: tintBg("var(--hand)"), boxShadow: `inset 0 0 0 1px ${tintBorder("var(--hand)")}` }}>
                <Capsule color="var(--hand)">筛选生效</Capsule>
                <span className="break-words min-w-0">{filterDescription}</span>
                <span className="font-mono text-[11.5px] text-pewter">未撤回命中 {filteredActive.length} 条 · 已撤回命中 {filteredWithdrawn.length} 条</span>
              </div>
            )}

            {activeProfiles.length === 0 ? (
              <QuietGuide icon={ListChecks} tone="quiet" title="当前范围没有未撤回的待处理判断"
                body={withdrawnProfiles.length > 0 ? "全部判断均已撤回；可在下方「已撤回」区查看。" : "暂无未撤回判断。"} />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start min-w-0">
                {JUDGMENT_LANES.filter((l) => l.key !== "withdrawn" && (l.key !== "other" || activeProfiles.some((p) => p.lane === "other"))).map((lane) => {
                  const totalInLane = activeProfiles.filter((p) => p.lane === lane.key).length;
                  const items = filteredActive.filter((p) => p.lane === lane.key);
                  const laneActive = boardFilter.kind === "lane" && boardFilter.lane === lane.key;
                  return (
                    <section key={lane.key} data-jlane={lane.key} aria-label={`${lane.title}，${items.length} 条`}
                      className="rounded-lg p-2.5 min-w-0 flex flex-col gap-2.5"
                      style={{ background: "color-mix(in srgb, var(--surface-1) 75%, transparent)", boxShadow: `inset 0 0 0 1px ${laneActive ? tintBorder(lane.color) : "var(--line-1)"}` }}>
                      <div className="min-w-0 flex flex-col gap-1.5 pb-2 border-b border-[color:var(--line-1)]">
                        <span aria-hidden className="block h-[3px] w-10 rounded-full" style={{ background: lane.color }} />
                        <div className="flex items-baseline justify-between gap-2 min-w-0">
                          <button type="button" aria-pressed={laneActive} onClick={() => pickLane(lane.key)}
                            title={`只看「${lane.title}」一栏（再次点击恢复全部栏）`}
                            className="text-[15px] font-bold text-halo hover:underline cursor-pointer text-left break-words">
                            {lane.title}
                          </button>
                          <span className="font-mono text-[13px] text-ash tabular-nums shrink-0">
                            {items.length === totalInLane ? items.length : `${items.length}/${totalInLane}`}
                          </span>
                        </div>
                        <p className="m-0 text-[11.5px] text-pewter leading-snug break-words">{lane.hint}</p>
                      </div>
                      {items.length === 0 ? (
                        <p className="m-0 py-3 text-center text-[12px] text-pewter rounded-md" style={{ background: "color-mix(in srgb, var(--surface-2) 50%, transparent)" }}>
                          {boardFilter.kind === "all" ? "本栏暂无判断" : "本栏在当前筛选下无匹配"}
                        </p>
                      ) : (
                        <PagedList items={items} size={LANE_PAGE} name={`kanban-${lane.key}`}
                          resetKey={boardFilterKey(boardFilter)} getKey={(p) => p.record.key}
                          render={(p) => (
                            <JudgmentCard key={p.record.key} p={p} select={select}
                              expanded={expandedCards.has(p.record.key)} onToggle={() => toggleCard(p.record.key)} />
                          )} />
                      )}
                    </section>
                  );
                })}
              </div>
            )}
          </Section>

          <Section name="j-withdrawn" accent={QUIET}>
            <SectionHead icon={BookOpen} accent={QUIET} title="已撤回判断（闭合保留）" meta={`${filteredWithdrawn.length} 条`}
              actions={
                <button type="button" className="action !py-1 !px-2.5 text-xs" aria-expanded={showWithdrawn}
                  onClick={() => setShowWithdrawn((v) => !v)}>
                  {showWithdrawn ? "收起" : `展开已撤回（${filteredWithdrawn.length}）`}
                  {showWithdrawn ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>
              } />
            {showWithdrawn && (
              <>
                <p className="m-0 text-[12.5px] text-ash">已撤回的判断不作为有效依据，但文件与历史版本仍完整保留。点击可打开对应版本查看当时正文。</p>
                {filteredWithdrawn.length === 0 ? (
                  <p className="m-0 text-[13px] text-pewter py-2">{boardFilter.kind !== "all" ? "当前筛选条件下没有命中的已撤回判断。" : "目前没有已撤回的判断。"}</p>
                ) : (
                  <PagedList items={filteredWithdrawn} size={12} name="j-withdrawn-list" resetKey={boardFilterKey(boardFilter)}
                    getKey={(p) => p.record.key}
                    render={(p) => (
                      <RecordLine key={p.record.key} record={p.record} onOpen={select}
                        badges={<><Capsule color={QUIET}>已撤回</Capsule><span className="text-[11.5px] text-pewter">原关联 {p.record.links.length} 条（不作为有效依据）</span></>} />
                    )} />
                )}
              </>
            )}
          </Section>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
            <Section name="j-exp-citations" accent="var(--series-6)">
              <SectionHead icon={BookOpen} accent="var(--series-6)" title="经历证据被引排行" meta="全库最新判断统计" />
              {expCitations.length === 0 ? (
                <QuietGuide icon={BookOpen} tone="quiet" title="还没有判断引用经历" body="为判断关联「经历」后，这里会显示哪些经历支撑了最多的推断，以及引用的是当前版还是旧版。" />
              ) : (
                <>
                  <p className="m-0 text-[12px] text-ash">条形长度表示引用该经历的<strong className="text-bone">未撤回判断数量（按判断去重）</strong>；点条形可在上方看板筛选这些判断。</p>
                  <PagedList items={expCitations} size={8} name="j-exp-cite-list" getKey={(s) => s.uid}
                    render={(s) => {
                      const active = boardFilter.kind === "exp" && boardFilter.uid === s.uid && !boardFilter.mode;
                      const max = Math.max(1, ...expCitations.map((x) => x.activeCitations));
                      return (
                        <div key={s.uid} className="rounded-md px-2.5 py-2 min-w-0 flex flex-col gap-1"
                          style={{ boxShadow: "inset 0 0 0 1px var(--line-1)" }}>
                          <BarRow label={s.latest ? headingOf(s.latest.body) : s.uid}
                            note={`(当前版 ${s.currentVersionCitations} · 涉旧版 ${s.staleInvolvedCitations})`}
                            value={s.activeCitations} max={max} color="var(--series-6)" active={active}
                            title={`未撤回判断引用 ${s.activeCitations} 条；点击筛选看板（括号内统计可重叠）`}
                            onClick={() => setBoardFilter((prev) => prev.kind === "exp" && prev.uid === s.uid && !prev.mode
                              ? { kind: "all" } : { kind: "exp", uid: s.uid })} />
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] pl-1">
                            {s.latest && <button type="button" className="text-glow hover:underline cursor-pointer" onClick={() => select(s.latest!.key)}>打开经历</button>}
                            {s.currentVersionCitations > 0 && (
                              <button type="button" className="text-ash hover:text-halo hover:underline cursor-pointer" onClick={() => setBoardFilter({ kind: "exp", uid: s.uid, mode: "current" })}>
                                只看引当前版 {s.currentVersionCitations}
                              </button>
                            )}
                            {s.staleInvolvedCitations > 0 && (
                              <button type="button" className="hover:underline cursor-pointer" style={{ color: WARN }} onClick={() => setBoardFilter({ kind: "exp", uid: s.uid, mode: "stale" })}>
                                只看涉旧版 {s.staleInvolvedCitations}
                              </button>
                            )}
                            {s.withdrawnCitations > 0 && <span className="text-pewter ml-auto">已撤回引用方 {s.withdrawnCitations} 条（不计入条形）</span>}
                          </div>
                        </div>
                      );
                    }} />
                </>
              )}
            </Section>

            <Section name="j-chains" accent="var(--series-5)">
              <SectionHead icon={GitBranch} accent="var(--series-5)" title="判断间引用（推断链）" meta={`${citedJudgments.length} 个被引判断`} />
              {citedJudgments.length === 0 ? (
                <QuietGuide icon={GitBranch} tone="quiet" title="目前没有判断引用其他判断" body="若某条判断的关联里选了另一条判断，这里会显示它作为上游推断被多少下游判断引用，以及上游自身是否已确认。" />
              ) : (
                <>
                  <p className="m-0 text-[12px] text-ash leading-relaxed">
                    推断引用不同于经历原文：上游判断若仍为「待确认」、「待复核」或已撤回，不能当作已证实事实。下方可筛选引用某上游判断的下游判断。
                  </p>
                  <PagedList items={citedJudgments} size={6} name="j-chain-list" getKey={(x) => x.uid}
                    render={(x) => {
                      const r = x.latest;
                      const stColor = judgmentStateColor(r?.state ?? "");
                      const active = boardFilter.kind === "jref" && boardFilter.uid === x.uid;
                      return (
                        <div key={x.uid} className="rounded-md px-2.5 py-2 min-w-0 flex flex-col gap-1.5"
                          style={{ boxShadow: "inset 0 0 0 1px var(--line-1)" }}>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                            {r && <Capsule color={stColor}>{r.state}</Capsule>}
                            {r?.review && <Capsule color={WARN}>上游待复核</Capsule>}
                            {x.staleCiters > 0 && <Capsule color={WARN} title={`${x.staleCiters} 条下游判断引用的是上游判断的旧版`}>下游引旧版 {x.staleCiters}</Capsule>}
                            <span className="ml-auto font-mono text-[12px] text-halo">被 {x.activeCiters} 条判断引用</span>
                          </div>
                          {r ? (
                            <button type="button" className="text-left text-[13px] text-bone hover:text-halo cursor-pointer" onClick={() => select(r.key)}>
                              <span className="line-clamp-2 break-words">{headingOf(r.body)}</span>
                            </button>
                          ) : <span className="font-mono text-xs text-pewter break-all">{x.uid}</span>}
                          <div className="flex flex-wrap items-center gap-3 text-[11.5px]">
                            <button type="button" aria-pressed={active}
                              className="font-semibold text-glow hover:underline cursor-pointer"
                              onClick={() => setBoardFilter((prev) => prev.kind === "jref" && prev.uid === x.uid ? { kind: "all" } : { kind: "jref", uid: x.uid })}>
                              {active ? "取消筛选下游" : "筛选下游判断"}
                            </button>
                            {r && <button type="button" className="text-ash hover:text-halo hover:underline cursor-pointer" onClick={() => select(r.key)}>打开上游判断</button>}
                          </div>
                        </div>
                      );
                    }} />
                </>
              )}
            </Section>
          </div>
        </>
      )}
    </div>
  );
}

