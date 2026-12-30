package com.mylifeos.app

import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.LinearLayout

internal object ShellPicker {
    fun build(host: MainActivity, session: ShellSession): View {
        val context = host
        val dp = { value: Int -> ShellUi.dp(context, value) }
        val content = ShellUi.column(context).apply {
            gravity = Gravity.CENTER_HORIZONTAL
        }

        val logo = ImageView(context).apply {
            setImageResource(R.drawable.ic_brand_mark)
            contentDescription = "MyLifeOS 标志"
        }
        content.addView(logo, ShellUi.params(dp(72), dp(72), top = dp(20)))

        val title = ShellUi.text(context, "MyLifeOS", 30f, ShellTheme.TEXT, bold = true).apply {
            gravity = Gravity.CENTER
        }
        content.addView(title, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, top = dp(12)))
        val subtitle = ShellUi.text(context, "私人档案 · 由你保管", 15f, ShellTheme.ACCENT, bold = true).apply {
            gravity = Gravity.CENTER
        }
        content.addView(subtitle, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, top = dp(4)))
        content.addView(ShellUi.spacer(context, 20))

        val info = ShellUi.card(context, 16, 16f)
        info.addView(ShellUi.text(context, "一份档案，就是一个普通文件夹", 16f, ShellTheme.TEXT, bold = true))
        info.addView(ShellUi.spacer(context, 8))
        info.addView(
            ShellUi.text(
                context,
                "记录保存为 UTF-8 Markdown 文件（编号.版本.md），没有网络也能阅读；随时可以整份复制、备份，或换一个应用打开。\n\n· 选择已有档案的文件夹：读取其中内容，不会改动其他文件。\n· 选择空文件夹：会先征得你的确认，再写入档案格式说明并新建档案。",
                14f,
                ShellTheme.DIM,
            ),
        )
        content.addView(info, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        val message = session.pickerMessage
        if (!message.isNullOrBlank()) {
            content.addView(ShellUi.spacer(context, 12))
            val warn = ShellUi.card(context, 14, 14f, ShellTheme.WARN_BG, ShellTheme.WARN)
            warn.addView(ShellUi.text(context, message, 13f, ShellTheme.WARN))
            content.addView(warn, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        content.addView(ShellUi.spacer(context, 20))

        val pickButton = ShellUi.button(context, "选择档案文件夹", primary = true) { host.launchTreePicker() }
        content.addView(pickButton, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        val status = ShellUi.text(context, "正在读取所选目录…", 13f, ShellTheme.WARN).apply {
            gravity = Gravity.CENTER
            visibility = if (session.loading) View.VISIBLE else View.GONE
        }
        content.addView(status, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, top = dp(10)))
        host.pickerBusy = { loading ->
            pickButton.isEnabled = !loading
            pickButton.alpha = if (loading) 0.55f else 1f
            status.visibility = if (loading) View.VISIBLE else View.GONE
        }

        content.addView(ShellUi.spacer(context, 14))
        val privacy = ShellUi.text(
            context,
            "应用通过系统文件夹选择器只访问你选定的文件夹，不需要存储权限，也不会扫描其他位置。档案没有加密，请自行保护存储位置。",
            12f,
            ShellTheme.DIM,
        ).apply { gravity = Gravity.CENTER }
        content.addView(privacy, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        return ShellUi.pageScaffold(context, "", content, showBack = false, showBar = false)
    }
}
