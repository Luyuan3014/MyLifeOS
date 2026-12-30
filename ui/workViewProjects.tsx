/* Adapted from Daniel Miessler's LifeOS (b0f3e245): app/work/WorkBoardView.tsx, app/work/WeekRing.tsx,
   app/work/NowView.tsx (StateOfWork / SegmentBar / GapTile), app/risk/page.tsx (Chip). See THIRD_PARTY_NOTICES.md. */
import { useMemo, useState, type CSSProperties } from "react"
import {
  ChevronDown, ChevronUp, Crosshair, Layers, Link2, Network, Plus, Sparkles, Target, X,
} from "lucide-react"
import { Section, SectionHead, Capsule, SegmentBar, Legend, tint } from "./pulse/marks"
import { cn } from "./pulse/chrome"
import type { SnapshotRecord } from "./bridge"
import {
  PROJECT_LINK_GROUPS, WARN, achievementTitle,
  buildActivityDays, groupProjects, incomingOf, kindColor, linkCountByKind, projectMatchesGap,
  projectGroupKey, resolveLinks, statusAccent, titleOf, versionsOf,
  type ArchiveIndex, type ProjectGapKey, type ProjectGroupMode, type ProjectSort, type WorkViewProps,
} from "./workViewModel"
import {
  BarRow, EmptyGuide, FilterEmpty, GapTile, LinkList, LinkRow, RecordRow, fmtDate,
  Constellation, type OrbitEdge, type OrbitNode, type OrbitRing,
} from "./workViewShared"
import { isMilestoneMarker } from "./planFormat"

const DAY_MS = 86_400_000
const OPENED_ACCENT = "var(--series-2)" // queued/new blue in upstream workPalette
const CLOSED_ACCENT = "var(--series-3)" // series-3 revision green (never implies "closed")

/** ProjectActivityRing — upstream WeekRing layout, inner run = real revision versions, outer run = first versions. */
export function ActivityRing({ versions, onOpen, nowMs = Date.now() }: { versions: SnapshotRecord[]; onOpen: (key: string) => void; nowMs?: number }) {
  const days = useMemo(() => buildActivityDays(versions, nowMs, 7), [versions, nowMs])
  const [hover, setHover] = useState<number | null>(null)
  const [picked, setPicked] = useState(days.length - 1)
  const now = nowMs
  const R = 150, W = 560, H = 472
  const CX = 280, CY = 236
  const P = (r: number, phi: number): [number, number] => [
    CX + r * Math.sin((phi * Math.PI) / 180), CY - r * Math.cos((phi * Math.PI) / 180),
  ]
  const arc = (r: number, a0: number, a1: number) => {
    const span = Math.max(0.1, Math.min(359.9, a1 - a0))
    const [x0, y0] = P(r, a0), [x1, y1] = P(r, a0 + span)
    return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${span > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`
  }
  const wedge = (r0: number, r1: number, a0: number, a1: number) => {
    const [ax, ay] = P(r1, a0), [bx, by] = P(r1, a1), [cx, cy] = P(r0, a1), [dx, dy] = P(r0, a0)
    const big = a1 - a0 > 180 ? 1 : 0
    return `M${ax.toFixed(2)} ${ay.toFixed(2)}A${r1} ${r1} 0 ${big} 1 ${bx.toFixed(2)} ${by.toFixed(2)}L${cx.toFixed(2)} ${cy.toFixed(2)}A${r0} ${r0} 0 ${big} 0 ${dx.toFixed(2)} ${dy.toFixed(2)}Z`
  }
  const phi = (t: number) => ((t - now) / (7 * DAY_MS)) * 360
  const today = days[days.length - 1]
  const remPhi = Math.max(0, Math.min(360, phi(today.end)))
  const sectors = days.map(d => ({ d, a0: phi(d.start), a1: d.today ? Math.max(phi(d.start) + 0.5, 0) : phi(d.end) }))
  const totalCreated = days.reduce((n, d) => n + d.created.length, 0)
  const totalRevised = days.reduce((n, d) => n + d.revised.length, 0)
  const shownIdx = hover !== null ? hover : Math.min(days.length - 1, Math.max(0, picked))
  const shown = days[shownIdx]
  const items = [...shown.revised.map(r => ({ rec: r, kindLabel: "修订" })), ...shown.created.map(r => ({ rec: r, kindLabel: "新建" }))]

  return (
    <div className="min-w-0">
      <div className="text-[12.5px] font-semibold text-pewter mb-1">近 7 日保存活动（按记录保存时间，非发生时间）</div>
      <div className="relative w-[135%] ml-[-17.5%] sm:w-full sm:ml-0 sm:max-w-[480px] sm:mx-auto -mt-3 -mb-4 sm:my-0">
        <svg viewBox={`0 0 ${W} ${H}`} className="block w-full h-auto overflow-visible" role="group" aria-label={`近 7 日项目档案活动：新建 ${totalCreated} 版，修订 ${totalRevised} 版`}>
          <circle cx={CX} cy={CY} r={R - 22} fill="none" stroke="var(--line-1)" strokeWidth={1} />
          <circle cx={CX} cy={CY} r={R + 26} fill="none" stroke="var(--line-1)" strokeWidth={1} />
          <circle cx={CX} cy={CY} r={R} fill="none" stroke="var(--halo)" strokeOpacity={0.08} strokeWidth={14} />
          <circle cx={CX} cy={CY} r={R} fill="none" stroke="var(--halo)" strokeOpacity={0.7} strokeWidth={2} />
          {sectors.map(({ d, a0, a1 }, i) => {
            const aEnd = d.today ? Math.max(a0 + 0.4, remPhi) : a1
            const lit = shownIdx === i
            const nNew = d.created.length, nRev = d.revised.length
            const renderTicks = (n: number, r0: number, r1: number, color: string) => {
              if (n <= 0 || aEnd - a0 <= 0.8) return null
              const pad = 1.2
              const step = Math.min(1.3, Math.max(0, aEnd - a0 - pad * 2) / Math.max(1, n))
              return Array.from({ length: n }, (_, k) => {
                const deg = a0 + Math.min(aEnd - a0 - 0.3, pad + k * step)
                const [x0, y0] = P(r0, deg), [x1, y1] = P(r1, deg)
                return <line key={k} x1={x0} y1={y0} x2={x1} y2={y1} stroke={color} strokeOpacity={0.9} strokeWidth={1.2} />
              })
            }
            return (
              <g key={d.start}>
                <path d={arc(R, a0 + 0.6, Math.max(a0 + 1.2, aEnd - 0.6))} fill="none" stroke="var(--halo)" strokeOpacity={lit ? 0.5 : 0.18} strokeWidth={6} />
                {renderTicks(nRev, R - 18, R - 7, CLOSED_ACCENT)}
                {renderTicks(nNew, R + 7, R + 20, OPENED_ACCENT)}
              </g>
            )
          })}
          {sectors.map(({ d, a0 }) => {
            const [x0, y0] = P(R - 24, a0), [x1, y1] = P(R + 28, a0)
            return <line key={`b-${d.start}`} x1={x0} y1={y0} x2={x1} y2={y1} stroke="var(--halo)" strokeOpacity={0.7} strokeWidth={1.4} />
          })}
          {sectors.map(({ d, a0, a1 }, i) => {
            const end = d.today ? Math.max(a0 + 0.6, remPhi) : a1
            return (
              <path key={`h-${d.start}`} d={wedge(R - 30, R + 32, a0, end)} fill="var(--halo)" fillOpacity={shownIdx === i ? 0.07 : 0}
                role="button" tabIndex={0} aria-label={`${d.label}：新建 ${d.created.length}，修订 ${d.revised.length}`}
                style={{ cursor: "pointer" }} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
                onClick={() => setPicked(i)} onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setPicked(i) } }} />
            )
          })}
          <g opacity={hover !== null ? 0.35 : 1}>
            <line x1={CX} y1={CY - R - 38} x2={CX} y2={CY - R + 30} stroke="var(--hand)" strokeOpacity={0.16} strokeWidth={10} />
            <line x1={CX} y1={CY - R - 38} x2={CX} y2={CY - R + 30} stroke="var(--hand)" strokeWidth={2.6} />
            <path d={`M${CX - 5} ${CY - R - 32}L${CX} ${CY - R - 42}L${CX + 5} ${CY - R - 32}Z`} fill="var(--hand)" />
            <circle cx={CX} cy={CY - R + 30} r={3.4} fill="var(--hand)" />
          </g>
        </svg>
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="text-center max-w-[44%]">
            <div className="font-sans font-light leading-none text-[36px] sm:text-[44px]" style={{ color: CLOSED_ACCENT }}>{shown.revised.length}</div>
            <div className="mt-1.5 text-[12px] sm:text-[13px] leading-snug text-bone">次修订</div>
            <div className="mt-1 font-mono text-[12px]" style={{ color: OPENED_ACCENT }}>{shown.created.length} 条新建</div>
            <div className="mt-1 text-[11.5px] text-pewter leading-tight">{shown.label}</div>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap justify-center gap-1.5 mt-2">
        {days.map((d, i) => (
          <button key={d.start} type="button" onClick={() => setPicked(i)} aria-pressed={picked === i && hover === null}
            className="px-2 py-1 rounded text-[11.5px] font-mono border border-transparent"
            style={{
              background: picked === i ? tint(OPENED_ACCENT, 14) : undefined,
              boxShadow: picked === i ? `inset 0 0 0 1px ${tint(OPENED_ACCENT, 50)}` : undefined,
              color: picked === i ? "var(--halo)" : "var(--pewter)",
            }}>
            {d.label} · {d.created.length + d.revised.length}
          </button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-mono text-[11.5px] text-pewter">
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="w-3 h-[3px] rounded-full" style={{ background: CLOSED_ACCENT }} />内圈刻度 = 修订（version &gt; 1）</span>
        <span className="inline-flex items-center gap-1.5"><span aria-hidden className="w-3 h-[3px] rounded-full" style={{ background: OPENED_ACCENT }} />外圈刻度 = 新建（version 1）</span>
      </div>
      <div className="mt-3 border-t border-[color:var(--line-1)] pt-3 min-w-0">
        <div className="text-[12.5px] font-semibold text-ash mb-2">{shown.long} · {items.length ? `${items.length} 个版本记录（点击下钻）` : "当天无项目保存记录"}</div>
        {items.length > 0 && (
          <ul className="m-0 p-0 list-none space-y-1 max-h-40 overflow-auto">
            {items.map(({ rec, kindLabel }) => (
              <li key={rec.key}>
                <DayRecordButton rec={rec} kindLabel={kindLabel} onOpen={onOpen} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

function DayRecordButton({ rec, kindLabel, onOpen }: { rec: SnapshotRecord; kindLabel: string; onOpen: (key: string) => void }) {
  return (
    <button type="button" onClick={() => onOpen(rec.key)}
      className="w-full text-left flex items-center gap-2 rounded px-2 py-1 text-[12.5px] hover:bg-[var(--surface-1)] min-w-0">
      <span className="font-mono text-[11px] shrink-0" style={{ color: kindLabel === "新建" ? OPENED_ACCENT : CLOSED_ACCENT }}>{kindLabel} v{rec.version}</span>
      <span className="text-bone truncate min-w-0">{titleOf(rec)}</span>
      <span className="ml-auto font-mono text-[11px] text-pewter shrink-0">{rec.created.slice(11, 16)}</span>
    </button>
  )
}
const CENTER_ID = "__center__"
const COLUMN_CAP = 12
const RAIL_PX = 44

function ProjectCard({ rec, idx, onOpen, onEdit, onFocus, activeFocus }: {
  rec: SnapshotRecord; idx: ArchiveIndex; onOpen: (key: string) => void
  onEdit: (seed: { kind: string; links?: string[] }) => void
  onFocus: (uid: string) => void; activeFocus: boolean
}) {
  const [open, setOpen] = useState(false)
  const a = idx.achievementByKey.get(rec.key)
  const links = resolveLinks(rec, idx)
  const incoming = incomingOf(rec, idx)
  const versions = versionsOf(rec.uid, idx)
  const kinds = linkCountByKind(links)
  const staleCount = links.filter(l => l.stale).length
  const accent = kindColor("项目")
  const title = a ? achievementTitle(a) : titleOf(rec)
  return (
    <article data-card={rec.key}
      className={cn("group relative rounded-md pl-3 pr-2.5 py-2.5 min-w-0 transition-[box-shadow]")}
      style={{
        background: `linear-gradient(135deg, ${tint(accent, activeFocus ? 13 : 9)}, ${tint(accent, 2)} 78%)`,
        boxShadow: activeFocus ? `inset 0 0 0 2px ${tint("var(--hand)", 65)}` : `inset 0 0 0 1px ${tint(accent, 22)}`,
      }}>
      <span aria-hidden className="absolute left-0 top-0 bottom-0 w-[3px] rounded-l-md" style={{ backgroundColor: accent }} />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11.5px] text-pewter mb-1 min-w-0">
        <span>v{rec.version}{versions.length > 1 ? ` / 共 ${versions.length} 版` : ""}</span>
        {rec.when && <span className="max-w-[18ch] truncate" title={`发生时间：${rec.when}`}>· {rec.when}</span>}
        {staleCount > 0 && <Capsule color={WARN} title="有引用指向旧版本">旧版引用 {staleCount}</Capsule>}
        <span className="ml-auto shrink-0" title={`保存时间 ${rec.created}`}>{fmtDate(rec.created)}</span>
      </div>
      <button type="button" onClick={() => onOpen(rec.key)} title="打开项目详情"
        className="block text-left w-full text-[14px] font-semibold leading-snug text-bone hover:text-halo break-words">
        {title}
      </button>
      {a && (
        <div className="mt-1.5 flex flex-col gap-1 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <Capsule color={statusAccent(a.status)} title="后端根据原文与数字核对得出的成果状态">{a.status}</Capsule>
            {a.review && <Capsule color={WARN}>依据有新版</Capsule>}
            {!a.ready && !a.review && a.blocking_count > 0 && <span className="font-mono text-[11.5px] text-pewter">必补 {a.blocking_count} 项</span>}
          </div>
          {a.result && a.result !== title && <p className="m-0 text-[12.5px] text-ash leading-snug line-clamp-2 break-words">{a.result}</p>}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1.5 min-w-0">
        {(["经历", "判断", "人物", "目标", "求职", "项目", "决策"] as const).filter(k => kinds[k]).map(k => (
          <Capsule key={k} color={kindColor(k)}>{k} {kinds[k]}</Capsule>
        ))}
        {incoming.length > 0 && <Capsule color="var(--glow)" title="最新记录中引用本项目的条数">引用 {incoming.length}</Capsule>}
        {!links.length && !a && <span className="text-[12px] text-pewter">暂无关联记录</span>}
      </div>
      <div className="mt-2 pt-2 border-t border-[color:var(--line-1)] flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px]">
        <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open} aria-controls={`proj-${rec.uid}`}
          className="inline-flex items-center gap-1 font-semibold text-ash hover:text-halo">
          {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}{open ? "收起关联" : "展开关联"}
        </button>
        <button type="button" onClick={() => onFocus(rec.uid)} title="在下方关联星图中聚焦本项目"
          className="inline-flex items-center gap-1 font-semibold text-ash hover:text-halo">
          <Crosshair size={13} />星图
        </button>
        <button type="button" onClick={() => onEdit({ kind: "目标", links: [rec.key] })} title="新建目标并预先关联本项目"
          className="inline-flex items-center gap-1 font-semibold text-ash hover:text-halo">
          <Plus size={13} />目标
        </button>
        <button type="button" onClick={() => onEdit({ kind: "求职", links: [rec.key] })} title="新建求职记录并预先关联本项目"
          className="inline-flex items-center gap-1 font-semibold text-ash hover:text-halo">
          <Plus size={13} />求职
        </button>
      </div>
      {open && (
        <div id={`proj-${rec.uid}`} className="mt-2.5 pt-2.5 border-t border-[color:var(--line-1)] flex flex-col gap-2.5 min-w-0">
          {a && (
            <div className="rounded-md p-2 text-[12.5px] leading-relaxed min-w-0" style={{ background: "var(--surface-1)" }}>
              {a.action && <div><span className="text-pewter">个人行动：</span><span className="text-bone break-words">{a.action}</span></div>}
              {a.result && <div><span className="text-pewter">结果：</span><span className="text-bone break-words">{a.result}</span></div>}
              {a.quant && <div><span className="text-pewter">量化依据：</span><span className="text-bone break-words">{a.quant}</span></div>}
              {a.capability && <div><span className="text-pewter">能力判断（推断）：</span><span className="text-ash break-words">{a.capability}</span><span className="text-pewter"> · {a.capability_status}</span></div>}
              {a.unverified_numbers.length > 0 && <div className="text-[12px] mt-1"><Capsule color={WARN}>待核数字</Capsule> <span className="text-ash">{a.unverified_numbers.join("、")}</span></div>}
              {a.questions.filter(q => q.blocking).slice(0, 2).map(q => (
                <div key={q.code} className="text-[12px] text-ash mt-1 break-words">· {q.text}</div>
              ))}
            </div>
          )}
          {versions.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[12px] text-pewter">版本：</span>
              {[...versions].reverse().map(v => (
                <button key={v.key} type="button" onClick={() => onOpen(v.key)}
                  title={`打开第 ${v.version} 版 · ${fmtDate(v.created)}`}
                  className="font-mono text-[11.5px] rounded px-1.5 py-0.5 hover:brightness-125"
                  style={{ background: v.key === rec.key ? tint(accent, 18) : "var(--surface-1)", color: v.key === rec.key ? "var(--halo)" : "var(--ash)" }}>
                  v{v.version}
                </button>
              ))}
            </div>
          )}
          <div>
            <div className="text-[12px] font-semibold text-pewter mb-1.5">本项目引用的记录（{links.length}）</div>
            <LinkList links={links} onOpen={onOpen} empty="尚未关联任何记录；修订本项目时可勾选经历、判断或人物作为依据。" />
          </div>
          <div>
            <div className="text-[12px] font-semibold text-pewter mb-1.5">引用本项目的最新记录（{incoming.length}）</div>
            {incoming.length ? (
              <div className="flex flex-col gap-2 min-w-0">
                {incoming.map(item => (
                  <RecordRow key={item.record.key} rec={item.record} openKey={item.record.key} isOld={item.stale} onOpen={onOpen} />
                ))}
              </div>
            ) : <p className="m-0 text-[13px] text-pewter">暂无记录引用它。可新建目标或求职并预先关联本项目。</p>}
          </div>
        </div>
      )}
    </article>
  )
}

function ColumnRail({ group, isMobile }: { group: { label: string; color: string; hint: string; cards: unknown[] }; isMobile?: boolean }) {
  if (isMobile) {
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-mono text-[12px] text-pewter" title={group.hint}>
        <span aria-hidden className="w-[6px] h-[6px] rounded-full" style={{ background: group.color }} />
        {group.label} 0
      </span>
    )
  }
  return (
    <div title={`${group.label}：0 条（${group.hint}）`} data-rail={group.label}
      className="hidden md:flex flex-col items-center gap-2 px-0 py-2 min-h-[120px] rounded-t-sm border-t-2"
      style={{ background: `linear-gradient(180deg, ${tint(group.color, 12)}, transparent 70%)`, borderTopColor: tint(group.color, 70) }}>
      <span aria-hidden className="w-[7px] h-[7px] rounded-full shrink-0" style={{ background: group.color }} />
      <span className="text-[12px] font-mono font-semibold shrink-0" style={{ color: group.color }}>0</span>
      <span className="text-[13px] font-semibold text-ash whitespace-nowrap [writing-mode:vertical-rl] tracking-wider">{group.label}</span>
    </div>
  )
}

function ProjectColumn({ group, idx, onOpen, onEdit, onFocus, focusUid }: {
  group: { key: string; label: string; color: string; hint: string; cards: SnapshotRecord[] }
  idx: ArchiveIndex; onOpen: (key: string) => void; onEdit: (seed: { kind: string; links?: string[] }) => void
  onFocus: (uid: string) => void; focusUid: string | null
}) {
  const [all, setAll] = useState(false)
  const shown = all ? group.cards : group.cards.slice(0, COLUMN_CAP)
  const hidden = group.cards.length - shown.length
  const accent = group.color
  return (
    <div data-column={group.key} className="min-w-0 rounded-t-sm border-t-2 pt-2.5" style={{ borderTopColor: accent, background: `linear-gradient(180deg, ${tint(accent, 6)}, transparent 160px)` }}>
      <div className="flex items-center gap-2 mb-2 px-1 min-w-0" title={group.hint}>
        <span aria-hidden className="w-[7px] h-[7px] rounded-full shrink-0" style={{ background: accent }} />
        <span className="text-[13px] font-bold text-bone leading-snug break-words">{group.label}</span>
        <span className="ml-auto text-[12px] font-mono font-semibold rounded-full px-1.5 min-w-[22px] text-center shrink-0"
          style={{ color: accent, backgroundColor: tint(accent, 16) }}>{group.cards.length}</span>
      </div>
      <div className="flex flex-col gap-2 min-w-0">
        {shown.map(c => (
          <ProjectCard key={c.key} rec={c} idx={idx} onOpen={onOpen} onEdit={onEdit} onFocus={onFocus} activeFocus={focusUid === c.uid} />
        ))}
      </div>
      {hidden > 0 && (
        <button type="button" onClick={() => setAll(true)} className="w-full text-left text-[12.5px] font-semibold px-1 py-1.5 text-ash hover:text-halo">
          +{hidden} 条，展开本列全部
        </button>
      )}
      {all && group.cards.length > COLUMN_CAP && (
        <button type="button" onClick={() => setAll(false)} className="w-full text-left text-[12.5px] font-semibold px-1 py-1.5 text-ash hover:text-halo">
          收起本列到 {COLUMN_CAP} 条
        </button>
      )}
    </div>
  )
}

function ProjectBoard({ projects, idx, onOpen, onEdit, onFocus, focusUid }: {
  projects: SnapshotRecord[]; idx: ArchiveIndex; onOpen: (key: string) => void
  onEdit: (seed: { kind: string; links?: string[] }) => void; onFocus: (uid: string) => void; focusUid: string | null
}) {
  const [mode, setModeState] = useState<ProjectGroupMode>("links")
  const [sort, setSort] = useState<ProjectSort>("recent")
  const groups = useMemo(() => groupProjects(projects, idx, mode, sort), [projects, idx, mode, sort])
  const template = groups.map(g => (g.cards.length > 0 ? "minmax(190px,1fr)" : `${RAIL_PX}px`)).join(" ")
  const emptyGroups = groups.filter(g => g.cards.length === 0)
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2 mb-3">
        <div className="inline-flex rounded-md p-0.5" style={{ background: "var(--surface-1)", boxShadow: "inset 0 0 0 1px var(--line-1)" }}>
          {([["links", "按关联结构"], ["versions", "按版本与引用"]] as const).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={mode === k} onClick={() => setModeState(k)}
              className={cn("px-2.5 py-1 text-[12.5px] font-semibold rounded", mode === k ? "text-halo" : "text-pewter hover:text-ash")}
              style={mode === k ? { background: "var(--surface-3)", boxShadow: `inset 0 0 0 1px ${tint("var(--series-2)", 45)}` } : undefined}>
              {label}
            </button>
          ))}
        </div>
        <label className="inline-flex items-center gap-1.5 text-[12.5px] text-pewter">
          排序
          <select aria-label="项目排序" value={sort} onChange={e => setSort(e.target.value as ProjectSort)}
            className="!py-1 !px-2 !text-[12.5px]">
            <option value="recent">最近保存</option>
            <option value="links">关联最多</option>
            <option value="versions">版本最多</option>
          </select>
        </label>
        <span className="font-mono text-[12px] text-pewter ml-auto">{projects.length} 张卡片 · 每列先显示 {COLUMN_CAP} 条</span>
      </div>
      {emptyGroups.length > 0 && (
        <div className="md:hidden mb-2 flex flex-wrap gap-x-3 gap-y-1">
          {emptyGroups.map(g => <ColumnRail key={g.key} group={g} isMobile />)}
        </div>
      )}
      <div className="w-full max-w-full overflow-x-auto pb-2 min-w-0">
        <div data-board className="grid grid-cols-1 gap-4 md:gap-2.5 items-start md:[grid-template-columns:var(--board-cols)]"
          style={{ "--board-cols": template } as CSSProperties}>
          {groups.map(g => (
            g.cards.length === 0
              ? <ColumnRail key={g.key} group={g} />
              : <ProjectColumn key={g.key} group={g} idx={idx} onOpen={onOpen} onEdit={onEdit} onFocus={onFocus} focusUid={focusUid} />
          ))}
        </div>
      </div>
    </div>
  )
}

function ProjectConstellation({ projects, idx, focusUid, onFocus, onOpen, onEdit }: {
  projects: SnapshotRecord[]; idx: ArchiveIndex; focusUid: string | null
  onFocus: (uid: string) => void; onOpen: (key: string) => void
  onEdit: (seed: { kind: string; links?: string[] }) => void
}) {
  const focus = projects.find(p => p.uid === focusUid) || projects[0]
  if (!focus) return null
  const links = resolveLinks(focus, idx)
  const incoming = incomingOf(focus, idx)
  const nodeRecords = new Map<string, SnapshotRecord>()
  const seen = new Set<string>([focus.uid])
  const outNodes: OrbitNode[] = []
  const outEdges: OrbitEdge[] = []
  const maxNodes = 36
  let omitted = 0
  for (const l of links) {
    if (!l.record) continue
    if (outNodes.length >= maxNodes) { omitted++; continue }
    const id = l.record.uid
    if (!seen.has(id)) {
      seen.add(id)
      nodeRecords.set(id, l.record)
      outNodes.push({
        id, label: titleOf(l.record),
        sub: `${l.record.kind} v${l.record.version}${l.stale ? "（旧版引用）" : ""}`,
        color: kindColor(l.record.kind), hollow: l.stale, r: l.record.kind === "经历" ? 12 : 11,
      })
    }
    outEdges.push({ from: CENTER_ID, to: id, color: kindColor(l.record.kind) })
  }
  const inNodes: OrbitNode[] = []
  const inEdges: OrbitEdge[] = []
  for (const b of incoming) {
    const id = b.record.uid
    if (seen.has(id)) {
      if (nodeRecords.has(id)) inEdges.push({ from: id, to: CENTER_ID, color: kindColor(b.record.kind), dashed: true })
      continue
    }
    if (inNodes.length >= maxNodes) { omitted++; continue }
    seen.add(id)
    nodeRecords.set(id, b.record)
    inNodes.push({ id, label: titleOf(b.record), sub: `${b.record.kind} · 引用本项目`, color: kindColor(b.record.kind), r: 11 })
    inEdges.push({ from: id, to: CENTER_ID, color: kindColor(b.record.kind), dashed: true })
  }
  const rings: OrbitRing[] = [
    { key: "out", label: "它引用的记录（实线）", nodes: outNodes },
    { key: "in", label: "引用它的最新记录（虚线）", nodes: inNodes, dashed: true },
  ]
  const pick = (id: string) => {
    if (id === CENTER_ID) { onOpen(focus.key); return }
    const rec = nodeRecords.get(id)
    if (rec) onOpen(rec.key)
  }
  return (
    <div className="flex flex-col gap-4 min-w-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 min-w-0">
        <label className="inline-flex items-center gap-2 text-[12.5px] text-pewter min-w-0">
          聚焦项目
          <select aria-label="选择要查看的项目" value={focus.uid} onChange={e => onFocus(e.target.value)}
            className="!py-1 !px-2 !text-[12.5px] max-w-[min(56vw,320px)]">
            {projects.map(p => <option key={p.uid} value={p.uid}>{titleOf(p)}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => onOpen(focus.key)} className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-ash hover:text-halo">
          <Link2 size={13} />打开中心项目
        </button>
        <span className="font-mono text-[12px] text-pewter ml-auto">点击圆点打开对应记录版本</span>
      </div>
      <Constellation
        center={{ id: CENTER_ID, label: titleOf(focus), sub: `项目 v${focus.version}`, color: kindColor("项目") }}
        rings={rings}
        edges={[...outEdges, ...inEdges]}
        activeId={null}
        onPick={pick}
        label={`项目「${titleOf(focus)}」关联星图：引用 ${links.length} 条，被 ${incoming.length} 条最新记录引用`}
        hint={omitted > 0 ? `图中仅绘制前 ${maxNodes} 个节点（省略 ${omitted} 条，见下方完整列表）` : "实线 = 本项目引用；虚线 = 其他最新记录引用本项目；空心 = 引用的是旧版本"}
      />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0">
        <div className="min-w-0">
          <div className="text-[12.5px] font-semibold text-pewter mb-2">它引用的记录（{links.length}）</div>
          <LinkList links={links} onOpen={onOpen} empty="尚未关联任何记录；修订本项目即可勾选经历、判断或人物作为依据。" />
        </div>
        <div className="min-w-0">
          <div className="text-[12.5px] font-semibold text-pewter mb-2">引用它的最新记录（{incoming.length}）</div>
          {incoming.length ? (
            <div className="flex flex-col gap-2 min-w-0">
              {incoming.slice(0, 24).map(item => (
                <RecordRow key={item.record.key} rec={item.record} openKey={item.record.key} isOld={item.stale} onOpen={onOpen} />
              ))}
              {incoming.length > 24 && <p className="m-0 text-[12px] text-pewter">另有 {incoming.length - 24} 条，见下方主列表。</p>}
            </div>
          ) : (
            <div className="rounded-md p-3 text-[13px] text-ash min-w-0" style={{ background: "var(--surface-1)" }}>
              <p className="m-0 mb-2">暂无记录引用它。新建目标或求职并预先关联本项目即可建立引用：</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => onEdit({ kind: "目标", links: [focus.key] })} className="action"><Target size={14} />新建目标并关联</button>
                <button type="button" onClick={() => onEdit({ kind: "求职", links: [focus.key] })} className="action"><Sparkles size={14} />新建求职并关联</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function ProjectsView({ matches, rows, select, edit, idx }: WorkViewProps & { idx: ArchiveIndex }) {
  const projects = useMemo(() => matches.filter(r => r.kind === "项目" && !isMilestoneMarker(r.body)), [matches])
  const allProjects = useMemo(() => rows.filter(r => r.kind === "项目" && !isMilestoneMarker(r.body)), [rows])
  const projectVersions = useMemo(() => {
    const seen = new Set<string>()
    const list: SnapshotRecord[] = []
    for (const versions of idx.versionsByUid.values()) {
      for (const r of versions) {
        if (r.kind === "项目" && !isMilestoneMarker(r.body) && !seen.has(r.key)) { seen.add(r.key); list.push(r) }
      }
    }
    return list
  }, [idx])
  const [groupMode, setGroupMode] = useState<ProjectGroupMode>("links")
  const [bucketFilter, setBucketFilter] = useState<string | null>(null)
  const [gap, setGap] = useState<ProjectGapKey | null>(null)
  const [focusUid, setFocusUid] = useState<string | null>(null)
  const nowMs = useMemo(() => Date.now(), [])

  if (allProjects.length === 0) {
    return (
      <Section name="projects-empty" accent="var(--series-2)">
        <SectionHead title="项目看板" icon={Layers} accent="var(--series-2)" />
        <EmptyGuide
          icon={Layers}
          accent="var(--series-2)"
          title="还没有「项目」记录"
          description="项目记录用来保存你做的事与结果。写清发生了什么，再在编辑时勾选关联记录，看板与星图才会出现真实的进展与依据。"
          steps={[
            { title: "新建一条项目", body: "写下你实际做的行动、结果与发生时间（发生时间可留空或写「2026 年春」）。" },
            { title: "关联经历或判断", body: "修订或新建项目时，在「关联记录」里勾选对应的经历原文、人物或判断版本。" },
            { title: "核对与引用", body: "项目被目标、求职或判断引用后，会在关联星图与引用计数中显示；成果整理则标注后端核对状态。" },
          ]}
          actions={<>
            <button type="button" className="action primary" onClick={() => edit({ kind: "项目" })}><Plus size={15} />新建项目</button>
            <button type="button" className="action" onClick={() => edit({ kind: "经历" })}>先记一段经历</button>
          </>}
        />
      </Section>
    )
  }

  if (projects.length === 0) {
    return <FilterEmpty label="项目" total={allProjects.length} kind="项目" />
  }

  const linkBuckets = PROJECT_LINK_GROUPS.map(g => ({
    ...g, value: projects.filter(r => projectGroupKey(r, idx, "links") === g.key).length,
  }))
  const visible = projects.filter(r =>
    (!bucketFilter || groupMode !== "links" || projectGroupKey(r, idx, groupMode) === bucketFilter) &&
    projectMatchesGap(r, gap, idx))
  const coverage = [
    { key: "exp", label: "有经历关联", value: projects.filter(r => resolveLinks(r, idx).some(l => l.record?.kind === "经历")).length, color: kindColor("经历") },
    { key: "judge", label: "关联判断", value: projects.filter(r => resolveLinks(r, idx).some(l => l.record?.kind === "判断")).length, color: kindColor("判断") },
    { key: "act", label: "关联目标或求职", value: projects.filter(r => resolveLinks(r, idx).some(l => l.record?.kind === "目标" || l.record?.kind === "求职")).length, color: kindColor("求职") },
    { key: "cited", label: "被最新记录引用", value: projects.filter(r => (idx.incomingByUid.get(r.uid)?.length || 0) > 0).length, color: "var(--glow)" },
    { key: "rev", label: "多版本修订", value: projects.filter(r => versionsOf(r.uid, idx).length > 1).length, color: "var(--series-3)" },
  ]
  const achProjects = projects.filter(r => idx.achievementByKey.get(r.key))
  const achOk = achProjects.filter(r => idx.achievementByKey.get(r.key)?.status === "已核对").length
  const stalePairs = projects.flatMap(r => resolveLinks(r, idx).filter(l => l.stale).map(l => ({ project: r, link: l })))
  const staleProjectCount = new Set(stalePairs.map(p => p.project.uid)).size
  const gapCounts: Record<ProjectGapKey, number> = {
    noLinks: projects.filter(r => projectMatchesGap(r, "noLinks", idx)).length,
    stale: staleProjectCount,
    achAttention: achProjects.filter(r => projectMatchesGap(r, "achAttention", idx)).length,
    unreferenced: projects.filter(r => projectMatchesGap(r, "unreferenced", idx)).length,
  }
  const effectiveFocusUid = focusUid && projects.some(p => p.uid === focusUid) ? focusUid : (projects.find(p => resolveLinks(p, idx).length > 0)?.uid || null)

  return (
    <div className="flex flex-col gap-6 min-w-0">
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)] gap-5 items-start min-w-0">
        <Section name="projects-state" accent="var(--series-2)">
          <SectionHead title="关联结构与覆盖" icon={Layers} accent="var(--series-2)" meta={`${projects.length} 个项目`} />
          <div>
            <div className="text-[12px] font-semibold text-pewter mb-1.5">按关联结构分组（互斥 · 合计 {projects.length}）</div>
            <SegmentBar name="project-groups" height={10}
              label={linkBuckets.map(b => `${b.label} ${b.value}`).join("，")}
              parts={linkBuckets.map(b => ({ key: b.key, label: b.label, value: b.value, color: b.color }))} />
            <Legend className="mt-1.5 mb-1" parts={linkBuckets.map(b => ({ key: b.key, label: b.label, value: b.value, color: b.color }))} />
            <div className="flex flex-col mt-1">
              {linkBuckets.map(b => (
                <BarRow key={b.key} label={b.label} value={b.value} max={projects.length} color={b.color} title={b.hint}
                  onClick={() => {
                    if (groupMode !== "links") setGroupMode("links")
                    setBucketFilter(cur => cur === b.key ? null : b.key)
                  }}
                  active={groupMode === "links" && bucketFilter === b.key} />
              ))}
            </div>
          </div>
          <div>
            <div className="text-[12px] font-semibold text-pewter mb-1">关联覆盖（非互斥 · 一项可同时具备多项）</div>
            <div className="flex flex-col">
              {coverage.map(c => <BarRow key={c.key} label={c.label} value={c.value} max={projects.length} color={c.color} />)}
            </div>
          </div>
          <div>
            <div className="text-[12px] font-semibold text-pewter mb-1.5">缺口与待核对（点击筛选下方看板）</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 min-w-0">
              <GapTile value={gapCounts.noLinks} label="暂无关联记录" sub="未勾选任何关联记录" tone="var(--series-4)"
                onClick={() => setGap(g => g === "noLinks" ? null : "noLinks")} active={gap === "noLinks"} />
              <GapTile value={gapCounts.stale} label="引用旧版关联" sub={stalePairs.length ? `共 ${stalePairs.length} 处引用非最新版` : "引用均指向当前最新版"} tone="var(--series-4)"
                onClick={() => setGap(g => g === "stale" ? null : "stale")} active={gap === "stale"} />
              <GapTile value={gapCounts.achAttention} label="成果待核对或待补充" sub={achProjects.length ? `已核对 ${achOk}/${achProjects.length} 项成果整理` : "尚无已整理的成果记录"} tone="var(--series-4)"
                onClick={() => achProjects.length && setGap(g => g === "achAttention" ? null : "achAttention")} active={gap === "achAttention"} />
              <GapTile value={gapCounts.unreferenced} label="未被其他记录引用" sub="尚无最新目标、求职或判断引用" tone="var(--glow)"
                onClick={() => setGap(g => g === "unreferenced" ? null : "unreferenced")} active={gap === "unreferenced"} />
            </div>
          </div>
        </Section>
        <Section name="projects-activity" accent="var(--series-3)">
          <SectionHead title="项目档案活动环" icon={Sparkles} accent="var(--series-3)" meta="近 7 日" />
          <ActivityRing versions={projectVersions} onOpen={select} nowMs={nowMs} />
        </Section>
      </div>

      {gap === "stale" && stalePairs.length > 0 && (
        <Section name="projects-stale-pairs" accent="var(--series-4)">
          <SectionHead title="指向旧版的关联（逐条核对）" icon={Link2} accent="var(--series-4)" meta={`${stalePairs.length} 处`}
            actions={<button type="button" className="action" onClick={() => setGap(null)}><X size={14} />清除筛选</button>} />
          <p className="m-0 text-[13px] text-ash leading-relaxed">
            关联引用的是保存当时的具体版本；以下项目引用的不是对应记录的最新版。打开旧版与最新版对照后，如有需要可修订项目以重新选择依据。
          </p>
          <div className="flex flex-col gap-2 min-w-0">
            {stalePairs.slice(0, 20).map(({ project, link }, i) => (
              <div key={`${project.key}-${link.ref}-${i}`} className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-2 items-center rounded-md p-2 min-w-0"
                style={{ background: "var(--surface-1)" }}>
                <button type="button" onClick={() => select(project.key)}
                  className="inline-flex items-start gap-1.5 text-left text-[13px] font-semibold text-bone hover:text-halo break-words min-w-0">
                  <Link2 size={13} className="shrink-0 mt-1 text-pewter" />{titleOf(project)}
                </button>
                <div className="min-w-0">
                  <LinkRow link={link} onOpen={select} />
                </div>
              </div>
            ))}
            {stalePairs.length > 20 && <p className="m-0 text-[12px] text-pewter">另有 {stalePairs.length - 20} 处，见看板展开后的各项目关联。</p>}
          </div>
        </Section>
      )}

      <Section name="projects-board" accent="var(--series-2)">
        <SectionHead title="项目看板" icon={Layers} accent="var(--series-2)" meta={`${visible.length}/${projects.length} 张卡片`}
          actions={<>
            {groupMode === "links" && bucketFilter && (
              <button type="button" className="action" onClick={() => setBucketFilter(null)}>
                分组：{PROJECT_LINK_GROUPS.find(g => g.key === bucketFilter)?.label} <X size={13} />
              </button>
            )}
            {gap && (
              <button type="button" className="action" onClick={() => setGap(null)}>
                缺口筛选已启用 <X size={13} />
              </button>
            )}
            <button type="button" className="action primary" onClick={() => edit({ kind: "项目" })}><Plus size={14} />新建项目</button>
          </>} />
        <p className="m-0 text-[12.5px] text-pewter leading-snug">
          分组仅依据真实的关联记录与版本数，不推测项目阶段或完成度。点击卡片标题在下方打开项目详情；「展开关联」可就地查看依据与旧版引用。
        </p>
        {visible.length === 0
          ? <FilterEmpty label="项目" total={allProjects.length} kind="项目" />
          : <ProjectBoard projects={visible} idx={idx} onOpen={select} onEdit={edit} onFocus={setFocusUid} focusUid={focusUid} />}
      </Section>

      <Section name="projects-graph" accent="var(--series-5)">
        <SectionHead title="项目关联星图" icon={Network} accent="var(--series-5)" meta="按显式关联引用" />
        <ProjectConstellation projects={projects} idx={idx} focusUid={effectiveFocusUid} onFocus={setFocusUid} onOpen={select} onEdit={edit} />
      </Section>
    </div>
  )
}

export default ProjectsView
