package com.mylifeos.app

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder

class VaultCryptoTest {
    @Test
    fun argon2idMatchesPythonReferenceVector() {
        val salt = VaultCrypto.fromHex(Mlv1VectorData.SALT_HEX)
        val key = VaultCrypto.derivePasswordKey(VaultCrypto.fromHex(Mlv1VectorData.PASSWORD_UTF8_HEX), salt)
        assertArrayEquals(VaultCrypto.fromHex(Mlv1VectorData.K_HEX), key)
    }

    @Test
    fun idsHeadersWrapsAndEnvelopesMatchPythonReferenceByteForByte() {
        val master = VaultCrypto.fromHex(Mlv1VectorData.MASTER_HEX)
        val recovery = VaultCrypto.fromHex(Mlv1VectorData.RECOVERY_HEX)
        val salt = VaultCrypto.fromHex(Mlv1VectorData.SALT_HEX)
        val k = VaultCrypto.derivePasswordKey(VaultCrypto.fromHex(Mlv1VectorData.PASSWORD_UTF8_HEX), salt)

        val ids = Mlv1VectorData.INITIAL_OBJECTS.map { item ->
            val id = VaultCrypto.computeObjectId(master, item.path)
            assertArrayEquals(VaultCrypto.fromHex(item.idHex), id)
            id
        }
        val headerH = VaultCrypto.buildHeaderH(salt, ids.sortedWith(VaultCrypto::compareIdsUnsigned))
        assertArrayEquals(VaultCrypto.fromHex(Mlv1VectorData.HEADER_H_HEX), headerH)

        val wrapK = VaultCrypto.seal(
            k,
            master,
            VaultCrypto.slotAad(headerH, 0x50),
            VaultCrypto.fromHex(Mlv1VectorData.WRAP_K_NONCE_HEX),
        )
        assertEquals(60, wrapK.size)
        assertArrayEquals(VaultCrypto.fromHex(Mlv1VectorData.WRAP_K_HEX), wrapK)

        val wrapR = VaultCrypto.seal(
            recovery,
            master,
            VaultCrypto.slotAad(headerH, 0x52),
            VaultCrypto.fromHex(Mlv1VectorData.WRAP_R_NONCE_HEX),
        )
        assertEquals(60, wrapR.size)
        assertArrayEquals(VaultCrypto.fromHex(Mlv1VectorData.WRAP_R_HEX), wrapR)

        val vaultBytes = headerH + wrapK + wrapR
        assertArrayEquals(VaultCrypto.fromHex(Mlv1VectorData.VAULT_MLV_HEX), vaultBytes)

        val parsed = VaultCrypto.parseVaultFile(vaultBytes)
        assertArrayEquals(salt, parsed.salt)
        assertEquals(3, parsed.initialIds.size)
        assertArrayEquals(headerH, parsed.headerH)
        assertArrayEquals(wrapK, parsed.wrapByPassword)
        assertArrayEquals(wrapR, parsed.wrapByRecovery)
        assertArrayEquals(master, VaultCrypto.open(k, parsed.wrapByPassword, VaultCrypto.slotAad(headerH, 0x50)))
        assertArrayEquals(
            master,
            VaultCrypto.open(recovery, parsed.wrapByRecovery, VaultCrypto.slotAad(headerH, 0x52)),
        )

        for (item in Mlv1VectorData.INITIAL_OBJECTS + Mlv1VectorData.APPENDED_RECORD) {
            val raw = VaultCrypto.fromHex(item.rawHex)
            val id = VaultCrypto.computeObjectId(master, item.path)
            val plain = VaultCrypto.packObjectPlaintext(item.path, raw)
            val envelope = VaultCrypto.seal(
                master,
                plain,
                VaultCrypto.objectAad(salt, id),
                VaultCrypto.fromHex(item.nonceHex),
            )
            assertArrayEquals(VaultCrypto.fromHex(item.envelopeHex), envelope)
            val opened = VaultCrypto.open(master, envelope, VaultCrypto.objectAad(salt, id))
            val parsedObj = VaultCrypto.parseObjectPlaintext(opened)
            assertEquals(item.path, parsedObj.path)
            assertTrue(parsedObj.contentEquals(raw))
            assertArrayEquals(raw, parsedObj.toByteArray())
            parsedObj.wipe()
            opened.fill(0)
            plain.fill(0)
        }
    }

    @Test
    fun headerParsingRejectsWrongMagicCountLengthAndOrder() {
        val good = VaultCrypto.fromHex(Mlv1VectorData.VAULT_MLV_HEX)

        fun assertRejected(mutate: (ByteArray) -> ByteArray) {
            val input = mutate(good.copyOf())
            expectThrows(VaultException::class.java) { VaultCrypto.parseVaultFile(input) }
        }

        assertRejected { bytes -> bytes[0] = 'X'.code.toByte(); bytes }
        val tagTampered = good.copyOf()
        tagTampered[tagTampered.size - 1] = (tagTampered.last() + 1).toByte()
        val parsedTampered = VaultCrypto.parseVaultFile(tagTampered)
        val recovery = VaultCrypto.fromHex(Mlv1VectorData.RECOVERY_HEX)
        expectThrows(VaultException::class.java) {
            VaultCrypto.open(recovery, parsedTampered.wrapByRecovery, VaultCrypto.slotAad(parsedTampered.headerH, 0x52))
        }
        assertRejected { bytes -> bytes.copyOf(bytes.size - 1) }
        assertRejected { bytes -> bytes + byteArrayOf(0) }
        assertRejected { bytes ->
            ByteBuffer.wrap(bytes).order(ByteOrder.BIG_ENDIAN).putInt(20, 0)
            bytes
        }
        assertRejected { bytes ->
            ByteBuffer.wrap(bytes).order(ByteOrder.BIG_ENDIAN).putInt(20, 100_001)
            bytes
        }
        assertRejected { bytes ->
            ByteBuffer.wrap(bytes).order(ByteOrder.BIG_ENDIAN).putInt(20, -1)
            bytes
        }
        assertRejected { bytes ->
            val secondStart = 24 + 32
            val first = bytes.copyOfRange(24, 56)
            bytes.copyInto(bytes, secondStart, 24, 56)
            first.copyInto(bytes, secondStart)
            bytes
        }
        assertRejected { bytes ->
            bytes.copyInto(bytes, 24 + 32, 24, 56)
            bytes
        }
        val tooShort = ByteArray(VaultCrypto.MIN_VAULT_FILE_BYTES - 1)
        expectThrows(VaultException::class.java) { VaultCrypto.parseVaultFile(tooShort) }
    }

    @Test
    fun buildHeaderRejectsOutOfRangeAndUnsortedIds() {
        val salt = ByteArray(16)
        expectThrows(IllegalArgumentException::class.java) { VaultCrypto.buildHeaderH(salt, emptyList()) }
        val idA = ByteArray(32) { 0x01 }
        val idB = ByteArray(32) { 0x02 }
        expectThrows(IllegalArgumentException::class.java) { VaultCrypto.buildHeaderH(salt, listOf(idB, idA)) }
        expectThrows(IllegalArgumentException::class.java) { VaultCrypto.buildHeaderH(salt, listOf(idA, idA)) }
        val huge = List(100_001) { ByteArray(32) { (it % 250).toByte() } }
        expectThrows(IllegalArgumentException::class.java) { VaultCrypto.buildHeaderH(salt, huge) }
    }

    @Test
    fun passwordRulesUseCodePointsUtf8BytesAndForbidNulWithoutTrimming() {
        val twelveEmoji = "🌱".repeat(12)
        assertEquals(24, twelveEmoji.length)
        assertEquals(12, twelveEmoji.codePointCount(0, twelveEmoji.length))
        assertArrayEquals(twelveEmoji.toByteArray(Charsets.UTF_8), VaultCrypto.validateNewPassword(twelveEmoji))
        expectThrows(IllegalArgumentException::class.java) {
            VaultCrypto.validateNewPassword("🌱".repeat(11))
        }
        expectThrows(IllegalArgumentException::class.java) {
            VaultCrypto.validateNewPassword("12345678901")
        }
        assertEquals(12, VaultCrypto.validateNewPassword("123456789012").size)

        val okCjk = "汉".repeat(341)
        assertEquals(1023, VaultCrypto.validateNewPassword(okCjk).size)
        expectThrows(IllegalArgumentException::class.java) {
            VaultCrypto.validateNewPassword("汉".repeat(342) + "x".repeat(4))
        }
        expectThrows(IllegalArgumentException::class.java) {
            VaultCrypto.validateNewPassword("123456789012\u0000")
        }
        expectThrows(IllegalArgumentException::class.java) {
            VaultCrypto.validateNewPassword("123456789012\ud800")
        }

        val withSpaces = "  保留首尾空格密码  "
        val unlockBytes = VaultCrypto.passwordBytesForUnlock(withSpaces)
        assertArrayEquals(withSpaces.toByteArray(Charsets.UTF_8), unlockBytes)
        expectThrows(VaultException::class.java) { VaultCrypto.passwordBytesForUnlock("abc\u0000def") }
    }

    @Test
    fun recoveryKeyRequiresStrictLowercase64HexAndNeverEchoesInput() {
        val r = VaultCrypto.fromHex(Mlv1VectorData.RECOVERY_HEX)
        val hex = VaultCrypto.formatRecoveryKey(r)
        assertEquals(64, hex.length)
        assertArrayEquals(r, VaultCrypto.parseRecoveryKey(hex))

        val badInputs = listOf(
            hex.uppercase(),
            hex.dropLast(1),
            hex + "0",
            " $hex",
            "$hex ",
            "0x$hex",
            "g$hex",
            "SECRET_NOT_HEX",
        )
        for (bad in badInputs) {
            val error = expectThrows(VaultException::class.java) { VaultCrypto.parseRecoveryKey(bad) }
            assertFalse(error.message.orEmpty().contains(bad))
        }
    }

    @Test
    fun aesGcmUsesFreshNonceAndRejectsAnyTampering() {
        val key = VaultCrypto.randomBytes(32)
        val aad = VaultCrypto.fromHex("4d4c5631")
        val plain = "虚构秘密内容".toByteArray(Charsets.UTF_8)
        val env1 = VaultCrypto.seal(key, plain, aad)
        val env2 = VaultCrypto.seal(key, plain, aad)
        assertFalse(env1.contentEquals(env2))
        assertEquals(12 + plain.size + 16, env1.size)
        assertArrayEquals(plain, VaultCrypto.open(key, env1, aad))
        assertArrayEquals(plain, VaultCrypto.open(key, env2, aad))

        for (pos in listOf(0, 11, 12, env1.size - 17, env1.size - 1)) {
            val tampered = env1.copyOf()
            tampered[pos] = (tampered[pos].toInt() xor 0x01).toByte()
            expectThrows(VaultException::class.java) { VaultCrypto.open(key, tampered, aad) }
        }
        expectThrows(VaultException::class.java) { VaultCrypto.open(key, env1, aad + byteArrayOf(1)) }
        expectThrows(VaultException::class.java) { VaultCrypto.open(key, ByteArray(27), aad) }
        expectThrows(VaultException::class.java) {
            VaultCrypto.open(VaultCrypto.randomBytes(32), env1, aad)
        }
    }

    @Test
    fun vaultPathAcceptsAllowedShapesAndPreservesNonNfcBytes() {
        val valid = listOf(
            "档案格式.md",
            "0123456789abcdef.1.md",
            "fedcba9876543210.9223372036854775807.md",
            "附件/a.txt",
            "附件/.hidden",
            "附件/多层/中文 目录/笔记.txt",
            "附件/cafe\u0301.txt",
            "附件/ß.txt",
        )
        for (path in valid) assertEquals(path, VaultCrypto.validateVaultPath(path))

        val nonNfc = "附件/cafe\u0301.txt"
        VaultCrypto.validatePathSet(listOf(nonNfc))
        assertEquals("附件/cafe\u0301.txt", nonNfc)
        VaultCrypto.validatePathSet(listOf("附件/ß.txt", "附件/ss.txt"))
        VaultCrypto.validatePathSet(listOf("附件/a/b.txt", "附件/a/c.txt", "档案格式.md"))
    }

    @Test
    fun vaultPathRejectsTraversalIllegalNamesOverflowAndBomlessUtf8Issues() {
        val invalid = listOf(
            "",
            "/档案格式.md",
            "/附件/a.txt",
            "附件\\a.txt",
            "附件/a\\b.txt",
            "C:附件/a.txt",
            "附件/./a.txt",
            "附件/../a.txt",
            ".",
            "..",
            "附件",
            "附件/",
            "附件//a.txt",
            "其他/a.txt",
            "readme.md",
            "档案格式.md.bak",
            "0123456789ABCDEF.1.md",
            "0123456789abcdef.0.md",
            "0123456789abcdef.01.md",
            "0123456789abcdef.9223372036854775808.md",
            "0123456789abcdef.-1.md",
            "附件/.",
            "附件/..",
            "附件/a.",
            "附件/ a.txt",
            "附件/a.txt ",
            "附件/CON",
            "附件/con.txt",
            "附件/Prn.log",
            "附件/AUX.md",
            "附件/NUL.tar.gz",
            "附件/com1",
            "附件/LPT9.txt",
            "附件/CONIN$.txt",
            "附件/a:b",
            "附件/a<b",
            "附件/a>b",
            "附件/a\"b",
            "附件/a|b",
            "附件/a?b",
            "附件/a*b",
            "附件/a\u0000b",
            "附件/a\nb",
            "附件/a\rb",
            "附件/a\tb",
            "附件/a\u007fb",
            "附件/a\u0085b",
            "附件/坏\ud800字符",
        )
        for (path in invalid) {
            expectThrows(IllegalArgumentException::class.java) { VaultCrypto.validateVaultPath(path) }
        }

        val segmentTooLong = "附件/" + "a".repeat(256) + ".txt"
        expectThrows(IllegalArgumentException::class.java) { VaultCrypto.validateVaultPath(segmentTooLong) }
        val okSegment = "附件/" + "a".repeat(251) + ".txt"
        VaultCrypto.validateVaultPath(okSegment)

        val bigPath = "附件/" + List(21) { "d".repeat(200) }.joinToString("/")
        assertTrue(bigPath.toByteArray(Charsets.UTF_8).size > 4096)
        expectThrows(IllegalArgumentException::class.java) { VaultCrypto.validateVaultPath(bigPath) }
    }

    @Test
    fun pathSetDetectsNfcCaseDirectoryConflictsAndFileDirOverlaps() {
        expectThrows(IllegalArgumentException::class.java) {
            VaultCrypto.validatePathSet(listOf("附件/a.txt", "附件/a.txt"))
        }
        expectThrows(IllegalArgumentException::class.java) {
            VaultCrypto.validatePathSet(listOf("附件/A.txt", "附件/a.txt"))
        }
        expectThrows(IllegalArgumentException::class.java) {
            VaultCrypto.validatePathSet(listOf("附件/café.txt", "附件/cafe\u0301.txt"))
        }
        expectThrows(IllegalArgumentException::class.java) {
            VaultCrypto.validatePathSet(listOf("附件/a", "附件/a/b.txt"))
        }
        expectThrows(IllegalArgumentException::class.java) {
            VaultCrypto.validatePathSet(listOf("附件/A", "附件/a/b.txt"))
        }
        expectThrows(IllegalArgumentException::class.java) {
            VaultCrypto.validatePathSet(listOf("附件/A/x.txt", "附件/a/y.txt"))
        }
    }

    @Test
    fun collisionKeyMatchesPinnedUnicode15UnconditionalLowerMappings() {
        assertEquals("οσ-α", VaultCrypto.segmentCollisionKey("ΟΣ-Α"))
        assertEquals("i\u0307", VaultCrypto.segmentCollisionKey("İ"))
        assertEquals("ß", VaultCrypto.segmentCollisionKey("ß"))
        assertEquals("\uAB70", VaultCrypto.segmentCollisionKey("\u13A0"))
        assertEquals("ss", VaultCrypto.segmentCollisionKey("SS"))

        expectThrows(IllegalArgumentException::class.java) {
            VaultCrypto.validatePathSet(listOf("附件/ΟΣ.txt", "附件/οσ.txt"))
        }
        VaultCrypto.validatePathSet(listOf("附件/ς.txt", "附件/σ.txt"))
        expectThrows(IllegalArgumentException::class.java) {
            VaultCrypto.validatePathSet(listOf("附件/\u13A0.txt", "附件/\uAB70.txt"))
        }
        expectThrows(IllegalArgumentException::class.java) {
            VaultCrypto.validatePathSet(listOf("附件/İ.txt", "附件/i\u0307.txt"))
        }

        val digest = java.security.MessageDigest.getInstance("SHA-256")
        for (cp in 0..0x10FFFF) {
            if (cp in 0xD800..0xDFFF) continue
            val out = StringBuilder()
            VaultLowercaseTable.appendLower(cp, out)
            var index = 0
            while (index < out.length) {
                val mappedCp = out.codePointAt(index)
                digest.update(
                    byteArrayOf(
                        ((mappedCp ushr 24) and 0xFF).toByte(),
                        ((mappedCp ushr 16) and 0xFF).toByte(),
                        ((mappedCp ushr 8) and 0xFF).toByte(),
                        (mappedCp and 0xFF).toByte(),
                    ),
                )
                index += Character.charCount(mappedCp)
            }
        }
        assertEquals(
            "22b10027f7b4f64020d46c9754f09a744201b08f4ee6d04df6c74e813ac03951",
            VaultCrypto.toHex(digest.digest()),
        )
    }
}
