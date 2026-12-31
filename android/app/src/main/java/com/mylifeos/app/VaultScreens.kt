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
import android.view.ViewGroup
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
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

internal object VaultUnlockScreen {
    fun build(host: MainActivity, session: ShellSession, screen: ShellScreen.VaultUnlock): View {
        val context = host
        val dp = { value: Int -> ShellUi.dp(context, value) }
        val content = ShellUi.column(context)

        val info = ShellUi.card(context, 16, 16f)
        info.addView(ShellUi.text(context, "加密档案库（MLV1）", 16f, ShellTheme.ACCENT, bold = true))
        info.addView(ShellUi.spacer(context, 8))
        info.addView(
            ShellUi.text(
                context,
                "所选文件夹包含 vault.mlv 加密档案头。请使用密码或 64 位小写十六进制恢复密钥解锁；未解锁不会读取或修改任何记录，也不会降级按明文处理。\n目录位置：${folderLabel(screen.uriString)}",
                14f,
                ShellTheme.DIM,
            ),
        )
        content.addView(info, ShellUi.params())

        val message = session.unlockMessage
        if (!message.isNullOrBlank()) {
            content.addView(ShellUi.spacer(context, 12))
            val warn = ShellUi.card(context, 14, 14f, ShellTheme.WARN_BG, ShellTheme.WARN)
            warn.addView(ShellUi.text(context, message, 14f, ShellTheme.WARN))
            content.addView(warn, ShellUi.params())
        }

        if (session.hasArchive) {
            content.addView(ShellUi.spacer(context, 12))
            val keepCard = ShellUi.card(context, 14, 14f, ShellTheme.SURFACE, ShellTheme.ACCENT)
            keepCard.addView(
                ShellUi.text(
                    context,
                    "当前已解锁档案仍安全保留在内存中；新档案只有在成功解锁并完整认证后才会替换它。",
                    13f,
                    ShellTheme.DIM,
                ),
            )
            keepCard.addView(
                ShellUi.button(context, "放弃切换，返回当前已解锁档案") { session.leaveUnlockScreen() },
                ShellUi.params(top = dp(10)),
            )
            content.addView(keepCard, ShellUi.params())
        }

        content.addView(ShellUi.spacer(context, 14))
        val tabRow = ShellUi.row(context)
        val passwordBox = ShellUi.column(context)
        val recoveryBox = ShellUi.column(context)

        val passwordBtn = secretInput(context, "输入密码（区分大小写与空格）", passwordStyle = true)
        val recoveryEdit = secretInput(context, "64 位小写十六进制恢复密钥", passwordStyle = false)
        autofillSafe(passwordBox)
        autofillSafe(recoveryBox)

        passwordBox.addView(
            passwordBtn,
            ShellUi.params(),
        )
        passwordBox.addView(
            ShellUi.text(context, "密码不做 trim 或 Unicode 归一化。不会保存到设置、日志或界面恢复状态中。", 12f, ShellTheme.DIM),
            ShellUi.params(top = dp(8)),
        )
        val unlockPasswordButton = ShellUi.button(context, "使用密码解锁", primary = true) {
            val value = passwordBtn.text.toString()
            passwordBtn.text.clear()
            recoveryEdit.text.clear()
            if (value.isEmpty()) {
                session.unlockMessage = "请输入密码。"
                host.renderFromSession()
            } else {
                session.unlockVault(screen.uriString, password = value)
            }
        }
        passwordBox.addView(unlockPasswordButton, ShellUi.params(top = dp(12)))

        recoveryBox.addView(recoveryEdit, ShellUi.params())
        recoveryBox.addView(
            ShellUi.text(
                context,
                "须严格为 64 位 0-9、a-f 小写字符（建库或迁移时展示过一次），不含空格或 0x 前缀。",
                12f,
                ShellTheme.DIM,
            ),
            ShellUi.params(top = dp(8)),
        )
        val unlockRecoveryButton = ShellUi.button(context, "使用恢复密钥解锁", primary = true) {
            val value = recoveryEdit.text.toString()
            passwordBtn.text.clear()
            recoveryEdit.text.clear()
            session.unlockVault(screen.uriString, recoveryHex = value)
        }
        recoveryBox.addView(unlockRecoveryButton, ShellUi.params(top = dp(12)))

        val modeStatus = ShellUi.text(context, "", 13f, ShellTheme.WARN).apply {
            visibility = if (session.loading) View.VISIBLE else View.GONE
        }

        val passwordModeButton = ShellUi.button(context, "密码解锁", primary = true)
        val recoveryModeButton = ShellUi.button(context, "恢复密钥解锁")
        passwordModeButton.setOnClickListener {
            passwordBtn.text.clear()
            recoveryEdit.text.clear()
            passwordBox.visibility = View.VISIBLE
            recoveryBox.visibility = View.GONE
            session.unlockByRecoveryMode = false
            passwordModeButton.alpha = 1f
            recoveryModeButton.alpha = 0.55f
        }
        recoveryModeButton.setOnClickListener {
            passwordBtn.text.clear()
            recoveryEdit.text.clear()
            passwordBox.visibility = View.GONE
            recoveryBox.visibility = View.VISIBLE
            session.unlockByRecoveryMode = true
            passwordModeButton.alpha = 0.55f
            recoveryModeButton.alpha = 1f
        }
        passwordModeButton.alpha = if (!session.unlockByRecoveryMode) 1f else 0.55f
        recoveryModeButton.alpha = if (session.unlockByRecoveryMode) 1f else 0.55f
        tabRow.addView(passwordModeButton, ShellUi.params(0, ViewGroup.LayoutParams.WRAP_CONTENT, end = dp(6)).apply { weight = 1f })
        tabRow.addView(recoveryModeButton, ShellUi.params(0, ViewGroup.LayoutParams.WRAP_CONTENT, start = dp(6)).apply { weight = 1f })

        content.addView(tabRow, ShellUi.params(top = dp(4)))
        content.addView(passwordBox, ShellUi.params(top = dp(12)))
        content.addView(recoveryBox, ShellUi.params(top = dp(12)))
        content.addView(modeStatus, ShellUi.params(top = dp(10)))

        val showPassword = !session.unlockByRecoveryMode
        passwordBox.visibility = if (showPassword) View.VISIBLE else View.GONE
        recoveryBox.visibility = if (showPassword) View.GONE else View.VISIBLE

        val busyHandler: (Boolean) -> Unit = { busy ->
            unlockPasswordButton.isEnabled = !busy
            unlockRecoveryButton.isEnabled = !busy
            passwordModeButton.isEnabled = !busy
            recoveryModeButton.isEnabled = !busy
            val alpha = if (busy) 0.55f else 1f
            unlockPasswordButton.alpha = alpha
            unlockRecoveryButton.alpha = alpha
            modeStatus.text = if (busy) "正在派生密钥并认证全部加密对象，请稍候…" else ""
            modeStatus.visibility = if (busy) View.VISIBLE else View.GONE
        }
        host.pickerBusy = busyHandler
        busyHandler(session.loading)

        return ShellUi.pageScaffold(
            context,
            "解锁加密档案库",
            content,
            showBack = true,
            backLabel = if (session.hasArchive) "‹ 返回当前档案" else "‹ 选择其他目录",
            onBack = { session.leaveUnlockScreen() },
        )
    }
}

internal object VaultPasswordSetupScreen {
    fun build(host: MainActivity, session: ShellSession, screen: ShellScreen.CreateVaultPassword): View {
        val context = host
        val dp = { value: Int -> ShellUi.dp(context, value) }
        val content = ShellUi.column(context)
        autofillSafe(content)

        val info = ShellUi.card(context, 16, 16f)
        if (screen.forMigration) {
            info.addView(ShellUi.text(context, "显式迁移到独立的新加密目录", 16f, ShellTheme.ACCENT, bold = true))
            info.addView(ShellUi.spacer(context, 8))
            info.addView(
                ShellUi.text(
                    context,
                    "将明文旧档案「${screen.sourceLabel}」的全部说明、所有历史版本与附件原始字节迁移到你刚选择的空文件夹。\n\n· 源目录只读：不修改、不删除、不清空源内任何文件。\n· 目标独立：只写入 vault.mlv 和 .enc 密文对象，不写入明文记录。\n· 逐字节核对：全部写入后重新打开新库，用密码与恢复密钥核对并逐文件与源比较原始字节，全部一致才报告成功。\n· 旧副本仍为明文：迁移不会把旧目录变成加密目录，旧副本仍是明文。",
                    14f,
                    ShellTheme.DIM,
                ),
            )
        } else {
            info.addView(ShellUi.text(context, "新建原生加密档案库（MLV1）", 16f, ShellTheme.ACCENT, bold = true))
            info.addView(ShellUi.spacer(context, 8))
            info.addView(
                ShellUi.text(
                    context,
                    "将在所选空文件夹中创建加密档案库。磁盘上只会有加密头文件 vault.mlv 和密文对象（64 位 hex 命名的 .enc），说明与记录加密保存，不产生明文档案文件。\n目录位置：${folderLabel(screen.targetUriString)}",
                    14f,
                    ShellTheme.DIM,
                ),
            )
        }
        content.addView(info, ShellUi.params())

        val errorText = session.passwordSetupError
        if (!errorText.isNullOrBlank()) {
            content.addView(ShellUi.spacer(context, 12))
            val errCard = ShellUi.card(context, 14, 14f, ShellTheme.WARN_BG, ShellTheme.WARN)
            errCard.addView(ShellUi.text(context, errorText, 14f, ShellTheme.WARN))
            content.addView(errCard, ShellUi.params())
        }

        content.addView(ShellUi.spacer(context, 14))
        val form = ShellUi.card(context, 16, 16f)
        autofillSafe(form)
        form.addView(ShellUi.text(context, "密码规则：至少 12 个 Unicode 字符（码点），UTF-8 编码不超过 1024 字节，不能含 NUL 字符。首尾空格会原样计入。", 13f, ShellTheme.DIM))
        val first = secretInput(context, "设置密码", passwordStyle = true)
        val second = secretInput(context, "再次输入密码确认", passwordStyle = true)
        form.addView(first, ShellUi.params(top = dp(12)))
        form.addView(second, ShellUi.params(top = dp(10)))

        val warn = ShellUi.card(context, 14, 14f, ShellTheme.WARN_BG, ShellTheme.WARN)
        warn.addView(
            ShellUi.text(
                context,
                "重要：应用无法找回或重置密码，也不会把密码保存到任何文件。下一步会展示一次恢复密钥，请准备好离线记录介质。",
                13f,
                ShellTheme.WARN,
            ),
        )
        form.addView(warn, ShellUi.params(top = dp(12)))

        val submitButton = ShellUi.button(
            context,
            if (screen.forMigration) "开始迁移、加密并逐字节核对" else "创建加密档案库",
            primary = true,
        ) {
            val p = first.text.toString()
            val c = second.text.toString()
            first.text.clear()
            second.text.clear()
            session.submitVaultPassword(screen, p, c)
        }
        form.addView(submitButton, ShellUi.params(top = dp(14)))
        content.addView(form, ShellUi.params())

        val busyText = ShellUi.text(
            context,
            "正在派生密钥、写入密文并做重开逐字节核对，请勿关闭应用或移除存储…",
            13f,
            ShellTheme.WARN,
        )
        content.addView(busyText, ShellUi.params(top = dp(12)))

        val busyHandler: (Boolean) -> Unit = { busy ->
            submitButton.isEnabled = !busy
            submitButton.alpha = if (busy) 0.55f else 1f
            first.isEnabled = !busy
            second.isEnabled = !busy
            busyText.visibility = if (busy) View.VISIBLE else View.GONE
        }
        host.pickerBusy = busyHandler
        busyHandler(session.loading)

        return ShellUi.pageScaffold(
            context,
            if (screen.forMigration) "迁移到加密档案库" else "设置新档案密码",
            content,
            showBack = true,
            backLabel = "‹ 返回",
            onBack = { session.leavePasswordSetup() },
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
                "· 请立即把下面 64 位小写十六进制字符抄写到纸张或其他离线介质。\n· 不要只保存在这台手机、相册或聊天记录里（本页已禁止截屏）。\n· 离开本页后应用会从内存擦除恢复密钥，之后永远无法再次查看。\n· 如果忘记密码且没有恢复密钥，你的加密档案将无法解锁。",
                14f,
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
        val copyButton = ShellUi.button(context, "复制（启用系统敏感剪贴板标记）") {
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
            text = "我已将上方恢复密钥离线保存到安全位置（如纸张），明白它只显示这一次。"
            setTextColor(ShellTheme.TEXT)
            textSize = 15f
            importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            isSaveEnabled = false
        }
        content.addView(check, ShellUi.params(top = dp(16)))

        val confirm = ShellUi.button(context, "确认已离线保存并进入档案库", primary = true) {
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
