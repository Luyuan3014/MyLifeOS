package com.mylifeos.app

import android.app.AlertDialog
import android.graphics.Typeface
import android.text.Editable
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView

internal object ShellEditor {
    private const val MAX_CANDIDATES = 40

    private fun bodyHint(kind: String): String = when (kind) {
        "经历" -> "当时发生了什么？保留原话，不必写得完整。"
        "人物" -> "用代称记录这个人，可以写下你们的关系和你记得的事。"
        "项目" -> "记录项目背景、你的行动与结果。"
        "求职" -> "记录岗位、投递阶段、反馈与你的想法。"
        "判断" -> "写一句你的判断或推断；下方至少关联一条经历作为依据。"
        "目标" -> "写希望改变的事，以及为什么在意它。"
        "决策" -> "写当时的选择、理由和你知道的信息。"
        else -> "写下这条记录的正文。"
    }

    fun build(host: MainActivity, session: ShellSession, initial: ShellScreen.Editor): View {
        val context = host
        val dp = { value: Int -> ShellUi.dp(context, value) }
        val isRevision = initial.baseKey != null
        var kind = initial.kind
        var stateValue = if (initial.kind == ShellModel.KIND_JUDGMENT) {
            initial.state.ifBlank { "待确认" }
        } else {
            ""
        }
        var selected = initial.links.toMutableList()

        val content = ShellUi.column(context)

        val intro = ShellUi.card(context, 14, 14f)
        intro.addView(ShellUi.text(context, if (isRevision) "修订并另存新版本" else "新建记录", 17f, ShellTheme.TEXT, bold = true))
        intro.addView(ShellUi.spacer(context, 4))
        intro.addView(
            ShellUi.text(
                context,
                if (isRevision) {
                    "基于 ${initial.baseKey} 修订。保存会追加一个新版本，原版本和全部历史保持原样。"
                } else {
                    "只保存到当前打开的档案文件夹。记录时间由档案自动生成；发生时间可以模糊或留空。"
                },
                13f,
                ShellTheme.DIM,
            ),
        )
        content.addView(intro)
        content.addView(ShellUi.spacer(context, 14))

        content.addView(ShellUi.text(context, "记录类型", 14f, ShellTheme.TEXT, bold = true))
        content.addView(ShellUi.spacer(context, 6))
        val kindRow = ShellUi.row(context)
        if (isRevision) {
            val row = ShellUi.row(context)
            row.addView(ShellUi.badge(context, kind, ShellTheme.kindColor(kind)))
            row.addView(ShellUi.text(context, "  修订不改变记录类型与编号", 13f, ShellTheme.DIM))
            content.addView(row)
        } else {
            val kindScroll = HorizontalScrollView(context).apply {
                isHorizontalScrollBarEnabled = false
                overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
            }
            kindScroll.addView(kindRow)
            content.addView(kindScroll, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        content.addView(ShellUi.spacer(context, 14))

        content.addView(ShellUi.text(context, "发生时间（可留空）", 14f, ShellTheme.TEXT, bold = true))
        content.addView(ShellUi.spacer(context, 6))
        val whenField = ShellUi.editText(context, initial.whenText, "如：约 2015 年、小学时、2026 年 3 月", multiline = false)
        content.addView(whenField, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        content.addView(ShellUi.spacer(context, 4))
        content.addView(ShellUi.text(context, "只填一行；不确定时写模糊时间即可，或直接留空。", 12f, ShellTheme.DIM))
        content.addView(ShellUi.spacer(context, 14))

        val stateSection = ShellUi.column(context)
        stateSection.addView(ShellUi.text(context, "判断状态", 14f, ShellTheme.TEXT, bold = true))
        stateSection.addView(ShellUi.spacer(context, 6))
        val stateRow = ShellUi.row(context)
        stateSection.addView(stateRow, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        stateSection.addView(ShellUi.spacer(context, 4))
        stateSection.addView(
            ShellUi.text(
                context,
                "「待确认」表示本人尚未确认；「已确认」表示本人已确认；「已撤回」保留旧版但不作为当前有效依据。",
                12f,
                ShellTheme.DIM,
            ),
        )
        content.addView(stateSection)
        content.addView(ShellUi.spacer(context, 14))

        content.addView(ShellUi.text(context, "正文", 14f, ShellTheme.TEXT, bold = true))
        content.addView(ShellUi.spacer(context, 6))
        val bodyField = ShellUi.editText(context, initial.body, bodyHint(kind), multiline = true).apply {
            minLines = 8
        }
        content.addView(bodyField, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        content.addView(ShellUi.spacer(context, 4))
        content.addView(
            ShellUi.text(
                context,
                "这里写的正文会原样保存；分隔线、标题与字段由档案自动写入，不需要自己添加。",
                12f,
                ShellTheme.DIM,
            ),
        )
        if (ShellModel.isStructuredBody(initial.body)) {
            content.addView(ShellUi.spacer(context, 6))
            content.addView(
                ShellUi.text(
                    context,
                    "此记录含结构化首行标记（规划、成果、岗位 JD、简历等）。修订时请保留规范格式，否则保存会被拒绝。",
                    12f,
                    ShellTheme.WARN,
                ),
            )
        }
        content.addView(ShellUi.spacer(context, 14))

        content.addView(ShellUi.text(context, "关联记录（精确版本，按顺序）", 14f, ShellTheme.TEXT, bold = true))
        content.addView(ShellUi.spacer(context, 4))
        content.addView(
            ShellUi.text(
                context,
                if (kind == ShellModel.KIND_JUDGMENT) {
                    "判断至少关联一条「经历」作为依据。点下方候选记录加入，新勾选的排在末尾；用上移/下移调整顺序。"
                } else {
                    "点下方候选记录即可加入精确关联；新勾选的追加在末尾，可用上移/下移调整顺序，顺序会原样写入档案。"
                },
                12f,
                ShellTheme.DIM,
            ),
        )
        content.addView(ShellUi.spacer(context, 8))
        val selectedBox = ShellUi.column(context)
        content.addView(selectedBox, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        content.addView(ShellUi.spacer(context, 8))

        content.addView(ShellUi.text(context, "添加关联", 14f, ShellTheme.TEXT, bold = true))
        content.addView(ShellUi.spacer(context, 6))
        val candidateFilter = ShellUi.editText(context, "", "筛选候选记录：类型、正文关键词或编号", multiline = false)
        content.addView(candidateFilter, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        content.addView(ShellUi.spacer(context, 8))
        val candidatesBox = ShellUi.column(context)
        content.addView(candidatesBox, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        content.addView(ShellUi.spacer(context, 14))

        val errorView = ShellUi.text(context, "", 14f, ShellTheme.DANGER, bold = true).apply {
            visibility = View.GONE
        }
        content.addView(errorView, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, bottom = dp(8)))

        val saveButton = ShellUi.button(context, if (isRevision) "保存为新版本" else "保存记录", primary = true)
        content.addView(saveButton, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        content.addView(ShellUi.spacer(context, 8))
        val cancelButton = ShellUi.button(context, "取消，不保存")
        content.addView(cancelButton, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        content.addView(ShellUi.spacer(context, 8))
        content.addView(
            ShellUi.text(context, "保存前请确认正文与关联顺序。保存只追加版本，不覆盖旧文件；失败时内容会留在本页。", 12f, ShellTheme.DIM),
        )

        fun sync() {
            session.screen = ShellScreen.Editor(
                kind = kind,
                body = bodyField.text.toString(),
                whenText = whenField.text.toString(),
                state = stateValue,
                links = selected.toList(),
                baseKey = initial.baseKey,
                returnKey = initial.returnKey,
            )
        }

        fun clearError() {
            errorView.visibility = View.GONE
            errorView.text = ""
        }

        @Suppress("DEPRECATION")
        fun showError(message: String) {
            errorView.text = message
            errorView.visibility = View.VISIBLE
            errorView.announceForAccessibility(message)
        }

        fun renderState() {
            stateSection.visibility = if (kind == ShellModel.KIND_JUDGMENT) View.VISIBLE else View.GONE
            stateRow.removeAllViews()
            ShellModel.JUDGMENT_STATES.forEach { option ->
                val chip = ShellUi.chip(context, option, option == stateValue) {
                    stateValue = option
                    renderState()
                    sync()
                    clearError()
                }
                stateRow.addView(chip, ShellUi.params(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, end = dp(8)))
            }
        }

        fun renderKinds() {
            kindRow.removeAllViews()
            ShellModel.KINDS.forEach { option ->
                val chip = ShellUi.chip(context, option, option == kind) {
                    val base = ShellScreen.Editor(
                        kind = kind,
                        body = bodyField.text.toString(),
                        whenText = whenField.text.toString(),
                        state = stateValue,
                        links = selected.toList(),
                        baseKey = null,
                        returnKey = null,
                    )
                    val next = ShellModel.editorWithKind(base, option)
                    kind = next.kind
                    stateValue = next.state
                    bodyField.setHint(bodyHint(kind))
                    renderKinds()
                    renderState()
                    sync()
                    clearError()
                }
                kindRow.addView(chip, ShellUi.params(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, end = dp(8)))
            }
        }

        var onLinksChanged: () -> Unit = {}

        fun renderSelected() {
            selectedBox.removeAllViews()
            if (selected.isEmpty()) {
                selectedBox.addView(ShellUi.text(context, "尚未选择关联记录。", 13f, ShellTheme.DIM))
                return
            }
            selected.forEachIndexed { index, link ->
                val status = ShellModel.linkStatusOf(link, session.records)
                val target = status.target
                val title = if (target != null) {
                    "${target.kind} · ${ShellModel.headingOf(target.body, 36)}"
                } else {
                    "缺失的关联记录"
                }
                val item = ShellUi.card(context, 12, 12f, ShellTheme.SURFACE_ALT, ShellTheme.BORDER)
                item.addView(ShellUi.text(context, "${index + 1}. $title", 14f, ShellTheme.TEXT, bold = true))
                item.addView(ShellUi.spacer(context, 2))
                item.addView(ShellUi.text(context, link, 12f, ShellTheme.DIM).apply { typeface = Typeface.MONOSPACE })
                item.addView(ShellUi.spacer(context, 2))
                val statusColor = when {
                    status.isMissing -> ShellTheme.DANGER
                    status.hasNewer -> ShellTheme.WARN
                    else -> ShellTheme.DIM
                }
                item.addView(ShellUi.text(context, status.statusLabel, 12f, statusColor))
                val controls = ShellUi.row(context)
                val up = ShellUi.textButton(context, "上移", if (index > 0) ShellTheme.ACCENT else ShellTheme.DIM) {
                    selected = ShellModel.moveLink(selected, index, -1).toMutableList()
                    onLinksChanged()
                }
                up.isEnabled = index > 0
                up.alpha = if (index > 0) 1f else 0.45f
                up.contentDescription = "上移第 ${index + 1} 条关联"
                val down = ShellUi.textButton(context, "下移", if (index < selected.size - 1) ShellTheme.ACCENT else ShellTheme.DIM) {
                    selected = ShellModel.moveLink(selected, index, 1).toMutableList()
                    onLinksChanged()
                }
                down.isEnabled = index < selected.size - 1
                down.alpha = if (index < selected.size - 1) 1f else 0.45f
                down.contentDescription = "下移第 ${index + 1} 条关联"
                val remove = ShellUi.textButton(context, "移除", ShellTheme.DANGER) {
                    selected = ShellModel.toggleLink(selected, link).toMutableList()
                    onLinksChanged()
                }
                remove.contentDescription = "移除第 ${index + 1} 条关联"
                controls.addView(up)
                controls.addView(down)
                controls.addView(remove)
                item.addView(controls)
                selectedBox.addView(
                    item,
                    ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, bottom = dp(8)),
                )
            }
        }

        fun renderCandidates() {
            candidatesBox.removeAllViews()
            if (session.loading && session.records.isEmpty()) {
                candidatesBox.addView(ShellUi.text(context, "正在读取档案…", 13f, ShellTheme.DIM))
                return
            }
            val excludeUid = initial.baseKey?.substringBeforeLast('.')
            val matches = ShellModel.candidateMatches(session.records, candidateFilter.text.toString(), excludeUid)
            if (matches.isEmpty()) {
                candidatesBox.addView(
                    ShellUi.text(
                        context,
                        if (session.records.isEmpty()) "档案里还没有其他记录可供关联。" else "没有匹配的候选记录，可以换个筛选词。",
                        13f,
                        ShellTheme.DIM,
                    ),
                )
                return
            }
            if (matches.size > MAX_CANDIDATES) {
                candidatesBox.addView(
                    ShellUi.text(
                        context,
                        "共 ${matches.size} 条匹配，先显示前 $MAX_CANDIDATES 条；输入筛选词可缩小范围。",
                        12f,
                        ShellTheme.DIM,
                    ),
                )
                candidatesBox.addView(ShellUi.spacer(context, 4))
            }
            matches.take(MAX_CANDIDATES).forEach { record ->
                val chosen = selected.contains(record.key)
                val heading = ShellModel.headingOf(record.body, 42)
                val label = buildString {
                    append(if (chosen) "✓ 已选  " else "＋ 添加  ")
                    append(record.kind)
                    append(" · ")
                    append(heading)
                    append("\n")
                    append(record.key)
                }
                val item = Button(context).apply {
                    isAllCaps = false
                    text = label
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                    setTextColor(if (chosen) ShellTheme.ACCENT else ShellTheme.TEXT)
                    gravity = Gravity.START or Gravity.CENTER_VERTICAL
                    setPadding(dp(12), dp(8), dp(12), dp(8))
                    minHeight = dp(48)
                    minimumHeight = dp(48)
                    minWidth = 0
                    minimumWidth = 0
                    stateListAnimator = null
                    isClickable = true
                    isFocusable = true
                    ShellUi.applyBg(
                        this,
                        if (chosen) ShellTheme.ACCENT_BG else ShellTheme.SURFACE,
                        12f,
                        if (chosen) ShellTheme.ACCENT else ShellTheme.BORDER,
                        ripple = true,
                    )
                    contentDescription = (if (chosen) "移除关联：" else "添加关联：") + record.kind + " " + heading
                    setOnClickListener {
                        selected = ShellModel.toggleLink(selected, record.key).toMutableList()
                        onLinksChanged()
                    }
                }
                candidatesBox.addView(
                    item,
                    ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, bottom = dp(8)),
                )
            }
        }

        onLinksChanged = {
            renderSelected()
            renderCandidates()
            sync()
            clearError()
        }

        fun leave() {
            val returnKey = initial.returnKey
            if (returnKey != null) host.showRecord(returnKey) else host.showHome()
        }

        fun onBack() {
            val dirty = kind != initial.kind ||
                bodyField.text.toString() != initial.body ||
                whenField.text.toString() != initial.whenText ||
                stateValue != initial.state ||
                selected.toList() != initial.links
            if (!dirty) {
                leave()
                return
            }
            if (host.isFinishing || host.isDestroyed) return
            AlertDialog.Builder(host, R.style.Theme_MyLifeOS_Dialog)
                .setTitle("放弃未保存的修改？")
                .setMessage("尚未写入档案的内容会被丢弃；已有版本不受影响。")
                .setPositiveButton("放弃修改") { _, _ -> leave() }
                .setNegativeButton("继续编辑", null)
                .show()
        }

        fun onSave() {
            val body = bodyField.text.toString()
            val whenText = whenField.text.toString()
            sync()
            val error = ShellModel.validateEditor(
                kind = kind,
                body = body,
                whenText = whenText,
                state = stateValue,
                links = selected.toList(),
                baseKey = initial.baseKey,
                records = session.records,
            )
            if (error != null) {
                showError(error)
                return
            }
            clearError()
            saveButton.isEnabled = false
            saveButton.alpha = 0.6f
            saveButton.text = "正在保存…"
            host.saveDraft(
                Draft(
                    kind = kind,
                    body = body,
                    whenText = whenText,
                    state = stateValue,
                    links = selected.toList(),
                    baseKey = initial.baseKey,
                ),
            )
        }

        whenField.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                sync()
                clearError()
            }
        })
        bodyField.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                sync()
                clearError()
            }
        })
        candidateFilter.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                renderCandidates()
            }
        })
        saveButton.setOnClickListener { onSave() }
        cancelButton.setOnClickListener { onBack() }

        host.saveBusyListener = { saving ->
            saveButton.isEnabled = !saving
            saveButton.alpha = if (saving) 0.6f else 1f
            saveButton.text = when {
                saving -> "正在保存…"
                isRevision -> "保存为新版本"
                else -> "保存记录"
            }
        }
        host.saveBusyListener?.invoke(session.saving)
        host.editorBackHandler = { onBack() }

        renderState()
        renderKinds()
        renderSelected()
        renderCandidates()
        sync()

        return ShellUi.pageScaffold(
            context,
            if (isRevision) "修订记录" else "新建记录",
            content,
            showBack = true,
            backLabel = "‹ 取消",
            onBack = { onBack() },
        )
    }
}
