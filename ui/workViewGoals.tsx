/* Adapted from Daniel Miessler's LifeOS (b0f3e245): app/telos/_v7/app.tsx (GraphView / TreeView),
   app/telos/_v7/sections.tsx (MissionGoals StatCell / CoverageMatrix / linksLine / RefRow),
   app/telos/_v7/charts.tsx (GoalOrbit / Legend), app/hillclimb/HillClimbViews.tsx (bar rows). See THIRD_PARTY_NOTICES.md. */
import { useMemo, useState } from "react"
import {
  ArrowUpRight, Columns3, ListTree, Network, Plus, Target, Waypoints,
} from "lucide-react"
import { Section, SectionHead, Capsule, tint } from "./pulse/marks"
import { cn } from "./pulse/chrome"
import type { SnapshotRecord } from "./bridge"
import {
  KIND_COLORS, WARN, goalEdges, goalStats, goalTreeLayers, incomingOf, kindColor,
  resolveLinks, titleOf, versionsOf, type ArchiveIndex, type WorkViewProps,
} from "./workViewModel"
import {
  Constellation, EmptyGuide, FilterEmpty, LinkList, MiniRing, RecordRow,
  fmtTime, type OrbitEdge, type OrbitNode, type OrbitRing,
} from "./workViewShared"
import { isMilestoneMarker } from "./planFormat"

const GOAL_ACCENT = KIND_COLORS["目标"]
const CENTER_ID = "__goal_center__"

type NodeAction = () => void

function GoalTraceCard({ goal, idx, onOpen, onEdit }: {
  goal: SnapshotRecord; idx: ArchiveIndex
  onOpen: (key: string) => void; onEdit: (seed: { kind: string; links?: string[] }) => void
}) {
  const links = resolveLinks(goal, idx)
  const incoming = incomingOf(goal, idx)
  const versions = versionsOf(goal.uid, idx)
  return (
    <div className="rounded-lg p-3.5 min-w-0 flex flex-col gap-3"
      style={{ background: tint(GOAL_ACCENT, 7), boxShadow: `inset 0 0 0 1px ${tint(GOAL_ACCENT, 24)}` }}>
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <Capsule color={GOAL_ACCENT}>当前追踪目标</Capsule>
        <span className="font-mono text-[12px] text-pewter">v{goal.version}{versions.length > 1 ? ` / 共 ${versions.length} 版` : ""}</span>
        <span className="text-[12px] text-ash break-words">{goal.when ? `发生：${goal.when}` : "未填写发生时间"}</span>
        <span className="ml-auto font-mono text-[11.5px] text-pewter shrink-0">保存于 {fmtTime(goal.created)}</span>
      </div>
      <h3 className="m-0 text-[16px] font-bold text-halo leading-snug break-words">{titleOf(goal)}</h3>
      <div className="text-[13.5px] text-bone leading-relaxed whitespace-pre-wrap break-words max-h-44 overflow-auto rounded p-2"
        style={{ background: "var(--surface-1)" }}>{goal.body}</div>
      <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
        <button type="button" className="action primary !py-1.5 !px-3 !text-[12.5px]" onClick={() => onOpen(goal.key)}>打开目标详情</button>
        <button type="button" className="action !py-1.5 !px-3 !text-[12.5px]" title="新建项目并预先关联此目标" onClick={() => onEdit({ kind: "项目", links: [goal.key] })}>
          <Plus size={13} />项目并关联
        </button>
        <button type="button" className="action !py-1.5 !px-3 !text-[12.5px]" title="新建求职记录并预先关联此目标" onClick={() => onEdit({ kind: "求职", links: [goal.key] })}>
          <Plus size={13} />求职并关联
        </button>
        <button type="button" className="action !py-1.5 !px-3 !text-[12.5px]" title="新建决策并预先关联此目标" onClick={() => onEdit({ kind: "决策", links: [goal.key] })}>
          <Plus size={13} />决策并关联
        </button>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 min-w-0 pt-1 border-t border-[color:var(--line-1)]">
        <div className="min-w-0">
          <div className="text-[12.5px] font-semibold text-pewter mb-1.5">它引用的记录（{links.length}）</div>
          <LinkList links={links} onOpen={onOpen} empty="尚未引用任何记录；可在目标编辑的「关联记录」中勾选项目、经历或其他目标。" />
        </div>
        <div className="min-w-0">
          <div className="text-[12.5px] font-semibold text-pewter mb-1.5">引用它的最新记录（{incoming.length}）</div>
          {incoming.length ? (
            <div className="flex flex-col gap-2 min-w-0">
              {incoming.slice(0, 12).map(item => (
                <RecordRow key={item.record.key} rec={item.record} openKey={item.record.key} isOld={item.stale} onOpen={onOpen} />
              ))}
              {incoming.length > 12 && <p className="m-0 text-[12px] text-pewter">另有 {incoming.length - 12} 条引用记录。</p>}
            </div>
          ) : <p className="m-0 text-[13px] text-pewter">暂无记录引用它。可新建项目、求职或下层目标并预先关联它。</p>}
        </div>
      </div>
    </div>
  )
}

function GoalStarMap({ goals, idx, traceUid, onTrace, onOpen, onEdit }: {
  goals: SnapshotRecord[]; idx: ArchiveIndex; traceUid: string | null
  onTrace: (uid: string) => void; onOpen: (key: string) => void
  onEdit: (seed: { kind: string; links?: string[] }) => void
}) {
  const focus = goals.find(g => g.uid === traceUid) || goals[0]
  if (!focus) return null
  const links = resolveLinks(focus, idx)
  const incoming = incomingOf(focus, idx)
  const handlers = new Map<string, NodeAction>()
  const seenUids = new Set<string>([focus.uid])
  const CAP = 30
  let omitted = 0

  const addNode = (list: OrbitNode[], id: string, rec: SnapshotRecord, sub: string, opts: Partial<OrbitNode>, action: NodeAction) => {
    if (list.length >= CAP) { omitted++; return false }
    seenUids.add(rec.uid)
    handlers.set(id, action)
    list.push({ id, label: titleOf(rec), sub, color: kindColor(rec.kind), ...opts })
    return true
  }

  const outGoalNodes: OrbitNode[] = [], inGoalNodes: OrbitNode[] = []
  const actNodes: OrbitNode[] = [], basisNodes: OrbitNode[] = []
  const edges: OrbitEdge[] = []

  for (const l of links) {
    if (l.record?.kind !== "目标") continue
    const g = l.latest || l.record
    if (seenUids.has(g.uid)) continue
    const id = `g-out:${g.uid}`
    if (addNode(outGoalNodes, id, g, `它引用的目标 · v${l.record.version}${l.stale ? "（旧版）" : ""}`, { r: 11, hollow: l.stale }, () => onTrace(g.uid))) {
      edges.push({ from: CENTER_ID, to: id, color: GOAL_ACCENT, dashed: l.stale })
    }
  }
  for (const item of incoming) {
    if (item.record.kind !== "目标" || seenUids.has(item.record.uid)) continue
    const id = `g-in:${item.record.uid}`
    if (addNode(inGoalNodes, id, item.record, `引用此目标${item.stale ? "（引用了旧版）" : ""}`, { r: 10, hollow: true, dashed: item.stale }, () => onTrace(item.record.uid))) {
      edges.push({ from: id, to: CENTER_ID, color: "var(--series-5)", dashed: true })
    }
  }
  for (const l of links) {
    if (!l.record || l.record.kind === "目标") continue
    const isAct = l.record.kind === "项目" || l.record.kind === "求职" || l.record.kind === "决策"
    if (!isAct || seenUids.has(l.record.uid)) continue
    const id = `act:${l.ref}`
    if (addNode(actNodes, id, l.record, `${l.record.kind} v${l.record.version}${l.stale ? "（旧版引用）" : ""}`, { r: 10, hollow: l.stale }, () => onOpen(l.ref))) {
      edges.push({ from: CENTER_ID, to: id, color: kindColor(l.record.kind) })
    }
  }
  for (const l of links) {
    if (!l.record || l.record.kind === "目标") continue
    const isAct = l.record.kind === "项目" || l.record.kind === "求职" || l.record.kind === "决策"
    if (isAct || seenUids.has(l.record.uid)) continue
    const id = `basis:${l.ref}`
    const sub = l.record.kind === "判断" ? `判断 · ${l.record.state || "无状态"}` : `${l.record.kind} v${l.record.version}`
    if (addNode(basisNodes, id, l.record, sub, { r: 9, hollow: l.stale }, () => onOpen(l.ref))) {
      edges.push({ from: CENTER_ID, to: id, color: kindColor(l.record.kind) })
    }
  }

  const rings: OrbitRing[] = [
    { key: "outGoals", label: "它引用的目标", nodes: outGoalNodes },
    { key: "inGoals", label: "引用它的目标（空心）", nodes: inGoalNodes, dashed: true },
    { key: "actions", label: "关联的项目 / 求职 / 决策", nodes: actNodes },
    { key: "basis", label: "关联的经历 / 判断等依据", nodes: basisNodes, dashed: true },
  ]
  const pick = (id: string) => {
    if (id === CENTER_ID) { onOpen(focus.key); return }
    handlers.get(id)?.()
  }
  return (
    <div className="flex flex-col gap-4 min-w-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 min-w-0">
        <label className="inline-flex items-center gap-2 text-[12.5px] text-pewter min-w-0">
          追踪目标
          <select aria-label="选择要追踪的目标" value={focus.uid} onChange={e => onTrace(e.target.value)}
            className="!py-1 !px-2 !text-[12.5px] max-w-[min(58vw,320px)]">
            {goals.map(g => <option key={g.uid} value={g.uid}>{titleOf(g)}</option>)}
          </select>
        </label>
        <button type="button" className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-ash hover:text-halo" onClick={() => onOpen(focus.key)}>
          打开目标详情 <ArrowUpRight size={13} />
        </button>
      </div>
      <Constellation
        center={{ id: CENTER_ID, label: titleOf(focus), sub: "当前追踪目标", color: GOAL_ACCENT }}
        rings={rings}
        edges={edges}
        onPick={pick}
        label={`目标「${titleOf(focus)}」关联星图：直接引用 ${links.length} 条，被 ${incoming.length} 条最新记录引用`}
        hint={`点击目标圆点继续向内追踪；点击行动或依据圆点打开对应记录版本${omitted > 0 ? `（节点过多，每层最多画 ${CAP} 个，省略 ${omitted} 个见下方列表）` : ""}`}
      />
      <GoalTraceCard goal={focus} idx={idx} onOpen={onOpen} onEdit={onEdit} />
    </div>
  )
}
function GoalLayerTree({ goals, idx, traceUid, onTrace, onOpen }: {
  goals: SnapshotRecord[]; idx: ArchiveIndex; traceUid: string | null
  onTrace: (uid: string) => void; onOpen: (key: string) => void
}) {
  const layers = useMemo(() => goalTreeLayers(goals, idx), [goals, idx])
  const edges = useMemo(() => goalEdges(goals, idx), [goals, idx])
  const selected = goals.find(g => g.uid === traceUid) || goals[0]
  return (
    <div className="flex flex-col gap-4 min-w-0">
      <p className="m-0 text-[12.5px] text-pewter leading-relaxed">
        按「目标 A 的关联指向目标 B」（A → B）自顶向下分层。点击目标名在下方展开关联详情，点击右侧箭头打开该记录。
      </p>
      <div className="flex flex-col min-w-0">
        {layers.map(layer => (
          <div key={layer.key} className="grid grid-cols-1 sm:grid-cols-[190px_minmax(0,1fr)] gap-2.5 items-start py-3 border-b border-[color:var(--line-1)] last:border-b-0 min-w-0">
            <div className="flex items-center gap-2 min-w-0" style={{ color: layer.color }}>
              <span className="text-[13.5px] font-bold break-words">{layer.label}</span>
              <span className="font-mono text-[12px] font-semibold rounded-full px-1.5 shrink-0" style={{ background: tint(layer.color, 15) }}>{layer.items.length}</span>
            </div>
            <div className="flex flex-wrap gap-2 min-w-0">
              {layer.items.map(g => {
                const outN = edges.filter(e => e.from === g.uid).length
                const inN = edges.filter(e => e.to === g.uid).length
                const active = selected?.uid === g.uid
                return (
                  <div key={g.key} className="inline-flex items-center rounded-md pl-2.5 pr-1.5 py-1 min-w-0 max-w-full"
                    style={{
                      background: active ? tint(layer.color, 18) : tint(layer.color, 6),
                      boxShadow: active ? `inset 0 0 0 1.5px ${layer.color}` : `inset 0 0 0 1px ${tint(layer.color, 32)}`,
                    }}>
                    <button type="button" onClick={() => onTrace(g.uid)} aria-pressed={active} title={`在下方查看关联：${titleOf(g)}`}
                      className="text-left text-[13.5px] font-semibold text-bone hover:text-halo break-words min-w-0 max-w-[34ch] leading-snug py-0.5">
                      {titleOf(g)}
                    </button>
                    {(outN > 0 || inN > 0) && (
                      <span className="font-mono text-[10.5px] text-pewter ml-2 shrink-0" title={`指向其他目标 ${outN} 处，被其他目标指向 ${inN} 处`}>
                        →{outN} ←{inN}
                      </span>
                    )}
                    <button type="button" onClick={() => onOpen(g.key)} aria-label={`打开目标详情：${titleOf(g)}`} title="在详情区打开此目标"
                      className="ml-1 p-1 text-pewter hover:text-halo shrink-0">
                      <ArrowUpRight size={14} />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function GoalProjectMatrix({ goals, allProjects, idx, onOpen, onEdit, onTrace }: {
  goals: SnapshotRecord[]; allProjects: SnapshotRecord[]; idx: ArchiveIndex
  onOpen: (key: string) => void; onEdit: (seed: { kind: string; links?: string[] }) => void
  onTrace: (uid: string) => void
}) {
  const [hoverGoal, setHoverGoal] = useState<string | null>(null)
  const cols = useMemo(() => {
    const score = (p: SnapshotRecord) => goals.filter(g => (g.links || []).some(k => idx.all[k]?.uid === p.uid)).length
    return [...allProjects].sort((a, b) => score(b) - score(a) || b.created.localeCompare(a.created)).slice(0, 12)
  }, [goals, allProjects, idx])
  if (cols.length === 0) {
    return (
      <div className="rounded-md p-4 text-[13px] text-ash min-w-0" style={{ background: "var(--surface-1)" }}>
        <p className="m-0 mb-2.5">还没有「项目」记录，矩阵暂时无列可画。可新建项目并在编辑时勾选关联的目标，或先在目标中建立关联。</p>
        <button type="button" className="action" onClick={() => onEdit({ kind: "项目" })}><Plus size={14} />新建项目</button>
      </div>
    )
  }
  const cellInfo = (g: SnapshotRecord, p: SnapshotRecord) => {
    const refs = (g.links || []).filter(k => idx.all[k]?.uid === p.uid)
    if (!refs.length) return { state: "none" as const, ref: "", current: false }
    const currentKey = refs.find(k => k === p.key) || refs[0]
    return { state: refs.some(k => k === p.key) ? "current" as const : "old" as const, ref: currentKey, current: refs.some(k => k === p.key) }
  }
  let linkedPairs = 0, oldPairs = 0
  for (const g of goals) for (const p of cols) {
    const c = cellInfo(g, p)
    if (c.state !== "none") linkedPairs++
    if (c.state === "old") oldPairs++
  }
  const totalPairs = goals.length * cols.length
  return (
    <div className="flex flex-col gap-3 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
        <span className="font-semibold text-bone">覆盖：{linkedPairs} 对直接关联（其中 {oldPairs} 对指向旧版）· 共 {totalPairs} 个组合</span>
        <span className="text-pewter">行 = 目标（G1…）· 列 = 项目（P1…{cols.length}）</span>
      </div>
      <div className="w-full max-w-full overflow-x-auto min-w-0">
        <table aria-label="目标与项目关联覆盖矩阵" className="border-separate border-spacing-[4px]" style={{ borderCollapse: "separate" }}>
          <thead>
            <tr>
              <th className="text-left text-[11px] font-semibold text-pewter pr-2">目标 ↓ / 项目 →</th>
              {cols.map((p, i) => (
                <th key={p.uid} scope="col" className="p-0">
                  <button type="button" onClick={() => onOpen(p.key)} title={`P${i + 1}：${titleOf(p)}（点击打开项目）`}
                    className="w-8 h-6 rounded text-[11.5px] font-mono font-semibold hover:brightness-125"
                    style={{ color: KIND_COLORS["项目"], background: tint(KIND_COLORS["项目"], 14) }}>
                    P{i + 1}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {goals.map((g, ri) => {
              const active = hoverGoal === g.uid
              return (
                <tr key={g.key} onMouseEnter={() => setHoverGoal(g.uid)} onMouseLeave={() => setHoverGoal(null)}>
                  <th scope="row" className="text-left pr-2 whitespace-nowrap">
                    <button type="button" onClick={() => onTrace(g.uid)} title={`在下方追踪目标：${titleOf(g)}`}
                      className={cn("font-mono text-[11.5px] font-semibold rounded px-1.5 py-1", active ? "text-halo" : "text-ash hover:text-halo")}
                      style={active ? { background: tint(GOAL_ACCENT, 18) } : undefined}>
                      G{ri + 1}
                    </button>
                  </th>
                  {cols.map(p => {
                    const c = cellInfo(g, p)
                    const on = c.state !== "none"
                    const hot = active || hoverGoal === g.uid
                    const tone = c.state === "current" ? GOAL_ACCENT : c.state === "old" ? WARN : KIND_COLORS["项目"]
                    const bg = on ? tint(tone, 52) : hot ? tint(KIND_COLORS["项目"], 28) : "var(--lead)"
                    return (
                      <td key={p.uid} className="p-0">
                        {on ? (
                          <button type="button" onClick={() => onOpen(c.ref)}
                            title={`G${ri + 1} ${c.state === "current" ? "直接引用当前版" : "引用旧版"} P${cols.indexOf(p) + 1}：${titleOf(p)}（点击打开引用版本）`}
                            className="w-8 h-6 rounded flex items-center justify-center text-[11px] font-mono font-bold cursor-pointer"
                            style={{ background: bg, color: on ? "var(--halo)" : "var(--pewter)", boxShadow: on ? `inset 0 0 0 1px ${tint(tone, 65)}` : undefined }}>
                            {c.state === "current" ? "✓" : "旧"}
                          </button>
                        ) : (
                          <div className="w-8 h-6 rounded" title={`未直接关联`} style={{ background: bg }} />
                        )}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-5 gap-y-2 text-[12.5px] min-w-0 pt-1">
        <div className="min-w-0 space-y-1">
          <div className="text-[11.5px] font-semibold text-pewter">行索引（G · 点击标题打开目标）</div>
          {goals.map((g, i) => (
            <div key={g.key} className="flex items-start gap-1.5 min-w-0">
              <span className="font-mono text-[11px] font-semibold shrink-0 mt-0.5" style={{ color: GOAL_ACCENT }}>G{i + 1}</span>
              <button type="button" onClick={() => onOpen(g.key)} title={titleOf(g)} className="text-left text-bone hover:text-halo break-words min-w-0">{titleOf(g)}</button>
            </div>
          ))}
        </div>
        <div className="min-w-0 space-y-1">
          <div className="text-[11.5px] font-semibold text-pewter">列索引（P · 点击标题打开项目）</div>
          {cols.map((p, i) => (
            <div key={p.uid} className="flex items-start gap-1.5 min-w-0">
              <span className="font-mono text-[11px] font-semibold shrink-0 mt-0.5" style={{ color: KIND_COLORS["项目"] }}>P{i + 1}</span>
              <button type="button" onClick={() => onOpen(p.key)} title={titleOf(p)} className="text-left text-bone hover:text-halo break-words min-w-0">{titleOf(p)}</button>
            </div>
          ))}
        </div>
      </div>
      <p className="m-0 text-[11.5px] text-pewter">图例：✓ 实心绿 = 目标直接引用该项目的当前最新版；「旧」琥珀 = 目标引用的是该项目的旧版本（点开旧版核对后可在目标修订中更新引用）；空格 = 未直接关联。</p>
    </div>
  )
}

type ActionKind = "项目" | "求职" | "决策"
const ACTION_KINDS: ActionKind[] = ["项目", "求职", "决策"]

function LinkedActionFeed({ goals, idx, onOpen, onTrace, onEdit }: {
  goals: SnapshotRecord[]; idx: ArchiveIndex
  onOpen: (key: string) => void; onTrace: (uid: string) => void
  onEdit: (seed: { kind: string; links?: string[] }) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const feed = useMemo(() => {
    const byUid = new Map<string, { rec: SnapshotRecord; kind: ActionKind; goalLinks: Array<{ goal: SnapshotRecord; ref: string; stale: boolean }> }>()
    for (const g of goals) {
      for (const l of resolveLinks(g, idx)) {
        if (!l.record) continue
        const kind = l.record.kind as ActionKind
        if (!ACTION_KINDS.includes(kind)) continue
        const cur = byUid.get(l.record.uid) || { rec: l.latest || l.record, kind, goalLinks: [] }
        if (!cur.goalLinks.some(x => x.goal.uid === g.uid)) cur.goalLinks.push({ goal: g, ref: l.ref, stale: l.stale })
        byUid.set(l.record.uid, cur)
      }
    }
    const items: Array<{ v: SnapshotRecord; latestKey: string; kind: ActionKind; goalLinks: Array<{ goal: SnapshotRecord; ref: string; stale: boolean }> }> = []
    for (const [uid, info] of byUid) {
      const versions = versionsOf(uid, idx)
      for (const v of versions) items.push({ v, latestKey: info.rec.key, kind: info.kind, goalLinks: info.goalLinks })
    }
    return items.sort((a, b) => b.v.created.localeCompare(a.v.created) || b.v.version - a.v.version)
  }, [goals, idx])
  if (feed.length === 0) {
    return (
      <div className="rounded-md p-3.5 text-[13px] text-ash min-w-0" style={{ background: "var(--surface-1)" }}>
        <p className="m-0 mb-2.5">当前目标尚未关联「项目 / 求职 / 决策」行动记录，因此没有可展示的行动近况。</p>
        {goals[0] && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="action" onClick={() => onEdit({ kind: "项目", links: [goals[0].key] })}><Plus size={14} />新建项目并关联「{titleOf(goals[0]).slice(0, 12)}{titleOf(goals[0]).length > 12 ? "…" : ""}」</button>
          </div>
        )}
      </div>
    )
  }
  const shown = expanded ? feed : feed.slice(0, 8)
  return (
    <div className="flex flex-col gap-2.5 min-w-0">
      <p className="m-0 text-[12.5px] text-pewter leading-relaxed">
        汇总被当前目标引用的项目、求职与决策版本（按真实保存时间排序）。若目标引用的是旧版，会明确标注；点击标题打开该版本，点击目标名跳回星图追踪。
      </p>
      <ol className="m-0 p-0 list-none flex flex-col min-w-0">
        {shown.map((item, i) => {
          const src = item.v
          const staleGoal = item.goalLinks.some(g => g.stale)
          const color = kindColor(item.kind)
          return (
            <li key={src.key} className="grid grid-cols-[22px_3px_minmax(0,1fr)] gap-x-2.5 py-2 border-b border-[color:var(--line-1)] last:border-b-0 min-w-0 items-start">
              <span className="font-mono text-[11.5px] text-pewter text-right pt-0.5">{String(i + 1).padStart(2, "0")}</span>
              <span aria-hidden className="self-stretch rounded-full" style={{ background: color }} />
              <div className="min-w-0 flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                  <Capsule color={color}>{item.kind}</Capsule>
                  <span className="font-mono text-[11.5px] text-pewter">v{src.version}</span>
                  {src.key === item.latestKey ? <span className="text-[11.5px] text-pewter">当前版</span> : <Capsule color="var(--pewter)">历史版本</Capsule>}
                  {staleGoal && <Capsule color={WARN} title="至少有一个目标引用的是此记录的旧版本">目标引用旧版</Capsule>}
                  <span className="ml-auto font-mono text-[11.5px] text-pewter shrink-0">{fmtTime(src.created)}</span>
                </div>
                <button type="button" onClick={() => onOpen(src.key)} title={`打开此版本详情：${src.key}`}
                  className="text-left text-[13.5px] font-semibold text-bone hover:text-halo leading-snug break-words">
                  <span className="inline-flex items-start gap-1.5 min-w-0">
                    <span className="min-w-0 [overflow-wrap:anywhere]">{titleOf(src)}</span>
                    <ArrowUpRight size={13} className="shrink-0 mt-1 text-pewter" />
                  </span>
                </button>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-pewter min-w-0">
                  <span>被目标引用：</span>
                  {item.goalLinks.slice(0, 3).map(gl => (
                    <button key={gl.goal.uid} type="button" onClick={() => onTrace(gl.goal.uid)}
                      title={`在星图中追踪目标：${titleOf(gl.goal)}`}
                      className="rounded px-1.5 py-0.5 text-left hover:brightness-125 max-w-[24ch] truncate"
                      style={{ background: tint(GOAL_ACCENT, 12), color: "var(--ash)" }}>
                      {titleOf(gl.goal)}{gl.stale ? "（引用旧版）" : ""}
                    </button>
                  ))}
                  {item.goalLinks.length > 3 && <span>等 {item.goalLinks.length} 个目标</span>}
                  {src.key !== item.latestKey && (
                    <button type="button" onClick={() => onOpen(item.latestKey)}
                      className="ml-auto font-semibold underline decoration-[var(--slate)] underline-offset-4 hover:text-halo">
                      打开最新版
                    </button>
                  )}
                </div>
              </div>
            </li>
          )
        })}
      </ol>
      {feed.length > 8 && (
        <button type="button" onClick={() => setExpanded(v => !v)} aria-expanded={expanded}
          className="self-start text-[12.5px] font-semibold text-ash hover:text-halo underline decoration-[var(--slate)] underline-offset-4">
          {expanded ? "收起为最近 8 条" : `展开全部 ${feed.length} 条版本记录`}
        </button>
      )}
    </div>
  )
}

const MODE_TABS: Array<{ key: "graph" | "tree" | "matrix"; label: string; icon: typeof Waypoints }> = [
  { key: "graph", label: "径向星图", icon: Waypoints },
  { key: "tree", label: "分层树", icon: ListTree },
  { key: "matrix", label: "行动矩阵", icon: Columns3 },
]

export function GoalsView({ matches, rows, idx, select, edit }: WorkViewProps & { idx: ArchiveIndex }) {
  const goals = useMemo(() => matches.filter(r => r.kind === "目标"), [matches])
  const allGoals = useMemo(() => rows.filter(r => r.kind === "目标"), [rows])
  const allProjects = useMemo(() => rows.filter(r => r.kind === "项目" && !isMilestoneMarker(r.body)), [rows])
  const [mode, setMode] = useState<"graph" | "tree" | "matrix">("graph")
  const [traceUid, setTraceUid] = useState<string | null>(null)

  const stats = useMemo(() => goalStats(goals, idx), [goals, idx])
  const goalToGoal = useMemo(() => goalEdges(goals, idx), [goals, idx])
  const linkTotals = useMemo(() => {
    const totals: Record<string, number> = { 项目: 0, 求职: 0, 决策: 0, 经历: 0, 判断: 0 }
    for (const g of goals) for (const l of resolveLinks(g, idx)) {
      if (l.record && l.record.kind in totals) totals[l.record.kind]++
    }
    return totals
  }, [goals, idx])

  if (allGoals.length === 0) {
    return (
      <Section name="goals-empty" accent={GOAL_ACCENT}>
        <SectionHead title="目标层级与行动关联" icon={Target} accent={GOAL_ACCENT} />
        <EmptyGuide
          icon={Target}
          accent={GOAL_ACCENT}
          title="还没有「目标」记录"
          description="目标写希望改变的事。把目标与项目、求职、经历或下层目标显式关联，星图、分层树与矩阵才会显示真实的结构与行动进展。"
          steps={[
            { title: "设定一个目标", body: "写清希望改变的事及背景；发生时间可留空或写「明年」。本页不按正文关键词推算完成度。" },
            { title: "用关联记录建立层级", body: "在目标编辑的「关联记录」中勾选下层目标或项目/求职/决策，目标间引用会自动形成分层结构。" },
            { title: "把目标接到行动", body: "从目标卡片可直接「新建项目并关联」「新建求职并关联」，之后每次修订都会出现在行动近况中。" },
          ]}
          actions={<>
            <button type="button" className="action primary" onClick={() => edit({ kind: "目标" })}><Plus size={15} />设定一个目标</button>
            <button type="button" className="action" onClick={() => edit({ kind: "项目" })}>先新建项目</button>
          </>}
        />
      </Section>
    )
  }

  if (goals.length === 0) {
    return <FilterEmpty label="目标" total={allGoals.length} kind="目标" />
  }

  const defaultFocus = [...goals].sort((a, b) =>
    (resolveLinks(b, idx).length + (idx.incomingByUid.get(b.uid)?.length || 0)) -
    (resolveLinks(a, idx).length + (idx.incomingByUid.get(a.uid)?.length || 0)) ||
    b.created.localeCompare(a.created))[0]
  const effectiveTraceUid = traceUid && goals.some(g => g.uid === traceUid) ? traceUid : defaultFocus.uid
  const traceGoal = goals.find(g => g.uid === effectiveTraceUid) || goals[0]

  const statTiles = [
    { key: "total", label: "目标记录", value: goals.length, max: allGoals.length, ring: false, color: GOAL_ACCENT, sub: `全库最新共 ${allGoals.length} 个目标` },
    { key: "action", label: "有关联行动", value: stats.action, max: stats.total, ring: true, color: KIND_COLORS["项目"], sub: "关联了项目或求职（计数，非完成度）" },
    { key: "rel", label: "有目标间关联", value: stats.rel, max: stats.total, ring: true, color: "var(--series-5)", sub: "与其他目标有直接引用关系" },
    { key: "basis", label: "有经历或判断依据", value: stats.basis, max: stats.total, ring: true, color: KIND_COLORS["经历"], sub: "显式关联了经历原文或判断" },
  ]

  return (
    <div className="flex flex-col gap-6 min-w-0">
      <Section name="goals-overview" accent={GOAL_ACCENT}>
        <SectionHead title="目标层级与行动关联" icon={Target} accent={GOAL_ACCENT} meta={`${goals.length} 个目标${goals.length !== allGoals.length ? ` / 全库 ${allGoals.length}` : ""}`} />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5 min-w-0">
          {statTiles.map(t => (
            <div key={t.key} className="flex items-center gap-3 rounded-lg px-3 py-2.5 min-w-0"
              style={{
                background: `linear-gradient(140deg, ${tint(t.color, 12)}, ${tint(t.color, 2)} 80%)`,
                boxShadow: `inset 0 0 0 1px ${tint(t.color, 26)}`,
              }}>
              {t.ring
                ? <MiniRing value={t.value} max={t.max} color={t.color} size={48} label={`${t.label}：${t.value}/${t.max}`} display={`${t.value}/${t.max}`} />
                : <span className="font-sans font-light text-[34px] leading-none tabular-nums shrink-0 px-1" style={{ color: t.color }}>{t.value}</span>}
              <div className="min-w-0">
                <div className="text-[12px] font-semibold text-pewter leading-tight">{t.label}</div>
                {t.ring && <div className="font-sans text-[19px] font-light text-halo leading-tight">{t.value} <span className="text-[12.5px] text-pewter">/ {t.max}</span></div>}
                <div className="text-[11.5px] text-ash leading-snug break-words">{t.sub}</div>
              </div>
            </div>
          ))}
        </div>
        <p className="m-0 text-[12.5px] text-ash leading-relaxed">
          当前 {goals.length} 个目标中：{stats.action} 个关联了项目或求职，{stats.rel} 个与其他目标有直接关联，{stats.basis} 个关联了经历或判断。
          共 {goalToGoal.length} 处目标间引用（{goalToGoal.filter(e => e.stale).length} 处指向旧版）；直接引用项目 {linkTotals["项目"]} 次、求职 {linkTotals["求职"]} 次、决策 {linkTotals["决策"]} 次、经历 {linkTotals["经历"]} 次、判断 {linkTotals["判断"]} 次。
        </p>
      </Section>

      <Section name="goals-structure" accent="var(--series-5)">
        <SectionHead title="目标结构与行动追踪" icon={MODE_TABS.find(t => t.key === mode)!.icon} accent="var(--series-5)"
          actions={
            <div className="inline-flex rounded-md p-0.5" style={{ background: "var(--surface-1)", boxShadow: "inset 0 0 0 1px var(--line-1)" }}>
              {MODE_TABS.map(({ key, label, icon: Icon }) => (
                <button key={key} type="button" aria-pressed={mode === key} onClick={() => setMode(key)}
                  className={cn("inline-flex items-center gap-1.5 px-2.5 py-1 text-[12.5px] font-semibold rounded", mode === key ? "text-halo" : "text-pewter hover:text-ash")}
                  style={mode === key ? { background: "var(--surface-3)", boxShadow: `inset 0 0 0 1px ${tint("var(--series-5)", 45)}` } : undefined}>
                  <Icon size={13} />{label}
                </button>
              ))}
            </div>
          } />
        {mode === "graph" && (
          <GoalStarMap goals={goals} idx={idx} traceUid={effectiveTraceUid}
            onTrace={uid => setTraceUid(uid)} onOpen={select} onEdit={edit} />
        )}
        {mode === "tree" && (
          <div className="flex flex-col gap-4 min-w-0">
            <GoalLayerTree goals={goals} idx={idx} traceUid={effectiveTraceUid} onTrace={uid => setTraceUid(uid)} onOpen={select} />
            {traceGoal && <GoalTraceCard goal={traceGoal} idx={idx} onOpen={select} onEdit={edit} />}
          </div>
        )}
        {mode === "matrix" && (
          <div className="flex flex-col gap-4 min-w-0">
            <GoalProjectMatrix goals={goals} allProjects={allProjects} idx={idx} onOpen={select} onEdit={edit}
              onTrace={uid => setTraceUid(uid)} />
            {traceGoal && <GoalTraceCard goal={traceGoal} idx={idx} onOpen={select} onEdit={edit} />}
          </div>
        )}
      </Section>

      <Section name="goals-feed" accent={KIND_COLORS["项目"]}>
        <SectionHead title="行动关联近况" icon={Network} accent={KIND_COLORS["项目"]} meta="目标引用的项目 / 求职 / 决策版本" />
        <LinkedActionFeed goals={goals} idx={idx} onOpen={select} onTrace={uid => { setTraceUid(uid); setMode("graph") }} onEdit={edit} />
      </Section>
    </div>
  )
}

export default GoalsView
