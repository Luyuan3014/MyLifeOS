package com.mylifeos.app

enum class PlanEntryType(val label: String, val kind: String) {
    GOAL("目标", "目标"),
    PROJECT("项目", "项目"),
    MILESTONE("里程碑", "项目"),
    ACTION("行动", "项目"),
}

enum class PlanLifecycleAction(val label: String) {
    COMPLETE("完成"),
    REOPEN("重新打开"),
    ARCHIVE("归档"),
    RESTORE("从归档恢复"),
}

data class PlanItemInfo(
    val record: ArchiveRecord,
    val type: PlanEntryType,
    val typeLabel: String,
    val title: String,
    val status: String,
    val progress: Int?,
    val schedule: String,
    val note: String,
    val result: String,
    val condition: String,
    val step: String,
    val parentKey: String,
    val valid: Boolean,
    val legacy: Boolean,
    val structured: Boolean,
    val invalidFormat: Boolean,
) {
    val key: String get() = record.key
    val uid: String get() = record.uid
}

data class PlanParentLink(
    val key: String,
    val record: ArchiveRecord?,
    val latestKey: String?,
    val stale: Boolean,
    val missing: Boolean,
    val isStructural: Boolean,
)

data class PlanRelatedLink(
    val key: String,
    val record: ArchiveRecord?,
    val latestKey: String?,
    val stale: Boolean,
    val missing: Boolean,
    val isStructural: Boolean,
)

data class PlanAncestorItem(
    val key: String,
    val record: ArchiveRecord?,
    val stale: Boolean,
    val missing: Boolean,
)

data class PlanIndex(
    val records: List<ArchiveRecord>,
    val byKey: Map<String, ArchiveRecord>,
    val latestByUid: Map<String, ArchiveRecord>,
    val items: List<PlanItemInfo>,
    val byUid: Map<String, PlanItemInfo>,
    val childrenByUid: Map<String, List<PlanItemInfo>>,
)

data class PlanFormValues(
    val type: PlanEntryType,
    val title: String = "",
    val status: String = "进行中",
    val progress: Int = 0,
    val whenText: String = "",
    val note: String = "",
    val condition: String = "",
    val result: String = "",
    val step: String = "",
    val parentKey: String = "",
    val linkKeys: List<String> = emptyList(),
    val baseKey: String? = null,
)

private fun planFieldFallback(body: String, prefix: String): String =
    StructuredRules.normalizeNewlines(body).split("\n")
        .firstOrNull { it.startsWith(prefix) }
        ?.substring(prefix.length)
        ?.let(StructuredRules::unicodeTrim).orEmpty()

private fun planFirstLine(body: String): String =
    StructuredRules.normalizeNewlines(body).split("\n")
        .map(StructuredRules::unicodeTrim).firstOrNull { it.isNotEmpty() } ?: "（正文为空）"

fun planIsProjectContainerRecord(record: ArchiveRecord?): Boolean =
    record != null && record.kind == "项目" &&
        !careerIsAchievementRecord(record) &&
        !isMilestoneBody(record.body) &&
        !isPlanActionBody(record.body)

fun planIsMilestoneRecordLike(record: ArchiveRecord?): Boolean =
    record != null && record.kind == "项目" && isMilestoneBody(record.body)

private fun planIsActionParentTarget(record: ArchiveRecord?): Boolean =
    record != null && (record.kind == "目标" || planIsProjectContainerRecord(record) || planIsMilestoneRecordLike(record))

fun planAllowedStructuralParent(type: PlanEntryType, target: ArchiveRecord?): Boolean = when (type) {
    PlanEntryType.GOAL -> false
    PlanEntryType.PROJECT -> target != null && target.kind == "目标"
    PlanEntryType.MILESTONE -> planIsProjectContainerRecord(target)
    PlanEntryType.ACTION -> planIsActionParentTarget(target)
}

fun planActionParentKey(links: List<String>, byKey: Map<String, ArchiveRecord>): String {
    val first = links.firstOrNull()
    if (first != null && planIsActionParentTarget(byKey[first])) return first
    for (key in links) if (planIsMilestoneRecordLike(byKey[key])) return key
    for (key in links) if (planIsProjectContainerRecord(byKey[key])) return key
    for (key in links) if (byKey[key]?.kind == "目标") return key
    return ""
}

fun planStructuralParentKey(record: ArchiveRecord, byKey: Map<String, ArchiveRecord>): String {
    if (record.kind == "目标") return ""
    if (isMilestoneBody(record.body)) {
        val parsed = planParentOfBody(record.body)
        if (parsed.isNotEmpty()) return parsed
        return planFieldFallback(record.body, "- 上级：").takeIf(StructuredRules::isExactKey).orEmpty()
    }
    if (isPlanProjectBody(record.body)) {
        val parsed = planParentOfBody(record.body)
        if (parsed.isNotEmpty()) return parsed
        return planFieldFallback(record.body, "- 上级：").takeIf(StructuredRules::isExactKey).orEmpty()
    }
    if (isPlanActionBody(record.body)) return planActionParentKey(record.links, byKey)
    if (record.kind == "项目" && planIsProjectContainerRecord(record)) {
        return record.links.firstOrNull { byKey[it]?.kind == "目标" }.orEmpty()
    }
    return ""
}

fun planClassifyRecord(
    record: ArchiveRecord,
    byKey: Map<String, ArchiveRecord> = mapOf(record.key to record),
): PlanItemInfo? {
    if (record.kind != "目标" && record.kind != "项目") return null
    if (record.kind == "项目" && careerIsAchievementBody(record.body)) return null

    if (record.kind == "目标" && isPlanGoalBody(record.body)) {
        val draft = parsePlanGoalBody(record.body)
        if (draft != null) {
            return PlanItemInfo(record, PlanEntryType.GOAL, "目标", draft.title, draft.status, draft.progress, record.whenText, draft.note, draft.result, "", "", "", true, false, true, false)
        }
        return PlanItemInfo(record, PlanEntryType.GOAL, "目标", planFieldFallback(record.body, "- 标题：").ifEmpty { "规划目标（格式无效）" }, "格式无效", null, record.whenText, "", planFieldFallback(record.body, "- 结果："), "", "", "", false, false, true, true)
    }

    if (record.kind == "项目" && isPlanProjectBody(record.body)) {
        val draft = parsePlanProjectBody(record.body)
        if (draft != null) {
            val parent = if (draft.parentKey == "-") "" else draft.parentKey
            return PlanItemInfo(record, PlanEntryType.PROJECT, "项目", draft.title, draft.status, draft.progress, record.whenText, draft.note, draft.result, "", "", parent, true, false, true, false)
        }
        val parent = planFieldFallback(record.body, "- 上级：").takeIf(StructuredRules::isExactKey).orEmpty()
        return PlanItemInfo(record, PlanEntryType.PROJECT, "项目", planFieldFallback(record.body, "- 标题：").ifEmpty { "规划项目（格式无效）" }, "格式无效", null, record.whenText, "", planFieldFallback(record.body, "- 结果："), "", "", parent, false, false, true, true)
    }

    if (record.kind == "项目" && isMilestoneBody(record.body)) {
        val draft = parsePlanMilestoneBody(record.body)
        if (draft != null) {
            val parent = if (draft.parentKey == "-") "" else draft.parentKey
            return PlanItemInfo(record, PlanEntryType.MILESTONE, "里程碑", draft.title, draft.status, draft.progress, record.whenText, "", draft.result, draft.conditionText, "", parent, true, false, true, false)
        }
        val parent = planFieldFallback(record.body, "- 上级：").takeIf(StructuredRules::isExactKey).orEmpty()
        return PlanItemInfo(record, PlanEntryType.MILESTONE, "里程碑", planFieldFallback(record.body, "- 标题：").ifEmpty { "里程碑（格式无效）" }, "格式无效", null, record.whenText, "", planFieldFallback(record.body, "- 结果："), planFieldFallback(record.body, "- 达成条件："), "", parent, false, false, true, true)
    }

    if (record.kind == "项目" && isPlanActionBody(record.body)) {
        val draft = parsePlanActionBody(record.body)
        val parent = planActionParentKey(record.links, byKey)
        if (draft != null) {
            return PlanItemInfo(record, PlanEntryType.ACTION, "行动", draft.focus, draft.status, null, record.whenText, "", draft.review, "", draft.step, parent, true, false, true, false)
        }
        return PlanItemInfo(record, PlanEntryType.ACTION, "行动", planFieldFallback(record.body, "- 重点：").ifEmpty { "行动（格式无效）" }, "格式无效", null, record.whenText, "", planFieldFallback(record.body, "- 回看："), "", planFieldFallback(record.body, "- 下一步："), parent, false, false, true, true)
    }

    val legacyType = if (record.kind == "目标") PlanEntryType.GOAL else PlanEntryType.PROJECT
    val legacyParent = if (record.kind == "项目") record.links.firstOrNull { byKey[it]?.kind == "目标" }.orEmpty() else ""
    return PlanItemInfo(record, legacyType, legacyType.label, planFirstLine(record.body), "普通", null, record.whenText, "", "", "", "", legacyParent, true, true, false, false)
}

fun planBuildIndex(records: List<ArchiveRecord>): PlanIndex {
    val byKey = records.associateBy { it.key }
    val latestByUid = StructuredRules.latestByUid(records)
    val items = latestByUid.values.mapNotNull { planClassifyRecord(it, byKey) }
        .sortedWith(compareByDescending<PlanItemInfo> { it.record.created }.thenBy { it.key })
    val byUid = items.associateBy { it.uid }
    val children = HashMap<String, MutableList<PlanItemInfo>>()
    items.forEach { children[it.uid] = ArrayList() }
    for (item in items) {
        if (item.parentKey.isEmpty()) continue
        val target = byKey[item.parentKey] ?: continue
        if (target.uid == item.uid || !planAllowedStructuralParent(item.type, target)) continue
        children.getOrPut(target.uid) { ArrayList() }.add(item)
    }
    val sortedChildren = children.mapValues { (_, list) ->
        list.distinctBy { it.uid }.sortedWith(
            compareBy<PlanItemInfo> { when (it.type) {
                PlanEntryType.PROJECT -> 0
                PlanEntryType.MILESTONE -> 1
                PlanEntryType.ACTION -> 2
                PlanEntryType.GOAL -> 3
            } }.thenBy { it.title }.thenBy { it.key }
        )
    }
    return PlanIndex(records, byKey, latestByUid, items, byUid, sortedChildren)
}

fun planParentLinkOf(info: PlanItemInfo, index: PlanIndex): PlanParentLink? {
    if (info.type == PlanEntryType.GOAL || info.parentKey.isEmpty()) return null
    val target = index.byKey[info.parentKey]
    val latest = target?.let { index.latestByUid[it.uid] }
    return PlanParentLink(
        key = info.parentKey,
        record = target,
        latestKey = latest?.key,
        stale = target != null && latest != null && target.key != latest.key,
        missing = target == null,
        isStructural = target != null && planAllowedStructuralParent(info.type, target),
    )
}

fun planExactAncestorChain(
    record: ArchiveRecord,
    byKey: Map<String, ArchiveRecord>,
    latestByUid: Map<String, ArchiveRecord> = StructuredRules.latestByUid(byKey.values.toList()),
): List<PlanAncestorItem> {
    val out = ArrayList<PlanAncestorItem>()
    val visited = HashSet<String>()
    visited.add(record.uid)
    var parentKey = planStructuralParentKey(record, byKey)
    var steps = 0
    while (parentKey.isNotEmpty() && steps < 128) {
        val target = byKey[parentKey] ?: run {
            if (parentKey !in visited) out.add(PlanAncestorItem(parentKey, null, false, true))
            break
        }
        if (target.uid in visited) break
        visited.add(target.uid)
        val latestKey = latestByUid[target.uid]?.key ?: target.key
        out.add(PlanAncestorItem(target.key, target, target.key != latestKey, false))
        parentKey = planStructuralParentKey(target, byKey)
        steps++
    }
    return out
}

fun planRelatedLinksOf(record: ArchiveRecord, index: PlanIndex): List<PlanRelatedLink> {
    val structuralKey = planStructuralParentKey(record, index.byKey)
    return record.links.map { key ->
        val target = index.byKey[key]
        val latestKey = target?.let { index.latestByUid[it.uid]?.key }
        PlanRelatedLink(key, target, latestKey, target != null && latestKey != null && target.key != latestKey, target == null, key == structuralKey)
    }
}

fun planMergeSelectedLinksPreserveOrder(originalLinks: List<String>, checkedValues: Iterable<String>): List<String> {
    val checked = LinkedHashSet<String>(checkedValues.toList())
    val out = ArrayList<String>()
    for (key in originalLinks) {
        if (key in checked && key !in out) out.add(key)
    }
    for (key in checked) {
        if (key !in out) out.add(key)
    }
    return out
}

fun planNewForm(type: PlanEntryType, parentKey: String = "", whenText: String = ""): PlanFormValues =
    PlanFormValues(
        type = type,
        whenText = whenText,
        parentKey = if (type == PlanEntryType.GOAL) "" else parentKey,
        linkKeys = if (type != PlanEntryType.GOAL && parentKey.isNotEmpty()) listOf(parentKey) else emptyList(),
    )

fun planFormFromRecord(record: ArchiveRecord, byKey: Map<String, ArchiveRecord> = mapOf(record.key to record)): PlanFormValues {
    val info = planClassifyRecord(record, byKey)
        ?: throw IllegalArgumentException("该记录不属于规划条目。")
    val body = record.body
    if (info.legacy) {
        val nonEmpty = StructuredRules.normalizeNewlines(body).split("\n").map(StructuredRules::unicodeTrim).filter { it.isNotEmpty() }
        return PlanFormValues(
            type = info.type,
            title = nonEmpty.firstOrNull().orEmpty(),
            note = nonEmpty.drop(1).joinToString(" "),
            whenText = StructuredRules.unicodeTrim(record.whenText),
            parentKey = if (info.type == PlanEntryType.PROJECT) info.parentKey else "",
            linkKeys = record.links.toList(),
            baseKey = record.key,
        )
    }
    if (!info.valid) {
        return PlanFormValues(
            type = info.type,
            title = planFieldFallback(body, when (info.type) {
                PlanEntryType.GOAL, PlanEntryType.PROJECT, PlanEntryType.MILESTONE -> "- 标题："
                PlanEntryType.ACTION -> "- 重点："
            }),
            note = planFieldFallback(body, "- 说明："),
            condition = planFieldFallback(body, "- 达成条件："),
            result = planFieldFallback(body, when (info.type) {
                PlanEntryType.ACTION -> "- 回看："
                else -> "- 结果："
            }),
            step = planFieldFallback(body, "- 下一步："),
            whenText = StructuredRules.unicodeTrim(record.whenText),
            parentKey = info.parentKey,
            linkKeys = record.links.toList(),
            baseKey = record.key,
        )
    }
    return when (info.type) {
        PlanEntryType.GOAL -> {
            val draft = parsePlanGoalBody(body)!!
            PlanFormValues(info.type, draft.title, draft.status, draft.progress, record.whenText, draft.note, "", draft.result, "", "", record.links, record.key)
        }
        PlanEntryType.PROJECT -> {
            val draft = parsePlanProjectBody(body)!!
            val parent = if (draft.parentKey == "-") "" else draft.parentKey
            PlanFormValues(info.type, draft.title, draft.status, draft.progress, record.whenText, draft.note, "", draft.result, "", parent, record.links, record.key)
        }
        PlanEntryType.MILESTONE -> {
            val draft = parsePlanMilestoneBody(body)!!
            val parent = if (draft.parentKey == "-") "" else draft.parentKey
            PlanFormValues(info.type, draft.title, draft.status, draft.progress, record.whenText, "", draft.conditionText, draft.result, "", parent, record.links, record.key)
        }
        PlanEntryType.ACTION -> {
            val draft = parsePlanActionBody(body)!!
            PlanFormValues(info.type, draft.focus, draft.status, 0, record.whenText, "", "", draft.review, draft.step, info.parentKey, record.links, record.key)
        }
    }
}

fun planParentCandidates(type: PlanEntryType, records: List<ArchiveRecord>, selfUid: String? = null): List<ArchiveRecord> {
    if (type == PlanEntryType.GOAL) return emptyList()
    return StructuredRules.latestByUid(records).values.filter { candidate ->
        candidate.uid != selfUid && planAllowedStructuralParent(type, candidate)
    }.sortedWith(compareBy<ArchiveRecord> { it.kind }.thenBy { it.created }.thenBy { it.key })
}

private fun planOrderedLinks(form: PlanFormValues): List<String> {
    val ordered = if (form.parentKey.isNotEmpty() && form.type != PlanEntryType.GOAL) {
        listOf(form.parentKey) + form.linkKeys
    } else {
        form.linkKeys
    }
    return ordered.distinct()
}

fun planPreviewStructuralParentKey(form: PlanFormValues, byKey: Map<String, ArchiveRecord>): String = when (form.type) {
    PlanEntryType.GOAL -> ""
    PlanEntryType.PROJECT, PlanEntryType.MILESTONE -> form.parentKey
    PlanEntryType.ACTION -> planActionParentKey(planOrderedLinks(form), byKey)
}

fun planBuildDraft(form: PlanFormValues): Draft {
    val body = when (form.type) {
        PlanEntryType.GOAL -> formatPlanGoalBody(PlanGoalDraft(form.title, form.status, form.progress, form.note, form.result))
        PlanEntryType.PROJECT -> formatPlanProjectBody(PlanProjectDraft(form.title, form.status, form.progress, form.parentKey.ifEmpty { "-" }, form.note, form.result))
        PlanEntryType.MILESTONE -> formatPlanMilestoneBody(PlanMilestoneDraft(form.title, form.status, form.progress, form.condition, form.result, form.parentKey.ifEmpty { "-" }))
        PlanEntryType.ACTION -> formatPlanActionBody(PlanActionDraft(form.title, form.step, form.status, form.result))
    }
    val links = planOrderedLinks(form)
    if (links.size > MAX_PLAN_LINKS) throw IllegalArgumentException("关联记录最多 256 条。")
    return Draft(kind = form.type.kind, body = body, whenText = form.whenText, state = "", links = links, baseKey = form.baseKey)
}

fun planValidateFormOrThrow(form: PlanFormValues, records: List<ArchiveRecord>) {
    val byKey = records.associateBy { it.key }
    val selfUid = form.baseKey?.takeIf(StructuredRules::isExactKey)?.take(16)
    if (form.type != PlanEntryType.GOAL && form.parentKey.isNotEmpty()) {
        val target = byKey[form.parentKey] ?: throw IllegalArgumentException("所选上级版本在档案中不存在。")
        if (selfUid != null && target.uid == selfUid) throw IllegalArgumentException("上级不能指向本记录自身。")
        if (!planAllowedStructuralParent(form.type, target)) {
            val rule = when (form.type) {
                PlanEntryType.PROJECT -> "项目上级须为「目标」。"
                PlanEntryType.MILESTONE -> "里程碑上级须为普通项目或规划项目（不能是里程碑、行动或成果整理）。"
                PlanEntryType.ACTION -> "行动上级须为「目标」、普通/规划项目或里程碑。"
                PlanEntryType.GOAL -> ""
            }
            throw IllegalArgumentException(rule)
        }
    }
    validateStructured(planBuildDraft(form), records)
}

fun planTransitionForm(values: PlanFormValues, action: PlanLifecycleAction): PlanFormValues = when (action) {
    PlanLifecycleAction.COMPLETE -> values.copy(status = "已完成", progress = if (values.type == PlanEntryType.ACTION) values.progress else 100)
    PlanLifecycleAction.ARCHIVE -> values.copy(status = "已归档")
    PlanLifecycleAction.REOPEN, PlanLifecycleAction.RESTORE -> values.copy(
        status = "进行中",
        progress = if (values.progress == 100) 0 else values.progress,
    )
}

fun planTransitionRecordDraft(
    record: ArchiveRecord,
    action: PlanLifecycleAction,
    records: List<ArchiveRecord>,
): Draft {
    val index = planBuildIndex(records)
    val info = index.byUid[record.uid] ?: throw IllegalArgumentException("未找到该规划条目。")
    if (!info.structured || !info.valid) {
        throw IllegalArgumentException("普通或格式无效的旧条目需先通过「规划编辑」修复为有效结构化新版本。")
    }
    val form = planTransitionForm(planFormFromRecord(record, index.byKey), action)
    val body = planBuildDraft(form).body
    val draft = Draft(kind = form.type.kind, body = body, whenText = record.whenText, state = "", links = record.links.toList(), baseKey = record.key)
    validateStructured(draft, records)
    return draft
}

fun planTransitionButtonActions(info: PlanItemInfo): List<PlanLifecycleAction> {
    if (!info.structured || !info.valid) return emptyList()
    return when (info.recordBodyStatus()) {
        "进行中" -> listOf(PlanLifecycleAction.COMPLETE, PlanLifecycleAction.ARCHIVE)
        "已完成" -> listOf(PlanLifecycleAction.REOPEN, PlanLifecycleAction.ARCHIVE)
        "已归档" -> listOf(PlanLifecycleAction.RESTORE)
        else -> emptyList()
    }
}

private fun PlanItemInfo.recordBodyStatus(): String =
    when (type) {
        PlanEntryType.GOAL -> parsePlanGoalBody(record.body)?.status.orEmpty()
        PlanEntryType.PROJECT -> parsePlanProjectBody(record.body)?.status.orEmpty()
        PlanEntryType.MILESTONE -> parsePlanMilestoneBody(record.body)?.status.orEmpty()
        PlanEntryType.ACTION -> parsePlanActionBody(record.body)?.status.orEmpty()
    }
