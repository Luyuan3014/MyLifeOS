package com.mylifeos.app

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.PersistableBundle
import android.text.InputType
import android.view.View
import android.widget.CheckBox
import android.widget.EditText
import android.widget.Toast

private fun secretInput(context: Context, hint: String, passwordStyle: Boolean): EditText {
    val type = if (passwordStyle) {
        InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
    } else {
        InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
    }
    return ShellUi.editText(context, "", hint, multiline = false, inputType = type).apply {
        this.inputType = type
        importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
        isSaveEnabled = false
        if (Build.VERSION.SDK_INT >= 29) setSaveFromParentEnabled(false)
    }
}

private fun autofillSafe(view: View): View {
    view.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
    return view
}

private fun folderLabel(uriString: String): String {
    val uri = Uri.parse(uriString)
    return ShellModel.shortFolderLabel(uri.lastPathSegment ?: uriString)
}

private fun vaultForm(context: Context, uri: String, error: String?) = ShellUi.card(context, 20, 18f).apply {
    autofillSafe(this)
    val folder = ShellUi.text(context, folderLabel(uri), 18f, ShellTheme.TEXT, bold = true).apply {
        setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.ic_folder_open, 0, 0, 0)
        compoundDrawablePadding = ShellUi.dp(context, 10)
    }
    addView(folder, ShellUi.params(bottom = ShellUi.dp(context, 18)))
    if (!error.isNullOrBlank()) {
        addView(ShellUi.text(context, error, 15f, ShellTheme.WARN), ShellUi.params(bottom = ShellUi.dp(context, 12)))
    }
}

internal object VaultUnlockScreen {
    fun build(host: MainActivity, session: ShellSession, screen: ShellScreen.VaultUnlock): View {
        val dp = { value: Int -> ShellUi.dp(host, value) }
        val form = vaultForm(host, screen.uriString, session.unlockMessage)
        val recovery = session.unlockByRecoveryMode
        val input = secretInput(host, if (recovery) "64 位小写十六进制恢复密钥" else "输入密码", passwordStyle = !recovery)
        val modes = ShellUi.row(host)
        fun selectMode(byRecovery: Boolean) {
            if (recovery == byRecovery) return
            input.text.clear()
            session.unlockByRecoveryMode = byRecovery
            session.unlockMessage = null
            host.renderFromSession()
        }
        val passwordTab = ShellUi.chip(host, "密码", !recovery) { selectMode(false) }
        val recoveryTab = ShellUi.chip(host, "恢复密钥", recovery) { selectMode(true) }
        modes.addView(passwordTab, ShellUi.params(0, end = dp(5)).apply { weight = 1f })
        modes.addView(recoveryTab, ShellUi.params(0, start = dp(5)).apply { weight = 1f })
        form.addView(modes, ShellUi.params())
        form.addView(input, ShellUi.params(top = dp(16)))
        val unlock = ShellUi.button(host, "解锁", primary = true) {
            val value = input.text.toString()
            input.text.clear()
            if (value.isEmpty()) {
                input.error = if (recovery) "请输入恢复密钥" else "请输入密码"
            } else if (recovery) {
                session.unlockVault(screen.uriString, recoveryHex = value)
            } else {
                session.unlockVault(screen.uriString, password = value)
            }
        }
        form.addView(unlock, ShellUi.params(top = dp(16)))
        host.pickerBusy = { busy ->
            passwordTab.isEnabled = !busy
            recoveryTab.isEnabled = !busy
            input.isEnabled = !busy
            unlock.isEnabled = !busy
            unlock.text = if (busy) "正在解锁…" else "解锁"
        }
        return ShellUi.pageScaffold(
            host, "解锁档案", form, showBack = true, backLabel = "‹ 返回",
            onBack = { session.leaveVaultEntry() },
        )
    }
}

internal object VaultPasswordSetupScreen {
    fun build(host: MainActivity, session: ShellSession, screen: ShellScreen.CreateVaultPassword): View {
        val context = host
        val dp = { value: Int -> ShellUi.dp(context, value) }
        val form = vaultForm(context, screen.targetUriString, session.passwordSetupError)
        val first = secretInput(context, "设置密码（至少 12 个字符）", passwordStyle = true)
        val second = secretInput(context, "再次输入密码", passwordStyle = true)
        form.addView(first, ShellUi.params())
        form.addView(second, ShellUi.params(top = dp(10)))

        form.addView(
            ShellUi.text(context, "请离线保存下一步显示的恢复密钥。密码和密钥都丢失后，档案将无法找回。", 15f, ShellTheme.WARN),
            ShellUi.params(top = dp(14)),
        )

        val submitButton = ShellUi.button(
            context,
            "创建加密档案",
            primary = true,
        ) {
            val p = first.text.toString()
            val c = second.text.toString()
            first.text.clear()
            second.text.clear()
            session.submitVaultPassword(screen, p, c)
        }
        form.addView(submitButton, ShellUi.params(top = dp(14)))

        host.pickerBusy = { busy ->
            submitButton.isEnabled = !busy
            submitButton.text = if (busy) "正在创建，请勿关闭应用…" else "创建加密档案"
            first.isEnabled = !busy
            second.isEnabled = !busy
        }

        return ShellUi.pageScaffold(
            context,
            "设置密码",
            form,
            showBack = true,
            backLabel = "‹ 返回",
            onBack = { session.leaveVaultEntry() },
        )
    }
}

internal object VaultRecoveryKeyScreen {
    fun build(host: MainActivity, session: ShellSession): View {
        val context = host
        val dp = { value: Int -> ShellUi.dp(context, value) }
        val content = ShellUi.column(context)
        val keyChars = session.pendingRecoveryKey

        if (keyChars == null) {
            val card = ShellUi.card(context, 16, 16f)
            card.addView(ShellUi.text(context, "恢复密钥已不在本页内存中", 16f, ShellTheme.TEXT, bold = true))
            card.addView(ShellUi.text(context, "为保护凭据，恢复密钥不会跨进程恢复；你仍可使用密码解锁档案。", 14f, ShellTheme.DIM))
            card.addView(ShellUi.button(context, "继续", primary = true) { session.confirmRecoveryKeySaved() }, ShellUi.params(top = dp(12)))
            content.addView(card, ShellUi.params())
            return ShellUi.pageScaffold(context, "恢复密钥", content, showBack = false)
        }

        val keyText = String(keyChars)
        val warn = ShellUi.card(context, 16, 16f, ShellTheme.WARN_BG, ShellTheme.WARN)
        warn.addView(ShellUi.text(context, "恢复密钥只显示这一次", 18f, ShellTheme.WARN, bold = true))
        warn.addView(ShellUi.spacer(context, 8))
        warn.addView(
            ShellUi.text(
                context,
                "请抄写并离线保管。密码和密钥都丢失后，档案将无法找回。",
                15f,
                ShellTheme.TEXT,
            ),
        )
        content.addView(warn, ShellUi.params())

        val keyCard = ShellUi.card(context, 16, 16f)
        val keyView = ShellUi.text(context, keyText, 18f, ShellTheme.ACCENT, bold = true).apply {
            typeface = Typeface.MONOSPACE
            setTextIsSelectable(true)
            contentDescription = "恢复密钥"
        }
        keyCard.addView(keyView, ShellUi.params())
        val copyButton = ShellUi.button(context, "复制恢复密钥") {
            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            if (clipboard != null) {
                val clip = ClipData.newPlainText("MyLifeOS 恢复密钥", keyText)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    clip.description.extras = PersistableBundle().apply {
                        putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true)
                    }
                }
                clipboard.setPrimaryClip(clip)
                Toast.makeText(context, "已复制。粘贴到离线介质后请清空剪贴板。", Toast.LENGTH_LONG).show()
            } else {
                Toast.makeText(context, "当前系统不支持剪贴板，请手动抄写。", Toast.LENGTH_LONG).show()
            }
        }
        keyCard.addView(copyButton, ShellUi.params(top = dp(12)))
        content.addView(keyCard, ShellUi.params(top = dp(14)))

        val check = CheckBox(context).apply {
            text = "我已离线保存恢复密钥"
            setTextColor(ShellTheme.TEXT)
            textSize = 15f
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            isSaveEnabled = false
        }
        content.addView(check, ShellUi.params(top = dp(16)))

        val confirm = ShellUi.button(context, "进入档案", primary = true) {
            keyView.text = ""
            session.confirmRecoveryKeySaved()
        }
        val syncEnabled = {
            confirm.isEnabled = check.isChecked
            confirm.alpha = if (check.isChecked) 1f else 0.45f
        }
        check.setOnCheckedChangeListener { _, _ -> syncEnabled() }
        syncEnabled()
        content.addView(confirm, ShellUi.params(top = dp(10)))

        return ShellUi.pageScaffold(
            context,
            "离线保存恢复密钥",
            content,
            showBack = true,
            backLabel = "‹ 返回",
            onBack = { session.remindRecoveryKeyConfirmation() },
        )
    }
}
