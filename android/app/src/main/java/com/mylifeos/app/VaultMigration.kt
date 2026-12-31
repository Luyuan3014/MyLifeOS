package com.mylifeos.app

import java.security.MessageDigest
import java.util.ArrayDeque
import java.util.Arrays

internal object VaultMigration {
    private class SourceEntry(
        val relativePath: String,
        val document: ArchiveDocument,
    )

    private class PlannedObject(
        val entry: SourceEntry,
        val id: ByteArray,
    ) {
        val physicalName: String get() = VaultCrypto.idToFileName(id)
    }

    fun verifyMigrationTargets(sourceDir: ArchiveDirectory, targetDir: ArchiveDirectory) {
        checkTargets(sourceDir, targetDir)
    }

    fun migrateToEmptyEncryptedVault(
        sourceDir: ArchiveDirectory,
        targetDir: ArchiveDirectory,
        password: String,
        uidGenerator: () -> String = { randomArchiveUid() },
    ): VaultBootstrap {
        val passwordBytes = VaultCrypto.validateNewPassword(password)
        val (sourceRoot, targetRoot) = try {
            checkTargets(sourceDir, targetDir)
        } catch (error: Throwable) {
            passwordBytes.fill(0)
            throw error
        }

        val sourceEntries = collectSourceEntries(sourceDir, sourceRoot)
        validateSourceBusinessRules(sourceDir, sourceEntries)

        val sourceByPath = sourceEntries.associateBy { it.relativePath }
        val salt = VaultCrypto.randomBytes(VaultCrypto.SALT_BYTES)
        val master = VaultCrypto.randomBytes(VaultCrypto.KEY_BYTES)
        val recovery = VaultCrypto.randomBytes(VaultCrypto.KEY_BYTES)
        var succeeded = false
        try {
            val planned = sourceEntries
                .map { entry -> PlannedObject(entry, VaultCrypto.computeObjectId(master, entry.relativePath)) }
                .sortedWith { left, right -> VaultCrypto.compareIdsUnsigned(left.id, right.id) }
            val headerH = VaultCrypto.buildHeaderH(salt, planned.map { it.id })
            val vaultFile = try {
                val k = VaultCrypto.derivePasswordKey(passwordBytes, salt)
                try {
                    val wrapK = VaultCrypto.seal(k, master, VaultCrypto.slotAad(headerH, 0x50))
                    val wrapR = VaultCrypto.seal(recovery, master, VaultCrypto.slotAad(headerH, 0x52))
                    if (wrapK.size != VaultCrypto.WRAP_BYTES || wrapR.size != VaultCrypto.WRAP_BYTES) {
                        throw VaultException("封装主密钥失败。")
                    }
                    headerH + wrapK + wrapR
                } finally {
                    k.fill(0)
                }
            } finally {
                passwordBytes.fill(0)
            }

            val verifyTargetRoot: (String) -> Unit = { expectedId ->
                val current = targetDir.verifyRoot()
                if (current.id != expectedId || current.isLink || !current.isDirectory) {
                    throw IllegalStateException("目标目录在迁移过程中发生变化，已中止迁移。")
                }
            }

            for (item in planned) {
                if (targetDir.listChildren().any { it.name == VaultCrypto.VAULT_FILE_NAME }) {
                    throw VaultException("目标目录在迁移过程中出现了头文件，已中止迁移。")
                }
                val raw = readSourceBytes(sourceDir, item.entry)
                val plain = VaultCrypto.packObjectPlaintext(item.entry.relativePath, raw)
                raw.fill(0)
                val envelope = try {
                    VaultCrypto.seal(
                        master,
                        plain,
                        VaultCrypto.objectAad(salt, item.id),
                        failureMessage = "迁移加密对象失败。",
                    )
                } finally {
                    plain.fill(0)
                }
                ArchiveAtomicPublisher.publish(
                    targetDir,
                    item.physicalName,
                    envelope,
                    "application/octet-stream",
                    targetRoot.id,
                    verifyTargetRoot,
                    tempSuffix = ".vaulttmp",
                    maxBytes = VaultCrypto.MAX_ENVELOPE_BYTES,
                )
            }

            val expectedPhysicalNames = planned.mapTo(HashSet()) { it.physicalName }
            val targetDocsBeforeHeader = targetDir.listChildren()
            val actualNamesBeforeHeader = targetDocsBeforeHeader.mapTo(HashSet()) { it.name }
            if (actualNamesBeforeHeader.size != targetDocsBeforeHeader.size ||
                actualNamesBeforeHeader != expectedPhysicalNames
            ) {
                throw VaultException("目标加密对象清单核对不一致，已拒绝发布头文件。")
            }

            ArchiveAtomicPublisher.publish(
                targetDir,
                VaultCrypto.VAULT_FILE_NAME,
                vaultFile,
                "application/octet-stream",
                targetRoot.id,
                verifyTargetRoot,
                tempSuffix = ".vaulttmp",
                maxBytes = VaultCrypto.MAX_VAULT_FILE_BYTES,
            )

            val (sessionStore, records) = verifyMigratedVault(
                sourceDir,
                targetDir,
                password,
                sourceByPath,
                sourceEntries,
                recovery,
                master,
                uidGenerator,
            )

            succeeded = true
            return VaultBootstrap(sessionStore, records, recovery)
        } catch (error: Throwable) {
            if (error is VaultException) throw error
            throw VaultException(error.message ?: "迁移失败，未伪报成功；源目录保持原样。", error)
        } finally {
            passwordBytes.fill(0)
            Arrays.fill(master, 0)
            if (!succeeded) {
                Arrays.fill(recovery, 0)
            }
        }
    }

    private fun verifyMigratedVault(
        sourceDir: ArchiveDirectory,
        targetDir: ArchiveDirectory,
        password: String,
        sourceByPath: Map<String, SourceEntry>,
        sourceEntries: List<SourceEntry>,
        recovery: ByteArray,
        master: ByteArray,
        uidGenerator: () -> String,
    ): Pair<VaultStore, List<ArchiveRecord>> {
        val (coldStore, coldRecords) = VaultStore.openWithPassword(targetDir, password, uidGenerator)
        try {
            val reopenedHeaderBytes = readHeaderFileBytes(targetDir)
            val reopenedHeader = VaultCrypto.parseVaultFile(reopenedHeaderBytes)
            if (reopenedHeader.initialIds.size != sourceEntries.size || coldRecords.size != sourceEntries.count {
                    VaultCrypto.isRecordPath(it.relativePath)
                }
            ) {
                throw VaultException("重开后的对象或记录数量与源不一致，迁移失败。")
            }
            val recoveredMaster = VaultCrypto.open(
                recovery,
                reopenedHeader.wrapByRecovery,
                VaultCrypto.slotAad(reopenedHeader.headerH, 0x52),
                "迁移后恢复密钥槽位核对失败。",
            )
            try {
                if (!MessageDigest.isEqual(recoveredMaster, master)) {
                    throw VaultException("恢复密钥解出的主密钥不一致，迁移失败。")
                }
            } finally {
                Arrays.fill(recoveredMaster, 0)
            }

            for (entry in sourceEntries) {
                val srcBytes = readSourceBytes(sourceDir, sourceByPath.getValue(entry.relativePath))
                val dstBytes = try {
                    coldStore.readFileBytes(entry.relativePath)
                } catch (error: Throwable) {
                    srcBytes.fill(0)
                    throw VaultException("重开目标库读取对象失败，逐字节核对未通过，迁移失败。", error)
                }
                try {
                    if (!srcBytes.contentEquals(dstBytes)) {
                        throw VaultException("迁移重开后逐字节核对不一致，迁移失败；源目录未修改。")
                    }
                } finally {
                    srcBytes.fill(0)
                    dstBytes.fill(0)
                }
            }

            val targetNamesAfter = targetDir.listChildren().map { it.name }
            val expectedNames = sourceEntries.mapTo(HashSet()) {
                VaultCrypto.idToFileName(VaultCrypto.computeObjectId(master, it.relativePath))
            } + VaultCrypto.VAULT_FILE_NAME
            if (targetNamesAfter.size != expectedNames.size || targetNamesAfter.toSet() != expectedNames) {
                throw VaultException("迁移核对后目标目录出现额外文件，迁移结果不可信。")
            }
            return coldStore to coldRecords
        } catch (error: Throwable) {
            coldStore.wipeMasterKey()
            throw error
        }
    }

    private fun checkTargets(
        sourceDir: ArchiveDirectory,
        targetDir: ArchiveDirectory,
    ): Pair<ArchiveDocument, ArchiveDocument> {
        val sourceRoot = sourceDir.verifyRoot()
        val targetRoot = targetDir.verifyRoot()
        if (!sourceRoot.isDirectory || sourceRoot.isLink) throw VaultException("源档案目录不是普通文件夹或存在链接。")
        if (!targetRoot.isDirectory || targetRoot.isLink) throw VaultException("目标目录不是普通文件夹或存在链接。")

        if (rootsOverlap(sourceDir.isolationKey(), targetDir.isolationKey()) ||
            sourceRoot.id.equals(targetRoot.id, ignoreCase = true)
        ) {
            throw IllegalArgumentException("源目录与目标目录相同、互相包含或指向同一位置，已拒绝迁移。")
        }
        if (targetDir.listChildren().isNotEmpty()) {
            throw IllegalStateException("迁移目标文件夹必须是已经存在的空文件夹。")
        }
        return sourceRoot to targetRoot
    }

    private fun collectSourceEntries(
        sourceDir: ArchiveDirectory,
        sourceRoot: ArchiveDocument,
    ): List<SourceEntry> {
        val rootChildren = sourceDir.listChildren()
        assertUniqueChildren(rootChildren)
        val entries = ArrayList<SourceEntry>()
        val stack = ArrayDeque<Pair<ArchiveDocument, String>>()
        var guideCount = 0

        for (child in rootChildren) {
            if (child.isLink) throw VaultException("源目录包含链接或重解析点，已拒绝迁移。")
            if (child.isDirectory) {
                if (child.name != "附件") {
                    throw VaultException("源目录包含非附件的未知文件夹，为避免漏迁已拒绝迁移。")
                }
                stack.addLast(child to "附件")
            } else {
                if (child.name == ArchiveCodec.GUIDE_NAME) {
                    guideCount++
                } else if (!VaultCrypto.isRecordPath(child.name)) {
                    throw VaultException("源目录包含非说明或合法编号的未知文件，为避免漏迁已拒绝迁移。")
                }
                try {
                    VaultCrypto.validateVaultPath(child.name)
                } catch (error: IllegalArgumentException) {
                    throw VaultException(error.message ?: "源文件名不符合安全规则。", error)
                }
                checkSourceSize(child)
                entries.add(SourceEntry(child.name, child))
            }
        }

        val visitedDirs = HashSet<String>()
        visitedDirs.add(sourceRoot.id)
        while (stack.isNotEmpty()) {
            val (dirDoc, dirRel) = stack.removeFirst()
            if (!visitedDirs.add(dirDoc.id)) {
                throw VaultException("附件目录存在循环或重复引用，已拒绝迁移。")
            }
            val children = sourceDir.listChildren(dirDoc)
            assertUniqueChildren(children)
            for (child in children) {
                if (child.isLink) throw VaultException("附件目录包含链接或重解析点，已拒绝迁移。")
                val relPath = "$dirRel/${child.name}"
                if (child.isDirectory) {
                    try {
                        VaultCrypto.validateSegment(child.name)
                    } catch (error: IllegalArgumentException) {
                        throw VaultException("附件目录名不符合安全规则：${child.name}", error)
                    }
                    if (relPath.toByteArray(Charsets.UTF_8).size > VaultCrypto.MAX_PATH_UTF8_BYTES) {
                        throw VaultException("附件目录路径超过 4096 字节上限。")
                    }
                    stack.addLast(child to relPath)
                } else {
                    try {
                        VaultCrypto.validateVaultPath(relPath)
                    } catch (error: IllegalArgumentException) {
                        throw VaultException(error.message ?: "附件路径不符合安全规则。", error)
                    }
                    checkSourceSize(child)
                    entries.add(SourceEntry(relPath, child))
                }
            }
        }

        if (guideCount != 1) throw IllegalStateException("源目录缺少唯一的档案格式说明，无法迁移。")
        if (entries.size !in VaultCrypto.MIN_INITIAL_OBJECTS..VaultCrypto.MAX_INITIAL_OBJECTS) {
            throw VaultException("源文件总数超过初始清单 100000 个对象的上限，无法迁移。")
        }
        try {
            VaultCrypto.validatePathSet(entries.map { it.relativePath })
        } catch (error: IllegalArgumentException) {
            throw VaultException(error.message ?: "源文件路径存在冲突。", error)
        }
        return entries
    }

    private fun validateSourceBusinessRules(
        sourceDir: ArchiveDirectory,
        sourceEntries: List<SourceEntry>,
    ) {
        val guideEntry = sourceEntries.firstOrNull { it.relativePath == ArchiveCodec.GUIDE_NAME }
            ?: throw IllegalStateException("源目录缺少档案格式说明。")
        val guideBytes = readSourceBytes(sourceDir, guideEntry)
        val guideText = ArchiveCodec.decodeUtf8(guideBytes, "源档案格式说明不是有效 UTF-8。")
        if (!guideText.startsWith(ArchiveCodec.GUIDE_PREFIX)) {
            throw IllegalStateException("源档案格式说明不是兼容的第 1 版格式，已拒绝迁移。")
        }

        val records = ArrayList<ArchiveRecord>()
        for (entry in sourceEntries) {
            val parsed = ArchiveCodec.classifyFilename(entry.relativePath)
            if (parsed is ArchiveCodec.FilenameResult.Valid) {
                val bytes = readSourceBytes(sourceDir, entry)
                val record = ArchiveCodec.readRecord(entry.relativePath, parsed.uid, parsed.version, bytes)
                records.add(record.copy(body = ArchiveCodec.normalizeNewlines(record.body)))
            }
        }
        if (records.size > ArchiveCodec.MAX_RECORDS) {
            throw VaultException("源档案记录版本数量超过 10000 上限，已拒绝迁移。")
        }
        val byKey = records.associateBy { it.key }
        for (record in records) ArchiveCodec.validateRecord(record, byKey)
    }

    private fun readSourceBytes(directory: ArchiveDirectory, entry: SourceEntry): ByteArray {
        val current = directory.statDocument(entry.document.id)
            ?: throw VaultException("迁移期间源文件消失，已中止迁移。")
        if (current.isDirectory || current.isLink || current.name != entry.document.name) {
            throw VaultException("迁移期间源文件被替换为目录、链接或非同名项，已中止迁移。")
        }
        checkSourceSize(current)
        val bytes = directory.readDocument(current, VaultCrypto.MAX_FILE_BYTES)
        if (bytes.size > VaultCrypto.MAX_FILE_BYTES) {
            throw VaultException("源文件超过单对象 268435456 字节上限。")
        }
        return bytes
    }

    private fun checkSourceSize(doc: ArchiveDocument) {
        val size = doc.size
        if (size != null && (size < 0L || size > VaultCrypto.MAX_FILE_BYTES.toLong())) {
            throw VaultException("源文件大小无效或超过单对象 268435456 字节上限。")
        }
    }

    private fun assertUniqueChildren(children: List<ArchiveDocument>) {
        val ids = HashSet<String>()
        val names = HashSet<String>()
        for (doc in children) {
            if (!ids.add(doc.id) || !names.add(doc.name)) {
                throw VaultException("源目录包含重复条目。")
            }
        }
    }

    private fun readHeaderFileBytes(directory: ArchiveDirectory): ByteArray {
        val docs = directory.listChildren()
        val vaultDocs = docs.filter { it.name == VaultCrypto.VAULT_FILE_NAME }
        if (vaultDocs.size != 1) throw VaultException("迁移后重开未找到唯一头文件。")
        return directory.readDocument(vaultDocs.single(), VaultCrypto.MAX_VAULT_FILE_BYTES)
    }

    private fun normalizeIsolation(key: String): String = key.replace('\\', '/').trimEnd('/')

    private fun rootsOverlap(rawA: String, rawB: String): Boolean {
        val a = normalizeIsolation(rawA)
        val b = normalizeIsolation(rawB)
        if (a.isEmpty() || b.isEmpty()) return true
        if (a.equals(b, ignoreCase = true)) return true
        val prefixA = if (a.endsWith(':')) a else "$a/"
        val prefixB = if (b.endsWith(':')) b else "$b/"
        return a.startsWith(prefixB, ignoreCase = true) || b.startsWith(prefixA, ignoreCase = true)
    }
}
