import type { LucideIcon } from "lucide-react";
import { BookOpen, BriefcaseBusiness, Compass, Layers, Sparkles, Target, Users } from "lucide-react";
import type { Snapshot, SnapshotRecord } from "./bridge";
import type { RelationIndex } from "./archiveModel";
import { Capsule, tint } from "./pulse/marks";

/** Contract shared with main group: Views only render the dashboard band above main's list/detail. */
export type ArchiveViewProps = {
  filter: string
  matches: SnapshotRecord[]
  rows: SnapshotRecord[]
  all: Record<string, SnapshotRecord>
  book: Snapshot
  select: (key: string) => void
  edit: (values: { kind: string }) => void
}

export type InnerProps = ArchiveViewProps & { ctx: RelationIndex };

export const KIND_ICONS: Record<string, LucideIcon> = {
  经历: BookOpen,
  人物: Users,
  项目: Layers,
  求职: BriefcaseBusiness,
  判断: Sparkles,
  目标: Target,
  决策: Compass,
};
export const kindIcon = (kind: string): LucideIcon => KIND_ICONS[kind] ?? Layers;

/** Tells the reader when main's search box narrows `matches` relative to `rows`, without duplicating search UI. */
export function SearchScopeNote({ shown, total, unit }: { shown: number; total: number; unit: string }) {
  if (shown === total) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-3 py-2 text-[12.5px] text-ash min-w-0"
      style={{ background: tint("var(--series-4)", 8), boxShadow: "inset 0 0 0 1px " + tint("var(--series-4)", 24) }}>
      <Capsule color="var(--series-4)">搜索筛选中</Capsule>
      <span className="break-words">本仪表盘当前统计 {shown} / {total} {unit}（受上方搜索框影响）。清空上方搜索词即可恢复全量统计。</span>
    </div>
  );
}

export function agoWords(days: number | null): string {
  if (days === null || !Number.isFinite(days)) return "时间未知";
  if (days <= 0) return "今天";
  if (days === 1) return "昨天";
  if (days < 30) return `${days} 天前`;
  if (days < 365) return `${Math.max(1, Math.round(days / 30.44))} 个月前`;
  return `${(days / 365).toFixed(days % 365 === 0 ? 0 : 1)} 年前`;
}
