// Adapted from Daniel Miessler’s LifeOS Pulse (MIT, commit b0f3e245). See THIRD_PARTY_NOTICES.md.
// 图形来源：app/atlas/atlasMarks.tsx (Ring, BarRow, QuietState, Expander)、
// app/work/WeekRing.tsx (wedge, 内外圈刻度与当前时刻指针)、app/skills/SkillsViews.tsx (单日集中保存的特殊展示)。
// 24 小时圆环外壳复用本地 ui/pulse/HaloDial.tsx（DIAL/C/P/arc/Radial/DialLabel/HaloDial）。
import type { ReactNode } from "react"
import { Activity } from "lucide-react"
import { HaloDial, Radial, DialLabel, C, P } from "./pulse/HaloDial"
import { tint } from "./pulse/marks"
import {
  hourAngle, nowAngle, localDayKey, localClockLabel, kindColor, kindLabel, KIND_ORDER,
  type HourBucket, type VersionEvent, type WeekDay, type KindPart,
} from "./todayModel"

export { tint }

const fmt = (n: number) => n.toLocaleString("en-US")
const pad2 = (n: number) => String(n).padStart(2, "0")

/** 0–100 份额圆环（上游 atlasMarks.Ring）。 */
export function Ring({ pct, color, size = 64, label, display }: {
  pct: number | null; color: string; size?: number; label: string; display?: ReactNode
}) {
  const r = size / 2 - 5, c = 2 * Math.PI * r
  const frac = pct === null ? 0 : Math.max(0, Math.min(1, pct / 100))
  return (
    <svg data-ring={pct === null ? "none" : Math.round(pct)} width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0" role="img" aria-label={label}>
      <title>{label}</title>
      <circle cx={size / 2} cy={size / 2} r={r} fill={tint(color, 8)} stroke={tint(color, 22)} strokeWidth={5} />
      {frac > 0 && (
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={5} strokeLinecap={frac < 1 ? "round" : "butt"}
          strokeDasharray={`${(frac * c).toFixed(2)} ${c.toFixed(2)}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      )}
      <text x={size / 2} y={size / 2 + (size >= 72 ? 6 : 4.5)} textAnchor="middle" fontSize={size >= 72 ? 15 : 12.5} fontWeight={700} fill="var(--halo)" fontFamily="var(--mono)">
        {display ?? (pct === null ? "–" : `${Math.round(pct)}%`)}
      </text>
    </svg>
  )
}

/** 标签 + 条形 + 数值的一行（上游 atlasMarks.BarRow），可点击下钻。 */
export function BarRow({ label, value, max, color, note, title, onClick, active = false, rightText }: {
  label: ReactNode; value: number; max: number; color: string; note?: ReactNode; title?: string
  onClick?: () => void; active?: boolean; rightText?: ReactNode
}) {
  const pct = max > 0 ? Math.max(value > 0 ? 3 : 0, Math.min(100, (value / max) * 100)) : 0
  const body = (
    <>
      <span className="min-w-0 text-[13px] text-bone leading-snug break-words">
        {label}{note && <span className="text-pewter"> {note}</span>}
      </span>
      <span aria-hidden className="h-[7px] rounded-full overflow-hidden self-center" style={{ background: "var(--lead)" }}>
        <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
      </span>
      <span className="font-mono text-[12.5px] text-halo text-right tabular-nums whitespace-nowrap">{rightText ?? fmt(value)}</span>
    </>
  )
  const cls = "grid items-center gap-x-3 py-1 px-1 -mx-1 min-w-0 w-full text-left grid-cols-[minmax(0,1.3fr)_minmax(40px,1fr)_auto] rounded"
  if (!onClick) return <div title={title} className={cls}>{body}</div>
  return (
    <button type="button" onClick={onClick} title={title} aria-pressed={active} className={cls + " cursor-pointer hover:bg-[var(--surface-1)]"}
      style={active ? { boxShadow: `inset 0 0 0 1.5px ${tint(color, 70)}`, background: tint(color, 8) } : undefined}>
      {body}
    </button>
  )
}

/** 平静/正常/提醒状态框（上游 atlasMarks.QuietState；无待办时用绿色而非告警红）。 */
export function QuietState({ icon, title, body, tone = "quiet", actions }: {
  icon?: ReactNode; title: string; body?: ReactNode; tone?: "quiet" | "good" | "warn"; actions?: ReactNode
}) {
  const c = tone === "good" ? "var(--series-3)" : tone === "warn" ? "var(--series-4)" : "var(--pewter)"
  return (
    <div data-quiet-state={tone} className="flex flex-col gap-2.5 rounded-md px-3.5 py-3 min-w-0"
      style={{ background: `linear-gradient(90deg, ${tint(c, 10)}, ${tint(c, 2)} 85%)`, boxShadow: `inset 0 0 0 1px ${tint(c, 22)}` }}>
      <div className="flex items-start gap-3 min-w-0">
        {icon && <span className="shrink-0 mt-0.5" style={{ color: c }}>{icon}</span>}
        <div className="min-w-0 flex-1">
          <div className="text-[13.5px] font-semibold text-bone leading-snug break-words">{title}</div>
          {body && <div className="mt-1 text-[12.5px] text-ash leading-snug break-words">{body}</div>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 pl-7">{actions}</div>}
    </div>
  )
}

/** 展开/收起文字按钮（上游 sections.tsx MORE_CLASS / atlasMarks.Expander）。 */
export function Expander({ open, onToggle, more, less, name }: {
  open: boolean; onToggle: () => void; more: string; less: string; name: string
}) {
  return (
    <button type="button" data-expander={name} aria-expanded={open} onClick={onToggle}
      className="self-start inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-ash hover:text-halo border-b border-[color:var(--line-2)] hover:border-[color:var(--halo)] cursor-pointer">
{open ? less : more}
    </button>
  )
}

function wedge(r0: number, r1: number, a0: number, a1: number): string {
  const [ax, ay] = P(r1, a0), [bx, by] = P(r1, a1), [cx, cy] = P(r0, a1), [dx, dy] = P(r0, a0)
  const big = a1 - a0 > 180 ? 1 : 0
  return `M${ax.toFixed(2)} ${ay.toFixed(2)}A${r1} ${r1} 0 ${big} 1 ${bx.toFixed(2)} ${by.toFixed(2)}L${cx.toFixed(2)} ${cy.toFixed(2)}A${r0} ${r0} 0 ${big} 0 ${dx.toFixed(2)} ${dy.toFixed(2)}Z`
}

function dominantKind(events: VersionEvent[]): string {
  const m = new Map<string, number>()
  for (const e of events) m.set(e.kind, (m.get(e.kind) || 0) + 1)
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || ""
}

/** 24 小时真实本地时刻圆环：00 点起顺时针 24 小时，96 根刻度、精确时分版本刻度、内圈修订刻度与实时指针。 */
export function TodayDayRing({ now, dayKey, buckets, selectedHour, hoverHour, onSelectHour, onHoverHour }: {
  now: Date
  dayKey: string
  buckets: HourBucket[]
  selectedHour: number | null
  hoverHour: number | null
  onSelectHour: (hour: number | null) => void
  onHoverHour: (hour: number | null) => void
}) {
  const todayKey = localDayKey(now)
  const isToday = dayKey === todayKey
  const dayEvents = buckets.flatMap(b => b.events)
  const dayCount = dayEvents.length
  const readHour = hoverHour ?? selectedHour
  const maxHour = Math.max(1, ...buckets.map(b => b.count))
  const revised = dayEvents.filter(e => e.version > 1).length
  const firsts = dayCount - revised

  let value: ReactNode = dayCount
  let unit: ReactNode = "次"
  let caption: ReactNode = isToday ? "今日保存的版本" : `${parseInt(dayKey.slice(5, 7), 10)}月${parseInt(dayKey.slice(8, 10), 10)}日保存`
  let sub: ReactNode = `${firsts} 次初版 · ${revised} 次修订`

  if (readHour !== null) {
    const hb = buckets[readHour]
    const m = new Map<string, number>()
    for (const e of hb.events) m.set(e.kind, (m.get(e.kind) || 0) + 1)
    const top = [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k, n]) => `${kindLabel(k)} ${n}`)
    value = `${pad2(readHour)}:00`
    unit = undefined
    caption = `保存 ${hb.count} 次`
    sub = top.length ? top.join(" · ") : "这一小时没有保存"
  }

  const angle = nowAngle(now)
  const aria = `24 小时保存时间圆环，零点在顶部顺时针。${isToday ? `当前时间 ${localClockLabel(now.getTime())}。` : ""}当天共保存 ${dayCount} 次。` +
    (readHour !== null ? `当前选中 ${pad2(readHour)} 时，保存 ${buckets[readHour].count} 次。` : "")

  return (
    <div className="flex flex-col gap-2.5 min-w-0">
      <div className="w-full max-w-[300px] mx-auto min-w-0">
        <HaloDial label={aria} value={value} unit={unit} caption={caption} sub={sub} ring={true}>
          {selectedHour !== null && (
            <path d={wedge(150, 184, selectedHour * 15, selectedHour * 15 + 15)} fill={tint("var(--halo)", 14)}
              stroke="var(--halo)" strokeOpacity={0.5} strokeWidth={1} pointerEvents="none" />
          )}
          {hoverHour !== null && hoverHour !== selectedHour && (
            <path d={wedge(150, 184, hoverHour * 15, hoverHour * 15 + 15)} fill={tint("var(--halo)", 9)} pointerEvents="none" />
          )}

          {/* 非零小时弧段：颜色取该小时最多的类型 */}
          {buckets.filter(b => b.count > 0).map(b => {
            const a0 = b.hour * 15 + 0.8, a1 = b.hour * 15 + 14.2
            const [x0, y0] = P(157, a0), [x1, y1] = P(157, a1)
            return (
              <path key={`band-${b.hour}`} d={`M${x0.toFixed(2)} ${y0.toFixed(2)}A157 157 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`}
                fill="none" stroke={kindColor(dominantKind(b.events))} strokeOpacity={readHour === null || readHour === b.hour ? 0.95 : 0.38}
                strokeWidth={readHour === b.hour ? 5 : 3.4} pointerEvents="none" />
            )
          })}

          {/* 96 刻度：15 分钟微刻度、整点、每 3 小时主刻度 */}
          {Array.from({ length: 96 }, (_, i) => {
            const major3 = i % 12 === 0
            const hourly = i % 4 === 0
            return <Radial key={`t-${i}`} phi={i * 3.75} r0={major3 ? 145 : hourly ? 164 : 166}
              r1={major3 ? 165 : hourly ? 173 : 171} stroke={major3 ? "var(--halo)" : hourly ? "var(--ash)" : "var(--slate)"}
              width={major3 ? 1.8 : hourly ? 1.2 : 0.9} opacity={major3 ? 0.95 : hourly ? 0.7 : 0.55} />
          })}
          {[0, 3, 6, 9, 12, 15, 18, 21].map(h => (
            <DialLabel key={`l-${h}`} phi={h * 15} r={193} mono fill="var(--bone)" weight={h % 6 === 0 ? 700 : 600}>
              {pad2(h)}
            </DialLabel>
          ))}

          {/* 内圈刻度：修订保存（第 2 版起）；外圈刻度：每次保存按本地时分落点 */}
          <g pointerEvents="none">
            {dayEvents.filter(e => e.version > 1).map(e => {
              const phi = hourAngle(e.hour, e.minute)
              return <Radial key={`in-${e.key}`} phi={phi} r0={133} r1={145} stroke={kindColor(e.kind)} width={1.5} opacity={0.9} />
            })}
            {dayEvents.map(e => {
              const phi = hourAngle(e.hour, e.minute)
              return <Radial key={`out-${e.key}`} phi={phi} r0={164} r1={e.version > 1 ? 175 : 171} stroke={kindColor(e.kind)} width={2} opacity={0.92} />
            })}
          </g>

          {/* 鼠标便捷楔形（键盘入口为下方 HTML 小时按钮） */}
          {buckets.map(b => (
            <path key={`hit-${b.hour}`} d={wedge(150, 181, b.hour * 15, b.hour * 15 + 15)} fill="transparent"
              style={{ cursor: "pointer" }} onMouseEnter={() => onHoverHour(b.hour)} onMouseLeave={() => onHoverHour(null)}
              onClick={() => onSelectHour(selectedHour === b.hour ? null : b.hour)}>
              <title>{`${pad2(b.hour)}:00–${pad2((b.hour + 1) % 24)}:00 · 保存 ${b.count} 次`}</title>
            </path>
          ))}

          {/* 当前时刻指针：仅查看今天时显示 */}
          {isToday && (
            <g transform={`rotate(${angle} ${C} ${C})`} pointerEvents="none">
              <line x1={C} y1={C - 108} x2={C} y2={C - 172} stroke="var(--hand)" strokeOpacity={0.2} strokeWidth={9} strokeLinecap="round" />
              <line x1={C} y1={C - 108} x2={C} y2={C - 171} stroke="var(--hand)" strokeWidth={2.6} />
              <path d={`M${C - 5} ${C - 169}L${C} ${C - 181}L${C + 5} ${C - 169}Z`} fill="var(--hand)" />
              <circle cx={C} cy={C - 108} r={3.2} fill="var(--hand)" />
            </g>
          )}
        </HaloDial>
      </div>

      {/* 24 小时按钮条：细窄刻度柱，单个小时也不会画成大色块；可 Tab 聚焦点选 */}
      <div className="min-w-0">
        <div className="grid items-stretch gap-[2px] h-[32px] px-1" role="group" aria-label="按小时筛选保存明细"
          style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}>
          {buckets.map(b => {
            const selected = selectedHour === b.hour
            const col = kindColor(dominantKind(b.events))
            const hPct = b.count > 0 ? Math.max(35, (b.count / maxHour) * 100) : 10
            return (
              <button key={b.hour} type="button" onClick={() => onSelectHour(selected ? null : b.hour)}
                aria-label={`${pad2(b.hour)} 时，${b.count} 个版本保存`}
                aria-pressed={selected}
                title={`${pad2(b.hour)}:00–${pad2((b.hour + 1) % 24)}:00 · 保存 ${b.count} 次`}
                onMouseEnter={() => onHoverHour(b.hour)} onMouseLeave={() => onHoverHour(null)}
                className="h-full flex flex-col items-center justify-end rounded-[3px] min-w-0 cursor-pointer"
                style={{
                  background: selected ? tint("var(--halo)", 16) : "var(--surface-1)",
                  boxShadow: selected ? "inset 0 0 0 1.5px var(--halo)" : undefined,
                  opacity: selectedHour !== null && !selected ? 0.65 : 1,
                }}>
                <span className="block rounded-[2px]" style={{
                  width: "100%", maxWidth: 7, height: `${hPct}%`,
                  background: b.count > 0 ? col : "var(--lead)",
                  opacity: b.count > 0 ? 1 : 0.5,
                }} />
              </button>
            )
          })}
        </div>
        <div className="grid grid-cols-3 font-mono text-[10.5px] text-pewter px-1 mt-0.5">
          <span>00 时</span><span className="text-center">12 时</span><span className="text-right">24 时</span>
        </div>
      </div>
      <p className="m-0 text-[11px] text-pewter text-center leading-snug">刻度按保存时间标注，指针指向现在；点小时查看明细</p>
    </div>
  )
}

/** 近 7 天版本保存周视图（上游 Skills EditsRegion + Today week.tsx）。 */
export function WeekBars({ days, selectedDay, onSelectDay, onOpenVersion, onCreate }: {
  days: WeekDay[]
  selectedDay: string
  onSelectDay: (key: string) => void
  onOpenVersion: (key: string) => void
  onCreate: (kind: string) => void
}) {
  const max = Math.max(1, ...days.map(d => d.count))
  const busy = days.filter(d => d.count > 0)
  const total = days.reduce((s, d) => s + d.count, 0)
  const kindsInWeek: KindPart[] = []
  for (const k of KIND_ORDER) {
    const n = days.reduce((s, d) => s + d.events.filter(e => e.kind === k).length, 0)
    if (n > 0) kindsInWeek.push({ key: k, label: k, value: n, color: kindColor(k) })
  }

  return (
    <div className="flex flex-col gap-2.5 min-w-0">
      <div className="grid grid-cols-7 gap-1 min-w-0" role="group" aria-label="近 7 天保存活动按日筛选">
        {days.map(d => {
          const selected = d.key === selectedDay
          const m = new Map<string, number>()
          for (const e of d.events) m.set(e.kind, (m.get(e.kind) || 0) + 1)
          const segs = [...m.entries()].sort((a, b) => b[1] - a[1])
          const tip = `${d.fullLabel}：保存 ${d.count} 次` + (segs.length ? "（" + segs.map(([k, n]) => `${k} ${n}`).join("、") + "）" : "")
          return (
            <button key={d.key} type="button" onClick={() => onSelectDay(d.key)} title={tip}
              aria-label={tip} aria-pressed={selected}
              className="flex flex-col items-center gap-0.5 min-w-0 rounded-md p-1 cursor-pointer transition-colors hover:bg-[var(--surface-1)]"
              style={{
                background: selected ? tint("var(--series-6)", 12) : undefined,
                boxShadow: selected ? `inset 0 0 0 1.5px ${tint("var(--series-6)", 80)}` : undefined,
              }}>
              <span className="font-mono text-[11px] tabular-nums" style={{ color: d.count ? "var(--halo)" : "var(--pewter)" }}>{d.count || ""}</span>
              <span className="w-full h-[40px] flex items-end justify-center rounded-[3px] px-1" style={{ background: "var(--surface-1)" }}>
                {d.count > 0
                  ? <span className="w-full flex flex-col rounded-[2px] overflow-hidden" style={{ height: `${Math.max(12, (d.count / max) * 100)}%` }}>
                      {segs.map(([k, n]) => <span key={k} className="block w-full" style={{ height: `${(n / d.count) * 100}%`, background: kindColor(k) }} />)}
                    </span>
                  : <span className="w-full h-[2px] rounded-full mb-[1px]" style={{ background: "var(--lead)" }} />}
              </span>
              <span className={`text-[11px] leading-tight whitespace-nowrap ${d.isToday || selected ? "font-bold text-halo" : "font-semibold text-ash"}`}>{d.label}</span>
            </button>
          )
        })}
      </div>

      {total === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ash">
          <span>近 7 天没有保存记录。选某天仍可查看当天保存。</span>
          <button type="button" className="text-glow font-semibold cursor-pointer" onClick={() => onCreate("经历")}>写一条经历</button>
        </div>
      ) : busy.length === 1 ? (
        <div className="flex flex-col gap-1.5 min-w-0">
          <p className="m-0 text-xs text-ash leading-snug">
            <span className="text-bone font-semibold">{total} 次保存</span>都在 {busy[0].fullLabel}，之后每次保存会按日期分开。
          </p>
          <div className="flex flex-wrap gap-1.5">
            {busy[0].events.slice(0, 4).map(e => (
              <button key={e.key} type="button" onClick={() => onOpenVersion(e.key)}
                title={`打开第 ${e.version} 版（${e.kind} · ${localClockLabel(e.ms)} 保存）`}
                className="inline-flex items-center gap-1.5 max-w-full rounded-full px-2 py-0.5 text-[11.5px] text-bone hover:text-halo cursor-pointer"
                style={{ background: tint(kindColor(e.kind), 12), boxShadow: `inset 0 0 0 1px ${tint(kindColor(e.kind), 34)}` }}>
                <span className="font-mono text-ash">{localClockLabel(e.ms)}</span>
                <span style={{ color: kindColor(e.kind) }}>{kindLabel(e.kind)}</span>
              </button>
            ))}
            {busy[0].count > 4 && <span className="font-mono text-[11.5px] text-pewter self-center">+{busy[0].count - 4}</span>}
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-pewter">
          {kindsInWeek.map(p => (
            <span key={p.key} className="inline-flex items-center gap-1">
              <span aria-hidden className="w-2 h-2 rounded-[2px]" style={{ background: p.color }} />
              <span className="text-ash">{p.label}</span><span className="font-mono text-halo">{p.value}</span>
            </span>
          ))}
          <span className="ml-auto">点日期切换圆环</span>
        </div>
      )}
    </div>
  )
}