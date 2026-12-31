package com.mylifeos.app

import android.text.Editable
import android.text.TextWatcher
import android.widget.CheckBox
import android.widget.EditText
import android.widget.TextView

private class CareerResumeItemEditor(
    val requirement: EditText,
    val text: EditText,
    val note: EditText,
    val confirmed: CheckBox,
)

internal fun showCareerResumeList(host: MainActivity) {
    val context = host
    val records = host.records.toList()
    val latest = StructuredRules.latestByUid(records).values.filter(::careerIsResumeRecord).sortedByDescending { it.created }
    val root = PlanUiKit.screen(context)
    PlanUiKit.add(root, PlanUiKit.titleText(context, "简历草稿与预览导出", 24f))
    PlanUiKit.add(root, PlanUiKit.text(context, "简历草稿只保存结构化字段；预览与导出共用同一计算。被拒条目不会混入导出文本，导出前还必须核对实际预览并单独确认隐私。", 15f, PlanUiKit.MUTED), bottomDp = 10)
    PlanUiKit.add(
        root,
        PlanUiKit.buttonGrid(
            context,
            listOf(
                "新建简历草稿" to { showCareerResumeEditor(host, CareerResumeDraft(title = "个人简历", items = listOf(CareerResumeItem()))) },
                "从岗位匹配生成初稿" to { showCareerPickJdForResume(host) },
            ),
        ),
        bottomDp = 12,
    )
    if (latest.isEmpty()) PlanUiKit.add(root, PlanUiKit.text(context, "还没有简历草稿。", 15f, PlanUiKit.MUTED), bottomDp = 10)
    for (record in latest) {
        val parsed = careerParseResumeBody(record.body)
        val card = PlanUiKit.card(context, if (parsed == null) PlanUiKit.WARN else null)
        if (parsed == null) {
            PlanUiKit.add(card, PlanUiKit.text(context, "简历草稿（格式无效，不可导出）", 16f, PlanUiKit.WARN, true), bottomDp = 5)
            PlanUiKit.add(card, PlanUiKit.text(context, record.key, 12f, PlanUiKit.MUTED), bottomDp = 8)
            PlanUiKit.add(
                card,
                PlanUiKit.buttonGrid(
                    context,
                    listOf(
                        "查看并修复" to { showCareerResumeEditor(host, null, record, record.whenText) },
                        "查看档案原件" to { host.showRecord(record.key) },
                    ),
                ),
                bottomDp = 0,
            )
        } else {
            val preview = careerPreviewResume(records, parsed)
            PlanUiKit.add(card, PlanUiKit.titleText(context, parsed.title, 17f), bottomDp = 4)
            if (parsed.targetTitle.isNotEmpty()) PlanUiKit.add(card, PlanUiKit.text(context, "目标岗位：${parsed.targetTitle}", 14f, PlanUiKit.MUTED), bottomDp = 4)
            PlanUiKit.add(
                card,
                PlanUiKit.text(
                    context,
                    "共 ${preview.itemCount} 条 · 可导出 ${preview.exportableCount} 条 · 拒绝 ${preview.excludedCount} 条 · ${if (preview.ready) "预览可导出" else "当前不可导出"}",
                    14f,
                    if (preview.ready) PlanUiKit.MINT else PlanUiKit.WARN,
                    true,
                ),
                bottomDp = 4,
            )
            PlanUiKit.add(card, PlanUiKit.text(context, "${record.key} · 来源岗位：${parsed.sourceKey.ifEmpty { "未指定" }}", 12f, PlanUiKit.MUTED), bottomDp = 8)
            PlanUiKit.add(
                card,
                PlanUiKit.buttonGrid(
                    context,
                    listOf(
                        "预览与确认导出" to { showCareerResumePreview(host, parsed, record.key, record.whenText) },
                        "编辑草稿" to { showCareerResumeEditor(host, parsed, record, record.whenText) },
                        "查看档案原件" to { host.showRecord(record.key) },
                    ),
                ),
                bottomDp = 0,
            )
        }
        PlanUiKit.add(root, card, bottomDp = 10)
    }
    PlanUiKit.add(root, PlanUiKit.button(context, "返回求职工作台") { showCareer(host) }, bottomDp = 6)
    host.showPage("简历草稿", root)
}

internal fun showCareerResumeEditor(
    host: MainActivity,
    draft: CareerResumeDraft? = null,
    record: ArchiveRecord? = null,
    recordWhenText: String = "",
    notice: String = "",
) {
    val context = host
    val records = host.records.toList()
    val baseWhen = record?.whenText ?: recordWhenText
    val invalidExisting = record != null && draft == null
    val fallbackTitle = record?.body?.let { body ->
        StructuredRules.normalizeNewlines(body).split("\n")
            .firstOrNull { it.startsWith("- 简历标题：") }
            ?.substringAfter("- 简历标题：", "")?.let(StructuredRules::unicodeTrim)?.takeIf { it.isNotEmpty() }
    } ?: "个人简历（修复）"
    var currentDraft = draft ?: if (record != null) {
        CareerResumeDraft(title = fallbackTitle, items = listOf(CareerResumeItem()))
    } else {
        CareerResumeDraft(title = "个人简历", items = listOf(CareerResumeItem()))
    }
    if (currentDraft.items.isEmpty()) currentDraft = currentDraft.copy(items = listOf(CareerResumeItem()))
    var sourceKey = currentDraft.sourceKey
    val sourceRecords = StructuredRules.latestByUid(records).values.filter { it.kind == "求职" }.sortedByDescending { it.created }

    val root = PlanUiKit.screen(context)
    PlanUiKit.add(root, PlanUiKit.titleText(context, if (record != null) "修订 / 修复简历草稿" else "新建简历草稿", 24f), bottomDp = 8)
    if (invalidExisting) {
        PlanUiKit.add(root, PlanUiKit.info(context, "旧草稿首行相同但格式无效：正文仍可阅读，但不能导出。请在下方重建规范字段后另存新版本，原文件保持不变。", PlanUiKit.WARN), bottomDp = 10)
    }
    val noticeValue = notice.ifEmpty {
        if (record != null) "以 ${record.key} 为基准追加新版本。导出只包含标题与通过全部核对的条目，不包含要求提示、私人备注、来源岗位、关联编号或原文。"
        else "所有条目默认未核对；修改对外正文或依据后会自动重置「已核对」，请重新逐条确认。"
    }
    PlanUiKit.add(root, PlanUiKit.info(context, noticeValue, PlanUiKit.MINT), bottomDp = 10)
    val banner = PlanUiKit.errorBanner(context)
    PlanUiKit.add(root, banner, bottomDp = 8)

    lateinit var readDraft: () -> CareerResumeDraft
    val editors = ArrayList<CareerResumeItemEditor>()
    val headerCard = PlanUiKit.card(context)
    val titleEdit = PlanUiKit.labeledInput(headerCard, "简历标题（对外，非空单行）", currentDraft.title, "如：张明 · 流程改进简历")
    val targetEdit = PlanUiKit.labeledInput(headerCard, "目标岗位（可空单行，不自动导出）", currentDraft.targetTitle, "可选")
    val sourceLabel = PlanUiKit.text(context, "", 13f, PlanUiKit.MUTED)
    fun refreshSourceLabel() {
        val sourceRecord = records.firstOrNull { it.key == sourceKey }
        sourceLabel.text = "来源岗位（仅内部追溯，不导出）：${if (sourceKey.isEmpty()) "未指定" else sourceRecord?.let { "${careerRecordTitle(it)} · $it.key" } ?: sourceKey}"
    }
    refreshSourceLabel()
    PlanUiKit.add(headerCard, sourceLabel, topDp = 6, bottomDp = 6)
    PlanUiKit.add(
        headerCard,
        PlanUiKit.button(context, "选择来源岗位（可选）") {
            val labels = listOf("不指定来源岗位") + sourceRecords.map { record ->
                val title = careerParseJobJdBody(record.body)?.title
                    ?: careerParseResumeBody(record.body)?.title
                    ?: careerRecordTitle(record)
                "求职 · ${PlanUiKit.short(title, 36)} · ${record.key}"
            }
            PlanUiKit.choiceDialog(context, "选择来源岗位（仅内部追溯）", labels) { selected ->
                val oldSource = sourceKey
                sourceKey = if (selected == 0) "" else sourceRecords[selected - 1].key
                if (sourceKey != oldSource) {
                    val chosen = sourceRecords.getOrNull(selected - 1)
                    val jdTitle = chosen?.let { careerParseJobJdBody(it.body)?.title }
                    if (targetEdit.text.isNullOrBlank() && jdTitle != null) targetEdit.setText(jdTitle)
                }
                refreshSourceLabel()
            }
        },
        bottomDp = 0,
    )
    PlanUiKit.add(root, headerCard, bottomDp = 12)

    val itemsSection = PlanUiKit.section(context, "简历条目", "要求提示与私人备注只留在档案内部；对外条目正文中不得出现人物身份、内部编号、路径或未见于当前有效原文的数字。")
    for ((index, item) in currentDraft.items.withIndex()) {
        val itemCard = PlanUiKit.card(context)
        PlanUiKit.add(itemCard, PlanUiKit.titleText(context, "条目 ${index + 1}", 16f), bottomDp = 4)
        val reqEdit = PlanUiKit.labeledInput(itemCard, "对应岗位要求（内部提示，不导出）", item.requirement, "可选")
        val textEdit = PlanUiKit.labeledInput(itemCard, "条目正文（对外，草稿阶段可空，单行）", item.text, "只写当前有效原文有依据的行动与结果，不估算数字")
        val noteEdit = PlanUiKit.labeledInput(itemCard, "私人备注（仅内部保存，绝不导出）", item.note, "面试补充、内部提醒等")
        val confirmBox = PlanUiKit.checkbox(context, "本人已核对：正文、数字与依据一致，且不含隐私", item.confirmed)
        val linksLabel = PlanUiKit.text(context, "", 12f, PlanUiKit.MUTED)
        fun refreshLinksLabel() {
            val model = currentDraft.items.getOrNull(index) ?: item
            linksLabel.text = if (model.links.isEmpty()) {
                "尚未关联依据（未关联的条目会被拒绝导出）"
            } else {
                "精确依据（内部追溯，不导出）：\n" + model.links.joinToString("\n") { key ->
                    val ev = careerResolveJobEvidence(records, key)
                    "· ${ev.status} · ${PlanUiKit.short(ev.label.ifEmpty { key }, 38)} · $key"
                }
            }
        }
        refreshLinksLabel()
        val editor = CareerResumeItemEditor(reqEdit, textEdit, noteEdit, confirmBox)
        editors.add(editor)
        textEdit.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                if (confirmBox.isChecked) {
                    confirmBox.isChecked = false
                    refreshLinksLabel()
                }
            }
        })
        PlanUiKit.add(itemCard, confirmBox, topDp = 4, bottomDp = 6)
        PlanUiKit.add(itemCard, linksLabel, bottomDp = 8)
        PlanUiKit.add(
            itemCard,
            PlanUiKit.buttonGrid(
                context,
                listOf(
                    "选择 / 调整依据" to {
                        val base = readDraft()
                        val itemModel = base.items[index]
                        val pool = careerEvidencePool(records, itemModel.links)
                        val labels = pool.map { careerEvidencePoolLabel(it, records) }
                        val checked = BooleanArray(pool.size) { pool[it].key in itemModel.links }
                        PlanUiKit.multiChoiceDialog(context, "选择条目依据（经历或成果整理）", labels, checked) { selected ->
                            val chosen = selected.map { pool[it].key }
                            val merged = planMergeSelectedLinksPreserveOrder(itemModel.links, chosen)
                            if (merged != itemModel.links) {
                                currentDraft = base.copy(items = base.items.mapIndexed { i, value ->
                                    if (i == index) value.copy(links = merged, confirmed = false) else value
                                })
                                confirmBox.isChecked = false
                                refreshLinksLabel()
                            }
                        }
                    },
                    "上移" to {
                        if (index > 0) {
                            val base = readDraft()
                            val list = base.items.toMutableList()
                            val swap = list[index - 1]
                            list[index - 1] = list[index]
                            list[index] = swap
                            currentDraft = base.copy(items = list)
                            showCareerResumeEditor(host, currentDraft, record, baseWhen, notice)
                        }
                    },
                    "下移" to {
                        if (index + 1 < currentDraft.items.size) {
                            val base = readDraft()
                            val list = base.items.toMutableList()
                            val swap = list[index + 1]
                            list[index + 1] = list[index]
                            list[index] = swap
                            currentDraft = base.copy(items = list)
                            showCareerResumeEditor(host, currentDraft, record, baseWhen, notice)
                        }
                    },
                    "删除" to {
                        if (currentDraft.items.size <= 1) {
                            PlanUiKit.toast(context, "草稿至少保留一条（可清空正文）。")
                        } else {
                            val base = readDraft()
                            currentDraft = base.copy(items = base.items.filterIndexed { i, _ -> i != index })
                            showCareerResumeEditor(host, currentDraft, record, baseWhen, notice)
                        }
                    },
                ),
            ),
            bottomDp = 0,
        )
        PlanUiKit.add(itemsSection, itemCard, bottomDp = 10)
    }
    PlanUiKit.add(
        itemsSection,
        PlanUiKit.button(context, "添加条目（最多 128 条）") {
            if (currentDraft.items.size >= MAX_RESUME_ITEMS) {
                PlanUiKit.toast(context, "最多 128 条简历条目。")
            } else {
                currentDraft = readDraft().copy(items = readDraft().items + CareerResumeItem())
                showCareerResumeEditor(host, currentDraft, record, baseWhen, notice)
            }
        },
        bottomDp = 8,
    )
    PlanUiKit.add(root, itemsSection, bottomDp = 8)

    readDraft = {
        currentDraft.copy(
            title = titleEdit.text?.toString() ?: currentDraft.title,
            targetTitle = targetEdit.text?.toString() ?: currentDraft.targetTitle,
            sourceKey = sourceKey,
            items = currentDraft.items.mapIndexed { i, item ->
                val editor = editors.getOrNull(i)
                if (editor == null) item else item.copy(
                    requirement = editor.requirement.text?.toString() ?: item.requirement,
                    text = editor.text.text?.toString() ?: item.text,
                    note = editor.note.text?.toString() ?: item.note,
                    confirmed = editor.confirmed.isChecked,
                )
            },
        )
    }

    PlanUiKit.add(
        root,
        PlanUiKit.button(context, "保存简历草稿（不导出）", primary = true) {
            try {
                val candidate = readDraft()
                val body = careerFormatResumeBody(candidate)
                val links = careerResumeLinks(candidate)
                val saveDraft = Draft("求职", body, baseWhen, "", links, record?.key)
                careerCheckDraftOrThrow(saveDraft, host.records)
                host.saveDraft(saveDraft)
            } catch (error: IllegalArgumentException) {
                PlanUiKit.showError(banner, error.message ?: "简历草稿格式或依据不符合要求。")
                banner.requestFocus()
            } catch (error: Exception) {
                PlanUiKit.showError(banner, error.message ?: "保存未完成，请稍后重试。")
            }
        },
        bottomDp = 10,
    )
    PlanUiKit.add(
        root,
        PlanUiKit.button(context, "生成安全预览（先不导出）") {
            val candidate = readDraft()
            val formatError = try {
                val body = careerFormatResumeBody(candidate)
                val links = careerResumeLinks(candidate)
                val saveDraft = Draft("求职", body, baseWhen, "", links, record?.key)
                careerCheckDraftOrThrow(saveDraft, host.records)
                null
            } catch (error: IllegalArgumentException) {
                error.message ?: "简历草稿未通过保存格式校验。"
            } catch (error: Exception) {
                error.message ?: "无法完成本地校验。"
            }
            showCareerResumePreview(host, candidate, record?.key, baseWhen, formatError)
        },
        bottomDp = 10,
    )
    PlanUiKit.add(
        root,
        PlanUiKit.button(context, "取消并返回") {
            if (record != null) showCareerResumeList(host) else showCareer(host)
        },
        bottomDp = 6,
    )
    host.showPage(if (record != null) "修订简历草稿" else "新建简历草稿", root)
}

internal fun showCareerResumePreview(
    host: MainActivity,
    draft: CareerResumeDraft,
    baseKey: String?,
    whenText: String,
    formatError: String? = null,
) {
    val context = host
    val recordsSnapshot = host.records.toList()
    val preview = careerPreviewResume(recordsSnapshot, draft)
    val root = PlanUiKit.screen(context)
    PlanUiKit.add(root, PlanUiKit.titleText(context, "简历预览与显式确认导出", 24f), bottomDp = 8)
    PlanUiKit.add(
        root,
        PlanUiKit.info(
            context,
            "共 ${preview.itemCount} 条 · 通过全部核对 ${preview.exportableCount} 条 · 拒绝导出 ${preview.excludedCount} 条。导出文本只含简历标题与通过条目正文；未通过项自动排除，不会被写入导出文件。",
            if (preview.ready && formatError == null) PlanUiKit.MINT else PlanUiKit.WARN,
        ),
        bottomDp = 10,
    )
    if (formatError != null) {
        PlanUiKit.add(root, PlanUiKit.info(context, "草稿格式或关联未通过保存校验，不能导出：$formatError", PlanUiKit.DANGER), bottomDp = 10)
    }
    for (issue in preview.headerIssues) {
        PlanUiKit.add(root, PlanUiKit.info(context, "标题 / 隐私检查：$issue", PlanUiKit.DANGER), bottomDp = 8)
    }

    val itemSection = PlanUiKit.section(context, "逐条核对结果", "只有「可导出」条目进入下方实际导出文本；拒绝原因逐项列出。")
    for (item in preview.items) {
        val card = PlanUiKit.card(context, if (item.exportable) PlanUiKit.MINT else PlanUiKit.WARN)
        PlanUiKit.add(card, PlanUiKit.pill(context, if (item.exportable) "可导出" else "拒绝导出"), bottomDp = 6)
        PlanUiKit.add(card, PlanUiKit.text(context, "条目 ${item.index + 1}", 15f, PlanUiKit.TEXT, true), bottomDp = 4)
        if (item.requirement.isNotEmpty()) PlanUiKit.add(card, PlanUiKit.text(context, "内部要求提示（不导出）：${item.requirement}", 13f, PlanUiKit.MUTED, selectable = true), bottomDp = 4)
        PlanUiKit.add(card, PlanUiKit.text(context, "对外条目正文：${item.text.ifEmpty { "（空）" }}", 15f, PlanUiKit.TEXT, selectable = true), bottomDp = 6)
        if (item.links.isNotEmpty()) PlanUiKit.add(card, PlanUiKit.text(context, "内部精确依据：${item.links.joinToString(" ")}", 12f, PlanUiKit.MUTED, selectable = true), bottomDp = 6)
        if (item.unverifiedNumbers.isNotEmpty()) PlanUiKit.add(card, PlanUiKit.text(context, "无依据数字：${item.unverifiedNumbers.joinToString("、")}", 13f, PlanUiKit.WARN, true), bottomDp = 5)
        if (item.reasons.isNotEmpty()) {
            PlanUiKit.add(card, PlanUiKit.text(context, "拒绝原因：", 14f, PlanUiKit.WARN, true), bottomDp = 4)
            item.reasons.forEach { reason -> PlanUiKit.add(card, PlanUiKit.text(context, "· $reason", 13f, PlanUiKit.TEXT, selectable = true), bottomDp = 5) }
        }
        PlanUiKit.add(itemSection, card, bottomDp = 10)
    }
    PlanUiKit.add(root, itemSection, bottomDp = 8)

    val exportSection = PlanUiKit.section(context, "实际导出文本", "以下就是将要交给系统另存对话框的完整文本；不含原文正文、能力推断、私人备注、来源岗位、要求提示、关联编号或路径。")
    val canShowText = formatError == null && preview.ready && preview.exportText.isNotBlank()
    if (canShowText) {
        val exportBox = PlanUiKit.text(context, preview.exportText, 15f, PlanUiKit.TEXT, selectable = true)
        exportBox.background = PlanUiKit.rounded(PlanUiKit.INPUT_BG, 12, context, PlanUiKit.MINT)
        val pad = PlanUiKit.dp(context, 14)
        exportBox.setPadding(pad, pad, pad, pad)
        PlanUiKit.add(exportSection, exportBox, bottomDp = 10)
        if (preview.excludedCount > 0) {
            PlanUiKit.add(exportSection, PlanUiKit.info(context, "已排除 ${preview.excludedCount} 条未通过项；请确认上方只包含你愿意对外投递的文字。", PlanUiKit.MINT), bottomDp = 10)
        }
    } else {
        PlanUiKit.add(exportSection, PlanUiKit.info(context, "当前没有可导出的安全文本。请返回编辑，处理标题、隐私、未核对、旧证据或无依据数字问题后再生成预览。", PlanUiKit.WARN), bottomDp = 10)
    }
    PlanUiKit.add(
        exportSection,
        PlanUiKit.info(
            context,
            "导出结果是未加密明文文本，写出后不再受档案密码保护。请勿把另存位置选在当前加密档案库文件夹内或其子位置（应用会在写入前解析本机文档 ID 拒绝库内目标）；若系统选择器已先创建空文件而导出被拒，请手动核对并移出或清理该空文件，应用不会代为删除。",
            PlanUiKit.WARN,
        ),
        bottomDp = 10,
    )
    PlanUiKit.add(exportSection, PlanUiKit.text(context, "导出不会自动保存当前草稿修改到档案；如需保留，请先返回编辑并保存。", 13f, PlanUiKit.MUTED), bottomDp = 10)
    PlanUiKit.add(root, exportSection, bottomDp = 8)

    val banner = PlanUiKit.errorBanner(context)
    PlanUiKit.add(root, banner, bottomDp = 8)
    val privacyAck = PlanUiKit.checkbox(
        context,
        "我已逐条核对上方实际导出文本，并单独确认其中不含第三人身份、私人备注、内部编号、路径或无依据数字（点击导出后仍需在系统另存对话框确认）",
        false,
    )
    PlanUiKit.add(root, privacyAck, bottomDp = 8)
    val exportButton = PlanUiKit.button(context, "确认并选择本地位置导出 .txt / .md", primary = true) {}
    fun refreshExportButton() {
        val enabled = formatError == null && careerCanExportResume(preview, fresh = true, privacyAck = privacyAck.isChecked, busy = false)
        exportButton.isEnabled = enabled
        exportButton.alpha = if (enabled) 1f else 0.48f
        exportButton.contentDescription = if (enabled) "确认并选择本地位置导出简历文本" else "导出不可用：请先确保预览可导出并勾选隐私确认"
    }
    refreshExportButton()
    privacyAck.setOnCheckedChangeListener { _, _ ->
        refreshExportButton()
        if (privacyAck.isChecked) PlanUiKit.showError(banner, null)
    }
    exportButton.setOnClickListener {
        if (formatError != null) {
            PlanUiKit.showError(banner, "草稿格式或关联未通过校验，不能导出。")
            return@setOnClickListener
        }
        if (!privacyAck.isChecked) {
            PlanUiKit.showError(banner, "请先逐条核对实际导出文本并勾选隐私确认。")
            return@setOnClickListener
        }
        if (!careerCanExportResume(preview, fresh = true, privacyAck = true, busy = false)) {
            PlanUiKit.showError(banner, "当前没有通过全部核对的可导出文本，已拒绝导出。")
            return@setOnClickListener
        }
        val latestRecords = host.records.toList()
        val latestPreview = careerPreviewResume(latestRecords, draft)
        val latestError = try {
            val body = careerFormatResumeBody(draft)
            val links = careerResumeLinks(draft)
            val saveDraft = Draft("求职", body, whenText, "", links, baseKey)
            careerCheckDraftOrThrow(saveDraft, latestRecords)
            null
        } catch (error: IllegalArgumentException) {
            error.message ?: "草稿未通过最新校验。"
        }
        if (latestError != null || !latestPreview.ready || latestPreview.exportText != preview.exportText || latestPreview.exportText.isBlank()) {
            PlanUiKit.toast(context, "档案内容或预览结果已变化，已重置确认，请重新核对最新预览。")
            showCareerResumePreview(host, draft, baseKey, whenText, latestError)
            return@setOnClickListener
        }
        try {
            host.exportText(preview.exportText)
        } catch (error: Exception) {
            PlanUiKit.showError(banner, error.message ?: "无法打开系统另存对话框，档案与已有文件均未改变。")
        }
    }
    PlanUiKit.add(root, exportButton, bottomDp = 10)
    PlanUiKit.add(
        root,
        PlanUiKit.buttonGrid(
            context,
            listOf(
                "返回编辑草稿" to {
                    val baseRecord = baseKey?.let { key -> host.records.firstOrNull { it.key == key } }
                    showCareerResumeEditor(host, draft, baseRecord, whenText)
                },
                "返回简历列表" to { showCareerResumeList(host) },
                "返回求职工作台" to { showCareer(host) },
            ),
        ),
        bottomDp = 6,
    )
    host.showPage("简历预览与导出", root)
}
