package com.mylifeos.app

import java.net.Inet4Address
import java.net.InetAddress
import java.net.UnknownHostException
import java.util.Locale

open class AiException(message: String) : Exception(message)

class AiCancelledException : AiException("已取消发送。")

data class AiConfig(
    val baseUrl: String,
    val model: String,
    val apiKey: String,
) {
    val hasKey: Boolean get() = apiKey.isNotEmpty()

    override fun toString(): String = "AiConfig(baseUrl=$baseUrl, model=$model, hasKey=$hasKey)"
}

data class AiSuggestion(val focus: String, val next: String)

object AiLimits {
    const val MAX_BASE_URL_CHARS = 1024
    const val MAX_MODEL_BYTES = 256
    const val MAX_API_KEY_CHARS = 2048
    const val MAX_PROMPT_BYTES = 16 * 1024
    const val MAX_RESPONSE_BYTES = 1024 * 1024
    const val MAX_ACTION_FIELD_BYTES = 4096
    const val MAX_SUGGESTION_CHARS = 300
    const val CONNECT_TIMEOUT_MS = 15_000
    const val READ_TIMEOUT_MS = 30_000
    const val TOTAL_TIMEOUT_MS = 60_000L
}

object AiUrl {
    private const val INVALID_URL = "接口地址格式无效，请填写以 https:// 开头的完整地址。"
    private const val DANGEROUS_HOST = "接口地址不能指向本机、内网或保留地址。"
    private const val FORBIDDEN_URL_CHARS = "\"<>\\^`{|}?#@"

    fun validateBaseUrl(raw: String): String {
        val input = raw.trim()
        if (input.isEmpty()) throw AiException("请填写接口地址。")
        if (input.length > AiLimits.MAX_BASE_URL_CHARS) throw AiException("接口地址过长。")
        for (ch in input) {
            val code = ch.code
            if (code <= 0x20 || code >= 0x7F || FORBIDDEN_URL_CHARS.indexOf(ch) >= 0) {
                throw AiException(INVALID_URL)
            }
        }
        val lower = input.lowercase(Locale.ROOT)
        if (!lower.startsWith("https://")) {
            if (lower.startsWith("http://")) throw AiException("接口地址需以 https:// 开头。")
            throw AiException(INVALID_URL)
        }
        val rest = input.substring(8)
        val slash = rest.indexOf('/')
        val authority = if (slash >= 0) rest.substring(0, slash) else rest
        val rawPath = if (slash >= 0) rest.substring(slash) else ""
        if (authority.isEmpty()) throw AiException(INVALID_URL)

        val hostForUrl: String
        var port: Int? = null
        if (authority.startsWith("[")) {
            val close = authority.indexOf(']')
            if (close <= 1) throw AiException(INVALID_URL)
            val host = authority.substring(1, close).lowercase(Locale.ROOT)
            if (close + 1 < authority.length) {
                if (authority[close + 1] != ':') throw AiException(INVALID_URL)
                port = parsePort(authority.substring(close + 2))
            }
            val address = parseIpv6Literal(host) ?: throw AiException(INVALID_URL)
            if (isDangerousAddress(address)) throw AiException(DANGEROUS_HOST)
            hostForUrl = "[$host]"
        } else {
            val colon = authority.indexOf(':')
            val host: String
            if (colon >= 0) {
                if (authority.indexOf(':', colon + 1) >= 0) throw AiException(INVALID_URL)
                host = authority.substring(0, colon).lowercase(Locale.ROOT)
                port = parsePort(authority.substring(colon + 1))
            } else {
                host = authority.lowercase(Locale.ROOT)
            }
            if (host.isEmpty()) throw AiException(INVALID_URL)
            val looksIpv4 = host.all { it in '0'..'9' || it == '.' }
            if (looksIpv4) {
                val octets = parseIpv4(host) ?: throw AiException(INVALID_URL)
                if (isDangerousIpv4(octets)) throw AiException(DANGEROUS_HOST)
            } else {
                validateHostname(host)
            }
            hostForUrl = host
        }
        val path = validatePath(rawPath)
        val portPart = if (port != null) ":$port" else ""
        val canonical = "https://$hostForUrl$portPart$path"
        if (canonical.length > AiLimits.MAX_BASE_URL_CHARS) throw AiException("接口地址过长。")
        return canonical
    }

    fun buildChatEndpoint(baseUrl: String): String = validateBaseUrl(baseUrl) + "/chat/completions"

    fun validateModel(raw: String): String {
        val model = raw.trim()
        if (model.isEmpty()) throw AiException("请填写模型名称。")
        if (AiPrompt.utf8ByteLength(model) > AiLimits.MAX_MODEL_BYTES) throw AiException("模型名称过长。")
        for (ch in model) {
            if (ch.code < 0x20 || ch.code == 0x7F) throw AiException("模型名称无效。")
        }
        return model
    }

    fun validateApiKey(raw: String, allowEmpty: Boolean): String {
        val key = raw.trim()
        if (key.isEmpty()) {
            if (allowEmpty) return ""
            throw AiException("请填写密钥，或勾选「此地址不使用密钥」。")
        }
        if (key.length > AiLimits.MAX_API_KEY_CHARS) throw AiException("密钥过长。")
        for (ch in key) {
            if (ch.code < 0x21 || ch.code > 0x7E) throw AiException("密钥包含空白或非法字符，请重新填写。")
        }
        return key
    }

    internal fun isDangerousAddress(address: InetAddress): Boolean {
        if (address is Inet4Address) return isDangerousIpv4(address.address.map { it.toInt() and 0xFF }.toIntArray())
        val bytes = address.address
        if (address.isAnyLocalAddress || address.isLoopbackAddress || address.isLinkLocalAddress ||
            address.isSiteLocalAddress || address.isMulticastAddress
        ) {
            return true
        }
        if ((bytes[0].toInt() and 0xFE) == 0xFC) return true
        val embedded: ByteArray? = when {
            bytes.sliceArray(0 until 10).all { it.toInt() == 0 } &&
                (bytes[10].toInt() and 0xFF) == 0xFF && (bytes[11].toInt() and 0xFF) == 0xFF -> bytes.copyOfRange(12, 16)
            bytes.sliceArray(0 until 12).all { it.toInt() == 0 } -> bytes.copyOfRange(12, 16)
            bytes[0].toInt() == 0x00 && bytes[1].toInt() == 0x64 && (bytes[2].toInt() and 0xFF) == 0xFF &&
                (bytes[3].toInt() and 0xFF) == 0x9B && bytes.sliceArray(4 until 12).all { it.toInt() == 0 } -> bytes.copyOfRange(12, 16)
            else -> null
        }
        if (embedded != null) return isDangerousIpv4(IntArray(4) { embedded[it].toInt() and 0xFF })
        return false
    }

    private fun parsePort(text: String): Int {
        if (text.isEmpty() || text.length > 5) throw AiException(INVALID_URL)
        if (text.length > 1 && text[0] == '0') throw AiException(INVALID_URL)
        var value = 0
        for (ch in text) {
            if (ch !in '0'..'9') throw AiException(INVALID_URL)
            value = value * 10 + (ch - '0')
        }
        if (value !in 1..65535) throw AiException(INVALID_URL)
        return value
    }

    private fun parseIpv4(host: String): IntArray? {
        val parts = host.split('.')
        if (parts.size != 4) return null
        val out = IntArray(4)
        for (index in 0 until 4) {
            val part = parts[index]
            if (part.isEmpty() || part.length > 3) return null
            if (part.length > 1 && part[0] == '0') return null
            var value = 0
            for (ch in part) {
                if (ch !in '0'..'9') return null
                value = value * 10 + (ch - '0')
            }
            if (value > 255) return null
            out[index] = value
        }
        return out
    }

    private fun isDangerousIpv4(v: IntArray): Boolean {
        val a = v[0]
        val b = v[1]
        if (a == 0 || a == 10 || a == 127 || a >= 224) return true
        if (a == 100 && b in 64..127) return true
        if (a == 169 && b == 254) return true
        if (a == 172 && b in 16..31) return true
        if (a == 192 && b == 168) return true
        if (a == 192 && b == 0 && (v[2] == 0 || v[2] == 2)) return true
        if (a == 198 && (b == 18 || b == 19)) return true
        if (a == 198 && b == 51 && v[2] == 100) return true
        if (a == 203 && b == 0 && v[2] == 113) return true
        return false
    }

    private fun parseIpv6Literal(host: String): InetAddress? {
        if (host.isEmpty() || host.length > 64 || !host.contains(':')) return null
        for (ch in host) {
            if (ch !in '0'..'9' && ch !in 'a'..'f' && ch != ':' && ch != '.') return null
        }
        return try {
            InetAddress.getByName(host)
        } catch (_: UnknownHostException) {
            null
        } catch (_: SecurityException) {
            null
        }
    }

    private fun validateHostname(host: String) {
        if (host == "localhost" || host.endsWith(".localhost")) throw AiException(DANGEROUS_HOST)
        if (host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".home.arpa")) {
            throw AiException(DANGEROUS_HOST)
        }
        if (!host.contains('.') || host.length > 253) throw AiException(INVALID_URL)
        var labelStart = 0
        for (index in 0..host.length) {
            if (index == host.length || host[index] == '.') {
                val length = index - labelStart
                if (length == 0 || length > 63) throw AiException(INVALID_URL)
                if (host[labelStart] == '-' || host[index - 1] == '-') throw AiException(INVALID_URL)
                labelStart = index + 1
            } else {
                val ch = host[index]
                if (ch !in 'a'..'z' && ch !in '0'..'9' && ch != '-') throw AiException(INVALID_URL)
            }
        }
        val lastLabel = host.substringAfterLast('.')
        if (lastLabel.all { it in '0'..'9' }) throw AiException(INVALID_URL)
    }

    private fun validatePath(rawPath: String): String {
        if (rawPath.isEmpty()) return ""
        var path = rawPath
        while (path.endsWith("/")) path = path.dropLast(1)
        if (path.isEmpty()) return ""
        var index = 0
        var segmentStart = 0
        while (index < path.length) {
            val ch = path[index]
            if (ch == '/') {
                checkDotSegment(path, segmentStart, index)
                segmentStart = index + 1
                index++
                continue
            }
            if (ch == '%') {
                if (index + 2 >= path.length) throw AiException(INVALID_URL)
                val hi = hexValue(path[index + 1])
                val lo = hexValue(path[index + 2])
                if (hi < 0 || lo < 0) throw AiException(INVALID_URL)
                val decoded = (hi shl 4) or lo
                if (decoded < 0x20 || decoded == 0x7F) throw AiException(INVALID_URL)
                index += 3
                continue
            }
            if (!isAllowedPathChar(ch)) throw AiException(INVALID_URL)
            index++
        }
        checkDotSegment(path, segmentStart, path.length)
        return path
    }

    private fun checkDotSegment(path: String, start: Int, end: Int) {
        val length = end - start
        if (length == 1 && path[start] == '.') throw AiException(INVALID_URL)
        if (length == 2 && path[start] == '.' && path[start + 1] == '.') throw AiException(INVALID_URL)
    }

    private fun isAllowedPathChar(ch: Char): Boolean {
        if (ch in 'a'..'z' || ch in 'A'..'Z' || ch in '0'..'9') return true
        return "-._~/%!$&'()*+,;=:".indexOf(ch) >= 0
    }

    private fun hexValue(ch: Char): Int = when (ch) {
        in '0'..'9' -> ch - '0'
        in 'a'..'f' -> ch - 'a' + 10
        in 'A'..'F' -> ch - 'A' + 10
        else -> -1
    }
}

object AiConfigRules {
    fun resolve(
        saved: AiConfig?,
        baseUrlRaw: String,
        modelRaw: String,
        keyDraft: String,
        explicitNoKey: Boolean,
    ): AiConfig {
        val baseUrl = AiUrl.validateBaseUrl(baseUrlRaw)
        val model = AiUrl.validateModel(modelRaw)
        val apiKey: String = when {
            explicitNoKey -> ""
            keyDraft.trim().isNotEmpty() -> AiUrl.validateApiKey(keyDraft, allowEmpty = false)
            saved != null && saved.baseUrl == baseUrl -> saved.apiKey
            saved != null -> throw AiException("接口地址已变更：请重新填写密钥，或勾选「此地址不使用密钥」。")
            else -> throw AiException("请填写密钥，或勾选「此地址不使用密钥」。")
        }
        return AiConfig(baseUrl = baseUrl, model = model, apiKey = apiKey)
    }
}

object AiPrompt {
    const val INSTRUCTION =
        "你是 MyLifeOS 的今日行动助手。请根据用户给出的那句话，帮用户想清楚今天可以迈出的第一步。\n" +
            "只输出下面两行纯文本，不要使用 Markdown、代码块、编号或额外说明：\n" +
            "重点：<今天想推进的重点，一句话>\n" +
            "下一步：<今天可以立刻开始的具体行动，一句话>"

    private val WHITESPACE = Regex("[\\s\\u00A0\\u3000\\uFEFF]+")
    private val FENCED = Regex("^```[^\\n]*\\n([\\s\\S]*?)\\n```$")
    private val HEADING_PREFIX = Regex("^#{1,6}\\s*")
    private val BULLET_PREFIX = Regex("^[-*•·]\\s+")
    private val NUMBER_PREFIX = Regex("^\\d+[.、)）]\\s*")
    private val FIELD_LINE = Regex("^([^：:]{1,12})\\s*[：:]\\s*(.*)$")
    private val EMPTY_MARKERS = setOf("", "无", "暂无", "没有", "（无）", "(无)", "-", "—", "－", "n/a", "N/A", "none", "None")

    fun utf8ByteLength(value: String): Int = value.toByteArray(Charsets.UTF_8).size

    fun buildSuggestionPrompt(text: String): String = INSTRUCTION + "\n\n用户的话：\n" + text.trim()

    fun validateInput(text: String): String {
        if (text.trim().isEmpty()) throw AiException("请先填写想推进的事。")
        val prompt = buildSuggestionPrompt(text)
        validateBuiltPrompt(prompt)
        return prompt
    }

    fun validateBuiltPrompt(prompt: String) {
        if (prompt.trim().isEmpty()) throw AiException("请先填写想推进的事。")
        if (utf8ByteLength(prompt) > AiLimits.MAX_PROMPT_BYTES) throw AiException("内容超过 16 KiB 上限，请精简后再试。")
    }

    fun parseSuggestion(raw: String): AiSuggestion {
        var text = raw.replace("\r\n", "\n").replace('\r', '\n').trim()
        val fenced = FENCED.find(text)
        if (fenced != null) text = fenced.groupValues[1].trim()
        var focus = ""
        var next = ""
        var hasFocus = false
        var hasNext = false
        for (rawLine in text.split('\n')) {
            var line = rawLine.trim()
            if (line.isEmpty()) continue
            line = line.replace(HEADING_PREFIX, "")
                .replace(BULLET_PREFIX, "")
                .replace(NUMBER_PREFIX, "")
                .trim()
            val match = FIELD_LINE.find(line) ?: continue
            val label = match.groupValues[1]
                .replace("**", "")
                .replace("__", "")
                .replace("【", "")
                .replace("】", "")
                .replace("[", "")
                .replace("]", "")
                .trim()
            val value = cleanSuggestionValue(match.groupValues[2])
            when (label) {
                "重点", "今日重点" -> if (!hasFocus) {
                    focus = value
                    hasFocus = true
                }
                "下一步", "下一步行动", "第一步" -> if (!hasNext) {
                    next = value
                    hasNext = true
                }
            }
        }
        if (focus.isEmpty() || next.isEmpty()) throw AiException("AI 返回的内容缺少「重点」或「下一步」，请重试。")
        return AiSuggestion(focus = focus, next = next)
    }

    private fun cleanSuggestionValue(raw: String): String {
        var value = raw.replace("**", "").replace("__", "").replace("`", "")
        value = value.replace(WHITESPACE, " ").trim()
        if (value in EMPTY_MARKERS) return ""
        if (value.length > AiLimits.MAX_SUGGESTION_CHARS) {
            var cut = value.substring(0, AiLimits.MAX_SUGGESTION_CHARS - 1).trimEnd()
            if (cut.isNotEmpty() && cut.last().isHighSurrogate()) cut = cut.dropLast(1).trimEnd()
            value = cut + "…"
        }
        return value
    }
}

object AiActionFormat {
    const val HEADER = "【MyLifeOS 今日行动 v1】"
    const val STATUS_ACTIVE = "进行中"

    fun cleanField(label: String, raw: String, allowEmpty: Boolean): String {
        if (raw.contains('\n') || raw.contains('\r') || raw.contains('\u0000')) {
            throw AiException("${label}只能填写单行文字，不能换行或包含 NUL。")
        }
        val value = raw.trim { it.isWhitespace() || Character.isSpaceChar(it) || it == '\uFEFF' }
        if (!allowEmpty && value.isEmpty()) throw AiException("请填写${label}。")
        if (AiPrompt.utf8ByteLength(value) > AiLimits.MAX_ACTION_FIELD_BYTES) {
            throw AiException("${label}过长（上限 ${AiLimits.MAX_ACTION_FIELD_BYTES} 字节）。")
        }
        return value
    }

    fun formatBody(
        focusRaw: String,
        nextRaw: String,
        status: String = STATUS_ACTIVE,
        reviewRaw: String = "",
    ): String {
        val focus = cleanField("今日重点", focusRaw, false)
        val next = cleanField("下一步行动", nextRaw, false)
        if (status != "进行中" && status != "已完成" && status != "已归档") {
            throw AiException("行动状态只能是进行中、已完成或已归档。")
        }
        val review = cleanField("回看", reviewRaw, true)
        return listOf(
            HEADER,
            "- 重点：$focus",
            "- 下一步：$next",
            "- 状态：$status",
            "- 回看：$review",
        ).joinToString("\n")
    }

    fun buildDraft(focusRaw: String, nextRaw: String): Draft = Draft(
        kind = "项目",
        body = formatBody(focusRaw, nextRaw),
        whenText = "",
        state = "",
        links = emptyList(),
        baseKey = null,
    )
}

object AiJson {
    private const val ERROR = "JSON 格式无效。"
    private const val MAX_DEPTH = 64

    fun quote(value: String): String {
        val out = StringBuilder(value.length + 2)
        out.append('"')
        var index = 0
        while (index < value.length) {
            val ch = value[index]
            when {
                ch == '"' -> out.append("\\\"")
                ch == '\\' -> out.append("\\\\")
                ch == '\b' -> out.append("\\b")
                ch == '\u000C' -> out.append("\\f")
                ch == '\n' -> out.append("\\n")
                ch == '\r' -> out.append("\\r")
                ch == '\t' -> out.append("\\t")
                ch.code < 0x20 -> out.append("\\u").append(ch.code.toString(16).padStart(4, '0'))
                ch.isHighSurrogate() -> {
                    if (index + 1 < value.length && value[index + 1].isLowSurrogate()) {
                        out.append(ch).append(value[index + 1])
                        index++
                    } else {
                        out.append("\\ufffd")
                    }
                }
                ch.isLowSurrogate() -> out.append("\\ufffd")
                else -> out.append(ch)
            }
            index++
        }
        out.append('"')
        return out.toString()
    }

    fun parse(text: String): Any? {
        val parser = Parser(text)
        parser.skipWhitespace()
        val value = parser.parseValue(0)
        parser.skipWhitespace()
        if (!parser.atEnd()) throw IllegalArgumentException(ERROR)
        return value
    }

    private class Parser(private val source: String) {
        private var pos = 0

        fun atEnd(): Boolean = pos >= source.length

        fun skipWhitespace() {
            while (pos < source.length) {
                val ch = source[pos]
                if (ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r') pos++ else break
            }
        }

        fun parseValue(depth: Int): Any? {
            if (depth > MAX_DEPTH || atEnd()) throw IllegalArgumentException(ERROR)
            return when (val ch = source[pos]) {
                '{' -> parseObject(depth + 1)
                '[' -> parseArray(depth + 1)
                '"' -> parseString()
                't' -> {
                    expect("true")
                    true
                }
                'f' -> {
                    expect("false")
                    false
                }
                'n' -> {
                    expect("null")
                    null
                }
                '-', in '0'..'9' -> parseNumber()
                else -> throw IllegalArgumentException(ERROR)
            }
        }

        private fun parseObject(depth: Int): Map<String, Any?> {
            pos++
            val out = LinkedHashMap<String, Any?>()
            skipWhitespace()
            if (peek() == '}') {
                pos++
                return out
            }
            while (true) {
                skipWhitespace()
                if (peek() != '"') throw IllegalArgumentException(ERROR)
                val key = parseString()
                skipWhitespace()
                if (peek() != ':') throw IllegalArgumentException(ERROR)
                pos++
                skipWhitespace()
                val value = parseValue(depth)
                if (out.containsKey(key)) throw IllegalArgumentException(ERROR)
                out[key] = value
                skipWhitespace()
                when (peek()) {
                    ',' -> pos++
                    '}' -> {
                        pos++
                        return out
                    }
                    else -> throw IllegalArgumentException(ERROR)
                }
            }
        }

        private fun parseArray(depth: Int): List<Any?> {
            pos++
            val out = ArrayList<Any?>()
            skipWhitespace()
            if (peek() == ']') {
                pos++
                return out
            }
            while (true) {
                skipWhitespace()
                out.add(parseValue(depth))
                skipWhitespace()
                when (peek()) {
                    ',' -> pos++
                    ']' -> {
                        pos++
                        return out
                    }
                    else -> throw IllegalArgumentException(ERROR)
                }
            }
        }

        private fun parseString(): String {
            pos++
            val out = StringBuilder()
            while (pos < source.length) {
                val ch = source[pos++]
                when {
                    ch == '"' -> return out.toString()
                    ch == '\\' -> {
                        if (atEnd()) throw IllegalArgumentException(ERROR)
                        when (val esc = source[pos++]) {
                            '"' -> out.append('"')
                            '\\' -> out.append('\\')
                            '/' -> out.append('/')
                            'b' -> out.append('\b')
                            'f' -> out.append('\u000C')
                            'n' -> out.append('\n')
                            'r' -> out.append('\r')
                            't' -> out.append('\t')
                            'u' -> {
                                if (pos + 4 > source.length) throw IllegalArgumentException(ERROR)
                                var code = 0
                                for (offset in 0 until 4) {
                                    val digit = hexDigit(source[pos + offset])
                                    if (digit < 0) throw IllegalArgumentException(ERROR)
                                    code = (code shl 4) or digit
                                }
                                pos += 4
                                out.append(code.toChar())
                            }
                            else -> throw IllegalArgumentException(ERROR)
                        }
                    }
                    ch.code < 0x20 -> throw IllegalArgumentException(ERROR)
                    else -> out.append(ch)
                }
            }
            throw IllegalArgumentException(ERROR)
        }

        private fun parseNumber(): Any {
            val start = pos
            if (peek() == '-') pos++
            if (atEnd()) throw IllegalArgumentException(ERROR)
            if (source[pos] == '0') {
                pos++
            } else if (source[pos] in '1'..'9') {
                while (!atEnd() && source[pos] in '0'..'9') pos++
            } else {
                throw IllegalArgumentException(ERROR)
            }
            var isInteger = true
            if (!atEnd() && source[pos] == '.') {
                isInteger = false
                pos++
                if (atEnd() || source[pos] !in '0'..'9') throw IllegalArgumentException(ERROR)
                while (!atEnd() && source[pos] in '0'..'9') pos++
            }
            if (!atEnd() && (source[pos] == 'e' || source[pos] == 'E')) {
                isInteger = false
                pos++
                if (!atEnd() && (source[pos] == '+' || source[pos] == '-')) pos++
                if (atEnd() || source[pos] !in '0'..'9') throw IllegalArgumentException(ERROR)
                while (!atEnd() && source[pos] in '0'..'9') pos++
            }
            val raw = source.substring(start, pos)
            return if (isInteger) raw.toLongOrNull() ?: raw.toDouble() else raw.toDouble()
        }

        private fun expect(word: String) {
            if (!source.startsWith(word, pos)) throw IllegalArgumentException(ERROR)
            pos += word.length
        }

        private fun peek(): Char = if (pos < source.length) source[pos] else '\u0000'

        private fun hexDigit(ch: Char): Int = when (ch) {
            in '0'..'9' -> ch - '0'
            in 'a'..'f' -> ch - 'a' + 10
            in 'A'..'F' -> ch - 'A' + 10
            else -> -1
        }
    }
}

object AiResponseParser {
    private const val FORMAT_ERROR = "AI 返回格式无法识别，请重试。"
    private const val EMPTY_ERROR = "AI 没有返回可用内容，请重试。"

    fun parseChatContent(raw: String): String {
        val text = raw.removePrefix("\uFEFF").trim()
        if (text.isEmpty()) throw AiException(EMPTY_ERROR)
        val root = try {
            AiJson.parse(text)
        } catch (_: IllegalArgumentException) {
            throw AiException(FORMAT_ERROR)
        }
        val obj = root as? Map<*, *> ?: throw AiException(FORMAT_ERROR)
        val errorValue = obj["error"]
        if (errorValue != null && errorValue != false && errorValue != "") {
            throw AiException("AI 服务返回了错误，请检查配置后重试。")
        }
        val choices = obj["choices"] as? List<*> ?: throw AiException(FORMAT_ERROR)
        if (choices.isEmpty()) throw AiException(EMPTY_ERROR)
        val first = choices[0] as? Map<*, *> ?: throw AiException(FORMAT_ERROR)
        val message = first["message"] as? Map<*, *> ?: throw AiException(FORMAT_ERROR)
        val content = message["content"] as? String ?: throw AiException(FORMAT_ERROR)
        when (first["finish_reason"]) {
            "length" -> throw AiException("AI 回复被截断（达到长度上限），请重试。")
            "content_filter" -> throw AiException("AI 回复被内容策略中止，请重试。")
        }
        if (content.trim().isEmpty()) throw AiException(EMPTY_ERROR)
        return content
    }
}
