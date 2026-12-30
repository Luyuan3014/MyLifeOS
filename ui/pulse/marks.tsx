/* Adapted from Daniel Miessler’s LifeOS Pulse. See THIRD_PARTY_NOTICES.md. */
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { PanelHeader } from "./chrome";
export const tint = (color: string, pct: number) => `color-mix(in srgb, ${color} ${pct}%, transparent)`;

export function Section({ name, accent, children, className, id }: { name: string; accent: string; children: ReactNode; className?: string; id?: string }) {
  return (
    // The card is as tall as what it holds: nothing in the page stretches it to fill a column (Pulse ISA ISC-1344).
    <section id={id} data-section={name} data-accent={accent} className={"min-w-0 flex flex-col scroll-mt-24 " + (className ?? "")}>
      {/* The shared glass surface (its backdrop blur, rim and veil) under the card's own accent wash. */}
      <div
        className="glass relative flex flex-col gap-3 min-w-0 overflow-hidden rounded-lg p-4 border border-[color:var(--line-1)]"
        style={{
          background: "linear-gradient(160deg, " + tint(accent, 11) + ", " + tint(accent, 3) + " 46%, transparent 78%), var(--surface-2)",
          boxShadow: "inset 0 0 0 1px " + tint(accent, 22) + ", 0 18px 40px -30px " + tint(accent, 40),
        }}
      >
        <span aria-hidden data-section-edge className="absolute left-0 right-0 top-0 h-[2px]"
          style={{ background: "linear-gradient(90deg, " + accent + ", " + tint(accent, 30) + " 55%, transparent)" }} />
        {children}
      </div>
    </section>
  );
}

/** A section's heading: its icon in a disc of its accent, the title, a mono meta and any actions. */
export function SectionHead({ title, icon: Icon, accent, meta, actions }: { title: ReactNode; icon: LucideIcon; accent: string; meta?: ReactNode; actions?: ReactNode }) {
  return (
    <PanelHeader
      className="!mb-0"
      title={
        <span className="inline-flex items-center gap-2.5 min-w-0">
          <span aria-hidden className="inline-flex items-center justify-center w-7 h-7 rounded-full shrink-0"
            style={{ background: tint(accent, 16), boxShadow: "inset 0 0 0 1px " + tint(accent, 45) }}>
            <Icon className="w-[15px] h-[15px]" strokeWidth={1.8} style={{ color: accent }} />
          </span>
          <span className="min-w-0">{title}</span>
        </span>
      }
      meta={meta}
      actions={actions}
    />
  );
}

/** A capsule in a colour: the word in the colour on a faint wash of it. */
export function Capsule({ color, children, title, className, mark }: { color: string; children: ReactNode; title?: string; className?: string; mark?: string }) {
  return (
    <span
      data-mark={mark ?? "pill"}
      title={title}
      className={"inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-full px-2 py-px text-[12px] font-semibold leading-[18px] " + (className ?? "")}
      style={{ color: `color-mix(in srgb, ${color} 50%, var(--halo))`, backgroundColor: tint(color, 14), boxShadow: "inset 0 0 0 1px " + tint(color, 34) }}
    >
      {children}
    </span>
  );
}

/** A dot in a colour, for a legend or a state. */
export function Dot({ color, size = 7, glow = false, className }: { color: string; size?: number; glow?: boolean; className?: string }) {
  return (
    <span aria-hidden data-mark="dot" className={"inline-block rounded-full shrink-0 " + (className ?? "")}
      style={{ width: size, height: size, background: color, boxShadow: glow ? "0 0 0 3px " + tint(color, 22) + ", 0 0 8px " + tint(color, 60) : undefined }} />
  );
}

export interface Part { key: string; label: string; value: number; color: string }

/** A whole as one bar of segments, each in its colour and as wide as its share. */
export function SegmentBar({ parts, label, name, height = 10, className }: { parts: Part[]; label: string; name: string; height?: number; className?: string }) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  return (
    <div data-mark="segments" data-segment-bar={name} role="img" aria-label={label} title={label}
      className={"flex rounded-full overflow-hidden gap-px w-full " + (className ?? "")} style={{ height, background: "var(--lead)" }}>
      {total > 0 && parts.filter((p) => p.value > 0).map((p) => (
        <span key={p.key} data-segment={p.key} title={p.label + " " + p.value}
          style={{ width: Math.max(1.5, (p.value / total) * 100) + "%", background: p.color }} />
      ))}
    </div>
  );
}

/** The parts of a segment bar as a legend: swatch, label, count. */
export function Legend({ parts, className }: { parts: Part[]; className?: string }) {
  return (
    <div className={"flex flex-wrap gap-x-3.5 gap-y-1 min-w-0 " + (className ?? "")}>
      {parts.map((p) => (
        <span key={p.key} className="inline-flex items-center gap-1.5 text-[12.5px] whitespace-nowrap">
          <span aria-hidden className="w-2 h-2 rounded-[2px]" style={{ background: p.color }} />
          <span className="text-ash font-medium">{p.label}</span>
          <span className="font-mono font-semibold" style={{ color: p.value > 0 ? "var(--halo)" : "var(--pewter)" }}>{p.value.toLocaleString("en-US")}</span>
        </span>
      ))}
    </div>
  );
}
