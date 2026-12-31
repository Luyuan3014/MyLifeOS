package com.mylifeos.app

internal class VaultTestDirectory : ArchiveDirectory {
    enum class RenameMode {
        NORMAL,
        RETURN_NULL_UNCHANGED,
        AUTO_RENAME,
        FAIL,
    }

    private class Node(
        var id: String,
        var name: String,
        var isDir: Boolean,
        var bytes: ByteArray,
        var parentId: String?,
        var isLink: Boolean,
    ) {
        fun doc(): ArchiveDocument = ArchiveDocument(
            id = id,
            name = name,
            isDirectory = isDir,
            size = if (isDir) null else bytes.size.toLong(),
            flags = 8,
            isLink = isLink,
        )
    }

    private val nodes = LinkedHashMap<String, Node>()
    private var nextId = 1

    var rootId: String = nextRootDefaultId()
        set(value) {
            field = value
            rootNode.id = value
        }
    var rootNotDirectory = false
    var rootMissing = false
    var rootFlags = 8
    var rootIsLink = false
    var rootIsolation = "vol:primary/vault-root"
    var verifyRootError: String? = null
    var listError: String? = null
    var guideAsset = "# MyLifeOS 档案 · 第 1 版\n\n虚构测试说明\n".toByteArray(Charsets.UTF_8)
    var guideAssetError: String? = null
    var nowIso = "2025-01-02T03:04:05+00:00"

    var createReturnsNull = false
    var createLeaksWhenNull = false
    var createThrowMessage: String? = null
    var createAutoRenameSuffix: String? = null
    var writeError: String? = null
    var writeCorrupts = false
    var writeTruncates = false
    var writeFailAtCall: Int? = null
    var renameMode = RenameMode.NORMAL
    var readErrorForName: String? = null
    var readTransform: ((ArchiveDocument, ByteArray) -> ByteArray)? = null
    var deleteError: String? = null

    var beforeCreateHook: (() -> Unit)? = null
    var beforeWriteHook: ((ArchiveDocument) -> Unit)? = null
    var afterWriteHook: ((ArchiveDocument) -> Unit)? = null
    var beforeRenameHook: (() -> Unit)? = null
    var afterRenameHook: (() -> Unit)? = null
    var onEachRename: ((Int) -> Unit)? = null

    var createCalls = 0
    var writeCalls = 0
    var renameCalls = 0
    var deleteCalls = 0
    val writeHistory = ArrayList<String>()
    val createdNames = ArrayList<String>()
    val deletedNames = ArrayList<String>()
    val deletedIds = ArrayList<String>()

    private val rootNode = Node(rootId, "根目录", true, ByteArray(0), null, false)

    override fun verifyRoot(): ArchiveDocument {
        verifyRootError?.let { throw IllegalStateException(it) }
        if (rootMissing) throw IllegalStateException("档案目录不存在或已改变，请重新打开。")
        return ArchiveDocument(
            id = rootNode.id,
            name = rootNode.name,
            isDirectory = !rootNotDirectory,
            size = null,
            flags = rootFlags,
            isLink = rootIsLink,
        )
    }

    override fun listChildren(): List<ArchiveDocument> = listChildrenById(rootNode.id)

    override fun listChildren(parent: ArchiveDocument): List<ArchiveDocument> {
        if (!parent.isDirectory || parent.isLink) throw IllegalArgumentException("不是普通目录。")
        return listChildrenById(parent.id)
    }

    override fun isolationKey(): String = rootIsolation

    private fun listChildrenById(parentId: String): List<ArchiveDocument> {
        listError?.let { throw IllegalStateException(it) }
        return nodes.values.filter { it.parentId == parentId }.map { it.doc() }
    }

    override fun createDocument(name: String, mimeType: String): ArchiveDocument? {
        createCalls++
        createdNames.add(name)
        beforeCreateHook?.invoke()
        beforeCreateHook = null
        createThrowMessage?.let { message ->
            putFile(name, ByteArray(0))
            throw IllegalStateException(message)
        }
        if (createReturnsNull) {
            if (createLeaksWhenNull) putFile(name, ByteArray(0))
            return null
        }
        val actualName = createAutoRenameSuffix?.let { "$name$it" } ?: name
        return putFile(actualName, ByteArray(0)).let { doc ->
            nodes[doc.id]!!.isLink = false
            doc
        }
    }

    override fun readDocument(document: ArchiveDocument, maxBytes: Int): ByteArray {
        if (document.name == readErrorForName) throw IllegalStateException("读取档案文件失败。")
        val node = nodes[document.id] ?: throw IllegalStateException("读取档案文件失败。")
        if (node.bytes.size > maxBytes) throw IllegalArgumentException("档案文件过大，无法读取。")
        var bytes = node.bytes.copyOf()
        val transform = readTransform
        if (transform != null) bytes = transform(document, bytes)
        return bytes
    }

    override fun writeDocument(document: ArchiveDocument, bytes: ByteArray) {
        writeCalls++
        writeHistory.add(document.name)
        writeError?.let { throw IllegalStateException(it) }
        if (writeFailAtCall == writeCalls) throw IllegalStateException("模拟写入失败第 $writeCalls 次")
        beforeWriteHook?.invoke(document)
        beforeWriteHook = null
        val node = nodes[document.id] ?: throw IllegalStateException("写入档案文件失败。")
        node.bytes = when {
            writeCorrupts -> bytes.copyOf().also { if (it.isNotEmpty()) it[it.size - 1] = (it.last().toInt() xor 1).toByte() }
            writeTruncates && bytes.isNotEmpty() -> bytes.copyOf(bytes.size - 1)
            else -> bytes.copyOf()
        }
        afterWriteHook?.invoke(document)
    }

    override fun renameDocument(document: ArchiveDocument, newName: String): ArchiveDocument? {
        renameCalls++
        onEachRename?.invoke(renameCalls)
        val hook = beforeRenameHook
        beforeRenameHook = null
        hook?.invoke()
        val node = nodes[document.id] ?: return null
        val result: ArchiveDocument? = when (renameMode) {
            RenameMode.NORMAL -> {
                val conflict = nodes.values.any { it.parentId == node.parentId && it.id != node.id && it.name == newName }
                node.name = if (conflict) "$newName (1)" else newName
                node.doc()
            }
            RenameMode.RETURN_NULL_UNCHANGED -> return null
            RenameMode.AUTO_RENAME -> {
                node.name = "$newName (1)"
                node.doc()
            }
            RenameMode.FAIL -> return null
        }
        val after = afterRenameHook
        afterRenameHook = null
        after?.invoke()
        return result
    }

    override fun statDocument(documentId: String): ArchiveDocument? = nodes[documentId]?.doc()

    override fun deleteDocument(document: ArchiveDocument): Boolean {
        deleteCalls++
        deleteError?.let { throw IllegalStateException(it) }
        val removed = nodes.remove(document.id) ?: return false
        deletedNames.add(removed.name)
        deletedIds.add(removed.id)
        return true
    }

    override fun readGuideAsset(maxBytes: Int): ByteArray {
        guideAssetError?.let { throw IllegalStateException(it) }
        if (guideAsset.size > maxBytes) throw IllegalArgumentException("档案格式说明过大，无法读取。")
        return guideAsset.copyOf()
    }

    override fun nowLocalIso(): String = nowIso

    fun putDir(relativePath: String, isLink: Boolean = false, id: String? = null): ArchiveDocument {
        var parentId = rootNode.id
        var current = ""
        for (segment in relativePath.split('/')) {
            current = if (current.isEmpty()) segment else "$current/$segment"
            val existing = findChild(parentId, segment)
            if (existing != null) {
                parentId = existing.id
            } else {
                val nodeId = id ?: nextDocId()
                val node = Node(nodeId, segment, true, ByteArray(0), parentId, isLink)
                nodes[nodeId] = node
                parentId = nodeId
            }
        }
        return nodes.getValue(parentId).doc()
    }

    fun putFile(relativePath: String, bytes: ByteArray, id: String? = null, isLink: Boolean = false): ArchiveDocument {
        val slash = relativePath.lastIndexOf('/')
        val parentId = if (slash < 0) {
            rootNode.id
        } else {
            putDir(relativePath.substring(0, slash)).id
        }
        val name = if (slash < 0) relativePath else relativePath.substring(slash + 1)
        val nodeId = id ?: nextDocId()
        val node = Node(nodeId, name, false, bytes.copyOf(), parentId, isLink)
        nodes[nodeId] = node
        return node.doc()
    }

    fun removePath(relativePath: String): Boolean {
        val doc = findDocByPath(relativePath) ?: return false
        removeNodeRecursive(doc.id)
        return true
    }

    fun removeDocById(id: String) = removeNodeRecursive(id)

    private fun removeNodeRecursive(id: String) {
        val children = nodes.values.filter { it.parentId == id }.map { it.id }
        for (child in children) removeNodeRecursive(child)
        nodes.remove(id)
    }

    fun bytesOf(relativePath: String): ByteArray? = findDocByPath(relativePath)?.let { nodes[it.id]?.bytes?.copyOf() }

    fun replaceBytes(relativePath: String, bytes: ByteArray) {
        val doc = findDocByPath(relativePath) ?: throw IllegalArgumentException("路径不存在")
        nodes.getValue(doc.id).bytes = bytes.copyOf()
    }

    fun findDocByPath(relativePath: String): ArchiveDocument? {
        var parentId = rootNode.id
        var found: Node? = null
        for (segment in relativePath.split('/')) {
            val child = findChild(parentId, segment) ?: return null
            found = child
            parentId = child.id
        }
        return found?.doc()
    }

    fun markLink(relativePath: String, isLink: Boolean = true) {
        val doc = findDocByPath(relativePath) ?: throw IllegalArgumentException("路径不存在：$relativePath")
        nodes.getValue(doc.id).isLink = isLink
    }

    fun listAllNodes(): List<ArchiveDocument> = nodes.values.map { it.doc() }

    fun rootNames(): List<String> = listChildren().map { it.name }

    fun nodeCount(): Int = nodes.size

    private fun findChild(parentId: String, name: String): Node? =
        nodes.values.firstOrNull { it.parentId == parentId && it.name == name }

    private fun nextDocId(): String = "vnode-${nextId++}"

    private companion object {
        private val rootSequence = java.util.concurrent.atomic.AtomicInteger(1)

        fun nextRootDefaultId(): String = "vault-root-${rootSequence.getAndIncrement()}"
    }
}
