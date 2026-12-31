package com.mylifeos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VaultExportGuardTest {
    private val safeAuthority = "com.android.externalstorage.documents"

    @Test
    fun rejectsVaultRootItselfAndAnyDescendantSegmentWiseAndCaseInsensitively() {
        val vaultTree = "primary:MyVault"
        for (targetId in listOf(
            "primary:MyVault",
            "primary:MyVault/notes.txt",
            "primary:MyVault/附件/深层/图.png",
            "primary:myvault",
            "primary:MYVAULT/Notes.TXT",
            "PRIMARY:MyVault/a/b.txt",
            "primary:/MyVault/简历.txt",
        )) {
            val error = VaultExportGuard.encryptedVaultContainmentError(safeAuthority, targetId, vaultTree)
            assertNotNull("应拒绝库内目标：$targetId", error)
            assertContainsManualCheckAndNoDelete(error!!)
        }
    }

    @Test
    fun allowsSiblingPrefixesOtherVolumesAndNormalExternalTargets() {
        val vaultTree = "primary:MyVault"
        for (targetId in listOf(
            "primary:MyVault2/简历.txt",
            "primary:MyVault-备份/简历.txt",
            "primary:MyVaultOld.txt",
            "primary:其他目录/简历.txt",
            "primary:简历.txt",
            "sdcard1:MyVault/简历.txt",
            "primary:简历/Master目录/导出.txt",
        )) {
            assertNull("合法库外目标不应被误拒：$targetId", VaultExportGuard.encryptedVaultContainmentError(safeAuthority, targetId, vaultTree))
        }
    }

    @Test
    fun vaultAtVolumeRootRejectsEverythingOnSameVolumeOnly() {
        val vaultTree = "primary:"
        assertNotNull(VaultExportGuard.encryptedVaultContainmentError(safeAuthority, "primary:任意文件.txt", vaultTree))
        assertNotNull(VaultExportGuard.encryptedVaultContainmentError(safeAuthority, "primary:", vaultTree))
        assertNull(VaultExportGuard.encryptedVaultContainmentError(safeAuthority, "sdcard1:导出.txt", vaultTree))
    }

    @Test
    fun indeterminateLocationsAreRejectedFailClosedWithManualCheckHint() {
        val vaultTree = "primary:MyVault"
        val badTargets = listOf<String?>(
            null,
            "",
            "   ",
            "no-colon-doc-id",
            ":noVolume.txt",
            "primary:Vault:extra.txt",
            "primary:MyVault//双斜杠.txt",
            "primary:MyVault/./current.txt",
            "primary:MyVault/../escape.txt",
            "primary:bad\ncontrol.txt",
        )
        for (target in badTargets) {
            val error = VaultExportGuard.encryptedVaultContainmentError(safeAuthority, target, vaultTree)
            assertNotNull("不可判定目标应拒绝：$target", error)
            assertContainsManualCheckAndNoDelete(error!!)
        }

        for (badAuthority in listOf<String?>(null, "", "com.google.android.apps.docs.storage", "com.android.providers.downloads.documents")) {
            val error = VaultExportGuard.encryptedVaultContainmentError(badAuthority, "primary:外部.txt", vaultTree)
            assertNotNull(error)
            assertContainsManualCheckAndNoDelete(error!!)
        }

        for (badTree in listOf<String?>(null, "", "  ", "非法无卷格式")) {
            val error = VaultExportGuard.encryptedVaultContainmentError(safeAuthority, "primary:外部.txt", badTree)
            assertNotNull("根标识不可判定时必须失败关闭", error)
            assertContainsManualCheckAndNoDelete(error!!)
        }
    }

    @Test
    fun encryptedReservedNamesAndExportSizeGuardsRemainIntact() {
        val hex64 = "0123456789abcdef".repeat(4)
        for (reserved in listOf("vault.mlv", "VAULT.MLV", " vault.mlv ", "档案格式.md", "$hex64.enc", "${hex64.uppercase()}.ENC")) {
            assertTrue(ShellModel.isReservedArchiveName(reserved))
            val error = ShellModel.exportTargetError(ShellExportTargetInfo(reserved, 0L))
            assertNotNull(error)
            assertTrue(error!!.contains("保留文件名"))
        }
        for (normal in listOf("简历.txt", "vault.mlv.txt", "abc.enc", "${"a".repeat(63)}.enc", "${"a".repeat(65)}.enc")) {
            assertTrue("不应误伤普通文件名：$normal", !ShellModel.isReservedArchiveName(normal))
            assertNull(ShellModel.exportTargetError(ShellExportTargetInfo(normal, 0L)))
        }
        assertNotNull(ShellModel.exportTargetError(ShellExportTargetInfo("简历.txt", 10L)))
        assertNotNull(ShellModel.exportTargetError(ShellExportTargetInfo("简历.txt", null)))
        assertNotNull(ShellModel.exportTargetError(ShellExportTargetInfo("简历.txt", -1L)))
    }

    private fun assertContainsManualCheckAndNoDelete(message: String) {
        assertTrue("提示必须含手动核对：" + message, message.contains("手动核对"))
        assertTrue("提示必须说明不删除文件：" + message, message.contains("不会删除"))
        assertTrue("提示必须说明未写入：" + message, message.contains("未写入") || message.contains("未修改"))
    }
}
