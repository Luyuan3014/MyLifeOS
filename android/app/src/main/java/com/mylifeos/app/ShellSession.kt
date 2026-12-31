package com.mylifeos.app

import android.content.ContentResolver
import android.content.Context
import android.content.SharedPreferences
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import android.widget.Toast
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

internal class ShellSession private constructor(private val appContext: Context) {
    companion object {
        private const val PREFS = "mylifeos_shell"
        private const val KEY_ARCHIVE_URI = "archive_uri"

        @Volatile
        private var instance: ShellSession? = null

        fun get(context: Context): ShellSession {
            val existing = instance
            if (existing != null) return existing
            synchronized(this) {
                val again = instance
                if (again != null) return again
                return ShellSession(context.applicationContext).also { instance = it }
            }
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private val io: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "mylifeos-shell-io").apply { isDaemon = true }
    }
    private val prefs: SharedPreferences = appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private var host: MainActivity? = null
    private var store: ArchiveStore? = null
    private var initialized = false
    private var openGeneration = 0L
    private var navigationSeq = 0L
    private var lastHomeQuery: String = ""
    private var lastHomeKind: String = ShellModel.FILTER_ALL

    var archiveUri: Uri? = null
        private set
    var archiveLabel: String = ""
        private set
    var records: List<ArchiveRecord> = emptyList()
        private set
    var screen: ShellScreen = ShellScreen.Picker
    var pickerMessage: String? = null
    var loading: Boolean = false
        private set
    var saving: Boolean = false
        private set
    var pendingExportText: String? = null
    var externalPage: Boolean = false

    val hasArchive: Boolean get() = store != null

    fun attach(activity: MainActivity) {
        host = activity
    }

    fun detach(activity: MainActivity) {
        if (host === activity) host = null
    }

    fun ensureInitialized(restoredScreen: ShellScreen?) {
        if (initialized) return
        initialized = true
        val saved = prefs.getString(KEY_ARCHIVE_URI, null)
        if (saved != null) {
            val uri = Uri.parse(saved)
            if (hasPersistedAccess(uri)) {
                archiveUri = uri
                archiveLabel = labelOf(uri)
                if (restoredScreen != null) {
                    screen = restoredScreen
                    if (restoredScreen is ShellScreen.Home) {
                        lastHomeQuery = restoredScreen.query
                        lastHomeKind = restoredScreen.kind
                    }
                } else {
                    screen = ShellScreen.Home()
                }
                openInBackground(uri, create = false, userInitiated = false, navigateOnSuccess = false)
            } else {
                prefs.edit().remove(KEY_ARCHIVE_URI).apply()
                archiveUri = null
                archiveLabel = ""
                pickerMessage = "上次档案文件夹的持久读写授权已失效或被撤销，请重新选择并允许读写。档案内容没有被改动。"
                screen = ShellScreen.Picker
            }
        } else if (restoredScreen == null || restoredScreen == ShellScreen.Picker) {
            screen = ShellScreen.Picker
        } else {
            pickerMessage = "还没有选择档案文件夹，请先选择。"
            screen = ShellScreen.Picker
        }
    }

    private fun hasPersistedAccess(uri: Uri): Boolean =
        appContext.contentResolver.persistedUriPermissions.any { it.uri == uri && it.isReadPermission && it.isWritePermission }

    private fun labelOf(uri: Uri): String =
        ShellModel.shortFolderLabel(uri.lastPathSegment ?: uri.toString())

    fun requestOpenUri(uri: Uri, fromUser: Boolean) {
        if (saving) {
            Toast.makeText(appContext, "正在保存记录，请稍候再切换档案。", Toast.LENGTH_SHORT).show()
            return
        }
        openInBackground(uri, create = false, userInitiated = fromUser, navigateOnSuccess = true)
    }

    fun createArchive(uri: Uri) {
        if (saving) {
            Toast.makeText(appContext, "正在保存记录，请稍候再新建档案。", Toast.LENGTH_SHORT).show()
            return
        }
        openInBackground(uri, create = true, userInitiated = true, navigateOnSuccess = true)
    }

    fun declineCreate() {
        if (store == null) {
            pickerMessage = "已取消新建档案，所选文件夹没有被写入任何内容。"
            screen = ShellScreen.Picker
            navigationSeq++
            host?.renderFromSession()
        } else {
            Toast.makeText(appContext, "已取消新建，仍停留在当前档案。", Toast.LENGTH_SHORT).show()
            host?.onSessionBusyChanged()
        }
    }

    private fun openInBackground(uri: Uri, create: Boolean, userInitiated: Boolean, navigateOnSuccess: Boolean) {
        val generation = ++openGeneration
        loading = true
        host?.onSessionBusyChanged()
        io.execute {
            val result = runCatching {
                val openedStore = ArchiveStore(appContext, uri)
                val snapshot = openedStore.open(create)
                Pair(openedStore, snapshot)
            }
            main.post {
                if (generation != openGeneration) return@post
                loading = false
                result.fold(
                    onSuccess = { (openedStore, snapshot) ->
                        val label = labelOf(uri)
                        val switched = store != null && archiveUri != uri
                        store = openedStore
                        archiveUri = uri
                        archiveLabel = label
                        records = snapshot
                        pickerMessage = null
                        prefs.edit().putString(KEY_ARCHIVE_URI, uri.toString()).apply()
                        if (navigateOnSuccess) {
                            externalPage = false
                            lastHomeQuery = ""
                            lastHomeKind = ShellModel.FILTER_ALL
                            screen = ShellScreen.Home()
                            navigationSeq++
                            host?.renderFromSession()
                            if (userInitiated || switched) {
                                Toast.makeText(appContext, "已打开档案「$label」", Toast.LENGTH_SHORT).show()
                            }
                        } else if (externalPage) {
                            host?.onSessionBusyChanged()
                        } else {
                            host?.renderFromSession()
                        }
                    },
                    onFailure = { error ->
                        if (error is NeedsCreation) {
                            host?.onSessionBusyChanged()
                            host?.askCreateArchive(uri, labelOf(uri))
                        } else {
                            val message = chineseError(error, "打开档案失败")
                            if (store == null) {
                                pickerMessage = "无法打开所选文件夹：$message"
                                screen = ShellScreen.Picker
                                navigationSeq++
                                host?.renderFromSession()
                            } else {
                                Toast.makeText(
                                    appContext,
                                    "未能打开所选文件夹，已保留当前档案：$message",
                                    Toast.LENGTH_LONG,
                                ).show()
                                host?.onSessionBusyChanged()
                            }
                        }
                    },
                )
            }
        }
    }

    fun refresh() {
        val currentStore = store
        if (currentStore == null) {
            Toast.makeText(appContext, "还没有打开档案，请先选择档案文件夹。", Toast.LENGTH_SHORT).show()
            return
        }
        if (loading) {
            Toast.makeText(appContext, "正在读取，请稍候。", Toast.LENGTH_SHORT).show()
            return
        }
        if (saving) {
            Toast.makeText(appContext, "正在保存记录，请稍候再刷新。", Toast.LENGTH_SHORT).show()
            return
        }
        loading = true
        host?.onSessionBusyChanged()
        val generation = openGeneration
        io.execute {
            val result = runCatching { currentStore.open(false) }
            main.post {
                if (generation != openGeneration || store !== currentStore) return@post
                loading = false
                result.fold(
                    onSuccess = { snapshot ->
                        records = snapshot
                        val currentScreen = screen
                        if (currentScreen is ShellScreen.Detail && ShellModel.findByKey(snapshot, currentScreen.key) == null) {
                            externalPage = false
                            screen = homeScreen(preserveFilters = true)
                            navigationSeq++
                            Toast.makeText(appContext, "已只读刷新；之前查看的记录已不在档案中，已返回主页。", Toast.LENGTH_LONG).show()
                            host?.renderFromSession()
                        } else if (externalPage || currentScreen is ShellScreen.Editor) {
                            Toast.makeText(appContext, "已只读刷新，未写入任何文件。", Toast.LENGTH_SHORT).show()
                            host?.onSessionBusyChanged()
                        } else {
                            Toast.makeText(appContext, "已只读刷新，未写入任何文件。", Toast.LENGTH_SHORT).show()
                            host?.renderFromSession()
                        }
                    },
                    onFailure = { error ->
                        Toast.makeText(
                            appContext,
                            "刷新失败，仍显示上次读取的内容：${chineseError(error, "读取档案失败")}",
                            Toast.LENGTH_LONG,
                        ).show()
                        host?.onSessionBusyChanged()
                    },
                )
            }
        }
    }

    fun save(draft: Draft) {
        val currentStore = store
        if (currentStore == null) {
            Toast.makeText(appContext, "档案尚未打开，无法保存。", Toast.LENGTH_LONG).show()
            host?.onSessionBusyChanged()
            return
        }
        if (saving) {
            Toast.makeText(appContext, "正在保存上一条记录，请稍候。", Toast.LENGTH_SHORT).show()
            host?.onSessionBusyChanged()
            return
        }
        saving = true
        host?.onSessionBusyChanged()
        val before = records
        val startNav = navigationSeq
        val startScreen = screen
        val startExternal = externalPage
        io.execute {
            val result = runCatching { currentStore.save(draft) }
            main.post {
                saving = false
                result.fold(
                    onSuccess = { snapshot ->
                        if (store !== currentStore) {
                            Toast.makeText(appContext, "记录已写入之前打开的档案，但当前已切换档案。", Toast.LENGTH_LONG).show()
                            host?.onSessionBusyChanged()
                        } else {
                            val newKey = ShellModel.newVersionKey(before, snapshot)
                            val savedLabel = if (newKey != null) "已保存，新版本：$newKey" else "已保存，档案已更新。"
                            records = snapshot
                            val stillOnOrigin = navigationSeq == startNav && screen === startScreen && externalPage == startExternal
                            val message: String
                            when (ShellModel.saveCompletionAction(stillOnOrigin, externalPage, screen is ShellScreen.Editor)) {
                                ShellSaveOutcomeAction.GO_HOME -> {
                                    externalPage = false
                                    lastHomeQuery = ""
                                    lastHomeKind = ShellModel.FILTER_ALL
                                    screen = ShellScreen.Home()
                                    navigationSeq++
                                    host?.renderFromSession()
                                    message = savedLabel
                                }
                                ShellSaveOutcomeAction.STAY_EXTERNAL -> {
                                    host?.onSessionBusyChanged()
                                    message = "$savedLabel（仍停留在当前页面）"
                                }
                                ShellSaveOutcomeAction.STAY_EDITOR -> {
                                    host?.onSessionBusyChanged()
                                    message = "$savedLabel（当前草稿仍保留在本页）"
                                }
                                ShellSaveOutcomeAction.REFRESH_CURRENT -> {
                                    host?.renderFromSession()
                                    message = savedLabel
                                }
                            }
                            Toast.makeText(appContext, message, Toast.LENGTH_SHORT).show()
                        }
                    },
                    onFailure = { error ->
                        Toast.makeText(
                            appContext,
                            "保存失败，内容仍保留在当前界面：${chineseError(error, "写入档案失败")}",
                            Toast.LENGTH_LONG,
                        ).show()
                        host?.onSessionBusyChanged()
                    },
                )
            }
        }
    }

    fun showHome(preserveFilters: Boolean = true) {
        externalPage = false
        screen = homeScreen(preserveFilters)
        navigationSeq++
        host?.renderFromSession()
    }

    fun rememberHome(query: String, kind: String) {
        lastHomeQuery = query
        lastHomeKind = kind
    }

    private fun homeScreen(preserveFilters: Boolean): ShellScreen.Home =
        if (preserveFilters) ShellScreen.Home(lastHomeQuery, lastHomeKind) else ShellScreen.Home()

    fun showRecord(key: String) {
        externalPage = false
        screen = ShellScreen.Detail(key)
        navigationSeq++
        host?.renderFromSession()
    }

    fun openHistory(uid: String, returnKey: String?) {
        externalPage = false
        screen = ShellScreen.History(uid, returnKey)
        navigationSeq++
        host?.renderFromSession()
    }

    fun openEditor(editor: ShellScreen.Editor) {
        if (store == null || loading) {
            Toast.makeText(
                appContext,
                if (loading) "正在读取档案，请稍候再编辑。" else "档案尚未打开，请先选择档案文件夹。",
                Toast.LENGTH_SHORT,
            ).show()
            return
        }
        externalPage = false
        screen = editor
        navigationSeq++
        host?.renderFromSession()
    }

    fun openFormatDoc() {
        externalPage = false
        screen = ShellScreen.FormatDoc
        navigationSeq++
        host?.renderFromSession()
    }

    fun noteExternalNavigation() {
        externalPage = true
        navigationSeq++
    }

    fun <T> runIo(work: () -> T, onMain: (Result<T>) -> Unit) {
        io.execute {
            val result = runCatching(work)
            main.post { onMain(result) }
        }
    }

    fun exportTo(uri: Uri, text: String, onFinished: (String?) -> Unit) {
        io.execute {
            val error: String? = try {
                val resolver = appContext.contentResolver
                val info = readExportTarget(resolver, uri)
                val targetError = ShellModel.exportTargetError(info)
                if (targetError != null) {
                    targetError
                } else {
                    writeExport(resolver, uri, text)
                }
            } catch (error: Exception) {
                chineseError(error, "导出失败")
            }
            main.post { onFinished(error) }
        }
    }

    private fun readExportTarget(resolver: ContentResolver, uri: Uri): ShellExportTargetInfo {
        var displayName: String? = null
        var size: Long? = null
        runCatching {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (nameIndex >= 0 && !cursor.isNull(nameIndex)) displayName = cursor.getString(nameIndex)
                    val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) size = cursor.getLong(sizeIndex)
                }
            }
        }
        if (displayName.isNullOrBlank()) {
            displayName = uri.lastPathSegment?.substringAfterLast(':')?.substringAfterLast('/')?.takeIf { it.isNotBlank() }
        }
        return ShellExportTargetInfo(displayName, size)
    }

    private fun writeExport(resolver: ContentResolver, uri: Uri, text: String): String? {
        val bytes = text.toByteArray(Charsets.UTF_8)
        val descriptor = resolver.openFileDescriptor(uri, "rw") ?: return "无法打开所选位置进行写入。"
        val size: Long = try {
            descriptor.statSize
        } catch (error: Exception) {
            runCatching { descriptor.close() }
            return chineseError(error, "无法核对目标文件大小，已取消导出且未写入。")
        }
        if (size != 0L) {
            runCatching { descriptor.close() }
            return if (size < 0L) {
                "写入前无法确认目标文件大小，已拒绝写入，未修改原文件内容。"
            } else {
                "写入前核对目标文件已有内容（$size 字节），已拒绝写入，未修改原文件内容。"
            }
        }
        try {
            ParcelFileDescriptor.AutoCloseOutputStream(descriptor).use { out ->
                out.write(bytes)
                out.flush()
            }
        } catch (error: Exception) {
            runCatching { descriptor.close() }
            val base = chineseError(error, "导出写入失败")
            return "$base（未删除目标文件，请到所选位置手工检查该文件内容）"
        }
        return null
    }

    private fun chineseError(error: Throwable?, fallback: String): String {
        val raw = error?.message?.trim().orEmpty()
        if (raw.isEmpty()) return fallback
        val hasCjk = raw.any { it.code in 0x4E00..0x9FFF }
        return if (hasCjk) raw else "$fallback（$raw）"
    }
}
