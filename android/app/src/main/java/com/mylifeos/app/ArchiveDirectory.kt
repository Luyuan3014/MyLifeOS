package com.mylifeos.app

import android.content.ContentResolver
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.provider.DocumentsContract
import java.io.ByteArrayOutputStream
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream

internal data class ArchiveDocument(
    val id: String,
    val name: String,
    val isDirectory: Boolean,
    val size: Long?,
    val flags: Int,
    val isLink: Boolean = false,
)

internal interface ArchiveDirectory {
    fun verifyRoot(): ArchiveDocument
    fun listChildren(): List<ArchiveDocument>
    fun listChildren(parent: ArchiveDocument): List<ArchiveDocument> {
        if (parent.id == verifyRoot().id) return listChildren()
        throw IllegalStateException("当前存储目录不支持读取子文件夹。")
    }
    fun isolationKey(): String = verifyRoot().id
    fun createDocument(name: String, mimeType: String): ArchiveDocument?
    fun readDocument(document: ArchiveDocument, maxBytes: Int): ByteArray
    fun writeDocument(document: ArchiveDocument, bytes: ByteArray)
    fun renameDocument(document: ArchiveDocument, newName: String): ArchiveDocument?
    fun statDocument(documentId: String): ArchiveDocument?
    fun deleteDocument(document: ArchiveDocument): Boolean
    fun readGuideAsset(maxBytes: Int): ByteArray
    fun nowLocalIso(): String
}

internal object ArchiveSafPolicy {
    val SAFE_AUTHORITIES = setOf("com.android.externalstorage.documents")

    fun isSafeProvider(authority: String?): Boolean = authority in SAFE_AUTHORITIES
}

internal class ArchiveSafDirectory(
    context: Context,
    private val treeUri: Uri,
) : ArchiveDirectory {
    private val appContext = context.applicationContext ?: context
    private val resolver: ContentResolver = appContext.contentResolver
    private val authority: String = treeUri.authority
        ?: throw IllegalArgumentException("档案目录地址无效。")
    private val treeDocumentId: String
    private val rootDocumentUri: Uri
    private val projection = arrayOf(
        DocumentsContract.Document.COLUMN_DOCUMENT_ID,
        DocumentsContract.Document.COLUMN_DISPLAY_NAME,
        DocumentsContract.Document.COLUMN_MIME_TYPE,
        DocumentsContract.Document.COLUMN_SIZE,
        DocumentsContract.Document.COLUMN_FLAGS,
    )

    init {
        if (treeUri.scheme != ContentResolver.SCHEME_CONTENT) {
            throw IllegalArgumentException("档案目录地址无效。")
        }
        if (!ArchiveSafPolicy.isSafeProvider(authority)) {
            throw IllegalArgumentException("当前存储提供方不支持安全追加档案，请选择本机存储中的文件夹。")
        }
        val treeId = try {
            DocumentsContract.getTreeDocumentId(treeUri)
        } catch (error: Exception) {
            throw IllegalArgumentException("档案目录地址无效。", error)
        }
        if (treeId.isNullOrBlank()) {
            throw IllegalArgumentException("档案目录地址无效。")
        }
        treeDocumentId = treeId
        rootDocumentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, treeId)
    }

    override fun verifyRoot(): ArchiveDocument {
        verifyPersistedPermission()
        val root = querySingle(rootDocumentUri)
            ?: throw IllegalStateException("档案目录不存在或已改变，请重新打开。")
        if (root.id != treeDocumentId) {
            throw IllegalStateException("档案目录已改变，请重新打开。")
        }
        if (!root.isDirectory) {
            throw IllegalArgumentException("档案路径必须是文件夹。")
        }
        if (root.flags and DocumentsContract.Document.FLAG_DIR_SUPPORTS_CREATE == 0) {
            throw IllegalStateException("当前存储提供方不支持在档案目录中新建文件，请选择本机存储中的文件夹。")
        }
        return root
    }

    override fun listChildren(): List<ArchiveDocument> {
        return listChildrenOf(treeDocumentId, childPrefixOf(treeDocumentId))
    }

    override fun listChildren(parent: ArchiveDocument): List<ArchiveDocument> {
        if (!parent.isDirectory || parent.isLink) {
            throw IllegalArgumentException("只能读取非链接文件夹的子项。")
        }
        val prefix = childPrefixOf(parent.id)
        if (!parent.id.startsWith(childPrefixOf(treeDocumentId)) && parent.id != treeDocumentId) {
            throw IllegalStateException("子文件夹不属于当前档案根目录。")
        }
        return listChildrenOf(parent.id, prefix)
    }

    override fun isolationKey(): String = treeDocumentId

    private fun listChildrenOf(parentId: String, expectedPrefix: String): List<ArchiveDocument> {
        verifyPersistedPermission()
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentId)
        val cursor = try {
            resolver.query(childrenUri, projection, null, null, null)
        } catch (error: Exception) {
            throw IllegalStateException("读取档案目录失败。", error)
        } ?: throw IllegalStateException("读取档案目录失败：存储提供方未返回目录列表。")
        return try {
            cursor.use { readChildren(it, expectedPrefix) }
        } catch (error: IllegalStateException) {
            throw error
        } catch (error: Exception) {
            throw IllegalStateException("读取档案目录失败。", error)
        }
    }

    override fun createDocument(name: String, mimeType: String): ArchiveDocument? {
        verifyPersistedPermission()
        ArchiveCodec.validateCreatedName(name)
        val createdUri = try {
            DocumentsContract.createDocument(resolver, rootDocumentUri, mimeType, name)
        } catch (error: Exception) {
            throw IllegalStateException("新建档案文件失败。", error)
        } ?: return null
        if (createdUri.authority != authority) {
            throw IllegalStateException("存储提供方返回了无效文件地址。")
        }
        val documentId = try {
            DocumentsContract.getDocumentId(createdUri)
        } catch (error: Exception) {
            throw IllegalStateException("存储提供方返回了无效文件地址。", error)
        }
        if (documentId.isBlank()) {
            throw IllegalStateException("存储提供方返回了无效文件地址。")
        }
        val document = querySingle(documentUri(documentId))
            ?: throw IllegalStateException("存储提供方新建文件后未返回文件信息。")
        if (document.id != documentId) {
            throw IllegalStateException("存储提供方返回了无效文件信息。")
        }
        return document
    }

    override fun readDocument(document: ArchiveDocument, maxBytes: Int): ByteArray {
        verifyPersistedPermission()
        if (document.size != null && document.size > maxBytes.toLong()) {
            throw IllegalArgumentException("档案文件过大，无法读取。")
        }
        val input = try {
            resolver.openInputStream(documentUri(document.id))
        } catch (error: Exception) {
            throw IllegalStateException("读取档案文件失败。", error)
        } ?: throw IllegalStateException("读取档案文件失败：存储提供方未返回读取流。")
        return try {
            input.use { readBounded(it, maxBytes, "档案文件过大，无法读取。") }
        } catch (error: IllegalArgumentException) {
            throw error
        } catch (error: Exception) {
            throw IllegalStateException("读取档案文件失败。", error)
        }
    }

    override fun writeDocument(document: ArchiveDocument, bytes: ByteArray) {
        verifyPersistedPermission()
        if (bytes.size.toLong() > VaultCrypto.MAX_ENVELOPE_BYTES) {
            throw IllegalArgumentException("档案文件过大，无法保存。")
        }
        val output = try {
            resolver.openOutputStream(documentUri(document.id), "w")
        } catch (error: Exception) {
            throw IllegalStateException("写入档案文件失败。", error)
        } ?: throw IllegalStateException("写入档案文件失败：存储提供方未返回写入流。")
        try {
            output.use { stream ->
                stream.write(bytes)
                stream.flush()
                if (stream is FileOutputStream) stream.fd.sync()
            }
        } catch (error: Exception) {
            throw IllegalStateException("写入档案文件失败。", error)
        }
    }

    override fun renameDocument(document: ArchiveDocument, newName: String): ArchiveDocument? {
        verifyPersistedPermission()
        ArchiveCodec.validateCreatedName(newName)
        val renamedUri = try {
            DocumentsContract.renameDocument(resolver, documentUri(document.id), newName)
        } catch (error: Exception) {
            null
        } ?: return null
        if (renamedUri.authority != authority) return null
        val documentId = try {
            DocumentsContract.getDocumentId(renamedUri)
        } catch (error: Exception) {
            return null
        }
        if (documentId.isBlank()) return null
        return try {
            querySingle(documentUri(documentId))
        } catch (error: Exception) {
            null
        }
    }

    override fun statDocument(documentId: String): ArchiveDocument? {
        verifyPersistedPermission()
        if (documentId.isBlank()) return null
        return querySingle(documentUri(documentId))
    }

    override fun deleteDocument(document: ArchiveDocument): Boolean {
        return try {
            verifyPersistedPermission()
            DocumentsContract.deleteDocument(resolver, documentUri(document.id))
        } catch (error: Exception) {
            false
        }
    }

    override fun readGuideAsset(maxBytes: Int): ByteArray {
        val input = try {
            appContext.assets.open(ArchiveCodec.GUIDE_NAME)
        } catch (error: FileNotFoundException) {
            throw IllegalStateException("未找到档案格式说明。", error)
        } catch (error: Exception) {
            throw IllegalStateException("读取档案格式说明失败。", error)
        }
        return try {
            input.use { readBounded(it, maxBytes, "档案格式说明过大，无法读取。") }
        } catch (error: IllegalArgumentException) {
            throw error
        } catch (error: IOException) {
            throw IllegalStateException("读取档案格式说明失败。", error)
        }
    }

    override fun nowLocalIso(): String = ArchiveCodec.nowLocalIso()

    private fun verifyPersistedPermission() {
        val granted = try {
            resolver.persistedUriPermissions.any { permission ->
                permission.isReadPermission && permission.isWritePermission &&
                    permission.uri.authority == authority &&
                    try {
                        DocumentsContract.getTreeDocumentId(permission.uri) == treeDocumentId
                    } catch (error: Exception) {
                        false
                    }
            }
        } catch (error: Exception) {
            false
        }
        if (!granted) {
            throw SecurityException("未获得档案目录的持久读写权限，请重新选择档案目录。")
        }
    }

    private fun querySingle(uri: Uri): ArchiveDocument? {
        val cursor = try {
            resolver.query(uri, projection, null, null, null)
        } catch (error: Exception) {
            throw IllegalStateException("读取档案信息失败。", error)
        } ?: throw IllegalStateException("读取档案信息失败：存储提供方未返回文件信息。")
        return try {
            cursor.use {
                if (!it.moveToFirst()) return null
                val document = readDocumentRow(it, "读取档案信息失败")
                if (it.moveToNext()) {
                    throw IllegalStateException("读取档案信息失败：存储提供方返回了多条记录。")
                }
                document
            }
        } catch (error: IllegalStateException) {
            throw error
        } catch (error: Exception) {
            throw IllegalStateException("读取档案信息失败。", error)
        }
    }

    private fun readChildren(cursor: Cursor, expectedPrefix: String): List<ArchiveDocument> {
        val out = ArrayList<ArchiveDocument>()
        while (cursor.moveToNext()) {
            val doc = readDocumentRow(cursor, "读取档案目录失败")
            out.add(
                if (!doc.id.startsWith(expectedPrefix)) doc.copy(isLink = true) else doc,
            )
        }
        return out
    }

    private fun childPrefixOf(parentId: String): String =
        if (parentId.endsWith(':') || parentId.endsWith('/')) parentId else "$parentId/"

    private fun readDocumentRow(cursor: Cursor, context: String): ArchiveDocument {
        val idIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DOCUMENT_ID)
        val nameIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME)
        val mimeIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_MIME_TYPE)
        val sizeIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_SIZE)
        val flagsIndex = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_FLAGS)
        if (idIndex < 0 || nameIndex < 0 || mimeIndex < 0 || sizeIndex < 0 || flagsIndex < 0) {
            throw IllegalStateException("$context：存储提供方未返回必要字段。")
        }
        val id = cursor.getString(idIndex)
        val name = cursor.getString(nameIndex)
        if (id.isNullOrBlank() || name.isNullOrBlank()) {
            throw IllegalStateException("$context：存储提供方返回了无效条目。")
        }
        val mimeType = if (cursor.isNull(mimeIndex)) null else cursor.getString(mimeIndex)
        val size = if (cursor.isNull(sizeIndex)) null else cursor.getLong(sizeIndex).takeIf { it >= 0L }
        val flags = if (cursor.isNull(flagsIndex)) 0 else cursor.getInt(flagsIndex)
        return ArchiveDocument(
            id = id,
            name = name,
            isDirectory = mimeType == DocumentsContract.Document.MIME_TYPE_DIR,
            size = size,
            flags = flags,
            isLink = flags and DocumentsContract.Document.FLAG_VIRTUAL_DOCUMENT != 0,
        )
    }

    private fun documentUri(documentId: String): Uri =
        DocumentsContract.buildDocumentUriUsingTree(treeUri, documentId)

    private fun readBounded(input: InputStream, maxBytes: Int, tooLargeMessage: String): ByteArray {
        val buffer = ByteArray(8192)
        val output = ByteArrayOutputStream(8192)
        while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            if (count == 0) continue
            if (output.size().toLong() + count > maxBytes.toLong()) {
                throw IllegalArgumentException(tooLargeMessage)
            }
            output.write(buffer, 0, count)
        }
        return output.toByteArray()
    }
}
