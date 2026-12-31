package com.mylifeos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VaultSessionCoreTest {
    @Test
    fun probeClassifiesVaultBeforePlaintextAndNeverDowngrades() {
        val empty = VaultTestDirectory()
        assertEquals(VaultFolderProbe.Result.Empty, VaultFolderProbe.inspect(empty))
        assertEquals(0, empty.nodeCount())

        val legacy = VaultTestDirectory()
        legacy.putFile(ArchiveCodec.GUIDE_NAME, "# MyLifeOS 档案 · 第 1 版\n\n旧说明\n".toByteArray(Charsets.UTF_8))
        assertEquals(VaultFolderProbe.Result.PlaintextLegacy, VaultFolderProbe.inspect(legacy))

        val both = VaultTestDirectory()
        both.putFile(ArchiveCodec.GUIDE_NAME, "# MyLifeOS 档案 · 第 1 版\n\n旧说明\n".toByteArray(Charsets.UTF_8))
        both.putFile(VaultCrypto.VAULT_FILE_NAME, "损坏的假头".toByteArray(Charsets.UTF_8))
        assertEquals(VaultFolderProbe.Result.EncryptedVault, VaultFolderProbe.inspect(both))

        val linkedHeader = VaultTestDirectory()
        linkedHeader.putFile(VaultCrypto.VAULT_FILE_NAME, byteArrayOf(1), isLink = true)
        expectThrows(VaultException::class.java) { VaultFolderProbe.inspect(linkedHeader) }

        val unknown = VaultTestDirectory()
        unknown.putFile("随机文件.bin", byteArrayOf(1, 2, 3))
        expectThrows(IllegalStateException::class.java) { VaultFolderProbe.inspect(unknown) }
        assertEquals(1, unknown.nodeCount())
    }

    @Test
    fun mixedPlaintextFolderRejectedWithoutDowngradingOrLosingCurrentSession() {
        val currentDir = VaultTestDirectory()
        currentDir.putFile(ArchiveCodec.GUIDE_NAME, "# MyLifeOS 档案 · 第 1 版\n\n旧说明\n".toByteArray(Charsets.UTF_8))
        currentDir.putFile("0123456789abcdef.1.md", markdownBytes("经历", "原明文会话正文"))
        val core = VaultSessionCore { "1111111111111111" }
        core.openPlaintextLegacy(currentDir, "current", "当前明文")
        val activeStore = core.currentStore
        val activeRecords = core.records

        val mixedDir = VaultTestDirectory()
        mixedDir.putFile(ArchiveCodec.GUIDE_NAME, "# MyLifeOS 档案 · 第 1 版\n\n混入目录说明\n".toByteArray(Charsets.UTF_8))
        mixedDir.putFile("0123456789abcdef".repeat(4) + ".enc", byteArrayOf(1, 2, 3))
        val mixedBefore = mixedDir.nodeCount()

        expectThrows(IllegalStateException::class.java) {
            core.openPlaintextLegacy(mixedDir, "mixed", "混合")
        }
        assertEquals(activeStore, core.currentStore)
        assertEquals(activeRecords, core.records)
        assertEquals(mixedBefore, mixedDir.nodeCount())
        assertEquals(0, mixedDir.createCalls)

        val updated = activeStore!!.save(Draft("经历", "原会话继续正常修订")).let { it }
        core.updateRecords(updated)
        assertEquals(2, core.records.size)
    }
    @Test
    fun failedSwitchKeepsOldSessionAndMasterKeySuccessWipesOldKey() {
        val dirA = VaultTestDirectory()
        val dirB = VaultTestDirectory()
        val pwdA = "档案甲的虚构密码A12345"
        val pwdB = "档案乙的虚构密码B23456"
        val core = VaultSessionCore { "0123456789abcdef" }

        val hexA = core.createNewEncryptedVault(dirA, pwdA, "keyA", "档案甲")
        val hexString = String(hexA)
        assertEquals(64, hexString.length)
        assertTrue(hexString.matches(Regex("^[0-9a-f]{64}$")))
        assertTrue(core.isEncryptedArchive)
        val storeA = core.currentStore as VaultStore
        storeA.save(Draft("经历", "档案甲的内容")).also { core.updateRecords(it) }
        assertEquals(1, core.records.size)

        expectThrows(VaultException::class.java) {
            core.unlockVault(dirA, "keyA", "档案甲", password = "错误的虚构密码123456")
        }
        assertEquals(storeA, core.currentStore)
        assertEquals(1, core.records.size)
        assertEquals(1, storeA.open(false).size)

        val wrongHex = if (hexString[0] == '0') "1${hexString.substring(1)}" else "0${hexString.substring(1)}"
        expectThrows(VaultException::class.java) {
            core.unlockVault(dirA, "keyA", "档案甲", recoveryHex = wrongHex)
        }
        assertEquals(storeA, core.currentStore)
        assertEquals(1, storeA.open(false).size)

        VaultStore.createNew(dirB, pwdB)
        val openedB = core.unlockVault(dirB, "keyB", "档案乙", password = pwdB)
        assertTrue(openedB.isEmpty())
        assertTrue(core.currentStore !== storeA)
        assertTrue(core.isEncryptedArchive)
        expectThrows(IllegalStateException::class.java) { storeA.open(false) }

        val hexCharsR = core.createNewEncryptedVault(VaultTestDirectory(), pwdA, "keyC", "档案丙")
        val badPlain = VaultTestDirectory()
        badPlain.putFile(ArchiveCodec.GUIDE_NAME, "错误说明".toByteArray(Charsets.UTF_8))
        val activeBefore = core.currentStore
        expectThrows(Exception::class.java) {
            core.openPlaintextLegacy(badPlain, "bad", "坏明文")
        }
        assertEquals(activeBefore, core.currentStore)
        assertNotNull(hexCharsR)
        hexCharsR.fill('0')
        hexA.fill('0')
    }

    @Test
    fun unlockBothWaysAfterLockAndLockClearsInMemoryKey() {
        val dir = VaultTestDirectory()
        val password = "完整密码测试2026甲XYZ"
        val core = VaultSessionCore { "0123456789abcdef" }
        val hexChars = core.createNewEncryptedVault(dir, password, "key", "测试库")
        core.currentStore!!.save(Draft("项目", "加密项目正文")).also { core.updateRecords(it) }
        val storeBeforeLock = core.currentStore

        core.lockSession()
        assertFalse(core.hasArchive)
        assertTrue(core.records.isEmpty())
        expectThrows(IllegalStateException::class.java) { (storeBeforeLock as VaultStore).open(false) }

        core.unlockVault(dir, "key", "测试库", password = password)
        assertEquals(1, core.records.size)

        core.lockSession()
        core.unlockVault(dir, "key", "测试库", recoveryHex = String(hexChars))
        assertTrue(core.isEncryptedArchive)
        assertEquals(1, core.records.size)

        expectThrows(IllegalArgumentException::class.java) {
            core.unlockVault(dir, "key", "测试库")
        }
        expectThrows(IllegalArgumentException::class.java) {
            core.unlockVault(dir, "key", "测试库", password = password, recoveryHex = String(hexChars))
        }
        hexChars.fill('0')
        assertTrue(core.hasArchive)
    }

    @Test
    fun cancelledGenerationNeverOverwritesCurrentSessionAndWipesUnusedNewKey() {
        val dirA = VaultTestDirectory()
        val dirBReal = VaultTestDirectory()
        val core = VaultSessionCore { "0123456789abcdef" }
        core.createNewEncryptedVault(dirA, "会话甲专用密码123456", "keyA", "A")
        core.currentStore!!.save(Draft("经历", "甲会话记录"))
        val storeA = core.currentStore as VaultStore
        VaultStore.createNew(dirBReal, "会话乙专用密码654321")

        expectThrows(VaultOperationCancelled::class.java) {
            core.unlockVault(dirBReal, "keyB", "B", password = "会话乙专用密码654321", shouldCommit = { false })
        }
        assertEquals(storeA, core.currentStore)
        assertEquals(1, storeA.open(false).size)
    }

    @Test
    fun legacyCompatibleMigrationCommitsAtomicallyAndWarnsOldPlaintextRemains() {
        val legacy = VaultTestDirectory()
        legacy.rootIsolation = "vol:primary/legacy-src"
        legacy.putFile(ArchiveCodec.GUIDE_NAME, "# MyLifeOS 档案 · 第 1 版\n\n旧档案说明\n".toByteArray(Charsets.UTF_8))
        legacy.putFile("0123456789abcdef.1.md", markdownBytes("经历", "旧明文初版"))
        legacy.putFile("附件/资料.bin", byteArrayOf(0, 1, -1, 127, -128))

        val core = VaultSessionCore { "fedcba9876543210" }
        val legacyRecords = core.openPlaintextLegacy(legacy, "legacyKey", "旧明文")
        assertEquals(1, legacyRecords.size)
        assertFalse(core.isEncryptedArchive)
        val legacyStore = core.currentStore

        val nonEmptyTarget = VaultTestDirectory()
        nonEmptyTarget.rootIsolation = "vol:primary/nonempty"
        nonEmptyTarget.putFile("占用.txt", byteArrayOf(9))
        expectThrows(Exception::class.java) {
            core.migrateLegacyToEncrypted(legacy, nonEmptyTarget, "迁移用密码2026甲乙XYZ", "t", "新加密", "旧明文")
        }
        assertEquals(legacyStore, core.currentStore)
        assertFalse(core.isEncryptedArchive)
        assertEquals(1, core.records.size)

        val target = VaultTestDirectory()
        target.rootIsolation = "vol:primary/fresh-enc"
        val hexChars = core.migrateLegacyToEncrypted(legacy, target, "迁移用密码2026甲乙XYZ", "t", "新加密", "旧明文")
        assertEquals(64, hexChars.size)
        assertTrue(core.isEncryptedArchive)
        assertEquals(legacyRecords, core.records)
        val notice = core.lastMigratedSourceNotice.orEmpty()
        assertTrue(notice.contains("明文"))
        assertTrue(notice.contains("未被修改"))

        core.dismissMigrationNotice()
        assertNull(core.lastMigratedSourceNotice)
        assertEquals(legacyRecords, ArchiveStore(legacy).open(false))
        assertTrue(core.currentStore!!.isEncrypted)
        assertEquals(
            listOf("旧明文初版"),
            VaultStore.openWithRecoveryKey(target, String(hexChars)).second.map { it.body },
        )
        hexChars.fill('0')
    }
}
