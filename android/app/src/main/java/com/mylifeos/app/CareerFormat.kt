package com.mylifeos.app

const val ACHIEVEMENT_HEADER = "【MyLifeOS 成果整理 v1】"
const val MAX_ACHIEVEMENT_FIELD_BYTES = 4096

private const val CAREER_ACTION_PREFIX = "- 个人行动："
private const val CAREER_RESULT_PREFIX = "- 结果："
private const val CAREER_QUANT_PREFIX = "- 量化依据："
private const val CAREER_CAP_PREFIX = "- 能力判断："

private val CAREER_TIME_SAVE_WORDS = listOf("节省工时", "省工时", "节省小时", "省小时", "减少工时")
private val CAREER_EFF_WORDS = listOf("节省", "效率", "工时", "耗时", "缩短", "提效", "提速")
private val CAREER_KINDS = setOf("经历", "人物", "项目", "求职", "判断", "目标", "决策")
private val CAREER_JUDGMENT_STATES = setOf("待确认", "已确认", "已撤回")

data class CareerAchievementDraft(
    val action: String,
    val result: String,
    val quant: String = "",
    val capability: String = "",
)

data class CareerGapQuestion(
    val code: String,
    val field: String,
    val text: String,
    val blocking: Boolean,
)

data class CareerEvidenceItem(
    val key: String,
    val code: String = "",
    val uid: String = "",
    val version: Long = 0,
    val kind: String = "",
    val state: String = "",
    val whenText: String = "",
    val origin: String = "无效引用",
    val status: String = "",
    val latestKey: String = "",
    val exists: Boolean = false,
    val recordValid: Boolean = false,
    val isLatest: Boolean = false,
    val stale: Boolean = false,
    val withdrawn: Boolean = false,
    val review: Boolean = false,
    val usable: Boolean = false,
    val confirmed: Boolean = false,
    val blocking: Boolean = true,
    val note: String = "",
)

data class CareerAchievementView(
    val key: String,
    val record: ArchiveRecord,
    val action: String = "",
    val result: String = "",
    val quant: String = "",
    val capability: String = "",
    val draft: String = "",
    val links: List<String> = emptyList(),
    val evidence: List<CareerEvidenceItem> = emptyList(),
    val review: Boolean = false,
    val stale: Boolean = false,
    val withdrawn: Boolean = false,
    val ready: Boolean = false,
    val status: String = "",
    val quantOrigin: String = "",
    val capabilityStatus: String = "",
    val unverifiedNumbers: List<String> = emptyList(),
    val questions: List<CareerGapQuestion> = emptyList(),
    val questionCount: Int = questions.size,
    val blockingCount: Int = questions.count { it.blocking },
)

data class CareerNumberCheckResult(
    val unverifiedNumbers: List<String>,
    val effWithoutBasis: Boolean,
)

private data class CareerNumberToken(val raw: String, val value: String, val unit: String)
private data class CareerUnitMatch(val unit: String, val from: Int, val to: Int)

fun careerIsAchievementBody(body: String): Boolean = StructuredRules.isHeaderExact(body, ACHIEVEMENT_HEADER)
fun careerIsAchievementRecord(record: ArchiveRecord): Boolean =
    record.kind == "项目" && careerIsAchievementBody(record.body)

private fun careerCleanAchievementField(label: String, value: String): String {
    if (value.contains('\n') || value.contains('\r')) {
        throw IllegalArgumentException("${label}只能填写一段文字，不能换行。")
    }
    if (StructuredRules.hasNul(value)) {
        throw IllegalArgumentException("${label}不能包含 NUL 字符。")
    }
    val trimmed = StructuredRules.unicodeTrim(value)
    if (StructuredRules.utf8Bytes(trimmed) > MAX_ACHIEVEMENT_FIELD_BYTES) {
        throw IllegalArgumentException("${label}过长（上限 4096 字节）。")
    }
    return trimmed
}

fun careerFormatAchievementBody(draft: CareerAchievementDraft): String {
    val action = careerCleanAchievementField("个人行动", draft.action)
    val result = careerCleanAchievementField("结果", draft.result)
    val quant = careerCleanAchievementField("量化依据", draft.quant)
    val capability = careerCleanAchievementField("能力判断", draft.capability)
    return "$ACHIEVEMENT_HEADER\n$CAREER_ACTION_PREFIX$action\n$CAREER_RESULT_PREFIX$result\n$CAREER_QUANT_PREFIX$quant\n$CAREER_CAP_PREFIX$capability"
}

fun careerParseAchievementBody(body: String): CareerAchievementDraft? {
    if (!careerIsAchievementBody(body)) return null
    val nonEmpty = StructuredRules.normalizeNewlines(body).split("\n")
        .filter { StructuredRules.unicodeTrim(it).isNotEmpty() }
    if (nonEmpty.size != 5 || nonEmpty[0] != ACHIEVEMENT_HEADER) return null
    if (!nonEmpty[1].startsWith(CAREER_ACTION_PREFIX) ||
        !nonEmpty[2].startsWith(CAREER_RESULT_PREFIX) ||
        !nonEmpty[3].startsWith(CAREER_QUANT_PREFIX) ||
        !nonEmpty[4].startsWith(CAREER_CAP_PREFIX)
    ) return null
    return try {
        CareerAchievementDraft(
            action = careerCleanAchievementField("个人行动", nonEmpty[1].substring(CAREER_ACTION_PREFIX.length)),
            result = careerCleanAchievementField("结果", nonEmpty[2].substring(CAREER_RESULT_PREFIX.length)),
            quant = careerCleanAchievementField("量化依据", nonEmpty[3].substring(CAREER_QUANT_PREFIX.length)),
            capability = careerCleanAchievementField("能力判断", nonEmpty[4].substring(CAREER_CAP_PREFIX.length)),
        )
    } catch (_: IllegalArgumentException) {
        null
    }
}

fun careerValidateAchievementBody(body: String) {
    if (careerParseAchievementBody(body) == null) {
        throw IllegalArgumentException("成果整理格式无效：首行须为「$ACHIEVEMENT_HEADER」，其后依次为「- 个人行动：」「- 结果：」「- 量化依据：」「- 能力判断：」四行（值可留空、不可换行、每项不超过 4096 字节）。")
    }
}

private fun careerUnitAt(text: String, posStart: Int, percent: Boolean): CareerUnitMatch {
    var pos = posStart
    while (pos < text.length && text[pos] == ' ') pos++
    if (percent) return CareerUnitMatch("%", pos, pos)
    val after = text.substring(pos)
    fun match(canon: String, lit: String) = CareerUnitMatch(canon, pos, pos + lit.length)
    return when {
        after.startsWith("%") -> match("%", "%")
        after.startsWith("％") -> match("%", "％")
        after.startsWith("小时") -> match("小时", "小时")
        after.startsWith("工时") -> match("小时", "工时")
        after.startsWith("分钟") -> match("分钟", "分钟")
        after.startsWith("个月") -> match("个月", "个月")
        after.startsWith("天") -> match("天", "天")
        after.startsWith("周") -> match("周", "周")
        after.startsWith("年") -> match("年", "年")
        after.startsWith("倍") -> match("倍", "倍")
        after.startsWith("小组") -> match("组", "小组")
        after.startsWith("组") -> match("组", "组")
        after.startsWith("个小组") -> match("组", "个小组")
        after.startsWith("个组") -> match("组", "个组")
        after.startsWith("个人") -> match("人", "个人")
        after.startsWith("个次") -> match("次", "个次")
        after.startsWith("个") -> match("个", "个")
        after.startsWith("人") -> match("人", "人")
        after.startsWith("名") -> match("人", "名")
        after.startsWith("次") -> match("次", "次")
        after.startsWith("项") -> match("项", "项")
        after.startsWith("条") -> match("条", "条")
        after.startsWith("份") -> match("份", "份")
        after.startsWith("件") -> match("件", "件")
        else -> CareerUnitMatch("", pos, pos)
    }
}

private fun careerIsDurationUnit(unit: String): Boolean =
    unit == "小时" || unit == "分钟" || unit == "个月" || unit == "天" || unit == "周" || unit == "年"

private fun careerCnDigitValue(ch: Char): Int = when (ch) {
    '零' -> 0
    '一' -> 1
    '二', '两' -> 2
    '三' -> 3
    '四' -> 4
    '五' -> 5
    '六' -> 6
    '七' -> 7
    '八' -> 8
    '九' -> 9
    else -> -1
}

private fun careerIsCnNumberChar(ch: Char): Boolean =
    careerCnDigitValue(ch) >= 0 || ch == '十' || ch == '百'

private fun careerExtractNumbers(text: String): List<CareerNumberToken> {
    val out = ArrayList<CareerNumberToken>()
    var i = 0
    while (i < text.length) {
        val ch = text[i]
        if (ch in '0'..'9') {
            val intStart = i
            while (i < text.length && text[i] in '0'..'9') i++
            val intEnd = i
            var fracStart = i
            var fracEnd = i
            if (i + 1 < text.length && text[i] == '.' && text[i + 1] in '0'..'9') {
                i++
                fracStart = i
                while (i < text.length && text[i] in '0'..'9') i++
                fracEnd = i
            }
            val digitEnd = i
            var percent = false
            var ppos = i
            while (ppos < text.length && text[ppos] == ' ') ppos++
            if (ppos < text.length && text[ppos] == '%') {
                percent = true
                i = ppos + 1
            } else if (ppos < text.length && text[ppos] == '％') {
                percent = true
                i = ppos + 1
            }
            val intPart = text.substring(intStart, intEnd).trimStart('0').ifEmpty { "0" }
            val fracPart = if (fracEnd > fracStart) text.substring(fracStart, fracEnd).trimEnd('0') else ""
            val value = intPart + if (fracPart.isNotEmpty()) ".$fracPart" else ""
            val unitMatch = careerUnitAt(text, digitEnd, percent)
            val unit = unitMatch.unit.ifEmpty { "数" }
            out.add(CareerNumberToken(text.substring(intStart, digitEnd) + if (percent) "%" else "", value, unit))
            continue
        }
        if (!careerIsCnNumberChar(ch)) {
            i++
            continue
        }
        val prevIsDi = i > 0 && text[i - 1] == '第'
        val start = i
        var total = 0L
        var section = 0L
        var overflow = false
        while (i < text.length) {
            val digit = careerCnDigitValue(text[i])
            if (digit >= 0) {
                if (!overflow) section = digit.toLong()
                i++
                continue
            }
            if (text[i] == '十' || text[i] == '百') {
                val unit = if (text[i] == '十') 10L else 100L
                val base = if (section == 0L) 1L else section
                if (!overflow) {
                    if (total > 1_000_000_000L || base * unit > 1_000_000_000L - total) {
                        overflow = true
                    } else {
                        total += base * unit
                    }
                    section = 0L
                }
                i++
                continue
            }
            break
        }
        val unitMatch = careerUnitAt(text, i, false)
        if (!prevIsDi && !overflow && unitMatch.unit.isNotEmpty()) {
            out.add(CareerNumberToken(text.substring(start, unitMatch.to), (total + section).toString(), unitMatch.unit))
        }
    }
    return out
}

private fun careerNumIn(tokens: List<CareerNumberToken>, token: CareerNumberToken): Boolean =
    tokens.any { it.value == token.value && it.unit == token.unit }

private fun careerPushUniqueNum(list: MutableList<CareerNumberToken>, token: CareerNumberToken) {
    if (!careerNumIn(list, token)) list.add(token)
}

private fun careerContainsAny(text: String, words: List<String>): Boolean = words.any { text.contains(it) }

fun careerRecordValid(record: ArchiveRecord, records: List<ArchiveRecord>): Boolean {
    if (record.kind !in CAREER_KINDS || StructuredRules.unicodeTrim(record.body).isEmpty()) return false
    if (record.whenText.contains('\n') || record.whenText.contains('\r')) return false
    val byKey = records.associateBy { it.key }
    for (key in record.links) {
        val target = byKey[key] ?: return false
        if (target.uid == record.uid) return false
    }
    if (record.kind == "判断") {
        val hasExperience = record.links.any { key -> byKey[key]?.kind == "经历" }
        if (record.state !in CAREER_JUDGMENT_STATES || !hasExperience) return false
    } else if (record.state.isNotEmpty()) {
        return false
    }
    return true
}

private fun careerJudgmentLinksHaveNewer(
    record: ArchiveRecord,
    latestByUid: Map<String, ArchiveRecord>,
    byKey: Map<String, ArchiveRecord>,
): Boolean {
    if (record.kind != "判断" || record.state == "已撤回") return false
    return record.links.any { key ->
        val linked = byKey[key]
        val latest = linked?.let { latestByUid[it.uid] }
        linked != null && latest != null && latest.version > linked.version
    }
}

fun careerResolveEvidence(records: List<ArchiveRecord>, links: List<String>): List<CareerEvidenceItem> {
    val byKey = records.associateBy { it.key }
    val latestByUid = StructuredRules.latestByUid(records)
    val out = ArrayList<CareerEvidenceItem>()
    for (rawKey in links) {
        if (!StructuredRules.isExactKey(rawKey)) {
            out.add(
                CareerEvidenceItem(
                    key = rawKey,
                    code = "bad_key",
                    status = "引用格式无效",
                    note = "$rawKey 不是规范的精确版本编号（16 位小写十六进制编号.正整数版本），请重新选择关联版本。",
                )
            )
            continue
        }
        val uid = rawKey.substring(0, 16)
        val latestKey = latestByUid[uid]?.key.orEmpty()
        val base = CareerEvidenceItem(key = rawKey, uid = uid, latestKey = latestKey)
        val record = byKey[rawKey]
        if (record == null) {
            out.add(
                base.copy(
                    code = "missing",
                    status = "依据缺失",
                    note = if (latestKey.isNotEmpty()) {
                        "未找到所引精确版本 $rawKey（该编号当前最新为 $latestKey），缺失依据不能视为有效；请重新核对并选择存在的版本。"
                    } else {
                        "未找到所引精确版本 $rawKey，缺失依据不能视为有效；请重新选择关联。"
                    },
                )
            )
            continue
        }
        val recordValid = careerRecordValid(record, records)
        val isLatest = record.key == latestKey
        val stale = !isLatest
        val withdrawn = record.kind == "判断" && record.state == "已撤回"
        val judgmentReview = careerJudgmentLinksHaveNewer(record, latestByUid, byKey)
        val review = stale || judgmentReview
        val origin = when (record.kind) {
            "经历" -> "原文证据"
            "判断" -> "本人判断（推断）"
            else -> "其他记录"
        }
        val filled = base.copy(
            uid = record.uid,
            version = record.version,
            kind = record.kind,
            state = record.state,
            whenText = record.whenText,
            origin = origin,
            exists = true,
            recordValid = recordValid,
            isLatest = isLatest,
            stale = stale,
            withdrawn = withdrawn,
            review = review,
        )
        out.add(
            when {
                !recordValid -> filled.copy(
                    code = "invalid_record",
                    status = "记录无效",
                    note = "$rawKey 未通过档案记录自身校验（类型、状态或依据不合法），不能作为有效依据。",
                )
                withdrawn -> filled.copy(
                    code = "withdrawn",
                    status = "已撤回",
                    note = "关联判断 $rawKey 已撤回，撤回内容不能作为有效依据；请移除该关联或改用未撤回依据。",
                )
                record.kind != "经历" && record.kind != "判断" -> filled.copy(
                    code = "unsupported_kind",
                    status = "非经历依据",
                    note = "关联记录 $rawKey 类型为「${record.kind}」，不能作为经历成果的原文依据；请改选「经历」记录。",
                )
                stale -> filled.copy(
                    code = "stale",
                    status = "待复核",
                    note = "依据 $rawKey 是旧版（已有新版 $latestKey）：仍保留旧链接、未自动替换，旧结论待本人核对；请对照新旧两版原文后修订成果。",
                )
                judgmentReview -> filled.copy(
                    code = "judgment_review",
                    status = "待复核",
                    note = "关联判断 $rawKey 自身的依据已有新版，需先修订并复核该判断，再核对本成果。",
                )
                record.kind == "经历" -> filled.copy(status = "原文当前版", usable = true, blocking = false)
                record.state == "已确认" -> filled.copy(status = "已确认判断", confirmed = true, blocking = false)
                else -> filled.copy(
                    code = "judgment_unconfirmed",
                    status = "待确认判断",
                    blocking = false,
                    note = "关联判断 $rawKey 仍为「待确认」，属于本人尚未确认的推断，不能当作已确认结论。",
                )
            }
        )
    }
    return out
}

fun careerAnalyzeAchievement(records: List<ArchiveRecord>, record: ArchiveRecord): CareerAchievementView {
    val parsed = careerParseAchievementBody(record.body)
    if (parsed == null) {
        val questions = listOf(
            CareerGapQuestion("bad_format", "body", "成果整理正文格式无法解析，请通过成果修订恢复四个规范字段后再核对。", true)
        )
        return CareerAchievementView(
            key = record.key,
            record = record,
            links = record.links,
            status = "格式无效",
            questions = questions,
            blockingCount = 1,
        )
    }
    var review = false
    var stale = false
    var withdrawn = false
    val evidence = careerResolveEvidence(records, record.links)
    val sourceNumbers = ArrayList<CareerNumberToken>()
    var hasExperienceLink = false
    var hasConfirmedJudgment = false
    var sourceTimeBasis = false
    val confirmedBodies = ArrayList<String>()
    val seenSourceKeys = HashSet<String>()
    val seenJudgeKeys = HashSet<String>()
    val byKey = records.associateBy { it.key }
    val questions = ArrayList<CareerGapQuestion>()

    for (item in evidence) {
        if (item.review) review = true
        if (item.stale) stale = true
        if (item.withdrawn) withdrawn = true
        if (item.kind == "经历" && item.exists) hasExperienceLink = true
        if (item.usable && !seenSourceKeys.contains(item.key)) {
            seenSourceKeys.add(item.key)
            for (token in careerExtractNumbers(byKey[item.key]?.body.orEmpty())) {
                if (careerIsDurationUnit(token.unit)) sourceTimeBasis = true
                sourceNumbers.add(token)
            }
        }
        if (item.kind == "判断" && item.confirmed) {
            hasConfirmedJudgment = true
            if (!seenJudgeKeys.contains(item.key)) {
                seenJudgeKeys.add(item.key)
                confirmedBodies.add(StructuredRules.unicodeTrim(byKey[item.key]?.body.orEmpty()))
            }
        }
        if (item.note.isNotEmpty()) questions.add(CareerGapQuestion(item.code, "evidence", item.note, item.blocking))
    }

    if (record.links.isEmpty()) {
        questions.add(CareerGapQuestion("evidence_none", "evidence", "尚未关联任何原文版本：请关联至少一条「经历」记录作为成果依据。", true))
    } else if (!hasExperienceLink) {
        questions.add(CareerGapQuestion("evidence_no_experience", "evidence", "未关联「经历」类原文：判断或其他记录不能单独替代经历原文。", true))
    }
    if (parsed.action.isEmpty()) {
        questions.add(CareerGapQuestion("action_missing", "action", "请补充你本人采取的具体行动（区分本人行动与团队整体行为）。", true))
    }
    if (parsed.result.isEmpty()) {
        questions.add(CareerGapQuestion("result_missing", "result", "请补充实际结果；没有量化数据时可先写定性结果，不要编造数字。", true))
    }

    val quantNumbers = careerExtractNumbers(parsed.quant)
    val claimNumbers = ArrayList<CareerNumberToken>()
    for (token in careerExtractNumbers(parsed.action)) careerPushUniqueNum(claimNumbers, token)
    for (token in careerExtractNumbers(parsed.result)) careerPushUniqueNum(claimNumbers, token)
    val unverified = ArrayList<String>()
    for (token in claimNumbers) {
        if (careerNumIn(sourceNumbers, token)) continue
        if (!unverified.contains(token.raw)) unverified.add(token.raw)
        if (careerNumIn(quantNumbers, token)) {
            questions.add(CareerGapQuestion("quant_number_not_in_source", "quant", "数字「${token.raw}」只见于本人填写的量化依据，未见于当前有效的所引原文；请关联记载该数据的原文版本，或删去/改写该数字。", true))
        } else {
            questions.add(CareerGapQuestion("unverified_number", "result", "数字「${token.raw}」缺乏依据：未出现在当前有效原文或量化依据中，请补充真实出处或删去该数字。", true))
        }
    }
    for (token in quantNumbers) {
        if (careerNumIn(sourceNumbers, token) || careerNumIn(claimNumbers, token)) continue
        if (!unverified.contains(token.raw)) unverified.add(token.raw)
        questions.add(CareerGapQuestion("quant_extra_number", "quant", "量化依据中的「${token.raw}」未见于当前有效的所引原文，不能作为已核对依据；请关联记载该数据的原文版本，或删去/改写该数字。", true))
    }

    val quantOrigin = when {
        parsed.quant.isEmpty() -> "未填写"
        quantNumbers.isEmpty() -> "本人填写说明（无数字）"
        quantNumbers.all { careerNumIn(sourceNumbers, it) } -> "原文证据支持"
        else -> "含本人补充数据（未全部见于所引原文）"
    }
    val effClaim = careerContainsAny(parsed.action, CAREER_EFF_WORDS) || careerContainsAny(parsed.result, CAREER_EFF_WORDS)
    val timeSaveClaim = careerContainsAny(parsed.action, CAREER_TIME_SAVE_WORDS) || careerContainsAny(parsed.result, CAREER_TIME_SAVE_WORDS)
    if (effClaim && (unverified.isNotEmpty() || (timeSaveClaim && !sourceTimeBasis))) {
        questions.add(CareerGapQuestion("time_basis_missing", "quant", "结果或行动涉及效率/节省工时变化且缺乏当前有效原文支持：请补充记载该数据的原文版本，没有数据时请改为定性描述，不要估算数字（系统不会生成数字）。", true))
    } else if (parsed.quant.isEmpty()) {
        questions.add(CareerGapQuestion("quant_optional", "quant", "是否有可核对的采用范围或节省工时数据？量化依据尚未填写；若原文没有工时或效率记录，请保持定性表述，不要估算数字（可留空）。", false))
    }

    val capMatch = parsed.capability.isNotEmpty() && confirmedBodies.contains(parsed.capability)
    val capabilityStatus: String
    if (parsed.capability.isEmpty()) {
        capabilityStatus = if (hasConfirmedJudgment) "由关联已确认判断支撑" else "未填写"
    } else if (capMatch) {
        capabilityStatus = "本人已确认（与关联判断一致）"
    } else {
        capabilityStatus = "待确认推断（本人填写）"
        questions.add(CareerGapQuestion("capability_inferred", "capability", "能力判断「${parsed.capability}」属于本人填写的推断（尚未作为已确认判断核对），已与原文证据分开标注。", false))
    }

    val blockingCount = questions.count { it.blocking }
    val status = when {
        review -> "待复核"
        withdrawn -> "含已撤回依据"
        unverified.isNotEmpty() -> "数字待核"
        blockingCount > 0 -> "待补充"
        else -> "已核对"
    }
    val draftParts = listOf(parsed.action, parsed.result).filter { it.isNotEmpty() }
    return CareerAchievementView(
        key = record.key,
        record = record,
        action = parsed.action,
        result = parsed.result,
        quant = parsed.quant,
        capability = parsed.capability,
        draft = draftParts.joinToString("；"),
        links = record.links,
        evidence = evidence,
        review = review,
        stale = stale,
        withdrawn = withdrawn,
        ready = blockingCount == 0,
        status = status,
        quantOrigin = quantOrigin,
        capabilityStatus = capabilityStatus,
        unverifiedNumbers = unverified,
        questions = questions,
        blockingCount = blockingCount,
    )
}

fun careerCheckClaimNumbers(
    records: List<ArchiveRecord>,
    sourceExperienceKeys: List<String>,
    claimTexts: List<String>,
): CareerNumberCheckResult {
    val byKey = records.associateBy { it.key }
    val latestByUid = StructuredRules.latestByUid(records)
    val sourceNumbers = ArrayList<CareerNumberToken>()
    val claimNumbers = ArrayList<CareerNumberToken>()
    var sourceTimeBasis = false
    val seenSources = HashSet<String>()
    for (key in sourceExperienceKeys) {
        if (!seenSources.add(key)) continue
        val record = byKey[key] ?: continue
        if (record.kind != "经历" || latestByUid[record.uid]?.key != record.key || !careerRecordValid(record, records)) continue
        for (token in careerExtractNumbers(record.body)) {
            if (careerIsDurationUnit(token.unit)) sourceTimeBasis = true
            sourceNumbers.add(token)
        }
    }
    for (text in claimTexts) {
        for (token in careerExtractNumbers(text)) careerPushUniqueNum(claimNumbers, token)
    }
    val unverified = ArrayList<String>()
    for (token in claimNumbers) {
        if (!careerNumIn(sourceNumbers, token) && !unverified.contains(token.raw)) unverified.add(token.raw)
    }
    val effClaim = claimTexts.any { careerContainsAny(it, CAREER_EFF_WORDS) }
    val timeSaveClaim = claimTexts.any { careerContainsAny(it, CAREER_TIME_SAVE_WORDS) }
    return CareerNumberCheckResult(
        unverifiedNumbers = unverified,
        effWithoutBasis = effClaim && (unverified.isNotEmpty() || (timeSaveClaim && !sourceTimeBasis)),
    )
}
