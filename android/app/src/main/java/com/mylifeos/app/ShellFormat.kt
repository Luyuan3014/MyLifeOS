package com.mylifeos.app

import android.view.View
import android.view.ViewGroup

internal object ShellFormat {
    fun build(host: MainActivity, session: ShellSession): View {
        val context = host
        val content = ShellUi.column(context)
        val bodyView = ShellUi.text(context, "正在读取格式说明…", 14f, ShellTheme.TEXT).apply {
            setTextIsSelectable(true)
            setLineSpacing(0f, 1.4f)
        }
        content.addView(bodyView, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        val root = ShellUi.pageScaffold(context, "档案格式说明", content, showBack = true, onBack = { session.showHome() })
        host.loadAssetText("档案格式.md") { text ->
            if (bodyView.isAttachedToWindow) bodyView.text = text
        }
        return root
    }
}
