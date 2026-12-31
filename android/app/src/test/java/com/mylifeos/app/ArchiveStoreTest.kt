package com.mylifeos.app

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ArchiveStoreTest {
    @Test
    fun openNeedsExplicitCreationAndWritesNormalizedGuideAsset() {
        val fake = ArchiveTestDirectory()
        val store = ArchiveStore(fake, uidGenerator("0123456789abcdef"))

        expectThrows(NeedsCreation::class.java) { store.open(false) }
        assertEquals(0, fake.nodeCount())

        fake.guideAsset = "# MyLifeOS 档案 · 第 1 版\r\n\r\n说明\r\n".toByteArray(Charsets.UTF_8)
        assertTrue(store.open(true).isEmpty())
        assertEquals(
            "# MyLifeOS 档案 · 第 1 版\n\n说明\n",
            fake.bytesOf(ArchiveCodec.GUIDE_NAME)!!.toString(Charsets.UTF_8),
        )
        assertEquals(1, fake.nodeCount())
        assertTrue(fake.documents().none { it.name.contains(".tmp-") })
        assertTrue(ArchiveStore(fake).open(false).isEmpty())
    }

    @Test
    fun creationIsRejectedForNonEmptyFolderOrInvalidTemplate() {
        val nonEmpty = ArchiveTestDirectory()
        nonEmpty.seedBytes("已有文档", "保持原样".toByteArray(Charsets.UTF_8))
        expectFailure(IllegalStateException::class.java, "未找到兼容的档案说明") {
            ArchiveStore(nonEmpty).open(true)
        }
        assertEquals(1, nonEmpty.nodeCount())
        assertNull(nonEmpty.documentByName(ArchiveCodec.GUIDE_NAME))
        assertEquals("保持原样", nonEmpty.bytesOf("已有文档")!!.toString(Charsets.UTF_8))

        val hiddenNonEmpty = ArchiveTestDirectory()
        hiddenNonEmpty.seedBytes(".隐藏文件", "隐藏".toByteArray(Charsets.UTF_8))
        expectFailure(IllegalStateException::class.java, "未找到兼容的档案说明") {
            ArchiveStore(hiddenNonEmpty).open(true)
        }
        assertEquals(1, hiddenNonEmpty.nodeCount())
        assertNull(hiddenNonEmpty.documentByName(ArchiveCodec.GUIDE_NAME))

        val badTemplate = ArchiveTestDirectory()
        badTemplate.guideAsset = "# 错误模板\r\n说明\r\n".toByteArray(Charsets.UTF_8)
        expectFailure(IllegalArgumentException::class.java, "档案格式说明无效") {
            ArchiveStore(badTemplate).open(true)
        }
        assertEquals(0, badTemplate.nodeCount())

        val badUtf8 = ArchiveTestDirectory()
        badUtf8.guideAsset = byteArrayOf(0xC3.toByte(), 0x28)
        expectFailure(IllegalArgumentException::class.java, "不是有效 UTF-8") {
            ArchiveStore(badUtf8).open(true)
        }
        assertEquals(0, badUtf8.nodeCount())

        val missingAsset = ArchiveTestDirectory()
        missingAsset.guideAssetError = "未找到档案格式说明。"
        expectFailure(IllegalStateException::class.java, "未找到档案格式说明") {
            ArchiveStore(missingAsset).open(true)
        }
        assertEquals(0, missingAsset.nodeCount())
    }

    @Test
    fun existingGuideMustBeV1LfUtf8AndRegularFile() {
        val crlfGuide = ArchiveTestDirectory()
        crlfGuide.seedGuide(text = "# MyLifeOS 档案 · 第 1 版\r\n\r\n旧说明\r\n")
        expectFailure(IllegalStateException::class.java, "未找到兼容的档案说明") {
            ArchiveStore(crlfGuide).open(false)
        }

        val wrongGuide = ArchiveTestDirectory()
        wrongGuide.seedGuide(text = "# 错误模板\n说明\n")
        expectFailure(IllegalStateException::class.java, "未找到兼容的档案说明") {
            ArchiveStore(wrongGuide).open(false)
        }

        val badUtf8 = ArchiveTestDirectory()
        badUtf8.seedBytes(ArchiveCodec.GUIDE_NAME, byteArrayOf(0xC3.toByte(), 0x28))
        expectFailure(IllegalArgumentException::class.java, "格式有误") {
            ArchiveStore(badUtf8).open(false)
        }

        val directoryGuide = ArchiveTestDirectory()
        directoryGuide.seedBytes(ArchiveCodec.GUIDE_NAME, ByteArray(0), isDirectory = true)
        expectFailure(IllegalStateException::class.java, "拒绝读取链接或非普通文件") {
            ArchiveStore(directoryGuide).open(false)
        }
    }

    @Test
    fun saveWritesDesktopCompatibleV1AndReopenReturnsAllRecords() {
        val fake = ArchiveTestDirectory()
        fake.seedGuide()
        val store = ArchiveStore(
            fake,
            uidGenerator("0123456789abcdef", "1111111111111111", "2222222222222222"),
        )
        assertTrue(store.open(false).isEmpty())

        val event = store.save(Draft("经历", "虚构的交付清单被两个组采用", "约 2025 年")).last()
        assertEquals("0123456789abcdef.1", event.key)
        assertEquals("2025-01-02T03:04:05+00:00", event.created)
        val expectedEventFile = "# 经历\n\n" +
            "- 记录时间：2025-01-02T03:04:05+00:00\n" +
            "- 发生时间：约 2025 年\n" +
            "- 判断状态：\n" +
            "- 关联：\n\n" +
            "---\n虚构的交付清单被两个组采用"
        assertEquals(
            expectedEventFile,
            fake.bytesOf("0123456789abcdef.1.md")!!.toString(Charsets.UTF_8),
        )

        val person = store.save(Draft("人物", "虚构人物")).last()
        assertEquals("1111111111111111", person.uid)
        val claim = store.save(
            Draft("判断", "擅长梳理流程", state = "已确认", links = listOf(event.key)),
        ).last()
        assertEquals("2222222222222222", claim.uid)
        assertTrue(fake.bytesOf("2222222222222222.1.md")!!.toString(Charsets.UTF_8).contains(
            "- 关联：[0123456789abcdef.1](0123456789abcdef.1.md)",
        ))

        val reopened = ArchiveStore(fake).open(false)
        assertEquals(listOf(event, person, claim), reopened)
        assertTrue(fake.documents().none { it.name.contains(".tmp-") })
        assertEquals(4, fake.nodeCount())
    }

    @Test
    fun revisionAppendsVersionAndRejectsStaleBaseAndCrLfReloadNormalizes() {
        val fake = ArchiveTestDirectory()
        fake.seedGuide()
        val first = ArchiveStore(fake, uidGenerator("aaaaaaaaaaaaaaaa"))
        first.open(false)
        val v1 = first.save(Draft("经历", "原始虚构版本")).single()
        val staleWindow = ArchiveStore(fake)
        staleWindow.open(false)

        val v2 = first.save(Draft("经历", "修订虚构版本", baseKey = v1.key)).last()
        assertEquals(2, v2.version)
        assertEquals("aaaaaaaaaaaaaaaa.2", v2.key)
        val v1Disk = fake.bytesOf("aaaaaaaaaaaaaaaa.1.md")!!
        val v2Disk = fake.bytesOf("aaaaaaaaaaaaaaaa.2.md")!!

        expectFailure(IllegalArgumentException::class.java, "只能修订同类型的最新版本") {
            staleWindow.save(Draft("经历", "来自过期窗口的修改", baseKey = v1.key))
        }
        expectFailure(IllegalArgumentException::class.java, "只能修订同类型的最新版本") {
            first.save(Draft("人物", "切换类型", baseKey = v2.key))
        }
        assertEquals(3, fake.nodeCount())
        assertArrayEquals(v1Disk, fake.bytesOf("aaaaaaaaaaaaaaaa.1.md"))
        assertArrayEquals(v2Disk, fake.bytesOf("aaaaaaaaaaaaaaaa.2.md"))

        val v3 = first.save(Draft("经历", "第一行\r\n第二行\r第三行\n结束", baseKey = v2.key)).last()
        assertEquals("第一行\r\n第二行\r第三行\n结束", v3.body)
        val v3Disk = fake.bytesOf("aaaaaaaaaaaaaaaa.3.md")!!
        assertTrue(v3Disk.toString(Charsets.UTF_8).endsWith("---\n第一行\r\n第二行\r第三行\n结束"))
        assertArrayEquals(v1Disk, fake.bytesOf("aaaaaaaaaaaaaaaa.1.md"))
        assertArrayEquals(v2Disk, fake.bytesOf("aaaaaaaaaaaaaaaa.2.md"))

        val reopened = ArchiveStore(fake).open(false)
        assertEquals(3, reopened.size)
        assertEquals("第一行\n第二行\n第三行\n结束", reopened.last().body)
        assertArrayEquals(v3Disk, fake.bytesOf("aaaaaaaaaaaaaaaa.3.md"))
    }

    @Test
    fun recordValidationAndJudgmentRulesPreventAnyWrite() {
        val fake = ArchiveTestDirectory()
        fake.seedGuide()
        val store = ArchiveStore(
            fake,
            uidGenerator("aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb", "cccccccccccccccc"),
        )
        store.open(false)

        expectFailure(IllegalArgumentException::class.java, "请选择有效类型并填写正文") {
            store.save(Draft("经历", "　"))
        }
        expectFailure(IllegalArgumentException::class.java, "请选择有效类型并填写正文") {
            store.save(Draft("未知", "虚构正文"))
        }
        expectFailure(IllegalArgumentException::class.java, "发生时间只允许一行") {
            store.save(Draft("经历", "虚构正文", whenText = "第一行\n第二行"))
        }
        expectFailure(IllegalArgumentException::class.java, "只有判断需要确认状态") {
            store.save(Draft("经历", "虚构正文", state = "已确认"))
        }
        expectFailure(IllegalArgumentException::class.java, "不存在的记录或自身") {
            store.save(Draft("经历", "虚构正文", links = listOf("../../outside")))
        }
        assertEquals(1, fake.nodeCount())

        val event = store.save(Draft("经历", "虚构经历")).single()
        val person = store.save(Draft("人物", "虚构人物")).last()
        val beforeJudgment = fake.nodeCount()
        expectFailure(IllegalArgumentException::class.java, "判断需要确认状态和至少一条经历作为依据") {
            store.save(Draft("判断", "虚构判断", state = "已确认", links = listOf(person.key)))
        }
        expectFailure(IllegalArgumentException::class.java, "判断需要确认状态和至少一条经历作为依据") {
            store.save(Draft("判断", "虚构判断", state = "已确认"))
        }
        assertEquals(beforeJudgment, fake.nodeCount())

        val claim = store.save(
            Draft("判断", "虚构判断", state = "已确认", links = listOf(event.key)),
        ).last()
        assertEquals("判断", claim.kind)
        val beforeSelfLink = fake.nodeCount()
        expectFailure(IllegalArgumentException::class.java, "不存在的记录或自身") {
            store.save(Draft("经历", "自引用修订", links = listOf(event.key), baseKey = event.key))
        }
        assertEquals(beforeSelfLink, fake.nodeCount())
    }

    @Test
    fun structuredValidationRunsBeforePublish() {
        val fake = ArchiveTestDirectory()
        fake.seedGuide()
        val store = ArchiveStore(fake, uidGenerator("aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"))
        store.open(false)

        val invalid = Draft("目标", "【MyLifeOS 规划目标 v1】\n- 标题：")
        expectFailure(IllegalArgumentException::class.java) { store.save(invalid) }
        assertEquals(1, fake.nodeCount())
        assertEquals(0, fake.createCalls)

        val validBody = "【MyLifeOS 规划目标 v1】\n" +
            "- 标题：虚构规划目标\n" +
            "- 状态：进行中\n" +
            "- 进度：0\n" +
            "- 说明：\n" +
            "- 结果："
        val saved = store.save(Draft("目标", validBody, whenText = "2027 年春")).single()
        assertEquals("目标", saved.kind)
        assertEquals("2027 年春", saved.whenText)
        assertEquals(2, fake.nodeCount())
    }

    @Test
    fun recordLimitFileSizeOverflowAndMaxVersionAreRejectedBeforeWrite() {
        val full = ArchiveTestDirectory()
        full.seedGuide()
        for (version in 1L..ArchiveCodec.MAX_RECORDS.toLong()) {
            full.seedRecord("0000000000000000", version, body = "虚构")
        }
        val fullStore = ArchiveStore(full, uidGenerator("1111111111111111"))
        assertEquals(ArchiveCodec.MAX_RECORDS, fullStore.open(false).size)
        expectFailure(IllegalArgumentException::class.java, "上限") {
            fullStore.save(Draft("经历", "不应写入"))
        }
        assertEquals(ArchiveCodec.MAX_RECORDS + 1, full.nodeCount())
        assertEquals(0, full.createCalls)

        val oversized = ArchiveTestDirectory()
        oversized.seedGuide()
        oversized.seedRecord("aaaaaaaaaaaaaaaa", 1)
        oversized.reportedSizeOverride = "aaaaaaaaaaaaaaaa.1.md" to (ArchiveCodec.MAX_FILE_BYTES.toLong() + 1L)
        val oversizedStore = ArchiveStore(oversized, uidGenerator("bbbbbbbbbbbbbbbb"))
        expectFailure(IllegalArgumentException::class.java, "档案文件过大") { oversizedStore.open(false) }
        expectFailure(IllegalArgumentException::class.java, "档案文件过大") {
            oversizedStore.save(Draft("经历", "不应写入"))
        }
        assertEquals(2, oversized.nodeCount())

        val overflow = ArchiveTestDirectory()
        overflow.seedGuide()
        overflow.seedBytes("0123456789abcdef.9223372036854775808.md", "内容".toByteArray(Charsets.UTF_8))
        val overflowStore = ArchiveStore(overflow, uidGenerator("bbbbbbbbbbbbbbbb"))
        expectFailure(IllegalArgumentException::class.java, "版本号超出支持范围") { overflowStore.open(false) }
        expectFailure(IllegalArgumentException::class.java, "版本号超出支持范围") {
            overflowStore.save(Draft("经历", "不应写入"))
        }
        assertEquals(2, overflow.nodeCount())

        val maxVersion = ArchiveTestDirectory()
        maxVersion.seedGuide()
        val top = maxVersion.seedRecord("0123456789abcdef", Long.MAX_VALUE)
        val maxStore = ArchiveStore(maxVersion, uidGenerator("bbbbbbbbbbbbbbbb"))
        maxStore.open(false)
        expectFailure(IllegalArgumentException::class.java, "版本号超出范围") {
            maxStore.save(Draft("经历", "不应写入", baseKey = "0123456789abcdef.${Long.MAX_VALUE}"))
        }
        assertEquals(2, maxVersion.nodeCount())
        assertNotNull(maxVersion.documentByName(top.name))
    }

    @Test
    fun openNormalizesCrLfWithoutChangingDiskAndRejectsBadRecordData() {
        val uid = "0123456789abcdef"
        val rawRecord = ArchiveRecord(
            uid = uid,
            version = 1,
            kind = "经历",
            created = "2025-01-02T03:04:05+00:00",
            whenText = "",
            state = "",
            links = emptyList(),
            body = "第一行\r\n第二行\r第三行\n结束",
        )
        val rawBytes = ArchiveCodec.markdown(rawRecord).toByteArray(Charsets.UTF_8)
        val crlf = ArchiveTestDirectory()
        crlf.seedGuide()
        crlf.seedBytes("$uid.1.md", rawBytes)
        val store = ArchiveStore(crlf, uidGenerator("bbbbbbbbbbbbbbbb"))
        val loaded = store.open(false)
        assertEquals("第一行\n第二行\n第三行\n结束", loaded.single().body)
        assertArrayEquals(rawBytes, crlf.bytesOf("$uid.1.md"))
        val revised = store.save(Draft("经历", "修订正文", baseKey = rawRecord.key)).last()
        assertEquals(2, revised.version)
        assertArrayEquals(rawBytes, crlf.bytesOf("$uid.1.md"))

        val damaged = ArchiveTestDirectory()
        damaged.seedGuide()
        damaged.seedBytes("$uid.1.md", "损坏的标题".toByteArray(Charsets.UTF_8))
        expectFailure(IllegalArgumentException::class.java, "格式有误") { ArchiveStore(damaged).open(false) }

        val missingLink = ArchiveTestDirectory()
        missingLink.seedGuide()
        missingLink.seedRecord(uid, 1, links = listOf("ffffffffffffffff.1"))
        expectFailure(IllegalArgumentException::class.java, "不存在的记录或自身") {
            ArchiveStore(missingLink).open(false)
        }

        val badJudgment = ArchiveTestDirectory()
        badJudgment.seedGuide()
        badJudgment.seedRecord("2222222222222222", 1, kind = "判断", state = "已确认")
        expectFailure(IllegalArgumentException::class.java, "判断需要确认状态和至少一条经历作为依据") {
            ArchiveStore(badJudgment).open(false)
        }

        val directoryRecord = ArchiveTestDirectory()
        directoryRecord.seedGuide()
        directoryRecord.seedBytes("$uid.1.md", ByteArray(0), isDirectory = true)
        expectFailure(IllegalArgumentException::class.java, "拒绝读取链接或非普通文件") {
            ArchiveStore(directoryRecord).open(false)
        }

        val mixed = ArchiveTestDirectory()
        mixed.seedGuide()
        mixed.seedBytes("说明.txt", "忽略".toByteArray(Charsets.UTF_8))
        mixed.seedBytes("ABCDEF0123456789.1.md", "忽略".toByteArray(Charsets.UTF_8))
        mixed.seedBytes(".0123456789abcdef.1.md.tmp-0123456789abcdef", "忽略".toByteArray(Charsets.UTF_8))
        mixed.seedBytes("附件", ByteArray(0), isDirectory = true)
        mixed.seedRecord(uid, 1, body = "有效虚构记录")
        assertEquals(1, ArchiveStore(mixed).open(false).size)
    }

    @Test
    fun publishRejectsAutoRenameNullReturnLeakWriteFailureAndCorruptReadback() {
        val autoCreate = ArchiveTestDirectory()
        autoCreate.seedGuide()
        val autoCreateStore = ArchiveStore(autoCreate, uidGenerator("aaaaaaaaaaaaaaaa"))
        autoCreateStore.open(false)
        autoCreate.createAutoRenameSuffix = " (1)"
        expectFailure(IllegalStateException::class.java, "改变了临时文件名") {
            autoCreateStore.save(Draft("经历", "虚构正文"))
        }
        assertEquals(2, autoCreate.nodeCount())
        assertNull(autoCreate.documentByName("aaaaaaaaaaaaaaaa.1.md"))
        assertEquals(0, autoCreate.deleteCalls)

        val nullCreate = ArchiveTestDirectory()
        nullCreate.seedGuide()
        val nullCreateStore = ArchiveStore(nullCreate, uidGenerator("aaaaaaaaaaaaaaaa"))
        nullCreateStore.open(false)
        nullCreate.createReturnsNull = true
        expectFailure(IllegalStateException::class.java, "未创建临时文件") {
            nullCreateStore.save(Draft("经历", "虚构正文"))
        }
        assertEquals(1, nullCreate.nodeCount())

        val createThrows = ArchiveTestDirectory()
        createThrows.seedGuide()
        val createThrowsStore = ArchiveStore(createThrows, uidGenerator("aaaaaaaaaaaaaaaa"))
        createThrowsStore.open(false)
        createThrows.createThrowMessage = "新建档案文件失败。"
        expectFailure(IllegalStateException::class.java, "未创建临时文件") {
            createThrowsStore.save(Draft("经历", "虚构正文"))
        }
        assertEquals(1, createThrows.nodeCount())
        assertEquals(1, createThrows.deleteCalls)
        assertTrue(createThrows.documents().none { it.name.contains(".tmp-") })

        val leakedCreate = ArchiveTestDirectory()
        leakedCreate.seedGuide()
        val leakedStore = ArchiveStore(leakedCreate, uidGenerator("aaaaaaaaaaaaaaaa"))
        leakedStore.open(false)
        leakedCreate.createReturnsNull = true
        leakedCreate.createLeaksWhenNull = true
        expectFailure(IllegalStateException::class.java, "未创建临时文件") {
            leakedStore.save(Draft("经历", "虚构正文"))
        }
        assertEquals(1, leakedCreate.nodeCount())
        assertTrue(leakedCreate.documents().none { it.name.contains(".tmp-") })

        val writeFailure = ArchiveTestDirectory()
        writeFailure.seedGuide()
        val writeFailureStore = ArchiveStore(writeFailure, uidGenerator("aaaaaaaaaaaaaaaa"))
        writeFailureStore.open(false)
        writeFailure.writeError = "写入档案文件失败。"
        expectFailure(IllegalStateException::class.java, "写入档案文件失败") {
            writeFailureStore.save(Draft("经历", "虚构正文"))
        }
        assertEquals(1, writeFailure.nodeCount())

        val corruptWrite = ArchiveTestDirectory()
        corruptWrite.seedGuide()
        val corruptWriteStore = ArchiveStore(corruptWrite, uidGenerator("aaaaaaaaaaaaaaaa"))
        corruptWriteStore.open(false)
        corruptWrite.writeCorrupts = true
        expectFailure(IllegalStateException::class.java, "临时文件写入校验不一致") {
            corruptWriteStore.save(Draft("经历", "虚构正文"))
        }
        assertEquals(1, corruptWrite.nodeCount())

        val autoRename = ArchiveTestDirectory()
        autoRename.seedGuide()
        val autoRenameStore = ArchiveStore(autoRename, uidGenerator("aaaaaaaaaaaaaaaa"))
        autoRenameStore.open(false)
        autoRename.renameMode = ArchiveTestDirectory.RenameMode.AUTO_RENAME
        expectFailure(IllegalStateException::class.java, "自动改名") {
            autoRenameStore.save(Draft("经历", "虚构正文"))
        }
        assertEquals(2, autoRename.nodeCount())
        assertNull(autoRename.documentByName("aaaaaaaaaaaaaaaa.1.md"))
        assertNotNull(autoRename.documentByName("aaaaaaaaaaaaaaaa.1.md (1)"))
        assertEquals(0, autoRename.deleteCalls)

        val nullUnchanged = ArchiveTestDirectory()
        nullUnchanged.seedGuide()
        val nullUnchangedStore = ArchiveStore(nullUnchanged, uidGenerator("aaaaaaaaaaaaaaaa"))
        nullUnchangedStore.open(false)
        nullUnchanged.renameMode = ArchiveTestDirectory.RenameMode.RETURN_NULL_UNCHANGED
        expectFailure(IllegalStateException::class.java, "发布结果不确定") {
            nullUnchangedStore.save(Draft("经历", "虚构正文"))
        }
        assertEquals(2, nullUnchanged.nodeCount())
        assertNull(nullUnchanged.documentByName("aaaaaaaaaaaaaaaa.1.md"))
        assertEquals(0, nullUnchanged.deleteCalls)
        assertTrue(nullUnchanged.documents().any { it.name.startsWith(".aaaaaaaaaaaaaaaa.1.md.tmp-") })

        val nullAfterRename = ArchiveTestDirectory()
        nullAfterRename.seedGuide()
        val nullAfterRenameStore = ArchiveStore(nullAfterRename, uidGenerator("aaaaaaaaaaaaaaaa"))
        nullAfterRenameStore.open(false)
        nullAfterRename.renameMode = ArchiveTestDirectory.RenameMode.RETURN_NULL_BUT_RENAME
        expectFailure(IllegalStateException::class.java, "请先刷新档案") {
            nullAfterRenameStore.save(Draft("经历", "空返回但已改名"))
        }
        assertTrue(nullAfterRename.bytesOf("aaaaaaaaaaaaaaaa.1.md")!!.toString(Charsets.UTF_8).endsWith("空返回但已改名"))
        assertEquals(2, nullAfterRename.nodeCount())
        assertEquals(0, nullAfterRename.deleteCalls)

        val changedId = ArchiveTestDirectory()
        changedId.seedGuide()
        val changedIdStore = ArchiveStore(changedId, uidGenerator("aaaaaaaaaaaaaaaa"))
        changedIdStore.open(false)
        changedId.renameMode = ArchiveTestDirectory.RenameMode.CHANGE_ID_RETURN_NULL
        expectFailure(IllegalStateException::class.java, "请先刷新档案") {
            changedIdStore.save(Draft("经历", "新编号发布"))
        }
        assertTrue(changedId.bytesOf("aaaaaaaaaaaaaaaa.1.md")!!.toString(Charsets.UTF_8).endsWith("新编号发布"))
        assertEquals(2, changedId.nodeCount())
        assertEquals(0, changedId.deleteCalls)

        val corruptFinal = ArchiveTestDirectory()
        corruptFinal.seedGuide()
        val corruptFinalStore = ArchiveStore(corruptFinal, uidGenerator("aaaaaaaaaaaaaaaa"))
        corruptFinalStore.open(false)
        corruptFinal.renameMode = ArchiveTestDirectory.RenameMode.CHANGE_ID
        corruptFinal.corruptAfterRename = true
        expectFailure(IllegalStateException::class.java, "请先刷新档案") {
            corruptFinalStore.save(Draft("经历", "不应留下损坏版本"))
        }
        assertEquals(2, corruptFinal.nodeCount())
        assertNotNull(corruptFinal.documentByName("aaaaaaaaaaaaaaaa.1.md"))
        assertEquals(0, corruptFinal.deleteCalls)
    }

    @Test
    fun publishCleanupFailureReportsWarningAndExistingUserFilesStayUntouched() {
        val deleteFails = ArchiveTestDirectory()
        deleteFails.seedGuide()
        val deleteStore = ArchiveStore(deleteFails, uidGenerator("aaaaaaaaaaaaaaaa"))
        deleteStore.open(false)
        deleteFails.writeError = "写入档案文件失败。"
        deleteFails.deleteReturnsFalse = true
        val warning = expectThrows(IllegalStateException::class.java) {
            deleteStore.save(Draft("经历", "虚构正文"))
        }
        assertTrue(warning.message.orEmpty().contains("写入档案文件失败"))
        assertTrue(warning.message.orEmpty().contains("临时文件清理失败"))
        assertNull(deleteFails.documentByName("aaaaaaaaaaaaaaaa.1.md"))
        assertEquals(2, deleteFails.nodeCount())
        assertTrue(
            deleteFails.documents().any {
                it.name.startsWith(".aaaaaaaaaaaaaaaa.1.md.tmp-") && it.name.endsWith(".md")
            },
        )
        deleteFails.deleteReturnsFalse = false
        deleteFails.documents().filter { it.name != ArchiveCodec.GUIDE_NAME }.forEach { deleteFails.deleteDocument(it) }
        assertEquals(1, deleteFails.nodeCount())

        val autoRenameNeverDeleted = ArchiveTestDirectory()
        autoRenameNeverDeleted.seedGuide()
        val autoRenameStore = ArchiveStore(autoRenameNeverDeleted, uidGenerator("aaaaaaaaaaaaaaaa"))
        autoRenameStore.open(false)
        autoRenameNeverDeleted.renameMode = ArchiveTestDirectory.RenameMode.AUTO_RENAME
        autoRenameNeverDeleted.deleteReturnsFalse = true
        expectFailure(IllegalStateException::class.java, "自动改名") {
            autoRenameStore.save(Draft("经历", "虚构正文"))
        }
        assertEquals(0, autoRenameNeverDeleted.deleteCalls)
        assertEquals(2, autoRenameNeverDeleted.nodeCount())
        assertNull(autoRenameNeverDeleted.documentByName("aaaaaaaaaaaaaaaa.1.md"))
        assertNotNull(autoRenameNeverDeleted.documentByName("aaaaaaaaaaaaaaaa.1.md (1)"))

        val existing = ArchiveTestDirectory()
        existing.seedGuide()
        existing.seedBytes("其他用户文件.txt", "不要删除".toByteArray(Charsets.UTF_8), id = "user-1")
        val existingStore = ArchiveStore(existing, uidGenerator("aaaaaaaaaaaaaaaa"))
        existingStore.open(false)
        existing.renameMode = ArchiveTestDirectory.RenameMode.RETURN_EXISTING_ID
        existing.renameExistingId = "user-1"
        expectFailure(IllegalStateException::class.java, "目标版本已存在") {
            existingStore.save(Draft("经历", "虚构正文"))
        }
        assertNotNull(existing.documentByName("其他用户文件.txt"))
        assertEquals("不要删除", existing.bytesOf("其他用户文件.txt")!!.toString(Charsets.UTF_8))
        assertEquals(3, existing.nodeCount())
        assertEquals(0, existing.deleteCalls)
        assertNull(existing.documentByName("aaaaaaaaaaaaaaaa.1.md"))
    }

    @Test
    fun concurrentTargetAndDirectoryReplacementAreProtected() {
        val concurrent = ArchiveTestDirectory()
        concurrent.seedGuide()
        val concurrentStore = ArchiveStore(concurrent, uidGenerator("aaaaaaaaaaaaaaaa"))
        concurrentStore.open(false)
        concurrent.beforeRenameHook = {
            concurrent.addConcurrentRecord("aaaaaaaaaaaaaaaa", 1, body = "并发虚构记录")
        }
        expectFailure(IllegalStateException::class.java, "目标版本已存在") {
            concurrentStore.save(Draft("经历", "本机虚构记录"))
        }
        assertEquals(3, concurrent.nodeCount())
        assertTrue(
            concurrent.bytesOf("aaaaaaaaaaaaaaaa.1.md")!!.toString(Charsets.UTF_8).endsWith("并发虚构记录"),
        )
        assertNotNull(concurrent.documentByName("aaaaaaaaaaaaaaaa.1.md (1)"))
        assertEquals(0, concurrent.deleteCalls)

        val replacedRoot = ArchiveTestDirectory()
        replacedRoot.seedGuide()
        val replacedStore = ArchiveStore(replacedRoot, uidGenerator("aaaaaaaaaaaaaaaa"))
        replacedStore.open(false)
        replacedRoot.rootId = "root-2"
        expectFailure(IllegalStateException::class.java, "档案目录已改变") {
            replacedStore.save(Draft("经历", "不应写入"))
        }
        assertEquals(1, replacedRoot.nodeCount())

        val missingRecords = ArchiveTestDirectory()
        missingRecords.seedGuide()
        val missingStore = ArchiveStore(missingRecords, uidGenerator("aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"))
        missingStore.open(false)
        missingStore.save(Draft("经历", "原始虚构记录"))
        missingRecords.clearChildren()
        missingRecords.seedGuide(id = "guide-1")
        expectFailure(IllegalStateException::class.java, "档案目录已改变") {
            missingStore.save(Draft("经历", "不应写入"))
        }
        assertEquals(1, missingRecords.nodeCount())

        val missingRoot = ArchiveTestDirectory()
        missingRoot.seedGuide()
        val missingRootStore = ArchiveStore(missingRoot, uidGenerator("aaaaaaaaaaaaaaaa"))
        missingRootStore.open(false)
        missingRoot.rootMissing = true
        expectFailure(IllegalStateException::class.java, "档案目录不存在或已改变") {
            missingRootStore.save(Draft("经历", "不应写入"))
        }
        assertEquals(1, missingRoot.nodeCount())
    }

    @Test
    fun concurrentReplacementAfterRenameIsNeverDeletedAndPromptsRefresh() {
        for (mode in listOf(ArchiveTestDirectory.RenameMode.NORMAL, ArchiveTestDirectory.RenameMode.CHANGE_ID)) {
            val fake = ArchiveTestDirectory()
            fake.seedGuide()
            val store = ArchiveStore(fake, uidGenerator("aaaaaaaaaaaaaaaa"))
            store.open(false)
            fake.renameMode = mode
            fake.afterRenameHook = {
                fake.replaceBytes("aaaaaaaaaaaaaaaa.1.md", "并发替换内容".toByteArray(Charsets.UTF_8))
            }
            val error = expectThrows(IllegalStateException::class.java) {
                store.save(Draft("经历", "本机虚构内容"))
            }
            assertTrue(error.message.orEmpty().contains("请先刷新档案"))
            assertEquals(mode.name, 2, fake.nodeCount())
            assertEquals(
                mode.name,
                "并发替换内容",
                fake.bytesOf("aaaaaaaaaaaaaaaa.1.md")!!.toString(Charsets.UTF_8),
            )
            assertEquals(mode.name, 0, fake.deleteCalls)
        }
    }

    @Test
    fun existingMalformedStructuredRecordOpensAndOrdinarySaveStillWorks() {
        val fake = ArchiveTestDirectory()
        fake.seedGuide()
        val malformedBody = "【MyLifeOS 规划目标 v1】\n坏格式"
        val existing = fake.seedRecord("aaaaaaaaaaaaaaaa", 1, kind = "目标", body = malformedBody)
        val originalBytes = fake.bytesOf("aaaaaaaaaaaaaaaa.1.md")!!
        val store = ArchiveStore(fake, uidGenerator("bbbbbbbbbbbbbbbb"))
        val opened = store.open(false)
        assertEquals(1, opened.size)
        assertEquals(malformedBody, opened.single().body)

        val saved = store.save(Draft("经历", "新的虚构经历")).last()
        assertEquals("bbbbbbbbbbbbbbbb", saved.uid)
        assertEquals(3, fake.nodeCount())
        assertArrayEquals(originalBytes, fake.bytesOf("aaaaaaaaaaaaaaaa.1.md"))
        assertNotNull(fake.documentByName(existing.name))
    }

    @Test
    fun providerReadFailureBeforeSaveWritesNothing() {
        val fake = ArchiveTestDirectory()
        fake.seedGuide()
        fake.seedRecord("aaaaaaaaaaaaaaaa", 1)
        val store = ArchiveStore(fake, uidGenerator("bbbbbbbbbbbbbbbb"))
        store.open(false)
        fake.readErrorForName = "aaaaaaaaaaaaaaaa.1.md"
        expectFailure(IllegalStateException::class.java, "读取档案文件失败") {
            store.save(Draft("经历", "不应写入"))
        }
        assertEquals(2, fake.nodeCount())
        assertEquals(0, fake.createCalls)
    }

    @Test
    fun uidCollisionRetriesAndInvalidOrExhaustedGeneratorsFailWithoutWriting() {
        val retry = ArchiveTestDirectory()
        retry.seedGuide()
        retry.seedRecord("aaaaaaaaaaaaaaaa", 1)
        val retryStore = ArchiveStore(
            retry,
            uidGenerator("aaaaaaaaaaaaaaaa", "aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"),
        )
        retryStore.open(false)
        val saved = retryStore.save(Draft("经历", "新记录")).last()
        assertEquals("bbbbbbbbbbbbbbbb", saved.uid)
        assertEquals(3, retry.nodeCount())

        val exhausted = ArchiveTestDirectory()
        exhausted.seedGuide()
        exhausted.seedRecord("aaaaaaaaaaaaaaaa", 1)
        val exhaustedStore = ArchiveStore(exhausted) { "aaaaaaaaaaaaaaaa" }
        exhaustedStore.open(false)
        expectFailure(IllegalArgumentException::class.java, "无法生成唯一记录编号") {
            exhaustedStore.save(Draft("经历", "新记录"))
        }
        assertEquals(2, exhausted.nodeCount())
        assertEquals(0, exhausted.createCalls)

        val invalid = ArchiveTestDirectory()
        invalid.seedGuide()
        val invalidStore = ArchiveStore(invalid) { "BAD" }
        invalidStore.open(false)
        expectFailure(IllegalArgumentException::class.java, "16 位小写十六进制") {
            invalidStore.save(Draft("经历", "新记录"))
        }
        assertEquals(1, invalid.nodeCount())
        assertEquals(0, invalid.createCalls)
    }

    @Test
    fun judgmentKeepsExactOldVersionLinksAfterEvidenceRevision() {
        val fake = ArchiveTestDirectory()
        fake.seedGuide()
        val store = ArchiveStore(
            fake,
            uidGenerator("0123456789abcdef", "2222222222222222"),
        )
        store.open(false)
        val eventV1 = store.save(Draft("经历", "两个组采用")).single()
        val eventV2 = store.save(Draft("经历", "一个组试用", baseKey = eventV1.key)).last()
        val claim = store.save(
            Draft("判断", "擅长梳理流程", state = "待确认", links = listOf(eventV1.key)),
        ).last()
        assertEquals(listOf(eventV1.key), claim.links)
        val reopened = ArchiveStore(fake).open(false)
        assertEquals(listOf(eventV1, eventV2, claim), reopened)
        assertEquals(listOf(eventV1.key), reopened.first { it.key == claim.key }.links)
    }

    @Test
    fun mixedReservedEncryptedNamesRejectedOnPlaintextOpenWithoutWrites() {
        val hex64 = "0123456789abcdef".repeat(4)
        val reservedNames = listOf(
            "vault.mlv", "VAULT.MLV", "Vault.MlV",
            "$hex64.enc", "${hex64.uppercase()}.ENC", "0123456789ABCDEF0123456789abcdef0123456789ABCDEF0123456789abcdef.enc",
        )
        for (name in reservedNames) {
            val fake = ArchiveTestDirectory()
            fake.seedGuide()
            fake.seedRecord("0123456789abcdef", 1)
            fake.seedBytes(name, "混入内容".toByteArray(Charsets.UTF_8))
            val beforeCount = fake.nodeCount()
            val beforeBytes = fake.bytesOf(name)!!.copyOf()

            expectFailure(IllegalStateException::class.java, "混合目录") { ArchiveStore(fake).open(false) }
            expectFailure(IllegalStateException::class.java, "混合目录") { ArchiveStore(fake).open(true) }

            assertEquals(beforeCount, fake.nodeCount())
            assertEquals(0, fake.createCalls)
            assertEquals(0, fake.renameCalls)
            assertEquals(0, fake.deleteCalls)
            assertArrayEquals(beforeBytes, fake.bytesOf(name))
        }

        val benignExtra = listOf(
            "abc.enc", "${"a".repeat(63)}.enc", "${"a".repeat(65)}.enc", ("g" + "a".repeat(63)) + ".enc",
            "vault.mlv.bak", ".vault.mlv", "notes.txt",
        )
        val benign = ArchiveTestDirectory()
        benign.seedGuide()
        for (extra in benignExtra) benign.seedBytes(extra, byteArrayOf(1, 2))
        val store = ArchiveStore(benign, uidGenerator("0123456789abcdef"))
        assertTrue(store.open(false).isEmpty())
        val saved = store.save(Draft("经历", "正常明文兼容不受影响")).last()
        assertEquals("0123456789abcdef.1", saved.key)
        assertNotNull(benign.bytesOf("0123456789abcdef.1.md"))
    }

    @Test
    fun injectedEncryptedReservedAfterOpenRejectsRefreshAndSaveWithoutNewPlaintext() {
        val hex64 = "0123456789abcdef".repeat(4)
        val hexUpper = "0123456789ABCDEF".repeat(4)
        for (injected in listOf("vault.mlv", "VAULT.MLV", "$hex64.enc", "$hexUpper.ENC")) {
            val fake = ArchiveTestDirectory()
            fake.seedGuide()
            val store = ArchiveStore(fake, uidGenerator("0123456789abcdef", "1111111111111111"))
            store.open(false)
            val v1 = store.save(Draft("经历", "已存明文版本")).last()
            val recordBefore = fake.bytesOf("0123456789abcdef.1.md")!!.copyOf()

            fake.seedBytes(injected, "外部注入的保留文件".toByteArray(Charsets.UTF_8))
            val nodeCountWithInjected = fake.nodeCount()
            val createBefore = fake.createCalls
            val renameBefore = fake.renameCalls
            val deleteBefore = fake.deleteCalls

            expectFailure(IllegalStateException::class.java, "混合目录") { store.open(false) }
            expectFailure(IllegalStateException::class.java, "混合目录") {
                store.save(Draft("经历", "保存前发现头或对象，不得写入明文", baseKey = v1.key))
            }
            expectFailure(IllegalStateException::class.java, "混合目录") {
                store.save(Draft("人物", "新建也不得写入明文"))
            }

            assertEquals(nodeCountWithInjected, fake.nodeCount())
            assertEquals(createBefore, fake.createCalls)
            assertEquals(renameBefore, fake.renameCalls)
            assertEquals(deleteBefore, fake.deleteCalls)
            assertArrayEquals(recordBefore, fake.bytesOf("0123456789abcdef.1.md"))
            assertNull(fake.bytesOf("0123456789abcdef.2.md"))
            assertNull(fake.bytesOf("1111111111111111.1.md"))
            assertTrue(fake.documents().none { it.name.contains(".tmp-") })

            fake.deleteDocument(fake.documentByName(injected)!!)
            assertEquals(listOf(v1), store.open(false))
            val afterClean = store.save(Draft("经历", "清理残留后仍可正常追加")).last()
            assertEquals("1111111111111111.1", afterClean.key)
        }
    }

    private fun uidGenerator(vararg fixed: String): () -> String {
        var index = 0
        var fallback = 0x1000
        return {
            if (index < fixed.size) {
                fixed[index++]
            } else {
                (fallback++).toString(16).padStart(16, '0')
            }
        }
    }

    private fun expectFailure(type: Class<out Throwable>, needle: String? = null, block: () -> Unit) {
        val error = expectThrows(type, block)
        if (needle != null) {
            assertTrue(
                "期望错误包含「$needle」，实际为「${error.message}」",
                error.message.orEmpty().contains(needle),
            )
        }
    }
}
