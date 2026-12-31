package com.mylifeos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset

class ArchiveCodecTest {
    @Test
    fun desktopV1RecordRoundTripsByteForByte() {
        val record = ArchiveRecord(
            uid = "0123456789abcdef",
            version = 1,
            kind = "经历",
            created = "2025-01-02T03:04:05+00:00",
            whenText = "约 2025 年",
            state = "",
            links = listOf("fedcba9876543210.1"),
            body = "虚构正文",
        )
        val markdown = "# 经历\n\n" +
            "- 记录时间：2025-01-02T03:04:05+00:00\n" +
            "- 发生时间：约 2025 年\n" +
            "- 判断状态：\n" +
            "- 关联：[fedcba9876543210.1](fedcba9876543210.1.md)\n\n" +
            "---\n虚构正文"
        assertEquals(markdown, ArchiveCodec.markdown(record))
        val parsed = ArchiveCodec.readRecord(
            "0123456789abcdef.1.md",
            record.uid,
            record.version,
            markdown.toByteArray(Charsets.UTF_8),
        )
        assertEquals(record, parsed)
        assertEquals("0123456789abcdef.1", record.key)
    }

    @Test
    fun recordBodyMayContainSeparatorAndCarriageReturns() {
        val record = ArchiveRecord(
            uid = "0123456789abcdef",
            version = 2,
            kind = "经历",
            created = "2025-01-02T03:04:05+00:00",
            whenText = "",
            state = "",
            links = emptyList(),
            body = "第一行\r\n第二行\r第三行\n\n---\n结束",
        )
        val raw = ArchiveCodec.markdown(record).toByteArray(Charsets.UTF_8)
        val parsed = ArchiveCodec.readRecord("0123456789abcdef.2.md", record.uid, record.version, raw)
        assertEquals(record, parsed)
        assertEquals("第一行\n第二行\n第三行\n\n---\n结束", ArchiveCodec.normalizeNewlines(parsed.body))
    }

    @Test
    fun malformedAndNonCanonicalFilesAreRejected() {
        val uid = "0123456789abcdef"
        val valid = ArchiveCodec.markdown(
            ArchiveRecord(uid, 1, "经历", "2025-01-02T03:04:05+00:00", "", "", emptyList(), "虚构正文"),
        )
        fun read(text: String): ArchiveRecord =
            ArchiveCodec.readRecord("$uid.1.md", uid, 1, text.toByteArray(Charsets.UTF_8))

        expectThrows(IllegalArgumentException::class.java) { read("损坏的标题") }
        expectThrows(IllegalArgumentException::class.java) {
            read(valid.replace("- 关联：", "- 额外：x\n- 关联："))
        }
        expectThrows(IllegalArgumentException::class.java) {
            read(valid.replace("- 关联：", "- 关联：garbage"))
        }
        expectThrows(IllegalArgumentException::class.java) {
            read(valid.replace("- 判断状态：", "- 判断状态 ："))
        }
        expectThrows(IllegalArgumentException::class.java) {
            read(valid.replace("\n", "\r\n"))
        }
        expectThrows(IllegalArgumentException::class.java) {
            ArchiveCodec.readRecord("$uid.1.md", uid, 1, byteArrayOf(0xC3.toByte(), 0x28))
        }
    }

    @Test
    fun filenameParsingMatchesCoreRulesAndRejectsOverflow() {
        val parsed = ArchiveCodec.classifyFilename("0123456789abcdef.1.md")
        assertEquals(ArchiveCodec.FilenameResult.Valid("0123456789abcdef", 1), parsed)
        assertEquals(
            ArchiveCodec.FilenameResult.Valid("0123456789abcdef", Long.MAX_VALUE),
            ArchiveCodec.classifyFilename("0123456789abcdef.${Long.MAX_VALUE}.md"),
        )
        val ignored = listOf(
            "0123456789ABCDEF.1.md",
            "0123456789abcdef.01.md",
            "0123456789abcdef.0.md",
            "x0123456789abcdef.1.md",
            "0123456789abcdef.1.md.bak",
            "0123456789abcdef.1.MD",
            "说明.txt",
            ".0123456789abcdef.1.md.tmp-0123456789abcdef",
        )
        for (name in ignored) {
            assertEquals(name, ArchiveCodec.FilenameResult.NotMatch, ArchiveCodec.classifyFilename(name))
        }
        assertEquals(
            ArchiveCodec.FilenameResult.Overflow,
            ArchiveCodec.classifyFilename("0123456789abcdef.9223372036854775808.md"),
        )
        assertEquals(
            ArchiveCodec.FilenameResult.Overflow,
            ArchiveCodec.classifyFilename("0123456789abcdef.18446744073709551616.md"),
        )
    }

    @Test
    fun recordValidationMatchesKindsStatesLinksAndJudgmentEvidence() {
        val event = ArchiveRecord(
            "0123456789abcdef", 1, "经历", "2025-01-02T03:04:05+00:00", "", "", emptyList(), "虚构经历",
        )
        val person = ArchiveRecord(
            "1111111111111111", 1, "人物", "2025-01-02T03:04:05+00:00", "", "", emptyList(), "虚构人物",
        )
        val records = listOf(event, person)
        ArchiveCodec.validateRecord(event, records)

        fun expectMessage(needle: String, build: () -> ArchiveRecord) {
            val error = expectThrows(IllegalArgumentException::class.java) {
                ArchiveCodec.validateRecord(build(), records)
            }
            assertTrue(error.message.orEmpty().contains(needle))
        }

        expectMessage("有效类型并填写正文") { event.copy(kind = "未知") }
        expectMessage("有效类型并填写正文") { event.copy(body = "　") }
        expectMessage("有效类型并填写正文") { event.copy(body = "\u00A0\u001C") }
        expectMessage("发生时间只允许一行") { event.copy(whenText = "第一行\n第二行") }
        expectMessage("发生时间只允许一行") { event.copy(whenText = "第一行\r第二行") }
        expectMessage("只有判断需要确认状态") { event.copy(state = "已确认") }
        expectMessage("不存在的记录或自身") { event.copy(links = listOf("../../outside")) }
        expectMessage("不存在的记录或自身") { event.copy(links = listOf(event.key)) }
        expectMessage("判断需要确认状态和至少一条经历作为依据") {
            ArchiveRecord("2222222222222222", 1, "判断", "2025-01-02T03:04:05+00:00", "", "已确认", emptyList(), "虚构判断")
        }
        expectMessage("判断需要确认状态和至少一条经历作为依据") {
            ArchiveRecord("2222222222222222", 1, "判断", "2025-01-02T03:04:05+00:00", "", "已确认", listOf(person.key), "虚构判断")
        }
        expectMessage("判断需要确认状态和至少一条经历作为依据") {
            ArchiveRecord("2222222222222222", 1, "判断", "2025-01-02T03:04:05+00:00", "", "未知", listOf(event.key), "虚构判断")
        }
        ArchiveCodec.validateRecord(
            ArchiveRecord("2222222222222222", 1, "判断", "2025-01-02T03:04:05+00:00", "", "已撤回", listOf(event.key), "虚构判断"),
            records,
        )
    }

    @Test
    fun createdNameAndUtf8EncodingAreStrict() {
        assertTrue(ArchiveCodec.validateCreatedName("档案格式.md") == "档案格式.md")
        expectThrows(IllegalArgumentException::class.java) { ArchiveCodec.validateCreatedName("../outside") }
        expectThrows(IllegalArgumentException::class.java) { ArchiveCodec.validateCreatedName("") }
        expectThrows(IllegalArgumentException::class.java) { ArchiveCodec.validateCreatedName("a".repeat(256)) }
        expectThrows(IllegalArgumentException::class.java) {
            ArchiveCodec.encodeUtf8("坏代理\uD800", "档案内容不是有效的 UTF-8 文本，无法保存。")
        }
    }

    @Test
    fun localTimestampKeepsTimezoneOffsetAndSecondsLikeCore() {
        val instant = Instant.parse("2025-01-02T03:04:05Z")
        assertEquals(
            "2025-01-02T11:04:05+08:00",
            ArchiveCodec.formatLocalIso(instant, ZoneId.of("Asia/Shanghai")),
        )
        assertEquals(
            "2025-01-02T03:04:05+00:00",
            ArchiveCodec.formatLocalIso(instant, ZoneOffset.UTC),
        )
        assertEquals(
            "2025-01-02T08:34:20+05:30:15",
            ArchiveCodec.formatLocalIso(instant, ZoneOffset.ofHoursMinutesSeconds(5, 30, 15)),
        )
        assertTrue(ArchiveCodec.nowLocalIso().matches(Regex("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}[+-]\\d{2}:\\d{2}(:\\d{2})?")))
        assertFalse(ArchiveCodec.nowLocalIso().endsWith("Z"))
    }

    @Test
    fun onlyExternalStorageSafProviderIsAccepted() {
        assertTrue(ArchiveSafPolicy.isSafeProvider("com.android.externalstorage.documents"))
        assertFalse(ArchiveSafPolicy.isSafeProvider("com.example.cloud.documents"))
        assertFalse(ArchiveSafPolicy.isSafeProvider(null))
    }
}
