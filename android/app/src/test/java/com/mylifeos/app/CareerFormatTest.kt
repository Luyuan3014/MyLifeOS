package com.mylifeos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class CareerFormatTest {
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

    private fun achievementRecord(
        uid: String = "4444444444444444",
        action: String,
        result: String,
        quant: String = "",
        capability: String = "",
        links: List<String> = emptyList(),
    ) = rec(uid, 1, "项目", careerFormatAchievementBody(CareerAchievementDraft(action, result, quant, capability)), links)

    @Test
    fun achievementBodyRoundTripAndStrictFormat() {
        val body = careerFormatAchievementBody(CareerAchievementDraft(" 做 ", " 成 ", " 两组 ", " 推断 "))
        assertEquals(
            "【MyLifeOS 成果整理 v1】\n- 个人行动：做\n- 结果：成\n- 量化依据：两组\n- 能力判断：推断",
            body,
        )
        assertEquals(CareerAchievementDraft("做", "成", "两组", "推断"), careerParseAchievementBody(body))
        assertEquals(CareerAchievementDraft("做", "成", "两组", "推断"), careerParseAchievementBody(body.replace("\n- 结果：", "\n\n- 结果：")))
        assertEquals(CareerAchievementDraft("", "", "", ""), careerParseAchievementBody(careerFormatAchievementBody(CareerAchievementDraft("", ""))))
        assertFalse(careerIsAchievementBody(ACHIEVEMENT_HEADER + "附加"))
        assertTrue(careerIsAchievementBody(ACHIEVEMENT_HEADER))

        assertNull(careerParseAchievementBody("$ACHIEVEMENT_HEADER\n- 个人行动：做\n- 结果：成"))
        assertNull(careerParseAchievementBody("$ACHIEVEMENT_HEADER\n- 结果：成\n- 个人行动：做\n- 量化依据：\n- 能力判断："))
        assertNull(careerParseAchievementBody("$ACHIEVEMENT_HEADER\n- 个人行动：做\n- 结果：成\n- 量化依据：\n- 能力判断：\n多余一行"))
        assertThrows(IllegalArgumentException::class.java) {
            careerFormatAchievementBody(CareerAchievementDraft("做\n两行", "成"))
        }
        assertThrows(IllegalArgumentException::class.java) {
            careerFormatAchievementBody(CareerAchievementDraft("做\u0000", "成"))
        }
        assertThrows(IllegalArgumentException::class.java) {
            careerFormatAchievementBody(CareerAchievementDraft("a".repeat(MAX_ACHIEVEMENT_FIELD_BYTES + 1), "成"))
        }
        assertThrows(IllegalArgumentException::class.java) { careerValidateAchievementBody("坏格式") }
    }

    @Test
    fun achievementAnalysisUsesCurrentEvidenceAndConservativeNumbers() {
        val exp = rec("1111111111111111", kind = "经历", body = "我和同事整理交付检查清单，后来两组采用，效率提升20%，耗时从5小时缩短到3小时。")
        val judge = rec("bbbbbbbbbbbbbbbb", kind = "判断", body = "流程梳理", links = listOf(exp.key), state = "已确认")
        val readyRecord = achievementRecord(
            action = "整理交付检查清单，推动两组采用，效率提升20%",
            result = "耗时从5小时缩短到3小时",
            quant = "两组，20%，5小时，3小时",
            capability = "流程梳理",
            links = listOf(exp.key, judge.key),
        )
        val records = listOf(exp, judge, readyRecord)
        val ready = careerAnalyzeAchievement(records, readyRecord)
        assertTrue(ready.ready)
        assertEquals("已核对", ready.status)
        assertEquals(0, ready.blockingCount)
        assertEquals("原文证据支持", ready.quantOrigin)
        assertEquals("本人已确认（与关联判断一致）", ready.capabilityStatus)
        assertEquals("整理交付检查清单，推动两组采用，效率提升20%；耗时从5小时缩短到3小时", ready.draft)
        assertTrue(ready.unverifiedNumbers.isEmpty())
        assertTrue(ready.evidence[0].usable)
        assertTrue(ready.evidence[1].confirmed)

        val badNumber = achievementRecord(
            uid = "4444444444444445",
            action = "整理交付检查清单",
            result = "两组采用，节省30%",
            quant = "两组",
            links = listOf(exp.key),
        )
        val badView = careerAnalyzeAchievement(records + badNumber, badNumber)
        assertFalse(badView.ready)
        assertEquals("数字待核", badView.status)
        assertEquals(listOf("30%"), badView.unverifiedNumbers)
        assertTrue(badView.questions.any { it.code == "unverified_number" && it.blocking })

        val quantExtra = achievementRecord(
            uid = "4444444444444446",
            action = "整理交付检查清单",
            result = "两组采用",
            quant = "两组，7份",
            links = listOf(exp.key),
        )
        val extraView = careerAnalyzeAchievement(records + quantExtra, quantExtra)
        assertEquals(listOf("7"), extraView.unverifiedNumbers)
        assertTrue(extraView.questions.any { it.code == "quant_extra_number" && it.blocking })
        assertFalse(extraView.ready)

        val expNoDuration = rec("1212121212121212", kind = "经历", body = "效率提升20%，两组采用。")
        val timeClaim = achievementRecord(
            uid = "4444444444444447",
            action = "推动两组采用",
            result = "效率提升20%，节省工时",
            quant = "两组，20%",
            links = listOf(expNoDuration.key),
        )
        val timeView = careerAnalyzeAchievement(listOf(expNoDuration, timeClaim), timeClaim)
        assertTrue(timeView.unverifiedNumbers.isEmpty())
        assertTrue(timeView.questions.any { it.code == "time_basis_missing" && it.blocking })
        assertFalse(timeView.ready)
    }

    @Test
    fun achievementEvidenceStalenessWithdrawalAndJudgmentInferenceAreVisible() {
        val exp1 = rec("1111111111111111", 1, "经历", "两组采用，20%")
        val exp2 = rec("1111111111111111", 2, "经历", "一组试用，20%")
        val judge = rec("bbbbbbbbbbbbbbbb", kind = "判断", body = "流程梳理", links = listOf(exp1.key), state = "已确认")
        val achievement = achievementRecord(
            action = "整理清单",
            result = "两组采用，20%",
            quant = "两组，20%",
            capability = "流程梳理",
            links = listOf(exp1.key, judge.key),
        )
        val staleView = careerAnalyzeAchievement(listOf(exp1, exp2, judge, achievement), achievement)
        assertTrue(staleView.review)
        assertTrue(staleView.stale)
        assertFalse(staleView.ready)
        assertEquals("待复核", staleView.status)
        assertTrue(staleView.evidence[0].stale)

        val withdrawnJudge = rec("bbbbbbbbbbbbbbbb", 2, "判断", "流程梳理", links = listOf(exp1.key), state = "已撤回")
        val withdrawnAch = achievementRecord(
            uid = "4444444444444445",
            action = "整理清单",
            result = "两组采用，20%",
            quant = "两组，20%",
            links = listOf(exp1.key, withdrawnJudge.key),
        )
        val withdrawnView = careerAnalyzeAchievement(listOf(exp1, withdrawnJudge, withdrawnAch), withdrawnAch)
        assertTrue(withdrawnView.withdrawn)
        assertEquals("含已撤回依据", withdrawnView.status)
        assertFalse(withdrawnView.ready)

        val pendingJudge = rec("bbbbbbbbbbbbbbbb", kind = "判断", body = "流程梳理", links = listOf(exp1.key), state = "待确认")
        val inferredAch = achievementRecord(
            uid = "4444444444444446",
            action = "整理清单",
            result = "两组采用，20%",
            quant = "两组，20%",
            capability = "流程梳理",
            links = listOf(exp1.key, pendingJudge.key),
        )
        val inferred = careerAnalyzeAchievement(listOf(exp1, pendingJudge, inferredAch), inferredAch)
        assertEquals("待确认推断（本人填写）", inferred.capabilityStatus)
        assertTrue(inferred.questions.any { it.code == "judgment_unconfirmed" && !it.blocking })
        assertTrue(inferred.questions.any { it.code == "capability_inferred" && !it.blocking })
        assertTrue(inferred.ready)

        val noExp = achievementRecord(
            uid = "4444444444444447",
            action = "整理清单",
            result = "完成",
            quant = "",
            links = listOf(judge.key),
        )
        val noExpView = careerAnalyzeAchievement(listOf(exp1, judge, noExp), noExp)
        assertTrue(noExpView.questions.any { it.code == "evidence_no_experience" && it.blocking })
        assertFalse(noExpView.ready)
        assertEquals("待补充", noExpView.status)

        val invalid = rec("4444444444444448", kind = "项目", body = "$ACHIEVEMENT_HEADER\n坏内容")
        val invalidView = careerAnalyzeAchievement(listOf(invalid), invalid)
        assertEquals("格式无效", invalidView.status)
        assertEquals(1, invalidView.blockingCount)
        assertFalse(invalidView.ready)
    }

    @Test
    fun claimNumberMatchingNormalizesUnitsDecimalsAndChineseNumerals() {
        val exp = rec("1111111111111111", kind = "经历", body = "推动两组采用，覆盖3个小组，服务20名用户，节省2小时。")
        val records = listOf(exp)
        assertTrue(careerCheckClaimNumbers(records, listOf(exp.key), listOf("三组采用，服务20人，节省2小时")).unverifiedNumbers.isEmpty())
        assertTrue(careerCheckClaimNumbers(records, listOf(exp.key), listOf("三组采用")).unverifiedNumbers.isEmpty())
        assertEquals(listOf("四组"), careerCheckClaimNumbers(records, listOf(exp.key), listOf("四组采用")).unverifiedNumbers)
        assertTrue(careerCheckClaimNumbers(records, listOf(exp.key), listOf("服务20人")).unverifiedNumbers.isEmpty())
        val bad = careerCheckClaimNumbers(records, listOf(exp.key), listOf("节省1小时"))
        assertEquals(listOf("1"), bad.unverifiedNumbers)
        assertTrue(bad.effWithoutBasis)
        val timeSave = careerCheckClaimNumbers(records, listOf(exp.key), listOf("节省工时"))
        assertTrue(timeSave.unverifiedNumbers.isEmpty())
        assertFalse(timeSave.effWithoutBasis)

        val noDuration = rec("1212121212121212", kind = "经历", body = "效率提升20%，两组采用。")
        assertTrue(careerCheckClaimNumbers(listOf(noDuration), listOf(noDuration.key), listOf("节省工时")).effWithoutBasis)
        val normalized = rec("1313131313131313", kind = "经历", body = "效率提升1%，耗时1.2小时。")
        assertTrue(careerCheckClaimNumbers(listOf(normalized), listOf(normalized.key), listOf("效率提升1.0%，耗时1.20 小时")).unverifiedNumbers.isEmpty())
        assertTrue(careerCheckClaimNumbers(listOf(normalized), listOf(normalized.key), listOf("耗时1.2工时")).unverifiedNumbers.isEmpty())
        assertTrue(careerCheckClaimNumbers(listOf(normalized), listOf(normalized.key), listOf("第一组")).unverifiedNumbers.isEmpty())
    }

    @Test
    fun recordValidityAndEvidenceResolutionExposeConservativeStatuses() {
        val exp1 = rec("1111111111111111", 1, "经历", "原文旧版")
        val exp2 = rec("1111111111111111", 2, "经历", "原文新版")
        val person = rec("3333333333333333", kind = "人物", body = "林晓华")
        val confirmed = rec("bbbbbbbbbbbbbbb1", kind = "判断", body = "判断", links = listOf(exp2.key), state = "已确认")
        val pending = rec("bbbbbbbbbbbbbbb2", kind = "判断", body = "待确认判断", links = listOf(exp2.key), state = "待确认")
        val withdrawn = rec("bbbbbbbbbbbbbbb3", kind = "判断", body = "撤回判断", links = listOf(exp2.key), state = "已撤回")
        val invalidJudge = rec("cccccccccccccccc", kind = "判断", body = "无经历", links = listOf(person.key), state = "已确认")
        val badStateExp = rec("dddddddddddddddd", kind = "经历", body = "状态不合法", state = "已确认")
        val selfLinkExp = rec("eeeeeeeeeeeeeeee", kind = "经历", body = "自引用", links = listOf("eeeeeeeeeeeeeeee.1"))
        val records = listOf(exp1, exp2, person, confirmed, pending, withdrawn, invalidJudge, badStateExp, selfLinkExp)
        assertTrue(careerRecordValid(exp2, records))
        assertTrue(careerRecordValid(confirmed, records))
        assertFalse(careerRecordValid(invalidJudge, records))
        assertFalse(careerRecordValid(badStateExp, records))
        assertFalse(careerRecordValid(selfLinkExp, records))

        assertEquals("引用格式无效", careerResolveEvidence(records, listOf("bad")).single().status)
        assertEquals("依据缺失", careerResolveEvidence(records, listOf("9999999999999999.1")).single().status)
        assertEquals("非经历依据", careerResolveEvidence(records, listOf(person.key)).single().status)
        val stale = careerResolveEvidence(records, listOf(exp1.key)).single()
        assertEquals("待复核", stale.status)
        assertTrue(stale.stale && stale.review && !stale.usable)
        val current = careerResolveEvidence(records, listOf(exp2.key)).single()
        assertEquals("原文当前版", current.status)
        assertTrue(current.usable && !current.blocking)
        val confirmedEv = careerResolveEvidence(records, listOf(confirmed.key)).single()
        assertEquals("已确认判断", confirmedEv.status)
        assertTrue(confirmedEv.confirmed && !confirmedEv.usable && !confirmedEv.blocking)
        val pendingEv = careerResolveEvidence(records, listOf(pending.key)).single()
        assertEquals("待确认判断", pendingEv.status)
        assertTrue(!pendingEv.blocking && !pendingEv.usable)
        val withdrawnEv = careerResolveEvidence(records, listOf(withdrawn.key)).single()
        assertEquals("已撤回", withdrawnEv.status)
        assertTrue(withdrawnEv.withdrawn && withdrawnEv.blocking)
        assertEquals("记录无效", careerResolveEvidence(records, listOf(invalidJudge.key)).single().status)
    }
}
