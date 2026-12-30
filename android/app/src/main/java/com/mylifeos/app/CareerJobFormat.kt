package com.mylifeos.app

const val JOB_JD_HEADER = "【MyLifeOS 岗位JD v1】"
const val MAX_JD_REQUIREMENTS = 64
const val MAX_JD_TITLE_BYTES = 512
const val MAX_JD_REQ_BYTES = 1024
const val MAX_JOB_LINKS = 256

private const val JD_TITLE_PREFIX = "- 岗位名称："
private const val JD_REQ_PREFIX = "- 要求："
private const val JD_CHECK_PREFIX = "- 核对："

data class CareerJdCheck(
    val reqIndex: Int,
    val reviewed: Boolean = false,
    val keys: List<String> = emptyList(),
)

data class CareerJobJdDraft(
    val title: String,
    val requirements: List<String> = emptyList(),
    val checks: List<CareerJdCheck> = emptyList(),
)

data class CareerLinkedEvidence(
    val key: String,
    val exists: Boolean = false,
    val kind: String = "",
    val label: String = "",
    val latestKey: String = "",
    val stale: Boolean = false,
    val status: String = "",
    val usable: Boolean = false,
    val reason: String = "",
    val achievement: CareerAchievementView? = null,
    val record: ArchiveRecord? = null,
)

data class CareerEvidenceCandidate(
    val key: String,
    val kind: String,
    val title: String,
    val status: String,
    val usable: Boolean,
    val reasons: List<String>,
    val matchedTerms: List<String>,
    val capability: String = "",
    val capabilityStatus: String = "",
    val sourceLinks: List<String> = emptyList(),
    val uid: String,
    val version: Long,
)

data class CareerRequirementMatch(
    val index: Int,
    val reqIndex: Int,
    val text: String,
    val reviewed: Boolean,
    val keys: List<String>,
    val status: String,
    val statusReasons: List<String>,
    val questions: List<String>,
    val linkedEvidence: List<CareerLinkedEvidence>,
    val candidates: List<CareerEvidenceCandidate>,
)

fun careerIsJobJdBody(body: String): Boolean = StructuredRules.isHeaderExact(body, JOB_JD_HEADER)
fun careerIsJobJdRecord(record: ArchiveRecord): Boolean =
    record.kind == "求职" && careerIsJobJdBody(record.body)

fun careerIsPlainJobRecord(record: ArchiveRecord): Boolean =
    record.kind == "求职" && !careerIsJobJdBody(record.body) && !careerIsResumeBody(record.body)

private fun careerCleanJdField(label: String, raw: String, maxBytes: Int, allowEmpty: Boolean): String {
    if (raw.contains('\n') || raw.contains('\r') || StructuredRules.hasNul(raw)) {
        throw IllegalArgumentException("${label}只能填写一段文字，不能换行或包含 NUL。")
    }
    val value = StructuredRules.unicodeTrim(raw)
    if (!allowEmpty && value.isEmpty()) throw IllegalArgumentException("${label}不能为空。")
    if (StructuredRules.utf8Bytes(value) > maxBytes) {
        throw IllegalArgumentException("${label}过长（上限 ${maxBytes} 字节）。")
    }
    return value
}

private fun careerJdParseField(label: String, raw: String, maxBytes: Int, allowEmpty: Boolean): String? =
    try {
        careerCleanJdField(label, raw, maxBytes, allowEmpty)
    } catch (_: IllegalArgumentException) {
        null
    }

private fun careerCleanKeys(keys: List<String>): List<String> = keys.distinct()

fun careerJdCheckAt(draft: CareerJobJdDraft, reqIndex: Int): CareerJdCheck =
    draft.checks.firstOrNull { it.reqIndex == reqIndex } ?: CareerJdCheck(reqIndex)

fun careerJdDraftLinks(draft: CareerJobJdDraft): List<String> {
    val out = LinkedHashSet<String>()
    for (index in 1..draft.requirements.size) {
        out.addAll(careerJdCheckAt(draft, index).keys)
    }
    return out.toList()
}

fun careerFormatJobJdBody(draft: CareerJobJdDraft): String {
    val title = careerCleanJdField("岗位名称", draft.title, MAX_JD_TITLE_BYTES, false)
    if (draft.requirements.isEmpty() || draft.requirements.size > MAX_JD_REQUIREMENTS) {
        throw IllegalArgumentException("岗位要求数量须为 1 至 64 条。")
    }
    val requirements = draft.requirements.map { careerCleanJdField("要求", it, MAX_JD_REQ_BYTES, false) }
    val seen = HashSet<Int>()
    for (check in draft.checks) {
        if (check.reqIndex !in 1..requirements.size) throw IllegalArgumentException("核对条目序号超出岗位要求范围。")
        if (!seen.add(check.reqIndex)) throw IllegalArgumentException("同一要求不能有多条核对记录。")
        val keys = careerCleanKeys(check.keys)
        if (keys.size > MAX_JOB_LINKS) throw IllegalArgumentException("单条要求的关联依据不能超过 256 个精确版本。")
        if (keys.any { !StructuredRules.isExactKey(it) }) throw IllegalArgumentException("核对依据编号格式无效。")
    }
    val lines = arrayListOf(JOB_JD_HEADER, "$JD_TITLE_PREFIX$title")
    requirements.forEach { lines.add("$JD_REQ_PREFIX$it") }
    for (index in 1..requirements.size) {
        val check = careerJdCheckAt(draft, index)
        if (check.reviewed || check.keys.isNotEmpty()) {
            val state = if (check.reviewed) "已确认" else "待核实"
            val keys = careerCleanKeys(check.keys)
            lines.add("$JD_CHECK_PREFIX$index|$state|${if (keys.isEmpty()) "-" else keys.joinToString(" ")}")
        }
    }
    return lines.joinToString("\n")
}

fun careerParseJobJdBody(body: String): CareerJobJdDraft? {
    if (!careerIsJobJdBody(body)) return null
    val nonEmpty = StructuredRules.normalizeNewlines(body).split("\n")
        .filter { StructuredRules.unicodeTrim(it).isNotEmpty() }
    if (nonEmpty.size < 3 || nonEmpty[0] != JOB_JD_HEADER || !nonEmpty[1].startsWith(JD_TITLE_PREFIX)) return null
    val title = careerJdParseField("岗位名称", nonEmpty[1].substring(JD_TITLE_PREFIX.length), MAX_JD_TITLE_BYTES, false) ?: return null
    val requirements = ArrayList<String>()
    val checks = ArrayList<CareerJdCheck>()
    var inChecks = false
    for (index in 2 until nonEmpty.size) {
        val line = nonEmpty[index]
        when {
            line.startsWith(JD_REQ_PREFIX) -> {
                if (inChecks) return null
                val value = careerJdParseField("要求", line.substring(JD_REQ_PREFIX.length), MAX_JD_REQ_BYTES, false) ?: return null
                if (value.isEmpty()) return null
                requirements.add(value)
                if (requirements.size > MAX_JD_REQUIREMENTS) return null
            }
            line.startsWith(JD_CHECK_PREFIX) -> {
                inChecks = true
                val parts = line.substring(JD_CHECK_PREFIX.length).split("|")
                if (parts.size != 3) return null
                val idxRaw = StructuredRules.unicodeTrim(parts[0])
                if (idxRaw.isEmpty() || (idxRaw.length > 1 && idxRaw[0] == '0') || idxRaw.any { it !in '0'..'9' }) return null
                val idx = idxRaw.toIntOrNull() ?: return null
                if (idx !in 1..requirements.size || checks.any { it.reqIndex == idx }) return null
                val state = StructuredRules.unicodeTrim(parts[1])
                if (state != "已确认" && state != "待核实") return null
                val rawKeys = StructuredRules.unicodeTrim(parts[2])
                val keys = ArrayList<String>()
                if (rawKeys != "-") {
                    if (rawKeys.isEmpty()) return null
                    for (token in rawKeys.split(" ")) {
                        val trimmed = StructuredRules.unicodeTrim(token)
                        if (trimmed.isEmpty()) continue
                        if (!StructuredRules.isExactKey(trimmed)) return null
                        if (!keys.contains(trimmed)) keys.add(trimmed)
                    }
                }
                if (keys.size > MAX_JOB_LINKS) return null
                checks.add(CareerJdCheck(idx, state == "已确认", keys))
            }
            else -> return null
        }
    }
    return CareerJobJdDraft(title, requirements, checks).takeIf { requirements.isNotEmpty() }
}

fun careerValidateJobJdBody(body: String, links: List<String>, records: List<ArchiveRecord>) {
    if (links.size > MAX_JOB_LINKS) throw IllegalArgumentException("关联记录最多 256 条。")
    val draft = careerParseJobJdBody(body)
        ?: throw IllegalArgumentException("岗位 JD 格式无效：首行须为「$JOB_JD_HEADER」，其后为「- 岗位名称：」与至少一行「- 要求：」，末尾可选「- 核对：序号|已确认或待核实|精确版本编号（空格分隔或 -）」。")
    val byKey = records.associateBy { it.key }
    for (check in draft.checks) {
        for (key in check.keys) {
            if (!links.contains(key)) throw IllegalArgumentException("核对依据 $key 须同时列入记录的「关联」列表。")
            val target = byKey[key] ?: throw IllegalArgumentException("核对依据 $key 在档案中不存在。")
            if (target.kind != "经历" && !(target.kind == "项目" && careerIsAchievementRecord(target))) {
                throw IllegalArgumentException("核对依据 $key 须为经历原文或成果整理记录（当前为「${target.kind}」）。")
            }
        }
    }
}

fun careerRemapChecks(oldDraft: CareerJobJdDraft, newRequirements: List<String>): List<CareerJdCheck> {
    val used = HashSet<Int>()
    val out = ArrayList<CareerJdCheck>()
    for ((index, text) in newRequirements.withIndex()) {
        var oldIndex = -1
        for (j in oldDraft.requirements.indices) {
            if (oldDraft.requirements[j] == text && !used.contains(j)) {
                oldIndex = j
                break
            }
        }
        if (oldIndex >= 0) {
            used.add(oldIndex)
            val check = careerJdCheckAt(oldDraft, oldIndex + 1)
            out.add(CareerJdCheck(index + 1, check.reviewed, check.keys.toList()))
        }
    }
    return out
}

fun careerSetRequirementKeys(draft: CareerJobJdDraft, reqIndex: Int, keys: List<String>): CareerJobJdDraft {
    val clean = careerCleanKeys(keys)
    val next = draft.checks.filter { it.reqIndex != reqIndex } + CareerJdCheck(reqIndex, false, clean)
    return draft.copy(checks = next)
}

fun careerSetRequirementReviewed(draft: CareerJobJdDraft, reqIndex: Int, reviewed: Boolean): CareerJobJdDraft {
    val current = careerJdCheckAt(draft, reqIndex)
    val next = draft.checks.filter { it.reqIndex != reqIndex } +
        CareerJdCheck(reqIndex, reviewed && current.keys.isNotEmpty(), current.keys)
    return draft.copy(checks = next)
}

private val JD_SECTION_ONLY = Regex(
    "^(岗位职责|工作职责|工作内容|任职要求|岗位要求|任职资格|职位要求|职位描述|岗位描述|职责描述|优先条件|加分项|qualifications|responsibilities|requirements|job description|about the role)\\s*[:：]?\\s*$",
    RegexOption.IGNORE_CASE,
)
private val JD_SECTION_PREFIX = Regex(
    "^(岗位职责|工作职责|工作内容|任职要求|岗位要求|任职资格|职位要求|职位描述|职责|要求)\\s*[:：]\\s*"
)

internal fun careerDecomposeJdTextEntries(raw: String, limit: Int): List<String> {
    val out = ArrayList<String>()
    for (rawLine in StructuredRules.normalizeNewlines(raw).split("\n")) {
        var value = StructuredRules.unicodeTrim(rawLine)
        if (value.isEmpty()) continue
        value = value.replace(Regex("^(?:[-*•·▪◦]|\\d{1,2}[.、）)]|[（(]\\d{1,2}[)）]|第[一二三四五六七八九十百]+[条点])\\s*"), "").trim()
        if (value.isEmpty() || JD_SECTION_ONLY.matches(value)) continue
        value = value.replace(JD_SECTION_PREFIX, "").trim()
        if (value.isEmpty() || out.contains(value)) continue
        out.add(value)
        if (out.size >= limit) break
    }
    return out
}

fun careerDecomposeJdText(raw: String): List<String> =
    careerDecomposeJdTextEntries(raw, MAX_JD_REQUIREMENTS)

private val JD_ASCII_STOP = setOf("and", "the", "for", "with", "you", "are", "can", "will", "our", "all", "not", "but", "from", "have", "has", "any")
private val JD_BI_STOP = setOf("以上", "以下", "优先", "相关", "工作", "岗位", "职责", "要求", "任职", "具备", "以及", "进行", "熟悉", "精通", "良好", "负责", "完成", "具有", "经验", "能力", "使用", "能够", "学习", "较好", "扎实", "熟练", "独立", "按时")
private val JD_BI_BREAK = setOf("的", "和", "与", "及", "在", "为", "对", "或", "了", "等", "并", "把", "被", "是")

fun careerExtractRequirementTerms(text: String): List<String> {
    val out = LinkedHashSet<String>()
    val asciiMatches = Regex("[a-z][a-z0-9+#.-]{1,24}", RegexOption.IGNORE_CASE).findAll(text).map { it.value.lowercase() }.toList()
    for (word in asciiMatches) {
        val clean = word.trimEnd('.', '-')
        if (clean.length >= 2 && !JD_ASCII_STOP.contains(clean)) {
            out.add(clean)
            if (out.size >= 48) return out.toList()
        }
    }
    for (run in Regex("[\\u4e00-\\u9fff]{2,}").findAll(text).map { it.value }.toList()) {
        if (run.length <= 6) {
            out.add(run)
            if (out.size >= 48) return out.toList()
        }
        for (i in 0 until run.length - 1) {
            val bi = run.substring(i, i + 2)
            if (JD_BI_STOP.contains(bi) || JD_BI_BREAK.contains(bi.substring(0, 1)) || JD_BI_BREAK.contains(bi.substring(1, 2))) continue
            out.add(bi)
            if (out.size >= 48) return out.toList()
        }
    }
    return out.toList()
}

private fun careerFirstLine(body: String): String =
    StructuredRules.normalizeNewlines(body).split("\n").firstOrNull { StructuredRules.unicodeTrim(it).isNotEmpty() }
        ?.let(StructuredRules::unicodeTrim) ?: "（正文为空）"

fun careerAchievementBlockingReasons(achievement: CareerAchievementView): List<String> {
    val out = ArrayList<String>()
    val staleEvidence = achievement.evidence.filter { it.stale || it.withdrawn || !it.exists || it.code == "bad_key" }
    for (ev in staleEvidence.take(2)) out.add(ev.note.ifEmpty { "${ev.key}：${ev.status}" })
    if (achievement.unverifiedNumbers.isNotEmpty()) {
        out.add("无依据数字「${achievement.unverifiedNumbers.take(4).joinToString("、")}」未见于当前有效原文")
    }
    for (question in achievement.questions.filter { it.blocking }.take(2)) {
        if (!out.contains(question.text)) out.add(question.text)
    }
    if (out.isEmpty() && !achievement.ready) out.add("成果核对状态为「${achievement.status}」，尚未达到可引用结论。")
    return out
}

fun careerResolveJobEvidence(records: List<ArchiveRecord>, key: String): CareerLinkedEvidence {
    val byKey = records.associateBy { it.key }
    val latestByUid = StructuredRules.latestByUid(records)
    val record = byKey[key]
        ?: return CareerLinkedEvidence(key, latestKey = "", status = "依据缺失", reason = "未找到所引精确版本 $key，缺失依据不能作为有效依据；请移除或重新选择存在的版本。")
    val latestKey = latestByUid[record.uid]?.key ?: key
    val stale = latestKey != key
    val label = careerFirstLine(record.body)
    if (record.kind == "经历") {
        if (stale) {
            return CareerLinkedEvidence(key, true, record.kind, label, latestKey, true, "待复核", false, "经历 $key 是旧版（已有新版 $latestKey），旧链接保留不自动替换；请回看新旧两版原文后手工决定是否改引。", record = record)
        }
        if (!careerRecordValid(record, records)) {
            return CareerLinkedEvidence(key, true, record.kind, label, latestKey, false, "记录无效", false, "经历 $key 未通过记录自身校验，不能作为当前有效原文。", record = record)
        }
        return CareerLinkedEvidence(key, true, record.kind, label, latestKey, false, "原文当前版", true, "", record = record)
    }
    if (record.kind == "项目" && careerIsAchievementRecord(record)) {
        if (stale) {
            return CareerLinkedEvidence(key, true, record.kind, label, latestKey, true, "待复核", false, "成果旧版 $key 已有新版 $latestKey，不作为有效结论；请查看新版成果并手工改引。", record = record)
        }
        val achievement = careerAnalyzeAchievement(records, record)
        if (!achievement.ready || achievement.review || achievement.status != "已核对") {
            val reasons = careerAchievementBlockingReasons(achievement)
            return CareerLinkedEvidence(key, true, record.kind, label, latestKey, false, achievement.status, false, "成果「${label.take(24)}」：${reasons.joinToString("；")}", achievement, record)
        }
        return CareerLinkedEvidence(key, true, record.kind, achievement.draft.ifEmpty { label }, latestKey, false, "已核对", true, "", achievement, record)
    }
    return CareerLinkedEvidence(key, true, record.kind, label, latestKey, stale, "不支持此类依据", false, "关联记录 $key 类型为「${record.kind}」，岗位要求只关联经历原文或成果整理记录。", record = record)
}

private fun careerIsRelevantMatch(matched: List<String>): Boolean =
    matched.size >= 2 || matched.any { it.matches(Regex("(?i)^[a-z0-9].*")) || it.length >= 3 }

fun careerMatchRequirementAt(records: List<ArchiveRecord>, draft: CareerJobJdDraft, index: Int): CareerRequirementMatch {
    val latest = StructuredRules.latestByUid(records).values
        .sortedWith(compareByDescending<ArchiveRecord> { it.created }.thenBy { it.key })
    val text = draft.requirements.getOrElse(index) { "" }
    val reqIndex = index + 1
    val check = careerJdCheckAt(draft, reqIndex)
    val terms = careerExtractRequirementTerms(text)
    val candidates = ArrayList<CareerEvidenceCandidate>()

    for (record in latest) {
        if (record.kind == "项目" && careerIsAchievementRecord(record)) {
            val achievement = careerAnalyzeAchievement(records, record)
            val hay = "${achievement.action}\n${achievement.result}\n${achievement.capability}".lowercase()
            val matched = terms.filter { hay.contains(it.lowercase()) }
            if (careerIsRelevantMatch(matched)) {
                val ready = achievement.ready && !achievement.review && achievement.status == "已核对"
                candidates.add(
                    CareerEvidenceCandidate(
                        key = record.key,
                        kind = "成果",
                        title = achievement.draft.ifEmpty { careerFirstLine(achievement.action) },
                        status = achievement.status,
                        usable = ready,
                        reasons = if (ready) emptyList() else careerAchievementBlockingReasons(achievement),
                        matchedTerms = matched,
                        capability = achievement.capability,
                        capabilityStatus = achievement.capabilityStatus,
                        sourceLinks = record.links,
                        uid = record.uid,
                        version = record.version,
                    )
                )
            }
        }
    }
    for (record in latest) {
        if (record.kind != "经历" || !careerRecordValid(record, records)) continue
        val matched = terms.filter { record.body.lowercase().contains(it.lowercase()) }
        if (careerIsRelevantMatch(matched)) {
            candidates.add(
                CareerEvidenceCandidate(
                    key = record.key,
                    kind = "经历",
                    title = careerFirstLine(record.body),
                    status = "原文当前版",
                    usable = true,
                    reasons = emptyList(),
                    matchedTerms = matched,
                    uid = record.uid,
                    version = record.version,
                )
            )
        }
    }
    candidates.sortWith(compareByDescending<CareerEvidenceCandidate> { it.usable }.thenByDescending { it.matchedTerms.size })

    val linked = check.keys.map { careerResolveJobEvidence(records, it) }
    val problems = linked.filter { !it.usable }
    val status: String
    val statusReasons = ArrayList<String>()
    val questions = ArrayList<String>()
    when {
        check.keys.isEmpty() -> {
            status = "缺少证据"
            statusReasons.add("尚未为该要求关联任何经历原文或已核对成果。缺少证据只表示当前档案暂无可引用依据，不等于你不具备这项能力。")
            candidates.firstOrNull()?.let { top ->
                questions.add("本地匹配到疑似相关记录「${top.title.take(32)}」但未确认关联：请核对其中是否有你本人针对此要求的真实行动与结果。")
            }
            questions.add("针对「${text.take(50)}」，你在过去具体承担了哪一步行动、产生了什么结果？可先补记一段经历原文。")
            questions.add("是否有可回看的项目复盘、交付记录或他人反馈原文能支持这一要求？找到后可关联精确版本。")
        }
        problems.isNotEmpty() -> {
            status = "待核实"
            problems.forEach { statusReasons.add(it.reason) }
            if (problems.any { it.stale || it.status == "待复核" }) {
                questions.add("旧链接指向的原文已有新版：请对照新旧两版原文（确认事实是否变化，如采用范围是否缩小）后手工改引新版，并重新核对结论。")
            }
            if (problems.any { !it.achievement?.unverifiedNumbers.isNullOrEmpty() || it.status == "数字待核" }) {
                questions.add("成果或条目中存在未见于原文的数字：请补充记载该数据的原文精确版本，或删去无依据数字后再核对。")
            }
            questions.add("核对这些依据是否直接说明了你满足「${text.take(40)}」：区分你本人的行动与团队整体表现，必要时整理为成果或补记经历。")
        }
        check.reviewed -> {
            status = "已支持"
            statusReasons.add("已关联当前有效依据，且本人已确认此要求的匹配结论。")
        }
        else -> {
            status = "待核实"
            statusReasons.add("已找到当前有效依据并关联，但本人尚未确认；请核对依据是否直接支撑该要求后确认匹配。")
            questions.add("确认这些经历/成果能直接回答「${text.take(50)}」吗？如有差距请补记经历或调整表述边界。")
        }
    }
    return CareerRequirementMatch(index, reqIndex, text, check.reviewed, check.keys, status, statusReasons, questions, linked, candidates.take(8))
}

fun careerMatchJobRequirements(records: List<ArchiveRecord>, draft: CareerJobJdDraft): List<CareerRequirementMatch> =
    draft.requirements.indices.map { careerMatchRequirementAt(records, draft, it) }
