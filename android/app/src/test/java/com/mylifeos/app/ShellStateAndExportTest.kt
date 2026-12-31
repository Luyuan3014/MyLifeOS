package com.mylifeos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ShellStateAndExportTest {
    private class MapBag : ShellStateCodec.StateBag {
        val map = LinkedHashMap<String, Any?>()
        override fun putString(key: String, value: String?) { map[key] = value }
        override fun putStringList(key: String, value: ArrayList<String>?) { map[key] = value?.let { ArrayList(it) } }
        override fun getString(key: String): String? = map[key] as? String
        @Suppress("UNCHECKED_CAST")
        override fun getStringList(key: String): List<String>? = map[key] as? List<String>
    }

    @Test
    fun shellScreenModelsCarryNoCredentialTypedFields() {
        val subclasses = ShellScreen::class.java.declaredClasses
        assertTrue(subclasses.isNotEmpty())
        for (sub in subclasses) {
            val javaClass = sub
            for (field in javaClass.declaredFields) {
                if (javaClass.isSynthetic || java.lang.reflect.Modifier.isStatic(field.modifiers)) continue
                assertTrue(field.type != ByteArray::class.java)
                assertTrue(field.type != CharArray::class.java)
                val lowerName = field.name.lowercase()
                assertTrue("字段名疑似凭据：$lowerName", !lowerName.contains("password") && !lowerName.contains("secret") && !lowerName.contains("masterkey") && !lowerName.contains("recoverykey"))
            }
        }
    }

    @Test
    fun stateCodecNeverPersistsPasswordSetupOrOneTimeRecoveryKey() {
        val uri = "content://com.android.externalstorage.documents/tree/primary%3Aencrypted"

        val unlock = ShellScreen.VaultUnlock(uri)
        val unlockBag = MapBag()
        ShellStateCodec.saveTo(unlockBag, unlock)
        assertEquals(setOf("shell_screen_type", "shell_vault_uri"), unlockBag.map.keys)
        assertEquals(unlock, ShellStateCodec.restoreFrom(unlockBag))

        val createScreen = ShellScreen.CreateVaultPassword(
            targetUriString = uri,
            forMigration = true,
            sourceUriString = "content://source",
            sourceLabel = "旧明文",
        )
        val createBag = MapBag()
        ShellStateCodec.saveTo(createBag, createScreen)
        assertEquals(mapOf("shell_screen_type" to "picker"), createBag.map)
        assertEquals(ShellScreen.Picker, ShellStateCodec.restoreFrom(createBag))

        val keyBag = MapBag()
        ShellStateCodec.saveTo(keyBag, ShellScreen.VaultRecoveryKey)
        assertEquals(mapOf("shell_screen_type" to "picker"), keyBag.map)
        assertEquals(ShellScreen.Picker, ShellStateCodec.restoreFrom(keyBag))
    }

    @Test
    fun existingEditorAndNavigationStateRoundTripsUnchanged() {
        val screens = listOf(
            ShellScreen.Picker,
            ShellScreen.Home("关键词", "经历"),
            ShellScreen.Detail("0123456789abcdef.1"),
            ShellScreen.History("0123456789abcdef", "0123456789abcdef.2"),
            ShellScreen.Editor("经历", "草稿正文（非凭据）", "2025", "", listOf("1111111111111111.1"), "1111111111111111.1", "0123456789abcdef.1"),
            ShellScreen.FormatDoc,
        )
        for (screen in screens) {
            val bag = MapBag()
            ShellStateCodec.saveTo(bag, screen)
            assertEquals(screen, ShellStateCodec.restoreFrom(bag))
        }
    }

    @Test
    fun encryptedSessionRedactionDropsDraftBodyAndSearchQueryFromSavedState() {
        val draftBody = "解密后的私密草稿正文绝不进 Bundle"
        val editor = ShellScreen.Editor("经历", draftBody, "秘密时间", "", listOf("1111111111111111.1"), null, null)
        val redacted = ShellStateCodec.redactForEncrypted(editor)
        assertEquals(ShellScreen.Home(), redacted)
        val bag = MapBag()
        ShellStateCodec.saveTo(bag, redacted)
        assertTrue(bag.map.values.none { it.toString().contains(draftBody) || it.toString().contains("秘密时间") })

        val homeBag = MapBag()
        ShellStateCodec.saveTo(homeBag, ShellStateCodec.redactForEncrypted(ShellScreen.Home("敏感搜索词", "经历")))
        assertTrue(homeBag.map.values.none { it.toString().contains("敏感搜索词") })
    }

    @Test
    fun exportIsolationBlocksVaultNamesAndKeepsStrictSizeRules() {
        val hex64 = "0123456789abcdef".repeat(4)
        for (name in listOf("vault.mlv", "VAULT.MLV", " vault.mlv ", "$hex64.enc", "$hex64.ENC")) {
            assertTrue(ShellModel.isReservedArchiveName(name))
            val error = ShellModel.exportTargetError(ShellExportTargetInfo(name, 0L))
            assertNotNull(error)
            assertTrue(error!!.contains("保留文件名"))
        }
        assertNull(ShellModel.exportTargetError(ShellExportTargetInfo("简历.txt", 0L)))
        assertNull(ShellModel.exportTargetError(ShellExportTargetInfo("vault.mlv.txt", 0L)))
        assertNotNull(ShellModel.exportTargetError(ShellExportTargetInfo("简历.txt", 1L)))
        assertNotNull(ShellModel.exportTargetError(ShellExportTargetInfo("简历.txt", null)))
        assertNotNull(ShellModel.exportTargetError(ShellExportTargetInfo("简历.txt", -1L)))
        assertNotNull(ShellModel.exportTargetError(ShellExportTargetInfo(null, 0L)))
    }
}
