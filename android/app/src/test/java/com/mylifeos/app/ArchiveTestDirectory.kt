package com.mylifeos.app

internal class ArchiveTestDirectory : ArchiveDirectory {
    enum class RenameMode {
        NORMAL,
        RETURN_NULL_UNCHANGED,
        RETURN_NULL_BUT_RENAME,
        AUTO_RENAME,
        FAIL,
        CHANGE_ID,
        CHANGE_ID_RETURN_NULL,
        RETURN_EXISTING_ID,
    }

    private data class Node(
        var id: String,
        var name: String,
        var isDirectory: Boolean,
        var bytes: ByteArray,
        var flags: Int,
    ) {
        fun toDocument(): ArchiveDocument = ArchiveDocument(
            id = id,
            name = name,
            isDirectory = isDirectory,
            size = if (isDirectory) null else bytes.size.toLong(),
            flags = flags,
        )
    }

    var rootId = "root-1"
    var rootMissing = false
    var rootNotDirectory = false
    var rootFlags = 8
    var verifyRootError: String? = null
    var listError: String? = null
    var guideAsset = "# MyLifeOS 档案 · 第 1 版\n\n测试说明\n".toByteArray(Charsets.UTF_8)
    var guideAssetError: String? = null
    var nowIso = "2025-01-02T03:04:05+00:00"
    var createReturnsNull = false
    var createLeaksWhenNull = false
    var createThrowMessage: String? = null
    var createAutoRenameSuffix: String? = null
    var createReturnsExistingId: String? = null
    var writeError: String? = null
    var writeCorrupts = false
    var writeTruncates = false
    var readErrorForName: String? = null
    var renameMode = RenameMode.NORMAL
    var renameExistingId: String? = null
    var beforeRenameHook: (() -> Unit)? = null
    var afterRenameHook: (() -> Unit)? = null
    var deleteError: String? = null
    var deleteReturnsFalse = false
    var reportedSizeOverride: Pair<String, Long>? = null
    var corruptAfterRename = false
    var createCalls = 0
    var renameCalls = 0
    var deleteCalls = 0

    private val nodes = LinkedHashMap<String, Node>()
    private var nextId = 1

    fun seedGuide(
        text: String = "# MyLifeOS 档案 · 第 1 版\n\n测试说明\n",
        id: String = "guide-1",
    ): ArchiveDocument = seedBytes(ArchiveCodec.GUIDE_NAME, text.toByteArray(Charsets.UTF_8), id)

    fun seedRecord(
        uid: String,
        version: Long,
        kind: String = "经历",
        created: String = "2025-01-02T03:04:05+00:00",
        whenText: String = "",
        state: String = "",
        links: List<String> = emptyList(),
        body: String = "虚构正文",
        id: String? = null,
    ): ArchiveDocument {
        val record = ArchiveRecord(uid, version, kind, created, whenText, state, links, body)
        return seedBytes("$uid.$version.md", ArchiveCodec.markdown(record).toByteArray(Charsets.UTF_8), id)
    }

    fun seedBytes(
        name: String,
        bytes: ByteArray,
        id: String? = null,
        isDirectory: Boolean = false,
    ): ArchiveDocument {
        val documentId = id ?: nextDocumentId()
        val node = Node(documentId, name, isDirectory, bytes.copyOf(), 0)
        nodes[documentId] = node
        return node.toDocument()
    }

    fun addConcurrentRecord(uid: String, version: Long, body: String = "并发虚构记录"): ArchiveDocument =
        seedRecord(uid, version, body = body)

    fun clearChildren() {
        nodes.clear()
    }

    fun documents(): List<ArchiveDocument> = nodes.values.map { node ->
        val document = node.toDocument()
        val override = reportedSizeOverride
        if (override != null && override.first == document.name) document.copy(size = override.second) else document
    }

    fun documentByName(name: String): ArchiveDocument? = documents().firstOrNull { it.name == name }

    fun bytesOf(name: String): ByteArray? = nodes.values.firstOrNull { it.name == name }?.bytes?.copyOf()

    fun replaceBytes(name: String, bytes: ByteArray) {
        val node = nodes.values.firstOrNull { it.name == name } ?: return
        node.bytes = bytes.copyOf()
    }

    fun nodeCount(): Int = nodes.size

    override fun verifyRoot(): ArchiveDocument {
        verifyRootError?.let { throw IllegalStateException(it) }
        if (rootMissing) throw IllegalStateException("档案目录不存在或已改变，请重新打开。")
        return ArchiveDocument(
            id = rootId,
            name = "档案",
            isDirectory = !rootNotDirectory,
            size = null,
            flags = rootFlags,
        )
    }

    override fun listChildren(): List<ArchiveDocument> {
        listError?.let { throw IllegalStateException(it) }
        return documents()
    }

    override fun createDocument(name: String, mimeType: String): ArchiveDocument? {
        createCalls++
        createThrowMessage?.let { message ->
            seedBytes(name, ByteArray(0))
            throw IllegalStateException(message)
        }
        if (createReturnsNull) {
            if (createLeaksWhenNull) seedBytes(name, ByteArray(0))
            return null
        }
        createReturnsExistingId?.let { existingId ->
            return nodes[existingId]?.toDocument()
        }
        val actualName = createAutoRenameSuffix?.let { "$name$it" } ?: name
        return seedBytes(actualName, ByteArray(0))
    }

    override fun readDocument(document: ArchiveDocument, maxBytes: Int): ByteArray {
        if (document.name == readErrorForName) {
            throw IllegalStateException("读取档案文件失败。")
        }
        if (document.size != null && document.size > maxBytes.toLong()) {
            throw IllegalArgumentException("档案文件过大，无法读取。")
        }
        val node = nodes[document.id] ?: throw IllegalStateException("读取档案文件失败。")
        if (node.bytes.size > maxBytes) throw IllegalArgumentException("档案文件过大，无法读取。")
        return node.bytes.copyOf()
    }

    override fun writeDocument(document: ArchiveDocument, bytes: ByteArray) {
        writeError?.let { throw IllegalStateException(it) }
        val node = nodes[document.id] ?: throw IllegalStateException("写入档案文件失败。")
        node.bytes = when {
            writeCorrupts -> bytes.copyOf().also { if (it.isNotEmpty()) it[0] = (it[0].toInt() xor 1).toByte() }
            writeTruncates && bytes.isNotEmpty() -> bytes.copyOf(bytes.size - 1)
            else -> bytes.copyOf()
        }
    }

    override fun renameDocument(document: ArchiveDocument, newName: String): ArchiveDocument? {
        renameCalls++
        val hook = beforeRenameHook
        beforeRenameHook = null
        hook?.invoke()
        val node = nodes[document.id] ?: return null
        val result = when (renameMode) {
            RenameMode.NORMAL -> {
                node.name = if (nodes.values.any { it.id != node.id && it.name == newName }) "$newName (1)" else newName
                corruptAfterRename(node)
                node.toDocument()
            }
            RenameMode.RETURN_NULL_UNCHANGED -> return null
            RenameMode.RETURN_NULL_BUT_RENAME -> {
                node.name = if (nodes.values.any { it.id != node.id && it.name == newName }) "$newName (1)" else newName
                return null
            }
            RenameMode.AUTO_RENAME -> {
                node.name = "$newName (1)"
                node.toDocument()
            }
            RenameMode.FAIL -> return null
            RenameMode.CHANGE_ID -> {
                node.name = newName
                val oldId = node.id
                node.id = nextDocumentId()
                nodes.remove(oldId)
                nodes[node.id] = node
                corruptAfterRename(node)
                node.toDocument()
            }
            RenameMode.CHANGE_ID_RETURN_NULL -> {
                node.name = newName
                val oldId = node.id
                node.id = nextDocumentId()
                nodes.remove(oldId)
                nodes[node.id] = node
                corruptAfterRename(node)
                return null
            }
            RenameMode.RETURN_EXISTING_ID -> return renameExistingId?.let { nodes[it]?.toDocument() }
        }
        afterRenameHook?.invoke()
        return result
    }

    override fun statDocument(documentId: String): ArchiveDocument? = nodes[documentId]?.toDocument()

    override fun deleteDocument(document: ArchiveDocument): Boolean {
        deleteCalls++
        deleteError?.let { throw IllegalStateException(it) }
        if (deleteReturnsFalse) return false
        return nodes.remove(document.id) != null
    }

    override fun readGuideAsset(maxBytes: Int): ByteArray {
        guideAssetError?.let { throw IllegalStateException(it) }
        if (guideAsset.size > maxBytes) throw IllegalArgumentException("档案格式说明过大，无法读取。")
        return guideAsset.copyOf()
    }

    override fun nowLocalIso(): String = nowIso

    private fun corruptAfterRename(node: Node) {
        if (corruptAfterRename && node.bytes.isNotEmpty()) {
            node.bytes = node.bytes.copyOf().also { it[0] = (it[0].toInt() xor 1).toByte() }
        }
    }

    private fun nextDocumentId(): String = "doc-${nextId++}"
}

internal fun <T : Throwable> expectThrows(type: Class<T>, block: () -> Unit): T {
    try {
        block()
    } catch (error: Throwable) {
        if (type.isInstance(error)) {
            @Suppress("UNCHECKED_CAST")
            return error as T
        }
        throw AssertionError("期望抛出 ${type.simpleName}，实际为 ${error.javaClass.simpleName}", error)
    }
    throw AssertionError("期望抛出 ${type.simpleName}，但未抛出异常")
}
