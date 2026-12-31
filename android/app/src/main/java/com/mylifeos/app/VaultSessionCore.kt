package com.mylifeos.app

import java.util.Arrays

internal class VaultOperationCancelled : Exception()

internal object VaultFolderProbe {
    sealed interface Result {
        data object EncryptedVault : Result
        data object PlaintextLegacy : Result
        data object Empty : Result
    }

    fun inspect(directory: ArchiveDirectory): Result {
        val root = directory.verifyRoot()
        if (root.isLink || !root.isDirectory) {
            throw IllegalArgumentException("所选路径不是普通文件夹。")
        }
        val docs = directory.listChildren()
        val header = docs.firstOrNull { it.name == VaultCrypto.VAULT_FILE_NAME }
        if (header != null) {
            if (header.isDirectory || header.isLink) {
                throw VaultException("加密档案头不是普通文件，拒绝打开。")
            }
            return Result.EncryptedVault
        }
        if (docs.any { it.name == ArchiveCodec.GUIDE_NAME }) {
            return Result.PlaintextLegacy
        }
        if (docs.isEmpty()) return Result.Empty
        throw IllegalStateException("未找到兼容的档案说明或加密档案头。请选择已有加密档案库、旧版明文档案或空文件夹。")
    }
}

internal class VaultSessionCore(
    private val uidGenerator: () -> String = { randomArchiveUid() },
) {
    @Volatile
    var currentStore: OpenedArchive? = null
        private set

    @Volatile
    var records: List<ArchiveRecord> = emptyList()
        private set

    @Volatile
    var currentKey: String? = null
        private set

    @Volatile
    var currentLabel: String = ""
        private set

    @Volatile
    var lastMigratedSourceNotice: String? = null
        private set

    val hasArchive: Boolean get() = currentStore != null
    val isEncryptedArchive: Boolean get() = currentStore?.isEncrypted == true

    fun openPlaintextLegacy(
        directory: ArchiveDirectory,
        key: String,
        label: String,
        shouldCommit: () -> Boolean = { true },
    ): List<ArchiveRecord> {
        val opened = ArchiveStore(directory, uidGenerator)
        val openedRecords = opened.open(false)
        ensureStillAllowed(shouldCommit)
        commitStore(opened, openedRecords, key, label, notice = null)
        return openedRecords
    }

    fun unlockVault(
        directory: ArchiveDirectory,
        key: String,
        label: String,
        password: String? = null,
        recoveryHex: String? = null,
        shouldCommit: () -> Boolean = { true },
    ): List<ArchiveRecord> {
        if ((password == null) == (recoveryHex == null)) {
            throw IllegalArgumentException("必须且只能选择一种解锁凭据。")
        }
        val (store, openedRecords) = if (password != null) {
            VaultStore.openWithPassword(directory, password, uidGenerator)
        } else {
            VaultStore.openWithRecoveryKey(directory, recoveryHex!!, uidGenerator)
        }
        try {
            ensureStillAllowed(shouldCommit)
        } catch (error: Throwable) {
            store.wipeMasterKey()
            throw error
        }
        commitStore(store, openedRecords, key, label, notice = null)
        return openedRecords
    }

    fun createNewEncryptedVault(
        directory: ArchiveDirectory,
        password: String,
        key: String,
        label: String,
        shouldCommit: () -> Boolean = { true },
    ): CharArray {
        val boot = VaultStore.createNew(directory, password, uidGenerator)
        try {
            try {
                ensureStillAllowed(shouldCommit)
            } catch (error: Throwable) {
                boot.store.wipeMasterKey()
                throw error
            }
            commitStore(boot.store, boot.records, key, label, notice = null)
            return VaultCrypto.formatRecoveryKeyChars(boot.recoveryKey)
        } finally {
            Arrays.fill(boot.recoveryKey, 0)
        }
    }

    fun migrateLegacyToEncrypted(
        sourceDir: ArchiveDirectory,
        targetDir: ArchiveDirectory,
        password: String,
        targetKey: String,
        targetLabel: String,
        sourceLabel: String,
        shouldCommit: () -> Boolean = { true },
    ): CharArray {
        val boot = VaultMigration.migrateToEmptyEncryptedVault(sourceDir, targetDir, password, uidGenerator)
        val notice = "迁移已完成并逐字节核对一致。原明文目录「$sourceLabel」未被修改或删除，旧副本仍是未加密明文，请自行妥善保管或处理。"
        try {
            try {
                ensureStillAllowed(shouldCommit)
            } catch (error: Throwable) {
                boot.store.wipeMasterKey()
                throw error
            }
            commitStore(boot.store, boot.records, targetKey, targetLabel, notice)
            return VaultCrypto.formatRecoveryKeyChars(boot.recoveryKey)
        } finally {
            Arrays.fill(boot.recoveryKey, 0)
        }
    }

    fun updateRecords(snapshot: List<ArchiveRecord>) {
        records = snapshot
    }

    fun dismissMigrationNotice() {
        lastMigratedSourceNotice = null
    }

    fun lockSession() {
        (currentStore as? VaultStore)?.wipeMasterKey()
        currentStore = null
        records = emptyList()
        lastMigratedSourceNotice = null
    }

    private fun commitStore(
        nextStore: OpenedArchive,
        nextRecords: List<ArchiveRecord>,
        key: String,
        label: String,
        notice: String?,
    ) {
        val oldStore = currentStore
        currentStore = nextStore
        records = nextRecords
        currentKey = key
        currentLabel = label
        lastMigratedSourceNotice = notice
        if (oldStore is VaultStore && oldStore !== nextStore) {
            oldStore.wipeMasterKey()
        }
    }

    private fun ensureStillAllowed(shouldCommit: () -> Boolean) {
        if (!shouldCommit()) throw VaultOperationCancelled()
    }
}
