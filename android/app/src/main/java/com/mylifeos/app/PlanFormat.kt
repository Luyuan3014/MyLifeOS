package com.mylifeos.app

const val PLAN_GOAL_HEADER = "【MyLifeOS 规划目标 v1】"
const val PLAN_PROJECT_HEADER = "【MyLifeOS 规划项目 v1】"
const val MILESTONE_HEADER = "【MyLifeOS 里程碑 v1】"
const val PLAN_ACTION_HEADER = "【MyLifeOS 今日行动 v1】"
val PLAN_STATUSES = listOf("进行中", "已完成", "已归档")
const val MAX_PLAN_TITLE_BYTES = 512
const val MAX_PLAN_FIELD_BYTES = 4096
const val MAX_PLAN_WHEN_BYTES = 1024
const val MAX_PLAN_LINKS = 256

private const val PLAN_TITLE_PREFIX = "- 标题："
private const val PLAN_STATUS_PREFIX = "- 状态："
private const val PLAN_PROGRESS_PREFIX = "- 进度："
private const val PLAN_PARENT_PREFIX = "- 上级："
private const val PLAN_NOTE_PREFIX = "- 说明："
private const val PLAN_RESULT_PREFIX = "- 结果："
private const val PLAN_CONDITION_PREFIX = "- 达成条件："
private const val PLAN_FOCUS_PREFIX = "- 重点："
private const val PLAN_NEXT_PREFIX = "- 下一步："
private const val PLAN_REVIEW_PREFIX = "- 回看："

data class PlanGoalDraft(
    val title: String,
    val status: String = "进行中",
    val progress: Int = 0,
    val note: String = "",
    val result: String = "",
)

data class PlanProjectDraft(
    val title: String,
    val status: String = "进行中",
    val progress: Int = 0,
    val parentKey: String = "-",
    val note: String = "",
    val result: String = "",
)

data class PlanMilestoneDraft(
    val title: String,
    val status: String = "进行中",
    val progress: Int = 0,
    val conditionText: String = "",
    val result: String = "",
    val parentKey: String = "-",
)

data class PlanActionDraft(
    val focus: String,
    val step: String,
    val status: String = "进行中",
    val review: String = "",
)

private fun planInvalid(message: String): Nothing = throw IllegalArgumentException(message)

private fun planStatusOk(status: String): Boolean = status == "进行中" || status == "已完成" || status == "已归档"

private fun planCleanField(label: String, raw: String, maxBytes: Int, allowEmpty: Boolean): String {
    if (raw.contains('\n') || raw.contains('\r') || StructuredRules.hasNul(raw)) {
        planInvalid("${label}只能填写单行文字，不能换行或包含 NUL。")
    }
    val value = StructuredRules.unicodeTrim(raw)
    if (!allowEmpty && value.isEmpty()) planInvalid("${label}不能为空。")
    if (StructuredRules.utf8Bytes(value) > maxBytes) {
        planInvalid("${label}过长（上限 ${maxBytes} 字节）。")
    }
    return value
}

private fun planFieldOpt(label: String, line: String, prefix: String, maxBytes: Int, allowEmpty: Boolean): String? {
    if (!line.startsWith(prefix)) return null
    val raw = line.substring(prefix.length)
    val value = try {
        planCleanField(label, raw, maxBytes, allowEmpty)
    } catch (_: IllegalArgumentException) {
        return null
    }
    return value.takeIf { it == raw }
}

private fun planStatusOpt(line: String): String? {
    val value = planFieldOpt("状态", line, PLAN_STATUS_PREFIX, 16, false) ?: return null
    return value.takeIf(::planStatusOk)
}

private fun planProgressOpt(line: String): Int? {
    if (!line.startsWith(PLAN_PROGRESS_PREFIX)) return null
    val raw = line.substring(PLAN_PROGRESS_PREFIX.length)
    if (raw.isEmpty() || (raw.length > 1 && raw[0] == '0') || raw.any { it !in '0'..'9' }) return null
    val value = raw.toIntOrNull() ?: return null
    return value.takeIf { it in 0..100 }
}

private fun planParentOpt(line: String): String? {
    if (!line.startsWith(PLAN_PARENT_PREFIX)) return null
    val raw = line.substring(PLAN_PARENT_PREFIX.length)
    if (raw == "-") return "-"
    return raw.takeIf(StructuredRules::isExactKey)
}

private fun planExactLines(body: String, count: Int): List<String>? {
    val raw = StructuredRules.normalizeNewlines(body).split("\n")
    if (raw.size < count) return null
    val out = ArrayList<String>(count)
    for (index in 0 until count) {
        if (StructuredRules.unicodeTrim(raw[index]).isEmpty()) return null
        out.add(raw[index])
    }
    for (index in count until raw.size) {
        if (raw[index].isNotEmpty()) return null
    }
    return out
}

private fun planCleanParent(parentKey: String?): String {
    val key = if (parentKey.isNullOrEmpty()) "-" else parentKey
    if (key != "-" && !StructuredRules.isExactKey(key)) {
        planInvalid("上级必须是精确版本编号或「-」。")
    }
    return key
}

fun isPlanGoalBody(body: String): Boolean = StructuredRules.isHeaderExact(body, PLAN_GOAL_HEADER)
fun isPlanProjectBody(body: String): Boolean = StructuredRules.isHeaderExact(body, PLAN_PROJECT_HEADER)
fun isMilestoneBody(body: String): Boolean = StructuredRules.isHeaderExact(body, MILESTONE_HEADER)
fun isPlanActionBody(body: String): Boolean = StructuredRules.isHeaderExact(body, PLAN_ACTION_HEADER)

fun formatPlanGoalBody(draft: PlanGoalDraft): String {
    val title = planCleanField("标题", draft.title, MAX_PLAN_TITLE_BYTES, false)
    if (!planStatusOk(draft.status)) planInvalid("目标状态只能是进行中、已完成或已归档。")
    if (draft.progress !in 0..100) planInvalid("目标进度须为 0 至 100 的整数。")
    val note = planCleanField("说明", draft.note, MAX_PLAN_FIELD_BYTES, true)
    val result = planCleanField("结果", draft.result, MAX_PLAN_FIELD_BYTES, true)
    return listOf(
        PLAN_GOAL_HEADER,
        "$PLAN_TITLE_PREFIX$title",
        "$PLAN_STATUS_PREFIX${draft.status}",
        "$PLAN_PROGRESS_PREFIX${draft.progress}",
        "$PLAN_NOTE_PREFIX$note",
        "$PLAN_RESULT_PREFIX$result",
    ).joinToString("\n")
}

fun parsePlanGoalBody(body: String): PlanGoalDraft? {
    if (!isPlanGoalBody(body)) return null
    val lines = planExactLines(body, 6) ?: return null
    if (lines[0] != PLAN_GOAL_HEADER) return null
    val title = planFieldOpt("标题", lines[1], PLAN_TITLE_PREFIX, MAX_PLAN_TITLE_BYTES, false) ?: return null
    val status = planStatusOpt(lines[2]) ?: return null
    val progress = planProgressOpt(lines[3]) ?: return null
    val note = planFieldOpt("说明", lines[4], PLAN_NOTE_PREFIX, MAX_PLAN_FIELD_BYTES, true) ?: return null
    val result = planFieldOpt("结果", lines[5], PLAN_RESULT_PREFIX, MAX_PLAN_FIELD_BYTES, true) ?: return null
    val parsed = PlanGoalDraft(title, status, progress, note, result)
    return try {
        parsed.takeIf { formatPlanGoalBody(it) == lines.joinToString("\n") }
    } catch (_: IllegalArgumentException) {
        null
    }
}

fun validatePlanGoalBody(body: String) {
    if (parsePlanGoalBody(body) == null) {
        planInvalid("规划目标格式无效：首行须为「$PLAN_GOAL_HEADER」，其后依次为「- 标题：」（非空单行、不超过 512 字节）、「- 状态：进行中或已完成或已归档」、「- 进度：0 至 100 整数」、「- 说明：」、「- 结果：」（可空、每项不超过 4096 字节）。")
    }
}

fun formatPlanProjectBody(draft: PlanProjectDraft): String {
    val title = planCleanField("标题", draft.title, MAX_PLAN_TITLE_BYTES, false)
    if (!planStatusOk(draft.status)) planInvalid("项目状态只能是进行中、已完成或已归档。")
    if (draft.progress !in 0..100) planInvalid("项目进度须为 0 至 100 的整数。")
    val parent = planCleanParent(draft.parentKey)
    val note = planCleanField("说明", draft.note, MAX_PLAN_FIELD_BYTES, true)
    val result = planCleanField("结果", draft.result, MAX_PLAN_FIELD_BYTES, true)
    return listOf(
        PLAN_PROJECT_HEADER,
        "$PLAN_TITLE_PREFIX$title",
        "$PLAN_STATUS_PREFIX${draft.status}",
        "$PLAN_PROGRESS_PREFIX${draft.progress}",
        "$PLAN_PARENT_PREFIX$parent",
        "$PLAN_NOTE_PREFIX$note",
        "$PLAN_RESULT_PREFIX$result",
    ).joinToString("\n")
}

fun parsePlanProjectBody(body: String): PlanProjectDraft? {
    if (!isPlanProjectBody(body)) return null
    val lines = planExactLines(body, 7) ?: return null
    if (lines[0] != PLAN_PROJECT_HEADER) return null
    val title = planFieldOpt("标题", lines[1], PLAN_TITLE_PREFIX, MAX_PLAN_TITLE_BYTES, false) ?: return null
    val status = planStatusOpt(lines[2]) ?: return null
    val progress = planProgressOpt(lines[3]) ?: return null
    val parent = planParentOpt(lines[4]) ?: return null
    val note = planFieldOpt("说明", lines[5], PLAN_NOTE_PREFIX, MAX_PLAN_FIELD_BYTES, true) ?: return null
    val result = planFieldOpt("结果", lines[6], PLAN_RESULT_PREFIX, MAX_PLAN_FIELD_BYTES, true) ?: return null
    val parsed = PlanProjectDraft(title, status, progress, parent, note, result)
    return try {
        parsed.takeIf { formatPlanProjectBody(it) == lines.joinToString("\n") }
    } catch (_: IllegalArgumentException) {
        null
    }
}

fun validatePlanProjectBody(body: String) {
    if (parsePlanProjectBody(body) == null) {
        planInvalid("规划项目格式无效：首行须为「$PLAN_PROJECT_HEADER」，其后依次为「- 标题：」「- 状态：」「- 进度：」「- 上级：精确版本或 -」「- 说明：」「- 结果：」六行。")
    }
}

fun formatPlanMilestoneBody(draft: PlanMilestoneDraft): String {
    val title = planCleanField("标题", draft.title, MAX_PLAN_TITLE_BYTES, false)
    if (!planStatusOk(draft.status)) planInvalid("里程碑状态只能是进行中、已完成或已归档。")
    if (draft.progress !in 0..100) planInvalid("里程碑进度须为 0 至 100 的整数。")
    val condition = planCleanField("达成条件", draft.conditionText, MAX_PLAN_FIELD_BYTES, false)
    val result = planCleanField("结果", draft.result, MAX_PLAN_FIELD_BYTES, true)
    if (draft.status == "已完成" && result.isEmpty()) {
        planInvalid("里程碑标记为已完成时必须填写实际结果。")
    }
    val parent = planCleanParent(draft.parentKey)
    return listOf(
        MILESTONE_HEADER,
        "$PLAN_TITLE_PREFIX$title",
        "$PLAN_STATUS_PREFIX${draft.status}",
        "$PLAN_PROGRESS_PREFIX${draft.progress}",
        "$PLAN_CONDITION_PREFIX$condition",
        "$PLAN_RESULT_PREFIX$result",
        "$PLAN_PARENT_PREFIX$parent",
    ).joinToString("\n")
}

fun parsePlanMilestoneBody(body: String): PlanMilestoneDraft? {
    if (!isMilestoneBody(body)) return null
    val lines = planExactLines(body, 7) ?: return null
    if (lines[0] != MILESTONE_HEADER) return null
    val title = planFieldOpt("标题", lines[1], PLAN_TITLE_PREFIX, MAX_PLAN_TITLE_BYTES, false) ?: return null
    val status = planStatusOpt(lines[2]) ?: return null
    val progress = planProgressOpt(lines[3]) ?: return null
    val condition = planFieldOpt("达成条件", lines[4], PLAN_CONDITION_PREFIX, MAX_PLAN_FIELD_BYTES, false) ?: return null
    val result = planFieldOpt("结果", lines[5], PLAN_RESULT_PREFIX, MAX_PLAN_FIELD_BYTES, true) ?: return null
    val parent = planParentOpt(lines[6]) ?: return null
    val parsed = PlanMilestoneDraft(title, status, progress, condition, result, parent)
    return try {
        parsed.takeIf { formatPlanMilestoneBody(it) == lines.joinToString("\n") }
    } catch (_: IllegalArgumentException) {
        null
    }
}

fun validatePlanMilestoneBody(body: String) {
    if (parsePlanMilestoneBody(body) == null) {
        planInvalid("里程碑格式无效：首行须为「$MILESTONE_HEADER」，其后依次为「- 标题：」「- 状态：」「- 进度：」「- 达成条件：」（非空）「- 结果：」（已完成时非空）「- 上级：精确版本或 -」。")
    }
}

fun formatPlanActionBody(draft: PlanActionDraft): String {
    val focus = planCleanField("重点", draft.focus, MAX_PLAN_FIELD_BYTES, false)
    val step = planCleanField("下一步", draft.step, MAX_PLAN_FIELD_BYTES, false)
    if (!planStatusOk(draft.status)) planInvalid("行动状态只能是进行中、已完成或已归档。")
    val review = planCleanField("回看", draft.review, MAX_PLAN_FIELD_BYTES, true)
    return listOf(
        PLAN_ACTION_HEADER,
        "$PLAN_FOCUS_PREFIX$focus",
        "$PLAN_NEXT_PREFIX$step",
        "$PLAN_STATUS_PREFIX${draft.status}",
        "$PLAN_REVIEW_PREFIX$review",
    ).joinToString("\n")
}

fun parsePlanActionBody(body: String): PlanActionDraft? {
    if (!isPlanActionBody(body)) return null
    val lines = planExactLines(body, 5) ?: return null
    if (lines[0] != PLAN_ACTION_HEADER) return null
    val focus = planFieldOpt("重点", lines[1], PLAN_FOCUS_PREFIX, MAX_PLAN_FIELD_BYTES, false) ?: return null
    val step = planFieldOpt("下一步", lines[2], PLAN_NEXT_PREFIX, MAX_PLAN_FIELD_BYTES, false) ?: return null
    val status = planStatusOpt(lines[3]) ?: return null
    val review = planFieldOpt("回看", lines[4], PLAN_REVIEW_PREFIX, MAX_PLAN_FIELD_BYTES, true) ?: return null
    val parsed = PlanActionDraft(focus, step, status, review)
    return try {
        parsed.takeIf { formatPlanActionBody(it) == lines.joinToString("\n") }
    } catch (_: IllegalArgumentException) {
        null
    }
}

fun validatePlanActionBody(body: String) {
    if (parsePlanActionBody(body) == null) {
        planInvalid("今日行动格式无效：首行须为「$PLAN_ACTION_HEADER」，其后依次为「- 重点：」「- 下一步：」（非空单行）「- 状态：进行中、已完成或已归档」「- 回看：」共四行。")
    }
}

fun validatePlanWhen(whenText: String) {
    if (whenText.contains('\n') || whenText.contains('\r') || StructuredRules.hasNul(whenText)) {
        planInvalid("时间安排只能填写单行文字，不能换行或包含 NUL。")
    }
    if (StructuredRules.unicodeTrim(whenText) != whenText) {
        planInvalid("时间安排首尾不能有多余空白。")
    }
    if (StructuredRules.utf8Bytes(whenText) > MAX_PLAN_WHEN_BYTES) {
        planInvalid("时间安排过长（上限 ${MAX_PLAN_WHEN_BYTES} 字节）。")
    }
}

fun planParentOfBody(body: String): String {
    parsePlanMilestoneBody(body)?.let { return if (it.parentKey == "-") "" else it.parentKey }
    parsePlanProjectBody(body)?.let { return if (it.parentKey == "-") "" else it.parentKey }
    return ""
}
