package com.mylifeos.app

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Arrays

private const val TEST_PASSWORD = "虚构测试口令-2026安全"
private const val WRONG_PASSWORD = "完全错误的口令-9999错误"

internal class VaultFixtureResult(
    val masterKey: ByteArray,
    val recoveryKey: ByteArray,
    val header: VaultHeader,
)

internal fun seedVaultFixture(
    directory: VaultTestDirectory,
    password: String,
    files: Map<String, ByteArray>,
    extraNonManifest: List<Pair<String, ByteArray>> = emptyList(),
): VaultFixtureResult {
    val salt = VaultCrypto.randomBytes(16)
    val master = VaultCrypto.randomBytes(32)
    val recovery = VaultCrypto.randomBytes(32)
    val ids = files.keys.map { path -> VaultCrypto.computeObjectId(master, path) }
        .sortedWith(VaultCrypto::compareIdsUnsigned)
    val headerH = VaultCrypto.buildHeaderH(salt, ids)

    for (path in files.keys) {
        val id = VaultCrypto.computeObjectId(master, path)
        val raw = files.getValue(path)
        val plain = VaultCrypto.packObjectPlaintext(path, raw)
        val env = VaultCrypto.seal(master, plain, VaultCrypto.objectAad(salt, id))
        plain.fill(0)
        directory.putFile(VaultCrypto.idToFileName(id), env)
    }
    for ((path, raw) in extraNonManifest) {
        val id = VaultCrypto.computeObjectId(master, path)
        val plain = VaultCrypto.packObjectPlaintext(path, raw)
        val env = VaultCrypto.seal(master, plain, VaultCrypto.objectAad(salt, id))
        plain.fill(0)
        directory.putFile(VaultCrypto.idToFileName(id), env)
    }

    val passwordBytes = VaultCrypto.validateNewPassword(password)
    val k = try {
        VaultCrypto.derivePasswordKey(passwordBytes, salt)
    } finally {
        passwordBytes.fill(0)
    }
    val vaultBytes = try {
        val wrapK = VaultCrypto.seal(k, master, VaultCrypto.slotAad(headerH, 0x50))
        val wrapR = VaultCrypto.seal(recovery, master, VaultCrypto.slotAad(headerH, 0x52))
        headerH + wrapK + wrapR
    } finally {
        k.fill(0)
    }
    directory.putFile(VaultCrypto.VAULT_FILE_NAME, vaultBytes)
    return VaultFixtureResult(master, recovery, VaultCrypto.parseVaultFile(vaultBytes))
}

internal fun markdownBytes(
    kind: String,
    body: String,
    whenText: String = "",
    state: String = "",
    links: List<String> = emptyList(),
    created: String = "2025-01-02T03:04:05+00:00",
): ByteArray {
    val linkText = links.joinToString(" ") { "[$it]($it.md)" }
    return "# $kind\n\n- 记录时间：$created\n- 发生时间：$whenText\n- 判断状态：$state\n- 关联：$linkText\n\n---\n$body"
        .toByteArray(Charsets.UTF_8)
}

private fun assertDirectoryHasNoPlaintext(directory: VaultTestDirectory, secretNeedles: List<ByteArray>) {
    for (doc in directory.listChildren()) {
        assertFalse("目录不允许子目录", doc.isDirectory)
        val bytes = directory.readDocument(doc, VaultCrypto.MAX_ENVELOPE_BYTES)
        for (needle in secretNeedles) {
            assertFalse("磁盘文件包含未加密明文片段", indexOfSubArray(bytes, needle) >= 0)
        }
    }
}

private fun indexOfSubArray(haystack: ByteArray, needle: ByteArray): Int {
    if (needle.isEmpty() || needle.size > haystack.size) return -1
    for (start in 0..(haystack.size - needle.size)) {
        var match = true
        for (j in needle.indices) {
            if (haystack[start + j] != needle[j]) {
                match = false
                break
            }
        }
        if (match) return start
    }
    return -1
}

private fun uidGeneratorOf(vararg uids: String): () -> String {
    val queue = ArrayDeque(uids.toList())
    return { if (queue.isEmpty()) "cccccccccccccccc" else queue.removeFirst() }
}

private fun assertNoLeftoverTempAndUnchanged(
    fake: VaultTestDirectory,
    headerBefore: ByteArray,
    encBefore: Map<String, ByteArray>,
) {
    assertTrue(fake.listChildren().none { it.name.contains(".tmp-") })
    assertPreexistingBytesUnchanged(fake, headerBefore, encBefore)
}

private fun assertPreexistingBytesUnchanged(
    fake: VaultTestDirectory,
    headerBefore: ByteArray,
    encBefore: Map<String, ByteArray>,
) {
    assertArrayEquals(headerBefore, fake.bytesOf(VaultCrypto.VAULT_FILE_NAME))
    for ((name, bytes) in encBefore) {
        assertArrayEquals(bytes, fake.bytesOf(name))
    }
}

class VaultStoreTest {
    @Test
    fun opensPythonGeneratedVaultDirectoryWithPasswordAndRecoveryEndToEnd() {
        val fake = VaultTestDirectory()
        val vaultFileBytes = VaultCrypto.fromHex(Mlv1VectorData.VAULT_MLV_HEX)
        fake.putFile(VaultCrypto.VAULT_FILE_NAME, vaultFileBytes)
        for (item in Mlv1VectorData.INITIAL_OBJECTS + Mlv1VectorData.APPENDED_RECORD) {
            fake.putFile("${item.idHex}.enc", VaultCrypto.fromHex(item.envelopeHex))
        }

        val expectedNames = setOf(VaultCrypto.VAULT_FILE_NAME) +
            (Mlv1VectorData.INITIAL_OBJECTS + Mlv1VectorData.APPENDED_RECORD).map { "${it.idHex}.enc" }
        assertEquals(expectedNames, fake.rootNames().toSet())

        val (storePwd, recordsPwd) = VaultStore.openWithPassword(fake, Mlv1VectorData.PASSWORD)
        assertEquals(2, recordsPwd.size)
        assertEquals(
            listOf("0123456789abcdef.1", "0123456789abcdef.2"),
            recordsPwd.map { it.key },
        )
        assertTrue(recordsPwd[0].body.contains("虚构经历原文"))
        assertEquals("虚构修订后第二版正文。", recordsPwd[1].body)

        val (storeR, recordsR) = VaultStore.openWithRecoveryKey(fake, Mlv1VectorData.RECOVERY_HEX)
        assertEquals(recordsPwd, recordsR)

        for (item in Mlv1VectorData.INITIAL_OBJECTS + Mlv1VectorData.APPENDED_RECORD) {
            val expectedRaw = VaultCrypto.fromHex(item.rawHex)
            assertArrayEquals(expectedRaw, storePwd.readFileBytes(item.path))
            assertArrayEquals(expectedRaw, storeR.readFileBytes(item.path))
        }
    }

    @Test
    fun createDefaultsToEncryptedVaultWithOnlyGuideInInitialManifestAndNoPlaintextOnDisk() {
        val fake = VaultTestDirectory()
        val boot = VaultStore.createNew(fake, TEST_PASSWORD, uidGeneratorOf("0123456789abcdef"))
        val recoveryHex = VaultCrypto.formatRecoveryKey(boot.recoveryKey)

        val rootNames = fake.rootNames()
        assertEquals(2, rootNames.size)
        assertTrue(rootNames.contains(VaultCrypto.VAULT_FILE_NAME))
        val encNames = rootNames.filter { it != VaultCrypto.VAULT_FILE_NAME }
        assertEquals(1, encNames.size)
        assertTrue(VaultCrypto.OBJECT_FILE_REGEX.matches(encNames.single()))
        assertNull(fake.findDocByPath(ArchiveCodec.GUIDE_NAME))

        val header = VaultCrypto.parseVaultFile(fake.bytesOf(VaultCrypto.VAULT_FILE_NAME)!!)
        assertEquals(1, header.initialIds.size)
        assertEquals(24 + 32 + 120, fake.bytesOf(VaultCrypto.VAULT_FILE_NAME)!!.size)
        assertTrue(boot.records.isEmpty())
        assertTrue(boot.store.isEncrypted)
        assertTrue(boot.store.open(false).isEmpty())

        val guideBytes = boot.store.readFileBytes(ArchiveCodec.GUIDE_NAME)
        assertTrue(guideBytes.toString(Charsets.UTF_8).startsWith(ArchiveCodec.GUIDE_PREFIX))

        val secretBody = "这是绝密虚构经历正文，绝不可出现在磁盘明文"
        val saved = boot.store.save(Draft("经历", secretBody, "约 2025 年"))
        assertEquals(1, saved.size)
        assertEquals("0123456789abcdef.1", saved.single().key)
        assertEquals(3, fake.rootNames().size)
        assertDirectoryHasNoPlaintext(fake, listOf("测试说明".toByteArray(Charsets.UTF_8), secretBody.toByteArray(Charsets.UTF_8)))

        assertEquals(saved, VaultStore.openWithPassword(fake, TEST_PASSWORD).second)
        assertEquals(saved, VaultStore.openWithRecoveryKey(fake, recoveryHex).second)
        assertTrue(fake.createdNames.all { !it.endsWith(".md") })
        assertTrue(fake.listAllNodes().all { !it.name.contains(".tmp-") })
        Arrays.fill(boot.recoveryKey, 0)
    }

    @Test
    fun passwordAndRecoveryUnlockBothWorkAndCrossOrWrongCredentialsReject() {
        val fake = VaultTestDirectory()
        val boot = VaultStore.createNew(fake, TEST_PASSWORD)
        boot.store.save(Draft("项目", "虚构项目内容"))
        val allRecords = boot.store.open(false)
        val recoveryHex = VaultCrypto.formatRecoveryKey(boot.recoveryKey)

        val (byPassword, recordsByPassword) = VaultStore.openWithPassword(fake, TEST_PASSWORD)
        assertEquals(allRecords, recordsByPassword)
        assertEquals(allRecords, byPassword.open(false))

        val (byRecovery, recordsByRecovery) = VaultStore.openWithRecoveryKey(fake, recoveryHex)
        assertEquals(allRecords, recordsByRecovery)
        assertEquals(allRecords, byRecovery.open(false))

        val errWrongPwd = expectThrows(VaultException::class.java) {
            VaultStore.openWithPassword(fake, WRONG_PASSWORD)
        }
        assertTrue(errWrongPwd.message.orEmpty().contains("密码错误"))
        assertFalse(errWrongPwd.message.orEmpty().contains(WRONG_PASSWORD))

        val wrongRecoveryHex = "0".repeat(63) + (if (recoveryHex.last() == '0') '1' else '0')
        val errWrongR = expectThrows(VaultException::class.java) {
            VaultStore.openWithRecoveryKey(fake, wrongRecoveryHex)
        }
        assertTrue(errWrongR.message.orEmpty().contains("恢复密钥错误"))
        assertFalse(errWrongR.message.orEmpty().contains(wrongRecoveryHex))

        expectThrows(VaultException::class.java) { VaultStore.openWithRecoveryKey(fake, recoveryHex.uppercase()) }
        expectThrows(VaultException::class.java) { VaultStore.openWithRecoveryKey(fake, " $recoveryHex") }
        expectThrows(VaultException::class.java) { VaultStore.openWithPassword(fake, recoveryHex) }
        expectThrows(VaultException::class.java) { VaultStore.openWithRecoveryKey(fake, TEST_PASSWORD) }

        assertEquals(allRecords, byPassword.open(false))
        assertEquals(allRecords, byRecovery.open(false))
    }

    @Test
    fun chinesePathsNonNfcAndBinaryAttachmentsPreservedByteForByte() {
        val fake = VaultTestDirectory()
        val binary = ByteArray(32_768) { index -> ((index * 73 + 11) and 0xFF).toByte() }
        val invalidUtf8 = byteArrayOf(
            0x00, 0xFF.toByte(), 0xFE.toByte(), 0xC3.toByte(), 0x28, 0xED.toByte(), 0xA0.toByte(), 0x80.toByte(),
        )
        val guide = "# MyLifeOS 档案 · 第 1 版\n\n迁移与原始字节说明\n".toByteArray(Charsets.UTF_8)
        val recordRaw = markdownBytes("经历", "第一行\r\n第二行原始换行保留在对象字节中", "2025 年")
        val files = linkedMapOf(
            ArchiveCodec.GUIDE_NAME to guide,
            "0123456789abcdef.1.md" to recordRaw,
            "附件/旅行笔记 2025/照片 原图.jpg" to binary,
            "附件/.hidden/说明 (副本).txt" to invalidUtf8,
            "附件/cafe\u0301菜单.md" to "非 NFC 文件名，字节原样保留".toByteArray(Charsets.UTF_8),
            "附件/空文件.bin" to ByteArray(0),
            "附件/ΟΣ-Α.txt" to "希腊文文件名".toByteArray(Charsets.UTF_8),
            "附件/路径\uFEFF中间数据.bin" to byteArrayOf(0x0, 0x55, 0xEF.toByte(), 0xFF.toByte()),
        )
        val fixture = seedVaultFixture(fake, TEST_PASSWORD, files)

        val (store, records) = VaultStore.openWithPassword(fake, TEST_PASSWORD)
        assertEquals(1, records.size)
        assertEquals("第一行\n第二行原始换行保留在对象字节中", records.single().body)
        for ((path, raw) in files) {
            assertArrayEquals("原始字节必须逐字节一致：$path", raw, store.readFileBytes(path))
        }

        val (storeR, recordsR) = VaultStore.openWithRecoveryKey(fake, VaultCrypto.formatRecoveryKey(fixture.recoveryKey))
        assertEquals(records, recordsR)
        for ((path, raw) in files) {
            assertArrayEquals(raw, storeR.readFileBytes(path))
        }
        Arrays.fill(fixture.masterKey, 0)
        Arrays.fill(fixture.recoveryKey, 0)
    }

    @Test
    fun historyRevisionsAppendAndNeverModifyHeaderOrPreviousVersions() {
        val fake = VaultTestDirectory()
        val store = VaultStore.createNew(fake, TEST_PASSWORD, uidGeneratorOf("aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb")).store
        val headerBefore = fake.bytesOf(VaultCrypto.VAULT_FILE_NAME)!!.copyOf()

        fake.nowIso = "2025-03-01T08:00:00+00:00"
        val v1 = store.save(Draft("经历", "初版虚构经历")).last()
        fake.nowIso = "2025-03-02T08:00:00+00:00"
        val v2 = store.save(Draft("经历", "第二版虚构修订", baseKey = v1.key)).last()
        fake.nowIso = "2025-03-03T08:00:00+00:00"
        val other = store.save(Draft("项目", "独立另一条记录")).last()

        assertEquals("aaaaaaaaaaaaaaaa.1", v1.key)
        assertEquals("aaaaaaaaaaaaaaaa.2", v2.key)
        assertEquals("bbbbbbbbbbbbbbbb.1", other.key)
        assertArrayEquals("头文件创建后绝不重写", headerBefore, fake.bytesOf(VaultCrypto.VAULT_FILE_NAME))

        val encFilesBefore = fake.listChildren().filter { it.name.endsWith(".enc") }.associate { doc ->
            doc.name to fake.readDocument(doc, VaultCrypto.MAX_ENVELOPE_BYTES)
        }
        assertEquals(4, encFilesBefore.size)

        val staleError = expectThrows(IllegalArgumentException::class.java) {
            store.save(Draft("经历", "基于旧版修订应拒绝", baseKey = v1.key))
        }
        assertTrue(staleError.message.orEmpty().contains("最新版本"))
        val wrongKindError = expectThrows(IllegalArgumentException::class.java) {
            store.save(Draft("人物", "改类型应拒绝", baseKey = v2.key))
        }
        assertTrue(wrongKindError.message.orEmpty().contains("同类型"))

        val allVersions = VaultStore.openWithPassword(fake, TEST_PASSWORD).first.open(false)
        assertEquals(3, allVersions.size)
        assertEquals(
            listOf("初版虚构经历", "第二版虚构修订"),
            allVersions.filter { it.uid == "aaaaaaaaaaaaaaaa" }.map { it.body },
        )
        for ((name, bytes) in encFilesBefore) {
            assertArrayEquals("历史版本密文对象绝不能被修改", bytes, fake.bytesOf(name))
        }
        assertArrayEquals(headerBefore, fake.bytesOf(VaultCrypto.VAULT_FILE_NAME))
        assertTrue(fake.listAllNodes().all { !it.name.contains(".tmp-") })
    }

    @Test
    fun tamperingHeaderObjectsFilenamesAndUnknownEntriesAllRejected() {
        val fake = VaultTestDirectory()
        val boot = VaultStore.createNew(fake, TEST_PASSWORD, uidGeneratorOf("0123456789abcdef"))
        boot.store.save(Draft("经历", "用于篡改测试的正文"))
        val goodVaultHeader = fake.bytesOf(VaultCrypto.VAULT_FILE_NAME)!!
        val initialGuideEnc = VaultCrypto.idToFileName(VaultCrypto.parseVaultFile(goodVaultHeader).initialIds.single())
        val targetEnc = fake.rootNames().single { it.endsWith(".enc") && it != initialGuideEnc }
        val goodEncBytes = fake.bytesOf(targetEnc)!!

        fake.replaceBytes(targetEnc, goodEncBytes.copyOf().also { it[it.size - 1] = (it.last() + 1).toByte() })
        expectThrows(VaultException::class.java) { VaultStore.openWithPassword(fake, TEST_PASSWORD) }
        expectThrows(VaultException::class.java) { boot.store.open(false) }
        expectThrows(VaultException::class.java) { boot.store.save(Draft("经历", "篡改后不可继续保存")) }
        fake.replaceBytes(targetEnc, goodEncBytes)

        fake.replaceBytes(targetEnc, goodEncBytes.copyOf().also { it[0] = (it[0] + 1).toByte() })
        expectThrows(VaultException::class.java) {
            VaultStore.openWithRecoveryKey(fake, VaultCrypto.formatRecoveryKey(boot.recoveryKey))
        }
        fake.replaceBytes(targetEnc, goodEncBytes)

        val swappedChar = if (targetEnc[0] == 'a') 'b' else 'a'
        val wrongName = "$swappedChar${targetEnc.substring(1)}"
        fake.renameDocument(fake.findDocByPath(targetEnc)!!, wrongName)
        expectThrows(VaultException::class.java) { VaultStore.openWithPassword(fake, TEST_PASSWORD) }
        fake.renameDocument(fake.findDocByPath(wrongName)!!, targetEnc)

        val tamperedBody = goodVaultHeader.copyOf().also { it[30] = (it[30] + 1).toByte() }
        fake.replaceBytes(VaultCrypto.VAULT_FILE_NAME, tamperedBody)
        expectThrows(VaultException::class.java) { VaultStore.openWithPassword(fake, TEST_PASSWORD) }

        val tamperedSlot = goodVaultHeader.copyOf().also { it[it.size - 1] = (it.last() + 1).toByte() }
        fake.replaceBytes(VaultCrypto.VAULT_FILE_NAME, tamperedSlot)
        expectThrows(VaultException::class.java) {
            VaultStore.openWithRecoveryKey(fake, VaultCrypto.formatRecoveryKey(boot.recoveryKey))
        }

        fake.replaceBytes(VaultCrypto.VAULT_FILE_NAME, goodVaultHeader.copyOf(goodVaultHeader.size - 1))
        expectThrows(VaultException::class.java) { VaultStore.openWithPassword(fake, TEST_PASSWORD) }
        fake.replaceBytes(VaultCrypto.VAULT_FILE_NAME, goodVaultHeader)

        for (badExtra in listOf("档案格式.md", ".DS_Store", "0123456789abcdef.9.md", "abc.enc", "ABCDEF00.enc")) {
            fake.putFile(badExtra, "明文不应存在".toByteArray(Charsets.UTF_8))
            expectThrows(VaultException::class.java) { VaultStore.openWithPassword(fake, TEST_PASSWORD) }
            expectThrows(VaultException::class.java) { boot.store.open(false) }
            fake.removePath(badExtra)
        }
        fake.putDir("附件")
        expectThrows(VaultException::class.java) { VaultStore.openWithPassword(fake, TEST_PASSWORD) }
        fake.removePath("附件")

        fake.markLink(targetEnc, true)
        expectThrows(VaultException::class.java) { VaultStore.openWithPassword(fake, TEST_PASSWORD) }
        fake.markLink(targetEnc, false)

        fake.markLink(VaultCrypto.VAULT_FILE_NAME, true)
        expectThrows(VaultException::class.java) { VaultStore.openWithPassword(fake, TEST_PASSWORD) }
        fake.markLink(VaultCrypto.VAULT_FILE_NAME, false)

        val savedGuideBytes = fake.bytesOf(initialGuideEnc)!!
        fake.removePath(initialGuideEnc)
        expectThrows(VaultException::class.java) { VaultStore.openWithPassword(fake, TEST_PASSWORD) }
        fake.putFile(initialGuideEnc, savedGuideBytes)
        assertEquals(1, VaultStore.openWithPassword(fake, TEST_PASSWORD).second.size)

        fake.removePath(targetEnc)
        val afterAppendedDeleted = VaultStore.openWithPassword(fake, TEST_PASSWORD)
        assertTrue(afterAppendedDeleted.second.isEmpty())
        assertEquals(0, fake.deleteCalls)
    }

    @Test
    fun idRecomputationRejectsValidGcmEnvelopeBoundToWrongId() {
        val fake = VaultTestDirectory()
        val guideRaw = "# MyLifeOS 档案 · 第 1 版\n\n测试说明\n".toByteArray(Charsets.UTF_8)
        val fixture = seedVaultFixture(fake, TEST_PASSWORD, mapOf(ArchiveCodec.GUIDE_NAME to guideRaw))
        val master = fixture.masterKey
        val salt = fixture.header.salt

        val victimPath = "aaaaaaaaaaaaaaaa.1.md"
        val victimId = VaultCrypto.computeObjectId(master, victimPath)
        val actualPath = "bbbbbbbbbbbbbbbb.1.md"
        val plain = VaultCrypto.packObjectPlaintext(actualPath, markdownBytes("经历", "被伪装路径的记录"))
        val envelopeWithVictimAad = VaultCrypto.seal(master, plain, VaultCrypto.objectAad(salt, victimId))
        plain.fill(0)
        fake.putFile(VaultCrypto.idToFileName(victimId), envelopeWithVictimAad)

        val error = expectThrows(VaultException::class.java) {
            VaultStore.openWithPassword(fake, TEST_PASSWORD)
        }
        assertTrue(error.message.orEmpty().contains("ID 与相对路径不匹配"))
        Arrays.fill(fixture.masterKey, 0)
        Arrays.fill(fixture.recoveryKey, 0)
    }

    @Test
    fun outsideHeaderOnlyAppendedValidRecordsAllowedAndBusinessRulesEnforced() {
        val guideRaw = "# MyLifeOS 档案 · 第 1 版\n\n说明\n".toByteArray(Charsets.UTF_8)
        val validExtraRecord = markdownBytes("经历", "外部追加的合法虚构记录")

        val okDir = VaultTestDirectory()
        seedVaultFixture(
            okDir,
            TEST_PASSWORD,
            mapOf(ArchiveCodec.GUIDE_NAME to guideRaw),
            extraNonManifest = listOf("aaaaaaaaaaaaaaaa.1.md" to validExtraRecord),
        )
        val opened = VaultStore.openWithPassword(okDir, TEST_PASSWORD)
        assertEquals(1, opened.second.size)
        assertEquals("aaaaaaaaaaaaaaaa.1", opened.second.single().key)

        val attachmentExtra = VaultTestDirectory()
        seedVaultFixture(
            attachmentExtra,
            TEST_PASSWORD,
            mapOf(ArchiveCodec.GUIDE_NAME to guideRaw),
            extraNonManifest = listOf("附件/后加附件.txt" to "不允许后加附件".toByteArray(Charsets.UTF_8)),
        )
        expectThrows(VaultException::class.java) { VaultStore.openWithPassword(attachmentExtra, TEST_PASSWORD) }

        val missingGuideInH = VaultTestDirectory()
        seedVaultFixture(missingGuideInH, TEST_PASSWORD, mapOf("0123456789abcdef.1.md" to markdownBytes("经历", "正文")))
        expectThrows(VaultException::class.java) { VaultStore.openWithPassword(missingGuideInH, TEST_PASSWORD) }

        val badGuidePrefix = VaultTestDirectory()
        seedVaultFixture(badGuidePrefix, TEST_PASSWORD, mapOf(ArchiveCodec.GUIDE_NAME to "# 别的说明\n".toByteArray(Charsets.UTF_8)))
        expectThrows(IllegalStateException::class.java) { VaultStore.openWithPassword(badGuidePrefix, TEST_PASSWORD) }

        val badLinkRecord = VaultTestDirectory()
        seedVaultFixture(
            badLinkRecord,
            TEST_PASSWORD,
            mapOf(
                ArchiveCodec.GUIDE_NAME to guideRaw,
                "0123456789abcdef.1.md" to markdownBytes("判断", "引用不存在经历", state = "待确认", links = listOf("1111111111111111.1")),
            ),
        )
        expectThrows(IllegalArgumentException::class.java) { VaultStore.openWithPassword(badLinkRecord, TEST_PASSWORD) }
    }

    @Test
    fun pathConflictsInsideValidVaultRejectedOnOpen() {
        val guideRaw = "# MyLifeOS 档案 · 第 1 版\n\n说明\n".toByteArray(Charsets.UTF_8)
        val conflictingPairs = listOf(
            "附件/A.txt" to "附件/a.txt",
            "附件/café.txt" to "附件/cafe\u0301.txt",
            "附件/node" to "附件/node/child.txt",
            "附件/ΟΣ.txt" to "附件/οσ.txt",
        )
        for ((p1, p2) in conflictingPairs) {
            val dir = VaultTestDirectory()
            seedVaultFixture(
                dir,
                TEST_PASSWORD,
                mapOf(ArchiveCodec.GUIDE_NAME to guideRaw, p1 to byteArrayOf(1), p2 to byteArrayOf(2)),
            )
            expectThrows(VaultException::class.java) { VaultStore.openWithPassword(dir, TEST_PASSWORD) }
        }

        val sigmaAllowed = VaultTestDirectory()
        seedVaultFixture(
            sigmaAllowed,
            TEST_PASSWORD,
            mapOf(ArchiveCodec.GUIDE_NAME to guideRaw, "附件/ς.txt" to byteArrayOf(1), "附件/σ.txt" to byteArrayOf(2)),
        )
        assertEquals(1, VaultStore.openWithPassword(sigmaAllowed, TEST_PASSWORD).first.readFileBytes("附件/ς.txt").size)
    }

    @Test
    fun atomicPublishFailuresNeverOverwriteExisting() {
        val fake = VaultTestDirectory()
        val store = VaultStore.createNew(fake, TEST_PASSWORD, uidGeneratorOf("aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb")).store
        store.save(Draft("经历", "原始已保存记录"))
        val headerBefore = fake.bytesOf(VaultCrypto.VAULT_FILE_NAME)!!.copyOf()
        val encBefore = fake.listChildren().filter { it.name.endsWith(".enc") }
            .associate { it.name to fake.readDocument(it, VaultCrypto.MAX_ENVELOPE_BYTES) }

        fake.writeCorrupts = true
        expectThrows(IllegalStateException::class.java) {
            store.save(Draft("项目", "写入损坏临时文件应失败并清理"))
        }
        fake.writeCorrupts = false
        assertNoLeftoverTempAndUnchanged(fake, headerBefore, encBefore)

        fake.renameMode = VaultTestDirectory.RenameMode.FAIL
        val deletesBeforeRename = fake.deleteCalls
        val failError = expectThrows(IllegalStateException::class.java) {
            store.save(Draft("项目", "重命名失败不伪成功"))
        }
        assertTrue(failError.message.orEmpty().contains("发布结果不确定"))
        assertEquals(deletesBeforeRename, fake.deleteCalls)
        assertPreexistingBytesUnchanged(fake, headerBefore, encBefore)
        val leftoverTemp = fake.rootNames().single { it.contains(".tmp-") }
        expectThrows(VaultException::class.java) { VaultStore.openWithPassword(fake, TEST_PASSWORD) }
        fake.removePath(leftoverTemp)
        fake.renameMode = VaultTestDirectory.RenameMode.NORMAL
        assertEquals(1, store.open(false).size)

        fake.renameMode = VaultTestDirectory.RenameMode.AUTO_RENAME
        expectThrows(IllegalStateException::class.java) {
            store.save(Draft("项目", "自动改名视为覆盖失败"))
        }
        assertPreexistingBytesUnchanged(fake, headerBefore, encBefore)
        expectThrows(VaultException::class.java) { VaultStore.openWithPassword(fake, TEST_PASSWORD) }

        fake.renameMode = VaultTestDirectory.RenameMode.NORMAL
        fake.replaceBytes(VaultCrypto.VAULT_FILE_NAME, headerBefore.copyOf().also { it[28] = (it[28] + 1).toByte() })
        expectThrows(VaultException::class.java) { store.save(Draft("项目", "会话内头被改则拒写")) }
        fake.replaceBytes(VaultCrypto.VAULT_FILE_NAME, headerBefore)
    }

    @Test
    fun creationWritesHeaderLastAndRejectsInvalidTargetBeforeWriting() {
        val fake = VaultTestDirectory()
        fake.writeFailAtCall = 1
        expectThrows(Exception::class.java) { VaultStore.createNew(fake, TEST_PASSWORD) }
        assertFalse(fake.rootNames().contains(VaultCrypto.VAULT_FILE_NAME))
        expectThrows(Exception::class.java) { VaultStore.openWithPassword(fake, TEST_PASSWORD) }

        val badAsset = VaultTestDirectory()
        badAsset.guideAsset = "# 非规范说明\n".toByteArray(Charsets.UTF_8)
        expectThrows(IllegalArgumentException::class.java) { VaultStore.createNew(badAsset, TEST_PASSWORD) }
        assertEquals(0, badAsset.nodeCount())

        val nonEmpty = VaultTestDirectory()
        nonEmpty.putFile("随手放的文件.txt", "原有内容".toByteArray(Charsets.UTF_8))
        expectThrows(IllegalStateException::class.java) { VaultStore.createNew(nonEmpty, TEST_PASSWORD) }
        assertEquals("原有内容", nonEmpty.bytesOf("随手放的文件.txt")!!.toString(Charsets.UTF_8))

        val shortPassword = VaultTestDirectory()
        expectThrows(IllegalArgumentException::class.java) { VaultStore.createNew(shortPassword, "太短123") }
        assertEquals(0, shortPassword.nodeCount())
    }

    @Test
    fun refreshReadsExternalAppendsAndManualLockWipesSessionAccess() {
        val fake = VaultTestDirectory()
        val fixture = seedVaultFixture(
            fake,
            TEST_PASSWORD,
            mapOf(ArchiveCodec.GUIDE_NAME to "# MyLifeOS 档案 · 第 1 版\n\n说明\n".toByteArray(Charsets.UTF_8)),
        )
        val (store, initialRecords) = VaultStore.openWithPassword(fake, TEST_PASSWORD, uidGeneratorOf("1111111111111111"))
        assertTrue(initialRecords.isEmpty())

        fake.nowIso = "2025-05-01T10:00:00+00:00"
        store.save(Draft("经历", "通过会话保存"))
        assertEquals(1, store.open(false).size)

        val extPath = "2222222222222222.1.md"
        val extId = VaultCrypto.computeObjectId(fixture.masterKey, extPath)
        val plain = VaultCrypto.packObjectPlaintext(extPath, markdownBytes("经历", "外部客户端追加的记录"))
        val env = VaultCrypto.seal(fixture.masterKey, plain, VaultCrypto.objectAad(fixture.header.salt, extId))
        plain.fill(0)
        fake.putFile(VaultCrypto.idToFileName(extId), env)

        val refreshed = store.open(false)
        assertEquals(2, refreshed.size)
        assertTrue(refreshed.any { it.body == "外部客户端追加的记录" })
        assertEquals(2, VaultStore.openWithPassword(fake, TEST_PASSWORD).second.size)

        store.wipeMasterKey()
        expectThrows(IllegalStateException::class.java) { store.open(false) }
        expectThrows(IllegalStateException::class.java) { store.save(Draft("经历", "锁定后不可写")) }
        assertEquals(2, VaultStore.openWithRecoveryKey(fake, VaultCrypto.formatRecoveryKey(fixture.recoveryKey)).second.size)
        Arrays.fill(fixture.masterKey, 0)
        Arrays.fill(fixture.recoveryKey, 0)
    }
}
