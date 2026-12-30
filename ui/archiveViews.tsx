/* Adapted from Daniel Miessler’s LifeOS Pulse (b0f3e245). See THIRD_PARTY_NOTICES.md.
 * Upstream source references (artifacts/pulse-ref/src/):
 *   全部: app/corpus/page.tsx, app/corpus/CorpusViews.tsx, app/atlas/atlasMarks.tsx, app/review/ReviewViews.tsx
 *   经历: app/life/LifeViews.tsx, app/synapse/SynapseViews.tsx, app/corpus/CorpusViews.tsx, app/review/page.tsx
 *   人物: app/memory/graph/StaticConstellation.tsx, app/memory/graph/page.tsx, app/memory/graph/LivePanels.tsx,
 *         components/cloud/cloud-core.ts, components/wiki/KnowledgeGraph.tsx
 *   判断: app/review/page.tsx, app/review/ReviewViews.tsx, app/risk/RiskViews.tsx, app/atlas/atlasMarks.tsx
 * MyLifeOS data binding: only Snapshot / SnapshotRecord / AchievementView fields and the `links` / `when` / `state` /
 * `review` semantics in core/archive.blood, core/evidence.blood, core/achievement.blood. No sample/fake metrics. */
import { useMemo } from "react";
import { buildRelationIndex } from "./archiveModel";
import type { ArchiveViewProps, InnerProps } from "./archiveCommon";
import { AllArchiveView } from "./archiveAll";
import { ExperienceArchiveView } from "./archiveLife";
import { PeopleArchiveView } from "./archivePeople";
import { JudgmentArchiveView } from "./archiveJudgment";

export type { ArchiveViewProps } from "./archiveCommon";

export function ArchiveViews(props: ArchiveViewProps) {
  const { filter, matches, rows, all, book, select, edit } = props;
  const ctx = useMemo(() => buildRelationIndex(rows, all, book), [rows, all, book]);
  const inner: InnerProps = { filter, matches, rows, all, book, select, edit, ctx };
  switch (filter) {
    case "经历":
      return <ExperienceArchiveView {...inner} />;
    case "人物":
      return <PeopleArchiveView {...inner} />;
    case "判断":
      return <JudgmentArchiveView {...inner} />;
    default:
      return <AllArchiveView {...inner} />;
  }
}
