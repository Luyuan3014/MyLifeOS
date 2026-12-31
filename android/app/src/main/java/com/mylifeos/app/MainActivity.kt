package com.mylifeos.app

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsetsController
import android.view.WindowManager
import android.widget.Toast
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher

class MainActivity : Activity() {
    companion object {
        private const val REQ_PICK_TREE = 4101
        private const val REQ_EXPORT = 4102
        private const val REQ_PICK_MIGRATE_TARGET = 4103
        private const val KEY_PENDING_EXPORT = "shell_pending_export"
    }

    private lateinit var session: ShellSession
    private var backCallback: Any? = null

    internal var saveBusyListener: ((Boolean) -> Unit)? = null
    internal var homeLoadingListener: ((Boolean) -> Unit)? = null
    internal var pickerBusy: ((Boolean) -> Unit)? = null
    internal var editorBackHandler: (() -> Unit)? = null

    val records: List<ArchiveRecord> get() = ShellSession.get(this).records

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        session = ShellSession.get(this)
        configureWindow()
        registerPlatformBackCallback()
        session.attach(this)
        val restored = if (savedInstanceState != null) ShellStateCodec.restore(savedInstanceState) else null
        if (savedInstanceState != null) {
            session.pendingExportText = savedInstanceState.getString(KEY_PENDING_EXPORT)
        }
        session.ensureInitialized(restored)
        renderFromSession()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        val encrypted = session.isEncryptedArchive
        ShellStateCodec.save(
            outState,
            if (encrypted) ShellStateCodec.redactForEncrypted(session.screen) else session.screen,
        )
        if (!encrypted) {
            session.pendingExportText?.let { outState.putString(KEY_PENDING_EXPORT, it) }
        }
    }

    override fun onDestroy() {
        unregisterPlatformBackCallback()
        session.detach(this)
        super.onDestroy()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        window.decorView.requestApplyInsets()
    }

    fun saveDraft(draft: Draft) {
        ShellSession.get(this).save(draft)
    }

    fun showRecord(key: String) {
        ShellSession.get(this).showRecord(key)
    }

    fun showHome() {
        ShellSession.get(this).showHome(preserveFilters = true)
    }

    fun showPage(title: String, content: View) {
        val active = ShellSession.get(this)
        homeLoadingListener = null
        pickerBusy = null
        editorBackHandler = null
        (content.parent as? ViewGroup)?.removeView(content)
        active.noteExternalNavigation()
        val page = ShellUi.pageScaffold(this, title, content, showBack = true, onBack = { showHome() })
        setContentView(page)
    }

    fun exportText(text: String) {
        if (text.isBlank()) {
            toast("没有可导出的内容。")
            return
        }
        AlertDialog.Builder(this, R.style.Theme_MyLifeOS_Dialog)
            .setTitle("导出为未加密明文文件？")
            .setMessage(
                "导出的文件是未加密的 UTF-8 明文，离开加密档案库后不再受密码保护，任何能读取它的程序都能打开。\n\n请勿把目标选择当前加密档案库目录内部或其子位置：应用会在写入前解析本机文档 ID 并拒绝库内目标。\n\n注意：系统另存选择器可能会先创建空文件。若因库内目标或位置无法判定被拒绝，应用不会写入也不会删除该文件，请你之后手动核对并移出或清理该空文件。",
            )
            .setPositiveButton("了解，选择库外位置") { _, _ -> startExportPicker(text) }
            .setNegativeButton("取消") { _, _ -> toast("已取消导出，未写入任何文件。") }
            .create()
            .also { dialog ->
                dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                dialog.show()
            }
    }

    private fun startExportPicker(text: String) {
        val active = ShellSession.get(this)
        active.pendingExportText = text
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "text/plain"
            putExtra(Intent.EXTRA_TITLE, ShellModel.defaultExportFileName(text))
        }
        try {
            startActivityForResult(intent, REQ_EXPORT)
        } catch (error: ActivityNotFoundException) {
            active.pendingExportText = null
            toast("系统没有可用的另存对话框。")
        } catch (error: SecurityException) {
            active.pendingExportText = null
            toast("系统拒绝打开另存对话框，请重试。")
        }
    }

    internal fun renderFromSession() {
        saveBusyListener = null
        homeLoadingListener = null
        pickerBusy = null
        editorBackHandler = null
        session.externalPage = false
        val root: View = when (val current = session.screen) {
            ShellScreen.Picker -> ShellPicker.build(this, session)
            is ShellScreen.Home -> ShellHome.build(this, session, current)
            is ShellScreen.Detail -> ShellDetail.build(this, session, current)
            is ShellScreen.History -> ShellHistory.build(this, session, current)
            is ShellScreen.Editor -> ShellEditor.build(this, session, current)
            ShellScreen.FormatDoc -> ShellFormat.build(this, session)
            is ShellScreen.VaultUnlock -> VaultUnlockScreen.build(this, session, current)
            is ShellScreen.CreateVaultPassword -> VaultPasswordSetupScreen.build(this, session, current)
            ShellScreen.VaultRecoveryKey -> VaultRecoveryKeyScreen.build(this, session)
        }
        setContentView(root)
        onSessionBusyChanged()
    }

    internal fun onSessionBusyChanged() {
        saveBusyListener?.invoke(session.saving)
        homeLoadingListener?.invoke(session.loading)
        pickerBusy?.invoke(session.loading)
    }

    internal fun launchTreePicker() {
        if (session.loading) {
            toast("正在读取档案，请稍候。")
            return
        }
        if (session.saving) {
            toast("正在保存记录，请稍候再切换档案。")
            return
        }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                    Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION,
            )
        }
        try {
            startActivityForResult(intent, REQ_PICK_TREE)
        } catch (error: ActivityNotFoundException) {
            toast("系统没有可用的文件夹选择器。")
        } catch (error: SecurityException) {
            toast("系统拒绝打开文件夹选择器，请重试。")
        }
    }

    internal fun launchMigrationTargetPicker() {
        if (session.loading || session.saving) {
            toast("正在处理档案，请稍候。")
            return
        }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                    Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION,
            )
        }
        try {
            startActivityForResult(intent, REQ_PICK_MIGRATE_TARGET)
        } catch (error: ActivityNotFoundException) {
            toast("系统没有可用的文件夹选择器。")
        } catch (error: SecurityException) {
            toast("系统拒绝打开文件夹选择器，请重试。")
        }
    }

    internal fun askCreateArchive(uri: Uri, label: String) {
        if (isFinishing || isDestroyed) return
        AlertDialog.Builder(this, R.style.Theme_MyLifeOS_Dialog)
            .setTitle("新建加密 MyLifeOS 档案库？")
            .setMessage(
                "所选文件夹「$label」是空文件夹。\n\nMyLifeOS 默认新建原生加密档案库（MLV1）：需要设置密码，并在创建完成后离线保存一次性展示的恢复密钥。目录里只会写入加密头与密文对象，不会写入明文记录。\n\n设置密码前不会写入任何文件；取消则保持文件夹为空。",
            )
            .setPositiveButton("设置密码并新建") { _, _ -> session.beginCreateVault(uri) }
            .setNegativeButton("取消") { _, _ -> session.declineCreate() }
            .setOnCancelListener { session.declineCreate() }
            .create()
            .also { dialog ->
                dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                dialog.show()
            }
    }

    internal fun askMigrateLegacy() {
        if (isFinishing || isDestroyed) return
        AlertDialog.Builder(this, R.style.Theme_MyLifeOS_Dialog)
            .setTitle("迁移到独立的新加密档案库？")
            .setMessage(
                "接下来会请你：\n1. 选择一个完全空的新文件夹作为目标；\n2. 为新加密库设置密码；\n3. 离线保存只显示一次的恢复密钥。\n\n迁移会复制全部说明、历史版本与附件原始字节，并在重开后逐字节核对。\n\n原明文目录不会被修改、删除或清空；旧目录里的副本仍然是未加密明文，需你自行妥善保管或处理。",
            )
            .setPositiveButton("选择新空文件夹") { _, _ -> launchMigrationTargetPicker() }
            .setNegativeButton("取消", null)
            .create()
            .also { dialog ->
                dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                dialog.show()
            }
    }

    internal fun alertRecoveryKeyReminder() {
        if (isFinishing || isDestroyed) return
        AlertDialog.Builder(this, R.style.Theme_MyLifeOS_Dialog)
            .setTitle("请先离线保存恢复密钥")
            .setMessage("恢复密钥只显示这一次。请先在上方勾选「我已将恢复密钥离线保存」，再点击「确认已离线保存并进入档案库」。")
            .setPositiveButton("继续保存", null)
            .create()
            .also { dialog ->
                dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                dialog.show()
            }
    }

    internal fun loadAssetText(name: String, onLoaded: (String) -> Unit) {
        session.runIo(
            work = {
                assets.open(name).bufferedReader(Charsets.UTF_8).use { it.readText() }
            },
            onMain = { result ->
                result.fold(
                    onSuccess = { text -> onLoaded(text) },
                    onFailure = { error ->
                        onLoaded("读取内置格式说明失败：${error.message ?: "未知错误"}")
                    },
                )
            },
        )
    }

    override fun onKeyUp(keyCode: Int, event: KeyEvent): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return super.onKeyUp(keyCode, event)
        }
        if (ShellLegacyBack.matches(keyCode, event)) {
            handleBack()
            return true
        }
        return super.onKeyUp(keyCode, event)
    }

    private fun handleBack() {
        if (session.externalPage) {
            showHome()
            return
        }
        val current = session.screen
        if (current is ShellScreen.Editor) {
            val handler = editorBackHandler
            if (handler != null) {
                handler()
            } else {
                session.showHome()
            }
            return
        }
        when (current) {
            ShellScreen.Picker -> if (session.hasArchive) session.showHome() else finish()
            is ShellScreen.Home -> finish()
            is ShellScreen.Detail -> session.showHome()
            is ShellScreen.History -> {
                val returnKey = current.returnKey
                if (returnKey != null) session.showRecord(returnKey) else session.showHome()
            }
            ShellScreen.FormatDoc -> session.showHome()
            is ShellScreen.Editor -> session.showHome()
            is ShellScreen.VaultUnlock -> session.leaveUnlockScreen()
            is ShellScreen.CreateVaultPassword -> session.leavePasswordSetup()
            ShellScreen.VaultRecoveryKey -> session.remindRecoveryKeyConfirmation()
        }
    }

    private fun registerPlatformBackCallback() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val callback = OnBackInvokedCallback { handleBack() }
            backCallback = callback
            window.onBackInvokedDispatcher.registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                callback,
            )
        }
    }

    private fun unregisterPlatformBackCallback() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            (backCallback as? OnBackInvokedCallback)?.let { callback ->
                window.onBackInvokedDispatcher.unregisterOnBackInvokedCallback(callback)
            }
            backCallback = null
        }
    }

    @Suppress("OVERRIDE_DEPRECATION", "DEPRECATION")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        when (requestCode) {
            REQ_PICK_TREE -> {
                if (resultCode != RESULT_OK) {
                    if (session.hasArchive) {
                        toast("已取消切换，仍停留在当前档案。")
                    } else {
                        toast("未选择文件夹，还没有打开档案。")
                    }
                    return
                }
                val uri = requirePersistedTreeUri(data) ?: return
                session.requestOpenUri(uri, fromUser = true)
            }
            REQ_PICK_MIGRATE_TARGET -> {
                if (resultCode != RESULT_OK) {
                    toast("已取消选择迁移目标，仍停留在当前档案。")
                    return
                }
                val uri = requirePersistedTreeUri(data) ?: return
                session.onMigrationTargetPicked(uri)
            }
            REQ_EXPORT -> {
                val text = session.pendingExportText
                session.pendingExportText = null
                val uri = data?.data
                if (resultCode != RESULT_OK || uri == null) {
                    toast("已取消导出，未写入任何文件。")
                    return
                }
                if (text == null) {
                    toast("导出内容已失效，请返回重新确认后再导出。")
                    return
                }
                session.exportTo(uri, text) { error ->
                    if (error == null) {
                        toast("已导出为 UTF-8 无 BOM 文本，未覆盖任何已有文件。")
                    } else {
                        toast(error)
                        if (!isFinishing && !isDestroyed) {
                            AlertDialog.Builder(this, R.style.Theme_MyLifeOS_Dialog)
                                .setTitle("导出未完成")
                                .setMessage(error)
                                .setPositiveButton("我知道了", null)
                                .create()
                                .also { dialog ->
                                    dialog.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                                    dialog.show()
                                }
                        }
                    }
                }
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun configureWindow() {
        val decor = window.decorView
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
            window.statusBarColor = Color.TRANSPARENT
            window.navigationBarColor = Color.TRANSPARENT
            if (Build.VERSION.SDK_INT >= 29) {
                window.isNavigationBarContrastEnforced = false
            }
            val controller = window.insetsController ?: decor.windowInsetsController
            controller?.setSystemBarsAppearance(
                0,
                WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
            )
        } else {
            window.statusBarColor = ShellTheme.BG
            window.navigationBarColor = ShellTheme.BG
            window.decorView.systemUiVisibility = 0
        }
    }

    private fun requirePersistedTreeUri(data: Intent?): Uri? {
        val uri = data?.data
        if (uri == null) {
            toast("没有拿到所选文件夹的位置，请重试。")
            return null
        }
        val grantedRead = data.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0
        val grantedWrite = data.flags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION != 0
        if (!grantedRead || !grantedWrite) {
            toast("未同时获得该文件夹的读写授权，请重新选择并允许读写。")
            return null
        }
        try {
            contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        } catch (error: SecurityException) {
            toast("无法保留该文件夹的持久读写授权，请重新选择并允许读写。")
            return null
        }
        val persistedReadWrite = contentResolver.persistedUriPermissions.any {
            it.uri == uri && it.isReadPermission && it.isWritePermission
        }
        if (!persistedReadWrite) {
            toast("该文件夹的持久读写授权未生效，请重新选择并允许读写。")
            return null
        }
        return uri
    }

    private fun toast(message: String) {
        Toast.makeText(applicationContext, message, Toast.LENGTH_LONG).show()
    }
}

internal object ShellLegacyBack {
    fun matches(keyCode: Int, event: KeyEvent): Boolean =
        keyCode == KeyEvent.KEYCODE_BACK && !event.isCanceled
}
