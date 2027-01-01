package com.mylifeos.app

import java.util.Arrays

internal class VaultOperationCancelled : Exception()

internal class VaultSessionCore(
    private val uidGenerator: () -> String = { randomArchiveUid() },
) {
    @Volatile
    var currentStore: VaultStore? = null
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

    val hasArchive: Boolean get() = currentStore != null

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
        commitStore(store, openedRecords, key, label)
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
            commitStore(boot.store, boot.records, key, label)
            return VaultCrypto.formatRecoveryKeyChars(boot.recoveryKey)
        } finally {
            Arrays.fill(boot.recoveryKey, 0)
        }
    }

    fun updateRecords(snapshot: List<ArchiveRecord>) {
        records = snapshot
    }

    fun lockSession() {
        currentStore?.wipeMasterKey()
        currentStore = null
        records = emptyList()
    }

    private fun commitStore(
        nextStore: VaultStore,
        nextRecords: List<ArchiveRecord>,
        key: String,
        label: String,
    ) {
        val oldStore = currentStore
        currentStore = nextStore
        records = nextRecords
        currentKey = key
        currentLabel = label
        if (oldStore != null && oldStore !== nextStore) {
            oldStore.wipeMasterKey()
        }
    }

    private fun ensureStillAllowed(shouldCommit: () -> Boolean) {
        if (!shouldCommit()) throw VaultOperationCancelled()
    }
}
