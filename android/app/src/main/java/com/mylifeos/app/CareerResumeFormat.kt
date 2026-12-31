package com.mylifeos.app

const val RESUME_HEADER = "【MyLifeOS 简历草稿 v1】"
const val MAX_RESUME_ITEMS = 128
const val MAX_RESUME_TITLE_BYTES = 512
const val MAX_RESUME_TARGET_BYTES = 1024
const val MAX_RESUME_REQ_BYTES = 1024
const val MAX_RESUME_TEXT_BYTES = 8192
const val MAX_RESUME_NOTE_BYTES = 8192
const val MAX_RESUME_LINKS = 256

private const val RESUME_TITLE_PREFIX = "- 简历标题："
private const val RESUME_TARGET_PREFIX = "- 目标岗位："
private const val RESUME_SOURCE_PREFIX = "- 来源岗位："
private const val RESUME_REQ_PREFIX = "- 要求："
private const val RESUME_TEXT_PREFIX = "- 条目："
private const val RESUME_NOTE_PREFIX = "- 备注："
private const val RESUME_CHECK_PREFIX = "- 核对："
private const val RESUME_LINKS_PREFIX = "- 依据："

private val RESUME_PRIVATE_WORDS = listOf("私人备注", "内部备注", "内部专用", "请勿外传", "勿外发", "不要写进简历", "（私）", "【私】")

data class CareerResumeItem(
    val requirement: String = "",
    val text: String = "",
    val note: String = "",
    val confirmed: Boolean = false,
    val links: List<String> = emptyList(),
)

data class CareerResumeDraft(
    val title: String = "",
    val targetTitle: String = "",
    val sourceKey: String = "",
    val items: List<CareerResumeItem> = emptyList(),
)

data class CareerResumeEvidenceView(
    val key: String,
    val kind: String = "",
    val status: String = "",
    val latestKey: String = "",
    val usable: Boolean = false,
    val stale: Boolean = false,
    val note: String = "",
)

data class CareerResumeItemPreview(
    val index: Int,
    val requirement: String = "",
    val text: String = "",
    val exportable: Boolean = false,
    val reasons: List<String> = emptyList(),
    val unverifiedNumbers: List<String> = emptyList(),
    val links: List<String> = emptyList(),
    val evidence: List<CareerResumeEvidenceView> = emptyList(),
)

data class CareerResumePreview(
    val exportText: String = "",
    val exportableCount: Int = 0,
    val excludedCount: Int = 0,
    val itemCount: Int = 0,
    val ready: Boolean = false,
    val headerIssues: List<String> = emptyList(),
    val items: List<CareerResumeItemPreview> = emptyList(),
)

fun careerInlineText(value: String): String =
    StructuredRules.unicodeTrim(StructuredRules.normalizeNewlines(value).replace('\n', ' '))

fun careerIsResumeBody(body: String): Boolean = StructuredRules.isHeaderExact(body, RESUME_HEADER)
fun careerIsResumeRecord(record: ArchiveRecord): Boolean =
    record.kind == "求职" && careerIsResumeBody(record.body)

private fun careerCleanResumeField(label: String, raw: String, maxBytes: Int, allowEmpty: Boolean, replaceNewlines: Boolean): String {
    if (!replaceNewlines && (raw.contains('\n') || raw.contains('\r'))) {
        throw IllegalArgumentException("${label}只能填写一行。")
    }
    if (StructuredRules.hasNul(raw)) throw IllegalArgumentException("${label}不能包含 NUL 字符。")
    val value = if (replaceNewlines) careerInlineText(raw) else StructuredRules.unicodeTrim(raw)
    if (!allowEmpty && value.isEmpty()) throw IllegalArgumentException("${label}不能为空。")
    if (StructuredRules.utf8Bytes(value) > maxBytes) {
        throw IllegalArgumentException("${label}过长（上限 ${maxBytes} 字节）。")
    }
    return value
}

private fun careerParseResumeField(label: String, raw: String, maxBytes: Int, allowEmpty: Boolean): String? =
    try {
        careerCleanResumeField(label, raw, maxBytes, allowEmpty, false)
    } catch (_: IllegalArgumentException) {
        null
    }

fun careerResumeLinks(draft: CareerResumeDraft): List<String> {
    val out = LinkedHashSet<String>()
    draft.items.forEach { out.addAll(it.links) }
    return out.toList()
}

fun careerFormatResumeBody(draft: CareerResumeDraft): String {
    val title = careerCleanResumeField("简历标题", draft.title, MAX_RESUME_TITLE_BYTES, false, true)
    val target = careerCleanResumeField("目标岗位", draft.targetTitle, MAX_RESUME_TARGET_BYTES, true, true)
    val source = StructuredRules.unicodeTrim(draft.sourceKey)
    if (source.isNotEmpty() && !StructuredRules.isExactKey(source)) {
        throw IllegalArgumentException("来源岗位编号须为空或规范的精确版本编号。")
    }
    if (draft.items.isEmpty() || draft.items.size > MAX_RESUME_ITEMS) {
        throw IllegalArgumentException("简历条目数量须为 1 至 128 条。")
    }
    val allKeys = careerResumeLinks(draft)
    if (allKeys.size > MAX_RESUME_LINKS) {
        throw IllegalArgumentException("简历关联依据总数不能超过 256 个精确版本。")
    }
    if (allKeys.any { !StructuredRules.isExactKey(it) }) {
        throw IllegalArgumentException("条目依据编号格式无效（须为精确版本编号）。")
    }
    val lines = arrayListOf(
        RESUME_HEADER,
        "$RESUME_TITLE_PREFIX$title",
        "$RESUME_TARGET_PREFIX$target",
        "$RESUME_SOURCE_PREFIX$source",
    )
    for (item in draft.items) {
        val requirement = careerCleanResumeField("对应要求", item.requirement, MAX_RESUME_REQ_BYTES, true, true)
        val text = careerCleanResumeField("条目正文", item.text, MAX_RESUME_TEXT_BYTES, true, true)
        val note = careerCleanResumeField("内部备注", item.note, MAX_RESUME_NOTE_BYTES, true, true)
        val keys = item.links.distinct()
        lines.add("$RESUME_REQ_PREFIX$requirement")
        lines.add("$RESUME_TEXT_PREFIX$text")
        lines.add("$RESUME_NOTE_PREFIX$note")
        lines.add("$RESUME_CHECK_PREFIX${if (item.confirmed) "已核对" else "未核对"}")
        lines.add("$RESUME_LINKS_PREFIX${if (keys.isEmpty()) "-" else keys.joinToString(" ")}")
    }
    return lines.joinToString("\n")
}

fun careerParseResumeBody(body: String): CareerResumeDraft? {
    if (!careerIsResumeBody(body)) return null
    val nonEmpty = StructuredRules.normalizeNewlines(body).split("\n")
        .filter { StructuredRules.unicodeTrim(it).isNotEmpty() }
    if (nonEmpty.size < 9 || nonEmpty[0] != RESUME_HEADER) return null
    if (!nonEmpty[1].startsWith(RESUME_TITLE_PREFIX) ||
        !nonEmpty[2].startsWith(RESUME_TARGET_PREFIX) ||
        !nonEmpty[3].startsWith(RESUME_SOURCE_PREFIX)
    ) return null
    val title = careerParseResumeField("简历标题", nonEmpty[1].substring(RESUME_TITLE_PREFIX.length), MAX_RESUME_TITLE_BYTES, false) ?: return null
    val target = careerParseResumeField("目标岗位", nonEmpty[2].substring(RESUME_TARGET_PREFIX.length), MAX_RESUME_TARGET_BYTES, true) ?: return null
    val source = careerParseResumeField("来源岗位", nonEmpty[3].substring(RESUME_SOURCE_PREFIX.length), 64, true) ?: return null
    if (source.isNotEmpty() && !StructuredRules.isExactKey(source)) return null
    val rest = nonEmpty.size - 4
    if (rest % 5 != 0) return null
    val groups = rest / 5
    if (groups == 0 || groups > MAX_RESUME_ITEMS) return null
    val items = ArrayList<CareerResumeItem>()
    for (group in 0 until groups) {
        val base = 4 + group * 5
        val l0 = nonEmpty[base]
        val l1 = nonEmpty[base + 1]
        val l2 = nonEmpty[base + 2]
        val l3 = nonEmpty[base + 3]
        val l4 = nonEmpty[base + 4]
        if (!l0.startsWith(RESUME_REQ_PREFIX) || !l1.startsWith(RESUME_TEXT_PREFIX) ||
            !l2.startsWith(RESUME_NOTE_PREFIX) || !l3.startsWith(RESUME_CHECK_PREFIX) ||
            !l4.startsWith(RESUME_LINKS_PREFIX)
        ) return null
        val requirement = careerParseResumeField("对应要求", l0.substring(RESUME_REQ_PREFIX.length), MAX_RESUME_REQ_BYTES, true) ?: return null
        val text = careerParseResumeField("条目正文", l1.substring(RESUME_TEXT_PREFIX.length), MAX_RESUME_TEXT_BYTES, true) ?: return null
        val note = careerParseResumeField("内部备注", l2.substring(RESUME_NOTE_PREFIX.length), MAX_RESUME_NOTE_BYTES, true) ?: return null
        val checkValue = StructuredRules.unicodeTrim(l3.substring(RESUME_CHECK_PREFIX.length))
        if (checkValue != "已核对" && checkValue != "未核对") return null
        val rawLinks = StructuredRules.unicodeTrim(l4.substring(RESUME_LINKS_PREFIX.length))
        val links = ArrayList<String>()
        if (rawLinks != "-") {
            if (rawLinks.isEmpty()) return null
            for (token in rawLinks.split(" ")) {
                val key = StructuredRules.unicodeTrim(token)
                if (key.isEmpty()) continue
                if (!StructuredRules.isExactKey(key)) return null
                if (!links.contains(key)) links.add(key)
            }
        }
        if (links.size > MAX_RESUME_LINKS) return null
        items.add(CareerResumeItem(requirement, text, note, checkValue == "已核对", links))
    }
    return CareerResumeDraft(title, target, source, items)
}

fun careerValidateResumeBody(body: String, links: List<String>, records: List<ArchiveRecord>) {
    if (links.size > MAX_RESUME_LINKS) throw IllegalArgumentException("关联记录最多 256 条。")
    val draft = careerParseResumeBody(body)
        ?: throw IllegalArgumentException("简历草稿格式无效：首行须为「$RESUME_HEADER」，其后为「- 简历标题：」「- 目标岗位：」「- 来源岗位：」，随后每组五条「- 要求：」「- 条目：」「- 备注：」「- 核对：已核对或未核对」「- 依据：精确版本编号或 -」。")
    val byKey = records.associateBy { it.key }
    if (draft.sourceKey.isNotEmpty()) {
        val source = byKey[draft.sourceKey]
        if (source == null || source.kind != "求职") {
            throw IllegalArgumentException("来源岗位编号 ${draft.sourceKey} 不存在或不是「求职」记录。")
        }
    }
    for (item in draft.items) {
        for (key in item.links) {
            if (!links.contains(key)) throw IllegalArgumentException("条目依据 $key 须同时列入记录的「关联」列表。")
            val target = byKey[key] ?: throw IllegalArgumentException("条目依据 $key 在档案中不存在。")
            if (target.kind != "经历" && !(target.kind == "项目" && careerIsAchievementRecord(target))) {
                throw IllegalArgumentException("条目依据 $key 须为经历原文或成果整理记录（当前为「${target.kind}」）。")
            }
        }
    }
}

private fun careerPersonNames(records: List<ArchiveRecord>): List<String> {
    val out = LinkedHashSet<String>()
    for (record in records) {
        if (record.kind != "人物") continue
        val first = StructuredRules.normalizeNewlines(record.body).split("\n")
            .map(StructuredRules::unicodeTrim).firstOrNull { it.isNotEmpty() } ?: continue
        var cut = first.length
        for (separator in listOf("（", "(", "：", ":")) {
            val at = first.indexOf(separator)
            if (at >= 0 && at < cut) cut = at
        }
        val name = StructuredRules.unicodeTrim(first.substring(0, cut))
        val bytes = StructuredRules.utf8Bytes(name)
        if (bytes in 4..60) out.add(name)
    }
    return out.toList()
}

private fun careerHasInternalKeyPattern(text: String): Boolean {
    fun isHex(ch: Char): Boolean = ch in '0'..'9' || ch in 'a'..'f'
    val n = text.length
    if (n < 18) return false
    for (i in 0..(n - 18)) {
        if (text[i + 16] == '.' && text[i + 17] in '1'..'9' &&
            (0 until 16).all { text[i + it] in ('0'..'9') || text[i + it] in ('a'..'f') } &&
            (i == 0 || !isHex(text[i - 1]))
        ) return true
    }
    return false
}

fun careerScanResumePrivacy(
    text: String,
    names: List<String>,
    extraPaths: List<String> = emptyList(),
    linkedKeys: List<String> = emptyList(),
): List<String> {
    val out = LinkedHashSet<String>()
    val trimmed = StructuredRules.unicodeTrim(text)
    if (trimmed.isEmpty()) return emptyList()
    for (word in RESUME_PRIVATE_WORDS) {
        if (trimmed.contains(word)) out.add("正文含私人/内部备注提示字样「$word」，请清理后导出")
    }
    for (name in names) {
        if (trimmed.contains(name)) {
            out.add("疑似包含第三人身份「$name」，请改为不含具体个人身份的表述（如「协作方」「跨部门团队」）")
        }
    }
    if (trimmed.contains("【MyLifeOS")) out.add("正文含内部格式标记「【MyLifeOS…」，请勿混入对外文本")
    if (careerHasInternalKeyPattern(trimmed)) out.add("正文含内部记录版本编号（如 16 位编号.版本），请删除编号后导出")
    for (key in linkedKeys) {
        if (trimmed.contains(key) || (key.length >= 16 && trimmed.contains(key.take(16)))) {
            out.add("正文含内部关联编号，请删除内部编号后导出")
        }
    }
    if (trimmed.contains('\\')) out.add("正文含反斜杠或本地文件路径分隔符，请移除内部路径")
    for (index in 1 until (trimmed.length - 1).coerceAtLeast(1)) {
        if (index + 1 < trimmed.length && trimmed[index] == ':' && (trimmed[index + 1] == '/' || trimmed[index + 1] == '\\')) {
            val prev = trimmed[index - 1]
            if (prev in 'A'..'Z' || prev in 'a'..'z') out.add("正文含本机磁盘盘符路径，请移除文件路径")
        }
    }
    if (listOf("./", "../", "~/", "附件/", "file://").any { trimmed.contains(it) }) {
        out.add("正文含相对路径、附件路径或本地文件链接，请移除后再导出")
    }
    for (path in extraPaths) {
        if (path.isNotEmpty() && trimmed.contains(path)) out.add("正文含本机目录路径，请删除路径后再导出")
    }
    return out.toList()
}

fun careerPreviewResume(
    records: List<ArchiveRecord>,
    draft: CareerResumeDraft,
    extraPaths: List<String> = emptyList(),
): CareerResumePreview {
    val names = careerPersonNames(records)
    val headerIssues = ArrayList<String>()
    val byKey = records.associateBy { it.key }
    val latestByUid = StructuredRules.latestByUid(records)
    val title = careerInlineText(draft.title)
    if (title.isEmpty()) headerIssues.add("简历标题为空，请填写对外简历标题")
    if (StructuredRules.utf8Bytes(title) > MAX_RESUME_TITLE_BYTES) headerIssues.add("简历标题过长（上限 512 字节）")
    for (issue in careerScanResumePrivacy(title, names, extraPaths, emptyList())) {
        if (!headerIssues.contains("标题：$issue")) headerIssues.add("标题：$issue")
    }

    val itemPreviews = ArrayList<CareerResumeItemPreview>()
    val bullets = ArrayList<String>()
    var exportableCount = 0
    for ((index, item) in draft.items.withIndex()) {
        val text = careerInlineText(item.text)
        val keys = item.links.distinct()
        val reasons = ArrayList<String>()
        val evidence = ArrayList<CareerResumeEvidenceView>()
        val sourceExperienceKeys = LinkedHashSet<String>()

        when {
            text.isEmpty() -> reasons.add("条目正文为空：请填写对外简历表述后再核对")
            StructuredRules.utf8Bytes(text) > MAX_RESUME_TEXT_BYTES -> reasons.add("条目正文过长（上限 8192 字节）")
        }
        if (item.links.isEmpty()) reasons.add("未关联任何成果或经历精确版本依据")

        for (key in keys) {
            val record = byKey[key]
            if (record == null) {
                val note = "未找到所引精确版本 $key，缺失依据不能作为可导出结论。"
                reasons.add(note)
                evidence.add(CareerResumeEvidenceView(key = key, status = "依据缺失", latestKey = key, note = note))
                continue
            }
            val latestKey = latestByUid[record.uid]?.key ?: key
            val stale = latestKey != key
            when {
                record.kind == "经历" -> {
                    val resolved = careerResolveEvidence(records, listOf(key))[0]
                    if (resolved.usable) {
                        sourceExperienceKeys.add(key)
                    } else {
                        val message = resolved.note.ifEmpty { "经历 $key 当前不可作为有效原文依据（${resolved.status}）" }
                        reasons.add(message)
                    }
                    evidence.add(CareerResumeEvidenceView(key, record.kind, resolved.status, latestKey, resolved.usable, stale, resolved.note))
                }
                record.kind == "项目" && careerIsAchievementRecord(record) -> {
                    if (stale) {
                        val note = "成果旧版 $key 已有新版 $latestKey，旧链接保留待复核，不作为可导出结论；请核对后手工改引新版。"
                        reasons.add(note)
                        evidence.add(CareerResumeEvidenceView(key, record.kind, "待复核", latestKey, false, true, note))
                    } else {
                        val achievement = careerAnalyzeAchievement(records, record)
                        if (achievement.ready && !achievement.review && achievement.status == "已核对") {
                            for (source in achievement.evidence) {
                                if (source.usable && source.kind == "经历") sourceExperienceKeys.add(source.key)
                            }
                            evidence.add(CareerResumeEvidenceView(key, record.kind, achievement.status, latestKey, true, false, "成果已核对且为当前最新版。"))
                        } else {
                            val extra = if (achievement.unverifiedNumbers.isNotEmpty()) "（无依据数字：${achievement.unverifiedNumbers.joinToString("、")}）" else ""
                            val note = "成果 $key 尚未核对通过（${achievement.status}）$extra，不能作为可导出结论；请先在成果页修订核对。"
                            reasons.add(note)
                            evidence.add(CareerResumeEvidenceView(key, record.kind, achievement.status, latestKey, false, false, note))
                        }
                    }
                }
                else -> {
                    val note = "关联记录 $key 类型为「${record.kind}」，简历条目依据仅限经历原文或成果整理记录。"
                    reasons.add(note)
                    evidence.add(CareerResumeEvidenceView(key, record.kind, "不支持此类依据", latestKey, false, stale, note))
                }
            }
        }

        val unverifiedOut = ArrayList<String>()
        if (text.isNotEmpty() && sourceExperienceKeys.isNotEmpty()) {
            val numberCheck = careerCheckClaimNumbers(records, sourceExperienceKeys.toList(), listOf(text))
            unverifiedOut.addAll(numberCheck.unverifiedNumbers)
            if (numberCheck.unverifiedNumbers.isNotEmpty()) {
                reasons.add("数字或用量「${numberCheck.unverifiedNumbers.joinToString("、")}」未在当前有效原文依据中匹配（数值与单位须一致），请补充出处或删除")
            }
            if (numberCheck.effWithoutBasis) {
                reasons.add("效率/节省工时相关表述缺乏当前有效原文依据支持，请补充原文出处或改为有依据的表述")
            }
        }
        if (!item.confirmed) reasons.add("本人尚未核对此条目（新建或编辑后须核对无误并勾选「已核对」）")
        reasons.addAll(careerScanResumePrivacy(text, names, extraPaths, item.links))

        val uniqueReasons = reasons.distinct()
        val exportable = uniqueReasons.isEmpty()
        if (exportable) {
            exportableCount++
            bullets.add("- $text")
        }
        itemPreviews.add(
            CareerResumeItemPreview(
                index = index,
                requirement = item.requirement,
                text = text,
                exportable = exportable,
                reasons = uniqueReasons,
                unverifiedNumbers = unverifiedOut.distinct(),
                links = keys,
                evidence = evidence,
            )
        )
    }

    val excludedCount = draft.items.size - exportableCount
    var ready = exportableCount > 0 && headerIssues.isEmpty()
    var exportText = ""
    if (ready) {
        val candidate = "$title\n\n${bullets.joinToString("\n")}\n"
        val finalIssues = careerScanResumePrivacy(candidate, names, extraPaths, emptyList())
        if (finalIssues.isNotEmpty()) {
            for (issue in finalIssues) if (!headerIssues.contains(issue)) headerIssues.add(issue)
            ready = false
        } else {
            exportText = candidate
        }
    }
    return CareerResumePreview(exportText, exportableCount, excludedCount, draft.items.size, ready, headerIssues.distinct(), itemPreviews)
}

fun careerCanExportResume(preview: CareerResumePreview?, fresh: Boolean, privacyAck: Boolean, busy: Boolean = false): Boolean =
    !busy && fresh && privacyAck && preview != null && preview.ready && preview.exportText.isNotBlank()

fun careerBuildResumeSeedFromMatch(jdKey: String, jdDraft: CareerJobJdDraft, records: List<ArchiveRecord>): CareerResumeDraft {
    val matches = careerMatchJobRequirements(records, jdDraft)
    val byKey = records.associateBy { it.key }
    fun isAllowed(key: String): Boolean {
        val record = byKey[key] ?: return false
        return record.kind == "经历" || (record.kind == "项目" && careerIsAchievementBody(record.body))
    }
    val items = matches.map { match ->
        val linkedAchievement = if (match.status == "已支持") {
            match.linkedEvidence.firstOrNull { it.usable && it.achievement != null }?.achievement
        } else {
            null
        }
        val baseKeys = match.keys.filter(::isAllowed)
        if (linkedAchievement != null) {
            val sourceExp = linkedAchievement.links.filter { byKey[it]?.kind == "经历" }
            val links = (listOf(linkedAchievement.key) + sourceExp + baseKeys).filter(::isAllowed).distinct()
            CareerResumeItem(requirement = match.text, text = linkedAchievement.draft, confirmed = false, links = links)
        } else {
            CareerResumeItem(requirement = match.text, text = "", confirmed = false, links = baseKeys)
        }
    }
    return CareerResumeDraft(
        title = "个人简历（应聘：${jdDraft.title}）",
        targetTitle = jdDraft.title,
        sourceKey = jdKey,
        items = items.ifEmpty { listOf(CareerResumeItem()) }.take(MAX_RESUME_ITEMS),
    )
}
