package com.mylifeos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class PlanModelTest {
    private fun rec(
        uid: String,
        version: Long = 1,
        kind: String,
        body: String,
        links: List<String> = emptyList(),
        whenText: String = "",
        created: String = "2026-01-01T10:00:00+08:00",
        state: String = "",
    ) = ArchiveRecord(uid, version, kind, created, whenText, state, links, body)

    private fun goalBody(title: String, status: String = "进行中", progress: Int = 0, result: String = "") =
        formatPlanGoalBody(PlanGoalDraft(title, status, progress, "说明", result))

    private fun projectBody(title: String, parent: String, status: String = "进行中", progress: Int = 0) =
        formatPlanProjectBody(PlanProjectDraft(title, status, progress, parent, "", ""))

    private fun milestoneBody(title: String, parent: String, status: String = "进行中", progress: Int = 0, result: String = "") =
        formatPlanMilestoneBody(PlanMilestoneDraft(title, status, progress, "达成条件", result, parent))

    private fun actionBody(focus: String, step: String = "下一步", status: String = "进行中", review: String = "") =
        formatPlanActionBody(PlanActionDraft(focus, step, status, review))

    @Test
    fun buildIndexUsesLatestVersionAndSeparatesLegacyAchievementAndInvalidRecords() {
        val goalUid = "7777777777777777"
        val legacyUid = "1212121212121212"
        val legacyProjectUid = "1313131313131313"
        val achievementUid = "4444444444444444"
        val invalidUid = "1414141414141414"
        val records = listOf(
            rec(goalUid, 1, "目标", goalBody("旧目标"), created = "2026-01-01T00:00:00+08:00"),
            rec(goalUid, 2, "目标", goalBody("新目标", progress = 20), whenText = "2027 年春", created = "2026-01-02T00:00:00+08:00"),
            rec(legacyUid, 1, "目标", "旧普通目标：保持阅读"),
            rec(legacyProjectUid, 1, "项目", "旧普通项目正文", links = listOf("$legacyUid.1")),
            rec(achievementUid, 1, "项目", careerFormatAchievementBody(CareerAchievementDraft("做", "成"))),
            rec(invalidUid, 1, "目标", "$PLAN_GOAL_HEADER\n- 标题：残缺"),
        )
        val index = planBuildIndex(records)
        assertEquals(4, index.items.size)
        assertEquals(6, index.records.size)
        val goal = index.byUid[goalUid]!!
        assertEquals("$goalUid.2", goal.key)
        assertEquals("新目标", goal.title)
        assertEquals(20, goal.progress)
        assertEquals("2027 年春", goal.schedule)
        assertTrue(goal.structured && goal.valid && !goal.legacy)

        val legacy = index.byUid[legacyUid]!!
        assertEquals("普通", legacy.status)
        assertNull(legacy.progress)
        assertTrue(legacy.legacy && legacy.valid)
        assertEquals("$legacyUid.1", index.byUid[legacyProjectUid]!!.parentKey)

        assertNull(index.byUid[achievementUid])
        val invalid = index.byUid[invalidUid]!!
        assertTrue(invalid.invalidFormat)
        assertFalse(invalid.valid)
        assertEquals("格式无效", invalid.status)
    }

    @Test
    fun hierarchyAndActionParentInferenceFollowPreciseLinks() {
        val goal = rec("7777777777777777", kind = "目标", body = goalBody("目标"))
        val project = rec("8888888888888888", kind = "项目", body = projectBody("项目", goal.key), links = listOf(goal.key))
        val milestone = rec("9999999999999999", kind = "项目", body = milestoneBody("里程碑", project.key), links = listOf(project.key))
        val exp = rec("1111111111111111", kind = "经历", body = "经历原文")
        val person = rec("3333333333333333", kind = "人物", body = "林晓华（化名）")
        val actionFirstMilestone = rec("aaaaaaaaaaaaaaaa", kind = "项目", body = actionBody("行动一"), links = listOf(milestone.key, exp.key))
        val actionFallbackMilestone = rec("bbbbbbbbbbbbbbbb", kind = "项目", body = actionBody("行动二"), links = listOf(exp.key, person.key, milestone.key))
        val actionFirstGoal = rec("cccccccccccccccc", kind = "项目", body = actionBody("行动三"), links = listOf(goal.key, project.key))
        val actionFallbackProject = rec("dddddddddddddddd", kind = "项目", body = actionBody("行动四"), links = listOf(exp.key, project.key, goal.key))
        val records = listOf(goal, project, milestone, exp, person, actionFirstMilestone, actionFallbackMilestone, actionFirstGoal, actionFallbackProject)
        val index = planBuildIndex(records)

        assertEquals(listOf(project.uid, actionFirstGoal.uid), index.childrenByUid[goal.uid]!!.map { it.uid }.filter { it in setOf(project.uid, actionFirstGoal.uid) }.distinct())
        assertEquals(setOf(project.uid, actionFirstGoal.uid), index.childrenByUid[goal.uid]!!.map { it.uid }.toSet())
        assertEquals(setOf(milestone.uid, actionFallbackProject.uid), index.childrenByUid[project.uid]!!.map { it.uid }.toSet())
        assertEquals(setOf(actionFirstMilestone.uid, actionFallbackMilestone.uid), index.childrenByUid[milestone.uid]!!.map { it.uid }.toSet())
        assertEquals(milestone.key, index.byUid[actionFirstMilestone.uid]!!.parentKey)
        assertEquals(milestone.key, index.byUid[actionFallbackMilestone.uid]!!.parentKey)
        assertEquals(goal.key, index.byUid[actionFirstGoal.uid]!!.parentKey)
        assertEquals(project.key, index.byUid[actionFallbackProject.uid]!!.parentKey)
        assertTrue(planParentLinkOf(index.byUid[actionFallbackMilestone.uid]!!, index)!!.isStructural)
    }

    @Test
    fun staleParentAndRelatedLinksStayExactAndRequireReview() {
        val goalUid = "7777777777777777"
        val exp = rec("1111111111111111", kind = "经历", body = "经历")
        val goal1 = rec(goalUid, 1, "目标", goalBody("目标旧版"), created = "2026-01-01T00:00:00+08:00")
        val goal2 = rec(goalUid, 2, "目标", goalBody("目标新版"), created = "2026-01-02T00:00:00+08:00")
        val project = rec("8888888888888888", kind = "项目", body = projectBody("项目", goal1.key), links = listOf(goal1.key, exp.key))
        val index = planBuildIndex(listOf(goal1, goal2, project, exp))
        val projectInfo = index.byUid[project.uid]!!
        val parent = planParentLinkOf(projectInfo, index)!!
        assertEquals(goal1.key, parent.key)
        assertEquals(goal2.key, parent.latestKey)
        assertTrue(parent.stale)
        assertFalse(parent.missing)

        val ancestors = planExactAncestorChain(project, index.byKey, index.latestByUid)
        assertEquals(1, ancestors.size)
        assertEquals(goal1.key, ancestors[0].key)
        assertTrue(ancestors[0].stale)

        val related = planRelatedLinksOf(project, index)
        assertEquals(listOf(goal1.key, exp.key), related.map { it.key })
        assertTrue(related[0].isStructural && related[0].stale)
        assertFalse(related[1].isStructural)
        assertEquals(listOf(goal1.key, exp.key), project.links)
    }

    @Test
    fun formLinkOrderAndRelationshipValidationAreStrict() {
        val goal = rec("7777777777777777", kind = "目标", body = goalBody("目标"))
        val project = rec("8888888888888888", kind = "项目", body = projectBody("项目", goal.key), links = listOf(goal.key))
        val milestone = rec("9999999999999999", kind = "项目", body = milestoneBody("里程碑", project.key), links = listOf(project.key))
        val exp = rec("1111111111111111", kind = "经历", body = "经历")
        val person = rec("3333333333333333", kind = "人物", body = "人物")
        val records = listOf(goal, project, milestone, exp, person)
        val byKey = records.associateBy { it.key }

        assertEquals(
            listOf(person.key, exp.key, project.key),
            planMergeSelectedLinksPreserveOrder(listOf(person.key, goal.key, exp.key), listOf(exp.key, person.key, project.key)),
        )

        val milestoneForm = PlanFormValues(
            type = PlanEntryType.MILESTONE,
            title = "新里程碑",
            condition = "达成条件",
            parentKey = project.key,
            linkKeys = listOf(exp.key, project.key, person.key),
        )
        val draft = planBuildDraft(milestoneForm)
        assertEquals(listOf(project.key, exp.key, person.key), draft.links)
        assertEquals("项目", draft.kind)
        assertTrue(draft.body.contains("- 上级：${project.key}"))

        val inferredAction = PlanFormValues(
            type = PlanEntryType.ACTION,
            title = "行动",
            step = "先写两行",
            linkKeys = listOf(exp.key, milestone.key, person.key),
        )
        assertEquals(milestone.key, planPreviewStructuralParentKey(inferredAction, byKey))
        assertEquals(listOf(exp.key, milestone.key, person.key), planBuildDraft(inferredAction).links)
        planValidateFormOrThrow(inferredAction, records)

        assertThrows(IllegalArgumentException::class.java) {
            planValidateFormOrThrow(PlanFormValues(PlanEntryType.PROJECT, title = "错父", parentKey = exp.key), records)
        }
        assertThrows(IllegalArgumentException::class.java) {
            planValidateFormOrThrow(PlanFormValues(PlanEntryType.MILESTONE, title = "错父", condition = "条件", parentKey = goal.key), records)
        }
        assertThrows(IllegalArgumentException::class.java) {
            planValidateFormOrThrow(PlanFormValues(PlanEntryType.ACTION, title = "错父", step = "做", parentKey = exp.key), records)
        }
        assertThrows(IllegalArgumentException::class.java) {
            planValidateFormOrThrow(
                PlanFormValues(PlanEntryType.MILESTONE, title = "自指", condition = "条件", parentKey = milestone.key, baseKey = milestone.key),
                records,
            )
        }
        assertThrows(IllegalArgumentException::class.java) {
            planValidateFormOrThrow(
                PlanFormValues(PlanEntryType.MILESTONE, title = "缺失", condition = "条件", parentKey = project.key, linkKeys = listOf("eeeeeeeeeeeeeeee.1")),
                records,
            )
        }
    }

    @Test
    fun lifecycleAppendsVersionsAndPreservesHistoryFieldsAndLinks() {
        val exp = rec("1111111111111111", kind = "经历", body = "经历")
        val goal = rec("7777777777777777", kind = "目标", body = goalBody("目标"))
        val project = rec("8888888888888888", kind = "项目", body = projectBody("项目", goal.key), links = listOf(goal.key))
        val milestone = rec("9999999999999999", kind = "项目", body = milestoneBody("里程碑", project.key), links = listOf(project.key))
        val action = rec(
            "aaaaaaaaaaaaaaaa",
            kind = "项目",
            body = actionBody("行动", status = "进行中", review = "已有回看"),
            links = listOf(exp.key, milestone.key),
            whenText = "今天",
        )
        val records = listOf(exp, goal, project, milestone, action)

        val complete = planTransitionRecordDraft(action, PlanLifecycleAction.COMPLETE, records)
        assertEquals(action.key, complete.baseKey)
        assertEquals("项目", complete.kind)
        assertEquals("今天", complete.whenText)
        assertEquals(listOf(exp.key, milestone.key), complete.links)
        val completedParsed = parsePlanActionBody(complete.body)!!
        assertEquals("已完成", completedParsed.status)
        assertEquals("已有回看", completedParsed.review)

        val completedAction = action.copy(body = complete.body)
        val reopen = planTransitionRecordDraft(completedAction, PlanLifecycleAction.REOPEN, records)
        val reopenedParsed = parsePlanActionBody(reopen.body)!!
        assertEquals("进行中", reopenedParsed.status)
        assertEquals("已有回看", reopenedParsed.review)
        assertEquals(listOf(exp.key, milestone.key), reopen.links)

        val archive = planTransitionRecordDraft(action, PlanLifecycleAction.ARCHIVE, records)
        assertEquals("已归档", parsePlanActionBody(archive.body)!!.status)
        assertEquals("已有回看", parsePlanActionBody(archive.body)!!.review)
        assertEquals(listOf(exp.key, milestone.key), archive.links)

        val archivedAction = action.copy(body = archive.body)
        val restore = planTransitionRecordDraft(archivedAction, PlanLifecycleAction.RESTORE, records)
        assertEquals("进行中", parsePlanActionBody(restore.body)!!.status)
        assertEquals("已有回看", parsePlanActionBody(restore.body)!!.review)
        assertEquals(listOf(exp.key, milestone.key), restore.links)

        val doneGoal = goal.copy(body = goalBody("目标", "已完成", 100, "实际结果"))
        val reopenedGoal = planTransitionRecordDraft(doneGoal, PlanLifecycleAction.REOPEN, records)
        val reopenedGoalParsed = parsePlanGoalBody(reopenedGoal.body)!!
        assertEquals("进行中", reopenedGoalParsed.status)
        assertEquals(0, reopenedGoalParsed.progress)
        assertEquals("实际结果", reopenedGoalParsed.result)

        val partialGoal = goal.copy(body = goalBody("目标", "已完成", 40, "部分结果"))
        assertEquals(40, parsePlanGoalBody(planTransitionRecordDraft(partialGoal, PlanLifecycleAction.REOPEN, records).body)!!.progress)

        assertThrows(IllegalArgumentException::class.java) {
            planTransitionRecordDraft(milestone, PlanLifecycleAction.COMPLETE, records)
        }
        val doneMilestone = milestone.copy(body = milestoneBody("里程碑", project.key, "已完成", 100, "已完成结果"))
        val reopenedMilestone = planTransitionRecordDraft(doneMilestone, PlanLifecycleAction.REOPEN, records)
        val reopenedMilestoneParsed = parsePlanMilestoneBody(reopenedMilestone.body)!!
        assertEquals(0, reopenedMilestoneParsed.progress)
        assertEquals("已完成结果", reopenedMilestoneParsed.result)

        val legacy = rec("1212121212121212", kind = "目标", body = "旧普通目标")
        val invalid = rec("1414141414141414", kind = "目标", body = "$PLAN_GOAL_HEADER\n- 标题：坏")
        assertThrows(IllegalArgumentException::class.java) {
            planTransitionRecordDraft(legacy, PlanLifecycleAction.ARCHIVE, records + legacy)
        }
        assertThrows(IllegalArgumentException::class.java) {
            planTransitionRecordDraft(invalid, PlanLifecycleAction.ARCHIVE, records + invalid)
        }
        assertEquals(listOf(PlanLifecycleAction.COMPLETE, PlanLifecycleAction.ARCHIVE), planTransitionButtonActions(planClassifyRecord(action, records.associateBy { it.key })!!))
        assertEquals(listOf(PlanLifecycleAction.REOPEN, PlanLifecycleAction.ARCHIVE), planTransitionButtonActions(planClassifyRecord(completedAction, records.associateBy { it.key })!!))
        assertEquals(listOf(PlanLifecycleAction.RESTORE), planTransitionButtonActions(planClassifyRecord(archivedAction, records.associateBy { it.key })!!))
        assertTrue(planTransitionButtonActions(planClassifyRecord(legacy, mapOf(legacy.key to legacy))!!).isEmpty())
    }

    @Test
    fun continueNextStepKeepsLinksAndInfersSameParentWithoutInheritingWhen() {
        val exp = rec("1111111111111111", kind = "经历", body = "经历")
        val milestone = rec("9999999999999999", kind = "项目", body = milestoneBody("里程碑", "-"), links = emptyList())
        val previous = rec("aaaaaaaaaaaaaaaa", kind = "项目", body = actionBody("原行动"), links = listOf(exp.key, milestone.key), whenText = "昨天")
        val byKey = mapOf(exp.key to exp, milestone.key to milestone, previous.key to previous)
        val form = PlanFormValues(
            type = PlanEntryType.ACTION,
            title = "原行动",
            whenText = "",
            step = "新的下一步",
            linkKeys = (previous.links + previous.key).distinct(),
        )
        val draft = planBuildDraft(form)
        assertEquals(listOf(exp.key, milestone.key, previous.key), draft.links)
        assertEquals("", draft.whenText)
        assertNull(draft.baseKey)
        assertEquals(milestone.key, planPreviewStructuralParentKey(form, byKey))
        val parsed = parsePlanActionBody(draft.body)!!
        assertEquals("原行动", parsed.focus)
        assertEquals("新的下一步", parsed.step)
        assertEquals("进行中", parsed.status)
        assertEquals("", parsed.review)
    }

    @Test
    fun brokenOldStructuredBodiesDoNotCrashClassificationOrParsing() {
        val broken = rec("1414141414141414", kind = "项目", body = "$MILESTONE_HEADER\n随便写")
        val info = planClassifyRecord(broken, mapOf(broken.key to broken))!!
        assertTrue(info.invalidFormat)
        assertFalse(info.valid)
        assertNull(parsePlanMilestoneBody(broken.body))
        assertNull(parsePlanGoalBody("【MyLifeOS 规划目标 v1】附加"))
        assertNotNull(planBuildIndex(listOf(broken)))
    }
}
