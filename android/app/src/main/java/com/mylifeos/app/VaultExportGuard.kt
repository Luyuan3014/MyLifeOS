package com.mylifeos.app

internal object VaultExportGuard {
    private const val MANUAL_CHECK_NOTICE =
        "应用未写入也不会删除该文件；系统选择器可能已先创建空文件，请到文件管理器手动核对该位置并移出或清理。"

    fun encryptedVaultContainmentError(
        authority: String?,
        documentId: String?,
        vaultTreeDocumentId: String?,
    ): String? {
        val treeId = vaultTreeDocumentId?.takeIf { it.isNotBlank() }
            ?: return "无法确认当前加密库根目录标识，已拒绝导出且未写入。$MANUAL_CHECK_NOTICE"
        if (authority.isNullOrBlank() || authority !in ArchiveSafPolicy.SAFE_AUTHORITIES) {
            return "导出目标不是受支持的本机存储提供方，无法排除其位于当前加密档案库内，已拒绝写入。$MANUAL_CHECK_NOTICE"
        }
        if (documentId.isNullOrBlank()) {
            return "无法解析导出目标的本机文档 ID，无法排除其位于当前加密档案库内，已拒绝写入。$MANUAL_CHECK_NOTICE"
        }
        val vault = parseDocId(treeId)
            ?: return "当前加密库根目录文档标识格式不可判定，已拒绝导出且未写入。$MANUAL_CHECK_NOTICE"
        val target = parseDocId(documentId)
            ?: return "导出目标文档 ID 路径段不可判定，无法确认是否在加密库外，已拒绝写入。$MANUAL_CHECK_NOTICE"
        if (isSameOrDescendant(target, vault)) {
            return "导出目标位于当前加密档案库目录或其子项内（或指向库目录本身），已拒绝写入。导出的是未加密明文，不能放进加密库目录。$MANUAL_CHECK_NOTICE"
        }
        return null
    }

    private class ParsedDocId(val volume: String, val segments: List<String>)

    private fun parseDocId(docId: String): ParsedDocId? {
        if (docId.isBlank() || docId.any { Character.isISOControl(it) }) return null
        val firstColon = docId.indexOf(':')
        if (firstColon <= 0 || docId.indexOf(':', firstColon + 1) >= 0) return null
        val volume = docId.substring(0, firstColon)
        val path = docId.substring(firstColon + 1).trim('/')
        if (path.isEmpty()) return ParsedDocId(volume, emptyList())
        val segments = path.split('/')
        if (segments.any { it.isEmpty() || it == "." || it == ".." }) return null
        return ParsedDocId(volume, segments)
    }

    private fun isSameOrDescendant(target: ParsedDocId, vault: ParsedDocId): Boolean {
        if (!target.volume.equals(vault.volume, ignoreCase = true)) return false
        if (target.segments.size < vault.segments.size) return false
        for (index in vault.segments.indices) {
            if (!target.segments[index].equals(vault.segments[index], ignoreCase = true)) return false
        }
        return true
    }
}
