/* Adapted from Daniel Miessler’s LifeOS Pulse. See THIRD_PARTY_NOTICES.md. */
import { Fragment, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

export const cn = (...classes: unknown[]) => classes.filter(Boolean).join(" ");

export function PageShell({
  children,
  fullBleed = false,
  className,
}: {
  children: ReactNode;
  /** Full-viewport dashboards (agents) — no padding, no max width. */
  fullBleed?: boolean;
  className?: string;
}) {
  if (fullBleed) {
    return <div className={cn("flex flex-col flex-1 min-h-0 page-enter", className)}>{children}</div>;
  }
  // No sheet: the page sits straight on the room. glass-sheet is kept as a
  // hook for older selectors and draws nothing.
  return (
    <div className="max-w-[1680px] mx-auto w-full px-4 sm:px-8 pt-6 pb-14 page-enter">
      <div className={cn("glass-sheet pulse-page flex flex-col gap-8 min-w-0", className)}>
        {children}
      </div>
    </div>
  );
}

/* ── PageHeader — Jura title, ash subtitle, actions; a hairline beneath ── */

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
  /** A TabBar drawn on the title line, so a tabbed page spends one row on its header, not two.
   *  The header's hairline becomes the tab rule, so pass the TabBar with className="border-b-0". */
  tabs?: ReactNode;
  className?: string;
}) {
  const heading = (
    <div className={cn("min-w-0", tabs && "pb-2")}>
      <h1 className="flex items-center gap-3 text-halo font-light text-[30px] sm:text-[32px] leading-[1.15]">
        {Icon && <Icon className="w-6 h-6 text-pewter shrink-0" strokeWidth={1.5} />}
        <span className="min-w-0">{title}</span>
      </h1>
      {subtitle && <p className="mt-2 text-[15px] leading-snug text-ash">{subtitle}</p>}
    </div>
  );
  return (
    <div
      className={cn("pulse-page-header flex flex-wrap items-end justify-between gap-x-6 gap-y-3", className)}
      style={tabs ? { paddingBottom: 0 } : undefined}
      data-header-tabs={tabs ? "" : undefined}
    >
      {tabs ? (
        <div className="flex flex-wrap items-end gap-x-10 gap-y-2 min-w-0">
          {heading}
          {tabs}
        </div>
      ) : heading}
      {/* public issue #2671, @fzzzz1: actions wrap and shrink instead of clipping at phone width */}
      {actions && <div className={cn("flex items-center gap-2 flex-wrap min-w-0", tabs && "pb-2.5")}>{actions}</div>}
    </div>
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
  /** A count or short status: drawn in mono pewter beside the heading. */
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("pulse-section-header flex flex-wrap items-baseline gap-x-2.5 gap-y-1.5 mb-3 min-w-0", className)}>
      {Icon && <Icon className="w-4 h-4 text-pewter shrink-0 self-center" strokeWidth={1.6} />}
      <h2 className="m-0 font-sans text-[17px] leading-[22px] font-bold tracking-[0.01em] text-halo min-w-0">
        {title}
      </h2>
      {meta && <span className={cn("font-mono text-[12px] text-pewter", !actions && "ml-auto")}>{meta}</span>}
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2 min-w-0">{actions}</div>}
    </div>
  );
}

export interface TabSpec<T extends string = string> {
  id: T;
  label: ReactNode;
  icon?: LucideIcon;
  /** Small hint rendered after the label (count, keyboard number). */
  hint?: ReactNode;
  /** A named group: the first tab of a group is preceded by a separator carrying the group name. */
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
  /** Extra content pinned to the right of the row. */
  right?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-end gap-x-5 gap-y-1 flex-wrap border-b border-[color:var(--line-1)] min-w-0", className)} role="tablist">
      {tabs.map(({ id, label, icon: Icon, hint, group }, i) => {
        const isActive = active === id;
        const opensGroup = group != null && tabs[i - 1]?.group !== group;
        return (
          <Fragment key={id}>
          {opensGroup && (
            <span role="presentation" data-tab-group={group} className="flex items-center gap-2 self-center pb-1 pl-1 font-mono text-[12px] font-semibold text-pewter whitespace-nowrap">
              {/* The pipe is a character, so the row reads "Activity | Dev" in text as well as to the eye. */}
              <span aria-hidden data-tab-pipe className="text-[18px] font-light leading-none">|</span>
              {group}
            </span>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(id)}
            className={cn(
              "relative -mb-px flex items-center gap-1.5 pb-2 pt-1 font-sans whitespace-nowrap cursor-pointer border-b-2",
              isActive
                ? "text-hand text-[15px] font-bold border-[color:var(--hand)]"
                : "text-ash text-[14px] font-semibold border-transparent hover:text-halo hover:border-[color:var(--halo)]"
            )}
          >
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
