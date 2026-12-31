package com.mylifeos.app

import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView

internal object ShellHome {
    fun build(host: MainActivity, session: ShellSession, initial: ShellScreen.Home): View {
        val context = host
        val dp = { value: Int -> ShellUi.dp(context, value) }
        var query = initial.query
        var kind = initial.kind.ifBlank { ShellModel.FILTER_ALL }
        session.rememberHome(query, kind)

        val root = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(ShellTheme.BG)
        }

        val header = ShellUi.row(context).apply {
            setPadding(dp(16), dp(8), dp(10), dp(2))
        }
        val titleBox = ShellUi.column(context)
        titleBox.addView(ShellUi.text(context, "MyLifeOS", 25f, ShellTheme.TEXT, bold = true))
        val modeLabel = if (session.isEncryptedArchive) "已加密" else "未加密"
        val folderText = if (session.archiveLabel.isNotBlank()) "档案 · ${session.archiveLabel} · $modeLabel" else "私人档案"
        titleBox.addView(ShellUi.text(context, folderText, 13f, ShellTheme.DIM))
        header.addView(titleBox, ShellUi.params(0, ViewGroup.LayoutParams.WRAP_CONTENT).apply { weight = 1f })
        val switchButton = ShellUi.textButton(context, "切换档案", ShellTheme.ACCENT) { host.launchTreePicker() }
        switchButton.contentDescription = "切换档案文件夹"
        header.addView(switchButton)
        root.addView(header, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        val toolsRow = ShellUi.row(context).apply {
            gravity = Gravity.CENTER_VERTICAL or Gravity.END
            setPadding(dp(8), 0, dp(8), dp(2))
        }
        toolsRow.addView(ShellUi.textButton(context, "只读刷新", ShellTheme.ACCENT) { session.refresh() })
        toolsRow.addView(ShellUi.textButton(context, "锁定", ShellTheme.DIM) { session.manualLock() })
        toolsRow.addView(ShellUi.textButton(context, "格式说明", ShellTheme.DIM) { session.openFormatDoc() })
        root.addView(toolsRow, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        val scroll = ScrollView(context).apply {
            isFillViewport = true
            overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
            isVerticalScrollBarEnabled = false
        }
        val content = ShellUi.column(context).apply {
            setPadding(dp(16), dp(4), dp(16), dp(24))
        }

        if (!session.isEncryptedArchive) {
            val plainCard = ShellUi.card(context, 14, 14f, ShellTheme.WARN_BG, ShellTheme.WARN)
            plainCard.addView(ShellUi.text(context, "当前是未加密的旧版明文档案", 15f, ShellTheme.WARN, bold = true))
            plainCard.addView(ShellUi.spacer(context, 6))
            plainCard.addView(
                ShellUi.text(
                    context,
                    "此文件夹中的记录可被其他程序直接读取。你可以继续使用，也可以显式迁移到独立的新加密目录：迁移不修改或删除源目录，迁移后旧目录副本仍然是明文。",
                    13f,
                    ShellTheme.TEXT,
                ),
            )
            plainCard.addView(
                ShellUi.button(context, "迁移到独立加密档案库", primary = true) { session.beginMigration() },
                ShellUi.params(top = dp(10)),
            )
            content.addView(plainCard, ShellUi.params(bottom = dp(12)))
        }

        val migrationNotice = session.lastMigratedSourceNotice
        if (!migrationNotice.isNullOrBlank()) {
            val noticeCard = ShellUi.card(context, 14, 14f, ShellTheme.ACCENT_BG, ShellTheme.ACCENT)
            noticeCard.addView(ShellUi.text(context, migrationNotice, 13f, ShellTheme.TEXT))
            noticeCard.addView(
                ShellUi.textButton(context, "我知道了", ShellTheme.ACCENT) { session.dismissMigrationNotice() },
                ShellUi.params(top = dp(6)),
            )
            content.addView(noticeCard, ShellUi.params(bottom = dp(12)))
        }

        val todayCard = ShellUi.card(context, 16, 16f, ShellTheme.SURFACE, ShellTheme.ACCENT)
        todayCard.addView(ShellUi.text(context, "今日行动", 16f, ShellTheme.ACCENT, bold = true))
        todayCard.addView(ShellUi.spacer(context, 6))
        todayCard.addView(
            ShellUi.text(
                context,
                "让 AI 把一句话起草成一条可编辑的今日行动，只有经你确认并保存后才写回档案；不联网也能手工记录、规划和求职。",
                13f,
                ShellTheme.DIM,
            ),
        )
        todayCard.addView(ShellUi.spacer(context, 12))
        todayCard.addView(ShellUi.button(context, "AI 起草今日行动", primary = true) { showAi(host) }, ShellUi.params())
        todayCard.addView(ShellUi.spacer(context, 8))
        val toolsButtons = ShellUi.row(context)
        toolsButtons.addView(
            ShellUi.button(context, "规划管理") { showPlans(host) },
            ShellUi.params(0, ViewGroup.LayoutParams.WRAP_CONTENT, end = dp(8)).apply { weight = 1f },
        )
        toolsButtons.addView(
            ShellUi.button(context, "求职与简历") { showCareer(host) },
            ShellUi.params(0, ViewGroup.LayoutParams.WRAP_CONTENT).apply { weight = 1f },
        )
        todayCard.addView(toolsButtons, ShellUi.params())
        content.addView(todayCard, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        content.addView(ShellUi.spacer(context, 12))

        content.addView(
            ShellUi.button(context, "＋ 新建一条记录", primary = true) {
                session.openEditor(ShellModel.newEditor())
            },
            ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT),
        )
        content.addView(ShellUi.spacer(context, 14))

        val searchField = ShellUi.editText(context, query, "搜索正文、发生时间、类型或编号", multiline = false)
        content.addView(searchField, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        content.addView(ShellUi.spacer(context, 8))

        val chipsRow = ShellUi.row(context)
        val chipsScroll = HorizontalScrollView(context).apply {
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
        }
        chipsScroll.addView(chipsRow)
        content.addView(chipsScroll, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        content.addView(ShellUi.spacer(context, 8))

        val summaryView = ShellUi.text(context, "", 13f, ShellTheme.DIM)
        content.addView(summaryView, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        val loadingView = ShellUi.text(context, "正在读取档案…", 13f, ShellTheme.WARN).apply {
            visibility = if (session.loading) View.VISIBLE else View.GONE
        }
        content.addView(loadingView, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, top = dp(2)))
        content.addView(ShellUi.spacer(context, 6))

        val listContainer = ShellUi.column(context)
        content.addView(listContainer, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        content.addView(ShellUi.spacer(context, 8))
        content.addView(
            ShellUi.text(
                context,
                "修订只追加新版本，不覆盖或删除旧文件；全部内容只保存在你选择的档案文件夹中。",
                12f,
                ShellTheme.DIM,
            ),
        )

        scroll.addView(content, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        root.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        ShellUi.applyShellInsets(root)

        var refreshList: () -> Unit = {}

        fun renderChips() {
            chipsRow.removeAllViews()
            val options = listOf(ShellModel.FILTER_ALL) + ShellModel.KINDS
            options.forEach { option ->
                val chip = ShellUi.chip(context, option, option == kind) {
                    kind = option
                    session.screen = ShellScreen.Home(query, kind)
                    session.rememberHome(query, kind)
                    renderChips()
                    refreshList()
                }
                chipsRow.addView(chip, ShellUi.params(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, end = dp(8)))
            }
        }

        fun clearFilters() {
            query = ""
            kind = ShellModel.FILTER_ALL
            searchField.setText("")
            session.screen = ShellScreen.Home("", ShellModel.FILTER_ALL)
            session.rememberHome("", ShellModel.FILTER_ALL)
            renderChips()
            refreshList()
        }

        fun addRecordCard(record: ArchiveRecord, all: List<ArchiveRecord>) {
            val card = ShellUi.clickableCard(context, 14, 14f) { host.showRecord(record.key) }
            val parts = mutableListOf<Pair<String, Int>>()
            parts.add(record.kind to ShellTheme.kindColor(record.kind))
            ShellModel.badgesOf(record, all).forEach { badge ->
                parts.add(badge to ShellTheme.badgeColor(badge))
            }
            parts.add("v${record.version}" to ShellTheme.DIM)
            card.addView(ShellUi.styledLine(context, parts, 13f, bold = true))
            card.addView(ShellUi.spacer(context, 6))
            val title = ShellUi.text(context, ShellModel.headingOf(record.body), 17f, ShellTheme.TEXT, bold = true).apply {
                maxLines = 2
                ellipsize = android.text.TextUtils.TruncateAt.END
            }
            card.addView(title)
            val snippet = ShellModel.snippetOf(record.body)
            if (snippet.isNotBlank()) {
                card.addView(ShellUi.spacer(context, 4))
                card.addView(
                    ShellUi.text(context, snippet, 14f, ShellTheme.DIM).apply {
                        maxLines = 2
                        ellipsize = android.text.TextUtils.TruncateAt.END
                    },
                )
            }
            card.addView(ShellUi.spacer(context, 8))
            card.addView(
                ShellUi.styledLine(
                    context,
                    listOf(
                        ("发生时间：" + record.whenText.ifBlank { "未填" }) to ShellTheme.DIM,
                        ("记录于 " + ShellModel.shortCreated(record.created)) to ShellTheme.DIM,
                    ),
                    12f,
                ),
            )
            listContainer.addView(
                card,
                ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, bottom = dp(10)),
            )
        }

        refreshList = {
            val all = session.records
            val current = ShellModel.currentRecords(all)
            val filtered = ShellModel.filterCurrent(all, query, kind)
            val review = ShellModel.pendingReviewCount(all)
            loadingView.visibility = if (session.loading) View.VISIBLE else View.GONE
            if (all.isEmpty()) {
                summaryView.text = if (session.loading) "正在读取档案…" else "还没有记录"
            } else {
                val parts = mutableListOf<Pair<String, Int>>()
                parts.add("当前 ${current.size} 条最新记录" to ShellTheme.TEXT)
                parts.add("共 ${all.size} 个版本" to ShellTheme.DIM)
                if (review > 0) parts.add("待复核 $review 条" to ShellTheme.WARN)
                if (filtered.size != current.size) parts.add("当前筛选 ${filtered.size} 条" to ShellTheme.ACCENT)
                summaryView.text = ShellUi.styledSpannable(parts)
            }
            listContainer.removeAllViews()
            if (all.isEmpty()) {
                if (session.loading) {
                    val card = ShellUi.card(context, 16, 14f)
                    card.addView(ShellUi.text(context, "正在读取档案，请稍候…", 15f, ShellTheme.DIM))
                    listContainer.addView(card, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
                } else {
                    val card = ShellUi.card(context, 16, 14f)
                    card.addView(ShellUi.text(context, "这份档案还没有记录", 16f, ShellTheme.TEXT, bold = true))
                    card.addView(ShellUi.spacer(context, 6))
                    card.addView(
                        ShellUi.text(
                            context,
                            "写下第一条经历吧。分类、发生时间和关联都可以之后补充；每条修订都会保留历史版本。",
                            13f,
                            ShellTheme.DIM,
                        ),
                    )
                    card.addView(ShellUi.spacer(context, 12))
                    card.addView(
                        ShellUi.button(context, "＋ 新建第一条记录", primary = true) {
                            session.openEditor(ShellModel.newEditor())
                        },
                        ShellUi.params(),
                    )
                    listContainer.addView(card, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
                }
            } else if (filtered.isEmpty()) {
                val card = ShellUi.card(context, 16, 14f)
                card.addView(ShellUi.text(context, "没有找到匹配的记录", 16f, ShellTheme.TEXT, bold = true))
                card.addView(ShellUi.spacer(context, 6))
                card.addView(ShellUi.text(context, "可以换一个关键词，或清除分类筛选后再看。", 13f, ShellTheme.DIM))
                card.addView(ShellUi.spacer(context, 12))
                card.addView(ShellUi.button(context, "清除搜索与筛选") { clearFilters() }, ShellUi.params())
                listContainer.addView(card, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            } else {
                filtered.forEach { record -> addRecordCard(record, all) }
            }
        }

        searchField.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                query = s?.toString().orEmpty()
                session.screen = ShellScreen.Home(query, kind)
                session.rememberHome(query, kind)
                refreshList()
            }
        })

        host.homeLoadingListener = { refreshList() }
        renderChips()
        refreshList()
        return root
    }
}
