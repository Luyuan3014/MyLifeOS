package com.mylifeos.app

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import javax.crypto.SecretKey
import javax.crypto.spec.SecretKeySpec

class AiConfigStoreTest {
    private class MemorySealedStore(private var value: String? = null) : AiSealedStore {
        var writes = 0

        override fun read(): String? = value

        override fun write(sealed: String) {
            writes++
            value = sealed
        }

        fun raw(): String? = value
    }

    private fun testKey(seed: Int = 7): SecretKey =
        SecretKeySpec(ByteArray(32) { index -> (index + seed).toByte() }, "AES")

    private val sample = AiConfig("https://api.example.com/v1", "gpt-4o-mini", "sk-unit-test-secret")

    @Test
    fun aesGcmSealAndOpenRoundTrip() {
        val key = testKey()
        val plaintext = "配置明文".toByteArray(Charsets.UTF_8)
        val first = AiCrypto.seal(key, plaintext)
        val second = AiCrypto.seal(key, plaintext)
        assertNotEquals(first.toList(), second.toList())
        assertArrayEquals(plaintext, AiCrypto.open(key, first))
        assertArrayEquals(plaintext, AiCrypto.open(key, second))

        val fixedIv = ByteArray(12) { it.toByte() }
        val sealed = AiCrypto.seal(key, plaintext, fixedIv)
        assertArrayEquals(fixedIv, sealed.copyOfRange(0, 12))
        assertArrayEquals(plaintext, AiCrypto.open(key, sealed))
        assertThrows(IllegalArgumentException::class.java) { AiCrypto.seal(key, plaintext, ByteArray(8)) }
    }

    @Test
    fun aesGcmOpenRejectsTamperedWrongKeyAndTruncatedData() {
        val key = testKey()
        val sealed = AiCrypto.seal(key, "配置明文".toByteArray(Charsets.UTF_8))
        val tampered = sealed.copyOf()
        tampered[tampered.size - 1] = (tampered[tampered.size - 1].toInt() xor 0x01).toByte()
        val tamperError = assertThrows(AiException::class.java) { AiCrypto.open(key, tampered) }
        assertEquals("AI 配置读取失败，请重新保存配置。", tamperError.message)
        assertEquals(
            "AI 配置读取失败，请重新保存配置。",
            assertThrows(AiException::class.java) { AiCrypto.open(testKey(seed = 8), sealed) }.message,
        )
        assertEquals(
            "AI 配置读取失败，请重新保存配置。",
            assertThrows(AiException::class.java) { AiCrypto.open(key, sealed.copyOfRange(0, 16)) }.message,
        )
    }

    @Test
    fun codecRoundTripAndRejectsInvalidPayloads() {
        val encoded = AiConfigCodec.encode(sample)
        assertEquals(sample, AiConfigCodec.decode(encoded))
        val noKey = sample.copy(apiKey = "")
        assertEquals(noKey, AiConfigCodec.decode(AiConfigCodec.encode(noKey)))

        val invalidPayloads = listOf(
            "v2\nhttps://api.example.com/v1\ngpt-4o-mini\nsk-x",
            "v1\nhttps://api.example.com/v1\ngpt-4o-mini",
            "v1\nhttps://api.example.com/v1\ngpt-4o-mini\nsk-x\textra",
            "v1\nhttp://api.example.com/v1\ngpt-4o-mini\nsk-x",
            "v1\nhttps://api.example.com/v1\n\ngpt-4o-mini\nsk-x",
            "v1\nhttps://api.example.com/v1/ \ngpt-4o-mini\nsk-x",
            "v1\nhttps://api.example.com/v1\ngpt-4o-mini\nsk x",
        )
        for (payload in invalidPayloads) {
            val error = assertThrows(AiException::class.java) {
                AiConfigCodec.decode(payload.toByteArray(Charsets.UTF_8))
            }
            assertEquals("AI 配置读取失败，请重新保存配置。", error.message)
        }
        assertThrows(AiException::class.java) {
            AiConfigCodec.decode(byteArrayOf(0xC3.toByte(), 0x28))
        }
    }

    @Test
    fun storeEncryptsAtRestAndRoundTrips() {
        val backing = MemorySealedStore()
        val store = AiConfigStore(backing) { testKey() }
        assertNull(store.load())

        val saved = store.save(sample.copy(baseUrl = "https://API.Example.com/v1/"))
        assertEquals("https://api.example.com/v1", saved.baseUrl)
        assertEquals(sample, store.load())
        assertEquals(1, backing.writes)

        val raw = backing.raw()
        assertNotNull(raw)
        assertFalse(raw!!.contains("api.example.com"))
        assertFalse(raw.contains("gpt-4o-mini"))
        assertFalse(raw.contains("sk-unit-test-secret"))
        assertTrue(raw.isNotEmpty())

        store.save(sample.copy(apiKey = "sk-second"))
        assertEquals("sk-second", store.load()?.apiKey)
        assertEquals(2, backing.writes)
    }

    @Test
    fun storeRejectsCorruptCiphertextAndInvalidConfig() {
        val backing = MemorySealedStore("not-valid-base64!!")
        val store = AiConfigStore(backing) { testKey() }
        assertEquals(
            "AI 配置读取失败，请重新保存配置。",
            assertThrows(AiException::class.java) { store.load() }.message,
        )

        val tamperedBacking = MemorySealedStore()
        val tamperedStore = AiConfigStore(tamperedBacking) { testKey() }
        tamperedStore.save(sample)
        val raw = tamperedBacking.raw()!!
        val bytes = java.util.Base64.getDecoder().decode(raw)
        bytes[bytes.size - 1] = (bytes[bytes.size - 1].toInt() xor 0x01).toByte()
        tamperedBacking.write(java.util.Base64.getEncoder().encodeToString(bytes))
        assertEquals(
            "AI 配置读取失败，请重新保存配置。",
            assertThrows(AiException::class.java) { tamperedStore.load() }.message,
        )

        val untouched = MemorySealedStore()
        val guarded = AiConfigStore(untouched) { testKey() }
        assertThrows(AiException::class.java) { guarded.save(sample.copy(baseUrl = "http://api.example.com/v1")) }
        assertThrows(AiException::class.java) { guarded.save(sample.copy(apiKey = "sk bad")) }
        assertEquals(0, untouched.writes)
    }
}
