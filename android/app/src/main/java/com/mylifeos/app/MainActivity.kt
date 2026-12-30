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
        ShellStateCodec.save(outState, session.screen)
        session.pendingExportText?.let { outState.putString(KEY_PENDING_EXPORT, it) }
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

    internal fun askCreateArchive(uri: Uri, label: String) {
        if (isFinishing || isDestroyed) return
        AlertDialog.Builder(this, R.style.Theme_MyLifeOS_Dialog)
            .setTitle("新建 MyLifeOS 档案？")
            .setMessage(
                "所选文件夹「$label」里还没有 MyLifeOS 档案说明。\n\n确认后会在这个文件夹里新建一份档案并写入档案格式说明；不会删除或改动其他文件。\n\n只有点「新建档案」才会写入。",
            )
            .setPositiveButton("新建档案") { _, _ -> session.createArchive(uri) }
            .setNegativeButton("取消") { _, _ -> session.declineCreate() }
            .setOnCancelListener { session.declineCreate() }
            .create()
            .show()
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
                val uri = data?.data
                if (uri == null) {
                    toast("没有拿到所选文件夹的位置，请重试。")
                    return
                }
                val grantedRead = data.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0
                val grantedWrite = data.flags and Intent.FLAG_GRANT_WRITE_URI_PERMISSION != 0
                if (!grantedRead || !grantedWrite) {
                    toast("未同时获得该文件夹的读写授权，请重新选择并允许读写。")
                    return
                }
                try {
                    contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                } catch (error: SecurityException) {
                    toast("无法保留该文件夹的持久读写授权，请重新选择并允许读写。")
                    return
                }
                val persistedReadWrite = contentResolver.persistedUriPermissions.any {
                    it.uri == uri && it.isReadPermission && it.isWritePermission
                }
                if (!persistedReadWrite) {
                    toast("该文件夹的持久读写授权未生效，请重新选择并允许读写。")
                    return
                }
                session.requestOpenUri(uri, fromUser = true)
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
                    }
                }
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun configureWindow() {
        val decor = window.decorView
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS)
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

    private fun toast(message: String) {
        Toast.makeText(applicationContext, message, Toast.LENGTH_LONG).show()
    }
}

internal object ShellLegacyBack {
    fun matches(keyCode: Int, event: KeyEvent): Boolean =
        keyCode == KeyEvent.KEYCODE_BACK && !event.isCanceled
}
