package com.mylifeos.app

import android.content.Context
import android.net.Uri
import java.security.MessageDigest
import java.util.Arrays

internal class VaultBootstrap(
    val store: VaultStore,
    val records: List<ArchiveRecord>,
    val recoveryKey: ByteArray,
)

internal class VaultStore internal constructor(
    private val directory: ArchiveDirectory,
    private val masterKey: ByteArray,
    private val uidGenerator: () -> String = { randomArchiveUid() },
) {
    constructor(context: Context, tree: Uri, masterKey: ByteArray) : this(
        ArchiveSafDirectory(context, tree),
        masterKey,
    )

    private var rootId: String? = null
    private var vaultDocId: String? = null
    private var headerFileBytes: ByteArray? = null
    private var salt: ByteArray? = null
    private val knownObjectDocIds = LinkedHashMap<String, String>()
    private var wiped = false

    fun open(): List<ArchiveRecord> {
        ensureUsable()
        val root = directory.verifyRoot()
        val snapshot = loadSnapshot(root)
        rememberSnapshot(root, snapshot)
        return snapshot.records
    }

    fun save(draft: Draft): List<ArchiveRecord> {
        ensureUsable()
        val root = directory.verifyRoot()
        ensureSameRoot(root)
        val docs = directory.listChildren()
        val snapshot = loadSnapshot(root)
        if (snapshot.records.size >= ArchiveCodec.MAX_RECORDS) {
            throw IllegalArgumentException("档案记录数量已达上限（10000 条），请先整理或新建档案。")
        }
        val (candidate, markdownBytes) = prepareArchiveSave(
            draft,
            snapshot.records,
            snapshot.logicalPaths,
            directory.nowLocalIso(),
            uidGenerator,
        )
        val targetName = "${candidate.key}.md"
        val objectId = VaultCrypto.computeObjectId(masterKey, targetName)
        val physicalName = VaultCrypto.idToFileName(objectId)
        if (docs.any { it.name == physicalName || it.name == targetName }) {
            throw IllegalStateException("目标版本已存在，无法覆盖。")
        }

        val plain = VaultCrypto.packObjectPlaintext(targetName, markdownBytes)
        markdownBytes.fill(0)
        val envelope = try {
            VaultCrypto.seal(
                masterKey,
                plain,
                VaultCrypto.objectAad(snapshot.salt, objectId),
                failureMessage = "档案加密失败。",
            )
        } finally {
            plain.fill(0)
        }

        verifyBeforePublish(root.id, snapshot.vaultDoc.id, physicalName)
        val published = ArchiveAtomicPublisher.publish(
            directory,
            physicalName,
            envelope,
            "application/octet-stream",
            root.id,
            ::verifyRootId,
            tempSuffix = ".vaulttmp",
            maxBytes = VaultCrypto.MAX_ENVELOPE_BYTES,
        )
        rootId = root.id
        vaultDocId = snapshot.vaultDoc.id
        headerFileBytes = snapshot.header.fileBytes
        salt = snapshot.salt
        knownObjectDocIds.clear()
        knownObjectDocIds.putAll(snapshot.physicalDocIds)
        knownObjectDocIds[physicalName] = published.id
        return snapshot.records + candidate
    }

    internal fun readFileBytes(relativePath: String): ByteArray {
        ensureUsable()
        VaultCrypto.validateVaultPath(relativePath)
        val sessionSalt = salt ?: throw IllegalStateException("加密档案尚未打开。")
        val root = directory.verifyRoot()
        ensureSameRoot(root)
        val id32 = VaultCrypto.computeObjectId(masterKey, relativePath)
        val physicalName = VaultCrypto.idToFileName(id32)
        val doc = directory.listChildren().firstOrNull { it.name == physicalName }
            ?: throw VaultException("未找到对应的档案对象。")
        if (doc.isDirectory || doc.isLink) {
            throw VaultException("档案对象不是普通文件或存在链接。")
        }
        val envelope = directory.readDocument(doc, VaultCrypto.MAX_ENVELOPE_BYTES)
        val plain = VaultCrypto.open(
            masterKey,
            envelope,
            VaultCrypto.objectAad(sessionSalt, id32),
            "档案对象认证失败或已损坏。",
        )
        val decrypted = VaultCrypto.parseObjectPlaintext(plain)
        try {
            if (decrypted.path != relativePath) {
                throw VaultException("档案对象路径与请求路径不一致。")
            }
            return decrypted.toByteArray()
        } finally {
            decrypted.wipe()
        }
    }

    internal fun wipeMasterKey() {
        Arrays.fill(masterKey, 0)
        wiped = true
        knownObjectDocIds.clear()
        headerFileBytes = null
        salt = null
    }

    private fun loadSnapshot(root: ArchiveDocument): VaultSnapshot {
        ensureSameRoot(root)
        if (root.isLink || !root.isDirectory) {
            throw VaultException("档案根目录无效或为链接。")
        }
        val docs = directory.listChildren()
        val docsById = docs.associateBy { it.id }
        if (docsById.size != docs.size) {
            throw IllegalStateException("读取档案目录失败：存储提供方返回了重复文件条目。")
        }
        val names = HashSet<String>()
        for (doc in docs) {
            if (!names.add(doc.name)) throw VaultException("加密档案目录存在重名条目。")
        }

        val vaultDocs = docs.filter { it.name == VaultCrypto.VAULT_FILE_NAME }
        if (vaultDocs.size != 1) {
            throw VaultException("未找到唯一的加密档案头文件。")
        }
        val vaultDoc = vaultDocs.single()
        if (vaultDoc.isDirectory || vaultDoc.isLink) {
            throw VaultException("加密档案头文件不是普通文件或存在链接。")
        }
        if (vaultDocId != null && vaultDocId != vaultDoc.id) {
            throw IllegalStateException("加密档案头文件已改变，请重新打开。")
        }

        val headerBytes = directory.readDocument(vaultDoc, VaultCrypto.MAX_VAULT_FILE_BYTES)
        val header = VaultCrypto.parseVaultFile(headerBytes)
        val expectedHeader = headerFileBytes
        if (expectedHeader != null && !expectedHeader.contentEquals(header.fileBytes)) {
            throw VaultException("加密档案头在当前会话期间发生变化，已拒绝操作。")
        }
        salt = header.salt

        val objectDocs = ArrayList<ArchiveDocument>()
        for (doc in docs) {
            if (doc.name == VaultCrypto.VAULT_FILE_NAME) continue
            if (doc.isDirectory || doc.isLink || !VaultCrypto.OBJECT_FILE_REGEX.matches(doc.name)) {
                throw VaultException("加密档案目录包含未知、非密文或链接条目。")
            }
            objectDocs.add(doc)
        }

        val objectsByName = objectDocs.associateBy { it.name }
        val initialHexSet = HashSet<String>(header.initialIds.size * 2)
        for (id in header.initialIds) {
            val hex = VaultCrypto.toHex(id)
            initialHexSet.add(hex)
            if (objectsByName[VaultCrypto.idToFileName(id)] == null) {
                throw VaultException("初始清单中的加密对象缺失，已拒绝打开。")
            }
        }

        val guideId = VaultCrypto.computeObjectId(masterKey, ArchiveCodec.GUIDE_NAME)
        if (VaultCrypto.toHex(guideId) !in initialHexSet) {
            throw VaultException("初始清单缺少档案说明，已拒绝打开。")
        }

        val loadedRecords = ArrayList<Pair<String, ArchiveRecord>>()
        val logicalPaths = ArrayList<String>()
        val logicalToPhysical = HashMap<String, String>()
        val physicalDocIds = LinkedHashMap<String, String>()
        var guideBytes: ByteArray? = null

        for (doc in objectDocs.sortedBy { it.name }) {
            val idHex = doc.name.removeSuffix(".enc")
            val id32 = VaultCrypto.fromHex(idHex)
            val envelope = directory.readDocument(doc, VaultCrypto.MAX_ENVELOPE_BYTES)
            val plain = VaultCrypto.open(
                masterKey,
                envelope,
                VaultCrypto.objectAad(header.salt, id32),
                "档案对象认证失败或已损坏。",
            )
            val decrypted = VaultCrypto.parseObjectPlaintext(plain)
            try {
                val path = decrypted.path
                val recomputedId = VaultCrypto.computeObjectId(masterKey, path)
                if (!MessageDigest.isEqual(recomputedId, id32)) {
                    throw VaultException("档案对象 ID 与相对路径不匹配。")
                }
                if (idHex !in initialHexSet && !VaultCrypto.isRecordPath(path)) {
                    throw VaultException("初始清单之外只允许追加合法记录对象。")
                }
                if (logicalToPhysical.put(path, doc.name) != null) {
                    throw VaultException("加密档案存在重复相对路径对象。")
                }
                physicalDocIds[doc.name] = doc.id
                logicalPaths.add(path)

                when {
                    path == ArchiveCodec.GUIDE_NAME -> {
                        val raw = decrypted.toByteArray()
                        val text = ArchiveCodec.decodeUtf8(raw, "${ArchiveCodec.GUIDE_NAME} 格式有误，请核对原件。")
                        if (!text.startsWith(ArchiveCodec.GUIDE_PREFIX)) {
                            throw IllegalStateException("未找到兼容的档案说明。请选择已有档案或空文件夹。")
                        }
                        guideBytes = raw
                    }
                    VaultCrypto.isRecordPath(path) -> {
                        val parsed = ArchiveCodec.classifyFilename(path) as ArchiveCodec.FilenameResult.Valid
                        val record = ArchiveCodec.readRecord(path, parsed.uid, parsed.version, decrypted.toByteArray())
                        loadedRecords.add(path to record.copy(body = ArchiveCodec.normalizeNewlines(record.body)))
                    }
                }
            } finally {
                decrypted.wipe()
            }
        }

        if (guideBytes == null) throw VaultException("缺少档案格式说明对象。")
        try {
            VaultCrypto.validatePathSet(logicalPaths)
        } catch (error: IllegalArgumentException) {
            throw VaultException(error.message ?: "档案相对路径冲突。", error)
        }
        if (loadedRecords.size > ArchiveCodec.MAX_RECORDS) {
            throw VaultException("档案记录版本数量超过 10000 上限。")
        }
        val records = loadedRecords.sortedBy { it.first }.map { it.second }
        val byKey = records.associateBy { it.key }
        for (record in records) ArchiveCodec.validateRecord(record, byKey)

        return VaultSnapshot(
            records = records,
            logicalPaths = logicalPaths.toSet(),
            physicalDocIds = physicalDocIds,
            vaultDoc = vaultDoc,
            header = header,
            salt = header.salt,
        )
    }

    private fun rememberSnapshot(root: ArchiveDocument, snapshot: VaultSnapshot) {
        rootId = root.id
        vaultDocId = snapshot.vaultDoc.id
        headerFileBytes = snapshot.header.fileBytes
        salt = snapshot.salt
        knownObjectDocIds.clear()
        knownObjectDocIds.putAll(snapshot.physicalDocIds)
    }

    private fun verifyBeforePublish(
        expectedRootId: String,
        expectedVaultDocId: String,
        targetPhysicalName: String,
    ) {
        verifyRootId(expectedRootId)
        val freshDocs = directory.listChildren()
        val freshById = freshDocs.associateBy { it.id }
        if (freshDocs.none { it.name == VaultCrypto.VAULT_FILE_NAME && it.id == expectedVaultDocId }) {
            throw IllegalStateException("档案目录已改变，请重新打开。")
        }
        for ((name, id) in knownObjectDocIds) {
            val doc = freshById[id]
            if (doc == null || doc.name != name) {
                throw IllegalStateException("档案目录已改变，请重新打开。")
            }
        }
        if (freshDocs.any { it.name == targetPhysicalName }) {
            throw IllegalStateException("目标版本已存在，无法覆盖。")
        }
    }

    private fun ensureUsable() {
        if (wiped || masterKey.size != VaultCrypto.KEY_BYTES) {
            throw IllegalStateException("加密会话已锁定，请重新解锁。")
        }
    }

    private fun ensureSameRoot(root: ArchiveDocument) {
        val expected = rootId
        if (expected != null && expected != root.id) {
            throw IllegalStateException("档案目录已改变，请重新打开。")
        }
    }

    private fun verifyRootId(expectedRootId: String) {
        ensureUsable()
        val root = directory.verifyRoot()
        if (root.id != expectedRootId || root.isLink || !root.isDirectory) {
            throw IllegalStateException("档案目录已改变，请重新打开。")
        }
        ensureSameRoot(root)
    }

    private class VaultSnapshot(
        val records: List<ArchiveRecord>,
        val logicalPaths: Set<String>,
        val physicalDocIds: Map<String, String>,
        val vaultDoc: ArchiveDocument,
        val header: VaultHeader,
        val salt: ByteArray,
    )

    companion object {
        fun openWithPassword(
            directory: ArchiveDirectory,
            password: String,
            uidGenerator: () -> String = { randomArchiveUid() },
        ): Pair<VaultStore, List<ArchiveRecord>> {
            VaultCrypto.passwordBytesForUnlock(password).fill(0)
            val header = readHeader(directory)
            return unlockAndLoad(directory, header, uidGenerator) { h ->
                val pwd = VaultCrypto.passwordBytesForUnlock(password)
                val k = try {
                    VaultCrypto.derivePasswordKey(pwd, h.salt)
                } finally {
                    pwd.fill(0)
                }
                try {
                    VaultCrypto.open(k, h.wrapByPassword, VaultCrypto.slotAad(h.headerH, 0x50), "密码错误，或档案头已损坏。")
                } finally {
                    k.fill(0)
                }
            }
        }

        fun openWithRecoveryKey(
            directory: ArchiveDirectory,
            recoveryKeyHex: String,
            uidGenerator: () -> String = { randomArchiveUid() },
        ): Pair<VaultStore, List<ArchiveRecord>> {
            val recoveryBytes = VaultCrypto.parseRecoveryKey(recoveryKeyHex)
            val header = try {
                readHeader(directory)
            } catch (error: Throwable) {
                Arrays.fill(recoveryBytes, 0)
                throw error
            }
            return unlockAndLoad(directory, header, uidGenerator) { h ->
                try {
                    VaultCrypto.open(
                        recoveryBytes,
                        h.wrapByRecovery,
                        VaultCrypto.slotAad(h.headerH, 0x52),
                        "恢复密钥错误，或档案头已损坏。",
                    )
                } finally {
                    Arrays.fill(recoveryBytes, 0)
                }
            }
        }

        fun createNew(
            directory: ArchiveDirectory,
            password: String,
            uidGenerator: () -> String = { randomArchiveUid() },
        ): VaultBootstrap {
            val passwordBytes = VaultCrypto.validateNewPassword(password)
            val root = requireEmptyFolder(directory)
            val guideBytes = readGuideTemplateBytes(directory)
            val salt = VaultCrypto.randomBytes(VaultCrypto.SALT_BYTES)
            val master = VaultCrypto.randomBytes(VaultCrypto.KEY_BYTES)
            val recovery = VaultCrypto.randomBytes(VaultCrypto.KEY_BYTES)
            var succeeded = false
            try {
                val guideId = VaultCrypto.computeObjectId(master, ArchiveCodec.GUIDE_NAME)
                val headerH = VaultCrypto.buildHeaderH(salt, listOf(guideId))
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

                val guideIdHex = VaultCrypto.toHex(guideId)
                val physicalName = "$guideIdHex.enc"
                val plain = VaultCrypto.packObjectPlaintext(ArchiveCodec.GUIDE_NAME, guideBytes)
                val envelope = try {
                    VaultCrypto.seal(master, plain, VaultCrypto.objectAad(salt, guideId))
                } finally {
                    plain.fill(0)
                }
                val verifyRoot: (String) -> Unit = { expectedId ->
                    val current = directory.verifyRoot()
                    if (current.id != expectedId || current.isLink) {
                        throw IllegalStateException("档案目录已改变，请重新打开。")
                    }
                }
                ArchiveAtomicPublisher.publish(
                    directory,
                    physicalName,
                    envelope,
                    "application/octet-stream",
                    root.id,
                    verifyRoot,
                    tempSuffix = ".vaulttmp",
                    maxBytes = VaultCrypto.MAX_ENVELOPE_BYTES,
                )

                val beforeHeader = directory.listChildren()
                if (beforeHeader.size != 1 || beforeHeader[0].name != physicalName ||
                    beforeHeader.any { it.name == VaultCrypto.VAULT_FILE_NAME }
                ) {
                    throw IllegalStateException("档案目录在发布加密头前已改变，已中止。")
                }
                ArchiveAtomicPublisher.publish(
                    directory,
                    VaultCrypto.VAULT_FILE_NAME,
                    vaultFile,
                    "application/octet-stream",
                    root.id,
                    verifyRoot,
                    tempSuffix = ".vaulttmp",
                    maxBytes = VaultCrypto.MAX_VAULT_FILE_BYTES,
                )

                val (reopened, records) = openWithPassword(directory, password, uidGenerator)
                try {
                    if (records.isNotEmpty() ||
                        !reopened.readFileBytes(ArchiveCodec.GUIDE_NAME).contentEquals(guideBytes)
                    ) {
                        throw VaultException("新建后核对档案内容失败。")
                    }
                } catch (error: Throwable) {
                    reopened.wipeMasterKey()
                    throw error
                }
                succeeded = true
                return VaultBootstrap(reopened, records, recovery)
            } finally {
                passwordBytes.fill(0)
                Arrays.fill(master, 0)
                if (!succeeded) {
                    Arrays.fill(recovery, 0)
                }
            }
        }

        fun requireEmptyFolder(directory: ArchiveDirectory): ArchiveDocument {
            val root = directory.verifyRoot()
            if (root.isLink || !root.isDirectory) throw IllegalArgumentException("档案路径必须是普通文件夹。")
            check(directory.listChildren().isEmpty()) { "请选择空文件夹。" }
            return root
        }

        fun requireVaultHeader(directory: ArchiveDirectory): ArchiveDocument {
            val root = directory.verifyRoot()
            if (root.isLink || !root.isDirectory) throw VaultException("档案根目录无效或为链接。")
            val header = directory.listChildren().singleOrNull { it.name == VaultCrypto.VAULT_FILE_NAME }
                ?: throw VaultException("未找到有效的加密档案，请选择包含 vault.mlv 的文件夹。")
            if (header.isDirectory || header.isLink) throw VaultException("加密档案头文件不是普通文件或存在链接。")
            return header
        }

        private fun readHeader(directory: ArchiveDirectory): VaultHeader {
            val vaultDoc = requireVaultHeader(directory)
            return VaultCrypto.parseVaultFile(
                directory.readDocument(vaultDoc, VaultCrypto.MAX_VAULT_FILE_BYTES),
            )
        }

        private fun unlockAndLoad(
            directory: ArchiveDirectory,
            header: VaultHeader,
            uidGenerator: () -> String,
            unwrapMaster: (VaultHeader) -> ByteArray,
        ): Pair<VaultStore, List<ArchiveRecord>> {
            val master = try {
                unwrapMaster(header)
            } catch (error: VaultException) {
                throw error
            } catch (error: Exception) {
                throw VaultException("解锁失败，凭据无效或档案头损坏。", error)
            }
            try {
                if (master.size != VaultCrypto.KEY_BYTES) {
                    throw VaultException("解锁得到的密钥长度无效。")
                }
                val store = VaultStore(directory, master.copyOf(), uidGenerator)
                try {
                    val records = store.open()
                    return store to records
                } catch (error: Throwable) {
                    store.wipeMasterKey()
                    throw error
                }
            } finally {
                Arrays.fill(master, 0)
            }
        }
    }
}
