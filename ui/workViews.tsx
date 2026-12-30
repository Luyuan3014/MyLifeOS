/* Work dashboard views for 项目 / 求职 / 目标 / 决策, adapted from Daniel Miessler's LifeOS (b0f3e245).
   Upstream sources (Observability/src):
     - 项目: app/work/page.tsx, app/work/WorkBoardView.tsx, app/work/WeekRing.tsx, app/work/NowView.tsx, app/work/workPalette.ts
     - 求职: app/work/page.tsx (SortHeader), app/work/WorkBoardView.tsx, app/prioritize/PrioritizeViews.tsx, app/atlas/atlasMarks.tsx (HeatMatrix)
     - 目标: app/telos/_v7/app.tsx (GraphView / TreeView), app/telos/_v7/sections.tsx (MissionGoals / CoverageMatrix), app/telos/_v7/charts.tsx (GoalOrbit)
     - 决策: app/prioritize/PrioritizeViews.tsx, components/teams/DecisionCard.tsx, app/risk/RiskViews.tsx, app/atlas/atlasMarks.tsx
   Shared ring / marks come from ui/pulse (chrome.tsx, marks.tsx, HaloDial.tsx). See THIRD_PARTY_NOTICES.md. */
import { useMemo } from "react"
import { buildIndex, type WorkTab, type WorkViewProps } from "./workViewModel"
import { ProjectsView } from "./workViewProjects"
import { JobsView } from "./workViewJobs"
import { GoalsView } from "./workViewGoals"
import { DecisionsView } from "./workViewDecisions"

export function WorkViews(props: WorkViewProps) {
  const { filter, rows, all, book, select, edit, matches, save, startAchievement, resumePreview, resumeExport } = props
  const idx = useMemo(() => buildIndex(rows, all, book), [rows, all, book])
  const tab: WorkTab = filter === "求职" || filter === "目标" || filter === "决策" || filter === "项目" ? filter : "项目"
  if (tab === "求职") return <JobsView {...{ matches, rows, all, book, select, edit, idx, save, startAchievement, resumePreview, resumeExport }} filter={filter} />
  if (tab === "目标") return <GoalsView {...{ matches, rows, all, book, select, edit, idx }} filter={filter} />
  if (tab === "决策") return <DecisionsView {...{ matches, rows, all, book, select, edit, idx }} filter={filter} />
  return <ProjectsView {...{ matches, rows, all, book, select, edit, idx }} filter={filter} />
}

export default WorkViews
