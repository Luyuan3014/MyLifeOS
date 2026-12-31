package com.mylifeos.app

import android.content.ContentResolver
import android.content.Context
import android.content.SharedPreferences
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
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
    private val core = VaultSessionCore()
    private var host: MainActivity? = null
    private var initialized = false
    private var openGeneration = 0L
    private var navigationSeq = 0L
    private var lastHomeQuery: String = ""
    private var lastHomeKind: String = ShellModel.FILTER_ALL

    var archiveUri: Uri? = null
        private set
    var archiveLabel: String = ""
        private set
    val records: List<ArchiveRecord> get() = core.records
    var screen: ShellScreen = ShellScreen.Picker
    var pickerMessage: String? = null
    var unlockMessage: String? = null
    var unlockByRecoveryMode: Boolean = false
    var passwordSetupError: String? = null
    var pendingRecoveryKey: CharArray? = null
        private set
    var loading: Boolean = false
        private set
    var saving: Boolean = false
        private set
    var pendingExportText: String? = null
    var externalPage: Boolean = false

    val hasArchive: Boolean get() = core.hasArchive
    val isEncryptedArchive: Boolean get() = core.isEncryptedArchive
    val lastMigratedSourceNotice: String? get() = core.lastMigratedSourceNotice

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
                screen = ShellScreen.Picker
                openInBackground(
                    uri,
                    userInitiated = false,
                    navigateOnSuccess = false,
                    restoredScreen = restoredScreen,
                )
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
        if (loading || saving) {
            Toast.makeText(
                appContext,
                if (loading) "正在读取档案，请稍候。" else "正在保存记录，请稍候再切换档案。",
                Toast.LENGTH_SHORT,
            ).show()
            return
        }
        openInBackground(uri, userInitiated = fromUser, navigateOnSuccess = true, restoredScreen = null)
    }

    private sealed interface OpenOutcome {
        data object NeedsVaultUnlock : OpenOutcome
        data object NeedsEmptyCreate : OpenOutcome
        data object OpenedPlaintext : OpenOutcome
    }

    private fun openInBackground(
        uri: Uri,
        userInitiated: Boolean,
        navigateOnSuccess: Boolean,
        restoredScreen: ShellScreen?,
    ) {
        val generation = ++openGeneration
        loading = true
        host?.onSessionBusyChanged()
        io.execute {
            val result = runCatching {
                val directory = ArchiveSafDirectory(appContext, uri)
                when (VaultFolderProbe.inspect(directory)) {
                    VaultFolderProbe.Result.EncryptedVault -> OpenOutcome.NeedsVaultUnlock
                    VaultFolderProbe.Result.PlaintextLegacy -> {
                        core.openPlaintextLegacy(directory, uri.toString(), labelOf(uri)) { generation == openGeneration }
                        OpenOutcome.OpenedPlaintext
                    }
                    VaultFolderProbe.Result.Empty -> OpenOutcome.NeedsEmptyCreate
                }
            }
            main.post {
                if (generation != openGeneration) return@post
                loading = false
                result.fold(
                    onSuccess = { outcome ->
                        when (outcome) {
                            OpenOutcome.NeedsVaultUnlock -> {
                                unlockMessage = null
                                screen = ShellScreen.VaultUnlock(uri.toString())
                                navigationSeq++
                                host?.renderFromSession()
                            }
                            OpenOutcome.NeedsEmptyCreate -> {
                                if (userInitiated || navigateOnSuccess) {
                                    host?.onSessionBusyChanged()
                                    host?.askCreateArchive(uri, labelOf(uri))
                                } else {
                                    pickerMessage = "所选文件夹当前为空，尚未建立档案。"
                                    screen = ShellScreen.Picker
                                    host?.renderFromSession()
                                }
                            }
                            OpenOutcome.OpenedPlaintext -> {
                                val label = labelOf(uri)
                                val switched = archiveUri != uri
                                archiveUri = uri
                                archiveLabel = label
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
                                        Toast.makeText(
                                            appContext,
                                            "已打开未加密旧版明文档案「$label」，可在主页迁移到加密档案库",
                                            Toast.LENGTH_LONG,
                                        ).show()
                                    }
                                } else {
                                    screen = when (val restored = restoredScreen) {
                                        null, is ShellScreen.Picker, is ShellScreen.VaultUnlock,
                                        is ShellScreen.CreateVaultPassword, ShellScreen.VaultRecoveryKey,
                                        -> ShellScreen.Home()
                                        else -> restored
                                    }
                                    if (restoredScreen is ShellScreen.Home) {
                                        lastHomeQuery = restoredScreen.query
                                        lastHomeKind = restoredScreen.kind
                                    }
                                    if (externalPage) host?.onSessionBusyChanged() else host?.renderFromSession()
                                }
                            }
                        }
                    },
                    onFailure = { error ->
                        val message = chineseError(error, "打开档案失败")
                        if (!core.hasArchive) {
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
                            if (screen is ShellScreen.Picker) {
                                screen = homeScreen(preserveFilters = true)
                                navigationSeq++
                                host?.renderFromSession()
                            } else {
                                host?.onSessionBusyChanged()
                            }
                        }
                    },
                )
            }
        }
    }

    fun beginCreateVault(uri: Uri) {
        passwordSetupError = null
        screen = ShellScreen.CreateVaultPassword(
            targetUriString = uri.toString(),
            forMigration = false,
        )
        navigationSeq++
        host?.renderFromSession()
    }

    fun declineCreate() {
        if (!core.hasArchive) {
            pickerMessage = "已取消新建档案，所选文件夹没有被写入任何内容。"
            screen = ShellScreen.Picker
            navigationSeq++
            host?.renderFromSession()
        } else {
            Toast.makeText(appContext, "已取消新建，仍停留在当前档案。", Toast.LENGTH_SHORT).show()
            if (screen !is ShellScreen.Home) {
                screen = homeScreen(preserveFilters = true)
                navigationSeq++
                host?.renderFromSession()
            } else {
                host?.onSessionBusyChanged()
            }
        }
    }

    fun unlockVault(folderUriString: String, password: String? = null, recoveryHex: String? = null) {
        if (loading || saving) {
            Toast.makeText(appContext, "正在处理其他操作，请稍候。", Toast.LENGTH_SHORT).show()
            return
        }
        val uri = try {
            Uri.parse(folderUriString)
        } catch (error: Exception) {
            unlockMessage = "档案目录地址无效，请重新选择文件夹。"
            host?.renderFromSession()
            return
        }
        loading = true
        unlockMessage = null
        val generation = ++openGeneration
        host?.onSessionBusyChanged()
        io.execute {
            val result = runCatching {
                core.unlockVault(
                    ArchiveSafDirectory(appContext, uri),
                    folderUriString,
                    labelOf(uri),
                    password = password,
                    recoveryHex = recoveryHex,
                ) { generation == openGeneration }
            }
            main.post {
                if (generation != openGeneration) return@post
                loading = false
                result.fold(
                    onSuccess = {
                        archiveUri = uri
                        archiveLabel = labelOf(uri)
                        pickerMessage = null
                        unlockMessage = null
                        prefs.edit().putString(KEY_ARCHIVE_URI, folderUriString).apply()
                        externalPage = false
                        lastHomeQuery = ""
                        lastHomeKind = ShellModel.FILTER_ALL
                        screen = ShellScreen.Home()
                        navigationSeq++
                        host?.renderFromSession()
                        Toast.makeText(appContext, "已解锁加密档案库", Toast.LENGTH_SHORT).show()
                    },
                    onFailure = { error ->
                        unlockMessage = chineseError(error, "解锁失败")
                        if (screen is ShellScreen.VaultUnlock) {
                            host?.renderFromSession()
                        } else {
                            host?.onSessionBusyChanged()
                        }
                    },
                )
            }
        }
    }

    fun leaveUnlockScreen() {
        cancelPendingBackgroundWork()
        if (core.hasArchive) showHome(preserveFilters = true) else backToPicker()
    }

    fun leavePasswordSetup() {
        cancelPendingBackgroundWork()
        passwordSetupError = null
        if (core.hasArchive) showHome(preserveFilters = true) else backToPicker()
    }

    private fun backToPicker() {
        cancelPendingBackgroundWork()
        screen = ShellScreen.Picker
        navigationSeq++
        host?.renderFromSession()
    }

    private fun cancelPendingBackgroundWork() {
        openGeneration++
        loading = false
    }

    fun beginMigration() {
        if (!core.hasArchive || core.isEncryptedArchive) return
        if (loading || saving) {
            Toast.makeText(appContext, "正在处理档案，请稍候再迁移。", Toast.LENGTH_SHORT).show()
            return
        }
        host?.askMigrateLegacy()
    }

    fun onMigrationTargetPicked(targetUri: Uri) {
        val sourceUri = archiveUri
        if (sourceUri == null || !core.hasArchive || core.isEncryptedArchive) {
            Toast.makeText(appContext, "请先打开要迁移的明文旧档案。", Toast.LENGTH_LONG).show()
            return
        }
        if (loading || saving) {
            Toast.makeText(appContext, "正在处理档案，请稍候。", Toast.LENGTH_SHORT).show()
            return
        }
        loading = true
        val generation = ++openGeneration
        host?.onSessionBusyChanged()
        io.execute {
            val result = runCatching {
                VaultMigration.verifyMigrationTargets(
                    ArchiveSafDirectory(appContext, sourceUri),
                    ArchiveSafDirectory(appContext, targetUri),
                )
            }
            main.post {
                if (generation != openGeneration) return@post
                loading = false
                result.fold(
                    onSuccess = {
                        passwordSetupError = null
                        screen = ShellScreen.CreateVaultPassword(
                            targetUriString = targetUri.toString(),
                            forMigration = true,
                            sourceUriString = sourceUri.toString(),
                            sourceLabel = labelOf(sourceUri),
                        )
                        navigationSeq++
                        host?.renderFromSession()
                    },
                    onFailure = { error ->
                        Toast.makeText(
                            appContext,
                            "该文件夹不能作为迁移目标（仍保留当前档案）：${chineseError(error, "目标目录无效")}",
                            Toast.LENGTH_LONG,
                        ).show()
                        host?.onSessionBusyChanged()
                    },
                )
            }
        }
    }

    fun submitVaultPassword(screenArg: ShellScreen.CreateVaultPassword, password: String, confirmPassword: String) {
        if (loading || saving) {
            Toast.makeText(appContext, "正在处理，请稍候。", Toast.LENGTH_SHORT).show()
            return
        }
        if (password != confirmPassword) {
            passwordSetupError = "两次输入的密码不一致，请重新输入。"
            host?.renderFromSession()
            return
        }
        try {
            VaultCrypto.validateNewPassword(password).fill(0)
        } catch (error: IllegalArgumentException) {
            passwordSetupError = error.message ?: "密码不符合安全要求。"
            host?.renderFromSession()
            return
        }

        val targetUri = Uri.parse(screenArg.targetUriString)
        val generation = ++openGeneration
        loading = true
        passwordSetupError = null
        host?.onSessionBusyChanged()
        io.execute {
            val result: Result<CharArray> = runCatching {
                if (screenArg.forMigration) {
                    val sourceUri = screenArg.sourceUriString?.let { Uri.parse(it) }
                        ?: throw VaultException("找不到迁移源目录，请重新打开旧明文档案后再迁移。")
                    core.migrateLegacyToEncrypted(
                        ArchiveSafDirectory(appContext, sourceUri),
                        ArchiveSafDirectory(appContext, targetUri),
                        password,
                        screenArg.targetUriString,
                        labelOf(targetUri),
                        screenArg.sourceLabel,
                    ) { generation == openGeneration }
                } else {
                    core.createNewEncryptedVault(
                        ArchiveSafDirectory(appContext, targetUri),
                        password,
                        screenArg.targetUriString,
                        labelOf(targetUri),
                    ) { generation == openGeneration }
                }
            }
            main.post {
                if (generation != openGeneration) {
                    result.getOrNull()?.fill('0')
                    return@post
                }
                loading = false
                result.fold(
                    onSuccess = { hexChars ->
                        archiveUri = targetUri
                        archiveLabel = labelOf(targetUri)
                        pickerMessage = null
                        prefs.edit().putString(KEY_ARCHIVE_URI, screenArg.targetUriString).apply()
                        openOneTimeRecovery(hexChars)
                    },
                    onFailure = { error ->
                        passwordSetupError = chineseError(
                            error,
                            if (screenArg.forMigration) "迁移失败，源目录未改动，当前会话已保留" else "新建加密档案失败，未写入可用档案",
                        )
                        if (screen is ShellScreen.CreateVaultPassword) {
                            host?.renderFromSession()
                        } else {
                            host?.onSessionBusyChanged()
                        }
                    },
                )
            }
        }
    }

    private fun openOneTimeRecovery(hexChars: CharArray) {
        pendingRecoveryKey?.fill('0')
        pendingRecoveryKey = hexChars
        screen = ShellScreen.VaultRecoveryKey
        navigationSeq++
        host?.renderFromSession()
    }

    fun confirmRecoveryKeySaved() {
        pendingRecoveryKey?.fill('0')
        pendingRecoveryKey = null
        externalPage = false
        lastHomeQuery = ""
        lastHomeKind = ShellModel.FILTER_ALL
        screen = ShellScreen.Home()
        navigationSeq++
        host?.renderFromSession()
        Toast.makeText(
            appContext,
            "已从内存清除恢复密钥。请牢记密码并妥善保管离线恢复密钥。",
            Toast.LENGTH_LONG,
        ).show()
    }

    fun remindRecoveryKeyConfirmation() {
        host?.alertRecoveryKeyReminder()
    }

    fun manualLock() {
        if (loading || saving) {
            Toast.makeText(appContext, "正在读取或保存，请稍候再锁定。", Toast.LENGTH_SHORT).show()
            return
        }
        val lockedVaultUri = if (core.isEncryptedArchive) archiveUri?.toString() else null
        cancelPendingBackgroundWork()
        core.lockSession()
        pendingRecoveryKey?.fill('0')
        pendingRecoveryKey = null
        pendingExportText = null
        externalPage = false
        lastHomeQuery = ""
        lastHomeKind = ShellModel.FILTER_ALL
        if (lockedVaultUri != null) {
            unlockMessage = "已锁定并清除内存中的主密钥。输入密码或恢复密钥可重新解锁。"
            screen = ShellScreen.VaultUnlock(lockedVaultUri)
        } else {
            pickerMessage = "已关闭当前档案会话，未修改任何文件。"
            screen = ShellScreen.Picker
        }
        navigationSeq++
        host?.renderFromSession()
    }

    fun dismissMigrationNotice() {
        core.dismissMigrationNotice()
        host?.renderFromSession()
    }

    fun refresh() {
        val currentStore = core.currentStore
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
                if (generation != openGeneration || core.currentStore !== currentStore) return@post
                loading = false
                result.fold(
                    onSuccess = { snapshot ->
                        core.updateRecords(snapshot)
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
        val currentStore = core.currentStore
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
                        if (core.currentStore !== currentStore) {
                            Toast.makeText(appContext, "记录已写入之前打开的档案，但当前已切换档案。", Toast.LENGTH_LONG).show()
                            host?.onSessionBusyChanged()
                        } else {
                            val newKey = ShellModel.newVersionKey(before, snapshot)
                            val savedLabel = if (newKey != null) "已保存，新版本：$newKey" else "已保存，档案已更新。"
                            core.updateRecords(snapshot)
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

    fun openHistory(uid: String, returnKey: String? = null) {
        externalPage = false
        screen = ShellScreen.History(uid, returnKey)
        navigationSeq++
        host?.renderFromSession()
    }

    fun openEditor(editor: ShellScreen.Editor) {
        if (core.currentStore == null || loading) {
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
        val encryptedVault = isEncryptedArchive
        val vaultTreeDocId: String? = if (encryptedVault) {
            archiveUri?.let { treeUri ->
                try {
                    DocumentsContract.getTreeDocumentId(treeUri)
                } catch (error: Exception) {
                    null
                }
            }
        } else {
            null
        }
        io.execute {
            val error: String? = try {
                val resolver = appContext.contentResolver
                val locationError = if (encryptedVault) {
                    val targetDocId = try {
                        DocumentsContract.getDocumentId(uri)
                    } catch (error: Exception) {
                        null
                    }
                    VaultExportGuard.encryptedVaultContainmentError(
                        authority = if (uri.scheme == ContentResolver.SCHEME_CONTENT) uri.authority else null,
                        documentId = targetDocId,
                        vaultTreeDocumentId = vaultTreeDocId,
                    )
                } else {
                    null
                }
                if (locationError != null) {
                    locationError
                } else {
                    val info = readExportTarget(resolver, uri)
                    val targetError = ShellModel.exportTargetError(info)
                    if (targetError != null) targetError else writeExport(resolver, uri, text)
                }
            } catch (error: Exception) {
                val base = chineseError(error, "导出失败")
                if (encryptedVault) "$base（若系统已预先创建空文件，请手动核对并移出或清理，应用不会删除该文件。）" else base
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
