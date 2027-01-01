package com.mylifeos.app

import android.view.Gravity
import android.view.View
import android.widget.ImageView

internal object ShellPicker {
    fun build(host: MainActivity, session: ShellSession): View {
        val context = host
        val dp = { value: Int -> ShellUi.dp(context, value) }
        val content = ShellUi.card(context, 24, 22f).apply {
            gravity = Gravity.CENTER_HORIZONTAL
            minimumWidth = dp(396)
        }

        content.addView(ImageView(context).apply {
            setImageResource(R.drawable.ic_vault)
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }, ShellUi.params(dp(96), dp(96), top = dp(8)))
        val title = ShellUi.text(context, "我的档案", 28f, ShellTheme.TEXT, bold = true).apply {
            gravity = Gravity.CENTER
            isAccessibilityHeading = true
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        content.addView(title, ShellUi.params(top = dp(16), bottom = dp(24)))

        val create = ShellUi.button(context, "创建加密档案", primary = true) { host.launchTreePicker(create = true) }
        val open = ShellUi.button(context, "打开已有档案") { host.launchTreePicker(create = false) }
        create.setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_folder_create, 0, 0, 0)
        open.setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_folder_open, 0, 0, 0)
        content.addView(create, ShellUi.params())
        content.addView(open, ShellUi.params(top = dp(12)))
        val error = session.pickerMessage?.let { message ->
            ShellUi.text(context, message, 15f, ShellTheme.WARN).apply {
                accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_ASSERTIVE
            }
        }
        if (error != null) content.addView(error, ShellUi.params(top = dp(16)))
        if (session.hasArchive) {
            content.addView(ShellUi.textButton(context, "返回当前档案") { session.leaveVaultEntry() }, ShellUi.params(top = dp(8)))
        }
        host.pickerBusy = { loading ->
            title.text = if (loading) "正在读取…" else "我的档案"
            error?.visibility = if (loading) View.GONE else View.VISIBLE
            create.isEnabled = !loading
            open.isEnabled = !loading
            create.alpha = if (loading) 0.55f else 1f
            open.alpha = create.alpha
        }

        return ShellUi.pageScaffold(context, "", content, showBack = false, showBar = false)
    }
}
