package com.mylifeos.app

internal object StructuredRules {
    fun normalizeNewlines(value: String): String = value.replace("\r\n", "\n").replace('\r', '\n')

    fun unicodeTrim(value: String): String =
        value.trim { it.isWhitespace() || Character.isSpaceChar(it) || it.code in 28..31 || it == '\uFEFF' }

    fun utf8Bytes(value: String): Int = value.toByteArray(Charsets.UTF_8).size

    fun hasNul(value: String): Boolean = value.indexOf('\u0000') >= 0

    fun isHeaderExact(body: String, header: String): Boolean {
        if (!body.startsWith(header)) return false
        if (body.length == header.length) return true
        val next = body[header.length]
        return next == '\n' || next == '\r'
    }

    fun isExactKey(key: String): Boolean {
        if (key.length < 18 || key[16] != '.') return false
        for (index in 0 until 16) {
            val ch = key[index]
            if (!(ch in '0'..'9' || ch in 'a'..'f')) return false
        }
        val version = key.substring(17)
        if (version[0] !in '1'..'9') return false
        if (version.length > 20) return false
        if (version.length == 20 && version > "18446744073709551615") return false
        for (index in 1 until version.length) {
            if (version[index] !in '0'..'9') return false
        }
        return true
    }

    fun latestByUid(records: List<ArchiveRecord>): Map<String, ArchiveRecord> {
        val out = LinkedHashMap<String, ArchiveRecord>()
        for (record in records) {
            val current = out[record.uid]
            if (current == null || record.version > current.version ||
                (record.version == current.version && record.created >= current.created)
            ) {
                out[record.uid] = record
            }
        }
        return out
    }
}

private fun isStructuredProjectContainer(record: ArchiveRecord): Boolean =
    record.kind == "项目" &&
        !careerIsAchievementRecord(record) &&
        !isMilestoneBody(record.body) &&
        !isPlanActionBody(record.body)

private fun validateStructuredParent(
    parentKey: String,
    selfUid: String?,
    expected: String,
    links: List<String>,
    records: List<ArchiveRecord>,
) {
    if (parentKey.isEmpty() || parentKey == "-") return
    if (!links.contains(parentKey)) {
        throw IllegalArgumentException("上级 $parentKey 须同时列入记录的「关联」列表。")
    }
    val byKey = records.associateBy { it.key }
    val target = byKey[parentKey]
        ?: throw IllegalArgumentException("上级 $parentKey 在档案中不存在或尚未成功写入。")
    if (selfUid != null && target.uid == selfUid) {
        throw IllegalArgumentException("上级不能指向本记录自身。")
    }
    if (expected == "目标") {
        if (target.kind != "目标") {
            throw IllegalArgumentException("规划项目的上级必须指向「目标」记录（当前为「${target.kind}」）。")
        }
    } else if (!isStructuredProjectContainer(target)) {
        throw IllegalArgumentException("里程碑的上级必须指向普通项目或规划项目（不能是里程碑、行动或成果整理）。")
    }

    val visited = HashSet<String>()
    var currentKey = parentKey
    var steps = 0
    while (steps < 128) {
        val current = byKey[currentKey] ?: return
        if (selfUid != null && current.uid == selfUid) {
            throw IllegalArgumentException("上级关联会形成循环（指回本记录），已拒写。")
        }
        if (!visited.add(current.key)) {
            throw IllegalArgumentException("上级关联链本身存在循环，已拒写。")
        }
        val next = planParentOfBody(current.body)
        if (next.isEmpty()) return
        currentKey = next
        steps++
    }
    throw IllegalArgumentException("上级层级超过 128 层上限，已拒写。")
}

fun validateStructured(draft: Draft, records: List<ArchiveRecord>) {
    val body = draft.body
    val goalMarker = isPlanGoalBody(body)
    val projectMarker = isPlanProjectBody(body)
    val milestoneMarker = isMilestoneBody(body)
    val actionMarker = isPlanActionBody(body)
    val isGoal = goalMarker
    val isProject = projectMarker
    val isMilestone = milestoneMarker
    val isAction = draft.kind == "项目" && actionMarker
    val isAchievement = draft.kind == "项目" && careerIsAchievementBody(body)
    val isJobJd = draft.kind == "求职" && careerIsJobJdBody(body)
    val isResume = draft.kind == "求职" && careerIsResumeBody(body)

    if (!isGoal && !isProject && !isMilestone && !isAction && !isAchievement && !isJobJd && !isResume) return

    if ((goalMarker && draft.kind != "目标") ||
        ((projectMarker || milestoneMarker) && draft.kind != "项目")
    ) {
        throw IllegalArgumentException("规划正文首行标记与记录类型不匹配。")
    }
    if (draft.state.isNotEmpty()) {
        throw IllegalArgumentException("规划、成果、岗位和简历记录不应填写判断状态。")
    }
    if (draft.whenText.contains('\n') || draft.whenText.contains('\r')) {
        throw IllegalArgumentException("发生时间只允许一行。")
    }

    val selfUid: String? = draft.baseKey?.let { base ->
        if (!StructuredRules.isExactKey(base)) throw IllegalArgumentException("修订基准编号格式无效。")
        base.substring(0, 16)
    }
    val byKey = records.associateBy { it.key }
    for (link in draft.links) {
        if (!StructuredRules.isExactKey(link)) {
            throw IllegalArgumentException("关联编号 $link 不是规范的精确版本编号。")
        }
        val target = byKey[link]
            ?: throw IllegalArgumentException("关联记录 $link 在档案中不存在。")
        if (selfUid != null && target.uid == selfUid) {
            throw IllegalArgumentException("关联记录不能指向本记录自身（含本记录其他版本）。")
        }
    }

    when {
        isGoal -> {
            validatePlanGoalBody(body)
            validatePlanWhen(draft.whenText)
            if (draft.links.size > MAX_PLAN_LINKS) throw IllegalArgumentException("关联记录最多 256 条。")
        }
        isProject -> {
            validatePlanProjectBody(body)
            validatePlanWhen(draft.whenText)
            if (draft.links.size > MAX_PLAN_LINKS) throw IllegalArgumentException("关联记录最多 256 条。")
            val parent = planParentOfBody(body)
            validateStructuredParent(parent, selfUid, "目标", draft.links, records)
        }
        isMilestone -> {
            validatePlanMilestoneBody(body)
            validatePlanWhen(draft.whenText)
            if (draft.links.size > MAX_PLAN_LINKS) throw IllegalArgumentException("关联记录最多 256 条。")
            val parent = planParentOfBody(body)
            validateStructuredParent(parent, selfUid, "项目", draft.links, records)
        }
        isAction -> {
            validatePlanActionBody(body)
            if (draft.links.size > MAX_PLAN_LINKS) throw IllegalArgumentException("关联记录最多 256 条。")
        }
        isAchievement -> careerValidateAchievementBody(body)
        isJobJd -> careerValidateJobJdBody(body, draft.links, records)
        isResume -> careerValidateResumeBody(body, draft.links, records)
    }
}
