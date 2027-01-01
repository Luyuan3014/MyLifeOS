package com.mylifeos.app

import java.security.SecureRandom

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

private val archiveSecureRandom = SecureRandom()
