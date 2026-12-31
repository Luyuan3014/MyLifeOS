package com.mylifeos.app

import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction
import java.nio.charset.StandardCharsets
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs

internal object ArchiveCodec {
    const val GUIDE_NAME = "档案格式.md"
    const val GUIDE_PREFIX = "# MyLifeOS 档案 · 第 1 版\n"
    const val MAX_RECORDS = 10_000
    const val MAX_FILE_BYTES = 268_435_456
    const val MAX_NAME_BYTES = 255
    const val MAX_UID_ATTEMPTS = 16

    val KINDS = setOf("经历", "人物", "项目", "求职", "判断", "目标", "决策")
    val STATES = setOf("待确认", "已确认", "已撤回")

    private const val RECORD_SEPARATOR = "\n\n---\n"
    private val LOCAL_TIME_FORMAT = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ss", Locale.ROOT)

    sealed interface FilenameResult {
        data class Valid(val uid: String, val version: Long) : FilenameResult
        object NotMatch : FilenameResult
        object Overflow : FilenameResult
    }

    fun classifyFilename(name: String): FilenameResult {
        val length = name.length
        if (length < 21 || !name.endsWith(".md")) return FilenameResult.NotMatch
        if (name[16] != '.') return FilenameResult.NotMatch
        for (index in 0 until 16) {
            if (!isLowerHex(name[index])) return FilenameResult.NotMatch
        }
        if (name[17] !in '1'..'9') return FilenameResult.NotMatch
        var version = 0L
        var overflow = false
        for (index in 17 until length - 3) {
            val digit = name[index]
            if (digit !in '0'..'9') return FilenameResult.NotMatch
            if (!overflow) {
                val value = digit - '0'
                if (version > (Long.MAX_VALUE - value) / 10L) {
                    overflow = true
                } else {
                    version = version * 10L + value
                }
            }
        }
        if (overflow) return FilenameResult.Overflow
        if (version == 0L) return FilenameResult.NotMatch
        return FilenameResult.Valid(name.substring(0, 16), version)
    }

    fun isUid(value: String): Boolean {
        if (value.length != 16) return false
        return value.all(::isLowerHex)
    }

    fun validateCreatedName(name: String): String {
        val bytes = encodeUtf8(name, "档案文件名不是有效的 UTF-8 文本。")
        if (bytes.isEmpty() || bytes.size > MAX_NAME_BYTES || name == "." || name == ".." ||
            name.any { it == '/' || it == '\\' || it == '\u0000' }
        ) {
            throw IllegalArgumentException("档案文件名无效。")
        }
        return name
    }

    fun normalizeNewlines(text: String): String {
        if (text.indexOf('\r') < 0) return text
        val out = StringBuilder(text.length)
        var index = 0
        while (index < text.length) {
            val ch = text[index]
            if (ch == '\r') {
                out.append('\n')
                index += if (index + 1 < text.length && text[index + 1] == '\n') 2 else 1
            } else {
                out.append(ch)
                index++
            }
        }
        return out.toString()
    }

    fun unicodeTrim(text: String): String {
        var start = 0
        while (start < text.length && isPythonWhitespace(text[start])) start++
        var end = text.length
        while (end > start && isPythonWhitespace(text[end - 1])) end--
        return text.substring(start, end)
    }

    fun decodeUtf8(bytes: ByteArray, errorMessage: String): String {
        val decoder = StandardCharsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
        return try {
            val buffer = decoder.decode(ByteBuffer.wrap(bytes))
            val chars = CharArray(buffer.remaining())
            buffer.get(chars)
            String(chars)
        } catch (error: CharacterCodingException) {
            throw IllegalArgumentException(errorMessage, error)
        }
    }

    fun encodeUtf8(text: String, errorMessage: String): ByteArray {
        val encoder = StandardCharsets.UTF_8.newEncoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
        return try {
            val buffer = encoder.encode(CharBuffer.wrap(text))
            val bytes = ByteArray(buffer.remaining())
            buffer.get(bytes)
            bytes
        } catch (error: CharacterCodingException) {
            throw IllegalArgumentException(errorMessage, error)
        }
    }

    fun markdown(record: ArchiveRecord): String = buildString {
        append("# ").append(record.kind)
        append("\n\n- 记录时间：").append(record.created)
        append("\n- 发生时间：").append(record.whenText)
        append("\n- 判断状态：").append(record.state)
        append("\n- 关联：")
        record.links.forEachIndexed { index, key ->
            if (index > 0) append(' ')
            append('[').append(key).append("](").append(key).append(".md)")
        }
        append("\n\n---\n").append(record.body)
    }

    fun readRecord(fileName: String, uid: String, version: Long, bytes: ByteArray): ArchiveRecord {
        val errorMessage = "$fileName 格式有误，请核对原件。"
        val text = decodeUtf8(bytes, errorMessage)
        val separatorAt = text.indexOf(RECORD_SEPARATOR)
        if (separatorAt < 0) throw IllegalArgumentException(errorMessage)
        val header = text.substring(0, separatorAt)
        val body = text.substring(separatorAt + RECORD_SEPARATOR.length)
        val fields = header.split('\n')
        if (fields.size != 6) throw IllegalArgumentException(errorMessage)
        val first = fields[0]
        if (first.length < 2 || !first.startsWith("# ")) throw IllegalArgumentException(errorMessage)
        val record = ArchiveRecord(
            uid = uid,
            version = version,
            kind = first.substring(2),
            created = afterFirstColon(fields[2]),
            whenText = afterFirstColon(fields[3]),
            state = afterFirstColon(fields[4]),
            links = parseLinkKeys(afterFirstColon(fields[5])),
            body = body,
        )
        if (markdown(record) != text) throw IllegalArgumentException(errorMessage)
        return record
    }

    fun validateRecord(record: ArchiveRecord, records: List<ArchiveRecord>) {
        val byKey = if (record.links.isEmpty()) emptyMap() else records.associateBy { it.key }
        validateRecord(record, byKey)
    }

    internal fun validateRecord(record: ArchiveRecord, byKey: Map<String, ArchiveRecord>) {
        if (record.kind !in KINDS || unicodeTrim(record.body).isEmpty()) {
            throw IllegalArgumentException("请选择有效类型并填写正文。")
        }
        if (record.whenText.indexOf('\n') >= 0 || record.whenText.indexOf('\r') >= 0) {
            throw IllegalArgumentException("发生时间只允许一行。")
        }
        for (key in record.links) {
            val linked = byKey[key]
                ?: throw IllegalArgumentException("${record.key} 引用了不存在的记录或自身。")
            if (linked.uid == record.uid) {
                throw IllegalArgumentException("${record.key} 引用了不存在的记录或自身。")
            }
        }
        if (record.kind == "判断") {
            val hasExperience = record.links.any { byKey[it]?.kind == "经历" }
            if (record.state !in STATES || !hasExperience) {
                throw IllegalArgumentException("判断需要确认状态和至少一条经历作为依据。")
            }
        } else if (record.state.isNotEmpty()) {
            throw IllegalArgumentException("只有判断需要确认状态。")
        }
    }

    fun nowLocalIso(): String = formatLocalIso(Instant.now(), ZoneId.systemDefault())

    fun formatLocalIso(instant: Instant, zone: ZoneId): String {
        val zoned = instant.atZone(zone)
        val offsetSeconds = zoned.offset.totalSeconds.toLong()
        val absolute = abs(offsetSeconds)
        val sign = if (offsetSeconds >= 0L) '+' else '-'
        val hours = absolute / 3600L
        val minutes = (absolute % 3600L) / 60L
        val seconds = absolute % 60L
        val dateTime = LOCAL_TIME_FORMAT.format(zoned)
        val base = "$dateTime$sign${padTwo(hours)}:${padTwo(minutes)}"
        return if (seconds == 0L) base else "$base:${padTwo(seconds)}"
    }

    private fun afterFirstColon(line: String): String {
        val at = line.indexOf('：')
        return if (at < 0) "" else line.substring(at + 1)
    }

    private fun parseLinkKeys(refs: String): List<String> {
        val out = ArrayList<String>()
        var index = 0
        while (index < refs.length) {
            if (refs[index] == '[') {
                val start = index + 1
                var end = start
                while (end < refs.length && refs[end] != ']') end++
                if (end < refs.length) {
                    val candidate = refs.substring(start, end)
                    if (isLinkKey(candidate)) out.add(candidate)
                    index = end + 1
                } else {
                    index++
                }
            } else {
                index++
            }
        }
        return out
    }

    private fun isLinkKey(key: String): Boolean {
        if (key.length < 18 || key[16] != '.') return false
        for (index in 0 until 16) {
            if (!isLowerHex(key[index])) return false
        }
        for (index in 17 until key.length) {
            if (key[index] !in '0'..'9') return false
        }
        return true
    }

    private fun isLowerHex(ch: Char): Boolean = ch in '0'..'9' || ch in 'a'..'f'

    private fun isPythonWhitespace(ch: Char): Boolean = when (ch) {
        '\t', '\n', '\u000B', '\u000C', '\r', ' ', '\u0085', '\u00A0', '\u1680',
        '\u2028', '\u2029', '\u202F', '\u205F', '\u3000' -> true
        in '\u001C'..'\u001F', in '\u2000'..'\u200A' -> true
        else -> false
    }

    private fun padTwo(value: Long): String = if (value < 10L) "0$value" else value.toString()
}
