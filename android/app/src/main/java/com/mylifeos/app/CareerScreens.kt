package com.mylifeos.app

import android.view.ViewGroup

fun showCareer(host: MainActivity) {
    val context = host
    val records = host.records.toList()
    val latest = StructuredRules.latestByUid(records).values.sortedByDescending { it.created }
    val achievements = latest.filter(::careerIsAchievementRecord)
    val jds = latest.filter(::careerIsJobJdRecord)
    val resumes = latest.filter(::careerIsResumeRecord)
    val achievementViews = achievements.map { careerAnalyzeAchievement(records, it) }

    val root = PlanUiKit.screen(context)
    PlanUiKit.add(root, PlanUiKit.titleText(context, "求职与成果工作台", 25f))
    PlanUiKit.add(
        root,
        PlanUiKit.text(
            context,
            "主线：从真实经历整理成果 → 对照岗位要求核对依据 → 预览并确认简历文本。任何原始正文、私人备注、人物身份、内部编号或无依据数字都不会被自动放进导出文件。",
            15f,
            PlanUiKit.MUTED,
        ),
        bottomDp = 14,
    )
    PlanUiKit.add(
        root,
        PlanUiKit.info(
            context,
            "成果整理 ${achievements.size} 条（已核对 ${achievementViews.count { it.status == "已核对" && it.ready }}） · 岗位 JD ${jds.size} 份 · 简历草稿 ${resumes.size} 份",
            PlanUiKit.MINT,
        ),
        bottomDp = 12,
    )

    val achievementSection = PlanUiKit.section(context, "第一步 · 经历与成果整理", "本人行动与结果分开写；能力判断属于推断，原文修订后旧链接提示复核。")
    PlanUiKit.add(
        achievementSection,
        PlanUiKit.buttonGrid(
            context,
            listOf(
                "从经历组织成果" to { showCareerExperiencePicker(host) },
                "全部成果与核对" to { showCareerAchievements(host) },
                "新建成果整理" to { showCareerAchievementEditor(host) },
            ),
        ),
        bottomDp = 10,
    )
    if (achievements.isEmpty()) {
        PlanUiKit.add(achievementSection, PlanUiKit.text(context, "还没有成果整理。选择一条工作经历，写下你本人采取的行动与真实结果即可开始。", 14f, PlanUiKit.MUTED), bottomDp = 8)
    } else {
        achievements.take(4).forEach { record ->
            val view = careerAnalyzeAchievement(records, record)
            val card = PlanUiKit.card(context, if (view.status == "已核对") PlanUiKit.MINT else PlanUiKit.WARN)
            PlanUiKit.add(card, PlanUiKit.text(context, PlanUiKit.short(view.draft.ifEmpty { view.status }, 64), 15f, PlanUiKit.TEXT, true), bottomDp = 6)
            PlanUiKit.add(card, PlanUiKit.text(context, "${view.status} · ${record.key}", 13f, PlanUiKit.statusColor(view.status)), bottomDp = 8)
            PlanUiKit.add(
                card,
                PlanUiKit.buttonGrid(
                    context,
                    listOf(
                        "详情与证据" to { showCareerAchievementDetail(host, record.key) },
                        "修订" to { showCareerAchievementEditor(host, record) },
                    ),
                ),
                bottomDp = 0,
            )
            PlanUiKit.add(achievementSection, card, bottomDp = 8)
        }
    }
    PlanUiKit.add(root, achievementSection, bottomDp = 10)

    val jdSection = PlanUiKit.section(context, "第二步 · 岗位要求与依据核对", "「已支持」要求已确认且依据全部当前有效；旧版、未核对或数字问题一律降为待核实。")
    PlanUiKit.add(
        jdSection,
        PlanUiKit.buttonGrid(
            context,
            listOf(
                "岗位 JD 列表与核对" to { showCareerJdList(host) },
                "新建岗位 JD" to { showCareerJdEditor(host) },
            ),
        ),
        bottomDp = 10,
    )
    jds.take(3).forEach { record ->
        val parsed = careerParseJobJdBody(record.body)
        val card = PlanUiKit.card(context)
        PlanUiKit.add(card, PlanUiKit.titleText(context, parsed?.title ?: "岗位 JD（格式待修复）", 16f), bottomDp = 4)
        if (parsed != null) {
            val matches = careerMatchJobRequirements(records, parsed)
            PlanUiKit.add(card, PlanUiKit.text(context, "要求 ${matches.size} 条 · 已支持 ${matches.count { it.status == "已支持" }} · 待核实 ${matches.count { it.status == "待核实" }} · 缺少证据 ${matches.count { it.status == "缺少证据" }}", 13f, PlanUiKit.MUTED), bottomDp = 8)
        }
        PlanUiKit.add(card, PlanUiKit.button(context, if (parsed != null) "进入核对" else "修复格式") {
            if (parsed != null) showCareerJdDetail(host, record.key) else showCareerJdEditor(host, record)
        }, bottomDp = 0)
        PlanUiKit.add(jdSection, card, bottomDp = 8)
    }
    PlanUiKit.add(root, jdSection, bottomDp = 10)

    val resumeSection = PlanUiKit.section(context, "第三步 · 简历草稿预览与导出", "只有预览通过的条目会进入导出文本；导出前需核对预览并单独确认隐私，再走系统另存。")
    PlanUiKit.add(
        resumeSection,
        PlanUiKit.buttonGrid(
            context,
            listOf(
                "简历草稿与预览" to { showCareerResumeList(host) },
                "新建简历草稿" to { showCareerResumeEditor(host, CareerResumeDraft(title = "个人简历", items = listOf(CareerResumeItem()))) },
                "从岗位生成简历初稿" to { showCareerPickJdForResume(host) },
            ),
        ),
        bottomDp = 10,
    )
    resumes.take(3).forEach { record ->
        val parsed = careerParseResumeBody(record.body)
        val card = PlanUiKit.card(context, if (parsed == null) PlanUiKit.WARN else null)
        PlanUiKit.add(card, PlanUiKit.text(context, parsed?.title ?: "简历草稿（格式无效，不可导出）", 15f, PlanUiKit.TEXT, true), bottomDp = 4)
        if (parsed != null) {
            val preview = careerPreviewResume(records, parsed)
            PlanUiKit.add(card, PlanUiKit.text(context, "条目 ${preview.itemCount} · 可导出 ${preview.exportableCount} · 拒绝 ${preview.excludedCount}", 13f, PlanUiKit.MUTED), bottomDp = 8)
            PlanUiKit.add(
                card,
                PlanUiKit.buttonGrid(
                    context,
                    listOf(
                        "预览与确认导出" to { showCareerResumePreview(host, parsed, record.key, record.whenText) },
                        "编辑草稿" to { showCareerResumeEditor(host, parsed, record, record.whenText) },
                    ),
                ),
                bottomDp = 0,
            )
        } else {
            PlanUiKit.add(card, PlanUiKit.button(context, "查看并修复") { showCareerResumeEditor(host, null, record, record.whenText) }, bottomDp = 0)
        }
        PlanUiKit.add(resumeSection, card, bottomDp = 8)
    }
    PlanUiKit.add(root, resumeSection, bottomDp = 8)

    host.showPage("求职", root)
}

private fun showCareerExperiencePicker(host: MainActivity) {
    val context = host
    val records = host.records.toList()
    val experiences = StructuredRules.latestByUid(records).values.filter { it.kind == "经历" }.sortedByDescending { it.created }
    val root = PlanUiKit.screen(context)
    PlanUiKit.add(root, PlanUiKit.titleText(context, "从经历组织成果", 24f))
    PlanUiKit.add(root, PlanUiKit.text(context, "原文只作为内部证据查看，不会直接复制到对外简历。请选择你要整理的经历版本。", 15f, PlanUiKit.MUTED), bottomDp = 12)
    if (experiences.isEmpty()) {
        PlanUiKit.add(root, PlanUiKit.info(context, "档案里还没有「经历」记录。可以先回首页记录一段真实经历，再回来整理成果。", PlanUiKit.WARN), bottomDp = 12)
    }
    for (record in experiences) {
        val card = PlanUiKit.card(context)
        PlanUiKit.add(card, PlanUiKit.text(context, PlanUiKit.short(record.body, 240), 15f, PlanUiKit.TEXT, selectable = true), bottomDp = 5)
        PlanUiKit.add(card, PlanUiKit.text(context, "以上为经历原文预览，仅内部核对使用，不会直接进入简历导出。", 12f, PlanUiKit.MUTED), bottomDp = 5)
        val time = if (record.whenText.isNotEmpty()) " · 时间：${record.whenText}" else ""
        PlanUiKit.add(card, PlanUiKit.text(context, "${record.key}$time", 12f, PlanUiKit.MUTED), bottomDp = 8)
        PlanUiKit.add(
            card,
            PlanUiKit.buttonGrid(
                context,
                listOf(
                    "整理为成果" to { showCareerAchievementEditor(host, initialLinks = listOf(record.key)) },
                    "查看原文" to { host.showRecord(record.key) },
                ),
            ),
            bottomDp = 0,
        )
        PlanUiKit.add(root, card, bottomDp = 10)
    }
    PlanUiKit.add(root, PlanUiKit.button(context, "不预选经历，直接新建成果") { showCareerAchievementEditor(host) }, bottomDp = 8)
    PlanUiKit.add(root, PlanUiKit.button(context, "返回求职工作台") { showCareer(host) }, bottomDp = 6)
    host.showPage("从经历组织成果", root)
}

private fun showCareerAchievements(host: MainActivity) {
    val context = host
    val records = host.records.toList()
    val latest = StructuredRules.latestByUid(records).values.filter(::careerIsAchievementRecord).sortedByDescending { it.created }
    val root = PlanUiKit.screen(context)
    PlanUiKit.add(root, PlanUiKit.titleText(context, "成果整理与核对", 24f))
    PlanUiKit.add(root, PlanUiKit.text(context, "状态实时按当前档案派生：原文出新版、判断撤回、数字未见于有效原文或缺少本人行动/结果时，不能作为已核对成果。", 15f, PlanUiKit.MUTED), bottomDp = 10)
    PlanUiKit.add(root, PlanUiKit.button(context, "新建成果整理", primary = true) { showCareerAchievementEditor(host) }, bottomDp = 12)
    if (latest.isEmpty()) PlanUiKit.add(root, PlanUiKit.text(context, "暂无成果整理记录。", 15f, PlanUiKit.MUTED), bottomDp = 10)
    for (record in latest) {
        val view = careerAnalyzeAchievement(records, record)
        val card = PlanUiKit.card(context, if (view.status == "已核对") PlanUiKit.MINT else PlanUiKit.WARN)
        PlanUiKit.add(card, PlanUiKit.pill(context, view.status), bottomDp = 6)
        PlanUiKit.add(card, PlanUiKit.text(context, PlanUiKit.short(view.draft.ifEmpty { record.body }, 110), 16f, PlanUiKit.TEXT, true), bottomDp = 6)
        PlanUiKit.add(card, PlanUiKit.text(context, "依据 ${record.links.size} 条 · 待处理阻断项 ${view.blockingCount} · ${record.key}", 13f, PlanUiKit.MUTED), bottomDp = 8)
        PlanUiKit.add(
            card,
            PlanUiKit.buttonGrid(
                context,
                listOf(
                    "查看证据与问题" to { showCareerAchievementDetail(host, record.key) },
                    "修订成果" to { showCareerAchievementEditor(host, record) },
                ),
            ),
            bottomDp = 0,
        )
        PlanUiKit.add(root, card, bottomDp = 10)
    }
    PlanUiKit.add(root, PlanUiKit.button(context, "返回求职工作台") { showCareer(host) }, bottomDp = 6)
    host.showPage("成果整理", root)
}

internal fun showCareerAchievementDetail(host: MainActivity, key: String) {
    val record = host.records.firstOrNull { it.key == key }
    if (record == null) {
        PlanUiKit.toast(host, "未找到成果版本 $key。")
        showCareerAchievements(host)
        return
    }
    val context = host
    val view = careerAnalyzeAchievement(host.records, record)
    val root = PlanUiKit.screen(context)
    PlanUiKit.add(root, PlanUiKit.titleText(context, "成果详情与证据核对", 24f), bottomDp = 8)
    PlanUiKit.add(root, PlanUiKit.pill(context, view.status), bottomDp = 8)

    val card = PlanUiKit.card(context, if (view.status == "已核对") PlanUiKit.MINT else PlanUiKit.WARN)
    if (view.status == "格式无效") {
        PlanUiKit.add(card, PlanUiKit.info(context, "格式无效：下方原件只供查看，修订后另存新版本才能进入核对。", PlanUiKit.WARN), bottomDp = 8)
        PlanUiKit.add(card, PlanUiKit.text(context, record.body, 15f, PlanUiKit.TEXT, selectable = true), bottomDp = 8)
    } else {
        PlanUiKit.add(card, PlanUiKit.text(context, "个人行动：${view.action.ifEmpty { "（未填写）" }}", 15f, PlanUiKit.TEXT, selectable = true), bottomDp = 8)
        PlanUiKit.add(card, PlanUiKit.text(context, "结果：${view.result.ifEmpty { "（未填写）" }}", 15f, PlanUiKit.TEXT, selectable = true), bottomDp = 8)
        PlanUiKit.add(card, PlanUiKit.text(context, "量化依据：${view.quant.ifEmpty { "（未填写）" }}（${view.quantOrigin}）", 14f, PlanUiKit.TEXT, selectable = true), bottomDp = 8)
        PlanUiKit.add(card, PlanUiKit.text(context, "能力判断：${view.capability.ifEmpty { "（未填写）" }} · ${view.capabilityStatus}", 14f, PlanUiKit.TEXT, selectable = true), bottomDp = 8)
        PlanUiKit.add(card, PlanUiKit.text(context, "本人填写草稿（仅行动与结果）：${view.draft.ifEmpty { "（空）" }}", 14f, PlanUiKit.MINT, true, selectable = true), bottomDp = 6)
    }
    PlanUiKit.add(card, PlanUiKit.text(context, "${record.key} · 关联 ${record.links.size} 条", 13f, PlanUiKit.MUTED), bottomDp = 0)
    PlanUiKit.add(root, card, bottomDp = 12)

    val questionSection = PlanUiKit.section(context, "核对问题与提示", "阻断项为 0 且证据当前有效时状态才是「已核对」；提示项提醒区分推断，不单独阻断。")
    if (view.questions.isEmpty()) PlanUiKit.add(questionSection, PlanUiKit.text(context, "暂无核对问题。", 15f, PlanUiKit.MINT), bottomDp = 8)
    for (question in view.questions) {
        PlanUiKit.add(questionSection, PlanUiKit.info(context, if (question.blocking) "【阻断】${question.text}" else "【提示】${question.text}", if (question.blocking) PlanUiKit.WARN else PlanUiKit.MUTED), bottomDp = 8)
    }
    PlanUiKit.add(root, questionSection, bottomDp = 8)

    val evidenceSection = PlanUiKit.section(context, "精确依据复核", "点击只读查看所引版本；旧版不会被悄悄替换。")
    if (view.evidence.isEmpty()) PlanUiKit.add(evidenceSection, PlanUiKit.text(context, "尚未关联任何证据。", 14f, PlanUiKit.MUTED), bottomDp = 8)
    for (ev in view.evidence) {
        val box = PlanUiKit.card(context, if (ev.usable || ev.confirmed) PlanUiKit.MINT else PlanUiKit.WARN)
        PlanUiKit.add(box, PlanUiKit.text(context, "${ev.status} · ${ev.key}", 14f, if (ev.usable || ev.confirmed) PlanUiKit.MINT else PlanUiKit.WARN, true), bottomDp = 4)
        if (ev.note.isNotEmpty()) PlanUiKit.add(box, PlanUiKit.text(context, ev.note, 13f, PlanUiKit.TEXT), bottomDp = 6)
        val buttons = arrayListOf<Pair<String, () -> Unit>>()
        if (ev.exists) buttons.add("查看该精确版本" to { host.showRecord(ev.key) })
        if (ev.latestKey.isNotEmpty() && ev.latestKey != ev.key) buttons.add("查看最新版" to { host.showRecord(ev.latestKey) })
        if (buttons.isNotEmpty()) PlanUiKit.add(box, PlanUiKit.buttonGrid(context, buttons), bottomDp = 0)
        PlanUiKit.add(evidenceSection, box, bottomDp = 10)
    }
    PlanUiKit.add(root, evidenceSection, bottomDp = 10)

    val actions = arrayListOf<Pair<String, () -> Unit>>(
        "修订成果" to { showCareerAchievementEditor(host, record) },
        "去岗位要求关联此成果" to { careerShowAttachEvidenceToJd(host, record.key) },
        "查看档案原件" to { host.showRecord(record.key) },
        "返回成果列表" to { showCareerAchievements(host) },
    )
    PlanUiKit.add(root, PlanUiKit.buttonGrid(context, actions), bottomDp = 8)
    host.showPage("成果详情", root)
}

private fun showCareerAchievementEditor(
    host: MainActivity,
    record: ArchiveRecord? = null,
    initialDraft: CareerAchievementDraft? = null,
    initialLinks: List<String> = emptyList(),
) {
    val context = host
    val parsed = record?.let { careerParseAchievementBody(it.body) } ?: initialDraft ?: CareerAchievementDraft("", "")
    var selectedLinks: List<String> = if (record != null) record.links.toList() else initialLinks.toList()
    val root = PlanUiKit.screen(context)
    PlanUiKit.add(root, PlanUiKit.titleText(context, if (record != null) "修订成果整理" else "新建成果整理", 24f), bottomDp = 8)
    PlanUiKit.add(
        root,
        PlanUiKit.info(
            context,
            if (record != null) "以 ${record.key} 为基准追加新版本；只有本人修订并保存后引用才会改变。" else "只写你本人真实做过的行动与结果；量化依据中原文没有的数字不能通过核对。",
            PlanUiKit.MINT,
        ),
        bottomDp = 10,
    )
    if (record != null && careerParseAchievementBody(record.body) == null) {
        PlanUiKit.add(root, PlanUiKit.info(context, "旧成果首行标记相同但正文格式无效，请重新填好四项并保存为新版本；原件保持不变。", PlanUiKit.WARN), bottomDp = 10)
    }

    val banner = PlanUiKit.errorBanner(context)
    PlanUiKit.add(root, banner, bottomDp = 8)
    val fields = PlanUiKit.card(context)
    val actionEdit = PlanUiKit.labeledInput(fields, "个人行动（本人具体做了什么，单行，可空）", parsed.action, "如：整理交付检查清单并在团队内推动试用")
    val resultEdit = PlanUiKit.labeledInput(fields, "结果（实际结果，单行，可空）", parsed.result, "如：两组采用了清单（数字须能在所引原文中找到）")
    val quantEdit = PlanUiKit.labeledInput(fields, "量化依据（可空单行；系统不生成数字）", parsed.quant, "只填写原文有据的数字与单位")
    val capEdit = PlanUiKit.labeledInput(fields, "能力判断（推断，可空单行）", parsed.capability, "未与已确认判断一致时会标为待确认推断")
    val whenEdit = PlanUiKit.labeledInput(fields, "发生时间（可空单行）", record?.whenText.orEmpty(), "如 2026 年 10 月")
    PlanUiKit.add(root, fields, bottomDp = 12)

    val linkSection = PlanUiKit.section(context, "关联原文与判断（精确版本）", "至少需要一条当前有效的「经历」作为事实依据；「判断」可辅助核对能力推断。")
    val linksLabel = PlanUiKit.text(context, "", 14f, PlanUiKit.MUTED)
    PlanUiKit.add(linkSection, linksLabel, bottomDp = 8)
    fun refreshLinksLabel() {
        linksLabel.text = if (selectedLinks.isEmpty()) "尚未选择关联。" else selectedLinks.joinToString("\n") { key ->
            val target = host.records.firstOrNull { it.key == key }
            "· ${target?.kind ?: "缺失"} · ${target?.key ?: key} · ${PlanUiKit.short(target?.body.orEmpty(), 36)}"
        }
    }
    refreshLinksLabel()
    PlanUiKit.add(
        linkSection,
        PlanUiKit.button(context, "选择 / 调整关联版本（当前 ${selectedLinks.size} 条）") {
            val byKey = host.records.associateBy { it.key }
            val pool = ArrayList<ArchiveRecord>()
            val seen = HashSet<String>()
            for (key in selectedLinks) {
                byKey[key]?.let { if (seen.add(it.key)) pool.add(it) }
            }
            val candidates = StructuredRules.latestByUid(host.records).values
                .filter { it.kind == "经历" || it.kind == "判断" }
                .sortedWith(compareBy<ArchiveRecord> { if (it.kind == "经历") 0 else 1 }.thenByDescending { it.created })
            for (candidate in candidates) if (seen.add(candidate.key)) pool.add(candidate)
            val labels = pool.map { candidate -> "${candidate.kind} · ${PlanUiKit.short(careerRecordTitle(candidate), 42)} · ${candidate.key}" }
            val checked = BooleanArray(pool.size) { pool[it].key in selectedLinks }
            PlanUiKit.multiChoiceDialog(context, "选择关联的证据与判断", labels, checked) { selected ->
                val chosen = selected.map { pool[it].key }
                selectedLinks = planMergeSelectedLinksPreserveOrder(selectedLinks, chosen)
                refreshLinksLabel()
            }
        },
        bottomDp = 8,
    )
    PlanUiKit.add(root, linkSection, bottomDp = 10)

    val previewSection = PlanUiKit.section(context, "本地预核对（不写入档案）")
    val previewContainer = PlanUiKit.section(context, "")
    PlanUiKit.add(previewSection, previewContainer, bottomDp = 8)
    PlanUiKit.add(
        previewSection,
        PlanUiKit.button(context, "立即预核对当前填写内容") {
            try {
                val draftItem = CareerAchievementDraft(actionEdit.text.toString(), resultEdit.text.toString(), quantEdit.text.toString(), capEdit.text.toString())
                val body = careerFormatAchievementBody(draftItem)
                val draft = Draft("项目", body, whenEdit.text.toString(), "", selectedLinks, record?.key)
                careerCheckDraftOrThrow(draft, host.records)
                val synthetic = ArchiveRecord(
                    uid = record?.uid ?: "0000000000000000",
                    version = (record?.version ?: 0L) + 1L,
                    kind = "项目",
                    created = record?.created.orEmpty(),
                    whenText = whenEdit.text.toString(),
                    state = "",
                    links = selectedLinks,
                    body = body,
                )
                val view = careerAnalyzeAchievement(host.records, synthetic)
                previewContainer.removeAllViews()
                PlanUiKit.add(previewContainer, PlanUiKit.info(context, "预核对状态：${view.status}（阻断项 ${view.blockingCount}） · ${view.capabilityStatus}", if (view.status == "已核对") PlanUiKit.MINT else PlanUiKit.WARN), bottomDp = 8)
                view.questions.forEach { q ->
                    PlanUiKit.add(previewContainer, PlanUiKit.text(context, "${if (q.blocking) "【阻断】" else "【提示】"}${q.text}", 13f, if (q.blocking) PlanUiKit.WARN else PlanUiKit.MUTED), bottomDp = 6)
                }
                PlanUiKit.showError(banner, null)
            } catch (error: IllegalArgumentException) {
                previewContainer.removeAllViews()
                PlanUiKit.showError(banner, error.message ?: "当前填写尚不能通过校验。")
            }
        },
        bottomDp = 8,
    )
    PlanUiKit.add(root, previewSection, bottomDp = 10)

    PlanUiKit.add(
        root,
        PlanUiKit.button(context, "保存成果新版本", primary = true) {
            try {
                val body = careerFormatAchievementBody(
                    CareerAchievementDraft(actionEdit.text.toString(), resultEdit.text.toString(), quantEdit.text.toString(), capEdit.text.toString())
                )
                val draft = Draft("项目", body, whenEdit.text.toString(), "", selectedLinks, record?.key)
                careerCheckDraftOrThrow(draft, host.records)
                host.saveDraft(draft)
            } catch (error: IllegalArgumentException) {
                PlanUiKit.showError(banner, error.message ?: "成果格式或关联不符合要求。")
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
            if (record != null) showCareerAchievementDetail(host, record.key) else showCareer(host)
        },
        bottomDp = 6,
    )
    host.showPage(if (record != null) "修订成果" else "新建成果", root)
}
