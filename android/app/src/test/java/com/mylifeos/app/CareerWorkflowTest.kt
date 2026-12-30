package com.mylifeos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class CareerWorkflowTest {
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

    private fun achievement(
        uid: String,
        action: String,
        result: String,
        quant: String = "",
        capability: String = "",
        links: List<String> = emptyList(),
    ) = rec(uid, 1, "项目", careerFormatAchievementBody(CareerAchievementDraft(action, result, quant, capability)), links)

    @Test
    fun jobJdRoundTripAndStrictFormat() {
        val a1 = "4444444444444444.1"
        val e1 = "1111111111111111.1"
        val draft = CareerJobJdDraft(
            title = "流程改进专员（虚构）",
            requirements = listOf("梳理跨团队|流程：落地", "用数据定位交付瓶颈"),
            checks = listOf(
                CareerJdCheck(1, true, listOf(a1, e1, a1)),
                CareerJdCheck(2, false, listOf(e1)),
            ),
        )
        val body = careerFormatJobJdBody(draft)
        val expected = "$JOB_JD_HEADER\n- 岗位名称：流程改进专员（虚构）\n- 要求：梳理跨团队|流程：落地\n- 要求：用数据定位交付瓶颈\n- 核对：1|已确认|$a1 $e1\n- 核对：2|待核实|$e1"
        assertEquals(expected, body)
        val parsed = careerParseJobJdBody(body)!!
        assertEquals("流程改进专员（虚构）", parsed.title)
        assertEquals(listOf("梳理跨团队|流程：落地", "用数据定位交付瓶颈"), parsed.requirements)
        assertEquals(listOf(a1, e1), careerJdCheckAt(parsed, 1).keys)
        assertTrue(careerJdCheckAt(parsed, 1).reviewed)
        assertFalse(careerJdCheckAt(parsed, 2).reviewed)
        assertFalse(careerJdCheckAt(parsed, 3).reviewed)
        assertTrue(careerJdCheckAt(parsed, 3).keys.isEmpty())
        assertEquals(body, careerFormatJobJdBody(parsed))
        assertEquals(parsed, careerParseJobJdBody(body.replace("\n", "\r\n") + "\n\n"))
        assertFalse(careerIsJobJdBody(JOB_JD_HEADER + "附加"))

        val badBodies = listOf(
            "$JOB_JD_HEADER\n- 岗位名称：甲\n- 核对：1|已确认|-\n- 要求：做事",
            "$JOB_JD_HEADER\n- 岗位名称：甲\n- 要求：做事\n- 核对：1|已确认",
            "$JOB_JD_HEADER\n- 岗位名称：甲\n- 要求：做事\n- 核对：0|已确认|-",
            "$JOB_JD_HEADER\n- 岗位名称：甲\n- 要求：做事\n- 核对：2|已确认|-",
            "$JOB_JD_HEADER\n- 岗位名称：甲\n- 要求：做事\n- 核对：01|已确认|-",
            "$JOB_JD_HEADER\n- 岗位名称：甲\n- 要求：做事\n- 核对：1|已确认|-\n- 核对：1|待核实|-",
            "$JOB_JD_HEADER\n- 岗位名称：甲\n- 要求：做事\n- 核对：1|待确认|-",
            "$JOB_JD_HEADER\n- 岗位名称：甲\n- 要求：做事\n- 核对：1|已确认|badkey",
            "$JOB_JD_HEADER\n- 岗位名称：甲\n- 要求：做事\n- 核对：1|已确认|",
            "$JOB_JD_HEADER\n- 岗位名称：甲\n- 要求：",
        )
        badBodies.forEach { assertNull(it, careerParseJobJdBody(it)) }
        assertThrows(IllegalArgumentException::class.java) { careerFormatJobJdBody(CareerJobJdDraft("甲", emptyList())) }
        assertThrows(IllegalArgumentException::class.java) { careerFormatJobJdBody(CareerJobJdDraft("甲", List(65) { "要求$it" })) }
        assertThrows(IllegalArgumentException::class.java) { careerFormatJobJdBody(CareerJobJdDraft("甲\n乙", listOf("做事"))) }
        assertThrows(IllegalArgumentException::class.java) { careerFormatJobJdBody(CareerJobJdDraft("甲", listOf("做事"), listOf(CareerJdCheck(2, true)))) }
        assertThrows(IllegalArgumentException::class.java) { careerFormatJobJdBody(CareerJobJdDraft("甲", listOf("做事"), listOf(CareerJdCheck(1, false, listOf("bad"))))) }
    }

    @Test
    fun jobJdEvidenceValidationAndTextDecomposition() {
        val exp = rec("1111111111111111", kind = "经历", body = "经历")
        val ach = achievement("4444444444444444", "做", "成", links = listOf(exp.key))
        val person = rec("3333333333333333", kind = "人物", body = "林晓华")
        val records = listOf(exp, ach, person)
        val okExp = careerFormatJobJdBody(CareerJobJdDraft("岗位", listOf("要求"), listOf(CareerJdCheck(1, true, listOf(exp.key)))))
        careerValidateJobJdBody(okExp, listOf(exp.key), records)
        val okAch = careerFormatJobJdBody(CareerJobJdDraft("岗位", listOf("要求"), listOf(CareerJdCheck(1, true, listOf(ach.key)))))
        careerValidateJobJdBody(okAch, listOf(ach.key), records)

        val personCheck = careerFormatJobJdBody(CareerJobJdDraft("岗位", listOf("要求"), listOf(CareerJdCheck(1, true, listOf(person.key)))))
        assertThrows(IllegalArgumentException::class.java) { careerValidateJobJdBody(personCheck, listOf(person.key), records) }
        assertThrows(IllegalArgumentException::class.java) { careerValidateJobJdBody(okExp, emptyList(), records) }
        val ghost = "9999999999999999.1"
        val ghostCheck = careerFormatJobJdBody(CareerJobJdDraft("岗位", listOf("要求"), listOf(CareerJdCheck(1, true, listOf(ghost)))))
        assertThrows(IllegalArgumentException::class.java) { careerValidateJobJdBody(ghostCheck, listOf(ghost), records) }
        assertThrows(IllegalArgumentException::class.java) { careerValidateJobJdBody(okExp, List(257) { exp.key }, records) }

        val raw = "岗位职责：\n1. 梳理交付流程\n- 梳理交付流程\n• 用数据定位瓶颈\n任职要求：\n要求：C\n"
        assertEquals(listOf("梳理交付流程", "用数据定位瓶颈", "C"), careerDecomposeJdText(raw))
        assertEquals(64, careerDecomposeJdText((1..70).joinToString("\n") { "要求条目$it" }).size)
        assertEquals(65, careerDecomposeJdTextEntries((1..70).joinToString("\n") { "要求条目$it" }, 65).size)

        val old = CareerJobJdDraft(
            "岗位",
            listOf("A", "B"),
            listOf(CareerJdCheck(1, true, listOf(exp.key)), CareerJdCheck(2, false, listOf(ach.key))),
        )
        val remapped = careerRemapChecks(old, listOf("B", "A", "C"))
        assertEquals(listOf(1, 2), remapped.map { it.reqIndex })
        assertFalse(remapped[0].reviewed)
        assertEquals(listOf(ach.key), remapped[0].keys)
        assertTrue(remapped[1].reviewed)
        assertEquals(listOf(exp.key), remapped[1].keys)
        val reset = careerSetRequirementKeys(old, 1, emptyList())
        assertFalse(careerJdCheckAt(reset, 1).reviewed)
        assertFalse(careerSetRequirementReviewed(reset, 1, true).let { careerJdCheckAt(it, 1).reviewed })
        assertTrue(careerSetRequirementReviewed(old, 1, true).let { careerJdCheckAt(it, 1).reviewed })
    }

    @Test
    fun jobRequirementStatusesAreConservative() {
        val exp = rec("1111111111111111", kind = "经历", body = "我负责梳理交付流程并推动两组采用。")
        val staleOld = rec("2222222222222222", 1, "经历", "旧版：我写了交付清单", created = "2026-01-01T00:00:00+08:00")
        val staleNew = rec("2222222222222222", 2, "经历", "新版：只做内部试用", created = "2026-01-02T00:00:00+08:00")
        val readyAch = achievement("4444444444444444", "整理交付检查清单", "两组采用", "两组", links = listOf(exp.key))
        val badAch = achievement("4444444444444445", "整理清单", "三组采用", "三组", links = listOf(exp.key))
        val person = rec("3333333333333333", kind = "人物", body = "林晓华")
        val records = listOf(exp, staleOld, staleNew, readyAch, badAch, person)
        val jd = CareerJobJdDraft(
            "流程改进专员",
            listOf("交付流程", "交付清单", "交付清单", "旧版流程", "整理成果", "三组采用", "人物"),
            listOf(
                CareerJdCheck(1, true, emptyList()),
                CareerJdCheck(2, false, listOf(exp.key)),
                CareerJdCheck(3, true, listOf(exp.key)),
                CareerJdCheck(4, true, listOf(staleOld.key)),
                CareerJdCheck(5, true, listOf(readyAch.key)),
                CareerJdCheck(6, true, listOf(badAch.key)),
                CareerJdCheck(7, true, listOf(person.key)),
            ),
        )
        val matches = careerMatchJobRequirements(records, jd)
        assertEquals(7, matches.size)
        assertEquals("缺少证据", matches[0].status)
        assertTrue(matches[0].questions.isNotEmpty())
        assertEquals("待核实", matches[1].status)
        assertEquals("已支持", matches[2].status)
        assertEquals("待核实", matches[3].status)
        assertTrue(matches[3].linkedEvidence.single().stale)
        assertTrue(matches[3].statusReasons.any { it.contains("旧版") })
        assertEquals("已支持", matches[4].status)
        assertEquals("待核实", matches[5].status)
        assertEquals(listOf("三组"), matches[5].linkedEvidence.single().achievement!!.unverifiedNumbers)
        assertEquals("待核实", matches[6].status)
        assertEquals("不支持此类依据", matches[6].linkedEvidence.single().status)

        val flowMatch = careerMatchRequirementAt(records, jd, 0)
        assertTrue(flowMatch.candidates.any { it.key == exp.key && it.kind == "经历" && it.usable })
        assertEquals("依据缺失", careerResolveJobEvidence(records, "9999999999999999.1").status)
        assertTrue(careerResolveJobEvidence(records, readyAch.key).usable)
        assertFalse(careerResolveJobEvidence(records, badAch.key).usable)
        val staleAch = readyAch.copy(uid = "4444444444444446", version = 1, created = "2026-01-01T00:00:00+08:00")
        val newerAch = readyAch.copy(uid = staleAch.uid, version = 2, created = "2026-01-02T00:00:00+08:00")
        assertEquals("待复核", careerResolveJobEvidence(records + staleAch + newerAch, staleAch.key).status)
        val invalidExp = rec("1212121212121212", kind = "经历", body = "状态非法", state = "已确认")
        assertEquals("记录无效", careerResolveJobEvidence(records + invalidExp, invalidExp.key).status)
    }

    @Test
    fun resumeBodyRoundTripAndValidationLimits() {
        val jd = rec("5555555555555555", kind = "求职", body = careerFormatJobJdBody(CareerJobJdDraft("岗位", listOf("要求"))))
        val exp = rec("1111111111111111", kind = "经历", body = "经历")
        val ach = achievement("4444444444444444", "做", "成", links = listOf(exp.key))
        val person = rec("3333333333333333", kind = "人物", body = "人物")
        val records = listOf(jd, exp, ach, person)
        val draft = CareerResumeDraft(
            title = "虚构简历\n标题",
            targetTitle = "流程\n专员",
            sourceKey = jd.key,
            items = listOf(
                CareerResumeItem("要求A", "条目一\n正文", "私人\n备注", true, listOf(exp.key, ach.key, exp.key)),
                CareerResumeItem("", "", "", false, emptyList()),
            ),
        )
        val body = careerFormatResumeBody(draft)
        val expected = "$RESUME_HEADER\n- 简历标题：虚构简历 标题\n- 目标岗位：流程 专员\n- 来源岗位：${jd.key}\n- 要求：要求A\n- 条目：条目一 正文\n- 备注：私人 备注\n- 核对：已核对\n- 依据：${exp.key} ${ach.key}\n- 要求：\n- 条目：\n- 备注：\n- 核对：未核对\n- 依据：-"
        assertEquals(expected, body)
        val parsed = careerParseResumeBody(body)!!
        assertEquals("虚构简历 标题", parsed.title)
        assertEquals("流程 专员", parsed.targetTitle)
        assertEquals(listOf(exp.key, ach.key), parsed.items[0].links)
        assertTrue(parsed.items[0].confirmed)
        assertFalse(parsed.items[1].confirmed)
        assertEquals(body, careerFormatResumeBody(parsed))
        assertEquals(parsed, careerParseResumeBody(body.replace("\n", "\r\n") + "\n\n"))
        assertFalse(careerIsResumeBody(RESUME_HEADER + "附加"))

        val bad = listOf(
            "$RESUME_HEADER\n- 简历标题：\n- 目标岗位：\n- 来源岗位：\n- 要求：\n- 条目：\n- 备注：\n- 核对：未核对\n- 依据：-",
            "$RESUME_HEADER\n- 简历标题：简历\n- 目标岗位：\n- 来源岗位：bad\n- 要求：\n- 条目：\n- 备注：\n- 核对：未核对\n- 依据：-",
            "$RESUME_HEADER\n- 简历标题：简历\n- 目标岗位：\n- 来源岗位：\n- 要求：\n- 条目：\n- 备注：\n- 核对：待核对\n- 依据：-",
            "$RESUME_HEADER\n- 简历标题：简历\n- 目标岗位：\n- 来源岗位：\n- 要求：\n- 条目：\n- 备注：\n- 核对：未核对\n- 依据：bad",
            "$RESUME_HEADER\n- 简历标题：简历\n- 目标岗位：\n- 来源岗位：\n- 要求：\n- 条目：\n- 备注：\n- 核对：未核对\n- 依据：- \n多余",
        )
        bad.forEach { assertNull(it, careerParseResumeBody(it)) }
        assertThrows(IllegalArgumentException::class.java) { careerFormatResumeBody(draft.copy(title = "a".repeat(MAX_RESUME_TITLE_BYTES + 1))) }
        assertThrows(IllegalArgumentException::class.java) { careerFormatResumeBody(draft.copy(targetTitle = "a".repeat(MAX_RESUME_TARGET_BYTES + 1))) }
        assertThrows(IllegalArgumentException::class.java) { careerFormatResumeBody(draft.copy(items = emptyList())) }
        assertThrows(IllegalArgumentException::class.java) { careerFormatResumeBody(draft.copy(items = List(129) { CareerResumeItem() })) }
        assertThrows(IllegalArgumentException::class.java) { careerFormatResumeBody(draft.copy(items = listOf(CareerResumeItem(text = "a".repeat(MAX_RESUME_TEXT_BYTES + 1))))) }
        assertThrows(IllegalArgumentException::class.java) { careerFormatResumeBody(draft.copy(items = listOf(CareerResumeItem(note = "a".repeat(MAX_RESUME_NOTE_BYTES + 1))))) }
        val manyKeys = (1..257).map { String.format("%016x", it) + ".1" }
        assertThrows(IllegalArgumentException::class.java) { careerFormatResumeBody(draft.copy(items = listOf(CareerResumeItem(links = manyKeys)))) }

        val links = listOf(exp.key, ach.key)
        careerValidateResumeBody(body, links, records)
        assertThrows(IllegalArgumentException::class.java) { careerValidateResumeBody(body, listOf(exp.key), records) }
        val personBody = careerFormatResumeBody(draft.copy(items = listOf(CareerResumeItem(text = "文字", links = listOf(person.key)))))
        assertThrows(IllegalArgumentException::class.java) { careerValidateResumeBody(personBody, listOf(person.key), records) }
        val badSource = careerFormatResumeBody(draft.copy(sourceKey = exp.key, items = listOf(CareerResumeItem(text = "文字", links = listOf(exp.key)))))
        assertThrows(IllegalArgumentException::class.java) { careerValidateResumeBody(badSource, listOf(exp.key), records) }
        val ghostSource = careerFormatResumeBody(draft.copy(sourceKey = "9999999999999999.1", items = listOf(CareerResumeItem(text = "文字", links = listOf(exp.key)))))
        assertThrows(IllegalArgumentException::class.java) { careerValidateResumeBody(ghostSource, listOf(exp.key), records) }
    }

    private fun resumeFixture(): Pair<List<ArchiveRecord>, CareerResumeDraft> {
        val person = rec("3333333333333333", kind = "人物", body = "林晓华（化名）")
        val exp = rec(
            "1111111111111111",
            kind = "经历",
            body = "我编写交付检查清单，推动两组采用，效率提升20%，耗时5小时缩短到3小时。SECRET_RAW_TOKEN_9988（私人备注：仅本人可看）",
            links = listOf(person.key),
        )
        val expOld = rec("2222222222222222", 1, "经历", "旧版：一组试用", created = "2026-01-01T00:00:00+08:00")
        val expNew = rec("2222222222222222", 2, "经历", "新版：两组采用", created = "2026-01-02T00:00:00+08:00")
        val achReady = achievement("4444444444444444", "整理交付检查清单", "推动两组采用，效率提升20%", "两组，20%", links = listOf(exp.key))
        val achBad = achievement("4444444444444445", "整理清单", "三组采用", "三组", links = listOf(exp.key))
        val job = rec("5555555555555555", kind = "求职", body = "岗位：流程改进专员")
        val records = listOf(person, exp, expOld, expNew, achReady, achBad, job)
        val draft = CareerResumeDraft(
            title = "个人简历",
            targetTitle = "流程专员",
            sourceKey = job.key,
            items = listOf(
                CareerResumeItem("要求提示不应导出", "编写交付检查清单，推动两组采用，效率提升20%", "私人备注不要导出", true, listOf(exp.key, achReady.key)),
                CareerResumeItem("", "推动两组采用", "", false, listOf(exp.key)),
                CareerResumeItem("", "节省30%工时", "", true, listOf(exp.key)),
                CareerResumeItem("", "推动两组采用", "", true, listOf(expOld.key)),
                CareerResumeItem("", "与林晓华协作，推动两组采用", "", true, listOf(exp.key)),
                CareerResumeItem("", "内部备注：推动两组采用", "", true, listOf(exp.key)),
                CareerResumeItem("", "详见 C:\\Users\\me\\resume.md 与 ${exp.uid}", "", true, listOf(exp.key)),
                CareerResumeItem("", "三组采用", "", true, listOf(achBad.key)),
                CareerResumeItem("", "推动两组采用", "", true, emptyList()),
            ),
        )
        return records to draft
    }

    @Test
    fun resumePreviewExportsOnlyFullyCheckedSupportedAndSafeItems() {
        val (records, draft) = resumeFixture()
        val preview = careerPreviewResume(records, draft)
        assertEquals(9, preview.itemCount)
        assertEquals(1, preview.exportableCount)
        assertEquals(8, preview.excludedCount)
        assertTrue(preview.ready)
        assertTrue(preview.headerIssues.isEmpty())
        assertTrue(preview.items[0].exportable)
        assertFalse(preview.items[1].exportable)
        assertTrue(preview.items[1].reasons.any { it.contains("尚未核对") })
        assertEquals(listOf("30%"), preview.items[2].unverifiedNumbers)
        assertTrue(preview.items[3].evidence.single().stale)
        assertTrue(preview.items[4].reasons.any { it.contains("林晓华") })
        assertTrue(preview.items[5].reasons.any { it.contains("私人/内部备注") })
        assertTrue(preview.items[6].reasons.any { it.contains("路径") || it.contains("编号") })
        assertTrue(preview.items[7].reasons.any { it.contains("尚未核对通过") })
        assertTrue(preview.items[8].reasons.any { it.contains("未关联") })
        val expectedText = "个人简历\n\n- 编写交付检查清单，推动两组采用，效率提升20%\n"
        assertEquals(expectedText, preview.exportText)
        assertFalse(preview.exportText.contains("SECRET_RAW_TOKEN_9988"))
        assertFalse(preview.exportText.contains("林晓华"))
        assertFalse(preview.exportText.contains("私人备注"))
        assertFalse(preview.exportText.contains("要求提示"))
        assertFalse(preview.exportText.contains("流程专员"))
        assertFalse(preview.exportText.contains("5555555555555555.1"))
        assertFalse(preview.exportText.contains("30%"))
        assertFalse(preview.exportText.contains("三组采用"))

        assertFalse(careerCanExportResume(preview, fresh = false, privacyAck = true))
        assertFalse(careerCanExportResume(preview, fresh = true, privacyAck = false))
        assertFalse(careerCanExportResume(preview, fresh = true, privacyAck = true, busy = true))
        assertTrue(careerCanExportResume(preview, fresh = true, privacyAck = true))

        val allRejected = careerPreviewResume(records, draft.copy(items = draft.items.drop(1)))
        assertFalse(allRejected.ready)
        assertEquals("", allRejected.exportText)
        val badTitle = careerPreviewResume(records, draft.copy(title = "林晓华简历"))
        assertFalse(badTitle.ready)
        assertEquals("", badTitle.exportText)
        assertTrue(badTitle.headerIssues.isNotEmpty())
        val pathTitle = careerPreviewResume(records, draft.copy(title = "C:\\Users\\me\\resume"))
        assertFalse(pathTitle.ready)
        assertEquals("", pathTitle.exportText)
        val emptyTitle = careerPreviewResume(records, draft.copy(title = ""))
        assertFalse(emptyTitle.ready)
        assertEquals("", emptyTitle.exportText)
    }

    @Test
    fun resumeSeedFromMatchNeverCopiesRawOrPrivateTextAndStaysUnconfirmed() {
        val (records, _) = resumeFixture()
        val exp = records.first { it.uid == "1111111111111111" }
        val ach = records.first { it.uid == "4444444444444444" }
        val jd = CareerJobJdDraft(
            "流程改进专员",
            listOf("整理交付检查清单", "数据看板"),
            listOf(CareerJdCheck(1, true, listOf(ach.key)), CareerJdCheck(2, false, emptyList())),
        )
        val jdKey = "5555555555555555.1"
        val seed = careerBuildResumeSeedFromMatch(jdKey, jd, records)
        assertEquals("个人简历（应聘：流程改进专员）", seed.title)
        assertEquals("流程改进专员", seed.targetTitle)
        assertEquals(jdKey, seed.sourceKey)
        assertEquals(2, seed.items.size)
        assertEquals("整理交付检查清单；推动两组采用，效率提升20%", seed.items[0].text)
        assertFalse(seed.items[0].text.contains("SECRET_RAW_TOKEN_9988"))
        assertFalse(seed.items[0].text.contains("林晓华"))
        assertFalse(seed.items[0].confirmed)
        assertEquals(listOf(ach.key, exp.key), seed.items[0].links)
        assertEquals("", seed.items[1].text)
        assertTrue(seed.items[1].links.isEmpty())
        assertFalse(seed.items[1].confirmed)

        val beforeConfirm = careerPreviewResume(records, seed)
        assertFalse(beforeConfirm.ready)
        assertEquals("", beforeConfirm.exportText)
        assertTrue(beforeConfirm.items[0].reasons.any { it.contains("尚未核对") })
        val confirmed = seed.copy(items = seed.items.mapIndexed { i, item -> if (i == 0) item.copy(confirmed = true) else item })
        val afterConfirm = careerPreviewResume(records, confirmed)
        assertTrue(afterConfirm.ready)
        assertEquals(1, afterConfirm.exportableCount)
        assertEquals(1, afterConfirm.excludedCount)
        assertEquals("个人简历（应聘：流程改进专员）\n\n- 整理交付检查清单；推动两组采用，效率提升20%\n", afterConfirm.exportText)
        assertFalse(afterConfirm.exportText.contains("SECRET_RAW_TOKEN_9988"))
    }

    @Test
    fun privacyScannerDetectsNamesPrivateWordsInternalIdsAndPaths() {
        val exp = rec("1111111111111111", kind = "经历", body = "原文")
        val text = "林晓华 私人备注 【MyLifeOS 简历草稿 v1】 ${exp.key} C:\\Users\\me\\a.txt 附件/秘密.txt /secret/archive"
        val issues = careerScanResumePrivacy(text, listOf("林晓华"), listOf("/secret/archive"), listOf(exp.key))
        assertTrue(issues.any { it.contains("第三人身份") })
        assertTrue(issues.any { it.contains("私人/内部备注") })
        assertTrue(issues.any { it.contains("内部格式标记") })
        assertTrue(issues.any { it.contains("内部记录版本编号") || it.contains("内部关联编号") })
        assertTrue(issues.any { it.contains("反斜杠") || it.contains("盘符路径") })
        assertTrue(issues.any { it.contains("相对路径") || it.contains("附件路径") })
        assertTrue(issues.any { it.contains("本机目录路径") })
        assertTrue(careerScanResumePrivacy("推动两组采用，效率提升20%", listOf("林晓华")).isEmpty())
        assertTrue(careerScanResumePrivacy("", listOf("林晓华")).isEmpty())
        assertNull(careerParseResumeBody("$RESUME_HEADER\n旧档格式坏"))
    }
}
