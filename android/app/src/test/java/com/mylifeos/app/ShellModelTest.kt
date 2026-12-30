package com.mylifeos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ShellModelTest {
    private fun record(
        uid: String,
        version: Long,
        kind: String = "经历",
        created: String = "2026-12-01T10:00:00+08:00",
        whenText: String = "",
        state: String = "",
        links: List<String> = emptyList(),
        body: String = "原文 $uid v$version",
    ): ArchiveRecord = ArchiveRecord(uid, version, kind, created, whenText, state, links, body)

    @Test
    fun currentRecordsKeepsLargestVersionPerUid() {
        val records = listOf(
            record("a", 1),
            record("a", 3, body = "第三版"),
            record("a", 2, body = "第二版"),
            record("b", 1),
        )
        val current = ShellModel.currentRecords(records)
        assertEquals(2, current.size)
        assertEquals(3L, current.first { it.uid == "a" }.version)
        assertEquals("a.3", current.first { it.uid == "a" }.key)
    }

    @Test
    fun filterCurrentFiltersByKindAndAllQueryTokensAndSortsNewestFirst() {
        val records = listOf(
            record("a", 1, kind = "经历", created = "2026-12-01T09:00:00+08:00", body = "写检查清单"),
            record("a", 2, kind = "经历", created = "2026-12-03T09:00:00+08:00", body = "重写检查清单 v2", whenText = "去年"),
            record("b", 1, kind = "项目", created = "2026-12-05T09:00:00+08:00", body = "检查清单项目"),
            record("c", 1, kind = "判断", created = "2026-12-06T09:00:00+08:00", state = "已确认", body = "我擅长流程"),
        )
        val all = ShellModel.filterCurrent(records, "", ShellModel.FILTER_ALL)
        assertEquals(listOf("c.1", "b.1", "a.2"), all.map { it.key })

        val experiences = ShellModel.filterCurrent(records, "", "经历")
        assertEquals(listOf("a.2"), experiences.map { it.key })

        val multiToken = ShellModel.filterCurrent(records, "清单 去年", ShellModel.FILTER_ALL)
        assertEquals(listOf("a.2"), multiToken.map { it.key })

        val byState = ShellModel.filterCurrent(records, "已确认", "判断")
        assertEquals(listOf("c.1"), byState.map { it.key })

        val byKey = ShellModel.filterCurrent(records, "B.1".lowercase(), ShellModel.FILTER_ALL)
        assertEquals(listOf("b.1"), byKey.map { it.key })
    }

    @Test
    fun headingAndSnippetHandlePlainAndStructuredBodies() {
        assertEquals("  第一行原话 ".trim(), ShellModel.headingOf("\n\n  第一行原话 \n第二行"))
        assertEquals("（正文为空）", ShellModel.headingOf(" \n  \n"))
        val long = "长".repeat(90)
        assertEquals(73, ShellModel.headingOf(long, 72).length)
        assertTrue(ShellModel.headingOf(long, 72).endsWith("…"))

        val structured = "【MyLifeOS 今日行动 v1】\n- 重点：给甲发清单\n- 下一步：约评审\n- 状态：进行中\n- 回看："
        assertEquals("给甲发清单", ShellModel.headingOf(structured))
        assertTrue(ShellModel.isStructuredBody(structured))
        assertFalse(ShellModel.isStructuredBody("今天经历\n【MyLifeOS 今日行动 v1】"))
        assertTrue(ShellModel.snippetOf("第一行\n第二行\n第三行").contains("第二行"))
    }

    @Test
    fun linkStatusAndReviewBadgesRespectExactVersionsAndJudgmentStates() {
        val exp1 = record("exp1", 1, kind = "经历", body = "原话 v1")
        val exp2 = record("exp1", 2, kind = "经历", body = "原话 v2")
        val confirmedOld = record(
            "jud1", 1, kind = "判断", state = "已确认", links = listOf("exp1.1"),
            body = "我擅长整理流程",
        )
        val withdrawnOld = record(
            "jud2", 1, kind = "判断", state = "已撤回", links = listOf("exp1.1"),
            body = "以前的看法",
        )
        val records = listOf(exp1, exp2, confirmedOld, withdrawnOld)

        val missing = ShellModel.linkStatusOf("ffff0000eeee0000.9", records)
        assertTrue(missing.isMissing)
        assertFalse(missing.hasNewer)

        val newer = ShellModel.linkStatusOf("exp1.1", records)
        assertFalse(newer.isMissing)
        assertTrue(newer.hasNewer)
        assertEquals("exp1.2", newer.latest?.key)

        assertTrue(ShellModel.needsReview(confirmedOld, records))
        assertFalse(ShellModel.needsReview(withdrawnOld, records))
        assertEquals(listOf("已确认", "待复核"), ShellModel.badgesOf(confirmedOld, records))

        val normalWithOldLink = record("p1", 1, kind = "项目", links = listOf("exp1.1"), body = "项目记录")
        assertFalse(ShellModel.needsReview(normalWithOldLink, records))
        assertTrue(ShellModel.badgesOf(normalWithOldLink, records).contains("关联有新版"))

        assertTrue(ShellModel.judgmentAdvice(confirmedOld, records)!!.contains("待复核"))
        assertTrue(ShellModel.judgmentAdvice(withdrawnOld, records)!!.contains("已撤回"))
    }

    @Test
    fun missingLinkProducesCitationBadgeWithoutJudgmentReview() {
        val judge = record("j9", 1, kind = "判断", state = "待确认", links = listOf("abcdabcdabcdabcd.2"), body = "偏好独立工作")
        assertFalse(ShellModel.needsReview(judge, listOf(judge)))
        assertEquals(listOf("待确认", "引用缺失"), ShellModel.badgesOf(judge, listOf(judge)))
        assertTrue(ShellModel.hasMissingLink(judge, listOf(judge)))
    }

    @Test
    fun backlinksCountOnlyCurrentVersionsPointingToExactKey() {
        val targetOld = record("t", 1, body = "原文旧版")
        val targetNew = record("t", 2, body = "原文新版")
        val judgeCurrent = record("j", 1, kind = "判断", links = listOf("t.1"), body = "引用旧版")
        val judgeRevised = record("j", 2, kind = "判断", links = listOf("t.2"), body = "引用新版")
        val records = listOf(targetOld, targetNew, judgeCurrent, judgeRevised)

        assertEquals(emptyList<String>(), ShellModel.backlinksOf(targetOld, records).map { it.key })
        assertEquals(listOf("j.2"), ShellModel.backlinksOf(targetNew, records).map { it.key })
        val newerJudgeAgain = record("j", 3, kind = "判断", links = listOf("t.1"), body = "又回到旧版")
        assertEquals(listOf("j.3"), ShellModel.backlinksOf(targetOld, records + newerJudgeAgain).map { it.key })
    }

    @Test
    fun linkToggleAndMoveKeepExactOrder() {
        val start = listOf("b.1", "a.2", "c.3")
        assertEquals(listOf("b.1", "a.2", "c.3", "d.4"), ShellModel.toggleLink(start, "d.4"))
        assertEquals(listOf("b.1", "c.3"), ShellModel.toggleLink(start, "a.2"))
        assertEquals(listOf("a.2", "b.1", "c.3"), ShellModel.moveLink(start, 1, -1))
        assertEquals(listOf("b.1", "c.3", "a.2"), ShellModel.moveLink(start, 1, 1))
        assertEquals(start, ShellModel.moveLink(start, 0, -1))
        assertEquals(start, ShellModel.moveLink(start, 99, 1))
    }

    @Test
    fun candidateMatchesExcludeSelfAndUseLatestVersionsInKindOrder() {
        val records = listOf(
            record("exp", 1, kind = "经历", body = "候选甲"),
            record("exp", 2, kind = "经历", body = "候选甲新版"),
            record("proj", 1, kind = "项目", body = "候选乙"),
            record("judge", 1, kind = "判断", body = "候选丙"),
        )
        val matches = ShellModel.candidateMatches(records, "", excludeUid = "exp")
        assertEquals(listOf("proj.1", "judge.1"), matches.map { it.key })
        val allSelf = ShellModel.candidateMatches(records, "", excludeUid = null)
        assertTrue(allSelf.any { it.key == "exp.2" })
        assertFalse(allSelf.any { it.key == "exp.1" })
        assertEquals(listOf("proj.1"), ShellModel.candidateMatches(records, "乙", null).map { it.key })
    }

    @Test
    fun validateEditorCoversCommonAndJudgmentRules() {
        val exp = record("e1", 1, kind = "经历", body = "经历原文")
        val proj = record("p1", 1, kind = "项目", body = "项目正文")
        val records = listOf(exp, proj)

        assertNotNull(ShellModel.validateEditor("经历", "  ", "", "", emptyList(), null, records))
        assertNotNull(ShellModel.validateEditor("经历", "正文", "第一行\n第二行", "", emptyList(), null, records))
        assertNull(ShellModel.validateEditor("经历", "正文", "约 2015 年", "", emptyList(), null, records))
        assertNull(ShellModel.validateEditor("决策", "选择A", "", "", listOf("e1.1"), null, records))
        assertNotNull(ShellModel.validateEditor("其他类型", "正文", "", "", emptyList(), null, records))
        assertNotNull(ShellModel.validateEditor("经历", "正文", "", "已确认", emptyList(), null, records))
        assertNotNull(ShellModel.validateEditor("经历", "正文", "", "", listOf("ffff0000eeee0000.1"), null, records))

        assertNotNull(ShellModel.validateEditor("判断", "判断内容", "", "", emptyList(), null, records))
        assertNotNull(ShellModel.validateEditor("判断", "判断内容", "", "待确认", listOf("p1.1"), null, records))
        assertNotNull(ShellModel.validateEditor("判断", "判断内容", "", "随便", listOf("e1.1"), null, records))
        assertNull(ShellModel.validateEditor("判断", "判断内容", "", "待确认", listOf("e1.1"), null, records))

        assertNotNull(ShellModel.validateEditor("经历", "修订正文", "", "", listOf("e1.1"), "e1.1", records))
        assertNull(ShellModel.validateEditor("经历", "修订正文", "", "", listOf("p1.1"), "e1.1", records))
    }

    @Test
    fun editorKindSwitchAndRevisionPreserveRequiredFields() {
        val source = record("u1", 3, kind = "判断", whenText = "去年", state = "已撤回", links = listOf("e1.1"), body = "判断原话")
        val revise = ShellModel.reviseEditor(source)
        assertEquals("u1.3", revise.baseKey)
        assertEquals("u1.3", revise.returnKey)
        assertEquals("已撤回", revise.state)
        assertEquals(listOf("e1.1"), revise.links)
        assertEquals("判断原话", revise.body)

        val draft = ShellModel.draftFromRecord(source)
        assertEquals("u1.3", draft.baseKey)
        assertEquals("去年", draft.whenText)

        val switched = ShellModel.editorWithKind(ShellModel.newEditor("经历"), "判断")
        assertEquals("判断", switched.kind)
        assertEquals("待确认", switched.state)
        assertEquals("", ShellModel.editorWithKind(switched, "项目").state)
        val revision = ShellModel.editorWithKind(revise, "项目")
        assertEquals("判断", revision.kind)
        assertNull(revision.baseKey.takeIf { it == "项目" })
    }

    @Test
    fun exportFileNameSanitizesAndFallsBack() {
        assertEquals("本月简历.txt", ShellModel.defaultExportFileName("# 本月简历\n正文"))
        assertEquals("a b c.txt", ShellModel.defaultExportFileName("a/b:c.txt"))
        assertEquals("MyLifeOS简历.txt", ShellModel.defaultExportFileName("\n  \n"))
        assertEquals("MyLifeOS简历.txt", ShellModel.defaultExportFileName(".."))
        assertEquals("title.txt", ShellModel.defaultExportFileName("title.txt\nsecond"))
        val longName = ShellModel.defaultExportFileName("长".repeat(80))
        assertTrue(longName.endsWith(".txt"))
        assertTrue(longName.length <= 52)
    }

    @Test
    fun labelsAndNewVersionKeyWork() {
        assertEquals("我的档案", ShellModel.shortFolderLabel("content://com.android.externalstorage.documents/tree/primary%3A我的档案"))
        assertEquals("My Archive", ShellModel.shortFolderLabel("content://com.android.externalstorage.documents/tree/primary%3AMy%20Archive"))
        assertEquals("2026-12-03", ShellModel.shortCreated("2026-12-03T12:00:00+08:00"))
        assertEquals("时间未知", ShellModel.shortCreated(""))
        val before = listOf(record("a", 1))
        val after = listOf(record("a", 1), record("a", 2))
        assertEquals("a.2", ShellModel.newVersionKey(before, after))
        assertNull(ShellModel.newVersionKey(before, before))
    }

    @Test
    fun exportTargetAllowsOnlyNamedTargetsWithKnownZeroSize() {
        assertNull(ShellModel.exportTargetError(ShellExportTargetInfo("简历.txt", 0L)))
        val unknownSize = ShellModel.exportTargetError(ShellExportTargetInfo("简历.txt", null))
        assertTrue(unknownSize!!.contains("无法确认"))
        assertNotNull(ShellModel.exportTargetError(ShellExportTargetInfo("简历.txt", -1L)))
        assertTrue(ShellModel.exportTargetError(ShellExportTargetInfo("简历.txt", 1L))!!.contains("已有内容"))
    }

    @Test
    fun exportTargetRefusesArchiveReservedAndUnnamedFiles() {
        for (name in listOf("档案格式.md", " 档案格式.md ", "0123456789abcdef.1.md", "0123456789ABCDEF.23.md")) {
            val error = ShellModel.exportTargetError(ShellExportTargetInfo(name, 0L))
            assertTrue(error!!.contains("保留文件名"))
        }
        assertTrue(ShellModel.exportTargetError(ShellExportTargetInfo(null, 0L))!!.contains("文件名"))
        assertTrue(ShellModel.exportTargetError(ShellExportTargetInfo("  ", 0L))!!.contains("文件名"))

        for (name in listOf("简历.txt", "档案格式.md.txt", "0123456789abcdef.1.md.txt")) {
            assertNull(ShellModel.exportTargetError(ShellExportTargetInfo(name, 0L)))
        }
        assertTrue(ShellModel.isReservedArchiveName("0123456789abcdef.001.md"))
        assertTrue(ShellModel.isReservedArchiveName("0123456789abcdef.0.md"))
        assertFalse(ShellModel.isReservedArchiveName("0123456789abcdef.1.md.txt"))
    }

    @Test
    fun saveCompletionRoutingNeverClobbersNewerDrafts() {
        assertEquals(
            ShellSaveOutcomeAction.GO_HOME,
            ShellModel.saveCompletionAction(stillOnOrigin = true, externalPage = true, onEditor = false),
        )
        assertEquals(
            ShellSaveOutcomeAction.GO_HOME,
            ShellModel.saveCompletionAction(stillOnOrigin = true, externalPage = false, onEditor = true),
        )
        assertEquals(
            ShellSaveOutcomeAction.STAY_EXTERNAL,
            ShellModel.saveCompletionAction(stillOnOrigin = false, externalPage = true, onEditor = false),
        )
        assertEquals(
            ShellSaveOutcomeAction.STAY_EDITOR,
            ShellModel.saveCompletionAction(stillOnOrigin = false, externalPage = false, onEditor = true),
        )
        assertEquals(
            ShellSaveOutcomeAction.REFRESH_CURRENT,
            ShellModel.saveCompletionAction(stillOnOrigin = false, externalPage = false, onEditor = false),
        )
    }
}
