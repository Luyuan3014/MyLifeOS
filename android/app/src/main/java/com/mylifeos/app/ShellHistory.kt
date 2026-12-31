package com.mylifeos.app

import android.graphics.Typeface
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout

internal object ShellHistory {
    fun build(host: MainActivity, session: ShellSession, screen: ShellScreen.History): View {
        val context = host
        val records = session.records
        val versions = ShellModel.historyOf(records, screen.uid)
        val latest = versions.firstOrNull()
        val content = ShellUi.column(context)

        val summary = ShellUi.card(context, 14, 14f)
        summary.addView(
            ShellUi.text(
                context,
                if (versions.isEmpty()) "找不到这个编号的历史版本" else "同一编号共 ${versions.size} 个版本",
                16f,
                ShellTheme.TEXT,
                bold = true,
            ),
        )
        summary.addView(ShellUi.spacer(context, 6))
        summary.addView(
            ShellUi.text(context, "编号：${screen.uid}", 13f, ShellTheme.DIM).apply { typeface = Typeface.MONOSPACE },
        )
        summary.addView(ShellUi.spacer(context, 6))
        summary.addView(
            ShellUi.text(
                context,
                "修订只追加新版本，旧版本原样保留。点任一版本可打开对照当时的原文、判断状态与精确关联。",
                13f,
                ShellTheme.DIM,
            ),
        )
        content.addView(summary, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, bottom = ShellUi.dp(context, 12)))

        if (versions.isEmpty()) {
            val empty = ShellUi.card(context, 14, 14f)
            empty.addView(
                ShellUi.text(
                    context,
                    if (session.loading) "正在读取档案…" else "当前读取到的档案里没有这个编号的版本，可以只读刷新后再看。",
                    14f,
                    ShellTheme.DIM,
                ),
            )
            content.addView(empty)
        } else {
            versions.forEach { record ->
                val card = ShellUi.clickableCard(context, 14, 14f) { host.showRecord(record.key) }
                val parts = mutableListOf<Pair<String, Int>>()
                parts.add("v${record.version}" to if (record.key == latest?.key) ShellTheme.ACCENT else ShellTheme.DIM)
                if (record.key == latest?.key) parts.add("当前最新版" to ShellTheme.ACCENT)
                ShellModel.badgesOf(record, records).forEach { badge ->
                    parts.add(badge to ShellTheme.badgeColor(badge))
                }
                parts.add(("记录于 " + ShellModel.shortCreated(record.created)) to ShellTheme.DIM)
                card.addView(ShellUi.styledLine(context, parts, 13f, bold = true))
                card.addView(ShellUi.spacer(context, 6))
                card.addView(
                    ShellUi.text(context, ShellModel.headingOf(record.body), 16f, ShellTheme.TEXT, bold = true).apply {
                        maxLines = 2
                        ellipsize = android.text.TextUtils.TruncateAt.END
                    },
                )
                val snippet = ShellModel.snippetOf(record.body)
                if (snippet.isNotBlank()) {
                    card.addView(ShellUi.spacer(context, 4))
                    card.addView(
                        ShellUi.text(context, snippet, 13f, ShellTheme.DIM).apply {
                            maxLines = 2
                            ellipsize = android.text.TextUtils.TruncateAt.END
                        },
                    )
                }
                card.addView(ShellUi.spacer(context, 6))
                card.addView(
                    ShellUi.text(context, "发生时间：${record.whenText.ifBlank { "未填" }}", 12f, ShellTheme.DIM),
                )
                content.addView(
                    card,
                    ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, bottom = ShellUi.dp(context, 10)),
                )
            }
        }

        val returnKey = screen.returnKey
        return ShellUi.pageScaffold(
            context,
            "历史版本",
            content,
            showBack = true,
            backLabel = if (returnKey != null) "‹ 返回记录" else "‹ 返回主页",
            onBack = {
                if (returnKey != null) host.showRecord(returnKey) else session.showHome()
            },
        )
    }
}
