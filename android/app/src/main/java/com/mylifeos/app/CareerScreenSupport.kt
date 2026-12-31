package com.mylifeos.app

internal fun careerRecordTitle(record: ArchiveRecord): String {
    parsePlanGoalBody(record.body)?.let { return it.title }
    parsePlanProjectBody(record.body)?.let { return it.title }
    parsePlanMilestoneBody(record.body)?.let { return it.title }
    parsePlanActionBody(record.body)?.let { return it.focus }
    if (record.kind == "项目") {
        careerParseAchievementBody(record.body)?.let { return it.action.ifEmpty { it.result.ifEmpty { "成果整理" } } }
    }
    if (record.kind == "求职") {
        careerParseJobJdBody(record.body)?.let { return "岗位：${it.title}" }
        careerParseResumeBody(record.body)?.let { return "简历：${it.title}" }
    }
    return StructuredRules.normalizeNewlines(record.body).split("\n")
        .map(StructuredRules::unicodeTrim).firstOrNull { it.isNotEmpty() } ?: "（正文为空）"
}

internal fun careerIsAllowedResumeEvidence(record: ArchiveRecord): Boolean =
    record.kind == "经历" || (record.kind == "项目" && careerIsAchievementBody(record.body))

internal fun careerEvidencePool(records: List<ArchiveRecord>, existingLinks: List<String>): List<ArchiveRecord> {
    val byKey = records.associateBy { it.key }
    val pool = ArrayList<ArchiveRecord>()
    val seen = HashSet<String>()
    for (key in existingLinks) {
        val target = byKey[key]
        if (target != null && careerIsAllowedResumeEvidence(target) && seen.add(target.key)) pool.add(target)
    }
    val latest = StructuredRules.latestByUid(records).values
        .filter(::careerIsAllowedResumeEvidence)
        .sortedWith(compareByDescending<ArchiveRecord> { it.created }.thenBy { it.key })
    for (record in latest) {
        if (seen.add(record.key)) pool.add(record)
    }
    return pool
}

internal fun careerEvidencePoolLabel(record: ArchiveRecord, records: List<ArchiveRecord>): String {
    val latestKey = StructuredRules.latestByUid(records)[record.uid]?.key
    val detail = when {
        latestKey != null && latestKey != record.key -> "旧版 · 待复核"
        record.kind == "项目" -> careerAnalyzeAchievement(records, record).status
        !careerRecordValid(record, records) -> "记录无效"
        else -> "当前有效"
    }
    return "${if (record.kind == "项目") "成果" else record.kind} · ${PlanUiKit.short(careerRecordTitle(record), 38)} · $detail · ${record.key}"
}

internal fun careerCheckDraftOrThrow(draft: Draft, records: List<ArchiveRecord>) {
    validateStructured(draft, records)
}
