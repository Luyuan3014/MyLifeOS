package com.mylifeos.app

internal object ArchiveAtomicPublisher {
    fun publish(
        directory: ArchiveDirectory,
        targetName: String,
        bytes: ByteArray,
        mimeType: String,
        expectedRootId: String,
        verifyRoot: (String) -> Unit,
        tempSuffix: String = ".md",
        maxBytes: Int = ArchiveCodec.MAX_FILE_BYTES,
    ): ArchiveDocument {
        ArchiveCodec.validateCreatedName(targetName)
        verifyRoot(expectedRootId)
        val preexistingDocs = directory.listChildren()
        val preexistingIds = preexistingDocs.mapTo(HashSet()) { it.id }
        if (preexistingDocs.any { it.name == targetName }) {
            throw IllegalStateException("目标版本已存在，无法覆盖。")
        }
        val tempDoc = createTempDocument(directory, targetName, preexistingDocs, preexistingIds, mimeType, tempSuffix)
        var renameAttempted = false
        try {
            directory.writeDocument(tempDoc, bytes)
            verifyDocumentBytes(directory, tempDoc, bytes, maxBytes, "发布档案失败：临时文件写入校验不一致。")
            verifyRoot(expectedRootId)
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
            verifyRoot(expectedRootId)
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
                directory.readDocument(actual, maxBytes)
            } catch (error: Exception) {
                throw IllegalStateException("发布结果不确定，请先刷新档案核对目标版本后再操作。", error)
            }
            if (!finalBytes.contentEquals(bytes)) {
                throw IllegalStateException("发布结果不确定，请先刷新档案核对目标版本后再操作。")
            }
            verifyRoot(expectedRootId)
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
            val cleaned = cleanupExactTempDocument(directory, tempDoc)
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
        directory: ArchiveDirectory,
        targetName: String,
        preexistingDocs: List<ArchiveDocument>,
        preexistingIds: Set<String>,
        mimeType: String,
        tempSuffix: String,
    ): ArchiveDocument {
        repeat(ArchiveCodec.MAX_UID_ATTEMPTS) {
            val tempName = ".$targetName.tmp-${randomArchiveHex(8)}$tempSuffix"
            if (preexistingDocs.any { it.name == tempName }) return@repeat
            var createError: Throwable? = null
            val created = try {
                directory.createDocument(tempName, mimeType)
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
                val cleaned = leaked?.let { cleanupExactTempDocument(directory, it) } ?: true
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
            if (created.isDirectory || created.isLink || created.name != tempName) {
                throw IllegalStateException("发布档案失败：存储提供方改变了临时文件名，请先刷新档案核对。")
            }
            return created
        }
        throw IllegalStateException("无法创建唯一的临时文件。")
    }

    private fun verifyDocumentBytes(
        directory: ArchiveDirectory,
        document: ArchiveDocument,
        expected: ByteArray,
        maxBytes: Int,
        errorMessage: String,
    ) {
        val actual = directory.readDocument(document, maxBytes)
        if (!actual.contentEquals(expected)) {
            throw IllegalStateException(errorMessage)
        }
    }

    private fun cleanupExactTempDocument(directory: ArchiveDirectory, temp: ArchiveDocument): Boolean {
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
}
