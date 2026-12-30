/* Adapted from Daniel Miessler's LifeOS (b0f3e245): app/prioritize/PrioritizeViews.tsx (FocusRegion / HaloDial / RankChart),
   components/teams/DecisionCard.tsx (DecisionFace letters A/B / option blocks), app/work/NowView.tsx (GapTile / SegmentBar),
   app/atlas/atlasMarks.tsx (HeatMatrix), app/risk/page.tsx (legend). See THIRD_PARTY_NOTICES.md. */
import { useMemo, useState } from "react"
import {
  Check, Compass, GitCompare, History, Plus, Scale, Sparkles, X,
} from "lucide-react"
import { Section, SectionHead, Capsule, SegmentBar, Legend, tint } from "./pulse/marks"
import { HaloDial, Radial, arc, RING } from "./pulse/HaloDial"
import { cn } from "./pulse/chrome"
import type { SnapshotRecord } from "./bridge"
import {
  BASIS_FILTERS, DECISION_MATRIX_COLS, DECISION_MATRIX_TO_FILTER, GOOD, KIND_COLORS, KIND_ORDER, QUIET, WARN,
  basisFilterLabel, basisStats, decisionMatchesGap, judgmentAccent, kindColor, linkKindSummary,
  linkDiff, matchBasisFilter, resolveLinks, sharedBasis, titleOf, versionsOf,
  type ArchiveIndex, type DecisionGapKey, type WorkViewProps,
} from "./workViewModel"
import {
  BarRow, EmptyGuide, FilterEmpty, GapTile, HeatMatrix, LetterDisc, LinkRow, Pager, fmtDate, fmtTime,
} from "./workViewShared"

const DECISION_ACCENT = KIND_COLORS["决策"]
const JUDGE_TONE: Record<string, string> = { 已确认: GOOD, 待确认: WARN, 已撤回: "var(--series-1)" }
const MAX_COMPARE = 4

/** Kind arcs on r 134 inside ui/pulse/HaloDial; outer ticks = cited versions (judgments coloured by state). */
function DecisionBasisDial({ decisions, idx, filter, onFilter }: {
  decisions: SnapshotRecord[]; idx: ArchiveIndex; filter: string | null; onFilter: (f: string | null) => void
}) {
  const allLinks = useMemo(() => decisions.flatMap(r => resolveLinks(r, idx)), [decisions, idx])
  const presentKinds = KIND_ORDER.filter(k => allLinks.some(l => l.record?.kind === k))
  const parts = presentKinds.map(k => ({
    key: k, label: k, value: allLinks.filter(l => l.record?.kind === k).length, color: kindColor(k),
  }))
  const total = allLinks.length
  let angle = 0
  const sectors = parts.map(p => {
    const span = total > 0 ? (p.value / total) * 360 : 0
    const out = { ...p, a0: angle, a1: angle + span }
    angle += span
    return out
  })
  const totalStale = allLinks.filter(l => l.stale).length
  const stateTotals = ["已确认", "待确认", "已撤回"].map(st => ({
    st, n: allLinks.filter(l => l.record?.kind === "判断" && l.record.state === st).length,
  }))
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[210px_minmax(0,1fr)] items-center gap-4 min-w-0">
      <div className="w-[200px] mx-auto min-w-0 sm:w-full sm:max-w-[220px]">
        <HaloDial label={`决策引用依据构成：${parts.map(p => `${p.label} ${p.value}`).join("，") || "暂无关联依据"}`}
          value={total} caption="引用依据版本" sub={`${decisions.length} 项决策 · ${totalStale} 处旧版`}>
          {sectors.map(s => {
            const gap = sectors.length > 1 ? 1.2 : 0
            return (
              <path key={s.key} d={arc(134, s.a0 + gap, Math.max(s.a0 + gap + 0.1, s.a1 - gap))} fill="none" stroke={s.color}
                strokeOpacity={!filter || filter === "all" || filter === `kind:${s.key}` ? 0.92 : 0.22} strokeWidth={15}>
                <title>{`${s.label} ${s.value}`}</title>
              </path>
            )
          })}
          {sectors.map(s => {
            const n = Math.min(s.value, 120)
            const step = n > 1 ? (s.a1 - s.a0) / n : 0
            // One tick per cited version; judgment ticks take judgment state tone.
            const inSector = allLinks.filter(l => l.record?.kind === s.key)
            return Array.from({ length: n }, (_, i) => {
              const l = inSector[Math.floor(i * inSector.length / n)] || inSector[0]
              const phi = n > 1 ? s.a0 + step * (i + 0.5) : (s.a0 + s.a1) / 2
              const tickColor = l && l.record?.kind === "判断" ? judgmentAccent(l.record.state) : s.color
              return <Radial key={`${s.key}-${i}`} phi={phi} r0={RING + 7} r1={RING + 21} stroke={tickColor} width={1.5} opacity={0.9} />
            })
          })}
        </HaloDial>
      </div>
      <div className="min-w-0 flex flex-col gap-1">
        <div className="text-[12px] font-semibold text-pewter mb-1">内环按引用类型（点击筛选下方依据回看）</div>
        {parts.map(p => (
          <BarRow key={p.key} label={p.label} value={p.value} max={Math.max(1, total)} color={p.color}
            onClick={() => onFilter(filter === `kind:${p.key}` ? null : `kind:${p.key}`)}
            active={filter === `kind:${p.key}`} />
        ))}
        {total === 0 && <p className="m-0 text-[12.5px] text-pewter">这些决策尚未关联依据记录。</p>}
        <div className="mt-2 text-[12px] font-semibold text-pewter">判断类依据状态（外圈刻度着色依据）</div>
        {stateTotals.map(({ st, n }) => (
          <BarRow key={st} label={`${st}判断`} value={n} max={Math.max(1, total)} color={JUDGE_TONE[st]}
            onClick={() => onFilter(filter === `state:${st}` ? null : `state:${st}`)}
            active={filter === `state:${st}`} />
        ))}
        {total > 0 && (
          <>
            <SegmentBar className="mt-2" height={7} name="decision-basis-kind" label={parts.map(p => `${p.label} ${p.value}`).join("，")} parts={parts} />
            <Legend className="mt-1.5" parts={parts} />
          </>
        )}
      </div>
    </div>
  )
}

function ComparisonTable({ cols, idx, onOpen, onRemove }: {
  cols: SnapshotRecord[]; idx: ArchiveIndex; onOpen: (key: string) => void; onRemove: (uid: string) => void
}) {
  const [sharedPage, setSharedPage] = useState(0)
  if (cols.length === 0) {
    return <p className="m-0 py-4 text-center text-[13.5px] text-pewter">尚未选择要比较的决策。请在上方勾选 2–4 项决策，或点击「对比最近两项」。</p>
  }
  const letters = cols.map((_, i) => String.fromCharCode(65 + i))
  const rows: Array<{ label: string; render: (d: SnapshotRecord) => React.ReactNode }> = [
    {
      label: "当时的选择与理由（正文原文）",
      render: d => (
        <div className="whitespace-pre-wrap break-words text-[13.5px] text-bone leading-relaxed max-h-64 overflow-auto min-w-0">{d.body}</div>
      ),
    },
    {
      label: "发生时间（本人填写）",
      render: d => (
        <span className={cn("text-[13px] break-words", d.when ? "text-bone" : "text-pewter italic")}>{d.when || "未填写"}</span>
      ),
    },
    {
      label: "版本与修订轨迹",
      render: d => {
        const vs = versionsOf(d.uid, idx)
        return (
          <div className="min-w-0 space-y-1.5">
            <div className="text-[13px] text-bone">第 {d.version} 版<span className="text-pewter">（共 {vs.length} 版）</span></div>
            <div className="font-mono text-[11.5px] text-pewter">{fmtTime(d.created)}</div>
            {vs.length > 1 && (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {vs.map(v => (
                  <button key={v.key} type="button" onClick={() => onOpen(v.key)} title={`打开第 ${v.version} 版 · ${fmtDate(v.created)}`}
                    className="font-mono text-[11px] rounded px-1.5 py-0.5 hover:brightness-125"
                    style={{ background: v.key === d.key ? tint(DECISION_ACCENT, 22) : "var(--surface-1)", color: v.key === d.key ? "var(--halo)" : "var(--ash)" }}>
                    v{v.version}
                  </button>
                ))}
              </div>
            )}
          </div>
        )
      },
    },
    {
      label: "关联依据数量与构成",
      render: d => {
        const links = resolveLinks(d, idx)
        return (
          <div className="min-w-0 space-y-1">
            <div className="font-mono text-[22px] font-light text-halo leading-none">{links.length}</div>
            <div className="text-[12px] text-ash leading-snug break-words">{linkKindSummary(links)}</div>
          </div>
        )
      },
    },
    {
      label: "判断类依据状态",
      render: d => {
        const s = basisStats(d, idx)
        const parts = [
          { key: "ok", label: "已确认", value: s.confirmed, color: JUDGE_TONE["已确认"] },
          { key: "pending", label: "待确认", value: s.pending, color: JUDGE_TONE["待确认"] },
          { key: "no", label: "已撤回", value: s.withdrawn, color: JUDGE_TONE["已撤回"] },
        ].filter(p => p.value > 0)
        if (!parts.length) return <span className="text-[12.5px] text-pewter">未关联判断</span>
        return (
          <div className="min-w-0">
            <SegmentBar height={8} name={`judge-${d.key}`} label={parts.map(p => `${p.label} ${p.value}`).join("，")} parts={parts} />
            <div className="mt-1.5 text-[12px] text-ash leading-snug">已确认 {s.confirmed} · 待确认 {s.pending} · 已撤回 {s.withdrawn}</div>
          </div>
        )
      },
    },
    {
      label: "依据时效核对",
      render: d => {
        const s = basisStats(d, idx)
        return (
          <div className="flex flex-wrap items-center gap-1.5 min-w-0 text-[12px]">
            {s.total === 0 ? <span className="text-pewter">无关联依据</span>
              : s.stale === 0 ? <span className="text-ash">引用均为当前最新版</span>
                : <Capsule color={WARN}>旧版引用 {s.stale}</Capsule>}
            {s.reviewJudgment > 0 && <Capsule color={WARN} title="所引判断自身关联的经历已有新版">判断依据待复核 {s.reviewJudgment}</Capsule>}
          </div>
        )
      },
    },
    {
      label: "被最新记录引用",
      render: d => (
        <span className="font-mono text-[15px] text-halo">{(idx.incomingByUid.get(d.uid)?.length || 0)} 次</span>
      ),
    },
  ]
  const shared = sharedBasis(cols, idx)
  const mismatches = shared.filter(s => s.mismatch).length
  const sharedSize = 6
  const sharedLast = Math.max(0, Math.ceil(shared.length / sharedSize) - 1)
  const sharedCur = Math.min(sharedPage, sharedLast)
  const shownShared = shared.slice(sharedCur * sharedSize, (sharedCur + 1) * sharedSize)
  const stickyStyle: React.CSSProperties = { position: "sticky", left: 0, background: "var(--midnight)", borderRight: "1px solid var(--line-2)", zIndex: 1 }

  return (
    <div className="flex flex-col gap-4 min-w-0">
      <p className="m-0 text-[12.5px] text-pewter leading-relaxed">
        并排展示真实正文、修订版本与显式关联的依据；不打分、不估算成功概率。窄屏可左右滑动表格，左侧对比项保持固定。
      </p>
      <div className="w-full max-w-full overflow-x-auto min-w-0 pb-1">
        <table aria-label="决策并排比较表" className="w-full border-separate border-spacing-0 text-left"
          style={{ minWidth: Math.max(480, 160 + cols.length * 230) }}>
          <thead>
            <tr>
              <th scope="col" style={{ ...stickyStyle, minWidth: 150, maxWidth: 175 }} className="align-bottom p-2 text-[12px] font-semibold text-pewter border-b border-[color:var(--line-2)]">对比项</th>
              {cols.map((d, i) => (
                <th key={d.uid} scope="col" className="align-top p-2 border-b border-[color:var(--line-2)] min-w-[220px]">
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <div className="flex items-center gap-2">
                      <LetterDisc letter={letters[i]} color={DECISION_ACCENT} size={30} />
                      <span className="font-mono text-[11.5px] text-pewter">版本 v{d.version}</span>
                      <button type="button" onClick={() => onRemove(d.uid)} aria-label={`将决策 ${letters[i]} 移出比较`} title="移出对比"
                        className="ml-auto p-1 text-pewter hover:text-halo"><X size={14} /></button>
                    </div>
                    <button type="button" onClick={() => onOpen(d.key)} title="在下方详情区打开此决策"
                      className="text-left text-[14px] font-bold text-halo hover:underline leading-snug break-words">{titleOf(d)}</button>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, ri) => (
              <tr key={row.label}>
                <th scope="row" style={stickyStyle} className="p-2.5 align-top text-[12.5px] font-semibold text-ash border-b border-[color:var(--line-1)] leading-snug">
                  {row.label}
                </th>
                {cols.map(d => (
                  <td key={`${row.label}-${d.uid}`} className={cn("p-2.5 align-top border-b border-[color:var(--line-1)]", ri % 2 === 1 ? "bg-[var(--surface-1)]" : "")}>
                    {row.render(d)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {cols.length >= 2 && (
        <div className="rounded-md p-3 min-w-0" style={{ background: "var(--surface-1)", boxShadow: "inset 0 0 0 1px var(--line-1)" }}>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mb-2 text-[12.5px]">
            <span className="font-semibold text-halo">共同引用的依据（按记录编号匹配）</span>
            <span className="font-mono text-pewter">{shared.length} 条共用来源 · {mismatches} 条引用版本不同</span>
          </div>
          {shared.length === 0 ? (
            <p className="m-0 text-[12.5px] text-pewter">所选决策尚未引用同一条记录的不同版本或同一版本。可在正文区对照各自的理由。</p>
          ) : (
            <div className="flex flex-col gap-2.5 min-w-0">
              {shownShared.map(item => (
                <div key={item.uid} className="rounded p-2.5 min-w-0 space-y-1.5" style={{ background: "var(--surface-2)" }}>
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <Capsule color={kindColor(item.target.kind)}>{item.target.kind}</Capsule>
                    <button type="button" onClick={() => onOpen(item.target.key)} title="打开该记录最新版"
                      className="text-left text-[13px] font-semibold text-bone hover:text-halo break-words min-w-0">
                      {titleOf(item.target)}
                    </button>
                    {item.mismatch ? <Capsule color={WARN} title="不同决策引用了同一记录的不同版本">引用版本不同</Capsule>
                      : <Capsule color={GOOD}>引用同一版本</Capsule>}
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1.5">
                    {cols.map((d, i) => {
                      const cite = item.cites.find(c => c.decisionUid === d.uid)
                      if (!cite || !cite.record) return (
                        <span key={d.uid} className="text-[11.5px] text-pewter">{letters[i]} 未引用</span>
                      )
                      return (
                        <div key={d.uid} className="inline-flex flex-wrap items-center gap-1.5 text-[12px] min-w-0">
                          <span className="font-mono font-semibold" style={{ color: DECISION_ACCENT }}>{letters[i]}</span>
                          <button type="button" onClick={() => onOpen(cite.ref)}
                            title={`打开 ${d ? titleOf(d) : ""} 所引用的具体版本（v${cite.record.version}）`}
                            className="font-mono font-semibold text-bone hover:text-halo underline decoration-[var(--slate)] underline-offset-4">
                            第 {cite.record.version} 版
                          </button>
                          {cite.stale && <Capsule color={WARN}>旧版</Capsule>}
                          {cite.record.kind === "判断" && cite.record.state && (
                            <Capsule color={judgmentAccent(cite.record.state)}>{cite.record.state}</Capsule>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              ))}
              <Pager page={sharedCur} size={sharedSize} total={shared.length} onPage={setSharedPage} />
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function BasisReview({ decisions, allDecisions, idx, filter, onFilter, reviewUid, onReviewUid, compareUids, onToggleCompare, onOpen }: {
  decisions: SnapshotRecord[]; allDecisions: SnapshotRecord[]; idx: ArchiveIndex
  filter: string | null; onFilter: (f: string | null) => void
  reviewUid: string | null; onReviewUid: (uid: string) => void
  compareUids: string[]; onToggleCompare: (uid: string) => void
  onOpen: (key: string) => void
}) {
  const [sel, setSel] = useState<{ uid: string; key: string } | null>(null)
  const [full, setFull] = useState(false)
  const [page, setPage] = useState(0)
  const [matrixOpen, setMatrixOpen] = useState(decisions.length <= 10)

  const currentDec = decisions.find(d => d.uid === reviewUid) || decisions[0]
  const versions = useMemo(() => versionsOf(currentDec.uid, idx), [currentDec.uid, idx])
  const effectiveKey = sel && sel.uid === currentDec.uid && versions.some(v => v.key === sel.key) ? sel.key : currentDec.key
  const inspectRec = versions.find(v => v.key === effectiveKey) || currentDec
  const curIdx = versions.findIndex(v => v.key === inspectRec.key)
  const prev = curIdx > 0 ? versions[curIdx - 1] : undefined
  const diff = prev ? linkDiff(prev, inspectRec) : undefined

  const citedByTarget = useMemo(() => {
    const m = new Map<string, SnapshotRecord[]>()
    for (const dec of allDecisions) {
      const seen = new Set<string>()
      for (const k of dec.links || []) {
        const target = idx.all[k]
        if (!target || seen.has(target.uid)) continue
        seen.add(target.uid)
        const arr = m.get(target.uid) || []
        arr.push(dec)
        m.set(target.uid, arr)
      }
    }
    return m
  }, [allDecisions, idx])

  const inspectLinks = resolveLinks(inspectRec, idx)
  const shownLinks = inspectLinks.filter(l => matchBasisFilter(l, filter))
  const size = 8
  const last = Math.max(0, Math.ceil(shownLinks.length / size) - 1)
  const cur = Math.min(page, last)
  const pageItems = shownLinks.slice(cur * size, (cur + 1) * size)
  const changeFilter = (f: string | null) => { onFilter(f); setPage(0) }

  const chooseReview = (uid: string) => { onReviewUid(uid); setPage(0) }
  const decIndex = decisions.findIndex(d => d.uid === currentDec.uid)

  return (
    <div className="flex flex-col gap-4 min-w-0">
      {decisions.length > 0 && (
        <details open={matrixOpen} onToggle={e => setMatrixOpen(e.currentTarget.open)}
          className="rounded-md px-3 py-2 min-w-0" style={{ background: "var(--surface-1)" }}>
          <summary className="cursor-pointer text-[12.5px] font-semibold text-ash select-none">
            决策 × 依据状态热力矩阵（当前筛选 {decisions.length} 项 · 点数字格直接定位对应依据）
          </summary>
          <div className="mt-3 min-w-0">
            <HeatMatrix
              rows={decisions.map(d => d.key)}
              cols={DECISION_MATRIX_COLS.map(c => c.key)}
              value={(rKey, cKey) => {
                const col = DECISION_MATRIX_COLS.find(c => c.key === cKey)
                const r = decisions.find(d => d.key === rKey)
                if (!col || !r) return 0
                return resolveLinks(r, idx).filter(col.test).length
              }}
              rowLabel={rKey => {
                const r = decisions.find(d => d.key === rKey)
                const t = r ? titleOf(r) : rKey
                return t.length > 12 ? t.slice(0, 12) + "…" : t
              }}
              rowNote={rKey => {
                const r = decisions.find(d => d.key === rKey)
                return r ? `v${r.version}${r.when ? " · " + r.when : ""}` : undefined
              }}
              colLabel={cKey => DECISION_MATRIX_COLS.find(c => c.key === cKey)?.label || cKey}
              colColor={cKey => DECISION_MATRIX_COLS.find(c => c.key === cKey)?.color || DECISION_ACCENT}
              name="decision-basis" label="决策与依据类别计数矩阵"
              onCellClick={(rKey, cKey) => {
                const r = decisions.find(d => d.key === rKey)
                if (r) chooseReview(r.uid)
                changeFilter(DECISION_MATRIX_TO_FILTER[cKey] || "all")
                document.getElementById("work-decision-basis-detail")?.scrollIntoView({ block: "start" })
              }}
              onRowClick={rKey => {
                const r = decisions.find(d => d.key === rKey)
                if (r) {
                  chooseReview(r.uid)
                  document.getElementById("work-decision-basis-detail")?.scrollIntoView({ block: "start" })
                }
              }}
              activeRow={currentDec.key}
              phoneCols={3}
            />
          </div>
        </details>
      )}

      <div id="work-decision-basis-detail" className="scroll-mt-24 flex flex-col gap-3.5 min-w-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <label className="inline-flex items-center gap-2 text-[12.5px] text-pewter min-w-0">
            回看决策
            <select aria-label="选择要回看的决策" value={currentDec.uid} onChange={e => chooseReview(e.target.value)}
              className="!py-1 !px-2 !text-[12.5px] max-w-[min(56vw,300px)]">
              {decisions.map(d => <option key={d.uid} value={d.uid}>{titleOf(d)}</option>)}
            </select>
          </label>
          <button type="button" className="action !py-1 !px-2 !text-[12px]" disabled={decIndex <= 0}
            onClick={() => chooseReview(decisions[Math.max(0, decIndex - 1)].uid)}>上一项</button>
          <button type="button" className="action !py-1 !px-2 !text-[12px]" disabled={decIndex >= decisions.length - 1}
            onClick={() => chooseReview(decisions[Math.min(decisions.length - 1, decIndex + 1)].uid)}>下一项</button>
          <button type="button" onClick={() => onToggleCompare(currentDec.uid)}
            disabled={!compareUids.includes(currentDec.uid) && compareUids.length >= MAX_COMPARE}
            aria-pressed={compareUids.includes(currentDec.uid)}
            className="action !py-1 !px-2.5 !text-[12px]" title={`加入或移出上方对比台（当前已选 ${compareUids.length}/${MAX_COMPARE}）`}>
            {compareUids.includes(currentDec.uid) ? <><Check size={13} />已在对比</> : <><GitCompare size={13} />加入对比</>}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="text-[12px] font-semibold text-pewter mr-1">版本链：</span>
          {versions.map(v => {
            const active = v.key === inspectRec.key
            const latest = v.version === versions[versions.length - 1]?.version
            return (
              <button key={v.key} type="button" aria-pressed={active} onClick={() => { setSel({ uid: currentDec.uid, key: v.key }); setFull(false) }}
                title={`查看第 ${v.version} 版（保存于 ${v.created}）`}
                className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-semibold"
                style={{
                  background: active ? tint(DECISION_ACCENT, 20) : "var(--surface-1)",
                  color: active ? "var(--halo)" : "var(--ash)",
                  boxShadow: active ? `inset 0 0 0 1.5px ${DECISION_ACCENT}` : "inset 0 0 0 1px var(--line-1)",
                }}>
                <span className="font-mono">v{v.version}</span>
                <span className="text-[11px] font-normal text-pewter">{fmtDate(v.created)}</span>
                {latest && <Capsule color={DECISION_ACCENT}>最新</Capsule>}
              </button>
            )
          })}
          <button type="button" className="ml-auto text-[12px] font-semibold text-ash hover:text-halo underline decoration-[var(--slate)] underline-offset-4"
            onClick={() => onOpen(inspectRec.key)}>
            在详情区打开第 {inspectRec.version} 版
          </button>
        </div>

        {inspectRec.version !== currentDec.version && (
          <div className="flex flex-wrap items-center gap-2 rounded px-3 py-2 text-[12.5px]"
            style={{ background: tint(WARN, 12), boxShadow: `inset 0 0 0 1px ${tint(WARN, 35)}` }}>
            <Capsule color={WARN}>正在回看历史版本</Capsule>
            <span className="text-ash">当前展示的是第 {inspectRec.version} 版（当时保存的内容与引用），不是最新第 {currentDec.version} 版。</span>
          </div>
        )}

        {diff && prev ? (
          <div className="rounded-md p-3 min-w-0 space-y-3" style={{ background: "var(--surface-1)", boxShadow: "inset 0 0 0 1px var(--line-1)" }}>
            <div className="flex flex-wrap items-center gap-1.5 min-w-0 text-[12.5px]">
              <span className="font-semibold text-bone mr-1">第 {prev.version} 版 → 第 {inspectRec.version} 版变化</span>
              <Capsule color={diff.added.length ? GOOD : QUIET}>新增关联 {diff.added.length}</Capsule>
              <Capsule color={diff.removed.length ? WARN : QUIET}>移除关联 {diff.removed.length}</Capsule>
              {diff.bodyChanged ? <Capsule color={WARN}>正文有修改</Capsule> : <Capsule color={GOOD}>正文未改动</Capsule>}
              {diff.whenChanged && <Capsule color="var(--series-2)">发生时间有修改</Capsule>}
            </div>
            {(diff.added.length > 0 || diff.removed.length > 0) && (
              <div className="flex flex-wrap gap-1.5 min-w-0">
                {diff.added.map(k => {
                  const r = idx.all[k]
                  return (
                    <button key={`add-${k}`} type="button" onClick={() => onOpen(k)}
                      title={`打开新增引用的版本 ${k}（${r ? r.kind : "未找到"}）`}
                      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px] max-w-full text-left"
                      style={{ background: tint(GOOD, 13), color: "var(--bone)", boxShadow: `inset 0 0 0 1px ${tint(GOOD, 30)}` }}>
                      <span className="font-mono font-bold shrink-0" style={{ color: GOOD }}>+</span>
                      <span className="truncate max-w-[28ch]">{r ? titleOf(r) : k}</span>
                    </button>
                  )
                })}
                {diff.removed.map(k => {
                  const r = idx.all[k]
                  return (
                    <button key={`rem-${k}`} type="button" onClick={() => onOpen(k)}
                      title={`此关联在更早版本中引用、本版已移除；点击查看被移除的版本 ${k}`}
                      className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px] max-w-full text-left"
                      style={{ background: "var(--surface-2)", color: "var(--ash)", boxShadow: "inset 0 0 0 1px var(--line-2)" }}>
                      <span className="font-mono font-bold shrink-0" style={{ color: WARN }}>−</span>
                      <span className="truncate max-w-[28ch]">{r ? titleOf(r) : k}</span>
                      <span className="text-[10.5px] text-pewter shrink-0">已移除</span>
                    </button>
                  )
                })}
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 min-w-0">
              {[{ label: `第 ${prev.version} 版正文`, rec: prev }, { label: `第 ${inspectRec.version} 版正文（当前查看版）`, rec: inspectRec }].map(col => (
                <div key={col.label} className="rounded p-2.5 min-w-0" style={{ background: "var(--surface-2)" }}>
                  <div className="text-[11.5px] font-semibold text-pewter mb-1.5">{col.label}</div>
                  <div className={cn("text-[13px] text-bone whitespace-pre-wrap break-words leading-relaxed", full ? "" : "max-h-56 overflow-auto")}>{col.rec.body}</div>
                </div>
              ))}
            </div>
            {(prev.body.length > 360 || inspectRec.body.length > 360) && (
              <button type="button" onClick={() => setFull(f => !f)} aria-expanded={full}
                className="text-[12px] font-semibold text-ash hover:text-halo underline decoration-[var(--slate)] underline-offset-4">
                {full ? "收起为固定高度框" : "完全展开两版全文（取消内滚动）"}
              </button>
            )}
          </div>
        ) : (
          <p className="m-0 text-[12.5px] text-pewter">这是第 {inspectRec.version} 版（首次保存），没有更早的版本可对照。</p>
        )}

        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 mb-2 min-w-0">
            <span className="text-[12px] font-semibold text-pewter mr-1">第 {inspectRec.version} 版的依据筛选：</span>
            {BASIS_FILTERS.map(f => {
              const count = inspectLinks.filter(l => matchBasisFilter(l, f.key)).length
              const active = (filter || "all") === f.key
              return (
                <button key={f.key} type="button" aria-pressed={active} onClick={() => changeFilter(active ? null : f.key)}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-semibold"
                  style={{
                    background: tint(f.color, active ? 20 : 8), color: active ? "var(--halo)" : "var(--ash)",
                    boxShadow: `inset 0 0 0 1px ${tint(f.color, active ? 60 : 20)}`,
                  }}>
                  <span>{f.label}</span>
                  <span className="font-mono text-[11px]" style={{ color: active ? "var(--halo)" : "var(--pewter)" }}>{count}</span>
                </button>
              )
            })}
            {filter && !BASIS_FILTERS.some(f => f.key === filter) && (
              <button type="button" aria-pressed onClick={() => changeFilter(null)} className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px]"
                style={{ background: tint(DECISION_ACCENT, 20), color: "var(--halo)" }}>
                {basisFilterLabel(filter)} <X size={11} />
              </button>
            )}
          </div>
          {shownLinks.length === 0 ? (
            <p className="m-0 rounded px-3 py-3 text-[13px] text-pewter" style={{ background: "var(--surface-1)" }}>
              {inspectLinks.length === 0 ? `第 ${inspectRec.version} 版没有关联任何依据记录。` : `本版依据中没有符合「${basisFilterLabel(filter)}」的记录。`}
            </p>
          ) : (
            <div className="flex flex-col gap-3 min-w-0">
              {pageItems.map((l, i) => {
                const others = l.record ? (citedByTarget.get(l.record.uid) || []).filter(o => o.uid !== currentDec.uid) : []
                return (
                  <div key={`${l.ref}-${i}`} className="min-w-0 rounded-md" style={{ background: "var(--surface-1)" }}>
                    <LinkRow link={l} onOpen={onOpen} excerpt />
                    {others.length > 0 && (
                      <div className="px-3 pb-2.5 pt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-pewter">
                        <span>另有 {others.length} 项最新决策也引用了同一条记录：</span>
                        {others.slice(0, 3).map(o => {
                          const inCmp = compareUids.includes(o.uid)
                          return (
                            <span key={o.key} className="inline-flex items-center gap-1 rounded px-1.5 py-0.5" style={{ background: tint(DECISION_ACCENT, 10) }}>
                              <button type="button" onClick={() => onOpen(o.key)} title={`打开决策：${titleOf(o)}`}
                                className="font-semibold text-bone hover:text-halo max-w-[16ch] truncate">
                                {titleOf(o)}
                              </button>
                              <button type="button" onClick={() => onToggleCompare(o.uid)}
                                disabled={!inCmp && compareUids.length >= MAX_COMPARE}
                                aria-pressed={inCmp}
                                title={inCmp ? "移出对比" : "加入上方对比台"}
                                className="font-mono font-semibold ml-0.5 disabled:opacity-40" style={{ color: inCmp ? "var(--hand)" : DECISION_ACCENT }}>
                                {inCmp ? "移出" : "+对比"}
                              </button>
                            </span>
                          )
                        })}
                        {others.length > 3 && <span>等 {others.length} 项</span>}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
          <Pager page={cur} size={size} total={shownLinks.length} onPage={setPage} />
        </div>
      </div>
    </div>
  )
}

const GAP_DEFS: Array<{ key: DecisionGapKey; label: string; sub: string; tone: string }> = [
  { key: "noBasis", label: "未关联任何依据", sub: "未勾选关联记录，可在修订时补充", tone: WARN },
  { key: "withdrawn", label: "引用已撤回判断", sub: "所引判断版本的状态为已撤回", tone: "var(--series-1)" },
  { key: "pending", label: "引用待确认判断", sub: "所引判断版本尚未被本人确认", tone: WARN },
  { key: "stale", label: "引用旧版关联", sub: "links 指向非最新版本的记录", tone: WARN },
  { key: "reviewJudgment", label: "判断依据待复核", sub: "所引判断引用的经历已有新版", tone: WARN },
]

export function DecisionsView({ matches, rows, idx, select, edit }: WorkViewProps & { idx: ArchiveIndex }) {
  const decisions = useMemo(() => matches.filter(r => r.kind === "决策"), [matches])
  const allDecisions = useMemo(() => rows.filter(r => r.kind === "决策"), [rows])
  const [decisionGap, setDecisionGap] = useState<DecisionGapKey | null>(null)
  const [basisFilter, setBasisFilter] = useState<string | null>(null)
  const [compareUids, setCompareUids] = useState<string[]>(() => decisions.slice(0, 2).map(d => d.uid))
  const [reviewUid, setReviewUid] = useState<string | null>(null)

  const toggleCompare = (uid: string) => {
    setCompareUids(cur => cur.includes(uid) ? cur.filter(x => x !== uid) : cur.length >= MAX_COMPARE ? cur : [...cur, uid])
  }

  if (allDecisions.length === 0) {
    const hasExp = rows.some(r => r.kind === "经历")
    return (
      <Section name="decisions-empty" accent={DECISION_ACCENT}>
        <SectionHead title="决策比较与依据回看" icon={Compass} accent={DECISION_ACCENT} />
        <EmptyGuide
          icon={Compass}
          accent={DECISION_ACCENT}
          title="还没有「决策」记录"
          description="决策写当时的选择和理由，以后用修订保留变化过程。关联经历与判断后，可以回看当时到底依据了什么。"
          steps={[
            { title: "写下当时的选择和理由", body: "正文逐字记录当时选了什么、为什么；发生时间填当时的时间（如「2026 年初」），不填也可以。" },
            { title: "把依据挂在关联记录里", body: "在「关联记录」勾选依据的经历原文与判断版本；判断的 待确认 / 已确认 / 已撤回 状态会被原样统计。" },
            { title: "修订保留演进", body: "想法或依据变化时通过详情区「修订」保存新版。本页的版本链 diff 与并排比较会自动呈现变化。" },
          ]}
          actions={<>
            <button type="button" className="action primary" onClick={() => edit({ kind: "决策" })}><Plus size={15} />记录一个决策</button>
            {!hasExp && <button type="button" className="action" onClick={() => edit({ kind: "经历" })}>先写一段经历</button>}
          </>}
        />
      </Section>
    )
  }

  if (decisions.length === 0) {
    return <FilterEmpty label="决策" total={allDecisions.length} kind="决策" />
  }

  const cols = compareUids
    .map(uid => decisions.find(d => d.uid === uid) || idx.latestByUid.get(uid))
    .filter(Boolean) as SnapshotRecord[]
  const cmpLetters = cols.map((_, i) => String.fromCharCode(65 + i))
  const pillDecisions = decisions.filter(d => decisionMatchesGap(d, decisionGap, idx))
  const hasExpCount = allDecisions.filter(r => resolveLinks(r, idx).some(l => l.record?.kind === "经历")).length

  return (
    <div className="flex flex-col gap-6 min-w-0">
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] gap-5 items-start min-w-0">
        <Section name="decisions-basis-ring" accent={DECISION_ACCENT}>
          <SectionHead title="引用依据构成" icon={Sparkles} accent={DECISION_ACCENT} meta="内环类型 · 外圈刻度" />
          <DecisionBasisDial decisions={decisions} idx={idx} filter={basisFilter} onFilter={setBasisFilter} />
          <p className="m-0 text-[11.5px] text-pewter leading-snug">
            外圈每个刻度代表一条被引用的具体版本；若该版本是判断，则按已确认（青）/ 待确认（琥珀）/ 已撤回（红）着色。点击右侧条形图可筛选下方依据回看。
          </p>
          {basisFilter && (
            <button type="button" onClick={() => {
              setBasisFilter(null)
            }} className="self-start inline-flex items-center gap-1 text-[12px] font-semibold text-ash hover:text-halo">
              清除图表筛选：{basisFilterLabel(basisFilter)} <X size={12} />
            </button>
          )}
        </Section>

        <Section name="decisions-gaps" accent="var(--series-4)">
          <SectionHead title="依据缺口与核对" icon={Scale} accent="var(--series-4)" meta="点击缺口筛选下方可选决策" />
          <p className="m-0 text-[12.5px] text-pewter leading-relaxed">
            只统计档案里真实的状态、版本和关联关系；决策本身没有进度百分比或概率字段，也不从正文关键词猜测结果。
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 min-w-0">
            {GAP_DEFS.map(g => {
              const val = allDecisions.filter(r => decisionMatchesGap(r, g.key, idx)).length
              return (
                <GapTile key={g.key} value={val} label={g.label} sub={g.sub} tone={g.tone}
                  onClick={() => setDecisionGap(cur => cur === g.key ? null : g.key)}
                  active={decisionGap === g.key} />
              )
            })}
            <div className="rounded-md px-3 py-2.5 min-w-0 flex flex-col justify-center gap-1"
              style={{ background: "var(--surface-1)", boxShadow: "inset 0 0 0 1px var(--line-1)" }}>
              <span className="text-[12px] font-semibold text-pewter">全库决策背景</span>
              <span className="font-sans font-light text-[24px] leading-none text-halo">{allDecisions.length}</span>
              <span className="text-[11.5px] text-ash leading-snug">其中 {hasExpCount} 项关联了经历原文</span>
            </div>
          </div>
          {decisionGap && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded px-3 py-2 text-[12.5px]"
              style={{ background: tint(WARN, 12), boxShadow: `inset 0 0 0 1px ${tint(WARN, 35)}` }}>
              <span className="text-bone">
                缺口筛选已生效：{GAP_DEFS.find(g => g.key === decisionGap)?.label}（当前搜索内命中 {pillDecisions.length} 项，全库命中 {allDecisions.filter(r => decisionMatchesGap(r, decisionGap, idx)).length} 项）
              </span>
              <button type="button" onClick={() => setDecisionGap(null)} className="font-semibold text-halo inline-flex items-center gap-1">清除 <X size={12} /></button>
            </div>
          )}
        </Section>
      </div>

      <Section name="decisions-compare" accent={DECISION_ACCENT}>
        <SectionHead title="决策比较台" icon={GitCompare} accent={DECISION_ACCENT} meta={`已选 ${cols.length}/${MAX_COMPARE}`}
          actions={<>
            <button type="button" className="action !py-1.5 !px-3 !text-[12.5px]" onClick={() => setCompareUids(decisions.slice(0, 2).map(d => d.uid))}>对比最近两项</button>
            <button type="button" className="action !py-1.5 !px-3 !text-[12.5px]" onClick={() => setCompareUids([])}>清空</button>
          </>} />
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-pewter">
            <span>点击标签加入或移出对比（最多 {MAX_COMPARE} 项）{decisionGap ? " · 仅显示当前缺口筛选命中的决策" : ""}</span>
            {decisionGap && <button type="button" onClick={() => setDecisionGap(null)} className="text-ash hover:text-halo underline decoration-[var(--slate)] underline-offset-4">显示全部决策标签</button>}
          </div>
          <div className="flex flex-wrap gap-1.5 max-h-32 overflow-auto p-0.5 min-w-0">
            {pillDecisions.map(d => {
              const pos = compareUids.indexOf(d.uid)
              const active = pos >= 0
              const full = !active && compareUids.length >= MAX_COMPARE
              return (
                <button key={d.uid} type="button" aria-pressed={active} disabled={full} onClick={() => toggleCompare(d.uid)}
                  title={`${titleOf(d)}\n${full ? "最多同时比较 4 项，先移出一项" : active ? `点击移出（当前为 ${cmpLetters[cols.findIndex(c => c.uid === d.uid)]}）` : "点击加入对比"}`}
                  className="inline-flex items-center gap-1.5 rounded-full pl-1.5 pr-2.5 py-1 text-[12px] font-semibold min-w-0"
                  style={{
                    background: active ? tint(DECISION_ACCENT, 20) : "var(--surface-1)",
                    color: active ? "var(--halo)" : "var(--ash)",
                    boxShadow: active ? `inset 0 0 0 1.5px ${DECISION_ACCENT}` : "inset 0 0 0 1px var(--line-1)",
                  }}>
                  <span className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[10.5px] font-mono font-bold shrink-0"
                    style={{ background: active ? DECISION_ACCENT : "var(--lead)", color: active ? "var(--abyss)" : "var(--bone)" }}>
                    {active ? String.fromCharCode(65 + cols.findIndex(c => c.uid === d.uid)) : "+"}
                  </span>
                  <span className="max-w-[18ch] truncate">{titleOf(d)}</span>
                  <span className="font-mono text-[10.5px] text-pewter shrink-0">v{d.version}</span>
                </button>
              )
            })}
            {pillDecisions.length === 0 && <span className="text-[12.5px] text-pewter py-1">当前筛选下没有可选决策，可点击上方「显示全部决策标签」。</span>}
          </div>
        </div>
        <ComparisonTable cols={cols} idx={idx} onOpen={select} onRemove={toggleCompare} />
      </Section>

      <Section name="decisions-basis" id="work-decision-basis" accent="var(--series-2)">
        <SectionHead title="依据回看与版本演变" icon={History} accent="var(--series-2)"
          meta={basisFilter ? `筛选：${basisFilterLabel(basisFilter)}` : `${decisions.length} 项决策`} />
        {basisFilter && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-ash">
            <span>依据清单已按「{basisFilterLabel(basisFilter)}」筛选（也可在下方筛选条切换或清除）。</span>
            <button type="button" onClick={() => setBasisFilter(null)} className="text-ash hover:text-halo underline decoration-[var(--slate)] underline-offset-4">清除筛选</button>
          </div>
        )}
        <BasisReview
          decisions={decisions}
          allDecisions={allDecisions}
          idx={idx}
          filter={basisFilter}
          onFilter={setBasisFilter}
          reviewUid={reviewUid}
          onReviewUid={setReviewUid}
          compareUids={cols.map(c => c.uid)}
          onToggleCompare={toggleCompare}
          onOpen={select}
        />
      </Section>
    </div>
  )
}

export default DecisionsView
