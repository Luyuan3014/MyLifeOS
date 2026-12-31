package com.mylifeos.app

import android.graphics.Typeface
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout

internal object ShellDetail {
    fun build(host: MainActivity, session: ShellSession, screen: ShellScreen.Detail): View {
        val context = host
        val dp = { value: Int -> ShellUi.dp(context, value) }
        val records = session.records
        val content = ShellUi.column(context)
        val record = ShellModel.findByKey(records, screen.key)

        if (record == null) {
            val card = ShellUi.card(context)
            card.addView(
                ShellUi.text(
                    context,
                    if (session.loading) "正在读取档案…" else "找不到这条记录",
                    17f,
                    ShellTheme.TEXT,
                    bold = true,
                ),
            )
            card.addView(ShellUi.spacer(context, 8))
            card.addView(
                ShellUi.text(
                    context,
                    if (session.loading) {
                        "档案读取完成后会自动显示这条记录。"
                    } else {
                        "编号 ${screen.key} 不在当前读取到的档案版本中。可能档案已在外部被修改，可以只读刷新后再看。"
                    },
                    14f,
                    ShellTheme.DIM,
                ),
            )
            if (!session.loading) {
                card.addView(ShellUi.spacer(context, 12))
                val row = ShellUi.row(context)
                row.addView(
                    ShellUi.button(context, "只读刷新") { session.refresh() },
                    ShellUi.params(0, ViewGroup.LayoutParams.WRAP_CONTENT, end = dp(8)).apply { weight = 1f },
                )
                row.addView(
                    ShellUi.button(context, "返回主页") { session.showHome() },
                    ShellUi.params(0, ViewGroup.LayoutParams.WRAP_CONTENT).apply { weight = 1f },
                )
                card.addView(row, ShellUi.params())
            }
            content.addView(card)
            return ShellUi.pageScaffold(context, "记录详情", content, showBack = true, onBack = { session.showHome() })
        }

        val latest = ShellModel.latestOf(records, record.uid)
        if (latest != null && latest.key != record.key) {
            val warn = ShellUi.card(context, 14, 14f, ShellTheme.WARN_BG, ShellTheme.WARN)
            warn.addView(
                ShellUi.text(
                    context,
                    "正在查看历史版本 v${record.version}；当前最新版是 v${latest.version}。",
                    14f,
                    ShellTheme.WARN,
                    bold = true,
                ),
            )
            warn.addView(ShellUi.spacer(context, 8))
            warn.addView(
                ShellUi.button(context, "打开最新版 v${latest.version}") { host.showRecord(latest.key) },
                ShellUi.params(),
            )
            content.addView(warn, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, bottom = dp(12)))
        }

        val main = ShellUi.card(context)
        val metaParts = mutableListOf<Pair<String, Int>>()
        metaParts.add(record.kind to ShellTheme.kindColor(record.kind))
        ShellModel.badgesOf(record, records).forEach { badge ->
            metaParts.add(badge to ShellTheme.badgeColor(badge))
        }
        metaParts.add("v${record.version}" to ShellTheme.DIM)
        main.addView(ShellUi.styledLine(context, metaParts, 14f, bold = true))
        main.addView(ShellUi.spacer(context, 8))
        main.addView(ShellUi.text(context, "记录时间：${record.created.ifBlank { "未知" }}", 13f, ShellTheme.DIM))
        main.addView(ShellUi.spacer(context, 4))
        main.addView(ShellUi.text(context, "发生时间：${record.whenText.ifBlank { "未填写" }}", 13f, ShellTheme.DIM))
        if (record.state.isNotBlank()) {
            main.addView(ShellUi.spacer(context, 4))
            main.addView(ShellUi.text(context, "状态：${record.state}", 13f, ShellTheme.DIM))
        }
        main.addView(ShellUi.spacer(context, 4))
        val keyView = ShellUi.text(context, "精确编号：${record.key}", 13f, ShellTheme.DIM).apply {
            typeface = Typeface.MONOSPACE
            setTextIsSelectable(true)
        }
        main.addView(keyView)
        main.addView(ShellUi.spacer(context, 12))
        val bodyView = ShellUi.text(context, record.body.ifBlank { "（正文为空）" }, 16f, ShellTheme.TEXT).apply {
            setTextIsSelectable(true)
            setLineSpacing(0f, 1.35f)
        }
        main.addView(bodyView)
        if (ShellModel.isStructuredBody(record.body)) {
            main.addView(ShellUi.spacer(context, 12))
            main.addView(
                ShellUi.text(
                    context,
                    "此记录带有结构化首行标记（供规划、成果、岗位 JD、简历等功能使用）。在此修订必须保留规范格式，否则保存会被拒绝；也可以到对应功能中编辑。",
                    13f,
                    ShellTheme.WARN,
                ),
            )
        }
        main.addView(ShellUi.spacer(context, 16))
        main.addView(
            ShellUi.button(context, "修订此记录（另存新版本）", primary = true) {
                session.openEditor(ShellModel.reviseEditor(record))
            },
            ShellUi.params(),
        )
        main.addView(ShellUi.spacer(context, 8))
        val versionCount = ShellModel.historyOf(records, record.uid).size
        main.addView(
            ShellUi.button(context, "查看全部 $versionCount 个历史版本") {
                session.openHistory(record.uid, record.key)
            },
            ShellUi.params(),
        )
        main.addView(ShellUi.spacer(context, 8))
        main.addView(ShellUi.text(context, "修订只会追加新版本，不覆盖或删除任何旧版本。", 12f, ShellTheme.DIM))
        content.addView(main, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        content.addView(ShellUi.spacer(context, 12))

        val review = ShellUi.card(context)
        review.addView(
            ShellUi.text(
                context,
                "复核与精确引用",
                15f,
                if (ShellModel.needsReview(record, records)) ShellTheme.WARN else ShellTheme.ACCENT,
                bold = true,
            ),
        )
        val advice = ShellModel.judgmentAdvice(record, records)
        if (advice != null) {
            review.addView(ShellUi.spacer(context, 8))
            review.addView(
                ShellUi.text(
                    context,
                    advice,
                    14f,
                    if (ShellModel.needsReview(record, records)) ShellTheme.WARN else ShellTheme.DIM,
                ),
            )
        }
        val statuses = ShellModel.linkStatuses(record, records)
        if (statuses.isEmpty()) {
            review.addView(ShellUi.spacer(context, 8))
            review.addView(ShellUi.text(context, "这条记录没有关联任何其他记录。", 13f, ShellTheme.DIM))
        } else {
            review.addView(ShellUi.spacer(context, 8))
            review.addView(
                ShellUi.text(
                    context,
                    "关联指向当时的精确版本，不会自动改引新版；点条目可打开被引用的原记录。",
                    12f,
                    ShellTheme.DIM,
                ),
            )
            statuses.forEachIndexed { index, status ->
                val item = ShellUi.clickableCard(context, 12, 12f, ShellTheme.SURFACE_ALT, ShellTheme.BORDER) {
                    host.showRecord(status.link)
                }
                val target = status.target
                val title = if (target != null) {
                    "${target.kind} · ${ShellModel.headingOf(target.body, 40)}"
                } else {
                    "缺失的关联记录"
                }
                item.addView(ShellUi.text(context, "${index + 1}. $title", 14f, ShellTheme.TEXT, bold = true))
                item.addView(ShellUi.spacer(context, 4))
                item.addView(ShellUi.text(context, status.link, 12f, ShellTheme.DIM).apply { typeface = Typeface.MONOSPACE })
                item.addView(ShellUi.spacer(context, 4))
                val statusColor = when {
                    status.isMissing -> ShellTheme.DANGER
                    status.hasNewer -> ShellTheme.WARN
                    else -> ShellTheme.DIM
                }
                item.addView(ShellUi.text(context, status.statusLabel, 12f, statusColor))
                if (status.hasNewer && status.latest != null) {
                    val latestKey = status.latest!!.key
                    item.addView(ShellUi.spacer(context, 4))
                    item.addView(
                        ShellUi.textButton(context, "查看最新版 v${status.latest!!.version}") {
                            host.showRecord(latestKey)
                        },
                    )
                }
                review.addView(
                    item,
                    ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, top = dp(8)),
                )
            }
        }
        content.addView(review, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        content.addView(ShellUi.spacer(context, 12))

        val backCard = ShellUi.card(context)
        backCard.addView(ShellUi.text(context, "被引用 · 关联追溯", 15f, ShellTheme.ACCENT, bold = true))
        backCard.addView(ShellUi.spacer(context, 8))
        backCard.addView(
            ShellUi.text(
                context,
                "只统计当前最新版记录中精确指向 ${record.key} 的「关联」，历史旧版的引用不重复列出。",
                12f,
                ShellTheme.DIM,
            ),
        )
        val backlinks = ShellModel.backlinksOf(record, records)
        if (backlinks.isEmpty()) {
            backCard.addView(ShellUi.spacer(context, 8))
            backCard.addView(ShellUi.text(context, "当前没有最新版记录通过「关联」指向这个版本。", 13f, ShellTheme.DIM))
        } else {
            backlinks.forEach { back ->
                val item = ShellUi.clickableCard(context, 12, 12f, ShellTheme.SURFACE_ALT, ShellTheme.BORDER) {
                    host.showRecord(back.key)
                }
                item.addView(
                    ShellUi.text(context, "${back.kind} · ${ShellModel.headingOf(back.body, 40)}", 14f, ShellTheme.TEXT, bold = true),
                )
                item.addView(ShellUi.spacer(context, 4))
                item.addView(
                    ShellUi.text(
                        context,
                        "${back.key} · v${back.version}",
                        12f,
                        ShellTheme.DIM,
                    ).apply { typeface = Typeface.MONOSPACE },
                )
                backCard.addView(
                    item,
                    ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, top = dp(8)),
                )
            }
        }
        content.addView(backCard, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        return ShellUi.pageScaffold(context, "记录详情", content, showBack = true, onBack = { session.showHome() })
    }
}
