package com.mylifeos.app

import android.content.Context
import android.net.Uri
import java.security.SecureRandom

class ArchiveStore internal constructor(
    private val directory: ArchiveDirectory,
    private val uidGenerator: () -> String = { randomArchiveUid() },
) {
    constructor(context: Context, tree: Uri) : this(ArchiveSafDirectory(context, tree))

    private var rootId: String? = null
    private var guideId: String? = null
    private val knownRecordIds = LinkedHashMap<String, String>()

    fun open(create: Boolean = false): List<ArchiveRecord> {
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

    fun save(draft: Draft): List<ArchiveRecord> {
        val root = directory.verifyRoot()
        ensureSameRoot(root)
        val docs = directory.listChildren()
        val snapshot = loadSnapshot(root, docs)
        if (snapshot.records.size >= ArchiveCodec.MAX_RECORDS) {
            throw IllegalArgumentException("档案记录数量已达上限（10000 条），请先整理或新建档案。")
        }
        val target = resolveTarget(draft, snapshot.records, docs)
        val created = directory.nowLocalIso()
        val candidate = ArchiveRecord(
            uid = target.uid,
            version = target.version,
            kind = draft.kind,
            created = created,
            whenText = draft.whenText,
            state = draft.state,
            links = draft.links.toList(),
            body = draft.body,
        )
        ArchiveCodec.validateRecord(candidate, snapshot.records)
        validateStructured(draft, snapshot.records)
        val markdown = ArchiveCodec.markdown(candidate)
        val bytes = ArchiveCodec.encodeUtf8(markdown, "档案内容不是有效的 UTF-8 文本，无法保存。")
        if (bytes.size > ArchiveCodec.MAX_FILE_BYTES) {
            throw IllegalArgumentException("档案文件过大，无法保存。")
        }
        val targetName = "${target.uid}.${target.version}.md"
        if (docs.any { it.name == targetName }) {
            throw IllegalStateException("目标版本已存在，无法覆盖。")
        }
        val baseVersion = if (draft.baseKey != null) target.version - 1L else null
        verifyBeforePublish(root, snapshot.guideDoc.id, target, baseVersion, targetName)
        val published = publishNewFile(targetName, bytes, root.id)
        rootId = root.id
        guideId = snapshot.guideDoc.id
        knownRecordIds.clear()
        knownRecordIds.putAll(snapshot.recordDocIds)
        knownRecordIds[targetName] = published.id
        return snapshot.records + candidate
    }

    private fun initializeArchive(root: ArchiveDocument) {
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
        verifyRootId(root.id)
        val freshDocs = directory.listChildren()
        if (freshDocs.isNotEmpty()) {
            if (freshDocs.any { it.name == ArchiveCodec.GUIDE_NAME }) {
                throw IllegalStateException("目标版本已存在，无法覆盖。")
            }
            throw IllegalStateException("档案目录已改变，请重新打开。")
        }
        publishNewFile(ArchiveCodec.GUIDE_NAME, guideBytes, root.id)
    }

    private fun loadSnapshot(root: ArchiveDocument, docs: List<ArchiveDocument>): Snapshot {
        ensureSameRoot(root)
        val docsById = docs.associateBy { it.id }
        if (docsById.size != docs.size) {
            throw IllegalStateException("读取档案目录失败：存储提供方返回了重复文件条目。")
        }
        val guideDocs = docs.filter { it.name == ArchiveCodec.GUIDE_NAME }
        if (guideDocs.isEmpty()) {
            throw IllegalStateException("未找到兼容的档案说明。请选择已有档案或空文件夹。")
        }
        if (guideDocs.size > 1) {
            throw IllegalStateException("档案目录中存在重名文件 ${ArchiveCodec.GUIDE_NAME}，请核对原件。")
        }
        val guideDoc = guideDocs.single()
        if (guideDoc.isDirectory) {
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
                    if (doc.isDirectory) {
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

    private fun resolveTarget(
        draft: Draft,
        records: List<ArchiveRecord>,
        docs: List<ArchiveDocument>,
    ): SaveTarget {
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
            return SaveTarget(base.uid, base.version + 1L)
        }
        repeat(ArchiveCodec.MAX_UID_ATTEMPTS) {
            val candidate = uidGenerator()
            if (!ArchiveCodec.isUid(candidate)) {
                throw IllegalArgumentException("指定的记录编号须为 16 位小写十六进制。")
            }
            if (records.none { it.uid == candidate } && docs.none { it.name == "$candidate.1.md" }) {
                return SaveTarget(candidate, 1L)
            }
        }
        throw IllegalArgumentException("无法生成唯一记录编号。")
    }

    private fun verifyBeforePublish(
        root: ArchiveDocument,
        expectedGuideId: String,
        target: SaveTarget,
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
                if (parsed is ArchiveCodec.FilenameResult.Valid && parsed.uid == target.uid && parsed.version > maxVersion) {
                    maxVersion = parsed.version
                }
            }
            if (maxVersion != baseVersion) {
                throw IllegalArgumentException("只能修订同类型的最新版本。请重新打开档案。")
            }
        } else {
            val collision = freshDocs.any { doc ->
                val parsed = ArchiveCodec.classifyFilename(doc.name)
                parsed is ArchiveCodec.FilenameResult.Valid && parsed.uid == target.uid
            }
            if (collision) {
                throw IllegalArgumentException("无法生成唯一记录编号。")
            }
        }
    }

    private fun publishNewFile(targetName: String, bytes: ByteArray, expectedRootId: String): ArchiveDocument {
        ArchiveCodec.validateCreatedName(targetName)
        verifyRootId(expectedRootId)
        val preexistingDocs = directory.listChildren()
        val preexistingIds = preexistingDocs.mapTo(HashSet()) { it.id }
        if (preexistingDocs.any { it.name == targetName }) {
            throw IllegalStateException("目标版本已存在，无法覆盖。")
        }
        val tempDoc = createTempDocument(targetName, preexistingDocs, preexistingIds)
        var renameAttempted = false
        try {
            directory.writeDocument(tempDoc, bytes)
            verifyDocumentBytes(tempDoc, bytes, "发布档案失败：临时文件写入校验不一致。")
            verifyRootId(expectedRootId)
            val beforeRename = directory.listChildren()
            if (beforeRename.any { it.name == targetName }) {
                throw IllegalStateException("目标版本已存在，无法覆盖。")
            }
            val listedTemp = beforeRename.firstOrNull { it.id == tempDoc.id }
            if (listedTemp == null || listedTemp.name != tempDoc.name) {
                throw IllegalStateException("发布档案失败：临时文件在发布前被改变。")
            }
            renameAttempted = true
            val returned = try {
                directory.renameDocument(tempDoc, targetName)
            } catch (error: Exception) {
                null
            }
            if (returned == null) {
                throw IllegalStateException("发布结果不确定，请先刷新档案核对目标版本后再操作。")
            }
            verifyRootId(expectedRootId)
            val afterRename = directory.listChildren()
            val actual = afterRename.firstOrNull { it.id == returned.id }
                ?: try {
                    directory.statDocument(returned.id)
                } catch (error: Exception) {
                    null
                }
                ?: throw IllegalStateException("发布结果不确定，请先刷新档案核对目标版本后再操作。")
            if (actual.name != targetName) {
                if (actual.name == tempDoc.name) {
                    throw IllegalStateException("存储提供方未完成重命名，发布失败，请先刷新档案核对。")
                }
                throw IllegalStateException("目标版本已存在或存储提供方自动改名，无法覆盖，请先刷新档案核对。")
            }
            if (actual.id in preexistingIds) {
                throw IllegalStateException("目标版本已存在，无法覆盖，请先刷新档案核对。")
            }
            val finalBytes = try {
                directory.readDocument(actual, ArchiveCodec.MAX_FILE_BYTES)
            } catch (error: Exception) {
                throw IllegalStateException("发布结果不确定，请先刷新档案核对目标版本后再操作。", error)
            }
            if (!finalBytes.contentEquals(bytes)) {
                throw IllegalStateException("发布结果不确定，请先刷新档案核对目标版本后再操作。")
            }
            verifyRootId(expectedRootId)
            val verifiedDocs = directory.listChildren()
            val verifiedTargets = verifiedDocs.filter { it.name == targetName }
            if (verifiedTargets.size != 1 || verifiedTargets[0].id != actual.id) {
                throw IllegalStateException("发布结果不确定，请先刷新档案核对目标版本后再操作。")
            }
            return actual
        } catch (error: Exception) {
            if (renameAttempted) {
                val message = error.message.orEmpty()
                if (message.contains("刷新") || message.contains("重新打开")) {
                    throw error
                }
                throw IllegalStateException(
                    "发布结果不确定，请先刷新档案核对目标版本后再操作。",
                    error,
                )
            }
            val cleaned = cleanupExactTempDocument(tempDoc)
            if (!cleaned) {
                throw IllegalStateException(
                    "${error.message ?: "发布档案失败。"} 临时文件清理失败，请检查档案目录。",
                    error,
                )
            }
            throw error
        }
    }

    private fun createTempDocument(
        targetName: String,
        preexistingDocs: List<ArchiveDocument>,
        preexistingIds: Set<String>,
    ): ArchiveDocument {
        repeat(ArchiveCodec.MAX_UID_ATTEMPTS) {
            val tempName = ".$targetName.tmp-${randomArchiveHex(8)}.md"
            if (preexistingDocs.any { it.name == tempName }) return@repeat
            var createError: Throwable? = null
            val created = try {
                directory.createDocument(tempName, "text/markdown")
            } catch (error: Exception) {
                createError = error
                null
            }
            if (created == null) {
                val leaked = try {
                    directory.listChildren().firstOrNull { it.name == tempName && it.id !in preexistingIds }
                } catch (error: Exception) {
                    null
                }
                val cleaned = leaked?.let { cleanupExactTempDocument(it) } ?: true
                if (!cleaned) {
                    throw IllegalStateException(
                        "发布档案失败：存储提供方未创建临时文件，临时文件清理失败，请检查档案目录。",
                        createError,
                    )
                }
                throw IllegalStateException("发布档案失败：存储提供方未创建临时文件。", createError)
            }
            if (created.id in preexistingIds) {
                throw IllegalStateException("发布档案失败：存储提供方返回了已有文件，已拒绝写入。")
            }
            if (created.isDirectory || created.name != tempName) {
                throw IllegalStateException("发布档案失败：存储提供方改变了临时文件名，请先刷新档案核对。")
            }
            return created
        }
        throw IllegalStateException("无法创建唯一的临时文件。")
    }

    private fun verifyDocumentBytes(document: ArchiveDocument, expected: ByteArray, errorMessage: String) {
        val actual = directory.readDocument(document, ArchiveCodec.MAX_FILE_BYTES)
        if (!actual.contentEquals(expected)) {
            throw IllegalStateException(errorMessage)
        }
    }

    private fun cleanupExactTempDocument(temp: ArchiveDocument): Boolean {
        val current = try {
            directory.statDocument(temp.id)
        } catch (error: Exception) {
            return false
        } ?: return true
        if (current.id != temp.id || current.name != temp.name || current.isDirectory) return true
        return try {
            directory.deleteDocument(current)
        } catch (error: Exception) {
            false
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
        if (root.id != expectedRootId) {
            throw IllegalStateException("档案目录已改变，请重新打开。")
        }
        ensureSameRoot(root)
    }

    private data class Snapshot(
        val records: List<ArchiveRecord>,
        val guideDoc: ArchiveDocument,
        val recordDocIds: Map<String, String>,
    )

    private data class SaveTarget(val uid: String, val version: Long)
}

private val archiveSecureRandom = SecureRandom()

private fun randomArchiveUid(): String = randomArchiveHex(8)

private fun randomArchiveHex(byteCount: Int): String {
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
