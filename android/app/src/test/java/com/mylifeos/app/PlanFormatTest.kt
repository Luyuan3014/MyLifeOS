package com.mylifeos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class PlanFormatTest {
    @Test
    fun planBodiesRoundTripWithExactCanonicalFormat() {
        val goal = PlanGoalDraft("换到更适合的方向", "进行中", 25, "为什么想变", "更稳定")
        val goalBody = formatPlanGoalBody(goal)
        assertEquals(
            "【MyLifeOS 规划目标 v1】\n- 标题：换到更适合的方向\n- 状态：进行中\n- 进度：25\n- 说明：为什么想变\n- 结果：更稳定",
            goalBody,
        )
        assertEquals(goal, parsePlanGoalBody(goalBody))
        assertEquals(goal, parsePlanGoalBody(goalBody.replace("\n", "\r\n")))
        assertEquals(goal, parsePlanGoalBody(goalBody + "\n\n"))
        assertNull(parsePlanGoalBody(goalBody + "\n额外说明"))
        assertNull(parsePlanGoalBody(goalBody.replace("- 标题：换到更适合的方向", "- 标题： 换到更适合的方向")))

        val project = PlanProjectDraft("求职准备项目", "进行中", 10, "1111111111111111.1", "分三步", "")
        val projectBody = formatPlanProjectBody(project)
        assertTrue(projectBody.contains("- 上级：1111111111111111.1"))
        assertEquals(project, parsePlanProjectBody(projectBody))
        assertEquals("1111111111111111.1", planParentOfBody(projectBody))

        val milestone = PlanMilestoneDraft("完成第一轮投递", "已完成", 100, "投出 5 份定制简历并登记反馈", "已投出 5 份", "2222222222222222.1")
        val milestoneBody = formatPlanMilestoneBody(milestone)
        assertEquals(milestone, parsePlanMilestoneBody(milestoneBody))
        assertEquals("2222222222222222.1", planParentOfBody(milestoneBody))

        val action = PlanActionDraft("改第一条经历", "打开文档写两行", "已归档", "暂缓")
        val actionBody = formatPlanActionBody(action)
        assertEquals(action, parsePlanActionBody(actionBody))
        assertEquals("", planParentOfBody(actionBody))
    }

    @Test
    fun planMarkersRequireExactFirstLineAndStrictFields() {
        assertTrue(isPlanGoalBody(PLAN_GOAL_HEADER))
        assertTrue(isPlanGoalBody("$PLAN_GOAL_HEADER\n"))
        assertFalse(isPlanGoalBody(PLAN_GOAL_HEADER + "附加文字"))
        assertFalse(isPlanGoalBody("说明\n$PLAN_GOAL_HEADER"))

        val baseGoal = formatPlanGoalBody(PlanGoalDraft("甲", "进行中", 0, "", ""))
        assertNull(parsePlanGoalBody(baseGoal.replace("- 进度：0", "- 进度：00")))
        assertNull(parsePlanGoalBody(baseGoal.replace("- 进度：0", "- 进度：101")))
        assertNull(parsePlanGoalBody(baseGoal.replace("- 进度：0", "- 进度：-1")))
        assertNull(parsePlanGoalBody(baseGoal.replace("- 状态：进行中", "- 状态：待确认")))
        assertNull(parsePlanGoalBody(baseGoal.replace("- 说明：", "- 说明： 有空格")))
        assertNull(parsePlanGoalBody(baseGoal.replace("- 说明：\n", "")))

        val project = formatPlanProjectBody(PlanProjectDraft("甲", "进行中", 0, "1111111111111111.1", "", ""))
        assertNull(parsePlanProjectBody(project.replace("1111111111111111.1", "bad-key")))
        assertNull(parsePlanProjectBody(project.replace("1111111111111111.1", "AAAAAAAAAAAAAAAA.1")))
        assertNull(parsePlanProjectBody(project.replace("1111111111111111.1", "1111111111111111.0")))

        val milestone = formatPlanMilestoneBody(PlanMilestoneDraft("甲", "进行中", 0, "可核对条件", "", "-"))
        assertNull(parsePlanMilestoneBody(milestone.replace("- 达成条件：可核对条件", "- 达成条件：")))
        val doneEmpty = milestone.replace("- 状态：进行中", "- 状态：已完成").replace("- 进度：0", "- 进度：100")
        assertNull(parsePlanMilestoneBody(doneEmpty))
        assertThrows(IllegalArgumentException::class.java) {
            formatPlanMilestoneBody(PlanMilestoneDraft("甲", "已完成", 100, "条件", "", "-"))
        }

        val action = formatPlanActionBody(PlanActionDraft("甲", "乙", "进行中", ""))
        assertNull(parsePlanActionBody(action.replace("- 下一步：乙", "- 下一步：")))
        assertNull(parsePlanActionBody(action.replace("- 状态：进行中", "- 状态：待确认")))
        assertNull(parsePlanActionBody(action + "\n说明"))
        assertThrows(IllegalArgumentException::class.java) {
            formatPlanActionBody(PlanActionDraft("甲", "乙", "进行中", "回看\n多行"))
        }
    }

    @Test
    fun planFieldsEnforceByteLimitsAndWhenRules() {
        val maxTitle = "a".repeat(MAX_PLAN_TITLE_BYTES)
        assertEquals(maxTitle, parsePlanGoalBody(formatPlanGoalBody(PlanGoalDraft(maxTitle)))!!.title)
        assertThrows(IllegalArgumentException::class.java) {
            formatPlanGoalBody(PlanGoalDraft("a".repeat(MAX_PLAN_TITLE_BYTES + 1)))
        }
        assertThrows(IllegalArgumentException::class.java) {
            formatPlanGoalBody(PlanGoalDraft("标题\u0000"))
        }
        val maxNote = "a".repeat(MAX_PLAN_FIELD_BYTES)
        assertEquals(maxNote, parsePlanGoalBody(formatPlanGoalBody(PlanGoalDraft("标题", note = maxNote)))!!.note)
        assertThrows(IllegalArgumentException::class.java) {
            formatPlanGoalBody(PlanGoalDraft("标题", note = "a".repeat(MAX_PLAN_FIELD_BYTES + 1)))
        }

        validatePlanWhen("")
        validatePlanWhen("2027 年春季")
        assertThrows(IllegalArgumentException::class.java) { validatePlanWhen(" 前后空格") }
        assertThrows(IllegalArgumentException::class.java) { validatePlanWhen("2027\n2028") }
        assertThrows(IllegalArgumentException::class.java) { validatePlanWhen("a".repeat(MAX_PLAN_WHEN_BYTES + 1)) }
    }

    @Test
    fun formatTrimsDraftValuesButParserStaysCanonical() {
        val body = formatPlanGoalBody(PlanGoalDraft("  标题  ", "进行中", 0, "  说明  ", "  结果  "))
        assertEquals("【MyLifeOS 规划目标 v1】\n- 标题：标题\n- 状态：进行中\n- 进度：0\n- 说明：说明\n- 结果：结果", body)
        assertNotNull(parsePlanGoalBody(body))
        val bodyWithSpace = body.replace("- 标题：标题", "- 标题： 标题 ")
        assertNull(parsePlanGoalBody(bodyWithSpace))
    }
}
