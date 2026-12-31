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
        info.addView(ShellUi.text(context, "默认原生加密，兼容旧版明文档案", 16f, ShellTheme.TEXT, bold = true))
        info.addView(ShellUi.spacer(context, 8))
        info.addView(
            ShellUi.text(
                context,
                "· 新建默认加密：选择空文件夹并确认后设置密码，创建加密档案库（MLV1），只写入密文文件，恢复密钥仅展示一次。\n· 加密档案库：输入密码或恢复密钥解锁，保存与修订始终以密文追加，不覆盖历史版本。\n· 旧版明文档案：含 档案格式.md 的旧文件夹仍可直接打开使用，也可在主页显式迁移到独立的新加密目录。",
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
            "应用通过系统文件夹选择器只访问你选定的文件夹，不需要存储权限，也不会扫描其他位置。密码与恢复密钥不会写入应用设置或日志；请务必将恢复密钥离线保存。",
            12f,
            ShellTheme.DIM,
        ).apply { gravity = Gravity.CENTER }
        content.addView(privacy, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        return ShellUi.pageScaffold(context, "", content, showBack = false, showBar = false)
    }
}
