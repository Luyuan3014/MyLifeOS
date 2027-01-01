package com.mylifeos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VaultSessionCoreTest {
    @Test
    fun openRequiresAHeaderAndCreationRequiresAnEmptyDirectory() {
        val dir = VaultTestDirectory()
        VaultStore.requireEmptyFolder(dir)
        expectThrows(VaultException::class.java) { VaultStore.requireVaultHeader(dir) }
        assertEquals(0, dir.nodeCount())

        dir.putFile(VaultCrypto.VAULT_FILE_NAME, byteArrayOf(1))
        VaultStore.requireVaultHeader(dir)
        expectThrows(IllegalStateException::class.java) { VaultStore.requireEmptyFolder(dir) }
        val linked = VaultTestDirectory()
        linked.putFile(VaultCrypto.VAULT_FILE_NAME, byteArrayOf(1), isLink = true)
        expectThrows(VaultException::class.java) { VaultStore.requireVaultHeader(linked) }
        assertEquals(0, dir.createCalls)
    }

    @Test
    fun legacyAndMixedDirectoriesAreRejectedWithoutWritesOrSessionChanges() {
        val core = VaultSessionCore { "1111111111111111" }
        val password = "当前档案的虚构密码123456"
        core.createNewEncryptedVault(VaultTestDirectory(), password, "current", "当前档案").fill('0')
        val active = core.currentStore!!
        core.updateRecords(active.save(Draft("经历", "当前记录")))
        val dir = VaultTestDirectory()
        dir.putFile(ArchiveCodec.GUIDE_NAME, "# MyLifeOS 档案 · 第 1 版\n\n旧说明\n".toByteArray())
        dir.putFile("0123456789abcdef.1.md", markdownBytes("经历", "原文"))
        for (mixed in listOf(false, true)) {
            if (mixed) dir.putFile("0123456789abcdef".repeat(4) + ".enc", byteArrayOf(1))
            val count = dir.nodeCount()
            expectThrows(VaultException::class.java) { VaultStore.requireVaultHeader(dir) }
            expectThrows(VaultException::class.java) { core.unlockVault(dir, "bad", "旧目录", password = password) }
            expectThrows(IllegalStateException::class.java) { core.createNewEncryptedVault(dir, password, "bad", "旧目录") }
            assertEquals(count, dir.nodeCount())
            assertEquals(0, dir.createCalls)
            assertEquals(active, core.currentStore)
            assertEquals("当前记录", core.records.single().body)
            assertEquals(core.records, active.open())
        }
        core.lockSession()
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
        assertTrue(core.hasArchive)
        val storeA = core.currentStore!!
        storeA.save(Draft("经历", "档案甲的内容")).also { core.updateRecords(it) }
        assertEquals(1, core.records.size)

        expectThrows(VaultException::class.java) {
            core.unlockVault(dirA, "keyA", "档案甲", password = "错误的虚构密码123456")
        }
        assertEquals(storeA, core.currentStore)
        assertEquals(1, core.records.size)
        assertEquals(1, storeA.open().size)

        val wrongHex = if (hexString[0] == '0') "1${hexString.substring(1)}" else "0${hexString.substring(1)}"
        expectThrows(VaultException::class.java) {
            core.unlockVault(dirA, "keyA", "档案甲", recoveryHex = wrongHex)
        }
        assertEquals(storeA, core.currentStore)
        assertEquals(1, storeA.open().size)

        VaultStore.createNew(dirB, pwdB)
        val openedB = core.unlockVault(dirB, "keyB", "档案乙", password = pwdB)
        assertTrue(openedB.isEmpty())
        assertTrue(core.currentStore !== storeA)
        assertTrue(core.hasArchive)
        expectThrows(IllegalStateException::class.java) { storeA.open() }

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
        expectThrows(IllegalStateException::class.java) { storeBeforeLock!!.open() }

        core.unlockVault(dir, "key", "测试库", password = password)
        assertEquals(1, core.records.size)

        core.lockSession()
        core.unlockVault(dir, "key", "测试库", recoveryHex = String(hexChars))
        assertTrue(core.hasArchive)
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
        val storeA = core.currentStore!!
        VaultStore.createNew(dirBReal, "会话乙专用密码654321")

        expectThrows(VaultOperationCancelled::class.java) {
            core.unlockVault(dirBReal, "keyB", "B", password = "会话乙专用密码654321", shouldCommit = { false })
        }
        assertEquals(storeA, core.currentStore)
        assertEquals(1, storeA.open().size)
    }
}
