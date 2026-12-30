package com.mylifeos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class AiModelTest {
    private fun assertAiError(expectedPart: String, block: () -> Unit): AiException {
        val error = assertThrows(AiException::class.java) { block() }
        val message = error.message ?: ""
        assertTrue("错误信息应包含「$expectedPart」，实际为「$message」", message.contains(expectedPart))
        return error
    }

    @Test
    fun validateBaseUrlNormalizesValidHttpsAddresses() {
        assertEquals("https://api.example.com/v1", AiUrl.validateBaseUrl("https://api.example.com/v1"))
        assertEquals("https://api.example.com/v1", AiUrl.validateBaseUrl("  https://API.Example.com/v1/  "))
        assertEquals("https://api.example.com", AiUrl.validateBaseUrl("https://api.example.com/"))
        assertEquals("https://api.example.com:8443/openai/v1", AiUrl.validateBaseUrl("https://api.example.com:8443/openai/v1/"))
        assertEquals("https://93.184.216.34/v1", AiUrl.validateBaseUrl("https://93.184.216.34/v1"))
        assertEquals("https://[2606:4700:4700::1111]/v1", AiUrl.validateBaseUrl("https://[2606:4700:4700::1111]/v1"))
        assertEquals("https://172.15.0.1/v1", AiUrl.validateBaseUrl("https://172.15.0.1/v1"))
        assertEquals("https://172.32.0.1/v1", AiUrl.validateBaseUrl("https://172.32.0.1/v1"))
        assertEquals("https://100.63.0.1/v1", AiUrl.validateBaseUrl("https://100.63.0.1/v1"))
        assertEquals("https://198.17.0.1/v1", AiUrl.validateBaseUrl("https://198.17.0.1/v1"))
        assertEquals("https://api.example.com/v1/chat/completions", AiUrl.buildChatEndpoint("https://api.example.com/v1/"))
    }

    @Test
    fun validateBaseUrlRejectsNonHttpsAndMalformedAddresses() {
        assertAiError("请填写接口地址") {  AiUrl.validateBaseUrl("   ") }
        assertAiError("https") {  AiUrl.validateBaseUrl("http://api.example.com/v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("ftp://api.example.com/v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("api.example.com/v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://user:pass@api.example.com/v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://user@api.example.com/v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://api.example.com/v1?x=1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://api.example.com/v1#frag") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://api.example.com/v1\r\nX-Evil: 1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://api.example.com/v 1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://api.example.com:0/v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://api.example.com:65536/v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://api.example.com:abc/v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://api.example.com:0443/v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://api.example.com/../v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://api.example.com/a/./b") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://api.example.com/%zz") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://api.example.com/%0") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://api.example.com/%00") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://api.example.com/%7F") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://api.example.com/a|b") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https:///v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://-bad.example.com/v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://bad-.example.com/v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://exa_mple.com/v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://example..com/v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://example.com./v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://intranet/v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://example.123/v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://0177.0.0.1/v1") }
        assertAiError("格式无效") {  AiUrl.validateBaseUrl("https://2130706433/v1") }
        assertAiError("接口地址过长") {  AiUrl.validateBaseUrl("https://" + "a".repeat(1025) + ".com") }
    }

    @Test
    fun validateBaseUrlRejectsLocalPrivateAndReservedHosts() {
        val blocked = listOf(
            "https://localhost/v1",
            "https://sub.localhost/v1",
            "https://127.0.0.1/v1",
            "https://127.0.0.1:8443/v1",
            "https://127.8.9.10/v1",
            "https://10.0.0.1/v1",
            "https://172.16.0.1/v1",
            "https://172.31.255.255/v1",
            "https://192.168.1.1/v1",
            "https://169.254.169.254/v1",
            "https://0.0.0.0/v1",
            "https://100.64.0.1/v1",
            "https://100.127.0.1/v1",
            "https://192.0.2.10/v1",
            "https://198.18.0.1/v1",
            "https://198.51.100.1/v1",
            "https://203.0.113.1/v1",
            "https://224.0.0.1/v1",
            "https://240.0.0.1/v1",
            "https://255.255.255.255/v1",
            "https://[::1]/v1",
            "https://[::]/v1",
            "https://[fe80::1]/v1",
            "https://[fc00::1]/v1",
            "https://[fd12:3456::1]/v1",
            "https://[::ffff:127.0.0.1]/v1",
            "https://[::ffff:10.0.0.1]/v1",
            "https://[::10.0.0.1]/v1",
            "https://[64:ff9b::127.0.0.1]/v1",
            "https://[64:ff9b::c0a8:101]/v1",
            "https://foo.local/v1",
            "https://foo.internal/v1",
            "https://printer.home.arpa/v1",
        )
        for (url in blocked) {
            val error = assertThrows(AiException::class.java) { AiUrl.validateBaseUrl(url) }
            assertTrue("应拒绝 $url，实际错误：${error.message}", (error.message ?: "").contains("不能指向本机、内网或保留地址"))
        }
    }

    @Test
    fun validateModelAndApiKeyBoundaries() {
        assertEquals("gpt-4o-mini", AiUrl.validateModel("  gpt-4o-mini  "))
        assertEquals("m".repeat(256), AiUrl.validateModel("m".repeat(256)))
        assertAiError("请填写模型名称") {  AiUrl.validateModel("  ") }
        assertAiError("模型名称过长") {  AiUrl.validateModel("m".repeat(257)) }
        assertAiError("模型名称无效") {  AiUrl.validateModel("bad\nmodel") }
        assertAiError("模型名称无效") {  AiUrl.validateModel("bad\u0000model") }

        assertEquals("sk-abc", AiUrl.validateApiKey("  sk-abc  ", allowEmpty = false))
        assertEquals("", AiUrl.validateApiKey("   ", allowEmpty = true))
        assertEquals("k".repeat(2048), AiUrl.validateApiKey("k".repeat(2048), allowEmpty = false))
        assertAiError("请填写密钥") {  AiUrl.validateApiKey("  ", allowEmpty = false) }
        assertAiError("密钥过长") {  AiUrl.validateApiKey("k".repeat(2049), allowEmpty = false) }
        assertAiError("空白或非法字符") {  AiUrl.validateApiKey("sk-abc\r\nX-Evil: 1", allowEmpty = false) }
        assertAiError("空白或非法字符") {  AiUrl.validateApiKey("sk abc", allowEmpty = false) }
        assertAiError("空白或非法字符") {  AiUrl.validateApiKey("sk-\u4e2d\u6587", allowEmpty = false) }
    }

    @Test
    fun configRulesBindSavedKeyToEndpoint() {
        val saved = AiConfig("https://api.example.com/v1", "gpt-4o-mini", "sk-old")
        assertEquals(saved, AiConfigRules.resolve(saved, "https://api.example.com/v1/", "gpt-4o-mini", "", false))
        assertEquals("sk-new", AiConfigRules.resolve(saved, "https://api.example.com/v1", "gpt-4o-mini", " sk-new ", false).apiKey)
        assertEquals("sk-new", AiConfigRules.resolve(saved, "https://other.example.com/v1", "gpt-4o-mini", "sk-new", false).apiKey)
        assertAiError("接口地址已变更") {  AiConfigRules.resolve(saved, "https://other.example.com/v1", "gpt-4o-mini", "", false) }
        assertEquals("", AiConfigRules.resolve(saved, "https://other.example.com/v1", "gpt-4o-mini", "", true).apiKey)
        assertEquals("", AiConfigRules.resolve(saved, "https://api.example.com/v1", "gpt-4o-mini", "sk-ignored", true).apiKey)
        assertAiError("请填写密钥") {  AiConfigRules.resolve(null, "https://api.example.com/v1", "gpt-4o-mini", "", false) }
        assertEquals("", AiConfigRules.resolve(null, "https://api.example.com/v1", "gpt-4o-mini", "", true).apiKey)
        val noKeySaved = AiConfig("https://api.example.com/v1", "gpt-4o-mini", "")
        assertEquals("", AiConfigRules.resolve(noKeySaved, "https://api.example.com/v1", "gpt-4o-mini", "", false).apiKey)
    }

    @Test
    fun configToStringNeverContainsApiKey() {
        val text = AiConfig("https://api.example.com/v1", "gpt-4o-mini", "sk-very-secret-value").toString()
        assertFalse(text.contains("sk-very-secret-value"))
        assertTrue(text.contains("hasKey=true"))
    }

    @Test
    fun promptBuildsFromUserTextAndEnforcesByteLimit() {
        val prompt = AiPrompt.buildSuggestionPrompt("  想换一份工作  ")
        assertTrue(prompt.startsWith(AiPrompt.INSTRUCTION))
        assertTrue(prompt.endsWith("用户的话：\n想换一份工作"))
        assertTrue(prompt.contains("重点："))
        assertTrue(prompt.contains("下一步："))

        assertAiError("请先填写想推进的事") {  AiPrompt.validateInput("   ") }
        val baseBytes = AiPrompt.utf8ByteLength(AiPrompt.buildSuggestionPrompt(""))
        val allowed = "a".repeat(AiLimits.MAX_PROMPT_BYTES - baseBytes)
        assertTrue(AiPrompt.validateInput(allowed).endsWith(allowed))
        val tooLong = "a".repeat(AiLimits.MAX_PROMPT_BYTES - baseBytes + 1)
        assertAiError("16 KiB") {  AiPrompt.validateInput(tooLong) }
    }

    @Test
    fun parseSuggestionAcceptsPlainAndMarkdownForms() {
        assertEquals(AiSuggestion("整理简历", "打开模板"), AiPrompt.parseSuggestion("重点：整理简历\n下一步：打开模板"))
        assertEquals(
            AiSuggestion("整理简历", "打开模板"),
            AiPrompt.parseSuggestion("```text\n重点：整理简历\n下一步：打开模板\n```"),
        )
        assertEquals(
            AiSuggestion("整理简历", "打开模板"),
            AiPrompt.parseSuggestion("### 重点：**整理简历**\n- 下一步：`打开模板`\n- 目标：参考\n- 项目：忽略"),
        )
        assertEquals(
            AiSuggestion("写完初稿", "列出三条经历"),
            AiPrompt.parseSuggestion("1. 今日重点: 写完初稿\n2、第一步：列出三条经历"),
        )
        assertEquals(
            AiSuggestion("整理 简历", "打开 模板"),
            AiPrompt.parseSuggestion("重点：  **整理**   简历 \r\n下一步: 打开\t模板"),
        )
        assertEquals(
            AiSuggestion("a", "b"),
            AiPrompt.parseSuggestion("重点：a\n下一步：b\n重点：重复忽略\n下一步：重复忽略"),
        )
    }

    @Test
    fun parseSuggestionRejectsMissingOrEmptyFields() {
        assertAiError("缺少「重点」或「下一步」") {  AiPrompt.parseSuggestion("重点：只有重点") }
        assertAiError("缺少「重点」或「下一步」") {  AiPrompt.parseSuggestion("下一步：只有下一步") }
        assertAiError("缺少「重点」或「下一步」") {  AiPrompt.parseSuggestion("重点：无\n下一步：做点什么") }
        assertAiError("缺少「重点」或「下一步」") {  AiPrompt.parseSuggestion("重点：（无）\n下一步：做点什么") }
        assertAiError("缺少「重点」或「下一步」") {  AiPrompt.parseSuggestion("") }
    }

    @Test
    fun parseSuggestionTruncatesLongValues() {
        val suggestion = AiPrompt.parseSuggestion("重点：${"重".repeat(350)}\n下一步：做")
        assertEquals(300, suggestion.focus.length)
        assertTrue(suggestion.focus.endsWith("…"))
    }

    @Test
    fun actionDraftMatchesArchiveFormat() {
        val draft = AiActionFormat.buildDraft("  整理简历  ", " 打开模板 ")
        assertEquals("项目", draft.kind)
        assertEquals("", draft.whenText)
        assertEquals("", draft.state)
        assertEquals(emptyList<String>(), draft.links)
        assertNull(draft.baseKey)
        assertEquals(
            "【MyLifeOS 今日行动 v1】\n- 重点：整理简历\n- 下一步：打开模板\n- 状态：进行中\n- 回看：",
            draft.body,
        )
        val completed = AiActionFormat.formatBody("整理简历", "打开模板", status = "已完成", reviewRaw = " 已完成初稿 ")
        assertTrue(completed.contains("- 状态：已完成"))
        assertTrue(completed.endsWith("- 回看：已完成初稿"))
        assertAiError("行动状态只能是进行中、已完成或已归档") {  AiActionFormat.formatBody("a", "b", status = "完成") }
    }

    @Test
    fun actionDraftRejectsInvalidFields() {
        assertAiError("请填写今日重点") {  AiActionFormat.buildDraft("  ", "做") }
        assertAiError("请填写下一步行动") {  AiActionFormat.buildDraft("想", "  ") }
        assertAiError("不能换行") {  AiActionFormat.buildDraft("第一行\n第二行", "做") }
        assertAiError("不能换行") {  AiActionFormat.buildDraft("想", "做\r事") }
        assertAiError("NUL") {  AiActionFormat.buildDraft("想\u0000", "做") }
        assertEquals(4096, AiActionFormat.cleanField("今日重点", "a".repeat(4096), false).length)
        assertAiError("今日重点过长") {  AiActionFormat.buildDraft("a".repeat(4097), "做") }
        assertEquals(1365, AiActionFormat.cleanField("今日重点", "中".repeat(1365), false).length)
        assertAiError("今日重点过长") {  AiActionFormat.buildDraft("中".repeat(1366), "做") }
        assertAiError("下一步行动过长") {  AiActionFormat.buildDraft("想", "a".repeat(4097)) }
    }
}
