package com.mylifeos.app

import android.widget.CheckBox

internal fun showCareerJdList(host: MainActivity) {
    val context = host
    val records = host.records.toList()
    val latest = StructuredRules.latestByUid(records).values.sortedByDescending { it.created }
    val jds = latest.filter(::careerIsJobJdRecord)
    val plainJobs = latest.filter(::careerIsPlainJobRecord)
    val root = PlanUiKit.screen(context)
    PlanUiKit.add(root, PlanUiKit.titleText(context, "岗位 JD 与要求核对", 24f))
    PlanUiKit.add(root, PlanUiKit.text(context, "每条要求可关联经历原文或已核对成果；只有本人确认且所有依据当前有效时才显示「已支持」。", 15f, PlanUiKit.MUTED), bottomDp = 10)
    PlanUiKit.add(root, PlanUiKit.button(context, "新建岗位 JD", primary = true) { showCareerJdEditor(host) }, bottomDp = 14)

    if (jds.isEmpty()) PlanUiKit.add(root, PlanUiKit.text(context, "还没有结构化的岗位 JD。", 15f, PlanUiKit.MUTED), bottomDp = 10)
    for (record in jds) {
        val parsed = careerParseJobJdBody(record.body)
        val card = PlanUiKit.card(context, if (parsed == null) PlanUiKit.WARN else null)
        PlanUiKit.add(card, PlanUiKit.titleText(context, parsed?.title ?: "岗位 JD（格式无效）", 17f), bottomDp = 5)
        if (parsed != null) {
            val matches = careerMatchJobRequirements(records, parsed)
            PlanUiKit.add(
                card,
                PlanUiKit.text(context, "已支持 ${matches.count { it.status == "已支持" }} · 待核实 ${matches.count { it.status == "待核实" }} · 缺少证据 ${matches.count { it.status == "缺少证据" }}", 14f, PlanUiKit.TEXT),
                bottomDp = 5,
            )
            PlanUiKit.add(card, PlanUiKit.text(context, "${record.key} · 要求 ${parsed.requirements.size} 条", 12f, PlanUiKit.MUTED), bottomDp = 8)
            PlanUiKit.add(
                card,
                PlanUiKit.buttonGrid(
                    context,
                    listOf(
                        "进入要求核对" to { showCareerJdDetail(host, record.key) },
                        "编辑岗位与要求" to { showCareerJdEditor(host, record) },
                        "生成简历初稿" to {
                            val seed = careerBuildResumeSeedFromMatch(record.key, parsed, host.records)
                            showCareerResumeEditor(
                                host,
                                seed,
                                notice = "已按岗位「${parsed.title}」当前匹配生成草稿：仅「已支持」要求带入成果草稿，其余正文留空并保留精确依据；所有条目默认未核对。",
                            )
                        },
                        "查看档案原件" to { host.showRecord(record.key) },
                    ),
                ),
                bottomDp = 0,
            )
        } else {
            PlanUiKit.add(card, PlanUiKit.info(context, "旧档案中同首行但格式不符的岗位 JD 仍可阅读，但不作为可匹配草稿；请修复后另存新版本。", PlanUiKit.WARN), bottomDp = 8)
            PlanUiKit.add(
                card,
                PlanUiKit.buttonGrid(
                    context,
                    listOf(
                        "修复格式" to { showCareerJdEditor(host, record) },
                        "查看档案原件" to { host.showRecord(record.key) },
                    ),
                ),
                bottomDp = 0,
            )
        }
        PlanUiKit.add(root, card, bottomDp = 10)
    }

    if (plainJobs.isNotEmpty()) {
        val plainSection = PlanUiKit.section(context, "普通求职记录", "普通「求职」记录不会混入岗位匹配；可把原文拆解成一份新的结构化岗位 JD，原记录保持不变。")
        for (record in plainJobs) {
            val card = PlanUiKit.card(context)
            PlanUiKit.add(card, PlanUiKit.text(context, PlanUiKit.short(record.body, 90), 15f, PlanUiKit.TEXT, true), bottomDp = 5)
            PlanUiKit.add(card, PlanUiKit.text(context, "${record.key} · ${if (record.whenText.isNotEmpty()) record.whenText else "未填写时间"}", 12f, PlanUiKit.MUTED), bottomDp = 8)
            PlanUiKit.add(
                card,
                PlanUiKit.buttonGrid(
                    context,
                    listOf(
                        "整理为岗位 JD" to { showCareerJdEditorFromPlain(host, record) },
                        "查看原文" to { host.showRecord(record.key) },
                    ),
                ),
                bottomDp = 0,
            )
            PlanUiKit.add(plainSection, card, bottomDp = 8)
        }
        PlanUiKit.add(root, plainSection, bottomDp = 8)
    }
    PlanUiKit.add(root, PlanUiKit.button(context, "返回求职工作台") { showCareer(host) }, bottomDp = 6)
    host.showPage("岗位 JD", root)
}

private fun showCareerJdEditorFromPlain(host: MainActivity, record: ArchiveRecord) {
    val lines = StructuredRules.normalizeNewlines(record.body).split("\n").map(StructuredRules::unicodeTrim).filter { it.isNotEmpty() }
    val titleGuess = lines.firstOrNull()?.takeIf { lines.size > 1 && it.length <= 80 } ?: "求职岗位（请修改名称）"
    val bodyForRequirements = if (lines.size > 1 && titleGuess != "求职岗位（请修改名称）") lines.drop(1).joinToString("\n") else lines.joinToString("\n")
    var requirements = careerDecomposeJdText(bodyForRequirements)
    if (requirements.isEmpty()) requirements = careerDecomposeJdText(record.body)
    showCareerJdEditor(
        host,
        record = null,
        initialTitle = titleGuess,
        initialRequirements = requirements,
        notice = "已从普通求职记录整理出候选要求，请逐行核对后再保存为新的岗位 JD；原普通记录保持不变。",
    )
}

internal fun showCareerJdEditor(
    host: MainActivity,
    record: ArchiveRecord? = null,
    initialTitle: String = "",
    initialRequirements: List<String> = emptyList(),
    notice: String = "",
) {
    val context = host
    val existingParsed = record?.let { careerParseJobJdBody(it.body) }
    val fallbackLines = record?.let { StructuredRules.normalizeNewlines(it.body).split("\n") }.orEmpty()
    val fallbackTitle = fallbackLines.firstOrNull { it.startsWith("- 岗位名称：") }
        ?.substringAfter("- 岗位名称：", "")?.let(StructuredRules::unicodeTrim)
        ?.ifEmpty { null }
        ?: initialTitle
    val fallbackReqs = fallbackLines.filter { it.startsWith("- 要求：") }
        .map { StructuredRules.unicodeTrim(it.substringAfter("- 要求：")) }
        .filter { it.isNotEmpty() }
        .ifEmpty { careerDecomposeJdText(fallbackLines.drop(1).joinToString("\n")) }
        .ifEmpty { initialRequirements }
    val titleValue = existingParsed?.title ?: fallbackTitle
    val requirementsValue = existingParsed?.requirements ?: fallbackReqs
    val root = PlanUiKit.screen(context)
    PlanUiKit.add(root, PlanUiKit.titleText(context, if (record != null) "编辑 / 修复岗位 JD" else "新建岗位 JD", 24f), bottomDp = 8)
    val noticeValue = notice.ifEmpty {
        if (record != null) "以 ${record.key} 为基准追加新版本；要求文字未变的核对记录会保留，已改文字的要求需重新核对。" else "每行填写一条岗位要求（1 至 64 条），可粘贴带编号或栏目标题的文字后自动拆行。"
    }
    PlanUiKit.add(root, PlanUiKit.info(context, noticeValue, PlanUiKit.MINT), bottomDp = 10)
    val banner = PlanUiKit.errorBanner(context)
    PlanUiKit.add(root, banner, bottomDp = 8)

    val fields = PlanUiKit.card(context)
    val titleEdit = PlanUiKit.labeledInput(fields, "岗位名称（非空单行）", titleValue, "如：流程改进专员")
    val reqEdit = PlanUiKit.labeledInput(fields, "岗位要求（每行一条，1 至 64 条）", requirementsValue.joinToString("\n"), "每行一条要求", multiline = true)
    PlanUiKit.add(root, fields, bottomDp = 12)
    PlanUiKit.add(
        root,
        PlanUiKit.button(context, "保存岗位 JD", primary = true) {
            try {
                val requirements = careerDecomposeJdTextEntries(reqEdit.text.toString(), MAX_JD_REQUIREMENTS + 1)
                if (requirements.isEmpty()) throw IllegalArgumentException("请至少填写一条岗位要求，每行一条。")
                if (requirements.size > MAX_JD_REQUIREMENTS) throw IllegalArgumentException("岗位要求最多 64 条，请删减后再保存。")
                val checks = if (existingParsed != null) careerRemapChecks(existingParsed, requirements) else emptyList()
                val jd = CareerJobJdDraft(titleEdit.text.toString(), requirements, checks)
                val newCheckKeys = careerJdDraftLinks(jd)
                val oldCheckKeys = existingParsed?.let(::careerJdDraftLinks).orEmpty().toSet()
                val preservedLinks = record?.links.orEmpty().filter { it !in oldCheckKeys }
                val links = (newCheckKeys + preservedLinks).distinct()
                val draft = Draft("求职", careerFormatJobJdBody(jd), record?.whenText.orEmpty(), "", links, record?.key)
                careerCheckDraftOrThrow(draft, host.records)
                host.saveDraft(draft)
            } catch (error: IllegalArgumentException) {
                PlanUiKit.showError(banner, error.message ?: "岗位 JD 格式不符合要求。")
                banner.requestFocus()
            } catch (error: Exception) {
                PlanUiKit.showError(banner, error.message ?: "保存未完成，请稍后重试。")
            }
        },
        bottomDp = 10,
    )
    PlanUiKit.add(
        root,
        PlanUiKit.button(context, "返回") {
            if (record != null) showCareerJdList(host) else showCareer(host)
        },
        bottomDp = 6,
    )
    host.showPage(if (record != null) "编辑岗位 JD" else "新建岗位 JD", root)
}

internal fun showCareerJdDetail(host: MainActivity, key: String) {
    val record = host.records.firstOrNull { it.key == key }
    if (record == null) {
        PlanUiKit.toast(host, "未找到岗位 JD 版本 $key。")
        showCareerJdList(host)
        return
    }
    val parsed = careerParseJobJdBody(record.body)
    if (parsed == null) {
        val context = host
        val root = PlanUiKit.screen(context)
        PlanUiKit.add(root, PlanUiKit.titleText(context, "岗位 JD 格式无效", 24f), bottomDp = 8)
        PlanUiKit.add(root, PlanUiKit.info(context, "旧档案正文仍可阅读，但格式不符合岗位 JD v1，不能参与匹配或生成简历。请修复后另存新版本。", PlanUiKit.WARN), bottomDp = 10)
        PlanUiKit.add(root, PlanUiKit.button(context, "修复格式", primary = true) { showCareerJdEditor(host, record) }, bottomDp = 8)
        PlanUiKit.add(root, PlanUiKit.button(context, "查看档案原件") { host.showRecord(record.key) }, bottomDp = 8)
        PlanUiKit.add(root, PlanUiKit.button(context, "返回岗位列表") { showCareerJdList(host) }, bottomDp = 6)
        host.showPage("岗位 JD", root)
        return
    }
    val context = host
    val records = host.records
    val matches = careerMatchJobRequirements(records, parsed)
    val root = PlanUiKit.screen(context)
    PlanUiKit.add(root, PlanUiKit.titleText(context, "岗位要求核对", 24f), bottomDp = 4)
    PlanUiKit.add(root, PlanUiKit.text(context, parsed.title, 20f, PlanUiKit.TEXT, true), bottomDp = 8)
    PlanUiKit.add(
        root,
        PlanUiKit.info(
            context,
            "已支持 ${matches.count { it.status == "已支持" }} · 待核实 ${matches.count { it.status == "待核实" }} · 缺少证据 ${matches.count { it.status == "缺少证据" }} · 当前版本 ${record.key}",
            PlanUiKit.MINT,
        ),
        bottomDp = 12,
    )
    PlanUiKit.add(
        root,
        PlanUiKit.buttonGrid(
            context,
            listOf(
                "编辑岗位与要求" to { showCareerJdEditor(host, record) },
                "生成简历初稿" to {
                    val seed = careerBuildResumeSeedFromMatch(record.key, parsed, records)
                    showCareerResumeEditor(
                        host,
                        seed,
                        notice = "已按当前匹配生成简历初稿：仅「已支持」要求带入已核对成果草稿，其余正文留空；请逐条核对并确认。",
                    )
                },
                "查看档案原件" to { host.showRecord(record.key) },
                "返回岗位列表" to { showCareerJdList(host) },
            ),
        ),
        bottomDp = 14,
    )

    for (match in matches) {
        val card = PlanUiKit.card(context, PlanUiKit.statusColor(match.status))
        PlanUiKit.add(card, PlanUiKit.pill(context, match.status), bottomDp = 6)
        PlanUiKit.add(card, PlanUiKit.text(context, "#${match.reqIndex} ${match.text}", 16f, PlanUiKit.TEXT, true, selectable = true), bottomDp = 8)
        for (reason in match.statusReasons) PlanUiKit.add(card, PlanUiKit.text(context, reason, 13f, PlanUiKit.MUTED), bottomDp = 5)
        for (question in match.questions) PlanUiKit.add(card, PlanUiKit.text(context, "待核对：$question", 13f, PlanUiKit.WARN), bottomDp = 5)
        if (match.linkedEvidence.isNotEmpty()) {
            PlanUiKit.add(card, PlanUiKit.text(context, "已关联依据", 14f, PlanUiKit.MINT, true), topDp = 4, bottomDp = 4)
            for (ev in match.linkedEvidence) {
                val evBox = PlanUiKit.card(context, if (ev.usable) PlanUiKit.MINT else PlanUiKit.WARN)
                PlanUiKit.add(evBox, PlanUiKit.text(context, "${ev.status} · ${ev.kind.ifEmpty { "未知" }} · ${PlanUiKit.short(ev.label, 48)}", 14f, PlanUiKit.TEXT, true), bottomDp = 3)
                PlanUiKit.add(evBox, PlanUiKit.text(context, ev.key, 12f, PlanUiKit.MUTED), bottomDp = 4)
                if (ev.reason.isNotEmpty()) PlanUiKit.add(evBox, PlanUiKit.text(context, ev.reason, 13f, PlanUiKit.WARN), bottomDp = 6)
                val evButtons = arrayListOf<Pair<String, () -> Unit>>()
                if (ev.exists) evButtons.add("查看所引原文" to { host.showRecord(ev.key) })
                if (ev.stale && ev.latestKey.isNotEmpty()) {
                    evButtons.add("改引新版并核对" to {
                        showCareerRequirementCheck(
                            host,
                            record.key,
                            match.index,
                            replaceKey = Pair(ev.key, ev.latestKey),
                            initialReviewedOverride = false,
                            notice = "已把旧链接 ${ev.key} 改为新版 ${ev.latestKey}，并重置本人确认；请查看新版后重新核对并保存。",
                        )
                    })
                    evButtons.add("查看最新版" to { host.showRecord(ev.latestKey) })
                }
                if (evButtons.isNotEmpty()) PlanUiKit.add(evBox, PlanUiKit.buttonGrid(context, evButtons), bottomDp = 0)
                PlanUiKit.add(card, evBox, bottomDp = 8)
            }
        }
        PlanUiKit.add(card, PlanUiKit.button(context, "核对依据 / 调整关联") { showCareerRequirementCheck(host, record.key, match.index) }, bottomDp = 0)
        PlanUiKit.add(root, card, bottomDp = 12)
    }
    host.showPage("岗位要求核对", root)
}

internal fun showCareerRequirementCheck(
    host: MainActivity,
    jdKey: String,
    requirementIndex: Int,
    replaceKey: Pair<String, String>? = null,
    extraKeys: List<String> = emptyList(),
    initialReviewedOverride: Boolean? = null,
    notice: String = "",
) {
    val record = host.records.firstOrNull { it.key == jdKey }
    val draft = record?.let { careerParseJobJdBody(it.body) }
    if (record == null || draft == null || requirementIndex !in draft.requirements.indices) {
        PlanUiKit.toast(host, "未找到可核对的岗位要求。")
        showCareerJdList(host)
        return
    }
    val context = host
    val records = host.records.toList()
    val reqIndex = requirementIndex + 1
    val originalCheck = careerJdCheckAt(draft, reqIndex)
    var initialKeys = originalCheck.keys.toList()
    if (replaceKey != null) {
        initialKeys = initialKeys.map { if (it == replaceKey.first) replaceKey.second else it }.distinct()
    }
    if (extraKeys.isNotEmpty()) {
        initialKeys = (initialKeys + extraKeys).distinct()
    }
    val keysChanged = initialKeys != originalCheck.keys
    val selectedKeys = LinkedHashSet(initialKeys)
    var reviewed = initialReviewedOverride ?: if (keysChanged) false else originalCheck.reviewed
    val match = careerMatchRequirementAt(records, draft, requirementIndex)

    val root = PlanUiKit.screen(context)
    PlanUiKit.add(root, PlanUiKit.titleText(context, "核对要求 #$reqIndex", 24f), bottomDp = 4)
    PlanUiKit.add(root, PlanUiKit.text(context, "岗位：${draft.title}", 14f, PlanUiKit.MUTED), bottomDp = 6)
    PlanUiKit.add(root, PlanUiKit.text(context, draft.requirements[requirementIndex], 18f, PlanUiKit.TEXT, true, selectable = true), bottomDp = 10)
    val noticeText = notice.ifEmpty { "勾选能直接支持该要求的经历原文或成果；任何关联、改引或内容变化都会要求重新核对确认。" }
    PlanUiKit.add(root, PlanUiKit.info(context, noticeText, PlanUiKit.MINT), bottomDp = 10)
    val banner = PlanUiKit.errorBanner(context)
    PlanUiKit.add(root, banner, bottomDp = 8)

    val selectedSection = PlanUiKit.section(context, "当前已关联依据", "本人确认不等于自动通过：旧版、待复核、数字待核或未核对成果仍会使状态保持「待核实」。")
    lateinit var refreshSelected: () -> Unit
    val selectedContainer = android.widget.LinearLayout(context).apply { orientation = android.widget.LinearLayout.VERTICAL }
    val reviewedCheck = PlanUiKit.checkbox(context, "本人已核对：以上依据直接支持这条岗位要求", reviewed) { checked ->
        reviewed = checked
    }
    refreshSelected = {
        selectedContainer.removeAllViews()
        if (selectedKeys.isEmpty()) {
            PlanUiKit.add(selectedContainer, PlanUiKit.info(context, "尚未关联任何依据；保存后派生状态为「缺少证据」（仅表示档案暂未提供依据，不等于不具备该能力）。", PlanUiKit.WARN), bottomDp = 8)
        }
        for (key in selectedKeys.toList()) {
            val ev = careerResolveJobEvidence(records, key)
            val box = PlanUiKit.card(context, if (ev.usable) PlanUiKit.MINT else PlanUiKit.WARN)
            val toggle = PlanUiKit.checkbox(context, "关联此依据", true) { checked ->
                if (checked) {
                    selectedKeys.add(key)
                } else {
                    selectedKeys.remove(key)
                    reviewed = false
                    reviewedCheck.isChecked = false
                }
                refreshSelected()
            }
            PlanUiKit.add(box, toggle, bottomDp = 4)
            PlanUiKit.add(box, PlanUiKit.text(context, "${ev.status} · ${ev.kind.ifEmpty { "未知" }} · ${PlanUiKit.short(ev.label.ifEmpty { key }, 48)}", 14f, PlanUiKit.TEXT, true), bottomDp = 4)
            PlanUiKit.add(box, PlanUiKit.text(context, key, 12f, PlanUiKit.MUTED), bottomDp = 4)
            if (ev.reason.isNotEmpty()) PlanUiKit.add(box, PlanUiKit.text(context, ev.reason, 13f, PlanUiKit.WARN), bottomDp = 6)
            val buttons = arrayListOf<Pair<String, () -> Unit>>()
            if (ev.exists) buttons.add("查看所引原文" to { host.showRecord(key) })
            if (ev.stale && ev.latestKey.isNotEmpty()) {
                buttons.add("改引新版（重置确认）" to {
                    showCareerRequirementCheck(
                        host,
                        jdKey,
                        requirementIndex,
                        replaceKey = Pair(key, ev.latestKey),
                        initialReviewedOverride = false,
                        notice = "已把旧链接 $key 改为新版 ${ev.latestKey}，并重置本人确认；原记录尚未改变，保存后生效。",
                    )
                })
                buttons.add("查看最新版" to { host.showRecord(ev.latestKey) })
            }
            if (buttons.isNotEmpty()) PlanUiKit.add(box, PlanUiKit.buttonGrid(context, buttons), bottomDp = 0)
            PlanUiKit.add(selectedContainer, box, bottomDp = 8)
        }
        val unusableCount = selectedKeys.count { !careerResolveJobEvidence(records, it).usable }
        if (selectedKeys.isNotEmpty() && unusableCount > 0) {
            PlanUiKit.add(selectedContainer, PlanUiKit.info(context, "当前有 $unusableCount 条不可用依据。即使勾选本人确认，派生状态仍会显示「待核实」，不会变成「已支持」。", PlanUiKit.WARN), bottomDp = 8)
        }
        if (selectedKeys.isEmpty()) {
            reviewed = false
            reviewedCheck.isChecked = false
            reviewedCheck.isEnabled = false
            reviewedCheck.alpha = 0.55f
        } else {
            reviewedCheck.isEnabled = true
            reviewedCheck.alpha = 1f
        }
    }
    refreshSelected()
    PlanUiKit.add(selectedSection, selectedContainer, bottomDp = 8)
    PlanUiKit.add(selectedSection, reviewedCheck, bottomDp = 8)
    PlanUiKit.add(root, selectedSection, bottomDp = 10)

    val candidateSection = PlanUiKit.section(context, "本地匹配候选", "仅按要求关键词给出候选，必须由你核对是否真实且由本人完成；未关联候选不会被写入。")
    val candidatePool = ArrayList<CareerEvidenceCandidate>()
    candidatePool.addAll(match.candidates.filter { it.key !in selectedKeys })
    if (candidatePool.isEmpty()) PlanUiKit.add(candidateSection, PlanUiKit.text(context, "暂无未选中的关键词候选，可从全部经历与成果中手工选择。", 14f, PlanUiKit.MUTED), bottomDp = 8)
    for (candidate in candidatePool) {
        val box = PlanUiKit.card(context, if (candidate.usable) null else PlanUiKit.WARN)
        PlanUiKit.add(box, PlanUiKit.text(context, "${candidate.kind} · ${PlanUiKit.short(candidate.title, 56)}", 14f, PlanUiKit.TEXT, true), bottomDp = 3)
        PlanUiKit.add(box, PlanUiKit.text(context, "${candidate.status} · ${candidate.key}", 12f, PlanUiKit.statusColor(candidate.status)), bottomDp = 4)
        if (candidate.reasons.isNotEmpty()) PlanUiKit.add(box, PlanUiKit.text(context, candidate.reasons.joinToString("；"), 13f, PlanUiKit.WARN), bottomDp = 6)
        PlanUiKit.add(box, PlanUiKit.checkbox(context, "关联此候选（保存前仍需本人确认）", false) { checked ->
            if (checked) {
                selectedKeys.add(candidate.key)
            } else {
                selectedKeys.remove(candidate.key)
            }
            reviewed = false
            reviewedCheck.isChecked = false
            refreshSelected()
        }, bottomDp = 0)
        PlanUiKit.add(candidateSection, box, bottomDp = 8)
    }
    PlanUiKit.add(
        candidateSection,
        PlanUiKit.button(context, "从全部当前经历 / 成果中选择") {
            val pool = careerEvidencePool(records, selectedKeys.toList())
            val labels = pool.map { careerEvidencePoolLabel(it, records) }
            val checked = BooleanArray(pool.size) { pool[it].key in selectedKeys }
            PlanUiKit.multiChoiceDialog(context, "选择岗位依据（仅经历原文或成果整理）", labels, checked) { chosenIndices ->
                val chosen = chosenIndices.map { pool[it].key }
                val merged = planMergeSelectedLinksPreserveOrder(selectedKeys.toList(), chosen)
                if (merged != selectedKeys.toList()) {
                    selectedKeys.clear()
                    selectedKeys.addAll(merged)
                    reviewed = false
                    reviewedCheck.isChecked = false
                    refreshSelected()
                }
            }
        },
        bottomDp = 8,
    )
    PlanUiKit.add(root, candidateSection, bottomDp = 10)

    PlanUiKit.add(
        root,
        PlanUiKit.button(context, "保存核对结果", primary = true) {
            try {
                val keys = selectedKeys.toList()
                var next = careerSetRequirementKeys(draft, reqIndex, keys)
                next = careerSetRequirementReviewed(next, reqIndex, reviewed && keys.isNotEmpty())
                val oldCheckKeys = careerJdDraftLinks(draft).toSet()
                val preservedLinks = record.links.filter { it !in oldCheckKeys }
                val links = (careerJdDraftLinks(next) + preservedLinks).distinct()
                val saveDraft = Draft("求职", careerFormatJobJdBody(next), record.whenText, "", links, record.key)
                careerCheckDraftOrThrow(saveDraft, host.records)
                host.saveDraft(saveDraft)
            } catch (error: IllegalArgumentException) {
                PlanUiKit.showError(banner, error.message ?: "核对结果不符合格式要求。")
                banner.requestFocus()
            } catch (error: Exception) {
                PlanUiKit.showError(banner, error.message ?: "保存未完成，请稍后重试。")
            }
        },
        bottomDp = 10,
    )
    PlanUiKit.add(root, PlanUiKit.button(context, "取消并返回岗位核对") { showCareerJdDetail(host, jdKey) }, bottomDp = 6)
    host.showPage("核对要求 #$reqIndex", root)
}

internal fun showCareerPickJdForResume(host: MainActivity) {
    val context = host
    val records = host.records.toList()
    val jds = StructuredRules.latestByUid(records).values.filter(::careerIsJobJdRecord).sortedByDescending { it.created }
    val root = PlanUiKit.screen(context)
    PlanUiKit.add(root, PlanUiKit.titleText(context, "从岗位匹配生成简历初稿", 24f))
    PlanUiKit.add(root, PlanUiKit.text(context, "只会在要求状态为「已支持」时带入已核对成果的本人草稿；其他要求正文留空并保留精确依据，所有条目仍需逐条核对确认。", 15f, PlanUiKit.MUTED), bottomDp = 12)
    if (jds.isEmpty()) {
        PlanUiKit.add(root, PlanUiKit.info(context, "还没有岗位 JD。先新建岗位 JD 并核对要求，再生成简历初稿。", PlanUiKit.WARN), bottomDp = 10)
        PlanUiKit.add(root, PlanUiKit.button(context, "新建岗位 JD", primary = true) { showCareerJdEditor(host) }, bottomDp = 8)
    }
    for (record in jds) {
        val parsed = careerParseJobJdBody(record.body) ?: continue
        val matches = careerMatchJobRequirements(records, parsed)
        val card = PlanUiKit.card(context)
        PlanUiKit.add(card, PlanUiKit.titleText(context, parsed.title, 17f), bottomDp = 4)
        PlanUiKit.add(card, PlanUiKit.text(context, "已支持 ${matches.count { it.status == "已支持" }} / ${matches.size} 条要求 · ${record.key}", 13f, PlanUiKit.MUTED), bottomDp = 8)
        PlanUiKit.add(card, PlanUiKit.button(context, "用此岗位生成简历初稿") {
            val seed = careerBuildResumeSeedFromMatch(record.key, parsed, host.records)
            showCareerResumeEditor(
                host,
                seed,
                notice = "已按岗位「${parsed.title}」当前匹配生成草稿：仅「已支持」要求带入成果草稿，其余正文留空并保留精确依据；所有条目默认未核对。",
            )
        }, bottomDp = 0)
        PlanUiKit.add(root, card, bottomDp = 10)
    }
    PlanUiKit.add(root, PlanUiKit.button(context, "返回求职工作台") { showCareer(host) }, bottomDp = 6)
    host.showPage("选择岗位生成简历", root)
}

internal fun careerShowAttachEvidenceToJd(host: MainActivity, evidenceKey: String) {
    val context = host
    val records = host.records.toList()
    val evidence = records.firstOrNull { it.key == evidenceKey }
    if (evidence == null) {
        PlanUiKit.toast(host, "未找到要关联的证据版本。")
        showCareer(host)
        return
    }
    val jds = StructuredRules.latestByUid(records).values.filter(::careerIsJobJdRecord).sortedByDescending { it.created }
    val root = PlanUiKit.screen(context)
    PlanUiKit.add(root, PlanUiKit.titleText(context, "选择岗位要求并关联成果", 24f), bottomDp = 8)
    PlanUiKit.add(root, PlanUiKit.info(context, "将关联成果：${PlanUiKit.short(careerRecordTitle(evidence), 64)} · $evidenceKey", PlanUiKit.MINT), bottomDp = 10)
    if (jds.isEmpty()) PlanUiKit.add(root, PlanUiKit.text(context, "还没有岗位 JD，请先新建并填写要求。", 15f, PlanUiKit.MUTED), bottomDp = 10)
    for (record in jds) {
        val parsed = careerParseJobJdBody(record.body) ?: continue
        val card = PlanUiKit.card(context)
        PlanUiKit.add(card, PlanUiKit.titleText(context, parsed.title, 17f), bottomDp = 6)
        PlanUiKit.add(card, PlanUiKit.button(context, "选择此岗位的要求") {
            val chooseRoot = PlanUiKit.screen(context)
            PlanUiKit.add(chooseRoot, PlanUiKit.titleText(context, "选择要求", 23f), bottomDp = 8)
            PlanUiKit.add(chooseRoot, PlanUiKit.text(context, parsed.title, 16f, PlanUiKit.TEXT, true), bottomDp = 10)
            parsed.requirements.forEachIndexed { index, requirement ->
                PlanUiKit.add(
                    chooseRoot,
                    PlanUiKit.button(context, "#${index + 1} ${PlanUiKit.short(requirement, 90)}") {
                        showCareerRequirementCheck(
                            host,
                            record.key,
                            index,
                            extraKeys = listOf(evidenceKey),
                            initialReviewedOverride = false,
                            notice = "已把成果 $evidenceKey 加入本条要求候选关联并重置本人确认；请核对后勾选确认并保存。",
                        )
                    },
                    bottomDp = 8,
                )
            }
            PlanUiKit.add(chooseRoot, PlanUiKit.button(context, "返回岗位列表") { careerShowAttachEvidenceToJd(host, evidenceKey) }, bottomDp = 6)
            host.showPage("选择要求", chooseRoot)
        }, bottomDp = 0)
        PlanUiKit.add(root, card, bottomDp = 10)
    }
    PlanUiKit.add(root, PlanUiKit.button(context, "返回成果详情") { showCareerAchievementDetail(host, evidenceKey) }, bottomDp = 6)
    host.showPage("关联到岗位要求", root)
}
