package com.mylifeos.app

import android.content.Context
import android.net.Uri
import java.security.SecureRandom

class ArchiveStore internal constructor(
    private val directory: ArchiveDirectory,
    private val uidGenerator: () -> String = { randomArchiveUid() },
) : OpenedArchive {
    constructor(context: Context, tree: Uri) : this(ArchiveSafDirectory(context, tree))

    override val isEncrypted: Boolean get() = false

    private var rootId: String? = null
    private var guideId: String? = null
    private val knownRecordIds = LinkedHashMap<String, String>()

    override fun open(create: Boolean): List<ArchiveRecord> {
        val root = directory.verifyRoot()
        ensureSameRoot(root)
        var docs = directory.listChildren()
        val guideDoc = docs.firstOrNull { it.name == ArchiveCodec.GUIDE_NAME }
        if (guideDoc == null) {
            if (docs.isEmpty()) {
                if (!create) throw NeedsCreation()
                initializeArchive(root)
                docs = directory.listChildren()
            } else {
                throw IllegalStateException("未找到兼容的档案说明。请选择已有档案或空文件夹。")
            }
        }
        val snapshot = loadSnapshot(root, docs)
        rememberSnapshot(root, snapshot)
        return snapshot.records
    }

    override fun save(draft: Draft): List<ArchiveRecord> {
        val root = directory.verifyRoot()
        ensureSameRoot(root)
        val docs = directory.listChildren()
        val snapshot = loadSnapshot(root, docs)
        if (snapshot.records.size >= ArchiveCodec.MAX_RECORDS) {
            throw IllegalArgumentException("档案记录数量已达上限（10000 条），请先整理或新建档案。")
        }
        val docNames = docs.mapTo(HashSet()) { it.name }
        val (candidate, bytes) = prepareArchiveSave(
            draft,
            snapshot.records,
            docNames,
            directory.nowLocalIso(),
            uidGenerator,
        )
        val targetName = "${candidate.uid}.${candidate.version}.md"
        val baseVersion = if (draft.baseKey != null) candidate.version - 1L else null
        verifyBeforePublish(root, snapshot.guideDoc.id, candidate.uid, baseVersion, targetName)
        val published = ArchiveAtomicPublisher.publish(
            directory,
            targetName,
            bytes,
            "text/markdown",
            root.id,
            ::verifyRootId,
        )
        rootId = root.id
        guideId = snapshot.guideDoc.id
        knownRecordIds.clear()
        knownRecordIds.putAll(snapshot.recordDocIds)
        knownRecordIds[targetName] = published.id
        return snapshot.records + candidate
    }

    private fun initializeArchive(root: ArchiveDocument) {
        val guideBytes = readGuideTemplateBytes(directory)
        verifyRootId(root.id)
        val freshDocs = directory.listChildren()
        if (freshDocs.isNotEmpty()) {
            if (freshDocs.any { it.name == ArchiveCodec.GUIDE_NAME }) {
                throw IllegalStateException("目标版本已存在，无法覆盖。")
            }
            throw IllegalStateException("档案目录已改变，请重新打开。")
        }
        ArchiveAtomicPublisher.publish(
            directory,
            ArchiveCodec.GUIDE_NAME,
            guideBytes,
            "text/markdown",
            root.id,
            ::verifyRootId,
        )
    }

    private fun loadSnapshot(root: ArchiveDocument, docs: List<ArchiveDocument>): Snapshot {
        ensureSameRoot(root)
        val docsById = docs.associateBy { it.id }
        if (docsById.size != docs.size) {
            throw IllegalStateException("读取档案目录失败：存储提供方返回了重复文件条目。")
        }
        for (doc in docs) {
            val asciiName = asciiLowerName(doc.name)
            if (asciiName == VaultCrypto.VAULT_FILE_NAME) {
                throw IllegalStateException("目录根下存在加密档案头保留名 ${doc.name}，疑似明文与加密混合目录，已拒绝按明文打开或写入，未改动任何文件。")
            }
            if (VaultCrypto.OBJECT_FILE_REGEX.matches(asciiName)) {
                throw IllegalStateException("目录根下存在加密对象保留名 ${doc.name}，疑似明文与加密混合目录，已拒绝按明文打开或写入，未改动任何文件。")
            }
        }
        val guideDocs = docs.filter { it.name == ArchiveCodec.GUIDE_NAME }
        if (guideDocs.isEmpty()) {
            throw IllegalStateException("未找到兼容的档案说明。请选择已有档案或空文件夹。")
        }
        if (guideDocs.size > 1) {
            throw IllegalStateException("档案目录中存在重名文件 ${ArchiveCodec.GUIDE_NAME}，请核对原件。")
        }
        val guideDoc = guideDocs.single()
        if (guideDoc.isDirectory || guideDoc.isLink) {
            throw IllegalStateException("拒绝读取链接或非普通文件 ${ArchiveCodec.GUIDE_NAME}")
        }
        val previousGuideId = guideId
        if (previousGuideId != null && previousGuideId != guideDoc.id) {
            throw IllegalStateException("档案目录已改变，请重新打开。")
        }
        for ((name, id) in knownRecordIds) {
            val doc = docsById[id]
            if (doc == null || doc.name != name) {
                throw IllegalStateException("档案目录已改变，请重新打开。")
            }
        }
        val guideBytes = directory.readDocument(guideDoc, ArchiveCodec.MAX_FILE_BYTES)
        if (guideBytes.size > ArchiveCodec.MAX_FILE_BYTES) {
            throw IllegalArgumentException("档案文件过大，无法读取。")
        }
        val guideText = ArchiveCodec.decodeUtf8(
            guideBytes,
            "${ArchiveCodec.GUIDE_NAME} 格式有误，请核对原件。",
        )
        if (!guideText.startsWith(ArchiveCodec.GUIDE_PREFIX)) {
            throw IllegalStateException("未找到兼容的档案说明。请选择已有档案或空文件夹。")
        }
        val records = ArrayList<ArchiveRecord>()
        val recordDocIds = LinkedHashMap<String, String>()
        for (doc in docs.sortedBy { it.name }) {
            if (doc.name == ArchiveCodec.GUIDE_NAME) continue
            when (val parsed = ArchiveCodec.classifyFilename(doc.name)) {
                ArchiveCodec.FilenameResult.NotMatch -> Unit
                ArchiveCodec.FilenameResult.Overflow -> {
                    throw IllegalArgumentException("${doc.name} 格式有误，版本号超出支持范围。")
                }
                is ArchiveCodec.FilenameResult.Valid -> {
                    if (recordDocIds.containsKey(doc.name)) {
                        throw IllegalArgumentException("档案目录中存在重名文件 ${doc.name}，请核对原件。")
                    }
                    if (doc.isDirectory || doc.isLink) {
                        throw IllegalArgumentException("拒绝读取链接或非普通文件 ${doc.name}")
                    }
                    val bytes = directory.readDocument(doc, ArchiveCodec.MAX_FILE_BYTES)
                    if (bytes.size > ArchiveCodec.MAX_FILE_BYTES) {
                        throw IllegalArgumentException("档案文件过大，无法读取。")
                    }
                    val raw = ArchiveCodec.readRecord(doc.name, parsed.uid, parsed.version, bytes)
                    records.add(raw.copy(body = ArchiveCodec.normalizeNewlines(raw.body)))
                    recordDocIds[doc.name] = doc.id
                }
            }
        }
        val byKey = records.associateBy { it.key }
        for (record in records) ArchiveCodec.validateRecord(record, byKey)
        return Snapshot(records, guideDoc, recordDocIds)
    }

    private fun rememberSnapshot(root: ArchiveDocument, snapshot: Snapshot) {
        rootId = root.id
        guideId = snapshot.guideDoc.id
        knownRecordIds.clear()
        knownRecordIds.putAll(snapshot.recordDocIds)
    }

    private fun verifyBeforePublish(
        root: ArchiveDocument,
        expectedGuideId: String,
        targetUid: String,
        baseVersion: Long?,
        targetName: String,
    ) {
        verifyRootId(root.id)
        val freshDocs = directory.listChildren()
        val freshById = freshDocs.associateBy { it.id }
        if (freshDocs.none { it.name == ArchiveCodec.GUIDE_NAME && it.id == expectedGuideId }) {
            throw IllegalStateException("档案目录已改变，请重新打开。")
        }
        for ((name, id) in knownRecordIds) {
            val doc = freshById[id]
            if (doc == null || doc.name != name) {
                throw IllegalStateException("档案目录已改变，请重新打开。")
            }
        }
        if (freshDocs.any { it.name == targetName }) {
            throw IllegalStateException("目标版本已存在，无法覆盖。")
        }
        if (baseVersion != null) {
            var maxVersion = 0L
            for (doc in freshDocs) {
                val parsed = ArchiveCodec.classifyFilename(doc.name)
                if (parsed is ArchiveCodec.FilenameResult.Valid && parsed.uid == targetUid && parsed.version > maxVersion) {
                    maxVersion = parsed.version
                }
            }
            if (maxVersion != baseVersion) {
                throw IllegalArgumentException("只能修订同类型的最新版本。请重新打开档案。")
            }
        } else {
            val collision = freshDocs.any { doc ->
                val parsed = ArchiveCodec.classifyFilename(doc.name)
                parsed is ArchiveCodec.FilenameResult.Valid && parsed.uid == targetUid
            }
            if (collision) {
                throw IllegalArgumentException("无法生成唯一记录编号。")
            }
        }
    }

    private fun ensureSameRoot(root: ArchiveDocument) {
        val expected = rootId
        if (expected != null && expected != root.id) {
            throw IllegalStateException("档案目录已改变，请重新打开。")
        }
    }

    private fun verifyRootId(expectedRootId: String) {
        val root = directory.verifyRoot()
        if (root.id != expectedRootId || root.isLink) {
            throw IllegalStateException("档案目录已改变，请重新打开。")
        }
        ensureSameRoot(root)
    }

    private data class Snapshot(
        val records: List<ArchiveRecord>,
        val guideDoc: ArchiveDocument,
        val recordDocIds: Map<String, String>,
    )
}

internal fun readGuideTemplateBytes(directory: ArchiveDirectory): ByteArray {
    val templateBytes = directory.readGuideAsset(ArchiveCodec.MAX_FILE_BYTES)
    if (templateBytes.size > ArchiveCodec.MAX_FILE_BYTES) {
        throw IllegalArgumentException("档案格式说明过大，无法读取。")
    }
    val templateText = ArchiveCodec.decodeUtf8(templateBytes, "档案格式说明不是有效 UTF-8。")
    val normalized = ArchiveCodec.normalizeNewlines(templateText)
    if (!normalized.startsWith(ArchiveCodec.GUIDE_PREFIX)) {
        throw IllegalArgumentException("档案格式说明无效，请核对软件目录中的档案格式.md。")
    }
    val guideBytes = ArchiveCodec.encodeUtf8(normalized, "档案格式说明不是有效 UTF-8。")
    if (guideBytes.size > ArchiveCodec.MAX_FILE_BYTES) {
        throw IllegalArgumentException("档案格式说明过大，无法保存。")
    }
    return guideBytes
}

internal fun prepareArchiveSave(
    draft: Draft,
    records: List<ArchiveRecord>,
    docNames: Set<String>,
    createdIso: String,
    uidGenerator: () -> String,
): Pair<ArchiveRecord, ByteArray> {
    val target = resolveArchiveSaveTarget(draft, records, docNames, uidGenerator)
    val candidate = ArchiveRecord(
        uid = target.first,
        version = target.second,
        kind = draft.kind,
        created = createdIso,
        whenText = draft.whenText,
        state = draft.state,
        links = draft.links.toList(),
        body = draft.body,
    )
    ArchiveCodec.validateRecord(candidate, records)
    validateStructured(draft, records)
    val markdown = ArchiveCodec.markdown(candidate)
    val bytes = ArchiveCodec.encodeUtf8(markdown, "档案内容不是有效的 UTF-8 文本，无法保存。")
    if (bytes.size > ArchiveCodec.MAX_FILE_BYTES) {
        throw IllegalArgumentException("档案文件过大，无法保存。")
    }
    val targetName = "${target.first}.${target.second}.md"
    if (docNames.contains(targetName)) {
        throw IllegalStateException("目标版本已存在，无法覆盖。")
    }
    return candidate to bytes
}

private fun resolveArchiveSaveTarget(
    draft: Draft,
    records: List<ArchiveRecord>,
    docNames: Set<String>,
    uidGenerator: () -> String,
): Pair<String, Long> {
    val baseKey = draft.baseKey
    if (baseKey != null) {
        val base = records.firstOrNull { it.key == baseKey }
            ?: throw IllegalArgumentException("只能修订同类型的最新版本。请重新打开档案。")
        val latest = records.filter { it.uid == base.uid }.maxByOrNull { it.version }
            ?: throw IllegalArgumentException("只能修订同类型的最新版本。请重新打开档案。")
        if (latest.key != base.key || base.kind != draft.kind) {
            throw IllegalArgumentException("只能修订同类型的最新版本。请重新打开档案。")
        }
        if (base.version == Long.MAX_VALUE) {
            throw IllegalArgumentException("版本号超出范围。")
        }
        return base.uid to (base.version + 1L)
    }
    repeat(ArchiveCodec.MAX_UID_ATTEMPTS) {
        val candidate = uidGenerator()
        if (!ArchiveCodec.isUid(candidate)) {
            throw IllegalArgumentException("指定的记录编号须为 16 位小写十六进制。")
        }
        if (records.none { it.uid == candidate } && !docNames.contains("$candidate.1.md")) {
            return candidate to 1L
        }
    }
    throw IllegalArgumentException("无法生成唯一记录编号。")
}

internal fun randomArchiveUid(): String = randomArchiveHex(8)

internal fun randomArchiveHex(byteCount: Int): String {
    val bytes = ByteArray(byteCount)
    archiveSecureRandom.nextBytes(bytes)
    val hex = "0123456789abcdef"
    val out = CharArray(byteCount * 2)
    for (index in bytes.indices) {
        val value = bytes[index].toInt() and 0xFF
        out[index * 2] = hex[value ushr 4]
        out[index * 2 + 1] = hex[value and 0x0F]
    }
    return String(out)
}

private fun asciiLowerName(value: String): String {
    if (value.none { it in 'A'..'Z' }) return value
    return buildString(value.length) {
        for (ch in value) append(if (ch in 'A'..'Z') (ch.code + 32).toChar() else ch)
    }
}

private val archiveSecureRandom = SecureRandom()
