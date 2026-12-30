/* Adapted from Daniel Miessler’s LifeOS Pulse (b0f3e245). See THIRD_PARTY_NOTICES.md.
 * Sources in artifacts/pulse-ref/src/:
 *   app/atlas/atlasMarks.tsx    (Columns helpers, HeatMatrix, BarRow, Donut, QuietState, Pager)
 *   app/review/ReviewViews.tsx  (Columns, SourceBars, DonutKey)
 *   components/EmptyStateGuide.tsx (actionable empty guidance)
 * Adapted to MyLifeOS ui/pulse Section/Capsule/SegmentBar/Legend, real click drill-down, and CJK/narrow layouts. */
import { Fragment, useEffect, useState, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Capsule, Legend, Section, SegmentBar, tint, type Part } from "./marks";
import { cn } from "./chrome";
import { columnHeight, kindColor } from "../archiveModel";
import type { SnapshotRecord } from "../bridge";

export { Capsule, Legend, Section, SegmentBar, tint, type Part };

export function FilterChip({ label, count, color = "var(--halo)", active = false, onClick, title }: {
  label: ReactNode; count?: number; color?: string; active?: boolean; onClick: () => void; title?: string;
}) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} title={title}
      className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12.5px] font-semibold leading-tight min-h-[28px]",
        !active && "text-ash hover:text-halo hover:bg-[color:var(--surface-3)]")}
      style={active ? { color, background: tint(color, 14), boxShadow: `inset 0 0 0 1px ${tint(color, 45)}` } : undefined}>
      <span aria-hidden className="w-2 h-2 rounded-full shrink-0" style={{ background: color }} />
      <span>{label}</span>
      {count !== undefined && <span className="font-mono tabular-nums opacity-90">{count.toLocaleString("en-US")}</span>}
    </button>
  );
}

/** Ported QuietState + EmptyStateGuide: says what is empty in plain words and gives concrete next steps. */
export function QuietGuide({ icon: Icon, title, body, steps, actions, tone = "quiet" }: {
  icon?: LucideIcon; title: string; body?: ReactNode; steps?: string[]; actions?: ReactNode; tone?: "quiet" | "good" | "warn";
}) {
  const c = tone === "good" ? "var(--series-3)" : tone === "warn" ? "var(--warn)" : "var(--pewter)";
  return (
    <div data-quiet-state={tone} className="flex flex-col gap-2.5 rounded-lg px-3.5 py-3 min-w-0"
      style={{ background: `linear-gradient(90deg, ${tint(c, 10)}, ${tint(c, 2)} 85%)`, boxShadow: `inset 0 0 0 1px ${tint(c, 22)}` }}>
      <div className="flex items-start gap-3 min-w-0">
        {Icon && <span className="shrink-0 mt-0.5" style={{ color: c }}><Icon size={17} strokeWidth={1.7} aria-hidden /></span>}
        <div className="min-w-0">
          <div className="text-[14px] font-semibold text-bone break-words">{title}</div>
          {body && <div className="mt-0.5 text-[13px] text-ash leading-relaxed break-words">{body}</div>}
        </div>
      </div>
      {steps && steps.length > 0 && (
        <ul className="m-0 pl-4 list-disc text-[13px] text-ash leading-relaxed space-y-1 min-w-0">
          {steps.map((s, i) => <li key={i} className="break-words">{s}</li>)}
        </ul>
      )}
      {actions && <div className="flex flex-wrap items-center gap-2 pt-0.5">{actions}</div>}
    </div>
  );
}

/** Upright columns on one baseline with counts above and labels below (ReviewViews Columns), clickable. */
export function Columns({ parts, name, label, height = 96, activeKey, onPick }: {
  parts: Array<Part & { fullLabel?: string }>; name: string; label: string; height?: number; activeKey?: string | null; onPick?: (key: string) => void;
}) {
  const max = Math.max(1, ...parts.map((p) => p.value));
  const cols = { gridTemplateColumns: `repeat(${Math.max(1, parts.length)}, minmax(0, 1fr))` };
  const minW = parts.length * 38;
  return (
    <div data-columns={name} role={onPick ? "group" : "img"} aria-label={label + ": " + parts.map((p) => `${p.label} ${p.value}`).join("，")} className="flex flex-col gap-1 min-w-0">
      <div className="overflow-x-auto min-w-0 -mx-0.5 px-0.5 pb-1">
        <div style={{ minWidth: minW }} className="min-w-full">
          <div className="grid gap-1.5 sm:gap-2 items-end min-w-0 border-b border-[color:var(--line-2)]" style={{ ...cols, height: height + 24 }}>
            {parts.map((p) => {
              const full = p.fullLabel ?? p.label;
              const inner = (
                <>
                  <span className="font-mono text-[12px] text-center tabular-nums leading-none" style={{ color: p.value ? "var(--halo)" : "var(--pewter)" }}>{p.value.toLocaleString("en-US")}</span>
                  <span className="block rounded-t-[4px]" style={{
                    height: columnHeight(p.value, max, height),
                    background: p.value ? `linear-gradient(180deg, ${p.color}, ${tint(p.color, 45)})` : "transparent",
                  }} />
                </>
              );
              const cls = "flex flex-col items-stretch justify-end gap-1 min-w-0 h-full rounded-t-[4px]";
              return onPick ? (
                <button key={p.key} type="button" data-column={p.key} aria-pressed={activeKey === p.key}
                  onClick={() => onPick(p.key)} title={`${full}：${p.value} 条${activeKey === p.key ? "（已选中，再点取消）" : "（点击下钻）"}`}
                  aria-label={`${full}：${p.value} 条`}
                  className={cn(cls, "cursor-pointer hover:bg-[color:var(--surface-3)]", activeKey === p.key && "bg-[color:var(--surface-3)]")}>
                  {inner}
                </button>
              ) : <div key={p.key} data-column={p.key} className={cls} title={`${full}：${p.value}`}>{inner}</div>;
            })}
          </div>
          <div className="grid gap-1.5 sm:gap-2 min-w-0 pt-1" style={cols} aria-hidden="true">
            {parts.map((p) => <span key={p.key} title={p.fullLabel ?? p.label} className="text-[11.5px] font-semibold text-pewter text-center leading-tight whitespace-nowrap overflow-hidden text-ellipsis">{p.label}</span>)}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A whole as a ring of arcs with a readout in the middle, beside a clickable legend. */
export function DonutKey({ parts, name, label, centre, sub, size = 124, activeKey, onPick }: {
  parts: Part[]; name: string; label: string; centre: ReactNode; sub?: ReactNode; size?: number;
  activeKey?: string | null; onPick?: (key: string) => void;
}) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  const thickness = 14, r = size / 2 - thickness / 2 - 2, c = 2 * Math.PI * r, gap = parts.filter((p) => p.value > 0).length > 1 ? 2 : 0;
  let at = 0;
  return (
    <div className="flex flex-col sm:flex-row items-center gap-4 min-w-0">
      <figure data-donut={name} role="img" aria-label={label} className="relative shrink-0 m-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--lead)" strokeWidth={thickness} />
          {total > 0 && parts.filter((p) => p.value > 0).map((p) => {
            const len = (p.value / total) * c;
            const el = (
              <circle key={p.key} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={p.color} strokeWidth={thickness}
                strokeDasharray={`${Math.max(0.8, len - gap).toFixed(2)} ${c.toFixed(2)}`} strokeDashoffset={(-at).toFixed(2)}
                transform={`rotate(-90 ${size / 2} ${size / 2})`} />
            );
            at += len;
            return el;
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
          <div className="font-sans font-light text-halo leading-none tabular-nums" style={{ fontSize: Math.round(size / 5) }}>{centre}</div>
          {sub && <div className="mt-1 text-[11.5px] font-semibold text-pewter leading-tight">{sub}</div>}
        </div>
      </figure>
      <div className="flex flex-col gap-1 min-w-0 flex-1 w-full">
        {parts.map((p) => {
          const row = (
            <>
              <span aria-hidden className="inline-block w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: p.color }} />
              <span className="text-bone text-[13px] min-w-0 break-words text-left">{p.label}</span>
              <span className="font-mono text-[12.5px] tabular-nums" style={{ color: p.value ? "var(--halo)" : "var(--pewter)" }}>{p.value.toLocaleString("en-US")}</span>
            </>
          );
          return onPick ? (
            <button key={p.key} type="button" aria-pressed={activeKey === p.key} onClick={() => onPick(p.key)}
              className={cn("grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 rounded px-1.5 py-1 min-w-0 text-left hover:bg-[color:var(--surface-3)]",
                activeKey === p.key && "bg-[color:var(--surface-3)]")}
              style={activeKey === p.key ? { boxShadow: `inset 2px 0 0 ${p.color}` } : undefined}>
              {row}
            </button>
          ) : (
            <div key={p.key} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 px-1.5 py-1 min-w-0">{row}</div>
          );
        })}
      </div>
    </div>
  );
}

export interface MatrixCol { key: string; label: string; special?: string }

/** Interactive HeatMatrix: kind rows × time columns. Scrolls horizontally on phones instead of hiding columns. */
export function HeatMatrix({ rows, cols, count, colorOf, rowLabel, onPick, active, name, label }: {
  rows: string[]; cols: MatrixCol[]; count: (r: string, c: string) => number; colorOf: (r: string) => string;
  rowLabel: (r: string) => string; onPick: (row: string | null, col: string | null) => void;
  active: { row: string | null; col: string | null }; name: string; label: string;
}) {
  let max = 1;
  for (const r of rows) for (const c of cols) max = Math.max(max, count(r, c.key));
  const colSel = (k: string) => active.col === k && active.row === null;
  return (
    <div className="overflow-x-auto -mx-1 px-1 pb-1 min-w-0" tabIndex={0} role="region" aria-label={label + "（可横向滚动）"}>
      <table data-matrix={name} className="w-full border-separate border-spacing-[3px] text-[12.5px]" style={{ minWidth: Math.max(280, cols.length * 40 + 96) }}>
        <thead>
          <tr>
            <th scope="col" className="text-left font-semibold text-pewter text-[12px] align-bottom pb-1 w-[76px] min-w-[76px]">类型</th>
            {cols.map((c) => (
              <th key={c.key} scope="col" className={cn("font-semibold text-[11.5px] leading-tight align-bottom pb-1 text-center", c.special ? "min-w-[58px]" : "min-w-[38px]", colSel(c.key) ? "text-hand" : "text-pewter")}>
                <button type="button" aria-pressed={colSel(c.key)} onClick={() => onPick(null, colSel(c.key) ? null : c.key)}
                  title={`只看「${c.label}」时段的全部类型（再次点击取消）`} className="w-full py-1 rounded hover:text-halo cursor-pointer">
                  {c.label}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const col = colorOf(r);
            const rowSel = active.row === r && active.col === null;
            return (
              <tr key={r}>
                <th scope="row" className="text-left font-semibold leading-snug pr-1 break-words max-w-[110px]">
                  <button type="button" aria-pressed={rowSel} onClick={() => onPick(rowSel ? null : r, null)}
                    title={`只看「${rowLabel(r)}」这一行的时间分布（再次点击取消）`}
                    className={cn("w-full text-left rounded px-1 py-1 hover:bg-[color:var(--surface-3)] cursor-pointer", rowSel && "bg-[color:var(--surface-3)]")}
                    style={{ color: rowSel ? col : "var(--bone)" }}>
                    {rowLabel(r)}
                  </button>
                </th>
                {cols.map((c) => {
                  const v = count(r, c.key);
                  const isOn = active.row === r && active.col === c.key;
                  const pct = v ? 12 + Math.round(52 * Math.sqrt(v / max)) : 0;
                  return (
                    <td key={c.key} className="p-0 text-center">
                      <button type="button" disabled={!v} aria-pressed={isOn}
                        aria-label={`${rowLabel(r)}，${c.label}：${v} 条`}
                        onClick={() => onPick(isOn ? null : r, isOn ? null : c.key)}
                        title={`${c.label} · ${r}：${v} 条${v ? "（点击下钻到记录）" : ""}`}
                        className="h-[32px] w-full rounded-[4px] font-mono text-[12px] tabular-nums transition-transform enabled:hover:scale-[1.06] disabled:cursor-default"
                        style={{
                          background: v ? `color-mix(in srgb, ${col} ${pct}%, var(--lead))` : "color-mix(in srgb, var(--lead) 45%, transparent)",
                          color: v ? "var(--halo)" : "var(--pewter)",
                          boxShadow: isOn ? "0 0 0 2px var(--hand)" : v ? `inset 0 0 0 1px ${tint(col, 35)}` : "inset 0 0 0 1px var(--line-1)",
                          outline: c.special === "undated" && !isOn ? "1px dashed var(--pewter)" : undefined,
                          outlineOffset: "-3px",
                        }}>
                        {v ? v : "·"}
                      </button>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Labelled bar: label, track fill (empty when value is 0), count. Clickable when onClick is given. */
export function BarRow({ label, value, max, color, note, title, onClick, active = false }: {
  label: ReactNode; value: number; max: number; color: string; note?: ReactNode; title?: string;
  onClick?: () => void; active?: boolean;
}) {
  const body = (
    <>
      <span className="min-w-0 text-[13px] text-bone leading-snug break-words">{label}{note && <span className="text-pewter"> {note}</span>}</span>
      <span aria-hidden className="h-[7px] rounded-full overflow-hidden self-center" style={{ background: "var(--lead)" }}>
        {value > 0 && <span className="block h-full rounded-full" style={{ width: Math.max(3, (value / Math.max(1, max)) * 100) + "%", background: color }} />}
      </span>
      <span className="font-mono text-[12.5px] text-halo text-right tabular-nums">{value.toLocaleString("en-US")}</span>
    </>
  );
  const cls = "grid items-center gap-x-3 py-1 min-w-0 w-full text-left grid-cols-[minmax(0,1.3fr)_minmax(48px,1fr)_auto]";
  return onClick ? (
    <button type="button" onClick={onClick} title={title} aria-pressed={active}
      className={cn(cls, "cursor-pointer rounded px-1.5 hover:bg-[color:var(--surface-1)]", active && "bg-[color:var(--surface-1)]")}
      style={active ? { boxShadow: `inset 2px 0 0 ${color}` } : undefined}>{body}</button>
  ) : (
    <div title={title} className={cls}>{body}</div>
  );
}

/** The queue by a dimension: one bar per key, the chosen one lit; a click filters the board below. */
export function SourceBars({ rows, active, onPick, total, unit = "条" }: {
  rows: Array<{ key: string; value: number; color: string; label: string; hint?: string }>;
  active: string | null; onPick: (k: string | null) => void; total: number; unit?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div data-source-bars className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-0.5 min-w-0">
      {rows.map((r) => (
        <BarRow key={r.key} label={r.label} value={r.value} max={max} color={r.color} active={active === r.key}
          title={r.hint ?? `${r.label}：${r.value}${unit}（共 ${total}${unit}）`}
          onClick={() => onPick(active === r.key ? null : r.key)} />
      ))}
    </div>
  );
}

export function slicePage<T>(items: T[], page: number, size: number): { items: T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const p = Math.max(0, Math.min(pages - 1, page));
  return { items: items.slice(p * size, (p + 1) * size), page: p, pages };
}

/** Renders at most `size` children at once with Previous/Next, resetting to page 0 when the list changes. */
export function PagedList<T,>({ items, size = 8, render, name, resetKey, getKey }: {
  items: readonly T[]; size?: number; render: (item: T, index: number) => ReactNode; name: string; resetKey?: unknown;
  getKey?: (item: T, index: number) => string;
}) {
  const [page, setPage] = useState(0);
  useEffect(() => { setPage(0); }, [resetKey, items.length]);
  const pg = slicePage(items as T[], page, size);
  return (
    <div className="flex flex-col gap-1.5 min-w-0" data-paged-list={name}>
      <div className="flex flex-col gap-1.5 min-w-0">
        {pg.items.map((it, i) => <Fragment key={getKey ? getKey(it, pg.page * size + i) : `${pg.page}-${i}`}>{render(it, pg.page * size + i)}</Fragment>)}
      </div>
      <Pager page={pg.page} size={size} total={items.length} onPage={setPage} name={name} />
    </div>
  );
}

/** Bounded pager for long drill-down lists: Previous/Next keeps rendered DOM fixed. */
export function Pager({ page, size, total, onPage, name }: {
  page: number; size: number; total: number; onPage: (p: number) => void; name: string;
}) {
  if (total <= size) return null;
  const last = Math.ceil(total / size) - 1;
  const cur = Math.max(0, Math.min(last, page));
  const btn = "font-semibold text-ash hover:text-halo border-b border-[color:var(--line-2)] cursor-pointer disabled:opacity-40 disabled:cursor-default whitespace-nowrap py-0.5";
  return (
    <div data-pager={name} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 text-[12.5px]">
      <span className="font-mono text-pewter tabular-nums">{cur * size + 1}–{Math.min(total, (cur + 1) * size)} / {total}</span>
      <button type="button" disabled={cur === 0} onClick={() => onPage(cur - 1)} className={btn}>上一页</button>
      <button type="button" disabled={cur >= last} onClick={() => onPage(cur + 1)} className={btn}>下一页</button>
    </div>
  );
}

/** Compact, version-aware clickable record card line. Clicking the main area opens exact key in main detail. */
export function RecordLine({ record, onOpen, badges, children, versionTag, dateField = "created" }: {
  record: SnapshotRecord; onOpen: (key: string) => void; badges?: ReactNode; children?: ReactNode;
  versionTag?: string; dateField?: "created" | "when";
}) {
  const whenText = dateField === "when" ? (record.when || "未填发生时间") : record.created.slice(0, 10);
  return (
    <div className="rounded-md px-2.5 py-2 min-w-0 flex flex-col gap-1.5"
      style={{ background: "color-mix(in srgb, var(--surface-1) 80%, transparent)", boxShadow: "inset 0 0 0 1px var(--line-1)" }}>
      <div className="flex items-start justify-between gap-2 min-w-0">
        <button type="button" onClick={() => onOpen(record.key)} title={`打开 ${record.key}：${record.body}`}
          className="min-w-0 flex-1 text-left group cursor-pointer">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-pewter mb-0.5">
            <span className="inline-flex items-center gap-1.5 font-semibold" style={{ color: "var(--ash)" }}>
              <span aria-hidden className="w-1.5 h-1.5 rounded-full" style={{ background: kindColor(record.kind) }} />
              {record.kind}
            </span>
            <span className="font-mono">v{record.version}</span>
            {versionTag && <span className="font-semibold text-halo">{versionTag}</span>}
          </span>
          <span className="block text-[13.5px] leading-snug text-bone group-hover:text-halo line-clamp-2 break-words">
            {record.body.trim().split(/\r?\n/)[0] || "（正文为空）"}
          </span>
        </button>
        <span className="shrink-0 font-mono text-[11.5px] text-pewter max-w-[42%] truncate text-right" title={whenText}>{whenText}</span>
      </div>
      {(badges || children) && <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 min-w-0">{badges}{children}</div>}
    </div>
  );
}

