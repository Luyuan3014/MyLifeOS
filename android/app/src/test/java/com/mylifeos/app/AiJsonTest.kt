package com.mylifeos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class AiJsonTest {
    @Test
    fun parseStandardTypesAndEscapes() {
        val root = AiJson.parse("{\"a\":[1,-2,3.5,true,false,null],\"s\":\"引号\\\"斜杠\\\\换行\\n制表\\t\\u4E2D\",\"emoji\":\"\\uD83D\\uDE00\"}") as Map<*, *>
        assertEquals(listOf(1L, -2L, 3.5, true, false, null), root["a"])
        assertEquals("引号\"斜杠\\换行\n制表\t中", root["s"])
        assertEquals("\uD83D\uDE00", root["emoji"])
        assertEquals(emptyList<Any?>(), AiJson.parse("  [ ] "))
        assertEquals(emptyMap<String, Any?>(), AiJson.parse("{}"))
        assertEquals(1e30, AiJson.parse("1e30") as Double, 0.0)
    }

    @Test
    fun parseRejectsMalformedAndDuplicateInput() {
        val invalid = listOf(
            "",
            "   ",
            "{",
            "[1,]",
            "{\"a\":1,}",
            "{\"a\":1,\"a\":2}",
            "{'a':1}",
            "NaN",
            "+1",
            "01",
            "-",
            "1.",
            ".5",
            "1e",
            "1e+",
            "\"unterminated",
            "\"bad\\xescape\"",
            "\"control\nnewline\"",
            "true false",
            "[] trailing",
            "// comment\n{}",
            "{\"a\" 1}",
            "[1 2]",
            "tru",
        )
        for (text in invalid) {
            assertThrows("应拒绝：$text", IllegalArgumentException::class.java) { AiJson.parse(text) }
        }
        assertThrows(IllegalArgumentException::class.java) {
            AiJson.parse("[".repeat(80) + "]".repeat(80))
        }
    }

    @Test
    fun quoteEscapesControlAndRoundTripsUnicode() {
        val original = "中文 \"quoted\" \\ slash\nline2\t\b\u0007 \uD83D\uDE00 end"
        val encoded = AiJson.quote(original)
        assertEquals(original, AiJson.parse(encoded))
        assertFalse(encoded.contains("\n"))
        assertEquals("\"\\ufffd\"", AiJson.quote("\uD800"))
    }
}
