/* 「人物」 dashboard: explicit-links network constellation and shared experiences.
 * Ported/adapted from LifeOS Pulse (b0f3e245) in artifacts/pulse-ref/src/:
 *   app/memory/graph/StaticConstellation.tsx (CSS-pixel SVG box, deterministic layout, collision-free labels with field-colour stroke)
 *   app/memory/graph/page.tsx & LivePanels.tsx (focus + lit set, ScanRecord inspector, Connections list with expander)
 *   components/wiki/KnowledgeGraph.tsx        (dot size from backlink counts, golden-angle placement)
 * Only the `links` field (in either direction) and exact version keys connect people; free text is never mined for names. */
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, ChevronDown, ChevronUp, GitMerge, Link2, Network, RotateCcw, Unlink, Users } from "lucide-react";
import type { SnapshotRecord } from "./bridge";
import {
  GOOD, QUIET, WARN, clip, describeWitness, directNeighborsOf, kindColor, layoutPeopleNetwork, litNeighborhood,
  peopleAdjacency, buildPeopleGraph, placeNetworkLabels, sharedBetween,
  type PeopleGraphModel, type PersonNeighbor, type RelationIndex,
} from "./archiveModel";
import { Capsule, Section, SectionHead, tint } from "./pulse/marks";
import { StatTile } from "./pulse/chrome";
import { FilterChip, PagedList, QuietGuide, RecordLine } from "./pulse/ArchiveMarks";
import { SearchScopeNote, type InnerProps } from "./archiveCommon";

const P_COLOR = "var(--series-5)"; // 人物 accent in main.tsx kinds
const MAX_GRAPH_NODES = 140;

function personTitle(p?: SnapshotRecord): string {
  if (!p) return "（人物已不在当前快照）";
  const first = p.body.split(/\r?\n/).find((l) => l.trim());
  return first ? first.trim() : "（正文为空）";
}

function WitnessButtons({ label, n, ctx, select }: { label: string; n: PersonNeighbor; ctx: RelationIndex; select: (key: string) => void }) {
  const w = n.witnesses[0];
  if (!w) return null;
  const info = describeWitness(w, ctx);
  const totalNote = n.totalWitnesses > n.witnesses.length ? `（另有 ${n.totalWitnesses - n.witnesses.length} 条边）` : "";
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-pewter min-w-0">
      <span className="break-words" title={info.text}>{label}{info.text}{totalNote}</span>
      <button type="button" className="text-glow hover:underline cursor-pointer shrink-0" onClick={() => select(info.holderKey)}
        title={`打开保存这条关联的精确版本：${info.holderKey}`}>来源记录</button>
      <button type="button" className="text-ash hover:text-halo hover:underline cursor-pointer shrink-0" onClick={() => select(info.otherKey)}
        title={`打开被关联的精确版本：${info.otherKey}`}>被引版本</button>
    </div>
  );
}

/** Shared records between two people, with explicit version agreement and exact-version open actions. */
function SharedRecordList({ model, a, b, ctx, select, compactLimit }: {
  model: PeopleGraphModel; a: string; b: string; ctx: RelationIndex; select: (key: string) => void; compactLimit?: number;
}) {
  const items = useMemo(() => sharedBetween(model, a, b), [model, a, b]);
  const shown = compactLimit ? items.slice(0, compactLimit) : items;
  if (!items.length) return <p className="m-0 text-[12px] text-pewter">两人暂未共享关联的非人物记录。</p>;
  const renderOne = (d: (typeof items)[number]) => {
    const rec = d.latest;
    const keyToOpen = rec ? rec.key : d.fromA.witnesses[0]?.dstKey;
    const aCited = [...d.fromA.citedNeighborKeys].map((k) => `v${ctx.all[k]?.version ?? "?"}`).join("、");
    const bCited = [...d.fromB.citedNeighborKeys].map((k) => `v${ctx.all[k]?.version ?? "?"}`).join("、");
    return (
      <div key={d.uid} className="rounded-md px-2.5 py-2 min-w-0 flex flex-col gap-1"
        style={{ boxShadow: "inset 0 0 0 1px var(--line-1)" }}>
        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
          <Capsule color={d.kind === "经历" ? "var(--series-6)" : kindColor(d.kind)}>{d.kind}</Capsule>
          {d.sameExactVersion
            ? <Capsule color={GOOD} title={`两人共同涉及同一精确版本：${[...d.fromA.citedNeighborKeys].filter((k) => d.fromB.citedNeighborKeys.has(k)).join("、")}`}>同一精确版本</Capsule>
            : <Capsule color={WARN} title={`甲涉及版本 ${aCited}，乙涉及版本 ${bCited}，版本不同`}>涉及版本不同</Capsule>}
          {rec && <span className="ml-auto font-mono text-pewter">当前 v{rec.version}</span>}
        </div>
        {rec ? (
          <button type="button" className="text-left text-[13px] text-bone hover:text-halo cursor-pointer min-w-0" onClick={() => select(rec.key)} title={rec.body}>
            <span className="line-clamp-2 break-words">{personTitle(rec)}</span>
          </button>
        ) : <span className="text-[12.5px] text-pewter">当前找不到该记录最新版</span>}
        <div className="text-[11px] text-pewter flex flex-wrap gap-x-2 gap-y-0.5">
          <span className="break-words">甲关联版本：{aCited}</span>
          <span className="break-words">乙关联版本：{bCited}</span>
        </div>
        {!compactLimit && (
          <div className="flex flex-col gap-0.5">
            <WitnessButtons label="甲方 · " n={d.fromA} ctx={ctx} select={select} />
            <WitnessButtons label="乙方 · " n={d.fromB} ctx={ctx} select={select} />
          </div>
        )}
        {keyToOpen && (
          <div className="flex flex-wrap gap-3 text-[11.5px] pt-0.5">
            <button type="button" className="text-glow hover:underline cursor-pointer" onClick={() => select(keyToOpen)}>打开记录</button>
            {rec && !d.sameExactVersion && [...d.fromA.citedNeighborKeys, ...d.fromB.citedNeighborKeys].slice(0, 4).map((k) => (
              <button key={k} type="button" className="text-pewter hover:text-halo hover:underline cursor-pointer" onClick={() => select(k)}>
                打开被引 v{ctx.all[k]?.version ?? "?"}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };
  return compactLimit ? <div className="flex flex-col gap-1.5 min-w-0">{shown.map(renderOne)}</div> : (
    <PagedList items={items} size={5} name={`shared-${a.slice(0, 4)}-${b.slice(0, 4)}`} getKey={(d) => d.uid} render={renderOne} />
  );
}

function SharedPairCard({ model, a, b, sharedExp, sharedOther, direct, ctx, select, onFocus }: {
  model: PeopleGraphModel; a: string; b: string; sharedExp: number; sharedOther: number; direct: boolean;
  ctx: RelationIndex; select: (key: string) => void; onFocus: (uid: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const pa = model.byUid.get(a), pb = model.byUid.get(b);
  const shared = useMemo(() => (open ? sharedBetween(model, a, b) : sharedBetween(model, a, b).slice(0, 3)), [model, a, b, open]);
  return (
    <div className="rounded-lg px-3 py-2.5 min-w-0 flex flex-col gap-1.5"
      style={{ background: "color-mix(in srgb, var(--surface-1) 75%, transparent)", boxShadow: "inset 0 0 0 1px var(--line-1)" }}>
      <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
        {sharedExp > 0 && <Capsule color="var(--series-6)">共同经历 {sharedExp}</Capsule>}
        {sharedOther > 0 && <Capsule color="var(--series-2)">其他共同记录 {sharedOther}</Capsule>}
        {direct && <Capsule color={P_COLOR}>直接人物关联</Capsule>}
      </div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
        <button type="button" className="min-w-0 text-left text-[13.5px] font-semibold text-halo hover:underline cursor-pointer break-words"
          onClick={() => select(pa?.key ?? a)} title="打开该人物的详情">
          <span className="line-clamp-1 break-words">{personTitle(pa)}</span>
        </button>
        <span className="text-pewter text-xs shrink-0">↔</span>
        <button type="button" className="min-w-0 text-left text-[13.5px] font-semibold text-halo hover:underline cursor-pointer break-words"
          onClick={() => select(pb?.key ?? b)} title="打开该人物的详情">
          <span className="line-clamp-1 break-words">{personTitle(pb)}</span>
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11.5px]">
        <button type="button" className="text-pewter hover:text-halo hover:underline cursor-pointer" onClick={() => onFocus(a)} title={`只在星图中聚焦「${personTitle(pa)}」，不切换详情`}>聚焦「{clip(personTitle(pa), 5)}」</button>
        <button type="button" className="text-pewter hover:text-halo hover:underline cursor-pointer" onClick={() => onFocus(b)} title={`只在星图中聚焦「${personTitle(pb)}」，不切换详情`}>聚焦「{clip(personTitle(pb), 5)}」</button>
        <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}
          className="ml-auto inline-flex items-center gap-1 font-semibold text-glow hover:underline cursor-pointer">
          {open ? "收起共同记录" : `查看共同记录（${sharedExp + sharedOther}）`}
          {open ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </button>
      </div>
      {!open && shared.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {shared.map((d) => d.latest && (
            <button key={d.uid} type="button" onClick={() => select(d.latest!.key)}
              title={`${d.kind} · 点击打开 ${d.latest.key}`}
              className="max-w-full inline-flex items-center rounded-full px-2 py-0.5 text-[11.5px] cursor-pointer hover:brightness-110"
              style={{ background: tint(d.kind === "经历" ? "var(--series-6)" : kindColor(d.kind), 12), color: "var(--bone)" }}>
              <span className="truncate max-w-[13rem]">{personTitle(d.latest)}</span>
            </button>
          ))}
          {sharedExp + sharedOther > shared.length && <span className="text-[11px] text-pewter">等 {sharedExp + sharedOther} 条</span>}
        </div>
      )}
      {open && <div className="pt-1"><SharedRecordList model={model} a={a} b={b} ctx={ctx} select={select} /></div>}
    </div>
  );
}

function DirectNeighborItem({ model, focusUid, n, ctx, select }: {
  model: PeopleGraphModel; focusUid: string; n: PersonNeighbor; ctx: RelationIndex; select: (key: string) => void;
}) {
  const focusRec = model.byUid.get(focusUid);
  const hasOut = n.witnesses.some((w) => w.direction === "out");
  const hasIn = n.witnesses.some((w) => w.direction === "in");
  const oldNeighbor = n.witnesses.some((w) => w.direction === "out" && ctx.latestByUid.get(n.uid)?.key !== w.dstKey);
  const oldSelf = n.witnesses.some((w) => w.direction === "in" && !!focusRec && w.dstKey !== focusRec.key);
  const openKey = n.latest?.key ?? n.witnesses[0]?.dstKey;
  return (
    <div className="rounded-md px-2.5 py-2 min-w-0 flex flex-col gap-1"
      style={{ boxShadow: "inset 0 0 0 1px var(--line-1)" }}>
      <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
        <Capsule color={n.kind === "经历" ? "var(--series-6)" : kindColor(n.kind)}>{n.kind}</Capsule>
        {hasOut && <Capsule color={P_COLOR}>本人 → 对方</Capsule>}
        {hasIn && <Capsule color="var(--series-6)">对方 → 本人</Capsule>}
        {oldNeighbor && <Capsule color={WARN} title="本人链接到的是对方的旧版编号，未自动替换">引对方旧版</Capsule>}
        {oldSelf && <Capsule color={WARN} title="对方链接到的是本人的旧版编号，未自动替换">引本人旧版</Capsule>}
      </div>
      {openKey ? (
        <button type="button" className="text-left text-[13px] text-bone hover:text-halo cursor-pointer min-w-0" onClick={() => select(openKey)}>
          <span className="line-clamp-2 break-words">{personTitle(n.latest)}</span>
        </button>
      ) : null}
      <WitnessButtons label="" n={n} ctx={ctx} select={select} />
    </div>
  );
}

export function PeopleArchiveView({ matches, rows, select, edit, ctx }: InnerProps) {
  const model = useMemo(() => buildPeopleGraph(rows, ctx), [rows, ctx]);
  const peopleAll = model.allPeople;
  const peopleMatches = useMemo(() => matches.filter((r) => r.kind === "人物"), [matches]);
  const matchUidSet = useMemo(() => new Set(peopleMatches.map((r) => r.uid)), [peopleMatches]);
  const adj = useMemo(() => peopleAdjacency(model), [model]);

  const [focusUid, setFocusUid] = useState<string | null>(null);
  const [kbFocus, setKbFocus] = useState<string | null>(null);
  const [hops, setHops] = useState<1 | 2>(1);
  const [scopeMode, setScopeMode] = useState<"all" | "connected" | "isolated">("all");
  const [moreLabels, setMoreLabels] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<"shared" | "direct">("shared");
  const [box, setBox] = useState({ w: 800, h: 460 });
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (focusUid && !model.byUid.has(focusUid)) setFocusUid(null);
  }, [focusUid, model]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const read = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 40) {
        const w = Math.round(r.width);
        const h = w < 520 ? Math.round(Math.min(540, Math.max(390, w * 1.02))) : Math.round(Math.min(540, Math.max(360, w * 0.56)));
        setBox((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      }
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const candidatePeople = useMemo(() => peopleMatches.filter((p) => {
    const connected = (model.neighbors.get(p.uid)?.size ?? 0) > 0;
    if (scopeMode === "connected") return connected;
    if (scopeMode === "isolated") return !connected;
    return true;
  }), [peopleMatches, model, scopeMode]);

  const drawnPeople = useMemo(() => {
    const list = candidatePeople.slice(0, MAX_GRAPH_NODES);
    if (focusUid && matchUidSet.has(focusUid)) {
      const f = model.byUid.get(focusUid);
      if (f && !list.some((p) => p.uid === focusUid)) {
        if (list.length >= MAX_GRAPH_NODES) list[list.length - 1] = f;
        else list.push(f);
      }
    }
    return list;
  }, [candidatePeople, focusUid, matchUidSet, model]);

  const drawnIds = useMemo(() => new Set(drawnPeople.map((p) => p.uid)), [drawnPeople]);
  const graphEdges = useMemo(() => model.edges.filter((e) => drawnIds.has(e.a) && drawnIds.has(e.b)), [model, drawnIds]);
  const layoutInputNodes = useMemo(() => drawnPeople.map((p) => {
    const d = model.degrees.get(p.uid)!;
    return { id: p.uid, degree: d.personDegree + d.expDegree };
  }), [drawnPeople, model]);
  const layoutInputEdges = useMemo(() => graphEdges.map((e) => ({
    a: e.a, b: e.b, weight: e.sharedExp + e.sharedOther + (e.direct ? 1 : 0),
  })), [graphEdges]);
  const layout = useMemo(() => layoutPeopleNetwork(layoutInputNodes, layoutInputEdges, box), [layoutInputNodes, layoutInputEdges, box]);
  const lit = useMemo(() => litNeighborhood(adj, focusUid, hops), [adj, focusUid, hops]);

  const labels = useMemo(() => {
    const ordered: string[] = [];
    const push = (id: string) => { if (drawnIds.has(id) && !ordered.includes(id)) ordered.push(id); };
    if (focusUid) {
      push(focusUid);
      const nbs = [...(adj.get(focusUid) ?? [])].sort((a, b) => (model.degrees.get(b)?.personDegree ?? 0) - (model.degrees.get(a)?.personDegree ?? 0));
      for (const id of nbs) push(id);
    }
    for (const p of drawnPeople) push(p.uid);
    const must = new Set<string>();
    if (focusUid && drawnIds.has(focusUid)) must.add(focusUid);
    return placeNetworkLabels(layout, ordered, (id) => personTitle(model.byUid.get(id)),
      { maxLabels: moreLabels ? 64 : box.w < 520 ? 10 : 24, mustDrawIds: must, narrow: box.w < 520 });
  }, [layout, drawnPeople, drawnIds, focusUid, adj, model, moreLabels, box.w]);

  const focusPerson = (uid: string, openDetail: boolean) => {
    setFocusUid(uid);
    const p = model.byUid.get(uid);
    if (openDetail && p) select(p.key);
  };

  const focusNeighbors = useMemo(() => {
    if (!focusUid) return [];
    return model.edges
      .filter((e) => e.a === focusUid || e.b === focusUid)
      .sort((a, b) => (b.sharedExp - a.sharedExp) || (b.sharedOther - a.sharedOther) || Number(b.direct) - Number(a.direct));
  }, [focusUid, model]);
  const directNeighbors = useMemo(() => (focusUid ? directNeighborsOf(model, focusUid) : []), [model, focusUid]);

  const hubs = useMemo(() => [...peopleAll].sort((a, b) => {
    const da = model.degrees.get(a.uid)!, db = model.degrees.get(b.uid)!;
    return (db.personDegree * 2 + db.expDegree) - (da.personDegree * 2 + da.expDegree) || a.key.localeCompare(b.key);
  }), [peopleAll, model]);
  const isolatedPeople = useMemo(() => peopleAll.filter((p) => (model.neighbors.get(p.uid)?.size ?? 0) === 0), [peopleAll, model]);
  const directLinkedPeopleCount = useMemo(() => {
    let n = 0;
    for (const map of model.neighbors.values()) {
      for (const nb of map.values()) if (nb.kind === "人物") { n++; break; }
    }
    return n;
  }, [model]);

  if (peopleAll.length === 0) {
    return (
      <QuietGuide icon={Users} tone="quiet" title="还没有「人物」记录"
        body="人物星图、共同经历与关系列表只根据真实记录中的「关联」字段绘制，不会猜测正文里提到过谁。"
        steps={[
          "先写下一位人物（可用代称）；再在人物或经历的「修订」里勾选彼此的「关联」。",
          "连接是双向识别的：无论写在人物上还是写在经历上，只要两人共同关联了同一条记录，就会形成共同经历关系。",
        ]}
        actions={<button type="button" className="action primary" onClick={() => edit({ kind: "人物" })}><Users size={15} />记录第一位人物</button>} />
    );
  }

  const narrow = box.w < 520;
  const W = layout.box.w, H = layout.box.h;

  return (
    <div className="flex flex-col gap-5 min-w-0">
      <SearchScopeNote shown={peopleMatches.length} total={peopleAll.length} unit="位最新人物" />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 min-w-0">
        <StatTile label="最新人物记录" value={peopleAll.length} unit="位" icon={Users} sub={`当前范围 ${peopleMatches.length} 位`} />
        <StatTile label="已建立关联的人物" value={model.stats.connectedPeople} unit="位" icon={Link2}
          sub={`孤立未关联 ${model.stats.isolatedPeople} 位`} />
        <StatTile label="共同经历人物对" value={model.stats.sharedExpPairs} unit="对" icon={GitMerge}
          sub={`关系组合共 ${model.stats.personPairs} 对`} />
        <StatTile label="关联到经历的人物" value={model.stats.connectedExpPeople} unit="位" icon={Network}
          sub={`直接互相关联 ${directLinkedPeopleCount} 位`} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] gap-5 items-start">
        <Section name="people-constellation" accent={P_COLOR}>
          <SectionHead icon={Network} accent={P_COLOR} title="人物关系星图"
            meta={`绘制 ${drawnPeople.length} 位 · ${graphEdges.length} 条连线`}
            actions={focusUid ? (
              <button type="button" className="action !py-1 !px-2.5 text-xs" onClick={() => setFocusUid(null)}><RotateCcw size={13} />取消聚焦</button>
            ) : undefined} />
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="星图人物范围">
              <FilterChip label="全部范围人物" active={scopeMode === "all"} color={P_COLOR} onClick={() => setScopeMode("all")} />
              <FilterChip label="仅有关联" active={scopeMode === "connected"} color={GOOD} onClick={() => setScopeMode("connected")} />
              <FilterChip label="仅孤立" active={scopeMode === "isolated"} color={QUIET} onClick={() => setScopeMode("isolated")} />
            </div>
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="星图显示选项">
              {focusUid && (
                <>
                  <FilterChip label="一跳邻居" active={hops === 1} color={P_COLOR} onClick={() => setHops(1)} />
                  <FilterChip label="二跳关系" active={hops === 2} color={P_COLOR} onClick={() => setHops(2)} />
                </>
              )}
              <FilterChip label="更多标签" active={moreLabels} color="var(--series-2)" onClick={() => setMoreLabels((v) => !v)} />
            </div>
          </div>
          <p className="m-0 text-[12.5px] text-ash leading-snug">
            圆点大小随人物连接与关联经历数量增加；实线表示共同关联了经历/记录，虚线表示两人直接互相关联。
            单击节点聚焦关系并打开下方详情；点星图背景仅取消聚焦。键盘可 Tab 到节点后按 Enter。
          </p>

          {drawnPeople.length === 0 ? (
            <QuietGuide icon={Users} title="当前范围下星图没有可画的人物" tone="quiet"
              body={peopleMatches.length === 0 ? "上方搜索没有匹配的人物；清空上方搜索词即可恢复。" : "当前筛选下没有人物，可切换「全部范围人物」。"} />
          ) : (
            <div ref={boxRef} className="relative w-full rounded-lg overflow-hidden min-w-0" style={{ background: "var(--field)", boxShadow: "inset 0 0 0 1px var(--line-1)" }}>
              <svg viewBox={`0 0 ${W} ${H}`} className="block w-full h-auto min-h-[320px]" role="group" aria-label={`人物关系星图，绘制 ${drawnPeople.length} 位人物，${graphEdges.length} 条关系`}>
                <defs>
                  <radialGradient id="ppl-star-glow" cx="50%" cy="48%" r="55%">
                    <stop offset="0" stopColor="var(--halo)" stopOpacity="0.07" />
                    <stop offset="1" stopColor="var(--halo)" stopOpacity="0" />
                  </radialGradient>
                </defs>
                <rect x={0} y={0} width={W} height={H} fill="url(#ppl-star-glow)" onClick={() => setFocusUid(null)} style={{ cursor: focusUid ? "pointer" : "default" }} />
                <ellipse cx={layout.ring.cx} cy={layout.ring.cy} rx={layout.ring.rx} ry={layout.ring.ry} fill="none"
                  stroke="var(--line-1)" strokeDasharray="2 5" pointerEvents="none" />
                <g pointerEvents="none">
                  {graphEdges.map((e) => {
                    const a = layout.pos.get(e.a), b = layout.pos.get(e.b);
                    if (!a || !b) return null;
                    const on = !lit || (lit.has(e.a) && lit.has(e.b));
                    const strong = !!focusUid && (e.a === focusUid || e.b === focusUid);
                    const onlyDirect = e.sharedExp === 0 && e.sharedOther === 0 && e.direct;
                    return (
                      <line key={`${e.a}|${e.b}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                        stroke={on ? (strong ? "var(--halo)" : P_COLOR) : "var(--ash)"}
                        strokeOpacity={on ? (focusUid ? (strong ? 0.82 : 0.3) : 0.28) : 0.06}
                        strokeWidth={on ? Math.min(3.2, 0.9 + Math.sqrt(e.sharedExp + e.sharedOther) * 0.6) : 0.8}
                        strokeDasharray={onlyDirect ? "4 4" : undefined} />
                    );
                  })}
                </g>
                {drawnPeople.map((p) => {
                  const pt = layout.pos.get(p.uid)!;
                  const isFocus = focusUid === p.uid;
                  const dim = !!lit && !lit.has(p.uid);
                  const litNeighbor = !!lit && !isFocus && lit.has(p.uid);
                  const title = personTitle(p);
                  return (
                    <g key={p.uid} role="button" tabIndex={0} aria-pressed={isFocus}
                      aria-label={`${clip(title, 40)}，人物，${model.degrees.get(p.uid)?.expDegree ?? 0} 段关联经历`}
                      className="cursor-pointer"
                      onClick={(e) => { e.stopPropagation(); focusPerson(p.uid, true); }}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); focusPerson(p.uid, true); } }}
                      onFocus={() => setKbFocus(p.uid)} onBlur={() => setKbFocus((prev) => (prev === p.uid ? null : prev))}>
                      <title>{`${title} · 点击聚焦并打开详情`}</title>
                      <circle cx={pt.x} cy={pt.y} r={Math.max(14, pt.r + 7)} fill="transparent" />
                      {isFocus && <circle cx={pt.x} cy={pt.y} r={pt.r + 5} fill="none" stroke="var(--hand)" strokeWidth={1.8} />}
                      <circle cx={pt.x} cy={pt.y} r={isFocus ? pt.r + 1.5 : pt.r}
                        fill={P_COLOR} fillOpacity={dim ? 0.18 : 0.95}
                        stroke={kbFocus === p.uid || isFocus ? "var(--halo)" : litNeighbor ? "var(--bone)" : "none"}
                        strokeWidth={kbFocus === p.uid ? 2.4 : isFocus ? 1.8 : litNeighbor ? 1.2 : 0} />
                    </g>
                  );
                })}
                <g pointerEvents="none">
                  {labels.map((l) => (
                    <text key={l.key} x={l.x} y={l.y} textAnchor={l.anchor} className="font-sans"
                      fontSize={l.size} fontWeight={l.strong ? 700 : 500} fill={l.color}
                      stroke="var(--field)" strokeWidth={3.5} strokeLinejoin="round" paintOrder="stroke">
                      {l.lines.map((line, i) => (
                        <tspan key={i} x={l.x} dy={i === 0 ? 0 : "1.2em"}>{line}</tspan>
                      ))}
                    </text>
                  ))}
                </g>
              </svg>
              <div className="px-3 py-2 text-[11.5px] text-pewter border-t border-[color:var(--line-1)] flex flex-wrap justify-between gap-x-3 gap-y-1">
                <span>{narrow ? "窄屏只放置不重叠的重点标签" : "标签经防重叠放置，连线与点使用精确版本索引"}</span>
                {candidatePeople.length > drawnPeople.length && (
                  <span>仅绘制关联最多前 {drawnPeople.length} 位（范围共 {candidatePeople.length} 位），下方列表与详情完整</span>
                )}
              </div>
            </div>
          )}
        </Section>

        <Section name="people-inspector" accent={P_COLOR}>
          <SectionHead icon={Users} accent={P_COLOR}
            title={focusUid ? "人物关系检查器" : "人物关系检查器（未聚焦）"}
            meta={focusUid ? `相连人物 ${focusNeighbors.length}` : `${peopleAll.length} 位人物`} />
          {!focusUid ? (
            <>
              <p className="m-0 text-[12.5px] text-ash leading-relaxed">
                聚焦一位人物后，这里会列出他与他人共同关联的经历/记录，以及双向的「关联 / 反向引用」来源和涉及版本。下面按连接强度列出人物：
              </p>
              {hubs.length === 0 ? (
                <QuietGuide icon={Users} title="当前搜索没有匹配人物" tone="warn" body="清空上方搜索框即可恢复全部人物。" />
              ) : (
                <PagedList items={hubs} size={8} name="people-hubs" getKey={(p) => p.key}
                  render={(p) => {
                    const d = model.degrees.get(p.uid)!;
                    return (
                      <div key={p.key} className="rounded-md px-2.5 py-2 min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1"
                        style={{ boxShadow: "inset 0 0 0 1px var(--line-1)" }}>
                        <button type="button" className="min-w-0 flex-1 text-left cursor-pointer group" onClick={() => focusPerson(p.uid, true)} title={`聚焦并打开 ${p.key}`}>
                          <span className="block text-[13.5px] font-semibold text-bone group-hover:text-halo truncate">{personTitle(p)}</span>
                          <span className="block text-[11.5px] text-pewter font-mono mt-0.5">相连人物 {d.personDegree} · 关联经历 {d.expDegree} · 被引 {d.citations}</span>
                        </button>
                        <button type="button" className="text-[11.5px] font-semibold text-glow hover:underline cursor-pointer shrink-0"
                          onClick={() => focusPerson(p.uid, false)} title="只在星图中聚焦，不切换下方详情">
                          星图聚焦
                        </button>
                      </div>
                    );
                  }} />
              )}
            </>
          ) : (() => {
            const fp = model.byUid.get(focusUid);
            if (!fp) return <QuietGuide icon={Users} title="该人物不在当前快照中" tone="warn" actions={<button type="button" className="action" onClick={() => setFocusUid(null)}>取消聚焦</button>} />;
            const deg = model.degrees.get(focusUid)!;
            return (
              <>
                <div className="rounded-lg p-3 min-w-0 flex flex-col gap-2" style={{ background: tint(P_COLOR, 8), boxShadow: `inset 0 0 0 1px ${tint(P_COLOR, 24)}` }}>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
                    <Capsule color={P_COLOR}>人物</Capsule>
                    <span className="font-mono text-pewter">v{fp.version}</span>
                    {fp.when && <span className="text-ash break-words">发生时间：{fp.when}</span>}
                  </div>
                  <h3 className="m-0 text-[15.5px] font-bold text-halo leading-snug break-words">{personTitle(fp)}</h3>
                  <p className="m-0 text-[12.5px] text-ash leading-relaxed break-words line-clamp-3">{fp.body}</p>
                  <p className="m-0 text-[11.5px] text-pewter font-mono break-words">关联记录 {deg.recordDegree} · 关联经历 {deg.expDegree} · 被引用 {deg.citations} · 相连人物 {deg.personDegree}</p>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button type="button" className="action !py-1 !px-2.5 text-xs" onClick={() => select(fp.key)}>在下方详情打开 <ArrowRight size={12} /></button>
                    <button type="button" className="action !py-1 !px-2.5 text-xs" onClick={() => setFocusUid(null)}>取消聚焦</button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="检查器视图切换">
                  <FilterChip label={`共同经历与他人（${focusNeighbors.length}）`} active={inspectorTab === "shared"} color={P_COLOR} onClick={() => setInspectorTab("shared")} />
                  <FilterChip label={`直接关联/被引（${directNeighbors.length}）`} active={inspectorTab === "direct"} color="var(--series-6)" onClick={() => setInspectorTab("direct")} />
                </div>
                {inspectorTab === "shared" ? (
                  focusNeighbors.length === 0 ? (
                    <QuietGuide icon={Link2} tone="quiet" title="这位人物还没有与其他人物建立关系"
                      body="关系来自显式「关联」：两人共同关联一条经历/记录，或人物之间直接互相关联。系统不会根据正文提及猜测关系。"
                      steps={["在下方详情点「修订」，勾选与本人物有关的经历或其他人物。", "也可以打开一段经历点「修订」，勾选关联本人物（双向识别，同样形成连接）。"]}
                      actions={<button type="button" className="action" onClick={() => select(fp.key)}>打开详情去修订关联</button>} />
                  ) : (
                    <PagedList items={focusNeighbors} size={4} name={`focus-pairs-${focusUid}`} resetKey={focusUid} getKey={(e) => `${e.a}|${e.b}`}
                      render={(e) => (
                        <SharedPairCard key={`${e.a}|${e.b}`} model={model} a={e.a} b={e.b} sharedExp={e.sharedExp} sharedOther={e.sharedOther}
                          direct={e.direct} ctx={ctx} select={select} onFocus={(u) => setFocusUid(u)} />
                      )} />
                  )
                ) : (
                  <PagedList items={directNeighbors} size={6} name={`focus-direct-${focusUid}`} resetKey={focusUid} getKey={(n) => n.uid}
                    render={(n) => (
                      <DirectNeighborItem key={n.uid} model={model} focusUid={focusUid} n={n} ctx={ctx} select={select} />
                    )} />
                )}
              </>
            );
          })()}
        </Section>
      </div>

      {model.stats.skippedDenseRecords > 0 && (
        <p className="m-0 text-[12px] text-pewter leading-relaxed">
          提示：有 {model.stats.skippedDenseRecords} 条记录关联了超过 40 位人物；为避免两两组合爆炸，两两排行与边统计未枚举这些超高密度组合的共享部分，直接关联仍保留。
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        <Section name="people-top-pairs" accent="var(--series-6)">
          <SectionHead icon={GitMerge} accent="var(--series-6)" title="共同经历最多的人物组合" meta={`前 ${model.topPairs.length} 对`} />
          {model.topPairs.length === 0 ? (
            <QuietGuide icon={GitMerge} tone="quiet" title="还没有共同经历或人物互相关联的组合"
              body="当两位人物共同出现在一条经历的「关联」里，或两人互相关联时，这里会按共同经历数量排序。"
              steps={[
                "打开一条经历详情点「修订」，在「关联记录」里同时勾选相关人物（可多选），保存为新版本。",
                "无需让两个人物都手动互相关联——只要他们共同关联同一段经历，系统就能算出共同经历。",
              ]} />
          ) : (
            <>
              <p className="m-0 text-[12.5px] text-ash">每对人物标注共同经历数与其他共同记录数；点人名打开详情，点「查看共同记录」核对涉及的具体版本。</p>
              <PagedList items={model.topPairs} size={5} name="people-top-pairs-list" getKey={(e) => `${e.a}|${e.b}`}
                render={(e) => (
                  <SharedPairCard key={`${e.a}|${e.b}`} model={model} a={e.a} b={e.b} sharedExp={e.sharedExp} sharedOther={e.sharedOther}
                    direct={e.direct} ctx={ctx} select={select}
                    onFocus={(u) => {
                      setFocusUid(u);
                      if (typeof requestAnimationFrame === "function") {
                        requestAnimationFrame(() => {
                          try { boxRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch { /* noop */ }
                        });
                      }
                    }} />
                )} />
            </>
          )}
        </Section>

        <Section name="people-isolated" accent={QUIET}>
          <SectionHead icon={Unlink} accent={QUIET} title="孤立人物（尚无关联）" meta={`${isolatedPeople.length} 位`} />
          {isolatedPeople.length === 0 ? (
            <QuietGuide icon={Users} tone="good" title="所有最新人物都已建立至少一条关联" body="没有孤立的人物记录；点开任意人物可在关系检查器中追溯来源版本。" />
          ) : (
            <>
              <p className="m-0 text-[12.5px] text-ash">这些人物当前的「关联」为空，也没有被其他最新记录关联。点任一行打开详情后可「修订」添加关联。</p>
              <PagedList items={isolatedPeople} size={8} name="people-isolated-list" getKey={(p) => p.key}
                render={(p) => (
                  <RecordLine key={p.key} record={p} onOpen={select} dateField="when"
                    badges={<Capsule color={QUIET}>暂无关联</Capsule>} />
                )} />
            </>
          )}
        </Section>
      </div>
    </div>
  );
}


