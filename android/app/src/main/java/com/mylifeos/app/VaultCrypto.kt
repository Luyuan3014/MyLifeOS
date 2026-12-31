package com.mylifeos.app

import org.bouncycastle.crypto.generators.Argon2BytesGenerator
import org.bouncycastle.crypto.params.Argon2Parameters
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.StandardCharsets
import java.security.GeneralSecurityException
import java.security.MessageDigest
import java.security.SecureRandom
import java.text.Normalizer
import java.util.Arrays
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

internal class VaultException(message: String, cause: Throwable? = null) : Exception(message, cause)

internal class VaultHeader(
    val salt: ByteArray,
    val initialIds: List<ByteArray>,
    val wrapByPassword: ByteArray,
    val wrapByRecovery: ByteArray,
    val headerH: ByteArray,
    val fileBytes: ByteArray,
)

internal class DecryptedObject(
    val path: String,
    private val payload: ByteArray,
    private val offset: Int,
) {
    val rawSize: Int get() = payload.size - offset

    fun toByteArray(): ByteArray = payload.copyOfRange(offset, payload.size)

    fun contentEquals(other: ByteArray): Boolean {
        if (rawSize != other.size) return false
        for (index in other.indices) {
            if (payload[offset + index] != other[index]) return false
        }
        return true
    }

    fun wipe() = Arrays.fill(payload, 0)
}

internal object VaultCrypto {
    const val VAULT_FILE_NAME = "vault.mlv"
    const val SALT_BYTES = 16
    const val KEY_BYTES = 32
    const val NONCE_BYTES = 12
    const val TAG_BYTES = 16
    const val WRAP_BYTES = NONCE_BYTES + KEY_BYTES + TAG_BYTES
    const val MIN_INITIAL_OBJECTS = 1
    const val MAX_INITIAL_OBJECTS = 100_000
    const val MIN_PASSWORD_CODE_POINTS = 12
    const val MAX_PASSWORD_UTF8_BYTES = 1024
    const val MAX_PATH_UTF8_BYTES = 4096
    const val MAX_SEGMENT_UTF8_BYTES = 255
    const val MAX_FILE_BYTES = ArchiveCodec.MAX_FILE_BYTES
    const val MIN_VAULT_FILE_BYTES = 24 + 32 + 2 * WRAP_BYTES
    const val MAX_VAULT_FILE_BYTES = 24 + 32 * MAX_INITIAL_OBJECTS + 2 * WRAP_BYTES
    const val MAX_ENVELOPE_BYTES =
        MAX_FILE_BYTES + MAX_PATH_UTF8_BYTES + 1 + NONCE_BYTES + TAG_BYTES
    const val ARGON2_MEMORY_KIB = 65_536
    const val ARGON2_ITERATIONS = 3
    const val ARGON2_PARALLELISM = 4

    val MAGIC: ByteArray = byteArrayOf(0x4D, 0x4C, 0x56, 0x31)
    val OBJECT_FILE_REGEX = Regex("^[0-9a-f]{64}\\.enc$")
    private val NAME_DOMAIN: ByteArray = "MLV1-name".toByteArray(StandardCharsets.US_ASCII)
    private val WINDOWS_DEVICE_NAMES_LOWER = setOf("con", "prn", "aux", "nul", "conin$", "conout$")
    private val WINDOWS_DEVICE_DIGIT_SUFFIXES = setOf(
        '1', '2', '3', '4', '5', '6', '7', '8', '9', '\u00B9', '\u00B2', '\u00B3',
    )
    private val secureRandom = SecureRandom()

    fun randomBytes(count: Int): ByteArray = ByteArray(count).also { secureRandom.nextBytes(it) }

    fun validateNewPassword(password: String): ByteArray {
        if (password.indexOf('\u0000') >= 0) {
            throw IllegalArgumentException("密码不能包含 NUL 字符。")
        }
        if (password.codePointCount(0, password.length) < MIN_PASSWORD_CODE_POINTS) {
            throw IllegalArgumentException("密码至少需要 12 个 Unicode 字符（码点）。")
        }
        val bytes = ArchiveCodec.encodeUtf8(password, "密码不是有效的 UTF-8 文本。")
        if (bytes.size > MAX_PASSWORD_UTF8_BYTES) {
            Arrays.fill(bytes, 0)
            throw IllegalArgumentException("密码 UTF-8 编码后不能超过 1024 字节。")
        }
        return bytes
    }

    fun passwordBytesForUnlock(password: String): ByteArray {
        if (password.indexOf('\u0000') >= 0) {
            throw VaultException("密码不能包含 NUL 字符。")
        }
        val bytes = try {
            ArchiveCodec.encodeUtf8(password, "密码编码无效。")
        } catch (error: IllegalArgumentException) {
            throw VaultException("密码编码无效。", error)
        }
        if (bytes.size > MAX_PASSWORD_UTF8_BYTES) {
            Arrays.fill(bytes, 0)
            throw VaultException("密码长度超出限制。")
        }
        return bytes
    }

    fun derivePasswordKey(passwordUtf8: ByteArray, salt16: ByteArray): ByteArray {
        if (salt16.size != SALT_BYTES) throw IllegalArgumentException("盐长度必须为 16 字节。")
        val params = Argon2Parameters.Builder(Argon2Parameters.ARGON2_id)
            .withVersion(Argon2Parameters.ARGON2_VERSION_13)
            .withMemoryAsKB(ARGON2_MEMORY_KIB)
            .withIterations(ARGON2_ITERATIONS)
            .withParallelism(ARGON2_PARALLELISM)
            .withSalt(salt16)
            .build()
        val generator = Argon2BytesGenerator()
        generator.init(params)
        val out = ByteArray(KEY_BYTES)
        generator.generateBytes(passwordUtf8, out)
        return out
    }

    fun formatRecoveryKey(key: ByteArray): String = toHex(key)

    fun formatRecoveryKeyChars(key: ByteArray): CharArray {
        require(key.size == KEY_BYTES) { "恢复密钥必须为 32 字节。" }
        val hexChars = "0123456789abcdef".toCharArray()
        val out = CharArray(key.size * 2)
        for (index in key.indices) {
            val value = key[index].toInt() and 0xFF
            out[index * 2] = hexChars[value ushr 4]
            out[index * 2 + 1] = hexChars[value and 0x0F]
        }
        return out
    }

    fun parseRecoveryKey(text: String): ByteArray {
        if (text.length != KEY_BYTES * 2) {
            throw VaultException("恢复密钥须为 64 位小写十六进制字符（0-9、a-f）。")
        }
        val out = ByteArray(KEY_BYTES)
        for (index in out.indices) {
            val high = lowerHexValue(text[index * 2])
            val low = lowerHexValue(text[index * 2 + 1])
            if (high < 0 || low < 0) {
                throw VaultException("恢复密钥须为 64 位小写十六进制字符（0-9、a-f）。")
            }
            out[index] = ((high shl 4) or low).toByte()
        }
        return out
    }

    fun seal(
        key32: ByteArray,
        plaintext: ByteArray,
        aad: ByteArray,
        nonce: ByteArray? = null,
        failureMessage: String = "档案加密失败。",
    ): ByteArray {
        require(key32.size == KEY_BYTES) { "AES-256 密钥必须为 32 字节。" }
        val actualNonce = nonce?.copyOf() ?: randomBytes(NONCE_BYTES)
        if (actualNonce.size != NONCE_BYTES) {
            throw IllegalArgumentException("GCM nonce 必须为 12 字节。")
        }
        return try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(
                Cipher.ENCRYPT_MODE,
                SecretKeySpec(key32, "AES"),
                GCMParameterSpec(TAG_BYTES * 8, actualNonce),
            )
            cipher.updateAAD(aad)
            val out = ByteArray(NONCE_BYTES + plaintext.size + TAG_BYTES)
            actualNonce.copyInto(out, 0)
            val written = cipher.doFinal(plaintext, 0, plaintext.size, out, NONCE_BYTES)
            if (written != plaintext.size + TAG_BYTES) {
                throw VaultException(failureMessage)
            }
            out
        } catch (error: VaultException) {
            throw error
        } catch (error: GeneralSecurityException) {
            throw VaultException(failureMessage, error)
        } finally {
            Arrays.fill(actualNonce, 0)
        }
    }

    fun open(
        key32: ByteArray,
        envelope: ByteArray,
        aad: ByteArray,
        failureMessage: String = "密文认证失败或已损坏。",
    ): ByteArray {
        require(key32.size == KEY_BYTES) { "AES-256 密钥必须为 32 字节。" }
        if (envelope.size < NONCE_BYTES + TAG_BYTES) {
            throw VaultException(failureMessage)
        }
        return try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(
                Cipher.DECRYPT_MODE,
                SecretKeySpec(key32, "AES"),
                GCMParameterSpec(TAG_BYTES * 8, envelope, 0, NONCE_BYTES),
            )
            cipher.updateAAD(aad)
            val plainLength = envelope.size - NONCE_BYTES - TAG_BYTES
            val out = ByteArray(plainLength)
            val written = cipher.doFinal(envelope, NONCE_BYTES, envelope.size - NONCE_BYTES, out, 0)
            if (written != plainLength) {
                Arrays.fill(out, 0)
                throw VaultException(failureMessage)
            }
            out
        } catch (error: VaultException) {
            throw error
        } catch (error: GeneralSecurityException) {
            throw VaultException(failureMessage, error)
        }
    }

    fun computeObjectId(masterKey: ByteArray, relativePath: String): ByteArray {
        require(masterKey.size == KEY_BYTES) { "主密钥必须为 32 字节。" }
        val pathUtf8 = ArchiveCodec.encodeUtf8(relativePath, "相对路径不是有效 UTF-8。")
        return try {
            val nameMac = Mac.getInstance("HmacSHA256")
            nameMac.init(SecretKeySpec(masterKey, "HmacSHA256"))
            val subKey = nameMac.doFinal(NAME_DOMAIN)
            try {
                val pathMac = Mac.getInstance("HmacSHA256")
                pathMac.init(SecretKeySpec(subKey, "HmacSHA256"))
                pathMac.doFinal(pathUtf8)
            } finally {
                Arrays.fill(subKey, 0)
            }
        } catch (error: GeneralSecurityException) {
            throw VaultException("计算对象 ID 失败。", error)
        } finally {
            Arrays.fill(pathUtf8, 0)
        }
    }

    fun objectAad(salt16: ByteArray, objectId32: ByteArray): ByteArray {
        require(salt16.size == SALT_BYTES && objectId32.size == KEY_BYTES)
        val aad = ByteArray(MAGIC.size + salt16.size + objectId32.size)
        MAGIC.copyInto(aad, 0)
        salt16.copyInto(aad, MAGIC.size)
        objectId32.copyInto(aad, MAGIC.size + salt16.size)
        return aad
    }

    fun slotAad(headerH: ByteArray, slotByte: Byte): ByteArray =
        headerH + byteArrayOf(slotByte)

    fun packObjectPlaintext(relativePath: String, rawBytes: ByteArray): ByteArray {
        val pathUtf8 = ArchiveCodec.encodeUtf8(relativePath, "相对路径不是有效 UTF-8。")
        return try {
            val out = ByteArray(pathUtf8.size + 1 + rawBytes.size)
            pathUtf8.copyInto(out, 0)
            rawBytes.copyInto(out, pathUtf8.size + 1)
            out
        } finally {
            Arrays.fill(pathUtf8, 0)
        }
    }

    fun parseObjectPlaintext(plain: ByteArray): DecryptedObject {
        val separator = plain.indexOf(0.toByte())
        if (separator <= 0 || separator > MAX_PATH_UTF8_BYTES) {
            throw VaultException("档案对象明文结构无效或路径过长。")
        }
        val path = try {
            ArchiveCodec.decodeUtf8(plain.copyOfRange(0, separator), "档案对象路径不是有效 UTF-8。")
        } catch (error: IllegalArgumentException) {
            throw VaultException("档案对象路径不是有效 UTF-8。", error)
        }
        try {
            validateVaultPath(path)
        } catch (error: IllegalArgumentException) {
            throw VaultException(error.message ?: "档案对象路径不符合安全规则。", error)
        }
        return DecryptedObject(path, plain, separator + 1)
    }

    fun buildHeaderH(salt16: ByteArray, sortedIds: List<ByteArray>): ByteArray {
        require(salt16.size == SALT_BYTES) { "盐长度必须为 16 字节。" }
        if (sortedIds.size !in MIN_INITIAL_OBJECTS..MAX_INITIAL_OBJECTS) {
            throw IllegalArgumentException("初始对象数量必须在 1 到 100000 之间。")
        }
        for (index in sortedIds.indices) {
            val id = sortedIds[index]
            if (id.size != KEY_BYTES) throw IllegalArgumentException("对象 ID 必须为 32 字节。")
            if (index > 0 && compareIdsUnsigned(sortedIds[index - 1], id) >= 0) {
                throw IllegalArgumentException("初始对象 ID 必须按无符号字节严格递增且无重复。")
            }
        }
        val buffer = ByteBuffer.allocate(24 + 32 * sortedIds.size).order(ByteOrder.BIG_ENDIAN)
        buffer.put(MAGIC)
        buffer.put(salt16)
        buffer.putInt(sortedIds.size)
        for (id in sortedIds) buffer.put(id)
        return buffer.array()
    }

    fun parseVaultFile(bytes: ByteArray): VaultHeader {
        if (bytes.size !in MIN_VAULT_FILE_BYTES..MAX_VAULT_FILE_BYTES) {
            throw VaultException("vault.mlv 长度超出允许范围或已损坏。")
        }
        if (!bytes.copyOfRange(0, MAGIC.size).contentEquals(MAGIC)) {
            throw VaultException("不是有效的 MLV1 加密档案头。")
        }
        val buffer = ByteBuffer.wrap(bytes).order(ByteOrder.BIG_ENDIAN)
        buffer.position(20)
        val nLong = buffer.int.toLong() and 0xFFFFFFFFL
        if (nLong < MIN_INITIAL_OBJECTS.toLong() || nLong > MAX_INITIAL_OBJECTS.toLong()) {
            throw VaultException("档案初始对象数量无效。")
        }
        val hLength = 24L + 32L * nLong
        if (bytes.size.toLong() != hLength + 2 * WRAP_BYTES) {
            throw VaultException("vault.mlv 总长度与初始对象数量不一致。")
        }
        val salt = bytes.copyOfRange(4, 20)
        val ids = ArrayList<ByteArray>(nLong.toInt())
        for (index in 0 until nLong.toInt()) {
            val start = 24 + index * 32
            val id = bytes.copyOfRange(start, start + 32)
            if (index > 0 && compareIdsUnsigned(ids[index - 1], id) >= 0) {
                throw VaultException("初始对象 ID 未按无符号字节严格递增。")
            }
            ids.add(id)
        }
        val hSize = hLength.toInt()
        return VaultHeader(
            salt = salt,
            initialIds = ids,
            wrapByPassword = bytes.copyOfRange(hSize, hSize + WRAP_BYTES),
            wrapByRecovery = bytes.copyOfRange(hSize + WRAP_BYTES, hSize + 2 * WRAP_BYTES),
            headerH = bytes.copyOfRange(0, hSize),
            fileBytes = bytes,
        )
    }

    fun compareIdsUnsigned(left: ByteArray, right: ByteArray): Int {
        val size = minOf(left.size, right.size)
        for (index in 0 until size) {
            val diff = (left[index].toInt() and 0xFF) - (right[index].toInt() and 0xFF)
            if (diff != 0) return diff
        }
        return left.size - right.size
    }

    fun isRecordPath(path: String): Boolean =
        ArchiveCodec.classifyFilename(path) is ArchiveCodec.FilenameResult.Valid

    fun validateVaultPath(path: String): String {
        if (path.isEmpty()) throw IllegalArgumentException("相对路径不能为空。")
        if (path.startsWith('\uFEFF')) {
            throw IllegalArgumentException("路径不允许带前导 BOM（U+FEFF）。")
        }
        if (path.startsWith('/') || path.startsWith('\\')) {
            throw IllegalArgumentException("不允许绝对路径。")
        }
        val pathBytes = ArchiveCodec.encodeUtf8(path, "相对路径不是有效 UTF-8 文本。")
        if (pathBytes.size > MAX_PATH_UTF8_BYTES) {
            throw IllegalArgumentException("路径 UTF-8 编码长度超过 4096 字节。")
        }
        val segments = path.split('/')
        for (segment in segments) validateSegment(segment)
        if (path == ArchiveCodec.GUIDE_NAME) return path
        if (isRecordPath(path)) return path
        if (segments.size >= 2 && segments[0] == "附件") return path
        throw IllegalArgumentException("相对路径不属于允许的档案说明、记录或附件路径。")
    }

    fun validatePathSet(paths: Collection<String>) {
        for (path in paths) validateVaultPath(path)
        val filesByKey = HashMap<String, String>()
        val dirsByKey = HashMap<String, String>()
        for (path in paths) {
            val key = pathCollisionKey(path)
            if (filesByKey.put(key, path) != null) {
                throw IllegalArgumentException("存在重复路径或大小写 / NFC 规范化冲突。")
            }
            val segments = path.split('/')
            for (count in 1 until segments.size) {
                val dir = segments.subList(0, count).joinToString("/")
                val dirKey = pathCollisionKey(dir)
                val previousDir = dirsByKey.put(dirKey, dir)
                if (previousDir != null && previousDir != dir) {
                    throw IllegalArgumentException("目录路径存在大小写或 NFC 规范化冲突。")
                }
            }
        }
        for (dirKey in dirsByKey.keys) {
            if (filesByKey.containsKey(dirKey)) {
                throw IllegalArgumentException("存在文件与目录路径冲突。")
            }
        }
    }

    fun toHex(bytes: ByteArray): String {
        val hexChars = "0123456789abcdef".toCharArray()
        val out = CharArray(bytes.size * 2)
        for (index in bytes.indices) {
            val value = bytes[index].toInt() and 0xFF
            out[index * 2] = hexChars[value ushr 4]
            out[index * 2 + 1] = hexChars[value and 0x0F]
        }
        return String(out)
    }

    fun fromHex(hex: String): ByteArray {
        if (hex.length % 2 != 0) throw IllegalArgumentException("十六进制字符串长度必须为偶数。")
        val out = ByteArray(hex.length / 2)
        for (index in out.indices) {
            val high = lowerHexValue(hex[index * 2])
            val low = lowerHexValue(hex[index * 2 + 1])
            if (high < 0 || low < 0) throw IllegalArgumentException("非法的小写十六进制字符。")
            out[index] = ((high shl 4) or low).toByte()
        }
        return out
    }

    fun hexToId(objectHex: String): ByteArray = fromHex(objectHex)

    fun idToFileName(id32: ByteArray): String = toHex(id32) + ".enc"

    fun idsContain(ids: List<ByteArray>, target: ByteArray): Boolean =
        ids.any { MessageDigest.isEqual(it, target) }

    internal fun validateSegment(segment: String) {
        if (segment.isEmpty()) throw IllegalArgumentException("路径包含空段。")
        if (segment == "." || segment == "..") throw IllegalArgumentException("路径包含点段。")
        if (segment.first() == ' ' || segment.last() == ' ') {
            throw IllegalArgumentException("路径段首尾不能含空格。")
        }
        if (segment.last() == '.') throw IllegalArgumentException("路径段结尾不能是点。")
        for (ch in segment) {
            if (Character.getType(ch) == Character.CONTROL.toInt()) {
                throw IllegalArgumentException("路径包含控制字符。")
            }
            if (ch == '\\' || ch == '/' || ch == '<' || ch == '>' || ch == ':' ||
                ch == '"' || ch == '|' || ch == '?' || ch == '*'
            ) {
                throw IllegalArgumentException("路径包含反斜杠或 Windows 非法字符。")
            }
        }
        val baseAsciiLower = asciiLower(segment.substringBefore('.').trimEnd(' '))
        val isDevice = when {
            baseAsciiLower in WINDOWS_DEVICE_NAMES_LOWER -> true
            baseAsciiLower.length == 4 &&
                (baseAsciiLower.startsWith("com") || baseAsciiLower.startsWith("lpt")) ->
                baseAsciiLower[3] in WINDOWS_DEVICE_DIGIT_SUFFIXES
            else -> false
        }
        if (isDevice) {
            throw IllegalArgumentException("路径段使用了 Windows 保留设备名。")
        }
        val segmentBytes = ArchiveCodec.encodeUtf8(segment, "路径段不是有效 UTF-8。")
        if (segmentBytes.size > MAX_SEGMENT_UTF8_BYTES) {
            throw IllegalArgumentException("路径段 UTF-8 编码长度超过 255 字节。")
        }
    }

    internal fun pathCollisionKey(path: String): String =
        path.split('/').joinToString("/") { segment -> segmentCollisionKey(segment) }

    internal fun segmentCollisionKey(segment: String): String {
        val nfc = Normalizer.normalize(segment, Normalizer.Form.NFC)
        val lowered = StringBuilder(nfc.length)
        var offset = 0
        while (offset < nfc.length) {
            val cp = nfc.codePointAt(offset)
            VaultLowercaseTable.appendLower(cp, lowered)
            offset += Character.charCount(cp)
        }
        return Normalizer.normalize(lowered.toString(), Normalizer.Form.NFC)
    }

    private fun lowerHexValue(ch: Char): Int = when (ch) {
        in '0'..'9' -> ch - '0'
        in 'a'..'f' -> ch - 'a' + 10
        else -> -1
    }

    private fun asciiLower(value: String): String {
        if (value.none { it in 'A'..'Z' }) return value
        return buildString(value.length) {
            for (ch in value) append(if (ch in 'A'..'Z') (ch.code + 32).toChar() else ch)
        }
    }
}
