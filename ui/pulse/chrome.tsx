/* Adapted from Daniel Miessler’s LifeOS Pulse (b0f3e245), src/components/ui/chrome.tsx.
   See THIRD_PARTY_NOTICES.md. */
import { Fragment, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export const cn = (...classes: unknown[]) => classes.filter(Boolean).join(" ");

export type Dim =
  | "health" | "money" | "freedom" | "creative" | "relationships" | "rhythms"
  | "blue" | "ok" | "warn" | "err" | "neutral";

const DIM_COLOR: Record<Dim, string> = {
  health: "var(--health)",
  money: "var(--money)",
  freedom: "var(--freedom)",
  creative: "var(--creative)",
  relationships: "var(--relationships)",
  rhythms: "var(--rhythms)",
  blue: "var(--halo)",
  ok: "var(--ok)",
  warn: "var(--warn-ink)",
  err: "var(--alarm-ink)",
  neutral: "var(--ink-3)",
};

export function dimColor(dim: Dim): string {
  return DIM_COLOR[dim];
}

const mix = (c: string, pct: number) => `color-mix(in srgb, ${c} ${pct}%, transparent)`;

export function dimStyle(dim: Dim, active = true): CSSProperties {
  const c = DIM_COLOR[dim];
  return {
    background: active ? mix(c, 9) : "transparent",
    color: active ? c : "var(--ash)",
    border: `1px solid ${active ? mix(c, 32) : "var(--line-1)"}`,
  };
}

export function PageShell({
  children,
  fullBleed = false,
  className,
}: {
  children: ReactNode;
  fullBleed?: boolean;
  className?: string;
}) {
  if (fullBleed) {
    return <div className={cn("flex flex-col flex-1 min-h-0 page-enter", className)}>{children}</div>;
  }
  return (
    <div className="max-w-[1680px] mx-auto w-full px-4 sm:px-8 pt-6 pb-14 page-enter">
      <div className={cn("glass-sheet pulse-page flex flex-col gap-8 min-w-0", className)}>
        {children}
      </div>
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  icon: Icon,
  actions,
  tabs,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: LucideIcon;
  actions?: ReactNode;
  tabs?: ReactNode;
  className?: string;
}) {
  const heading = (
    <div className={cn("min-w-0", tabs && "pb-2")}>
      <h1 className="m-0 flex items-center gap-3 text-halo font-light text-[28px] sm:text-[32px] leading-[1.15]">
        {Icon && <Icon className="w-6 h-6 text-pewter shrink-0" strokeWidth={1.5} />}
        <span className="min-w-0 break-words">{title}</span>
      </h1>
      {subtitle && <p className="mt-2 mb-0 text-[15px] leading-snug text-ash break-words">{subtitle}</p>}
    </div>
  );
  return (
    <div
      className={cn("pulse-page-header flex flex-wrap items-end justify-between gap-x-6 gap-y-3 min-w-0", className)}
      style={tabs ? { paddingBottom: 0 } : undefined}
      data-header-tabs={tabs ? "" : undefined}
    >
      {tabs ? (
        <div className="flex flex-wrap items-end gap-x-10 gap-y-2 min-w-0 max-w-full">
          {heading}
          {tabs}
        </div>
      ) : heading}
      {actions && <div className={cn("flex items-center gap-2 flex-wrap min-w-0", tabs && "pb-2.5")}>{actions}</div>}
    </div>
  );
}

export function Panel({
  children,
  className,
  hover = false,
  as: Tag = "div",
  style,
  onClick,
  variant = "section",
}: {
  children?: ReactNode;
  className?: string;
  hover?: boolean;
  as?: "div" | "section" | "article" | "li";
  style?: CSSProperties;
  onClick?: () => void;
  variant?: "section" | "crystal";
}) {
  const interactive = onClick
    ? {
        role: "button" as const,
        tabIndex: 0,
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onClick();
          }
        },
      }
    : {};
  return (
    <Tag
      className={cn(
        variant === "crystal" ? "glass rounded-lg p-5" : "halo-section pb-1",
        (hover || onClick) && "glass-hover",
        onClick && "cursor-pointer",
        className,
      )}
      style={style}
      onClick={onClick}
      {...interactive}
    >
      {children}
    </Tag>
  );
}

export function PanelHeader({
  title,
  icon: Icon,
  meta,
  actions,
  className,
}: {
  title: ReactNode;
  icon?: LucideIcon;
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
  ask?: string | false;
}) {
  return (
    <div className={cn("pulse-section-header flex flex-wrap items-center gap-x-2.5 gap-y-1.5 mb-3 min-w-0", className)}>
      {Icon && <Icon className="w-4 h-4 text-pewter shrink-0" strokeWidth={1.6} />}
      <h2 className="m-0 font-sans text-[17px] leading-[22px] font-bold tracking-[0.01em] text-halo min-w-0 break-words">
        {title}
      </h2>
      {meta && <span className={cn("font-mono text-[12px] text-pewter break-all", !actions && "ml-auto")}>{meta}</span>}
      {actions && <div className="ml-auto flex flex-wrap items-center justify-end gap-2 min-w-0 max-w-full">{actions}</div>}
    </div>
  );
}

export function TickRule({
  total,
  lit = 0,
  bad = 0,
  heights,
  className,
  label,
}: {
  total: number;
  lit?: number;
  bad?: number;
  heights?: number[];
  className?: string;
  label?: string;
}) {
  const n = Math.max(0, Math.min(400, Math.floor(total)));
  const step = n > 60 ? 5 : 9;
  const w = Math.max(1, (n - 1) * step + 2);
  return (
    <div className={cn("w-full border-b border-[color:var(--line-1)] mb-3 mt-1 overflow-hidden", className)} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <svg width={w} height={13} viewBox={`0 0 ${w} 13`} className="block max-w-full" preserveAspectRatio="xMinYMax meet">
        {Array.from({ length: n }, (_, i) => {
          const isBad = i >= n - bad;
          const isLit = !isBad && i < lit;
          const h = heights?.[i] !== undefined ? 3 + Math.max(0, Math.min(1, heights[i])) * 9 : isLit || isBad ? 11 : 5;
          const x = 1 + i * step;
          return (
            <line key={i} x1={x} x2={x} y1={13} y2={13 - h}
              stroke={isBad ? "var(--flare)" : isLit ? "var(--halo)" : heights ? "var(--ash)" : "var(--slate)"}
              strokeOpacity={heights && !isLit && !isBad ? 0.7 : 1}
              strokeWidth={isLit || isBad ? 2 : 1.6} />
          );
        })}
      </svg>
    </div>
  );
}

export function StatTile({
  label,
  value,
  unit,
  icon: Icon,
  dim,
  sub,
  className,
  onClick,
  active,
}: {
  label: ReactNode;
  value: ReactNode;
  unit?: ReactNode;
  icon?: LucideIcon;
  dim?: Dim;
  sub?: ReactNode;
  className?: string;
  onClick?: () => void;
  active?: boolean;
}) {
  const tile = (
    <Panel className={cn("flex flex-col gap-1.5 min-w-0", className)} hover={!!onClick}>
      <div className="flex items-center gap-2 min-w-0">
        {Icon && <Icon className="w-4 h-4 text-pewter shrink-0" strokeWidth={1.6} />}
        <span className="pulse-stat-label font-sans text-[12.5px] font-semibold tracking-[0.01em] text-ash truncate">{label}</span>
      </div>
      <div className="flex items-baseline gap-1.5 min-w-0">
        <span className="pulse-stat-value leading-none" style={{ color: dim ? DIM_COLOR[dim] : "var(--halo)" }}>{value}</span>
        {unit && <span className="text-[14px] text-ash">{unit}</span>}
      </div>
      {sub && <div className="font-mono text-[12px] text-pewter min-w-0 break-words">{sub}</div>}
    </Panel>
  );

  if (!onClick) return tile;
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={!!active}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
      className="relative cursor-pointer min-w-0"
    >
      {tile}
      <span aria-hidden className="absolute left-0 top-[-1px] h-[2px] w-10" style={{ background: "var(--hand)", opacity: active ? 1 : 0 }} />
    </div>
  );
}

const gp = (cx: number, cy: number, r: number, deg: number): [number, number] => [
  cx + r * Math.sin((deg * Math.PI) / 180),
  cy - r * Math.cos((deg * Math.PI) / 180),
];
const garc = (cx: number, cy: number, r: number, a0: number, a1: number) => {
  const [x0, y0] = gp(cx, cy, r, a0);
  const [x1, y1] = gp(cx, cy, r, a1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
};

export function Gauge({
  value,
  max = 100,
  display,
  unit,
  label,
  delta,
  alarm = false,
  size = 80,
  className,
}: {
  value: number | null | undefined;
  max?: number;
  display?: ReactNode;
  unit?: ReactNode;
  label?: ReactNode;
  delta?: ReactNode;
  alarm?: boolean;
  size?: number;
  className?: string;
}) {
  const has = typeof value === "number" && Number.isFinite(value) && max > 0;
  const frac = has ? Math.max(0, Math.min(1, (value as number) / max)) : 0;
  const A0 = 225, SPAN = 270;
  const end = A0 + SPAN * frac;
  const [bx, by] = gp(40, 36, 27, end);
  const ticks = Array.from({ length: 11 }, (_, i) => {
    const a = A0 + (SPAN * i) / 10;
    const major = i === 0 || i === 5 || i === 10;
    const [x0, y0] = gp(40, 36, 31, a);
    const [x1, y1] = gp(40, 36, major ? 36 : 34, a);
    return <line key={i} x1={x0} y1={y0} x2={x1} y2={y1} stroke="var(--bone)" strokeOpacity={major ? 0.7 : 0.35} strokeWidth={1} />;
  });
  const stroke = alarm ? "var(--flare)" : "var(--halo)";
  return (
    <div className={cn("relative text-center min-w-0", className)} style={{ width: size * 1.25 }}>
      <svg viewBox="0 0 80 72" width={size} height={size * 0.9} className="block mx-auto overflow-visible" aria-hidden>
        <path d={garc(40, 36, 27, A0, A0 + SPAN)} fill="none" stroke="var(--lead)" strokeWidth={3} />
        {ticks}
        {has && frac > 0.002 && <path d={garc(40, 36, 27, A0, end)} fill="none" stroke={stroke} strokeWidth={3} />}
        {has && <circle cx={bx} cy={by} r={2.6} fill={stroke} />}
      </svg>
      <div className="absolute inset-x-0 font-sans font-light text-halo whitespace-nowrap leading-none"
        style={{ top: size * 0.3, fontSize: Math.round(size * (String(has ? display ?? Math.round(value as number) : "—").length > 3 ? 0.24 : 0.31)) }}>
        {has ? display ?? Math.round(value as number) : "—"}
        {unit && <small className="ml-0.5 text-[13px] font-normal text-ash">{unit}</small>}
      </div>
      {label && <div className="mt-0.5 text-[12.5px] font-semibold text-ash break-words">{label}</div>}
      {delta && <div className="font-mono text-[12px] text-pewter break-words">{delta}</div>}
    </div>
  );
}

export function IndexRow({
  rank = 2,
  code,
  name,
  readout,
  alarm = false,
  className,
}: {
  rank?: 0 | 1 | 2;
  code?: ReactNode;
  name: ReactNode;
  readout?: ReactNode;
  alarm?: boolean;
  className?: string;
}) {
  const tick = {
    height: rank === 0 ? 18 : rank === 1 ? 13 : 9,
    background: rank === 0 ? "var(--hand)" : rank === 1 ? "var(--halo)" : "var(--slate)",
  };
  return (
    <div className={cn("grid items-baseline gap-x-2.5 py-2", className)}
      style={{ gridTemplateColumns: code !== undefined ? "10px 30px minmax(0,1fr) auto" : "10px minmax(0,1fr) auto" }}>
      <span aria-hidden className="block w-[3px] rounded-[1px] self-center" style={tick} />
      {code !== undefined && <span className={cn("font-mono text-[12px]", rank === 0 ? "text-halo" : "text-ash")}>{code}</span>}
      <span className={cn("min-w-0 leading-snug [overflow-wrap:anywhere]", rank === 0 ? "text-[15.5px] font-bold text-halo" : rank === 1 ? "text-[15px] font-semibold text-bone" : "text-[14px] font-medium text-ash")}>{name}</span>
      {readout !== undefined ? <span className={cn("font-mono text-[12.5px] whitespace-nowrap", alarm ? "text-flare" : "text-ash")}>{readout}</span> : <span />}
    </div>
  );
}

export interface TabSpec<T extends string = string> {
  id: T;
  label: ReactNode;
  icon?: LucideIcon;
  dim?: Dim;
  hint?: ReactNode;
  group?: string;
}

export function TabBar<T extends string>({
  tabs,
  active,
  onChange,
  right,
  className,
}: {
  tabs: TabSpec<T>[];
  active: T;
  onChange: (id: T) => void;
  right?: ReactNode;
  className?: string;
}) {
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const key = e.key;
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return;
    const buttons = [...e.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>('button[role="tab"]')];
    const at = buttons.indexOf(e.currentTarget);
    const to = key === "Home" ? 0 : key === "End" ? buttons.length - 1
      : (at + (key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    e.preventDefault();
    buttons[to]?.focus();
  };
  return (
    <div className={cn("flex items-end gap-x-5 gap-y-1 flex-wrap border-b border-[color:var(--line-1)] min-w-0", className)} role="tablist">
      {tabs.map(({ id, label, icon: Icon, dim, hint, group }, i) => {
        const isActive = active === id;
        const opensGroup = group != null && tabs[i - 1]?.group !== group;
        return (
          <Fragment key={id}>
            {opensGroup && (
              <span role="presentation" data-tab-group={group} className="flex items-center gap-2 self-center pb-1 pl-1 font-mono text-[12px] font-semibold text-pewter whitespace-nowrap">
                <span aria-hidden data-tab-pipe className="text-[18px] font-light leading-none">|</span>
                {group}
              </span>
            )}
            <button
              type="button"
              role="tab"
              tabIndex={isActive ? 0 : -1}
              aria-selected={isActive}
              onClick={() => onChange(id)}
              onKeyDown={onKey}
              className={cn(
                "relative -mb-px flex items-center gap-1.5 pb-2 pt-1 min-h-[38px] font-sans whitespace-nowrap cursor-pointer border-b-2",
                isActive
                  ? "text-hand text-[15px] font-bold border-[color:var(--hand)]"
                  : "text-ash text-[14px] font-semibold border-transparent hover:text-halo hover:border-[color:var(--halo)]",
              )}
            >
              {dim && dim !== "blue" && dim !== "neutral" && (
                <span aria-hidden className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: DIM_COLOR[dim] }} />
              )}
              {Icon && <Icon className="w-4 h-4 shrink-0" strokeWidth={1.6} />}
              {label}
              {hint != null && <span className={cn("font-mono text-[12px] font-normal", isActive ? "text-hand opacity-80" : "text-pewter")}>{hint}</span>}
            </button>
          </Fragment>
        );
      })}
      {right && <div className="ml-auto flex items-center gap-2 pb-1.5">{right}</div>}
    </div>
  );
}

export function Pill({
  children,
  dim = "blue",
  className,
  title,
}: {
  children: ReactNode;
  dim?: Dim;
  className?: string;
  title?: string;
}) {
  const c = DIM_COLOR[dim];
  const quiet = dim === "blue" || dim === "neutral";
  return (
    <span title={title} className={cn("inline-flex items-center gap-1.5 text-[12.5px] font-semibold leading-tight", className)}
      style={{ color: quiet ? "var(--ash)" : c }}>
      <span aria-hidden className="w-[5px] h-[5px] rounded-full shrink-0" style={{ background: quiet ? "var(--pewter)" : c }} />
      {children}
    </span>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  hint,
  className,
}: {
  icon?: LucideIcon;
  title: ReactNode;
  hint?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center text-center gap-2 py-12 px-4", className)}>
      {Icon && <Icon className="w-7 h-7 text-pewter" strokeWidth={1.4} />}
      <div className="text-ash font-semibold break-words max-w-full">{title}</div>
      {hint && <div className="text-[13px] text-pewter max-w-md break-words">{hint}</div>}
    </div>
  );
}
