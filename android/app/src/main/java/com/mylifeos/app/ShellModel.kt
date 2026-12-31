package com.mylifeos.app

internal sealed interface ShellScreen {
    data object Picker : ShellScreen
    data class Home(val query: String = "", val kind: String = ShellModel.FILTER_ALL) : ShellScreen
    data class Detail(val key: String) : ShellScreen
    data class History(val uid: String, val returnKey: String? = null) : ShellScreen
    data class Editor(
        val kind: String,
        val body: String,
        val whenText: String = "",
        val state: String = "",
        val links: List<String> = emptyList(),
        val baseKey: String? = null,
        val returnKey: String? = null,
    ) : ShellScreen
    data object FormatDoc : ShellScreen
    data class VaultUnlock(val uriString: String) : ShellScreen
    data class CreateVaultPassword(
        val targetUriString: String,
        val forMigration: Boolean,
        val sourceUriString: String? = null,
        val sourceLabel: String = "",
    ) : ShellScreen
    data object VaultRecoveryKey : ShellScreen
}

internal data class ShellLinkStatus(
    val link: String,
    val target: ArchiveRecord?,
    val latest: ArchiveRecord?,
) {
    val isMissing: Boolean get() = target == null
    val hasNewer: Boolean get() = target != null && latest != null && latest.version > target.version

    val statusLabel: String
        get() = when {
            target == null -> "当前档案中找不到该版本"
            hasNewer -> "引用对象已有新版 v${latest?.version}，本记录仍指向 v${target.version}"
            else -> "引用为当前最新版"
        }
}

internal data class ShellExportTargetInfo(
    val displayName: String?,
    val size: Long?,
)

internal enum class ShellSaveOutcomeAction {
    GO_HOME,
    STAY_EXTERNAL,
    STAY_EDITOR,
    REFRESH_CURRENT,
}

internal object ShellModel {
    const val FILTER_ALL = "全部"
    const val KIND_EXPERIENCE = "经历"
    const val KIND_JUDGMENT = "判断"
    val KINDS: List<String> = listOf("经历", "人物", "项目", "求职", "判断", "目标", "决策")
    val JUDGMENT_STATES: List<String> = listOf("待确认", "已确认", "已撤回")

    private val spaceRegex = Regex("\\s+")
    private val archiveRecordNameRegex = Regex("^[0-9a-f]{16}\\.[0-9]+\\.md$")
    private val vaultObjectNameRegex = Regex("^[0-9a-f]{64}\\.enc$")

    fun currentRecords(records: List<ArchiveRecord>): List<ArchiveRecord> =
        records.groupBy { it.uid }.values.mapNotNull { versions -> versions.maxByOrNull { it.version } }

    fun latestOf(records: List<ArchiveRecord>, uid: String): ArchiveRecord? =
        records.filter { it.uid == uid }.maxByOrNull { it.version }

    fun findByKey(records: List<ArchiveRecord>, key: String): ArchiveRecord? =
        records.firstOrNull { it.key == key }

    fun historyOf(records: List<ArchiveRecord>, uid: String): List<ArchiveRecord> =
        records.filter { it.uid == uid }.sortedByDescending { it.version }

    fun sortNewestFirst(records: List<ArchiveRecord>): List<ArchiveRecord> =
        records.sortedWith(compareByDescending<ArchiveRecord> { it.created }.thenBy { it.uid })

    fun filterCurrent(records: List<ArchiveRecord>, query: String, kind: String): List<ArchiveRecord> {
        val tokens = query.trim().lowercase().split(spaceRegex).filter { it.isNotEmpty() }
        val byKind = currentRecords(records).filter { kind.isBlank() || kind == FILTER_ALL || it.kind == kind }
        val matched = if (tokens.isEmpty()) byKind else byKind.filter { record ->
            val haystack = listOf(
                record.kind,
                record.body,
                record.whenText,
                record.state,
                record.key,
                record.uid,
                record.created,
                headingOf(record.body, 200),
            ).joinToString("\n").lowercase()
            tokens.all { haystack.contains(it) }
        }
        return sortNewestFirst(matched)
    }

    fun candidateMatches(records: List<ArchiveRecord>, query: String, excludeUid: String?): List<ArchiveRecord> {
        val tokens = query.trim().lowercase().split(spaceRegex).filter { it.isNotEmpty() }
        val ordered = currentRecords(records)
            .filter { excludeUid == null || it.uid != excludeUid }
            .sortedWith(
                compareBy<ArchiveRecord> { record ->
                    KINDS.indexOf(record.kind).let { if (it < 0) KINDS.size else it }
                }.thenByDescending { it.created }.thenBy { it.uid },
            )
        if (tokens.isEmpty()) return ordered
        return ordered.filter { record ->
            val haystack = listOf(
                record.kind,
                record.body,
                record.whenText,
                record.state,
                record.key,
                headingOf(record.body, 200),
            ).joinToString("\n").lowercase()
            tokens.all { haystack.contains(it) }
        }
    }

    fun isStructuredMarker(line: String): Boolean =
        line.startsWith("【MyLifeOS ") && line.endsWith("】")

    fun isStructuredBody(body: String): Boolean {
        val first = normalizeNewlines(body).split('\n').firstOrNull()?.trim() ?: return false
        return isStructuredMarker(first)
    }

    fun headingOf(body: String, maxChars: Int = 72): String {
        val lines = normalizeNewlines(body).split('\n').map { it.trim() }.filter { it.isNotEmpty() }
        if (lines.isEmpty()) return "（正文为空）"
        val structured = isStructuredMarker(lines[0])
        val index = if (structured) 1 else 0
        var text = ""
        if (index < lines.size) {
            var line = lines[index]
            if (line.startsWith("- ")) line = line.substring(2)
            val colon = line.indexOf('：')
            if (structured && colon in 1..24) {
                val value = line.substring(colon + 1).trim()
                text = if (value.isNotEmpty() && value != "-") {
                    value
                } else {
                    lines.getOrElse(index + 1) { "" }.trim()
                }
            } else {
                text = line
            }
        }
        if (text.isBlank()) text = "（正文为空）"
        return clip(text, maxChars)
    }

    fun snippetOf(body: String, maxChars: Int = 120): String {
        val lines = normalizeNewlines(body).split('\n').map { it.trim() }.filter { it.isNotEmpty() }
        if (lines.size <= 1) return ""
        val rest = lines.drop(1).joinToString(" ")
        return clip(rest, maxChars)
    }

    fun clip(text: String, maxChars: Int): String {
        if (maxChars <= 0 || text.length <= maxChars) return text
        val end = if (Character.isHighSurrogate(text[maxChars - 1])) maxChars - 1 else maxChars
        return text.substring(0, maxOf(1, end)).trimEnd() + "…"
    }

    fun linkStatusOf(link: String, records: List<ArchiveRecord>): ShellLinkStatus {
        val target = findByKey(records, link)
        val latest = if (target == null) null else latestOf(records, target.uid)
        return ShellLinkStatus(link, target, latest)
    }

    fun linkStatuses(record: ArchiveRecord, records: List<ArchiveRecord>): List<ShellLinkStatus> =
        record.links.map { linkStatusOf(it, records) }

    fun needsReview(record: ArchiveRecord, records: List<ArchiveRecord>): Boolean {
        if (record.kind != KIND_JUDGMENT || record.state == "已撤回") return false
        return record.links.any { linkStatusOf(it, records).hasNewer }
    }

    fun hasNewerLink(record: ArchiveRecord, records: List<ArchiveRecord>): Boolean =
        record.links.any { linkStatusOf(it, records).hasNewer }

    fun hasMissingLink(record: ArchiveRecord, records: List<ArchiveRecord>): Boolean =
        record.links.any { linkStatusOf(it, records).isMissing }

    fun badgesOf(record: ArchiveRecord, records: List<ArchiveRecord>): List<String> {
        val badges = mutableListOf<String>()
        if (record.kind == KIND_JUDGMENT && record.state.isNotBlank()) badges.add(record.state)
        if (needsReview(record, records)) badges.add("待复核")
        if (hasMissingLink(record, records)) badges.add("引用缺失")
        if (record.kind != KIND_JUDGMENT && hasNewerLink(record, records)) badges.add("关联有新版")
        return badges
    }

    fun judgmentAdvice(record: ArchiveRecord, records: List<ArchiveRecord>): String? {
        if (record.kind != KIND_JUDGMENT) return null
        val review = needsReview(record, records)
        return when (record.state) {
            "待确认" -> if (review) {
                "状态为「待确认」，且直接引用的依据已有新版（待复核）。核对经历后可修订状态；旧引用不会被自动替换。"
            } else {
                "状态为「待确认」：这是本人尚未确认的推断，不作为已确认结论使用。"
            }
            "已确认" -> if (review) {
                "状态为「已确认」，但直接引用的依据已有新版（待复核）。请回看新版原文后修订并重新确认；旧引用不会被自动替换。"
            } else {
                "状态为「已确认」：所引精确版本仍为当前最新版。"
            }
            "已撤回" -> "状态为「已撤回」：撤回的判断与旧版原文不作为当前有效依据，旧版本仍完整保留。"
            else -> "该判断的状态为空或不在「待确认 / 已确认 / 已撤回」之内，可通过修订重新选择状态。"
        }
    }

    fun backlinksOf(record: ArchiveRecord, records: List<ArchiveRecord>): List<ArchiveRecord> =
        sortNewestFirst(currentRecords(records).filter { it.key != record.key && record.key in it.links })

    fun pendingReviewCount(records: List<ArchiveRecord>): Int =
        currentRecords(records).count { needsReview(it, records) }

    fun toggleLink(links: List<String>, key: String): List<String> =
        if (links.contains(key)) links.filter { it != key } else links + key

    fun moveLink(links: List<String>, index: Int, delta: Int): List<String> {
        val target = index + delta
        if (index !in links.indices || target !in links.indices) return links
        val next = links.toMutableList()
        val item = next.removeAt(index)
        next.add(target, item)
        return next
    }

    fun validateEditor(
        kind: String,
        body: String,
        whenText: String,
        state: String,
        links: List<String>,
        baseKey: String?,
        records: List<ArchiveRecord>,
    ): String? {
        if (kind !in KINDS) return "请选择记录类型（经历、人物、项目、求职、判断、目标、决策）。"
        if (body.isBlank()) return "正文不能为空，请写下内容后再保存。"
        if (body.indexOf('\u0000') >= 0) return "正文不能包含 NUL 控制字符。"
        if (whenText.indexOf('\n') >= 0 || whenText.indexOf('\r') >= 0) return "发生时间只能填写一行。"
        if (links.distinct().size != links.size) return "关联列表中有重复记录，请移除重复项。"
        val editingUid = baseKey?.substringBeforeLast('.')
        if (editingUid != null && links.any { it.substringBeforeLast('.') == editingUid }) {
            return "不能把当前记录关联到自身。"
        }
        val missingLink = links.firstOrNull { findByKey(records, it) == null }
        if (missingLink != null) return "关联的 $missingLink 在当前档案中不存在，请移除后再保存。"
        if (kind == KIND_JUDGMENT) {
            if (state !in JUDGMENT_STATES) return "判断的状态只能是「待确认」「已确认」或「已撤回」。"
            val hasExperience = links.any { link -> findByKey(records, link)?.kind == KIND_EXPERIENCE }
            if (!hasExperience) return "判断至少需要关联一条「经历」作为依据，请在下方勾选经历。"
        } else if (state.isNotEmpty()) {
            return "只有判断记录可以设置状态。"
        }
        return null
    }

    fun draftFromRecord(record: ArchiveRecord): Draft = Draft(
        kind = record.kind,
        body = record.body,
        whenText = record.whenText,
        state = record.state,
        links = record.links,
        baseKey = record.key,
    )

    fun newEditor(kind: String = KINDS.first()): ShellScreen.Editor {
        val safeKind = if (kind in KINDS) kind else KINDS.first()
        return ShellScreen.Editor(
            kind = safeKind,
            body = "",
            whenText = "",
            state = if (safeKind == KIND_JUDGMENT) "待确认" else "",
            links = emptyList(),
            baseKey = null,
            returnKey = null,
        )
    }

    fun reviseEditor(record: ArchiveRecord): ShellScreen.Editor = ShellScreen.Editor(
        kind = record.kind,
        body = record.body,
        whenText = record.whenText,
        state = record.state,
        links = record.links,
        baseKey = record.key,
        returnKey = record.key,
    )

    fun editorWithKind(editor: ShellScreen.Editor, kind: String): ShellScreen.Editor {
        if (kind !in KINDS || editor.baseKey != null) return editor
        val nextState = if (kind == KIND_JUDGMENT) {
            if (editor.state in JUDGMENT_STATES) editor.state else "待确认"
        } else {
            ""
        }
        return editor.copy(kind = kind, state = nextState)
    }

    fun newVersionKey(before: List<ArchiveRecord>, after: List<ArchiveRecord>): String? {
        val old = before.map { it.key }.toSet()
        return after.lastOrNull { it.key !in old }?.key
    }

    fun defaultExportFileName(text: String): String {
        val firstLine = normalizeNewlines(text).split('\n').firstOrNull { it.isNotBlank() } ?: ""
        val cleanedSource = firstLine.trim().trimStart('#').trim()
        val builder = StringBuilder()
        for (ch in cleanedSource) {
            when {
                ch == '\\' || ch == '/' || ch == ':' || ch == '*' || ch == '?' || ch == '"' ||
                    ch == '<' || ch == '>' || ch == '|' -> builder.append(' ')
                ch.code < 32 || ch.code == 127 -> builder.append(' ')
                else -> builder.append(ch)
            }
        }
        var cleaned = builder.toString().replace(spaceRegex, " ").trim().trim('.').trim()
        if (cleaned.isEmpty()) cleaned = "MyLifeOS简历"
        if (cleaned.length > 48) cleaned = cleaned.substring(0, 48).trim()
        if (cleaned.isEmpty()) cleaned = "MyLifeOS简历"
        return if (cleaned.lowercase().endsWith(".txt")) cleaned else "$cleaned.txt"
    }

    fun shortFolderLabel(raw: String): String {
        val trimmed = raw.trim().trimEnd('/')
        if (trimmed.isEmpty()) return "已选目录"
        val tail = percentDecode(trimmed.substringAfterLast('/'))
        val afterColon = if (tail.contains(':')) tail.substringAfterLast(':') else tail
        val label = afterColon.trim().ifEmpty { trimmed.substringAfterLast('/') }.ifEmpty { "已选目录" }
        return clip(label, 28)
    }

    private fun percentDecode(value: String): String {
        if (!value.contains('%')) return value
        val bytes = java.io.ByteArrayOutputStream()
        var index = 0
        while (index < value.length) {
            val ch = value[index]
            if (ch == '%' && index + 2 < value.length) {
                val high = hexValue(value[index + 1])
                val low = hexValue(value[index + 2])
                if (high >= 0 && low >= 0) {
                    bytes.write((high shl 4) or low)
                    index += 3
                    continue
                }
            }
            val charBytes = ch.toString().toByteArray(Charsets.UTF_8)
            bytes.write(charBytes, 0, charBytes.size)
            index++
        }
        return String(bytes.toByteArray(), Charsets.UTF_8)
    }

    private fun hexValue(ch: Char): Int = when (ch) {
        in '0'..'9' -> ch - '0'
        in 'a'..'f' -> ch - 'a' + 10
        in 'A'..'F' -> ch - 'A' + 10
        else -> -1
    }

    fun shortCreated(created: String): String {
        val text = created.trim()
        if (text.isEmpty()) return "时间未知"
        return if (text.length >= 10 && text[4] == '-' && text[7] == '-') text.substring(0, 10) else clip(text, 32)
    }

    fun isReservedArchiveName(name: String): Boolean {
        val normalized = name.trim().lowercase()
        if (normalized == "档案格式.md") return true
        if (normalized == VaultCrypto.VAULT_FILE_NAME || vaultObjectNameRegex.matches(normalized)) return true
        return archiveRecordNameRegex.matches(normalized)
    }

    fun exportTargetError(info: ShellExportTargetInfo): String? {
        val name = info.displayName?.trim().orEmpty()
        if (name.isEmpty()) {
            return "无法确认目标文件名，为避免写入不安全的位置已取消导出。请返回重试。"
        }
        if (isReservedArchiveName(name)) {
            return "「$name」是 MyLifeOS 档案保留文件名，不能作为导出目标。请换一个新文件名。"
        }
        val size = info.size
        if (size == null || size < 0L) {
            return "无法确认目标文件是否为空，为避免覆盖已有内容已取消导出。请返回并换一个新文件名。"
        }
        if (size > 0L) {
            return "目标文件已有内容，为防止覆盖已取消导出。请返回并换一个新文件名。"
        }
        return null
    }

    fun saveCompletionAction(stillOnOrigin: Boolean, externalPage: Boolean, onEditor: Boolean): ShellSaveOutcomeAction = when {
        stillOnOrigin -> ShellSaveOutcomeAction.GO_HOME
        externalPage -> ShellSaveOutcomeAction.STAY_EXTERNAL
        onEditor -> ShellSaveOutcomeAction.STAY_EDITOR
        else -> ShellSaveOutcomeAction.REFRESH_CURRENT
    }

    private fun normalizeNewlines(text: String): String = text.replace("\r\n", "\n").replace('\r', '\n')
}
