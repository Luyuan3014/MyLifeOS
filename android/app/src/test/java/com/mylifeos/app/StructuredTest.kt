package com.mylifeos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class StructuredTest {
    private fun rec(
        uid: String,
        version: Long = 1,
        kind: String,
        body: String,
        links: List<String> = emptyList(),
        state: String = "",
        whenText: String = "",
        created: String = "2026-01-01T10:00:00+08:00",
    ) = ArchiveRecord(uid, version, kind, created, whenText, state, links, body)

    private fun goalBody(title: String = "目标", parent: String = "-") = formatPlanGoalBody(PlanGoalDraft(title))
    private fun projectBody(title: String = "项目", parent: String) = formatPlanProjectBody(PlanProjectDraft(title, parentKey = parent))
    private fun milestoneBody(title: String = "里程碑", parent: String) = formatPlanMilestoneBody(PlanMilestoneDraft(title, conditionText = "达成条件", parentKey = parent))
    private fun actionBody(title: String = "行动") = formatPlanActionBody(PlanActionDraft(title, "下一步"))
    private fun achievementBody(action: String = "整理交付检查清单", result: String = "两组采用，效率提升20%", quant: String = "两组，20%", capability: String = "流程梳理") =
        careerFormatAchievementBody(CareerAchievementDraft(action, result, quant, capability))
    private fun jdBody(title: String = "流程改进专员", requirements: List<String> = listOf("整理交付检查清单"), checks: List<CareerJdCheck> = emptyList()) =
        careerFormatJobJdBody(CareerJobJdDraft(title, requirements, checks))
    private fun resumeBody(sourceKey: String, items: List<CareerResumeItem>) =
        careerFormatResumeBody(CareerResumeDraft("个人简历", "流程改进专员", sourceKey, items))

    @Test
    fun ordinaryRecordsPassStructuredValidationUntouched() {
        validateStructured(Draft("经历", "普通经历"), emptyList())
        validateStructured(Draft("目标", "旧普通目标"), emptyList())
        validateStructured(Draft("目标", actionBody()), emptyList())
        validateStructured(Draft("项目", "旧普通项目"), emptyList())
        validateStructured(Draft("求职", "普通求职记录"), emptyList())
        validateStructured(Draft("人物", "$ACHIEVEMENT_HEADER\n坏内容"), emptyList())
        validateStructured(Draft("项目", "$JOB_JD_HEADER\n坏内容"), emptyList())
        validateStructured(Draft("未知类型", "普通正文"), emptyList())
    }

    @Test
    fun validStructuredDraftsPassAllDeclaredTypes() {
        val exp = rec("1111111111111111", kind = "经历", body = "我编写交付检查清单，推动两组采用，效率提升20%。")
        val person = rec("3333333333333333", kind = "人物", body = "林晓华")
        val judge = rec("bbbbbbbbbbbbbbbb", kind = "判断", body = "流程梳理", links = listOf(exp.key), state = "已确认")
        val goal = rec("7777777777777777", kind = "目标", body = goalBody(), whenText = "2027 年春")
        val project = rec("8888888888888888", kind = "项目", body = projectBody(parent = goal.key), links = listOf(goal.key))
        val milestone = rec("9999999999999999", kind = "项目", body = milestoneBody(parent = project.key), links = listOf(project.key))
        val achievement = rec("4444444444444444", kind = "项目", body = achievementBody(), links = listOf(exp.key, judge.key))
        val jd = rec(
            "5555555555555555",
            kind = "求职",
            body = jdBody(checks = listOf(CareerJdCheck(1, true, listOf(achievement.key)))),
            links = listOf(achievement.key),
        )
        val resume = rec(
            "6666666666666666",
            kind = "求职",
            body = resumeBody(jd.key, listOf(CareerResumeItem("要求", "整理交付检查清单", "备注", true, listOf(exp.key)))),
            links = listOf(exp.key),
        )
        val records = listOf(exp, person, judge, goal, project, milestone, achievement, jd, resume)

        validateStructured(Draft("目标", goalBody("新目标"), whenText = "2027 年春"), records)
        validateStructured(Draft("项目", projectBody("新项目", goal.key), whenText = "", links = listOf(goal.key, exp.key)), records)
        validateStructured(Draft("项目", milestoneBody("新里程碑", project.key), links = listOf(project.key, exp.key)), records)
        validateStructured(Draft("项目", actionBody("新行动"), whenText = "今天", links = listOf(milestone.key, exp.key)), records)
        validateStructured(Draft("项目", achievementBody(), links = listOf(exp.key, judge.key)), records)
        validateStructured(Draft("求职", jdBody(checks = listOf(CareerJdCheck(1, true, listOf(achievement.key)))), links = listOf(achievement.key)), records)
        validateStructured(Draft("求职", resumeBody(jd.key, listOf(CareerResumeItem("要求", "整理交付检查清单", "", true, listOf(exp.key)))), links = listOf(exp.key)), records)
        validateStructured(Draft("目标", goalBody("修订目标"), baseKey = goal.key), records)
        validateStructured(Draft("项目", projectBody("修订项目", goal.key), links = listOf(goal.key), baseKey = project.key), records)
    }

    @Test
    fun planStructuredValidationRejectsWrongKindsFormatsWhenAndParents() {
        val exp = rec("1111111111111111", kind = "经历", body = "经历")
        val goal = rec("7777777777777777", kind = "目标", body = goalBody())
        val project = rec("8888888888888888", kind = "项目", body = projectBody(parent = goal.key), links = listOf(goal.key))
        val milestone = rec("9999999999999999", kind = "项目", body = milestoneBody(parent = project.key), links = listOf(project.key))
        val action = rec("aaaaaaaaaaaaaaaa", kind = "项目", body = actionBody(), links = listOf(milestone.key))
        val achievement = rec("4444444444444444", kind = "项目", body = achievementBody(), links = listOf(exp.key))
        val legacyProject = rec("1212121212121212", kind = "项目", body = "旧普通项目正文")
        val records = listOf(exp, goal, project, milestone, action, achievement, legacyProject)

        assertThrows(IllegalArgumentException::class.java) { validateStructured(Draft("项目", goalBody()), records) }
        assertThrows(IllegalArgumentException::class.java) { validateStructured(Draft("目标", projectBody(parent = goal.key)), records) }
        validateStructured(Draft("求职", actionBody()), records)
        assertThrows(IllegalArgumentException::class.java) { validateStructured(Draft("目标", "$PLAN_GOAL_HEADER\n- 标题：残缺"), records) }
        assertThrows(IllegalArgumentException::class.java) { validateStructured(Draft("目标", goalBody(), whenText = " 2027 年春 "), records) }
        assertThrows(IllegalArgumentException::class.java) { validateStructured(Draft("目标", goalBody(), whenText = "2027\n2028"), records) }
        assertThrows(IllegalArgumentException::class.java) { validateStructured(Draft("目标", goalBody(), whenText = "a".repeat(MAX_PLAN_WHEN_BYTES + 1)), records) }
        assertThrows(IllegalArgumentException::class.java) { validateStructured(Draft("项目", actionBody(), whenText = "今\n天"), records) }
        validateStructured(Draft("项目", actionBody(), whenText = " 前后空格 "), records)
        assertThrows(IllegalArgumentException::class.java) { validateStructured(Draft("目标", goalBody(), state = "已确认"), records) }

        assertThrows(IllegalArgumentException::class.java) { validateStructured(Draft("目标", goalBody(), baseKey = "bad"), records) }
        assertThrows(IllegalArgumentException::class.java) { validateStructured(Draft("目标", goalBody(), links = listOf("bad-key")), records) }
        assertThrows(IllegalArgumentException::class.java) { validateStructured(Draft("目标", goalBody(), links = listOf("edededededededed.1")), records) }

        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("项目", projectBody(parent = goal.key), links = emptyList()), records)
        }
        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("项目", projectBody(parent = exp.key), links = listOf(exp.key)), records)
        }
        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("项目", milestoneBody(parent = goal.key), links = listOf(goal.key)), records)
        }
        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("项目", milestoneBody(parent = milestone.key), links = listOf(milestone.key)), records)
        }
        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("项目", milestoneBody(parent = action.key), links = listOf(action.key)), records)
        }
        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("项目", milestoneBody(parent = achievement.key), links = listOf(achievement.key)), records)
        }
        validateStructured(Draft("项目", milestoneBody(parent = legacyProject.key), links = listOf(legacyProject.key)), records)

        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("项目", milestoneBody(parent = milestone.key), links = listOf(milestone.key), baseKey = milestone.key), records)
        }

        val cycleA = rec("1313131313131313", kind = "项目", body = projectBody("循环A", "1414141414141414.1"))
        val cycleB = rec("1414141414141414", kind = "项目", body = projectBody("循环B", cycleA.key))
        val cycleError = assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("项目", milestoneBody(parent = cycleA.key), links = listOf(cycleA.key)), records + cycleA + cycleB)
        }
        assertTrue(cycleError.message!!.contains("循环"))

        val chain = ArrayList<ArchiveRecord>()
        for (index in 0..128) {
            val uid = index.toString(16).padStart(16, '0')
            val parent = if (index == 0) "-" else chain[index - 1].key
            chain.add(rec(uid, kind = "项目", body = projectBody("链$index", parent)))
        }
        val depthError = assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("项目", milestoneBody(parent = chain.last().key), links = listOf(chain.last().key)), records + chain)
        }
        assertTrue(depthError.message!!.contains("128"))

        val many = (1..257).map { rec(it.toString(16).padStart(16, '0'), kind = "经历", body = "证据$it") }
        val countError = assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("目标", goalBody(), links = many.map { it.key }), records + many)
        }
        assertTrue(countError.message!!.contains("256"))
    }

    @Test
    fun achievementJobAndResumeValidationEnforcesLinksAndTypes() {
        val exp = rec("1111111111111111", kind = "经历", body = "我编写交付检查清单，推动两组采用，效率提升20%。")
        val person = rec("3333333333333333", kind = "人物", body = "林晓华")
        val achievement = rec("4444444444444444", kind = "项目", body = achievementBody(), links = listOf(exp.key))
        val jd = rec("5555555555555555", kind = "求职", body = jdBody(checks = listOf(CareerJdCheck(1, true, listOf(achievement.key)))), links = listOf(achievement.key))
        val records = listOf(exp, person, achievement, jd)

        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("项目", "$ACHIEVEMENT_HEADER\n- 个人行动：做"), records)
        }
        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("项目", achievementBody(), links = listOf("9999999999999999.1")), records)
        }
        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("项目", achievementBody(), links = listOf(exp.key), whenText = "上\n月"), records)
        }
        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("项目", achievementBody(), links = listOf(exp.key), state = "已确认"), records)
        }
        validateStructured(Draft("项目", achievementBody(), links = listOf(exp.key)), records)

        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("求职", "$JOB_JD_HEADER\n- 岗位名称：甲"), records)
        }
        val checkExp = jdBody(checks = listOf(CareerJdCheck(1, true, listOf(exp.key))))
        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("求职", checkExp, links = emptyList()), records)
        }
        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("求职", jdBody(checks = listOf(CareerJdCheck(1, true, listOf(person.key)))), links = listOf(person.key)), records)
        }
        validateStructured(Draft("求职", checkExp, links = listOf(exp.key)), records)
        validateStructured(Draft("求职", jdBody(checks = listOf(CareerJdCheck(1, true, listOf(achievement.key)))), links = listOf(achievement.key)), records)

        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("求职", "$RESUME_HEADER\n坏"), records)
        }
        val validResume = resumeBody(jd.key, listOf(CareerResumeItem("要求", "整理交付检查清单", "备注", true, listOf(exp.key))))
        validateStructured(Draft("求职", validResume, links = listOf(exp.key)), records)
        val badSource = resumeBody(exp.key, listOf(CareerResumeItem("要求", "文字", "", true, listOf(exp.key))))
        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("求职", badSource, links = listOf(exp.key)), records)
        }
        val missingLink = resumeBody(jd.key, listOf(CareerResumeItem("要求", "文字", "", true, listOf(exp.key, achievement.key))))
        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("求职", missingLink, links = listOf(exp.key)), records)
        }
        val personLink = resumeBody(jd.key, listOf(CareerResumeItem("要求", "文字", "", true, listOf(person.key))))
        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("求职", personLink, links = listOf(person.key)), records)
        }
        val ghost = "9999999999999999.1"
        val ghostResume = resumeBody(jd.key, listOf(CareerResumeItem("要求", "文字", "", true, listOf(ghost))))
        assertThrows(IllegalArgumentException::class.java) {
            validateStructured(Draft("求职", ghostResume, links = listOf(ghost)), records)
        }
    }

    @Test
    fun brokenOldStructuredRecordsRemainReadableWithoutCrashingViewsOrPreview() {
        val records = listOf(
            rec("7777777777777777", kind = "目标", body = "$PLAN_GOAL_HEADER\n- 标题：坏"),
            rec("8888888888888888", kind = "项目", body = "$MILESTONE_HEADER\n坏"),
            rec("9999999999999999", kind = "项目", body = "$PLAN_ACTION_HEADER\n坏"),
            rec("4444444444444444", kind = "项目", body = "$ACHIEVEMENT_HEADER\n坏"),
            rec("5555555555555555", kind = "求职", body = "$JOB_JD_HEADER\n- 岗位名称："),
            rec("6666666666666666", kind = "求职", body = "$RESUME_HEADER\n坏"),
        )
        val index = planBuildIndex(records)
        assertEquals(3, index.items.size)
        assertTrue(index.items.all { it.invalidFormat && it.status == "格式无效" })
        assertNull(careerParseAchievementBody(records[3].body))
        assertNull(careerParseJobJdBody(records[4].body))
        assertNull(careerParseResumeBody(records[5].body))
        val achievementView = careerAnalyzeAchievement(records, records[3])
        assertEquals("格式无效", achievementView.status)
        assertFalse(achievementView.ready)
        val evidence = careerResolveJobEvidence(records, records[3].key)
        assertEquals("格式无效", evidence.status)
        assertFalse(evidence.usable)
        val draft = CareerResumeDraft(
            title = "旧档安全预览",
            items = listOf(CareerResumeItem("", "旧档条目", "", true, listOf(records[3].key))),
        )
        val preview = careerPreviewResume(records, draft)
        assertFalse(preview.ready)
        assertEquals("", preview.exportText)
        assertTrue(preview.items.single().reasons.any { it.contains("尚未核对通过") })
    }

    @Test
    fun archiveStoreRunsStructuredValidationBeforePublishing() {
        val fake = ArchiveTestDirectory()
        fake.seedGuide()
        val uids = ArrayDeque(listOf("aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb", "cccccccccccccccc", "dddddddddddddddd"))
        val store = ArchiveStore(fake) { uids.removeFirst() }
        store.open(false)
        val goal = store.save(Draft("目标", goalBody("已存目标"), whenText = "2027 年春")).single()
        val exp = store.save(Draft("经历", "经历原文")).last()
        val badProject = Draft(
            "项目",
            projectBody("错父项目", exp.key),
            links = listOf(exp.key),
        )
        assertThrows(IllegalArgumentException::class.java) { store.save(badProject) }
        assertNull(fake.documentByName("cccccccccccccccc.1.md"))
        val saved = store.save(Draft("项目", projectBody("正确项目", goal.key), links = listOf(goal.key))).last()
        assertEquals("dddddddddddddddd.1", saved.key)
        assertEquals(3, store.open(false).size)
        assertNotNull(fake.documentByName("dddddddddddddddd.1.md"))
    }
}
