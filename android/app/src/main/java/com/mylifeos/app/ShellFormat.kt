package com.mylifeos.app

import android.view.View
import android.view.ViewGroup

internal object ShellFormat {
    fun build(host: MainActivity, session: ShellSession): View {
        val context = host
        val content = ShellUi.column(context)
        content.addView(
            ShellUi.text(
                context,
                "以下为随应用打包的《档案格式》原文，来自仓库根目录并在构建时原样复制。旧版明文档案文件夹里有同名说明文件；加密档案库中的说明文件已作为密文对象保存在库内。",
                13f,
                ShellTheme.DIM,
            ),
        )
        content.addView(ShellUi.spacer(context, 12))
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
