package com.mylifeos.app

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Arrays

private const val MIGRATE_PWD = "迁移专用虚构密码2026"

private fun richPlaintextSource(): VaultTestDirectory {
    val source = VaultTestDirectory()
    source.rootIsolation = "vol:primary/旧明文档案"
    source.guideAsset = "# MyLifeOS 档案 · 第 1 版\n\n这是源自己的说明，不能被内置模板替换\n".toByteArray(Charsets.UTF_8)
    source.putFile(ArchiveCodec.GUIDE_NAME, source.guideAsset)
    source.putFile(
        "1111111111111111.1.md",
        markdownBytes("经历", "虚构初版经历，含中文与 emoji 🌱", "2020 年"),
    )
    source.putFile(
        "1111111111111111.2.md",
        markdownBytes("经历", "虚构修订第二版正文", "2021 年春", created = "2025-02-01T02:03:04+00:00"),
    )
    source.putFile(
        "2222222222222222.1.md",
        markdownBytes("判断", "虚构判断，引用初版精确链接", state = "待确认", links = listOf("1111111111111111.1")),
    )
    source.putFile("附件/根目录附件.txt".replace("附件/", "附件/"), "附件普通文本内容".toByteArray(Charsets.UTF_8))
    source.putFile(
        "附件/多层 中文/更深/二进制图.png",
        ByteArray(8192) { ((it * 31 + 7) and 0xFF).toByte() } + byteArrayOf(0x00, 0xFF.toByte(), 0xFE.toByte()),
    )
    source.putFile("附件/.hidden/隐藏配置.json", "{\"k\":\"虚构\"}".toByteArray(Charsets.UTF_8))
    source.putFile("附件/零字节.bin", ByteArray(0))
    return source
}

private fun snapshotTree(directory: VaultTestDirectory): Map<String, Pair<String, ByteArray>> {
    val result = LinkedHashMap<String, Pair<String, ByteArray>>()
    fun walk(parent: ArchiveDocument, prefix: String) {
        for (child in directory.listChildren(parent)) {
            val rel = if (prefix.isEmpty()) child.name else "$prefix/${child.name}"
            if (child.isDirectory) {
                walk(child, rel)
            } else {
                val bytes = directory.readDocument(child, VaultCrypto.MAX_FILE_BYTES)
                result[rel] = child.id to bytes
            }
        }
    }
    walk(directory.verifyRoot(), "")
    return result
}

private fun assertMapBytesEquals(expected: Map<String, Pair<String, ByteArray>>, actual: Map<String, Pair<String, ByteArray>>) {
    assertEquals(expected.keys, actual.keys)
    for ((path, pair) in expected) {
        assertEquals("文档 ID 不应改变：$path", pair.first, actual.getValue(path).first)
        assertArrayEquals("文件字节不应改变：$path", pair.second, actual.getValue(path).second)
    }
}

class VaultMigrationTest {
    @Test
    fun migrationPreservesEverythingByteForByteKeepsSourcePlaintextAndSwitchesToEncrypted() {
        val source = richPlaintextSource()
        val sourceBefore = snapshotTree(source)
        val sourceRecordsViaPlainStore = ArchiveStore(source, uidGeneratorOfForTest("eeeeeeeeeeeeeeee")).open(false)
        assertEquals(3, sourceRecordsViaPlainStore.size)

        val target = VaultTestDirectory()
        target.rootIsolation = "vol:primary/全新加密库"
        target.guideAsset = "# MyLifeOS 档案 · 第 1 版\n\n不应使用的目标模板\n".toByteArray(Charsets.UTF_8)

        val boot = VaultMigration.migrateToEmptyEncryptedVault(source, target, MIGRATE_PWD)
        val recoveryHex = VaultCrypto.formatRecoveryKey(boot.recoveryKey)

        assertEquals(sourceRecordsViaPlainStore, boot.records)
        assertEquals(sourceRecordsViaPlainStore, boot.store.open(false))
        assertEquals(sourceRecordsViaPlainStore, ArchiveStore(source, uidGeneratorOfForTest("eeeeeeeeeeeeeeee")).open(false))

        assertEquals(0, source.createCalls)
        assertEquals(0, source.writeCalls)
        assertEquals(0, source.renameCalls)
        assertEquals(0, source.deleteCalls)
        assertMapBytesEquals(sourceBefore, snapshotTree(source))
        assertEquals(boot.records, ArchiveStore(source).open(false))

        val targetNames = target.rootNames()
        assertTrue(targetNames.contains(VaultCrypto.VAULT_FILE_NAME))
        assertTrue(targetNames.filter { it != VaultCrypto.VAULT_FILE_NAME }.all { VaultCrypto.OBJECT_FILE_REGEX.matches(it) })
        assertEquals(sourceBefore.size + 1, targetNames.size)
        assertTrue(target.listChildren().none { it.isDirectory || it.name.contains(".tmp-") })

        val cold = VaultStore.openWithPassword(target, MIGRATE_PWD)
        assertEquals(boot.records, cold.second)
        for (path in sourceBefore.keys) {
            assertArrayEquals(source.bytesOf(path), cold.first.readFileBytes(path))
        }
        assertEquals(source.guideAsset.toList(), cold.first.readFileBytes(ArchiveCodec.GUIDE_NAME).toList())

        val byRecovery = VaultStore.openWithRecoveryKey(target, recoveryHex)
        assertEquals(boot.records, byRecovery.second)
        for (path in sourceBefore.keys) {
            assertArrayEquals(source.bytesOf(path), byRecovery.first.readFileBytes(path))
        }

        val secretNeedle = "虚构修订第二版正文".toByteArray(Charsets.UTF_8)
        for (doc in target.listChildren()) {
            val rawOnDisk = target.readDocument(doc, VaultCrypto.MAX_ENVELOPE_BYTES)
            assertFalse(rawOnDisk.containsSubarray(secretNeedle))
            assertFalse(rawOnDisk.containsSubarray("附件普通文本内容".toByteArray(Charsets.UTF_8)))
        }

        val headerAfterMigration = target.bytesOf(VaultCrypto.VAULT_FILE_NAME)!!.copyOf()
        target.nowIso = "2025-06-01T09:00:00+00:00"
        val revised = boot.store.save(Draft("经历", "迁移到加密库后的新修订", baseKey = "1111111111111111.2")).last()
        assertEquals("1111111111111111.3", revised.key)
        assertArrayEquals(headerAfterMigration, target.bytesOf(VaultCrypto.VAULT_FILE_NAME))
        assertEquals(boot.records.size + 1, boot.store.open(false).size)
        assertArrayEquals(source.bytesOf("附件/多层 中文/更深/二进制图.png"), boot.store.readFileBytes("附件/多层 中文/更深/二进制图.png"))
        assertArrayEquals(sourceBefore["附件/多层 中文/更深/二进制图.png"]!!.second, source.bytesOf("附件/多层 中文/更深/二进制图.png"))

        Arrays.fill(boot.recoveryKey, 0)
    }

    @Test
    fun migrationRejectsSameNestedAliasAndNonEmptyTargetsWithoutTouchingAnything() {
        val source = richPlaintextSource()
        val sourceBefore = snapshotTree(source)

        expectThrows(IllegalArgumentException::class.java) {
            VaultMigration.migrateToEmptyEncryptedVault(source, source, MIGRATE_PWD)
        }

        val childTarget = VaultTestDirectory()
        childTarget.rootIsolation = "${source.rootIsolation}/子文件夹"
        expectThrows(IllegalArgumentException::class.java) {
            VaultMigration.migrateToEmptyEncryptedVault(source, childTarget, MIGRATE_PWD)
        }
        assertEquals(0, childTarget.nodeCount())

        val parentSource = VaultTestDirectory()
        parentSource.rootIsolation = "vol:primary/父目录/源"
        parentSource.putFile(ArchiveCodec.GUIDE_NAME, "# MyLifeOS 档案 · 第 1 版\n\n说明\n".toByteArray(Charsets.UTF_8))
        val parentTarget = VaultTestDirectory()
        parentTarget.rootIsolation = "vol:primary/父目录"
        expectThrows(IllegalArgumentException::class.java) {
            VaultMigration.migrateToEmptyEncryptedVault(parentSource, parentTarget, MIGRATE_PWD)
        }

        val winSource = VaultTestDirectory()
        winSource.rootIsolation = "C:\\数据\\源档案"
        winSource.putFile(ArchiveCodec.GUIDE_NAME, "# MyLifeOS 档案 · 第 1 版\n\n说明\n".toByteArray(Charsets.UTF_8))
        val winTarget = VaultTestDirectory()
        winTarget.rootIsolation = "c:/数据/源档案/"
        expectThrows(IllegalArgumentException::class.java) {
            VaultMigration.migrateToEmptyEncryptedVault(winSource, winTarget, MIGRATE_PWD)
        }

        val nonEmptyTarget = VaultTestDirectory()
        nonEmptyTarget.rootIsolation = "vol:primary/非空目标"
        nonEmptyTarget.putFile("别动我.txt", "已有重要内容".toByteArray(Charsets.UTF_8))
        val nonEmptyBefore = snapshotTree(nonEmptyTarget)
        expectThrows(IllegalStateException::class.java) {
            VaultMigration.migrateToEmptyEncryptedVault(source, nonEmptyTarget, MIGRATE_PWD)
        }
        expectThrows(IllegalStateException::class.java) {
            VaultMigration.verifyMigrationTargets(source, nonEmptyTarget)
        }
        assertMapBytesEquals(nonEmptyBefore, snapshotTree(nonEmptyTarget))
        assertMapBytesEquals(sourceBefore, snapshotTree(source))
        assertEquals(0, nonEmptyTarget.writeCalls)
    }

    @Test
    fun migrationRejectsUnknownItemsLinksAndPathConflictsBeforeAnyTargetWrite() {
        val guide = "# MyLifeOS 档案 · 第 1 版\n\n说明\n".toByteArray(Charsets.UTF_8)

        val badCases = listOf<(VaultTestDirectory) -> Unit>(
            { it.putFile(".DS_Store", byteArrayOf(1)) },
            { it.putFile("随机笔记.txt", "未登记文件".toByteArray(Charsets.UTF_8)) },
            { it.putFile("0123456789ABCDEF.1.md", markdownBytes("经历", "大写编号文件")) },
            { it.putFile("0123456789abcdef.0.md", markdownBytes("经历", "零版本文件")) },
            { it.putFile("0123456789abcdef.9223372036854775808.md", byteArrayOf(1)) },
            { it.putFile(".abc.1.md.tmp-1234", byteArrayOf(1)) },
            { it.putFile(VaultCrypto.VAULT_FILE_NAME, byteArrayOf(1)) },
            { it.putDir("其他资料") },
            { it.putDir("空普通目录") },
            { it.putFile("附件", "附件被当成文件名".toByteArray(Charsets.UTF_8)) },
            { it.putFile("附件/子目录/CON.txt", byteArrayOf(1)) },
            { it.putFile("附件/坏\\名字.txt", byteArrayOf(1)) },
            { it.putFile("附件/末尾点.", byteArrayOf(1)) },
            { it.putFile("附件/A.txt", byteArrayOf(1)); it.putFile("附件/a.txt", byteArrayOf(2)) },
            { it.putFile("附件/café.txt", byteArrayOf(1)); it.putFile("附件/cafe\u0301.txt", byteArrayOf(2)) },
            { it.putFile(ArchiveCodec.GUIDE_NAME, "# 错误的说明首行\n".toByteArray(Charsets.UTF_8)) },
            { it.putFile("0123456789abcdef.1.md", "不是合法档案记录字节".toByteArray(Charsets.UTF_8)) },
        )
        val missingGuideSource = VaultTestDirectory()
        missingGuideSource.rootIsolation = "vol:primary/missing-guide-src"
        missingGuideSource.putFile("0123456789abcdef.1.md", markdownBytes("经历", "缺说明的记录"))
        val missingGuideTarget = VaultTestDirectory()
        missingGuideTarget.rootIsolation = "vol:primary/missing-guide-tgt"
        expectThrows(Exception::class.java, "missing guide") {
            VaultMigration.migrateToEmptyEncryptedVault(missingGuideSource, missingGuideTarget, MIGRATE_PWD)
        }
        assertEquals(0, missingGuideTarget.nodeCount())

        for ((index, mutate) in badCases.withIndex()) {
            val source = VaultTestDirectory()
            source.rootIsolation = "vol:primary/bad-$index"
            source.putFile(ArchiveCodec.GUIDE_NAME, guide)
            source.putFile("0123456789abcdef.1.md", markdownBytes("经历", "合法经历"))
            mutate(source)
            if (source.findDocByPath(ArchiveCodec.GUIDE_NAME) == null) {
                source.putFile(ArchiveCodec.GUIDE_NAME, guide)
            }
            val target = VaultTestDirectory()
            target.rootIsolation = "vol:primary/bad-target-$index"
            val sourceBefore = snapshotTree(source)

            expectThrows(Exception::class.java, "case $index") {
                VaultMigration.migrateToEmptyEncryptedVault(source, target, MIGRATE_PWD)
            }
            assertEquals("case $index 目标不应写入任何文件", 0, target.nodeCount())
            assertMapBytesEquals(sourceBefore, snapshotTree(source))
            assertEquals(0, source.deleteCalls)
        }

        val linkCases = listOf<(VaultTestDirectory) -> Unit>(
            { it.markLink(ArchiveCodec.GUIDE_NAME, true) },
            { it.markLink("0123456789abcdef.1.md", true) },
            { it.putFile("附件/真实/文件.txt", byteArrayOf(1)); it.markLink("附件", true) },
            { it.putFile("附件/真实/文件.txt", byteArrayOf(1)); it.markLink("附件/真实", true) },
            { it.putFile("附件/真实/文件.txt", byteArrayOf(1)); it.markLink("附件/真实/文件.txt", true) },
        )
        for ((index, mutate) in linkCases.withIndex()) {
            val source = VaultTestDirectory()
            source.rootIsolation = "vol:primary/link-src-$index"
            source.putFile(ArchiveCodec.GUIDE_NAME, guide)
            source.putFile("0123456789abcdef.1.md", markdownBytes("经历", "合法经历"))
            mutate(source)
            val target = VaultTestDirectory()
            target.rootIsolation = "vol:primary/link-tgt-$index"
            expectThrows(VaultException::class.java) {
                VaultMigration.migrateToEmptyEncryptedVault(source, target, MIGRATE_PWD)
            }
            assertEquals(0, target.nodeCount())
        }
    }

    @Test
    fun midObjectFailureOrHeaderFailureNeverCreatesOpenableVaultOrTouchesSource() {
        val source = richPlaintextSource()
        val sourceBefore = snapshotTree(source)
        val sourceFileCount = sourceBefore.size

        val targetFailObject = VaultTestDirectory()
        targetFailObject.rootIsolation = "vol:primary/fail-object"
        targetFailObject.writeFailAtCall = 3
        expectThrows(Exception::class.java) {
            VaultMigration.migrateToEmptyEncryptedVault(source, targetFailObject, MIGRATE_PWD)
        }
        assertFalse(targetFailObject.rootNames().contains(VaultCrypto.VAULT_FILE_NAME))
        expectThrows(VaultException::class.java) { VaultStore.openWithPassword(targetFailObject, MIGRATE_PWD) }
        assertTrue(targetFailObject.listChildren().none { it.isDirectory || it.name.contains(".tmp-") })
        assertMapBytesEquals(sourceBefore, snapshotTree(source))

        val targetFailHeaderWrite = VaultTestDirectory()
        targetFailHeaderWrite.rootIsolation = "vol:primary/fail-header-write"
        targetFailHeaderWrite.writeFailAtCall = sourceFileCount + 1
        val headerWriteError = expectThrows(Exception::class.java) {
            VaultMigration.migrateToEmptyEncryptedVault(source, targetFailHeaderWrite, MIGRATE_PWD)
        }
        assertNotNullMessage(headerWriteError)
        assertFalse(targetFailHeaderWrite.rootNames().contains(VaultCrypto.VAULT_FILE_NAME))
        expectThrows(VaultException::class.java) { VaultStore.openWithPassword(targetFailHeaderWrite, MIGRATE_PWD) }
        assertEquals(sourceFileCount, targetFailHeaderWrite.listChildren().count { it.name.endsWith(".enc") })
        assertMapBytesEquals(sourceBefore, snapshotTree(source))

        val targetFailHeaderRename = VaultTestDirectory()
        targetFailHeaderRename.rootIsolation = "vol:primary/fail-header-rename"
        targetFailHeaderRename.onEachRename = { callNo ->
            if (callNo == sourceFileCount + 1) {
                targetFailHeaderRename.renameMode = VaultTestDirectory.RenameMode.FAIL
            }
        }
        expectThrows(Exception::class.java) {
            VaultMigration.migrateToEmptyEncryptedVault(source, targetFailHeaderRename, MIGRATE_PWD)
        }
        assertFalse(targetFailHeaderRename.rootNames().contains(VaultCrypto.VAULT_FILE_NAME))
        expectThrows(VaultException::class.java) { VaultStore.openWithRecoveryKey(targetFailHeaderRename, "0".repeat(64)) }
        assertMapBytesEquals(sourceBefore, snapshotTree(source))
        assertEquals(0, source.writeCalls)
        assertEquals(0, source.deleteCalls)
    }

    @Test
    fun reopenByteVerificationCatchesSourceDriftAndNeverFakesSuccess() {
        val source = richPlaintextSource()
        val driftedPath = "附件/零字节.bin"
        val sourceBefore = snapshotTree(source)

        val target = VaultTestDirectory()
        target.rootIsolation = "vol:primary/drift-target"
        val sourceFileCount = sourceBefore.size
        target.onEachRename = { callNo ->
            if (callNo == sourceFileCount + 1) {
                source.replaceBytes(driftedPath, byteArrayOf(0x42))
            }
        }

        val error = expectThrows(VaultException::class.java) {
            VaultMigration.migrateToEmptyEncryptedVault(source, target, MIGRATE_PWD)
        }
        assertTrue(error.message.orEmpty().contains("逐字节核对不一致"))
        assertArrayEquals(byteArrayOf(0x42), source.bytesOf(driftedPath))
        assertEquals(sourceBefore.size, snapshotTree(source).size)
        assertEquals(0, source.writeCalls)
        assertEquals(0, source.deleteCalls)
    }
}

private fun expectThrows(type: Class<out Throwable>, label: String, block: () -> Unit): Throwable {
    try {
        block()
    } catch (error: Throwable) {
        if (type.isInstance(error)) return error
        throw AssertionError("$label 期望异常 ${type.simpleName}，实际为 ${error.javaClass.simpleName}", error)
    }
    throw AssertionError("$label 期望抛出异常，但未抛出")
}

private fun assertNotNullMessage(error: Throwable) {
    assertTrue(error.message.orEmpty().isNotBlank())
}

private fun ByteArray.containsSubarray(needle: ByteArray): Boolean {
    if (needle.isEmpty() || needle.size > size) return false
    for (i in 0..(size - needle.size)) {
        var ok = true
        for (j in needle.indices) {
            if (this[i + j] != needle[j]) {
                ok = false
                break
            }
        }
        if (ok) return true
    }
    return false
}

private fun uidGeneratorOfForTest(vararg uids: String): () -> String {
    val queue = ArrayDeque(uids.toList())
    return { if (queue.isEmpty()) "dddddddddddddddd" else queue.removeFirst() }
}
