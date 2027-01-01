package com.mylifeos.app

import android.view.Gravity
import android.view.View
import android.view.ViewGroup

internal object ShellPicker {
    fun build(host: MainActivity, session: ShellSession): View {
        val context = host
        val dp = { value: Int -> ShellUi.dp(context, value) }
        val content = ShellUi.column(context).apply {
            gravity = Gravity.CENTER_HORIZONTAL
        }

        content.addView(ShellUi.text(context, "我的档案", 30f, ShellTheme.TEXT, bold = true))

        val message = session.pickerMessage
        if (!message.isNullOrBlank()) {
            content.addView(ShellUi.spacer(context, 12))
            val warn = ShellUi.card(context, 14, 14f, ShellTheme.WARN_BG, ShellTheme.WARN)
            warn.addView(ShellUi.text(context, message, 13f, ShellTheme.WARN))
            content.addView(warn, ShellUi.params(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        content.addView(ShellUi.spacer(context, 20))

        val create = ShellUi.button(context, "创建加密档案", primary = true) { host.launchTreePicker(create = true) }
        val open = ShellUi.button(context, "打开已有档案") { host.launchTreePicker(create = false) }
        content.addView(create, ShellUi.params())
        content.addView(open, ShellUi.params(top = dp(12)))
        host.pickerBusy = { loading ->
            create.isEnabled = !loading
            open.isEnabled = !loading
        }

        return ShellUi.pageScaffold(context, "", content, showBack = session.hasArchive, showBar = session.hasArchive, onBack = { session.leaveVaultEntry() })
    }
}
