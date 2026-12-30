/* Adapted from Daniel Miessler's LifeOS (b0f3e245): app/work/page.tsx (SortHeader),
   app/work/WorkBoardView.tsx (card surface), app/prioritize/PrioritizeViews.tsx (evidence chips),
   app/atlas/atlasMarks.tsx (HeatMatrix), app/work/NowView.tsx (GapTile). See THIRD_PARTY_NOTICES.md. */
import { useMemo, useState } from "react"
import { BriefcaseBusiness, ChevronDown, ChevronUp, Layers, Plus, ShieldCheck, X } from "lucide-react"
import { Section, SectionHead, Capsule, SegmentBar, Legend, tint } from "./pulse/marks"
import { HaloDial, Radial, arc, RING } from "./pulse/HaloDial"
import type { AchievementView, SnapshotRecord } from "./bridge"
import { JobMatchSection } from "./jobMatchViews"
import { buildResumeSeedFromMatch } from "./resumeModel"
import { ResumeWorkbenchDialog, type ResumeOpenSeed } from "./resumeWorkbench"
import {
  GOOD, KIND_COLORS, KIND_ORDER, QUIET, WARN, achievementTitle, jobGapMatch,
  judgmentAccent, kindColor, makeJobMatrixCols, resolveLinks, statusAccent, titleOf,
  versionTrackPoints, versionsOf, type ArchiveIndex, type MatrixCol, type ResolvedLink, type WorkViewProps,
} from "./workViewModel"
import {
  BarRow, EmptyGuide, FilterEmpty, GapTile, HeatMatrix, LegChip, LinkList, LinkRow, Pager, RecordRow,
  SortHeader, fmtDate, fmtTime,
} from "./workViewShared"

const ACH_STATUS_ORDER = ["已核对", "待复核", "数字待核", "待补充", "含已撤回依据", "格式无效"]
const JUDGE_STATES = ["已确认", "待确认", "已撤回"] as const

/** Status arcs at r 134 inside ui/pulse/HaloDial (crystal r=124, outer ring r=150), one outer tick per achievement. */
function AchievementDial({ items, onPickStatus, activeStatus }: {
  items: AchievementView[]; onPickStatus: (s: string) => void; activeStatus: string | null
}) {
  const statusList = [
    ...ACH_STATUS_ORDER,
    ...Array.from(new Set(items.map(a => a.status))).filter(s => !ACH_STATUS_ORDER.includes(s)),
  ]
  const parts = statusList
    .map(s => ({ key: s, label: s, value: items.filter(a => a.status === s).length, color: statusAccent(s) }))
    .filter(p => p.value > 0)
  const total = items.length
  let angle = 0
  const sectors = parts.map(p => {
    const span = total > 0 ? (p.value / total) * 360 : 0
    const out = { ...p, a0: angle, a1: angle + span }
    angle += span
    return out
  })
  const sumText = parts.map(p => `${p.label} ${p.value}`).join("，")
  const okCount = items.filter(a => a.status === "已核对").length
  return (
    <div className="min-w-0">
      <div className="w-[210px] sm:w-[236px] mx-auto min-w-0">
        <HaloDial label={`成果整理按核对状态分布：${sumText || "暂无成果整理"}`}
          value={total} caption="成果整理" sub={total > 0 ? `${okCount} 已核对 · ${total - okCount} 待处理` : "暂无成果"}>
          {sectors.map(s => {
            const gap = sectors.length > 1 ? 1.2 : 0
            const a0 = s.a0 + gap, a1 = s.a1 - gap
            const deg = Math.max(a0 + 0.1, a1)
            return (
              <g key={s.key}>
                <title>{`${s.label} ${s.value}`}</title>
                <path d={arc(134, a0, deg)} fill="none" stroke={s.color}
                  strokeOpacity={!activeStatus || activeStatus === s.key ? 0.92 : 0.25}
                  strokeWidth={activeStatus === s.key ? 20 : 15} />
              </g>
            )
          })}
          {total > 0 && sectors.map(s => {
            const n = s.value
            const span = Math.max(0, s.a1 - s.a0)
            const step = n > 1 ? span / n : 0
            return Array.from({ length: Math.min(n, 120) }, (_, i) => {
              const phi = n > 1 ? s.a0 + step * (i + 0.5) : (s.a0 + s.a1) / 2
              return <Radial key={`${s.key}-${i}`} phi={phi} r0={RING + 7} r1={RING + 21} stroke={s.color} width={1.4} opacity={0.9} />
            })
          })}
        </HaloDial>
      </div>
      {total > 0 && <div className="text-center text-[11.5px] text-pewter">外圈刻度 = 每个成果整理 1 格；内环色带 = 后端核对状态</div>}
      <div className="mt-3 flex flex-col">
        {statusList.map(s => {
          const value = items.filter(a => a.status === s).length
          return <BarRow key={s} label={s} value={value} max={Math.max(1, total)} color={statusAccent(s)}
            title={`点击筛选「${s}」成果`} onClick={() => onPickStatus(s)} active={activeStatus === s} />
        })}
      </div>
      {total > 0 && (
        <>
          <SegmentBar className="mt-2" height={8} name="job-ach-status" label={sumText} parts={parts} />
          <Legend className="mt-1.5" parts={parts} />
        </>
      )}
    </div>
  )
}

function AchievementEvidenceCard({ a, onOpen, onEdit, idx }: {
  a: AchievementView; onOpen: (key: string) => void; onEdit: (seed: { kind: string; links?: string[] }) => void; idx: ArchiveIndex
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="relative rounded-md pl-3 pr-2.5 py-2.5 min-w-0 flex flex-col gap-1.5"
      style={{
        background: `linear-gradient(135deg, ${tint(statusAccent(a.status), 10)}, ${tint(statusAccent(a.status), 2)} 80%)`,
        boxShadow: `inset 0 0 0 1px ${tint(statusAccent(a.status), 22)}`,
      }}>
      <span aria-hidden className="absolute left-0 top-0 bottom-0 w-[3px] rounded-l-md" style={{ background: statusAccent(a.status) }} />
      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
        <Capsule color={statusAccent(a.status)}>{a.status}</Capsule>
        <span className="font-mono text-[11.5px] text-pewter">v{a.version}</span>
        {a.when && <span className="text-[11.5px] text-pewter break-words">发生：{a.when}</span>}
        <span className="ml-auto font-mono text-[11.5px] text-pewter shrink-0">{fmtDate(a.created)}</span>
      </div>
      <button type="button" onClick={() => onOpen(a.key)} title="打开此成果记录详情"
        className="text-left text-[14px] font-semibold text-halo leading-snug break-words hover:underline">
        {achievementTitle(a)}
      </button>
      <div className="text-[12.5px] text-ash leading-relaxed space-y-1">
        {a.action && a.action !== a.result && <div><span className="text-pewter font-semibold">行动</span> <span className="text-bone break-words">{a.action}</span></div>}
        {a.result && <div><span className="text-pewter font-semibold">结果</span> <span className="text-bone break-words">{a.result}</span></div>}
        {a.quant && <div><span className="text-pewter font-semibold">量化依据</span> <span className="text-bone break-words">{a.quant}</span></div>}
        {a.capability && <div><span className="text-pewter font-semibold">能力判断</span> <span className="break-words">{a.capability}</span><span className="text-pewter">（{a.capability_status}）</span></div>}
      </div>
      {!a.ready && a.questions.some(q => q.blocking) && (
        <div className="text-[12px] text-ash leading-snug space-y-0.5">
          {a.questions.filter(q => q.blocking).slice(0, open ? undefined : 1).map(q => (
            <div key={q.code} className="break-words"><span className="font-semibold" style={{ color: WARN }}>必补</span> · {q.text}</div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-1 text-[12.5px]">
        <button type="button" className="action primary !py-1 !px-2.5 !text-[12px]" onClick={() => onEdit({ kind: "求职", links: [a.key] })}
          title="新建一条求职记录，并在关联记录中预先勾选此成果">
          <Plus size={13} />以此成果新建求职
        </button>
        <button type="button" className="action !py-1 !px-2.5 !text-[12px]" onClick={() => onOpen(a.key)}>打开成果详情</button>
        {(a.questions.length > 0 || a.evidence.length > 0) && (
          <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open}
            className="inline-flex items-center gap-1 font-semibold text-ash hover:text-halo ml-auto">
            {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}{open ? "收起依据" : `原文证据与全部问题（${a.evidence.length}）`}
          </button>
        )}
      </div>
      {open && (
        <div className="mt-1 pt-2 border-t border-[color:var(--line-1)] space-y-2 min-w-0">
          {a.questions.length > 0 && (
            <ul className="m-0 p-0 list-none space-y-1">
              {a.questions.map(q => (
                <li key={q.code} className="text-[12px] text-ash leading-snug break-words">
                  <Capsule color={q.blocking ? WARN : QUIET}>{q.blocking ? "必补" : "建议"}</Capsule> <span className="ml-1">{q.text}</span>
                </li>
              ))}
            </ul>
          )}
          {a.evidence.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[12px] font-semibold text-pewter">引用原文（精确版本）</div>
              {a.evidence.map((ev, i) => (
                <div key={`${ev.key}-${i}`} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] rounded px-2 py-1.5 min-w-0"
                  style={{ background: "var(--surface-1)" }}>
                  <Capsule color={kindColor(ev.kind)}>{ev.kind}</Capsule>
                  <Capsule color={statusAccent(ev.status)}>{ev.status}</Capsule>
                  <span className="font-mono text-pewter">v{ev.version}</span>
                  {ev.note && <span className="w-full text-ash break-words leading-snug">{ev.note}</span>}
                  <span className="ml-auto inline-flex flex-wrap gap-2">
                    {idx.all[ev.key] && (
                      <button type="button" onClick={() => onOpen(ev.key)} className="font-semibold text-bone hover:text-halo underline decoration-[var(--slate)] underline-offset-4">打开引用版</button>
                    )}
                    {ev.stale && ev.latest_key && idx.all[ev.latest_key] && (
                      <button type="button" onClick={() => onOpen(ev.latest_key)} className="font-semibold underline underline-offset-4" style={{ color: WARN }}>打开最新版</button>
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
function ExperiencePool({ rows, jobs, idx, onOpen, onEdit }: {
  rows: SnapshotRecord[]; jobs: SnapshotRecord[]; idx: ArchiveIndex
  onOpen: (key: string) => void; onEdit: (seed: { kind: string; links?: string[] }) => void
}) {
  const [onlyUnlinked, setOnlyUnlinked] = useState(true)
  const [page, setPage] = useState(0)
  const jobExpUids = useMemo(() => {
    const set = new Set<string>()
    for (const j of jobs) for (const k of j.links || []) {
      const rec = idx.all[k]
      if (rec?.kind === "经历") set.add(rec.uid)
    }
    return set
  }, [jobs, idx])
  const allExps = useMemo(() => rows.filter(r => r.kind === "经历"), [rows])
  const filtered = onlyUnlinked ? allExps.filter(e => !jobExpUids.has(e.uid)) : allExps
  const size = 6
  const last = Math.max(0, Math.ceil(filtered.length / size) - 1)
  const cur = Math.min(page, last)
  const shown = filtered.slice(cur * size, (cur + 1) * size)
  return (
    <details className="rounded-md px-3 py-2 min-w-0" style={{ background: "var(--surface-1)" }}>
      <summary className="cursor-pointer text-[13px] font-semibold text-ash select-none">
        经历原文池（全库 {allExps.length} 条 · 未被求职关联 {allExps.length - jobExpUids.size} 条）
      </summary>
      <div className="mt-2.5 space-y-2 min-w-0">
        <label className="inline-flex items-center gap-2 text-[12.5px] text-ash cursor-pointer">
          <input type="checkbox" checked={onlyUnlinked} onChange={e => { setOnlyUnlinked(e.target.checked); setPage(0) }} />
          只显示尚未被任何求职记录关联的经历
        </label>
        {allExps.length === 0 ? (
          <div className="py-2 space-y-2">
            <p className="m-0 text-[12.5px] text-pewter">尚无「经历」原文记录。先保存一段真实经历，再在求职的关联记录中引用它。</p>
            <button type="button" className="action !py-1 !px-2.5 !text-[12px]" onClick={() => onEdit({ kind: "经历" })}><Plus size={13} />新建经历</button>
          </div>
        ) : filtered.length === 0 ? (
          <p className="m-0 text-[12.5px] text-pewter">每条经历都已至少被一条最新求职记录直接关联。</p>
        ) : (
          <div className="space-y-2">
            {shown.map(rec => (
              <RecordRow key={rec.key} rec={rec} onOpen={onOpen}
                actions={
                  <button type="button" onClick={() => onEdit({ kind: "求职", links: [rec.key] })}
                    className="text-[12px] font-semibold underline decoration-[var(--slate)] underline-offset-4 hover:text-halo"
                    title="新建求职并预先关联这条经历">
                    用于新求职
                  </button>
                } />
            ))}
          </div>
        )}
        <Pager page={cur} size={size} total={filtered.length} onPage={setPage} />
      </div>
    </details>
  )
}

function VersionTrack({ versions, minT, maxT, color, onOpen }: {
  versions: SnapshotRecord[]; minT: number; maxT: number; color: string; onOpen: (key: string) => void
}) {
  const W = 260, H = 34
  const points = versionTrackPoints(versions, minT, maxT, W, H)
  const poly = points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[270px] h-[34px] overflow-visible" role="group"
      aria-label={`版本修订轨迹：共 ${versions.length} 个版本，本行保存日期跨度见下方标注`}>
      <line x1={12} x2={W - 12} y1={H / 2} y2={H / 2} stroke="var(--lead)" strokeWidth={2} />
      {points.length > 1 && <polyline points={poly} fill="none" stroke={tint(color, 55)} strokeWidth={1.2} />}
      {points.map((p, i) => {
        const latest = i === points.length - 1
        return (
          <g key={p.rec.key} role="button" tabIndex={0} style={{ cursor: "pointer" }}
            aria-label={`第 ${p.rec.version} 版，保存于 ${p.rec.created}，点击打开`}
            onClick={() => onOpen(p.rec.key)}
            onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(p.rec.key) } }}>
            <title>{`第 ${p.rec.version} 版 · 保存于 ${p.rec.created}\n发生时间：${p.rec.when || "未填写"}\n${titleOf(p.rec)}`}</title>
            <circle cx={p.x} cy={p.y} r={latest ? 5.5 : 4.2} fill={latest ? color : "var(--surface-2)"} stroke={color} strokeWidth={1.8} />
          </g>
        )
      })}
    </svg>
  )
}

function JobCard({ rec, idx, onOpen }: {
  rec: SnapshotRecord; idx: ArchiveIndex; onOpen: (key: string) => void
}) {
  const [open, setOpen] = useState(false)
  const versions = versionsOf(rec.uid, idx)
  const links = resolveLinks(rec, idx)
  const domain = useMemo(() => {
    let min = Infinity, max = -Infinity, minRec: SnapshotRecord | undefined, maxRec: SnapshotRecord | undefined
    for (const r of versions) {
      const t = Date.parse(r.created)
      if (Number.isFinite(t)) {
        if (t < min) { min = t; minRec = r }
        if (t > max) { max = t; maxRec = r }
      }
    }
    const fallback = Date.parse(rec.created)
    const base = Number.isFinite(fallback) ? fallback : Date.now()
    if (!Number.isFinite(min)) { min = base; max = base + 1; minRec = rec; maxRec = rec }
    return { min, max: max > min ? max : min + 1, minRec, maxRec }
  }, [versions, rec])

  const counts: Record<string, number> = {}
  for (const l of links) {
    const k = l.record?.kind || "缺失"
    counts[k] = (counts[k] || 0) + 1
  }
  const achUids = new Set<string>()
  for (const l of links) {
    if (l.record && idx.achievementByUid.has(l.record.uid)) achUids.add(l.record.uid)
  }
  const jCounts = { 已确认: 0, 待确认: 0, 已撤回: 0 }
  for (const l of links) {
    if (l.record?.kind === "判断" && l.record.state in jCounts) jCounts[l.record.state as keyof typeof jCounts]++
  }
  const stale = links.filter(l => l.stale).length
  const accent = kindColor("求职")
  const groups = KIND_ORDER
    .map(k => ({ kind: k, items: links.filter(l => (l.record?.kind || "缺失") === k) }))
    .filter(g => g.items.length > 0)

  return (
    <article data-card={rec.key} className="relative rounded-lg pl-3.5 pr-3 py-3 min-w-0"
      style={{
        background: `linear-gradient(135deg, ${tint(accent, 10)}, ${tint(accent, 2)} 78%)`,
        boxShadow: open ? `inset 0 0 0 1.5px ${tint(accent, 50)}` : `inset 0 0 0 1px ${tint(accent, 24)}`,
      }}>
      <span aria-hidden className="absolute left-0 top-0 bottom-0 w-[3px] rounded-l-lg" style={{ background: accent }} />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11.5px] text-pewter mb-1 min-w-0">
        <span>v{rec.version}{versions.length > 1 ? ` · 共 ${versions.length} 版` : ""}</span>
        <span className="text-ash max-w-[24ch] truncate font-sans" title={`发生时间（本人填写）：${rec.when || "未填写"}`}>发生：{rec.when || "未填写"}</span>
        <span className="ml-auto shrink-0" title={`最近保存时间 ${rec.created}`}>保存于 {fmtDate(rec.created)}</span>
      </div>
      <button type="button" onClick={() => onOpen(rec.key)} title="打开此求职记录详情"
        className="block text-left text-[14.5px] font-bold text-halo leading-snug break-words hover:underline">
        {titleOf(rec)}
      </button>
      {rec.body.trim().split("\n").length > 1 && (
        <p className="m-0 mt-1 text-[12.5px] text-ash leading-relaxed line-clamp-2 whitespace-pre-wrap break-words">{rec.body}</p>
      )}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <VersionTrack versions={versions} minT={domain.min} maxT={domain.max} color={accent} onOpen={onOpen} />
        <span className="font-mono text-[10.5px] text-pewter">{fmtDate(domain.minRec?.created).slice(5)} → {fmtDate(domain.maxRec?.created).slice(5)}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <LegChip label="经历" count={counts["经历"] || 0} color={KIND_COLORS["经历"]} title="展开查看关联的经历原文" onClick={() => setOpen(true)} />
        <LegChip label="成果" count={achUids.size} color={GOOD} title="关联的成果整理记录数；核对状态见展开详情" onClick={() => setOpen(true)} />
        {JUDGE_STATES.map(st => (jCounts[st] > 0 ? (
          <Capsule key={st} color={judgmentAccent(st)}>{st}判断 {jCounts[st]}</Capsule>
        ) : null))}
        {(counts["人物"] || 0) > 0 && <Capsule color={KIND_COLORS["人物"]}>人物 {counts["人物"]}</Capsule>}
        {stale > 0 && <LegChip label="旧版引用" count={stale} color={WARN} title="展开核对指向旧版的引用" onClick={() => setOpen(true)} />}
        <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open} aria-controls={`job-${rec.uid}`}
          className="ml-auto inline-flex items-center gap-1 text-[12.5px] font-semibold text-ash hover:text-halo">
          {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}{open ? "收起" : `版本与依据（${versions.length} 版 / ${links.length} 关联）`}
        </button>
      </div>
      {open && (
        <div id={`job-${rec.uid}`} className="mt-3 pt-3 border-t border-[color:var(--line-1)] space-y-4 min-w-0">
          <div>
            <div className="text-[12.5px] font-semibold text-bone mb-2">版本时间线（最初 → 最新 · 完整正文逐版保留，点击按钮在详情区打开对应版本）</div>
            <ol className="m-0 p-0 list-none relative ml-2 pl-4 space-y-3" style={{ borderLeft: `2px solid ${tint(accent, 35)}` }}>
              {versions.map(v => (
                <li key={v.key} className="relative rounded-md p-2.5 min-w-0"
                  style={{ background: v.key === rec.key ? tint(accent, 10) : "var(--surface-1)" }}>
                  <span aria-hidden className="absolute -left-[21px] top-3.5 w-2.5 h-2.5 rounded-full"
                    style={{ background: v.key === rec.key ? accent : "var(--surface-2)", boxShadow: `0 0 0 2px ${accent}` }} />
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-pewter">
                    <span className="font-mono font-semibold text-halo">第 {v.version} 版</span>
                    {v.key === rec.key ? <Capsule color={accent}>当前版</Capsule> : <Capsule color={QUIET}>历史版本</Capsule>}
                    <span>保存于 {fmtTime(v.created)}</span>
                    {v.when && <span className="text-ash">· 发生：{v.when}</span>}
                    <button type="button" onClick={() => onOpen(v.key)}
                      className="ml-auto font-semibold text-bone hover:text-halo underline decoration-[var(--slate)] underline-offset-4">
                      在详情区打开此版本
                    </button>
                  </div>
                  <div className="mt-1.5 text-[13.5px] text-bone whitespace-pre-wrap break-words leading-relaxed max-h-48 overflow-auto">{v.body}</div>
                </li>
              ))}
            </ol>
          </div>
          <div>
            <div className="text-[12.5px] font-semibold text-bone mb-2">关联的证据与记录（{links.length} · 指向具体引用版本）</div>
            {groups.length === 0 && (
              <div className="rounded-md p-2.5 text-[12.5px] text-ash" style={{ background: "var(--surface-1)" }}>
                尚未关联任何记录。修订这条求职记录即可在「关联记录」中勾选经历原文或成果整理，作为岗位匹配与面试复盘的依据。
              </div>
            )}
            <div className="space-y-3">
              {groups.map(g => (
                <div key={g.kind}>
                  <div className="text-[12px] font-semibold mb-1.5" style={{ color: kindColor(g.kind) }}>{g.kind}（{g.items.length}）</div>
                  <div className="space-y-2">
                    {g.items.map((l, i) => (
                      <LinkRow key={`${l.ref}-${i}`} link={l} onOpen={onOpen} excerpt={g.kind === "经历"}
                        extraBadges={
                          l.record && idx.achievementByUid.get(l.record.uid)
                            ? <Capsule color={statusAccent(idx.achievementByUid.get(l.record.uid)!.status)} title="成果整理核对状态">成果：{idx.achievementByUid.get(l.record.uid)!.status}</Capsule>
                            : undefined
                        } />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </article>
  )
}
type SortKey = "recent" | "versions" | "links" | "when"

export function JobsView({ matches, rows, all, book, idx, select, edit, save, startAchievement, resumePreview, resumeExport }: WorkViewProps & { idx: ArchiveIndex }) {
  const jobs = useMemo(() => matches.filter(r => r.kind === "求职"), [matches])
  const allJobs = useMemo(() => rows.filter(r => r.kind === "求职"), [rows])
  const achievements = idx.achievements
  const [statusFilter, setStatusFilter] = useState<string | null>(null)
  const [gap, setGap] = useState<string | null>(null)
  const [sortKey, setSortKey] = useState<SortKey>("recent")
  const [sortDir, setSortDir] = useState<1 | -1>(-1)
  const [jobPage, setJobPage] = useState(0)
  const [achPage, setAchPage] = useState(0)
  const [cellSel, setCellSel] = useState<{ r: string; c: string } | null>(null)
  const jobCols = useMemo(() => makeJobMatrixCols(idx), [idx])
  const jobLinksByKey = useMemo(() => {
    const m = new Map<string, ResolvedLink[]>()
    for (const r of jobs) m.set(r.key, resolveLinks(r, idx))
    return m
  }, [jobs, idx])

  const allJobVersions = useMemo(() => {
    const list: SnapshotRecord[] = []
    for (const v of idx.versionsByUid.values()) for (const r of v) if (r.kind === "求职") list.push(r)
    return list
  }, [idx])

  const sortedJobs = useMemo(() => {
    const arr = jobs.filter(r => jobGapMatch(r, gap, idx))
    const cmp = (a: SnapshotRecord, b: SnapshotRecord) => {
      let v = 0
      if (sortKey === "recent") v = a.created.localeCompare(b.created)
      else if (sortKey === "versions") v = versionsOf(a.uid, idx).length - versionsOf(b.uid, idx).length
      else if (sortKey === "links") v = (a.links?.length || 0) - (b.links?.length || 0)
      else if (sortKey === "when") {
        if (!a.when && !b.when) v = 0
        else if (!a.when) return 1
        else if (!b.when) return -1
        else v = a.when.localeCompare(b.when, "zh-CN")
      }
      return v * sortDir || b.created.localeCompare(a.created)
    }
    return arr.sort(cmp)
  }, [jobs, gap, sortKey, sortDir, idx])

  const filteredAch = useMemo(() => statusFilter ? achievements.filter(a => a.status === statusFilter) : achievements, [achievements, statusFilter])

  const chooseSort = (k: SortKey) => {
    if (k === sortKey) setSortDir(d => (d === -1 ? 1 : -1))
    else {
      setSortKey(k)
      setSortDir(k === "when" ? 1 : -1)
    }
    setJobPage(0)
  }

  const [resumeSeed, setResumeSeed] = useState<ResumeOpenSeed | null>(null)
  const jobMatchSection = (
    <JobMatchSection book={book} rows={rows} all={all} select={select} edit={edit} save={save} startAchievement={startAchievement}
      onOpenResume={(jdKey, jdDraft, matches) => setResumeSeed({ draft: buildResumeSeedFromMatch(jdKey, jdDraft, matches, all), previousKey: null, baseLabel: "目标岗位匹配结果" })}
      onOpenResumeHome={() => setResumeSeed({ draft: { title: "个人简历", target_title: "", source_key: "", items: [{ requirement: "", text: "", note: "", confirmed: false, links: [] }] }, previousKey: null, baseLabel: "新建定制简历" })} />
  )
  const resumeModal = resumeSeed ? (
    <ResumeWorkbenchDialog seed={resumeSeed} book={book} rows={rows} all={all}
      select={key => { setResumeSeed(null); select(key) }} save={save} onPreview={resumePreview} onExport={resumeExport} onClose={() => setResumeSeed(null)} />
  ) : null

  if (allJobs.length === 0 && achievements.length === 0 && rows.filter(r => r.kind === "经历").length === 0) {
    return (
      <div className="flex flex-col gap-6 min-w-0">
      {jobMatchSection}
      <Section name="jobs-empty" accent="var(--series-4)">
        <SectionHead title="求职跟进与经历证据" icon={BriefcaseBusiness} accent="var(--series-4)" />
        <EmptyGuide
          icon={BriefcaseBusiness}
          accent="var(--series-4)"
          title="还没有「求职」与经历证据记录"
          description="先记录真实经历，再为每个岗位机会保存一条求职记录；修订会保留每次跟进反馈与当时的版本，不会覆盖历史。"
          steps={[
            { title: "记录一段经历原文", body: "写下具体做了什么、结果如何（例如项目中的真实行动与结果）。" },
            { title: "记录一条求职进展", body: "写下岗位与当时的进展或反馈；发生时间可写日期或「上周」，系统不按关键词猜测投递阶段。" },
            { title: "显式关联依据", body: "编辑求职时在「关联记录」中勾选对应经历版本，上方证据矩阵与时间线就会呈现这条证据链。" },
          ]}
          actions={<>
            <button type="button" className="action primary" onClick={() => edit({ kind: "求职" })}><Plus size={15} />新建求职记录</button>
            <button type="button" className="action" onClick={() => edit({ kind: "经历" })}>先写一段经历</button>
          </>}
        />
      </Section>
      {resumeModal}
      </div>
    )
  }

  const jobMatchCount = (key: string) => allJobs.filter(r => jobGapMatch(r, key, idx)).length
  const staleLinkTotal = allJobs.reduce((n, r) => n + resolveLinks(r, idx).filter(l => l.stale).length, 0)
  const expCount = allJobs.filter(r => resolveLinks(r, idx).some(l => l.record?.kind === "经历")).length

  const pageSize = 8
  const jobLast = Math.max(0, Math.ceil(sortedJobs.length / pageSize) - 1)
  const jobCur = Math.min(jobPage, jobLast)
  const shownJobs = sortedJobs.slice(jobCur * pageSize, (jobCur + 1) * pageSize)
  const achSize = 4
  const achLast = Math.max(0, Math.ceil(filteredAch.length / achSize) - 1)
  const achCur = Math.min(achPage, achLast)
  const shownAch = filteredAch.slice(achCur * achSize, (achCur + 1) * pageSize)

  let minT = Infinity, maxT = -Infinity, minTr: SnapshotRecord | undefined, maxTr: SnapshotRecord | undefined
  for (const r of allJobVersions) {
    const t = Date.parse(r.created)
    if (Number.isFinite(t)) {
      if (t < minT) { minT = t; minTr = r }
      if (t > maxT) { maxT = t; maxTr = r }
    }
  }
  const trackDomainText = Number.isFinite(minT)
    ? `全库求职保存日期范围 ${fmtDate(minTr?.created)} — ${fmtDate(maxTr?.created)}（每张卡片按自身版本跨度绘制，实心圆点为当前最新版，空心圆点为历史版本）`
    : "暂无版本时间"

  const selJob = cellSel ? jobLinksByKey.get(cellSel.r) : undefined
  const selCol: MatrixCol | undefined = cellSel ? jobCols.find(c => c.key === cellSel.c) : undefined

  return (
    <div className="flex flex-col gap-6 min-w-0">
      {jobMatchSection}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] gap-5 items-start min-w-0">
        <Section name="jobs-evidence" accent="var(--series-3)">
          <SectionHead title="成果与经历证据池" icon={ShieldCheck} accent="var(--series-3)"
            meta={achievements.length ? `${achievements.length} 项成果整理` : "按核对状态"} />
          <AchievementDial items={achievements} activeStatus={statusFilter}
            onPickStatus={s => { setStatusFilter(cur => cur === s ? null : s); setAchPage(0) }} />
          {achievements.length === 0 ? (
            <p className="m-0 text-[12.5px] text-pewter leading-relaxed">
              尚无已整理的成果记录。可直接从下方经历原文池选一条经历新建求职并关联，或在「项目」详情中「整理为成果」后再作为求职证据。
            </p>
          ) : (
            <div>
              <div className="flex items-center justify-between gap-2 mb-2 text-[12.5px] font-semibold text-pewter">
                <span>{statusFilter ? `状态筛选：${statusFilter}` : "全部成果整理"}（{filteredAch.length}）</span>
                {statusFilter && (
                  <button type="button" onClick={() => setStatusFilter(null)} className="text-ash hover:text-halo underline decoration-[var(--slate)] underline-offset-4">清除</button>
                )}
              </div>
              <div className="flex flex-col gap-2.5 min-w-0">
                {shownAch.map(a => <AchievementEvidenceCard key={a.key} a={a} idx={idx} onOpen={select} onEdit={edit} />)}
                {filteredAch.length === 0 && <p className="m-0 text-[13px] text-pewter">此状态下暂无成果整理。</p>}
              </div>
              <Pager page={achCur} size={achSize} total={filteredAch.length} onPage={setAchPage} />
            </div>
          )}
          <ExperiencePool rows={rows} jobs={allJobs} idx={idx} onOpen={select} onEdit={edit} />
        </Section>

        <Section name="jobs-followup" accent="var(--series-4)">
          <SectionHead title="求职跟进与版本轨迹" icon={BriefcaseBusiness} accent="var(--series-4)" meta={`${jobs.length}${jobs.length !== allJobs.length ? `/${allJobs.length}` : ""} 条求职`} />
          <p className="m-0 text-[12.5px] text-pewter leading-relaxed">
            不按关键词猜测投递阶段；阶段与反馈以你写的正文为准。下方展示真实保存时间、修订版本链与显式关联的经历证据。
          </p>
          <div className="grid grid-cols-2 gap-2 min-w-0">
            <GapTile value={jobMatchCount("noLinks")} label="未关联任何记录" sub={`共 ${allJobs.length} 条`} tone="var(--series-4)"
              onClick={() => { setGap(g => g === "noLinks" ? null : "noLinks"); setJobPage(0) }} active={gap === "noLinks"} />
            <GapTile value={jobMatchCount("noExp")} label="未关联经历原文" sub={`已关联经历 ${expCount} 条`} tone="var(--series-4)"
              onClick={() => { setGap(g => g === "noExp" ? null : "noExp"); setJobPage(0) }} active={gap === "noExp"} />
            <GapTile value={jobMatchCount("stale")} label="引用旧版关联" sub={`共 ${staleLinkTotal} 处旧版引用`} tone="var(--series-4)"
              onClick={() => { setGap(g => g === "stale" ? null : "stale"); setJobPage(0) }} active={gap === "stale"} />
            <GapTile value={jobMatchCount("achOk")} label="关联已核对成果" sub="所引成果为当前版且已核对" tone={GOOD}
              onClick={() => { setGap(g => g === "achOk" ? null : "achOk"); setJobPage(0) }} active={gap === "achOk"} />
          </div>
          {allJobs.length === 0 ? (
            <EmptyGuide
              icon={BriefcaseBusiness}
              accent="var(--series-4)"
              title="还没有「求职」记录"
              description="左侧的经历与成果可直接预关联到一条新求职记录里，省去手动重抄。"
              steps={[
                { title: "点「用于新求职」", body: "在左侧展开经历原文池，点某条经历旁的「用于新求职」。" },
                { title: "或从成果新建", body: "点成果卡片上的「以此成果新建求职」，关联框已默认勾选该成果。" },
                { title: "填写岗位与反馈", body: "补充正文中的岗位、当时进展与反馈，保存即自动成为第 1 版。" },
              ]}
              actions={<button type="button" className="action primary" onClick={() => edit({ kind: "求职" })}><Plus size={15} />新建求职记录</button>}
            />
          ) : jobs.length === 0 ? (
            <FilterEmpty label="求职" total={allJobs.length} kind="求职" />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 min-w-0">
                <SortHeader label="最近保存" active={sortKey === "recent"} dir={sortDir} onClick={() => chooseSort("recent")} />
                <SortHeader label="版本数" active={sortKey === "versions"} dir={sortDir} onClick={() => chooseSort("versions")} />
                <SortHeader label="关联数" active={sortKey === "links"} dir={sortDir} onClick={() => chooseSort("links")} />
                <SortHeader label="发生时间文字" active={sortKey === "when"} dir={sortDir} onClick={() => chooseSort("when")} />
                <span className="font-mono text-[11.5px] text-pewter ml-auto">{sortedJobs.length} 条</span>
              </div>
              <div className="text-[11.5px] text-pewter">{trackDomainText}</div>
              {shownJobs.length === 0
                ? <FilterEmpty label="求职" total={allJobs.length} kind="求职" />
                : <div className="flex flex-col gap-2.5 min-w-0">{shownJobs.map(r => <JobCard key={r.key} rec={r} idx={idx} onOpen={select} />)}</div>}
              <Pager page={jobCur} size={pageSize} total={sortedJobs.length} onPage={setJobPage} />
            </>
          )}
        </Section>
      </div>

      {jobs.length > 0 && (
        <Section name="jobs-matrix" accent="var(--series-4)">
          <SectionHead title="求职 × 证据覆盖矩阵" icon={Layers} accent="var(--series-4)" meta="点击非零格下钻关联原文" />
          <p className="m-0 text-[12.5px] text-pewter">
            单元格为该求职直接引用的对应类别记录条数（已核对成果要求引用的也是当前最新版）。点行标题打开求职详情，点数字格在下方展开对应依据。
          </p>
          <HeatMatrix
            rows={jobs.map(j => j.key)}
            cols={jobCols.map(c => c.key)}
            value={(rKey, cKey) => {
              const col = jobCols.find(c => c.key === cKey)
              const links = jobLinksByKey.get(rKey) || []
              return col ? links.filter(col.test).length : 0
            }}
            rowLabel={rKey => {
              const r = jobs.find(j => j.key === rKey)
              const t = r ? titleOf(r) : rKey
              return t.length > 14 ? t.slice(0, 14) + "…" : t
            }}
            rowNote={rKey => {
              const r = jobs.find(j => j.key === rKey)
              return r ? (r.when ? `发生：${r.when}` : `v${r.version} · ${fmtDate(r.created)}`) : undefined
            }}
            colLabel={cKey => jobCols.find(c => c.key === cKey)?.label || cKey}
            colColor={cKey => jobCols.find(c => c.key === cKey)?.color || "var(--series-4)"}
            name="job-evidence" label="求职记录与证据类型覆盖矩阵"
            onCellClick={(r, c) => setCellSel(cur => (cur?.r === r && cur?.c === c ? null : { r, c }))}
            onRowClick={r => select(r)}
            activeRow={cellSel?.r || null}
            phoneCols={3}
          />
          {cellSel && selCol && selJob && (
            <div className="rounded-md p-3 min-w-0 mt-1" style={{ background: "var(--surface-1)", boxShadow: "inset 0 0 0 1px var(--line-2)" }}>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <span className="text-[13px] font-semibold text-halo break-words">
                  {(() => { const j = jobs.find(x => x.key === cellSel.r); return j ? titleOf(j) : cellSel.r })()} · {selCol.label}
                </span>
                <button type="button" className="action !py-1 !px-2.5 !text-[12px]" onClick={() => setCellSel(null)}><X size={12} />关闭</button>
              </div>
              <LinkList links={selJob.filter(selCol.test)} onOpen={select} excerpt={selCol.key === "exp"} />
            </div>
          )}
        </Section>
      )}
      {resumeModal}
    </div>
  )
}

export default JobsView
