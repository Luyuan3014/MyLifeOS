package com.mylifeos.app

import android.text.InputType
import android.view.ViewGroup
import android.widget.LinearLayout
import java.util.ArrayDeque

fun showPlans(host: MainActivity) {
    val context = host
    val records = host.records.toList()
    val index = planBuildIndex(records)
    val root = PlanUiKit.screen(context)
    PlanUiKit.add(root, PlanUiKit.titleText(context, "规划与今日行动", 25f))
    PlanUiKit.add(
        root,
        PlanUiKit.text(
            context,
            "把方向拆成目标、项目、里程碑与下一步行动。所有修订、完成和归档都只追加新版本，旧版与当时的精确关联始终保留。",
            15f,
            PlanUiKit.MUTED,
        ),
        bottomDp = 14,
    )

    val activeActions = index.items.filter { it.type == PlanEntryType.ACTION && (it.status == "进行中" || it.status == "已完成") }
        .sortedWith(compareBy<PlanItemInfo> { if (it.status == "进行中") 0 else 1 }.thenByDescending { it.record.created })
    val doingGoals = index.items.count { it.type == PlanEntryType.GOAL && it.status == "进行中" }
    val invalidItems = index.items.filter { it.invalidFormat }
    PlanUiKit.add(
        root,
        PlanUiKit.info(
            context,
            "进行中目标 $doingGoals 个 · 今日/进行中行动 ${activeActions.count { it.status == "进行中" }} 条 · 已完成行动 ${activeActions.count { it.status == "已完成" }} 条" +
                if (invalidItems.isNotEmpty()) " · 格式待修复 ${invalidItems.size} 条" else "",
            PlanUiKit.MINT,
        ),
        bottomDp = 12,
    )
    PlanUiKit.add(
        root,
        PlanUiKit.buttonGrid(
            context,
            listOf(
                "新建今日行动" to { showPlanEditor(host, PlanEntryType.ACTION) },
                "新建规划目标" to { showPlanEditor(host, PlanEntryType.GOAL) },
                "新建规划项目" to { showPlanEditor(host, PlanEntryType.PROJECT) },
                "新建里程碑" to { showPlanEditor(host, PlanEntryType.MILESTONE) },
            ),
        ),
        bottomDp = 12,
    )

    val actionSection = PlanUiKit.section(context, "今日行动", "进行中优先；已归档行动不计入今日列表，可在下方恢复。")
    if (activeActions.isEmpty()) {
        PlanUiKit.add(actionSection, PlanUiKit.text(context, "暂无进行中的今日行动。可以从一件最小可执行的事开始。", 15f, PlanUiKit.MUTED))
    } else {
        activeActions.forEach { addPlanItemCard(actionSection, host, index, it, 0, actionCard = true) }
    }
    PlanUiKit.add(root, actionSection, bottomDp = 8)

    val archivedActions = index.items.filter { it.type == PlanEntryType.ACTION && it.status == "已归档" }
    if (archivedActions.isNotEmpty()) {
        val archivedSection = PlanUiKit.section(context, "已归档行动", "保留历史与回看，需要时重新恢复为进行中。")
        archivedActions.forEach { addPlanItemCard(archivedSection, host, index, it, 0, actionCard = true) }
        PlanUiKit.add(root, archivedSection, bottomDp = 8)
    }

    val hierarchy = PlanUiKit.section(context, "目标 → 项目 → 里程碑 → 行动", "按精确版本链接还原层级；缩进表示上级关系。旧普通目标/项目按「普通」显示，不虚构进度。")
    val rendered = HashSet<String>()
    val stack = ArrayDeque<Pair<PlanItemInfo, Int>>()
    val roots = index.items.filter { item ->
        item.type == PlanEntryType.GOAL || planAttachedToParent(item, index) == null
    }
    for (item in roots.asReversed()) stack.addLast(Pair(item, 0))
    while (stack.isNotEmpty()) {
        val (item, depth) = stack.removeLast()
        if (!rendered.add(item.uid)) continue
        addPlanItemCard(hierarchy, host, index, item, depth, actionCard = false)
        val children = index.childrenByUid[item.uid].orEmpty().asReversed()
        for (child in children) {
            if (child.uid !in rendered) stack.addLast(Pair(child, depth + 1))
        }
    }
    val unplaced = index.items.filter { it.uid !in rendered }
    if (unplaced.isNotEmpty()) {
        PlanUiKit.add(hierarchy, PlanUiKit.text(context, "层级待核对的条目", 17f, PlanUiKit.WARN, true), topDp = 8)
        unplaced.forEach { addPlanItemCard(hierarchy, host, index, it, 0, actionCard = false) }
    }
    PlanUiKit.add(root, hierarchy, bottomDp = 10)

    val ordinarySection = PlanUiKit.section(context, "普通目标与项目", "无规划标记的旧「目标」「项目」不会混入结构化进度；可在详情中查看原文或规划编辑。")
    val ordinary = index.items.filter { it.legacy && it.type != PlanEntryType.ACTION }
    if (ordinary.isEmpty()) {
        PlanUiKit.add(ordinarySection, PlanUiKit.text(context, "暂无普通目标或项目。", 14f, PlanUiKit.MUTED))
    } else {
        ordinary.forEach { addPlanItemCard(ordinarySection, host, index, it, 0, actionCard = false) }
    }
    PlanUiKit.add(root, ordinarySection, bottomDp = 8)

    host.showPage("规划", root)
}

private fun planAttachedToParent(item: PlanItemInfo, index: PlanIndex): ArchiveRecord? {
    if (item.parentKey.isEmpty()) return null
    val target = index.byKey[item.parentKey] ?: return null
    if (target.uid == item.uid || !planAllowedStructuralParent(item.type, target)) return null
    return target
}

private fun planDisplayTitle(record: ArchiveRecord): String {
    parsePlanGoalBody(record.body)?.let { return it.title }
    parsePlanProjectBody(record.body)?.let { return it.title }
    parsePlanMilestoneBody(record.body)?.let { return it.title }
    parsePlanActionBody(record.body)?.let { return it.focus }
    careerParseAchievementBody(record.body)?.takeIf { record.kind == "项目" }?.let {
        return it.action.ifEmpty { it.result.ifEmpty { "成果整理" } }
    }
    careerParseJobJdBody(record.body)?.takeIf { record.kind == "求职" }?.let { return "岗位：${it.title}" }
    careerParseResumeBody(record.body)?.takeIf { record.kind == "求职" }?.let { return "简历：${it.title}" }
    return StructuredRules.normalizeNewlines(record.body).split("\n")
        .map(StructuredRules::unicodeTrim).firstOrNull { it.isNotEmpty() } ?: "（正文为空）"
}

private fun planParentSummary(info: PlanItemInfo, index: PlanIndex): String {
    if (info.type == PlanEntryType.GOAL) return "顶层目标（无上级）"
    if (info.parentKey.isEmpty()) {
        return if (info.type == PlanEntryType.ACTION) "独立行动（无结构上级）" else "未设置上级"
    }
    val parent = index.byKey[info.parentKey]
        ?: return "上级 ${info.parentKey} 缺失，请核对或重新关联"
    val latestKey = index.latestByUid[parent.uid]?.key ?: parent.key
    val stale = latestKey != parent.key
    return "结构上级：${PlanUiKit.short(planDisplayTitle(parent), 32)}（${parent.key}）" +
        if (stale) " · 已有新版 $latestKey，当前链接待复核" else " · 当前精确版本"
}

private fun addPlanItemCard(
    container: ViewGroup,
    host: MainActivity,
    index: PlanIndex,
    info: PlanItemInfo,
    depth: Int,
    actionCard: Boolean,
) {
    val context = container.context
    val accent = when {
        info.invalidFormat || info.status == "待复核" -> PlanUiKit.WARN
        info.status == "已完成" -> PlanUiKit.MINT
        else -> PlanUiKit.LINE
    }
    val card = PlanUiKit.card(context, accent)
    PlanUiKit.add(card, PlanUiKit.titleText(context, "${info.typeLabel} · ${PlanUiKit.short(info.title, 64)}", 17f), bottomDp = 6)
    val badgeRow = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
    badgeRow.addView(PlanUiKit.pill(context, info.status), LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))
    val metaText = when {
        info.progress != null -> "进度 ${info.progress}%"
        info.legacy -> "普通记录 · 无结构化进度"
        else -> if (info.schedule.isNotEmpty()) info.schedule else ""
    }
    if (metaText.isNotEmpty()) {
        val meta = PlanUiKit.text(context, metaText, 13f, PlanUiKit.MUTED)
        val lp = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT)
        lp.setMargins(PlanUiKit.dp(context, 12), PlanUiKit.dp(context, 5), 0, 0)
        badgeRow.addView(meta, lp)
    }
    PlanUiKit.add(card, badgeRow, bottomDp = 6)

    if (info.type == PlanEntryType.ACTION) {
        PlanUiKit.add(card, PlanUiKit.text(context, "下一步：${info.step.ifEmpty { "（待补充）" }}", 15f, PlanUiKit.TEXT), bottomDp = 4)
        if (info.result.isNotEmpty()) PlanUiKit.add(card, PlanUiKit.text(context, "回看：${PlanUiKit.short(info.result, 100)}", 14f, PlanUiKit.MUTED), bottomDp = 4)
        if (info.schedule.isNotEmpty()) PlanUiKit.add(card, PlanUiKit.text(context, "时间：${info.schedule}", 13f, PlanUiKit.MUTED), bottomDp = 4)
    } else if (info.schedule.isNotEmpty() && info.progress == null) {
        PlanUiKit.add(card, PlanUiKit.text(context, "时间：${info.schedule}", 13f, PlanUiKit.MUTED), bottomDp = 4)
    }

    val parentText = planParentSummary(info, index)
    val parentWarn = parentText.contains("待复核") || parentText.contains("缺失")
    PlanUiKit.add(card, PlanUiKit.text(context, parentText, 13f, if (parentWarn) PlanUiKit.WARN else PlanUiKit.MUTED), bottomDp = 8)

    if (info.invalidFormat) {
        PlanUiKit.add(card, PlanUiKit.info(context, "格式无效：原件照常保留。请查看原件核对，或在规划编辑中修复后另存新版本。", PlanUiKit.WARN), bottomDp = 8)
    } else if (info.legacy) {
        PlanUiKit.add(card, PlanUiKit.text(context, "普通${info.typeLabel}：可直接看原文，或规划编辑后另存为带结构化字段的新版本。", 13f, PlanUiKit.MUTED), bottomDp = 8)
    }

    val buttons = arrayListOf<Pair<String, () -> Unit>>()
    buttons.add("详情" to { showPlanDetail(host, info.key) })
    buttons.add("规划编辑" to { showPlanEditor(host, info.type, info.key) })
    for (action in planTransitionButtonActions(info)) {
        buttons.add(action.label to { performPlanLifecycle(host, info, action) })
    }
    if (info.type == PlanEntryType.ACTION) buttons.add("继续下一步" to { continueFromAction(host, info.record) })
    PlanUiKit.add(card, PlanUiKit.buttonGrid(context, buttons), bottomDp = 0)
    PlanUiKit.add(container, card, bottomDp = 12, startDp = if (actionCard) 0 else depth.coerceIn(0, 6) * 10)
}

private fun performPlanLifecycle(host: MainActivity, info: PlanItemInfo, action: PlanLifecycleAction) {
    try {
        val draft = planTransitionRecordDraft(info.record, action, host.records)
        host.saveDraft(draft)
    } catch (error: IllegalArgumentException) {
        if (action == PlanLifecycleAction.COMPLETE && info.type == PlanEntryType.MILESTONE) {
            val seed = planTransitionForm(planFormFromRecord(info.record, host.records.associateBy { it.key }), action)
            showPlanEditor(host, info.type, info.key, seed = seed, initialError = error.message.orEmpty())
        } else {
            PlanUiKit.toast(host, error.message ?: "操作失败，请检查字段与关联。")
        }
    } catch (error: Exception) {
        PlanUiKit.toast(host, error.message ?: "保存未完成，请重试。")
    }
}

private fun continueFromAction(host: MainActivity, record: ArchiveRecord) {
    val byKey = host.records.associateBy { it.key }
    val info = planClassifyRecord(record, byKey) ?: return
    val seed = PlanFormValues(
        type = PlanEntryType.ACTION,
        title = info.title,
        status = "进行中",
        whenText = "",
        result = "",
        step = "",
        parentKey = "",
        linkKeys = (record.links + listOf(record.key)).distinct(),
        baseKey = null,
    )
    showPlanEditor(
        host,
        PlanEntryType.ACTION,
        seed = seed,
        notice = "已按原行动生成新的「继续下一步」草稿：保留原关联并追加原行动版本作为依据，不继承原时间；保存后形成独立新记录。",
    )
}

private fun showPlanDetail(host: MainActivity, key: String) {
    val records = host.records
    val record = records.firstOrNull { it.key == key }
    if (record == null) {
        PlanUiKit.toast(host, "未找到版本 $key。")
        showPlans(host)
        return
    }
    val context = host
    val index = planBuildIndex(records)
    val info = planClassifyRecord(record, index.byKey)
    if (info == null) {
        host.showRecord(key)
        return
    }
    val root = PlanUiKit.screen(context)
    PlanUiKit.add(root, PlanUiKit.titleText(context, "${info.typeLabel}详情", 24f))
    val headerRow = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
    headerRow.addView(PlanUiKit.pill(context, info.status))
    PlanUiKit.add(root, headerRow, bottomDp = 8)
    if (info.progress != null) PlanUiKit.add(root, PlanUiKit.text(context, "进度：${info.progress}%", 16f, PlanUiKit.TEXT, true), bottomDp = 6)

    val bodyCard = PlanUiKit.card(context)
    PlanUiKit.add(bodyCard, PlanUiKit.text(context, info.title, 20f, PlanUiKit.TEXT, true, selectable = true), bottomDp = 10)
    if (info.legacy || info.invalidFormat) {
        PlanUiKit.add(bodyCard, PlanUiKit.text(context, "原文（只读）：", 14f, PlanUiKit.MINT, true), bottomDp = 4)
        PlanUiKit.add(bodyCard, PlanUiKit.text(context, record.body, 15f, PlanUiKit.TEXT, selectable = true), bottomDp = 8)
    } else {
        if (info.condition.isNotEmpty()) PlanUiKit.add(bodyCard, PlanUiKit.text(context, "达成条件：${info.condition}", 15f, PlanUiKit.TEXT, selectable = true), bottomDp = 8)
        if (info.step.isNotEmpty()) PlanUiKit.add(bodyCard, PlanUiKit.text(context, "下一步：${info.step}", 15f, PlanUiKit.TEXT, selectable = true), bottomDp = 8)
        if (info.note.isNotEmpty()) PlanUiKit.add(bodyCard, PlanUiKit.text(context, "说明：${info.note}", 15f, PlanUiKit.TEXT, selectable = true), bottomDp = 8)
        PlanUiKit.add(
            bodyCard,
            PlanUiKit.text(context, if (info.type == PlanEntryType.ACTION) "回看：${info.result.ifEmpty { "（尚未填写）" }}" else "结果：${info.result.ifEmpty { "（尚未填写）" }}", 15f, PlanUiKit.TEXT, selectable = true),
            bottomDp = 8,
        )
    }
    if (record.whenText.isNotEmpty()) PlanUiKit.add(bodyCard, PlanUiKit.text(context, "发生时间：${record.whenText}", 14f, PlanUiKit.MUTED), bottomDp = 4)
    PlanUiKit.add(bodyCard, PlanUiKit.text(context, "精确版本：${record.key} · 记录时间：${record.created}", 13f, PlanUiKit.MUTED), bottomDp = 0)
    PlanUiKit.add(root, bodyCard, bottomDp = 14)

    val parentLink = planParentLinkOf(info, index)
    if (parentLink != null) {
        val parentSection = PlanUiKit.section(context, "精确上级", "链接固定指向当时的版本；上级出新版不会自动替换。")
        val text = when {
            parentLink.missing -> "上级 ${parentLink.key} 在档案中缺失，请核对并手工调整。"
            parentLink.stale -> "当前链接指向旧版 ${parentLink.key}，最新为 ${parentLink.latestKey}。请对照两版后决定是否改引。"
            else -> "当前链接 ${parentLink.key} 为该记录最新版。"
        }
        PlanUiKit.add(parentSection, PlanUiKit.info(context, text, if (parentLink.stale || parentLink.missing) PlanUiKit.WARN else PlanUiKit.MINT), bottomDp = 10)
        val parentButtons = arrayListOf<Pair<String, () -> Unit>>()
        parentLink.record?.let { target ->
            parentButtons.add("查看上级版本" to { host.showRecord(target.key) })
            planClassifyRecord(target, index.byKey)?.let { parentInfo ->
                parentButtons.add("上级规划详情" to { showPlanDetail(host, parentInfo.key) })
            }
        }
        if (parentLink.stale && parentLink.latestKey != null) {
            parentButtons.add("查看最新版" to { host.showRecord(parentLink.latestKey) })
        }
        if (parentButtons.isNotEmpty()) PlanUiKit.add(parentSection, PlanUiKit.buttonGrid(context, parentButtons), bottomDp = 8)
        val ancestors = planExactAncestorChain(record, index.byKey, index.latestByUid)
        if (ancestors.isNotEmpty()) {
            PlanUiKit.add(parentSection, PlanUiKit.text(context, "沿精确链接逐级上溯：", 14f, PlanUiKit.MINT, true), bottomDp = 6)
            ancestors.forEachIndexed { level, item ->
                val title = item.record?.let { PlanUiKit.short(planDisplayTitle(it), 44) } ?: "缺失记录"
                val flag = when {
                    item.missing -> " · 缺失"
                    item.stale -> " · 旧版待复核"
                    else -> ""
                }
                PlanUiKit.add(parentSection, PlanUiKit.text(context, "${"　".repeat(level.coerceAtMost(8))}${level + 1}. $title · ${item.key}$flag", 13f, if (item.stale || item.missing) PlanUiKit.WARN else PlanUiKit.TEXT), bottomDp = 5)
            }
        }
        PlanUiKit.add(root, parentSection, bottomDp = 8)
    }

    val linksSection = PlanUiKit.section(context, "关联与复核", "结构上级决定树中的归属，其余链接作为参考依据。旧版链接不会自动改写。")
    val related = planRelatedLinksOf(record, index)
    if (related.isEmpty()) PlanUiKit.add(linksSection, PlanUiKit.text(context, "本条记录暂无关联。", 14f, PlanUiKit.MUTED), bottomDp = 8)
    for (rel in related) {
        val box = PlanUiKit.card(context, if (rel.stale || rel.missing) PlanUiKit.WARN else null)
        val role = if (rel.isStructural) "结构上级" else "参考依据"
        PlanUiKit.add(box, PlanUiKit.text(context, "$role · $rel.key", 14f, PlanUiKit.MINT, true), bottomDp = 4)
        if (rel.record != null) {
            PlanUiKit.add(box, PlanUiKit.text(context, "${rel.record.kind} · ${PlanUiKit.short(planDisplayTitle(rel.record), 70)}", 14f, PlanUiKit.TEXT), bottomDp = 4)
        }
        val stateNote = when {
            rel.missing -> "关联目标缺失，不能视为有效依据"
            rel.stale -> "目标已有新版 ${rel.latestKey}，旧结论需复核"
            else -> "链接指向当前存在的精确版本"
        }
        PlanUiKit.add(box, PlanUiKit.text(context, stateNote, 13f, if (rel.stale || rel.missing) PlanUiKit.WARN else PlanUiKit.MUTED), bottomDp = 8)
        val linkButtons = arrayListOf<Pair<String, () -> Unit>>()
        if (rel.record != null) linkButtons.add("查看关联原文" to { host.showRecord(rel.key) })
        if (rel.stale && rel.latestKey != null) {
            linkButtons.add("改引新版并编辑" to {
                val baseForm = planFormFromRecord(record, index.byKey)
                val switchedLinks = record.links.map { if (it == rel.key) rel.latestKey else it }.distinct()
                val nextParent = if (baseForm.parentKey == rel.key) rel.latestKey else baseForm.parentKey
                showPlanEditor(
                    host,
                    info.type,
                    record.key,
                    seed = baseForm.copy(parentKey = nextParent, linkKeys = switchedLinks),
                    notice = "已将 ${rel.key} 手工改引为 ${rel.latestKey}（原位置保留）。请核对新版原文后保存；未保存前原记录不变。",
                )
            })
            linkButtons.add("查看最新版" to { host.showRecord(rel.latestKey) })
        }
        if (linkButtons.isNotEmpty()) PlanUiKit.add(box, PlanUiKit.buttonGrid(context, linkButtons), bottomDp = 0)
        PlanUiKit.add(linksSection, box, bottomDp = 10)
    }
    PlanUiKit.add(root, linksSection, bottomDp = 8)

    val actionsSection = PlanUiKit.section(context, "状态与修订")
    val actionButtons = arrayListOf<Pair<String, () -> Unit>>()
    for (transition in planTransitionButtonActions(info)) {
        actionButtons.add(transition.label to { performPlanLifecycle(host, info, transition) })
    }
    actionButtons.add("规划编辑 / 修复" to { showPlanEditor(host, info.type, record.key) })
    if (info.type == PlanEntryType.ACTION) actionButtons.add("继续下一步" to { continueFromAction(host, record) })
    if (info.type == PlanEntryType.GOAL) {
        actionButtons.add("新建下级项目" to { showPlanEditor(host, PlanEntryType.PROJECT, initialParentKey = record.key) })
    } else if (info.type == PlanEntryType.PROJECT && info.valid) {
        actionButtons.add("新建下级里程碑" to { showPlanEditor(host, PlanEntryType.MILESTONE, initialParentKey = record.key) })
        actionButtons.add("新建下级行动" to { showPlanEditor(host, PlanEntryType.ACTION, initialParentKey = record.key) })
    } else if (info.type == PlanEntryType.MILESTONE && info.valid) {
        actionButtons.add("新建下级行动" to { showPlanEditor(host, PlanEntryType.ACTION, initialParentKey = record.key) })
    }
    actionButtons.add("查看档案原文" to { host.showRecord(record.key) })
    actionButtons.add("返回规划列表" to { showPlans(host) })
    PlanUiKit.add(actionsSection, PlanUiKit.buttonGrid(context, actionButtons), bottomDp = 4)
    PlanUiKit.add(root, actionsSection, bottomDp = 8)

    host.showPage("${info.typeLabel}详情", root)
}

private fun showPlanEditor(
    host: MainActivity,
    type: PlanEntryType,
    baseKey: String? = null,
    initialParentKey: String = "",
    seed: PlanFormValues? = null,
    notice: String = "",
    initialError: String = "",
) {
    val records = host.records.toList()
    val byKey = records.associateBy { it.key }
    val existing = baseKey?.let { key -> byKey[key] }
    if (baseKey != null && existing == null) {
        PlanUiKit.toast(host, "未找到要修订的版本 $baseKey。")
        showPlans(host)
        return
    }
    var form: PlanFormValues = seed ?: if (existing != null) {
        planFormFromRecord(existing, byKey)
    } else {
        planNewForm(type, initialParentKey)
    }
    if (existing != null) form = form.copy(type = planClassifyRecord(existing, byKey)?.type ?: type, baseKey = existing.key)
    val existingInfo = existing?.let { planClassifyRecord(it, byKey) }
    val effectiveNotice = notice.ifEmpty {
        when {
            existingInfo?.legacy == true -> "原为普通${existingInfo.typeLabel}：保存会追加一个带结构化字段的新版本，原正文与历史版本保持不变。"
            existingInfo?.invalidFormat == true -> "当前版本格式无效：保存修复后的新版本，不覆盖原文件。"
            else -> ""
        }
    }
    renderPlanEditor(host, records, byKey, form, effectiveNotice, initialError)
}

private fun renderPlanEditor(
    host: MainActivity,
    records: List<ArchiveRecord>,
    byKey: Map<String, ArchiveRecord>,
    initialForm: PlanFormValues,
    notice: String,
    initialError: String,
) {
    val context = host
    var form = initialForm
    val root = PlanUiKit.screen(context)
    val selfUid = form.baseKey?.take(16)
    PlanUiKit.add(root, PlanUiKit.titleText(context, if (form.baseKey != null) "修订${form.type.label}" else "新建${form.type.label}", 24f), bottomDp = 8)

    val banner = PlanUiKit.errorBanner(context)
    val noticeText = if (notice.isNotEmpty()) notice else when {
        form.baseKey == null -> "保存后生成新记录（版本 .1）。上级会放在「关联」首位；其余参考链接保留原先后顺序。"
        else -> "以 ${form.baseKey} 为基准追加新版本，不覆盖任何历史文件。"
    }
    if (noticeText.isNotEmpty()) PlanUiKit.add(root, PlanUiKit.info(context, noticeText, PlanUiKit.MINT), bottomDp = 10)
    PlanUiKit.add(root, banner, bottomDp = 8)
    if (initialError.isNotEmpty()) PlanUiKit.showError(banner, initialError)

    val fields = PlanUiKit.card(context)
    lateinit var readCurrent: () -> PlanFormValues
    var titleEdit: android.widget.EditText? = null
    var noteEdit: android.widget.EditText? = null
    var conditionEdit: android.widget.EditText? = null
    var resultEdit: android.widget.EditText? = null
    var stepEdit: android.widget.EditText? = null
    var whenEdit: android.widget.EditText? = null
    var progressEdit: android.widget.EditText? = null

    if (form.baseKey == null) {
        val typeOptions = PlanEntryType.values()
        PlanUiKit.add(
            fields,
            PlanUiKit.button(context, "条目类型：${form.type.label}（点击切换）") {
                PlanUiKit.choiceDialog(context, "选择规划条目类型", typeOptions.map { it.label }) { selected ->
                    form = readCurrent().copy(type = typeOptions[selected], parentKey = "")
                    renderPlanEditor(host, records, byKey, form, notice, "")
                }
            },
            bottomDp = 8,
        )
    } else {
        PlanUiKit.add(fields, PlanUiKit.text(context, "条目类型：${form.type.label}（修订保持原类型）", 14f, PlanUiKit.MUTED), bottomDp = 8)
    }

    titleEdit = PlanUiKit.labeledInput(fields, when (form.type) {
        PlanEntryType.ACTION -> "重点（非空单行）"
        PlanEntryType.MILESTONE -> "里程碑标题（非空单行）"
        else -> "标题（非空单行）"
    }, form.title, "填写具体方向或事项")

    if (form.type != PlanEntryType.ACTION) {
        progressEdit = PlanUiKit.labeledInput(fields, "进度（0 至 100 整数）", form.progress.toString(), "0 至 100", inputType = InputType.TYPE_CLASS_NUMBER)
    }
    PlanUiKit.add(fields, PlanUiKit.text(context, "状态", 14f, PlanUiKit.MINT, true), topDp = 6, bottomDp = 5)
    PlanUiKit.add(
        fields,
        PlanUiKit.button(context, form.status) {
            PlanUiKit.choiceDialog(context, "选择状态", PLAN_STATUSES) { chosen ->
                form = readCurrent().copy(status = PLAN_STATUSES[chosen])
                renderPlanEditor(host, records, byKey, form, notice, "")
            }
        },
        bottomDp = 8,
    )

    when (form.type) {
        PlanEntryType.GOAL, PlanEntryType.PROJECT -> {
            noteEdit = PlanUiKit.labeledInput(fields, "说明（背景、理由或范围，可空单行）", form.note, "为什么做、边界是什么")
            resultEdit = PlanUiKit.labeledInput(fields, "结果（可空单行）", form.result, "实际发生了什么变化")
        }
        PlanEntryType.MILESTONE -> {
            conditionEdit = PlanUiKit.labeledInput(fields, "达成条件（非空单行）", form.condition, "怎样判断这个里程碑真正达成")
            resultEdit = PlanUiKit.labeledInput(fields, "实际结果（状态为已完成时必填）", form.result, "填写可回看的实际结果")
        }
        PlanEntryType.ACTION -> {
            stepEdit = PlanUiKit.labeledInput(fields, "下一步（非空单行）", form.step, "一个现在就能开始的小动作")
            resultEdit = PlanUiKit.labeledInput(fields, "回看（可空，完成后再补也可以）", form.result, "做之后发生了什么")
        }
    }
    whenEdit = PlanUiKit.labeledInput(
        fields,
        if (form.type == PlanEntryType.ACTION) "发生时间（可空；今日行动只要求单行）" else "发生时间（可空，首尾不留空白）",
        form.whenText,
        "如 2027-03-31、2027 年春",
    )
    PlanUiKit.add(root, fields, bottomDp = 12)

    readCurrent = {
        form.copy(
            title = titleEdit?.text?.toString() ?: form.title,
            progress = progressEdit?.text?.toString()?.trim()?.toIntOrNull() ?: if (form.type == PlanEntryType.ACTION) form.progress else -1,
            note = noteEdit?.text?.toString() ?: form.note,
            condition = conditionEdit?.text?.toString() ?: form.condition,
            result = resultEdit?.text?.toString() ?: form.result,
            step = stepEdit?.text?.toString() ?: form.step,
            whenText = whenEdit?.text?.toString() ?: form.whenText,
        )
    }

    if (form.type != PlanEntryType.GOAL) {
        val parentSection = PlanUiKit.section(context, "上级（精确版本）", "项目上级须为目标；里程碑上级须为普通/规划项目；行动上级可为里程碑、项目或目标。")
        val candidates = planParentCandidates(form.type, records, selfUid).toMutableList()
        if (form.parentKey.isNotEmpty() && candidates.none { it.key == form.parentKey }) {
            byKey[form.parentKey]?.let { candidates.add(0, it) }
        }
        val currentLabel = if (form.parentKey.isEmpty()) {
            "无上级（独立条目）"
        } else {
            val parentRecord = byKey[form.parentKey]
            if (parentRecord != null) "${PlanUiKit.short(planDisplayTitle(parentRecord), 32)} · ${form.parentKey}" else form.parentKey
        }
        PlanUiKit.add(
            parentSection,
            PlanUiKit.button(context, "当前选择：$currentLabel") {
                val labels = listOf("无上级（独立条目）") + candidates.map { "${it.kind} · ${PlanUiKit.short(planDisplayTitle(it), 34)} · ${it.key}" }
                PlanUiKit.choiceDialog(context, "选择结构上级", labels) { selected ->
                    val nextParent = if (selected == 0) "" else candidates[selected - 1].key
                    form = readCurrent().copy(parentKey = nextParent)
                    renderPlanEditor(host, records, byKey, form, notice, "")
                }
            },
            bottomDp = 8,
        )

        val inferred = planPreviewStructuralParentKey(form, byKey)
        val inferredRecord = byKey[inferred]
        val preview = if (inferredRecord != null) "${planDisplayTitle(inferredRecord)}（$inferred）" else if (inferred.isNotEmpty()) inferred else "无（独立条目）"
        PlanUiKit.add(parentSection, PlanUiKit.text(context, "保存后重开的结构上级预览：$preview", 13f, if (form.parentKey.isEmpty() && inferred.isNotEmpty()) PlanUiKit.WARN else PlanUiKit.MUTED), bottomDp = 4)
        if (form.parentKey.isEmpty() && inferred.isNotEmpty()) {
            PlanUiKit.add(parentSection, PlanUiKit.info(context, "注意：你未显式选择上级，但下方关联中的目标/项目/里程碑会被推断为行动结构上级。若只想作为参考，请取消相关关联或明确选择上级。", PlanUiKit.WARN), bottomDp = 8)
        }
        val effectiveOrdered = ((if (form.parentKey.isNotEmpty()) listOf(form.parentKey) else emptyList()) + form.linkKeys).distinct()
        if (effectiveOrdered.isNotEmpty()) {
            PlanUiKit.add(parentSection, PlanUiKit.text(context, "将写入「关联」的精确版本顺序：\n${effectiveOrdered.joinToString("\n")}", 12f, PlanUiKit.MUTED), bottomDp = 6)
        }
        PlanUiKit.add(root, parentSection, bottomDp = 10)
    }

    val linksSection = PlanUiKit.section(context, "参考关联与证据", "勾选后保留原有已选链接的相对顺序，新勾选链接追加在后。")
    PlanUiKit.add(linksSection, PlanUiKit.text(context, "当前已选参考链接 ${form.linkKeys.size} 条", 14f, PlanUiKit.TEXT), bottomDp = 8)
    PlanUiKit.add(
        linksSection,
        PlanUiKit.button(context, "选择 / 调整参考关联（当前 ${form.linkKeys.size} 条）") {
            val currentForm = readCurrent()
            val pool = ArrayList<ArchiveRecord>()
            val poolKeys = HashSet<String>()
            for (key in currentForm.linkKeys) {
                val existingLink = byKey[key]
                if (existingLink != null && poolKeys.add(existingLink.key)) pool.add(existingLink)
            }
            val latestCandidates = StructuredRules.latestByUid(records).values
                .filter { selfUid == null || it.uid != selfUid }
                .sortedWith(compareByDescending<ArchiveRecord> { it.created }.thenBy { it.key })
            for (candidate in latestCandidates) {
                if (poolKeys.add(candidate.key)) pool.add(candidate)
            }
            val latestMap = StructuredRules.latestByUid(records)
            val labels = pool.map { candidate ->
                val latestKey = latestMap[candidate.uid]?.key
                val staleTag = if (latestKey != null && latestKey != candidate.key) " · 旧版" else ""
                "${candidate.kind} · ${PlanUiKit.short(planDisplayTitle(candidate), 42)} · ${candidate.key}$staleTag"
            }
            val checked = BooleanArray(pool.size) { pool[it].key in currentForm.linkKeys }
            PlanUiKit.multiChoiceDialog(context, "选择参考关联（精确到版本）", labels, checked) { selectedIndices ->
                val selectedKeys = selectedIndices.map { pool[it].key }
                val merged = planMergeSelectedLinksPreserveOrder(currentForm.linkKeys, selectedKeys)
                form = currentForm.copy(linkKeys = merged)
                renderPlanEditor(host, records, byKey, form, notice, "")
            }
        },
        bottomDp = 8,
    )
    if (form.linkKeys.isNotEmpty()) {
        val previewText = form.linkKeys.map { key ->
            val record = byKey[key]
            if (record != null) "· ${record.kind}：${PlanUiKit.short(planDisplayTitle(record), 36)}（$key）" else "· 缺失版本 $key（保存会拒绝）"
        }.joinToString("\n")
        PlanUiKit.add(linksSection, PlanUiKit.text(context, previewText, 12f, PlanUiKit.MUTED), bottomDp = 8)
    }
    PlanUiKit.add(root, linksSection, bottomDp = 10)

    PlanUiKit.add(
        root,
        PlanUiKit.button(context, "核对并保存新版本", primary = true) {
            val candidate = readCurrent()
            try {
                planValidateFormOrThrow(candidate, host.records)
                host.saveDraft(planBuildDraft(candidate))
            } catch (error: IllegalArgumentException) {
                PlanUiKit.showError(banner, error.message ?: "字段或关联不符合要求，请检查后重试。")
                banner.requestFocus()
            } catch (error: Exception) {
                PlanUiKit.showError(banner, error.message ?: "保存未完成，请稍后重试。")
                banner.requestFocus()
            }
        },
        topDp = 8,
        bottomDp = 10,
    )
    PlanUiKit.add(
        root,
        PlanUiKit.button(context, "取消并返回") {
            val baseKey = form.baseKey
            if (baseKey != null && byKey.containsKey(baseKey)) host.showRecord(baseKey) else showPlans(host)
        },
        bottomDp = 8,
    )

    host.showPage(if (form.baseKey != null) "修订${form.type.label}" else "新建${form.type.label}", root)
}
