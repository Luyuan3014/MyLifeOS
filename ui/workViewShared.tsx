/* Adapted from Daniel Miessler's LifeOS (b0f3e245): app/risk/RiskViews.tsx, app/atlas/atlasMarks.tsx,
   app/work/NowView.tsx, app/work/page.tsx, app/risk/page.tsx, app/telos/_v7/app.tsx, app/telos/_v7/charts.tsx,
   components/teams/DecisionCard.tsx, components/EmptyStateGuide.tsx. See THIRD_PARTY_NOTICES.md. */
import { useState, type ReactNode } from "react"
import {
  ArrowRight, ChevronDown, ChevronUp, ChevronsUpDown, History, Link2, MessageSquare,
  Sparkles, type LucideIcon,
} from "lucide-react"
import { Capsule, tint } from "./pulse/marks"
import { cn } from "./pulse/chrome"
import { WARN, judgmentAccent, kindColor, titleOf, type ResolvedLink } from "./workViewModel"
import type { SnapshotRecord } from "./bridge"

export const fmtDate = (iso: string | undefined) => (iso && iso.length >= 10 ? iso.slice(0, 10) : "—")
export const fmtTime = (iso: string | undefined) => (iso && iso.length >= 16 ? iso.slice(0, 16).replace("T", " ") : iso || "—")

// app/risk/RiskViews.tsx CountTile, made clickable as a filter control (aria-pressed).
export function CountTile({ label, value, sub, color, onClick, active }: {
  label: string; value: ReactNode; sub?: ReactNode; color: string; onClick?: () => void; active?: boolean
}) {
  const body = (
    <>
      <span className="text-[12.5px] font-semibold text-pewter">{label}</span>
      <span className="font-sans font-light text-[28px] sm:text-[30px] leading-none tabular-nums" style={{ color }}>{value}</span>
      {sub && <span className="text-[12px] text-ash leading-snug break-words">{sub}</span>}
    </>
  )
  const cls = cn(
    "rounded-lg px-3 py-2.5 min-w-0 flex flex-col gap-1.5 text-left transition-[filter]",
    onClick && "cursor-pointer hover:brightness-110",
  )
  const style = {
    background: `linear-gradient(140deg, ${tint(color, 13)}, ${tint(color, 2)} 80%)`,
    boxShadow: active ? `inset 0 0 0 2px ${color}` : `inset 0 0 0 1px ${tint(color, 26)}`,
  }
  if (!onClick) return <div className={cls} style={style}>{body}</div>
  return <button type="button" onClick={onClick} aria-pressed={active} className={cls} style={style}>{body}</button>
}

// app/work/NowView.tsx GapTile — gap callout that filters its source list on click.
export function GapTile({ value, label, sub, tone, onClick, active }: {
  value: number; label: string; sub?: ReactNode; tone: string; onClick?: () => void; active?: boolean
}) {
  const color = value > 0 ? tone : "var(--pewter)"
  return (
    <button type="button" onClick={onClick} aria-pressed={active}
      className="group flex flex-col gap-1.5 min-w-0 rounded-md px-3 py-2.5 text-left transition-colors hover:brightness-110 cursor-pointer"
      style={{
        background: `linear-gradient(135deg, ${tint(color, 12)}, ${tint(color, 2)} 75%)`,
        boxShadow: active ? `inset 0 0 0 2px ${color}` : `inset 0 0 0 1px ${tint(color, 24)}`,
      }}>
      <span className="flex items-baseline gap-2 min-w-0 flex-wrap">
        <span className="font-light text-[28px] leading-none tabular-nums" style={{ color }}>{value}</span>
        <span className="text-[13px] font-semibold text-bone leading-snug break-words">{label}</span>
      </span>
      {sub && <span className="font-mono text-[12px] text-pewter leading-snug break-words">{sub}</span>}
    </button>
  )
}

// app/atlas/atlasMarks.tsx BarRow — label, proportional share bar, count; clickable to filter.
export function BarRow({ label, value, max, color, note, title, onClick, active }: {
  label: ReactNode; value: number; max: number; color: string; note?: ReactNode; title?: string
  onClick?: () => void; active?: boolean
}) {
  const body = (
    <>
      <span className="min-w-0 text-[13px] text-bone leading-snug break-words">
        {label}{note && <span className="text-pewter"> {note}</span>}
      </span>
      <span aria-hidden className="h-[7px] rounded-full overflow-hidden self-center" style={{ background: "var(--lead)" }}>
        <span className="block h-full rounded-full" style={{ width: value > 0 ? `${Math.max(3, (value / Math.max(1, max)) * 100)}%` : "0%", background: color }} />
      </span>
      <span className="font-mono text-[12.5px] text-halo text-right tabular-nums">{value}</span>
    </>
  )
  const cls = cn(
    "grid items-center gap-x-3 py-1 min-w-0 w-full text-left grid-cols-[minmax(0,1.3fr)_minmax(40px,1fr)_auto] rounded",
    onClick && "cursor-pointer hover:bg-[var(--surface-1)]",
  )
  if (!onClick) return <div title={title} className={cls}>{body}</div>
  return (
    <button type="button" onClick={onClick} title={title} aria-pressed={active}
      className={cls} style={active ? { boxShadow: `inset 0 0 0 1px ${tint(color, 60)}`, background: tint(color, 8) } : undefined}>
      {body}
    </button>
  )
}

// app/atlas/atlasMarks.tsx Ring — real count ratio (value/max), never a guessed percentage.
export function MiniRing({ value, max, color, size = 44, label, display }: {
  value: number; max: number; color: string; size?: number; label: string; display?: ReactNode
}) {
  const stroke = size >= 54 ? 5 : 4
  const r = (size - stroke - 2) / 2
  const c = 2 * Math.PI * r
  const frac = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0" role="img" aria-label={label}>
      <title>{label}</title>
      <circle cx={size / 2} cy={size / 2} r={r} fill={tint(color, 8)} stroke={tint(color, 22)} strokeWidth={stroke} />
      {frac > 0 && (
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke}
          strokeLinecap={frac < 1 ? "round" : "butt"} strokeDasharray={`${(frac * c).toFixed(2)} ${c.toFixed(2)}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      )}
      <text x={size / 2} y={size / 2 + 4} textAnchor="middle" fontSize={size >= 54 ? 13 : 10.5} fontWeight={700} fill="var(--halo)" fontFamily="var(--mono)">
        {display ?? `${value}/${max}`}
      </text>
    </svg>
  )
}

// app/work/page.tsx SortHeader — first click uses an obvious direction.
export function SortHeader({ label, active, dir, onClick, align = "left" }: {
  label: ReactNode; active: boolean; dir: 1 | -1; onClick: () => void; align?: "left" | "right"
}) {
  return (
    <button type="button" onClick={onClick}
      className={cn("inline-flex items-center gap-1 p-0 bg-transparent border-0 cursor-pointer font-sans text-[12.5px] font-semibold",
        active ? "text-halo" : "text-pewter hover:text-ash")}
      style={{ justifyContent: align === "right" ? "flex-end" : "flex-start" }}>
      <span>{label}</span>
      {active ? (dir === -1 ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />)
        : <ChevronsUpDown className="w-3 h-3" style={{ opacity: 0.4 }} />}
    </button>
  )
}

// app/risk/page.tsx Chip — short tick whose length reflects presence (linked vs none).
export function LegChip({ label, count, color, title, onClick, active }: {
  label: string; count?: number; color: string; title: string; onClick?: () => void; active?: boolean
}) {
  const shown = count === undefined || count > 0
  const inner = (
    <>
      <svg aria-hidden width={5} height={13} className="shrink-0"><line x1={2.5} x2={2.5} y1={12} y2={shown ? 1 : 8} stroke={shown ? color : "var(--slate)"} strokeWidth={3} strokeLinecap="round" /></svg>
      <span className="text-[12px] text-ash">{label}</span>
      {count !== undefined && <span className="text-[12px] font-mono font-semibold" style={{ color: shown ? color : "var(--pewter)" }}>{count}</span>}
    </>
  )
  const cls = cn(
    "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 leading-[18px] min-w-0",
    onClick && "cursor-pointer hover:brightness-125",
  )
  const style = {
    background: shown ? tint(color, active ? 22 : 10) : "transparent",
    boxShadow: active ? `inset 0 0 0 1.5px ${color}` : `inset 0 0 0 1px ${tint(color, shown ? 28 : 18)}`,
  }
  if (!onClick) return <span title={title} className={cls} style={style}>{inner}</span>
  return <button type="button" onClick={onClick} title={title} aria-pressed={active} className={cls} style={style}>{inner}</button>
}

// A single record row (main open button + sibling action buttons, never nested buttons).
export function RecordRow({ rec, openKey, onOpen, isOld, extraBadges, actions, excerpt = false, accent }: {
  rec?: SnapshotRecord; openKey?: string; onOpen: (key: string) => void; isOld?: boolean
  extraBadges?: ReactNode; actions?: ReactNode; excerpt?: boolean; accent?: string
}) {
  const key = openKey || rec?.key || ""
  const color = accent || (rec ? kindColor(rec.kind) : "var(--pewter)")
  if (!rec) {
    return (
      <div className="rounded-md px-3 py-2 text-[13px] text-flare flex items-center justify-between gap-2 min-w-0" style={{ background: "var(--surface-1)" }}>
        <span className="font-mono break-all">未找到关联版本 {openKey || "（空）"}</span>
        {actions}
      </div>
    )
  }
  return (
    <div className="group relative rounded-md pl-3 pr-2.5 py-2 min-w-0 flex flex-col gap-1"
      style={{
        background: `linear-gradient(135deg, ${tint(color, 8)}, ${tint(color, 2)} 80%)`,
        boxShadow: `inset 0 0 0 1px ${tint(color, 18)}`,
      }}>
      <span aria-hidden className="absolute left-0 top-0 bottom-0 w-[2.5px] rounded-l-md" style={{ background: color }} />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
        <Capsule color={color}>{rec.kind}</Capsule>
        <span className="font-mono text-[11.5px] text-pewter">v{rec.version}</span>
        {isOld === true && <Capsule color={WARN} title="该引用指向的版本不是当前最新版">旧版引用</Capsule>}
        {isOld === false && <span className="text-[11.5px] text-pewter">当前版</span>}
        {rec.kind === "判断" && rec.state && <Capsule color={judgmentAccent(rec.state)}>{rec.state}</Capsule>}
        {rec.review && rec.kind === "判断" && <Capsule color={WARN} title="该判断引用的依据已有新版，需核对">依据有新版</Capsule>}
        {extraBadges}
        <span className="ml-auto font-mono text-[11.5px] text-pewter shrink-0" title={`保存时间 ${rec.created}`}>{fmtDate(rec.created)}</span>
      </div>
      <button type="button" onClick={() => onOpen(key)} disabled={!key}
        title={`打开此记录详情：${rec.key}`}
        className="text-left min-w-0 text-[13.5px] font-semibold text-bone hover:text-halo leading-snug break-words">
        <span className="inline-flex items-start gap-1.5 min-w-0">
          <span className="min-w-0 [overflow-wrap:anywhere]">{titleOf(rec)}</span>
          <ArrowRight size={13} className="shrink-0 mt-1 text-pewter group-hover:text-hand" />
        </span>
      </button>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11.5px] text-pewter min-w-0">
        <span className="min-w-0 break-words">{rec.when ? `发生时间：${rec.when}` : "未填写发生时间"}</span>
        {actions && <span className="inline-flex flex-wrap items-center gap-2 ml-auto">{actions}</span>}
      </div>
      {excerpt && rec.body && (
        <p className="m-0 mt-0.5 text-[12.5px] text-ash leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] max-h-28 overflow-auto">
          {rec.body}
        </p>
      )}
    </div>
  )
}

export function LinkRow({ link, onOpen, extraBadges, actions, excerpt, latestAction = true }: {
  link: ResolvedLink; onOpen: (key: string) => void; extraBadges?: ReactNode; actions?: ReactNode
  excerpt?: boolean; latestAction?: boolean
}) {
  if (!link.record) return <RecordRow openKey={link.ref} onOpen={onOpen} />
  const staleActions = (
    <>
      {actions}
      {link.stale && link.latest && latestAction && (
        <button type="button" onClick={() => onOpen(link.latest!.key)}
          className="text-[12px] font-semibold text-ash hover:text-halo underline decoration-[var(--slate)] underline-offset-4">
          查看最新版 v{link.latest.version}
        </button>
      )}
    </>
  )
  return (
    <RecordRow rec={link.record} openKey={link.ref} onOpen={onOpen} isOld={link.stale}
      extraBadges={extraBadges} excerpt={excerpt} actions={staleActions} />
  )
}

export function LinkList({ links, onOpen, empty = "暂无关联记录。", excerpt = false }: {
  links: ResolvedLink[]; onOpen: (key: string) => void; empty?: string; excerpt?: boolean
}) {
  if (!links.length) return <p className="m-0 text-[13px] text-pewter">{empty}</p>
  return <div className="flex flex-col gap-2 min-w-0">{links.map((l, i) => <LinkRow key={`${l.ref}-${i}`} link={l} onOpen={onOpen} excerpt={excerpt} />)}</div>
}

// app/atlas/atlasMarks.tsx HeatMatrix — interactive, keyboard-accessible cells and row labels.
export function HeatMatrix({ rows, cols, value, rowLabel, rowNote, colLabel, colColor, name, label, onCellClick, onRowClick, activeRow, phoneCols = 4 }: {
  rows: string[]; cols: string[]; value: (r: string, c: string) => number
  rowLabel: (r: string) => ReactNode; rowNote?: (r: string) => ReactNode; colLabel: (c: string) => ReactNode
  colColor?: (c: string) => string; name: string; label: string; onCellClick?: (r: string, c: string) => void
  onRowClick?: (r: string) => void; activeRow?: string | null; phoneCols?: number
}) {
  let max = 1
  for (const r of rows) for (const c of cols) max = Math.max(max, value(r, c))
  const hide = (i: number) => (i >= phoneCols ? " hidden lg:table-cell" : "")
  return (
    <div className="w-full max-w-full overflow-x-auto min-w-0">
      <table data-matrix={name} aria-label={label} className="w-full min-w-[460px] border-separate border-spacing-[3px] text-[12.5px] table-fixed">
        <thead>
          <tr>
            <th className="w-[28%] text-left text-[12px] font-semibold text-pewter pb-1">记录</th>
            {cols.map((c, i) => (
              <th key={c} scope="col" className={"font-semibold text-pewter text-[12px] leading-tight align-bottom pb-1 break-words text-center" + hide(i)}>
                {colLabel(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r}>
              <th scope="row" className={"text-left font-semibold text-bone leading-snug pr-2 break-words align-middle" + (activeRow === r ? " text-halo" : "")}>
                {onRowClick ? (
                  <button type="button" onClick={() => onRowClick(r)} className="text-left font-semibold text-bone hover:text-hand break-words">
                    {rowLabel(r)}
                  </button>
                ) : rowLabel(r)}
                {rowNote && <span className="block text-[11.5px] font-normal text-pewter">{rowNote(r)}</span>}
              </th>
              {cols.map((c, i) => {
                const v = value(r, c)
                const col = (colColor && colColor(c)) || "var(--series-2)"
                const cellStyle = {
                  background: v ? tint(col, 14 + Math.round(44 * Math.sqrt(v / max))) : "var(--lead)",
                  color: v ? "var(--halo)" : "var(--pewter)",
                  boxShadow: v ? `inset 0 0 0 1px ${tint(col, 45)}` : undefined,
                }
                return (
                  <td key={c} className={"p-0" + hide(i)}>
                    {onCellClick && v > 0 ? (
                      <button type="button" onClick={() => onCellClick(r, c)} title={`查看这 ${v} 条关联`}
                        className="w-full h-[32px] rounded-[4px] flex items-center justify-center font-mono text-[12px] cursor-pointer hover:brightness-125"
                        style={cellStyle}>
                        {v}
                      </button>
                    ) : (
                      <div title={`${v} 条`} className="h-[32px] rounded-[4px] flex items-center justify-center font-mono text-[12px]" style={cellStyle}>
                        {v ? v : "·"}
                      </div>
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// app/telos/_v7/app.tsx GraphView + charts.tsx GoalOrbit — concentric rings, curved edges, click to trace/open.
export type OrbitNode = { id: string; label: string; sub?: string; color: string; r?: number; hollow?: boolean; dashed?: boolean }
export type OrbitRing = { key: string; label: string; nodes: OrbitNode[]; dashed?: boolean }
export type OrbitEdge = { from: string; to: string; color: string; dashed?: boolean }

export function Constellation({ center, rings, edges, activeId, onPick, label, hint }: {
  center: OrbitNode; rings: OrbitRing[]; edges: OrbitEdge[]; activeId?: string | null
  onPick: (id: string) => void; label: string; hint?: string
}) {
  const [hover, setHover] = useState<string | null>(null)
  const liveRings = rings.filter(r => r.nodes.length > 0)
  const S = 480, CX = S / 2, CY = S / 2
  const radii = liveRings.map((_, i) => liveRings.length === 1 ? 110 : 74 + (i * 96) / (liveRings.length - 1))
  const positions = new Map<string, { x: number; y: number; node: OrbitNode }>()
  const placedRings = liveRings.map((ring, ri) => {
    const r = radii[ri]
    const n = ring.nodes.length
    ring.nodes.forEach((node, i) => {
      const theta = n === 2 ? (ri % 2 === 0 ? -Math.PI / 2 : 0) + i * Math.PI : (i / n) * Math.PI * 2 - Math.PI / 2 + (ri % 2 ? Math.PI / Math.max(1, n) : 0)
      positions.set(node.id, { x: CX + r * Math.cos(theta), y: CY + r * Math.sin(theta), node })
    })
    return { ring, r }
  })
  positions.set(center.id, { x: CX, y: CY, node: center })
  const lit = hover || activeId || null
  const litNeighbors = lit ? new Set([lit, ...edges.flatMap(e => e.from === lit ? [e.to] : e.to === lit ? [e.from] : [])]) : null

  return (
    <figure className="m-0 min-w-0 w-full">
      <div className="relative w-full max-w-[520px] mx-auto">
        <svg viewBox={`0 0 ${S} ${S}`} className="block w-full h-auto overflow-visible select-none" role="group" aria-label={label}>
          {placedRings.map(({ ring, r }) => (
            <g key={`guide-${ring.key}`}>
              <circle cx={CX} cy={CY} r={r} fill="none" stroke={ring.dashed ? "var(--slate)" : "var(--halo)"}
                strokeOpacity={ring.dashed ? 0.45 : 0.34} strokeWidth={1.2} strokeDasharray={ring.dashed ? "3 5" : undefined} />

            </g>
          ))}
          {edges.map((e, i) => {
            const a = positions.get(e.from), b = positions.get(e.to)
            if (!a || !b) return null
            const hot = !!lit && (e.from === lit || e.to === lit)
            const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2 - 16
            return (
              <path key={i} d={`M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`}
                fill="none" stroke={e.color} strokeOpacity={lit ? (hot ? 0.88 : 0.12) : 0.38}
                strokeWidth={hot ? 1.8 : 1.15} strokeDasharray={e.dashed ? "4 4" : undefined} />
            )
          })}
          {placedRings.flatMap(({ ring }) => ring.nodes.map(node => {
            const p = positions.get(node.id)!
            const r = node.r || 10
            const isLit = lit === node.id
            const dim = litNeighbors ? !litNeighbors.has(node.id) : false
            const circumferenceSlot = (2 * Math.PI * Math.hypot(p.x - CX, p.y - CY)) / Math.max(1, ring.nodes.length)
            const showLabel = isLit || circumferenceSlot >= 92
            const short = node.label.length > 5 ? node.label.slice(0, 5) + "…" : node.label
            return (
              <g key={node.id} role="button" tabIndex={0} aria-label={`${node.label}${node.sub ? "，" + node.sub : ""}`}
                style={{ cursor: "pointer" }} opacity={dim ? 0.3 : 1}
                onClick={() => onPick(node.id)}
                onMouseEnter={() => setHover(node.id)} onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(node.id)} onBlur={() => setHover(null)}
                onKeyDown={ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); onPick(node.id) } }}>
                <title>{`${node.label}${node.sub ? " · " + node.sub : ""}`}</title>
                <circle cx={p.x} cy={p.y} r={Math.max(20, r + 9)} fill="transparent" style={{ pointerEvents: "all" }} />
                {isLit && <circle cx={p.x} cy={p.y} r={r + 6} fill="none" stroke="var(--hand)" strokeWidth={1.6} />}
                <circle cx={p.x} cy={p.y} r={r} fill={node.hollow ? "var(--surface-1)" : node.color}
                  stroke={node.color} strokeWidth={node.hollow ? 2 : 1.4} strokeDasharray={node.dashed ? "2 2" : undefined} />
                {showLabel && (
                  <text x={p.x} y={p.y - r - 6} textAnchor="middle" fontSize={14} fontWeight={isLit ? 700 : 600}
                    className="hidden sm:inline"
                    fill={isLit ? "var(--halo)" : "var(--bone)"} stroke="var(--surface-2)" strokeOpacity={0.85} strokeWidth={4} paintOrder="stroke">
                    {short}
                  </text>
                )}
              </g>
            )
          }))}
          <g role="button" tabIndex={0} aria-label={`中心：${center.label}`} style={{ cursor: "pointer" }}
            onClick={() => onPick(center.id)} onKeyDown={ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); onPick(center.id) } }}>
            <title>{center.label}</title>
            <circle cx={CX} cy={CY} r={26} fill={tint(center.color, 28)} stroke={center.color} strokeWidth={2} />
            <circle cx={CX} cy={CY} r={19} fill={center.color} fillOpacity={0.9} />
          </g>
        </svg>
      </div>
      <div className="mt-1 text-center text-[13px] font-semibold text-halo break-words" title={center.label}>中心：{center.label}</div>
      <div className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[12px] text-pewter">
        {liveRings.map(ring => (
          <span key={`legend-${ring.key}`} className="inline-flex items-center gap-1.5">
            <span aria-hidden className="w-3 h-3 rounded-full inline-block" style={{ border: `1.5px ${ring.dashed ? "dashed" : "solid"} var(--ash)`, background: tint(ring.nodes[0]?.color || "var(--ash)", 20) }} />
            <span>{ring.label}（{ring.nodes.length}）</span>
          </span>
        ))}
      </div>
      {hint && <figcaption className="mt-1 text-center text-[12px] text-pewter">{hint}</figcaption>}
    </figure>
  )
}

// components/EmptyStateGuide.tsx — hairline guide with concrete local actions (offline, no /interview).
export function EmptyGuide({ icon: Icon = Sparkles, title, description, steps, actions, accent = "var(--series-2)" }: {
  icon?: LucideIcon; title: string; description: string
  steps: Array<{ title: string; body: ReactNode }>
  actions?: ReactNode; accent?: string
}) {
  const icons = [MessageSquare, Link2, History]
  return (
    <div className="py-3 px-1 min-w-0">
      <div className="flex items-start gap-3 mb-4 min-w-0">
        <span className="w-9 h-9 rounded-full inline-flex items-center justify-center shrink-0"
          style={{ background: tint(accent, 15), boxShadow: `inset 0 0 0 1px ${tint(accent, 35)}` }}>
          <Icon className="w-4 h-4" style={{ color: accent }} strokeWidth={1.6} />
        </span>
        <div className="min-w-0">
          <h3 className="m-0 text-[17px] font-bold text-halo leading-snug break-words">{title}</h3>
          <p className="m-0 mt-1 text-[14px] text-ash leading-relaxed break-words">{description}</p>
        </div>
      </div>
      <ol className="list-none m-0 p-0 space-y-2.5">
        {steps.map((s, i) => {
          const StepIcon = icons[i % icons.length]
          return (
            <li key={i} className="flex items-start gap-2.5 text-[13.5px] min-w-0">
              <StepIcon className="w-4 h-4 text-pewter mt-0.5 shrink-0" strokeWidth={1.6} />
              <div className="min-w-0 break-words">
                <span className="text-bone font-semibold">{s.title}</span>
                <span className="text-ash"> — {s.body}</span>
              </div>
            </li>
          )
        })}
      </ol>
      {actions && <div className="mt-4 flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  )
}

export function FilterEmpty({ label, total, kind }: { label: string; total: number; kind: string }) {
  return (
    <div className="rounded-md px-4 py-5 text-center text-[13.5px] text-ash" style={{ background: "var(--surface-1)" }}>
      当前搜索或筛选条件下没有{label}的记录（全库最新「{kind}」共 {total} 条）。可调整上方搜索词或清除本页筛选。
    </div>
  )
}

// app/atlas/atlasMarks.tsx Pager — bounded pager so large archives keep the dashboard compact.
export function Pager({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (p: number) => void }) {
  if (total <= size) return null
  const last = Math.max(0, Math.ceil(total / size) - 1)
  const cur = Math.min(page, last)
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-2 text-[13px] min-w-0">
      <span className="font-mono text-pewter">第 {cur + 1}/{last + 1} 页 · 共 {total} 项</span>
      <div className="flex items-center gap-3">
        <button type="button" disabled={cur <= 0} onClick={() => onPage(cur - 1)} className="font-semibold text-ash hover:text-halo underline decoration-[var(--slate)] underline-offset-4 disabled:opacity-40">上一页</button>
        <button type="button" disabled={cur >= last} onClick={() => onPage(cur + 1)} className="font-semibold text-ash hover:text-halo underline decoration-[var(--slate)] underline-offset-4 disabled:opacity-40">下一页</button>
      </div>
    </div>
  )
}

export function LetterDisc({ letter, color, size = 32 }: { letter: string; color: string; size?: number }) {
  return (
    <span aria-hidden className="inline-flex items-center justify-center rounded-full shrink-0 font-mono font-bold"
      style={{
        width: size, height: size, fontSize: size > 32 ? 16 : 14, color: "var(--halo)",
        background: tint(color, 22), boxShadow: `inset 0 0 0 2px ${tint(color, 65)}`,
      }}>{letter}</span>
  )
}
