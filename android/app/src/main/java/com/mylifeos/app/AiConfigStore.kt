package com.mylifeos.app

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.nio.charset.StandardCharsets
import java.security.GeneralSecurityException
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

object AiCrypto {
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val IV_BYTES = 12
    private const val TAG_BITS = 128
    private const val READ_ERROR = "AI 配置读取失败，请重新保存配置。"

    fun seal(key: SecretKey, plaintext: ByteArray, iv: ByteArray? = null): ByteArray {
        return try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            if (iv == null) {
                // AndroidKeyStore 的随机化 GCM 密钥要求由密钥库生成 IV，不能由调用方传入。
                cipher.init(Cipher.ENCRYPT_MODE, key)
            } else {
                require(iv.size == IV_BYTES) { "GCM 初始向量长度必须为 12 字节。" }
                cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(TAG_BITS, iv))
            }
            val actualIv = cipher.iv
            if (actualIv == null || actualIv.size != IV_BYTES) throw AiException("AI 配置保存失败，请重试。")
            actualIv + cipher.doFinal(plaintext)
        } catch (e: AiException) {
            throw e
        } catch (_: GeneralSecurityException) {
            throw AiException("AI 配置保存失败，请重试。")
        }
    }

    fun open(key: SecretKey, sealed: ByteArray): ByteArray {
        if (sealed.size < IV_BYTES + TAG_BITS / 8) throw AiException(READ_ERROR)
        val iv = sealed.copyOfRange(0, IV_BYTES)
        val ciphertext = sealed.copyOfRange(IV_BYTES, sealed.size)
        return try {
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, iv))
            cipher.doFinal(ciphertext)
        } catch (_: GeneralSecurityException) {
            throw AiException(READ_ERROR)
        } catch (_: IllegalArgumentException) {
            throw AiException(READ_ERROR)
        }
    }
}

object AiConfigCodec {
    private const val VERSION = "v1"
    private const val READ_ERROR = "AI 配置读取失败，请重新保存配置。"

    fun encode(config: AiConfig): ByteArray {
        val normalized = AiConfig(
            baseUrl = AiUrl.validateBaseUrl(config.baseUrl),
            model = AiUrl.validateModel(config.model),
            apiKey = AiUrl.validateApiKey(config.apiKey, allowEmpty = true),
        )
        return "$VERSION\n${normalized.baseUrl}\n${normalized.model}\n${normalized.apiKey}".toByteArray(StandardCharsets.UTF_8)
    }

    fun decode(bytes: ByteArray): AiConfig {
        val text = try {
            StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(bytes))
                .toString()
        } catch (_: Exception) {
            throw AiException(READ_ERROR)
        }
        val parts = text.split('\n')
        if (parts.size != 4 || parts[0] != VERSION) throw AiException(READ_ERROR)
        return try {
            val baseUrl = AiUrl.validateBaseUrl(parts[1])
            val model = AiUrl.validateModel(parts[2])
            val apiKey = AiUrl.validateApiKey(parts[3], allowEmpty = true)
            if (baseUrl != parts[1] || model != parts[2] || apiKey != parts[3]) throw AiException(READ_ERROR)
            AiConfig(baseUrl = baseUrl, model = model, apiKey = apiKey)
        } catch (_: AiException) {
            throw AiException(READ_ERROR)
        }
    }
}

interface AiSealedStore {
    fun read(): String?
    fun write(sealed: String)
}

class AiPrefsSealedStore(context: Context) : AiSealedStore {
    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    override fun read(): String? = prefs.getString(KEY_SEALED, null)

    override fun write(sealed: String) {
        if (!prefs.edit().putString(KEY_SEALED, sealed).commit()) {
            throw AiException("AI 配置保存失败，请重试。")
        }
    }

    private companion object {
        const val PREFS_NAME = "mylifeos_ai_config"
        const val KEY_SEALED = "sealed_v1"
    }
}

object AiAndroidKeyStore {
    private const val ALIAS = "mylifeos.ai.config.v1"
    private const val KEYSTORE = "AndroidKeyStore"

    fun getOrCreateKey(): SecretKey {
        return try {
            val keyStore = KeyStore.getInstance(KEYSTORE)
            keyStore.load(null)
            val existing = (keyStore.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey
            if (existing != null) return existing
            val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
            val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setRandomizedEncryptionRequired(true)
                .build()
            generator.init(spec)
            generator.generateKey()
        } catch (_: Exception) {
            throw AiException("无法访问系统密钥库，请重试。")
        }
    }
}

class AiConfigStore(
    private val store: AiSealedStore,
    private val keyProvider: () -> SecretKey = { AiAndroidKeyStore.getOrCreateKey() },
) {
    constructor(context: Context) : this(AiPrefsSealedStore(context))

    fun load(): AiConfig? {
        val sealed = (try {
            store.read()
        } catch (e: AiException) {
            throw e
        } catch (_: Exception) {
            throw AiException("AI 配置读取失败，请重新保存配置。")
        }) ?: return null
        val raw = try {
            Base64.getDecoder().decode(sealed)
        } catch (_: IllegalArgumentException) {
            throw AiException("AI 配置读取失败，请重新保存配置。")
        }
        val plain = AiCrypto.open(keyProvider(), raw)
        return AiConfigCodec.decode(plain)
    }

    fun save(config: AiConfig): AiConfig {
        val normalized = AiConfig(
            baseUrl = AiUrl.validateBaseUrl(config.baseUrl),
            model = AiUrl.validateModel(config.model),
            apiKey = AiUrl.validateApiKey(config.apiKey, allowEmpty = true),
        )
        val sealedBytes = AiCrypto.seal(keyProvider(), AiConfigCodec.encode(normalized))
        val sealed = Base64.getEncoder().encodeToString(sealedBytes)
        try {
            store.write(sealed)
        } catch (e: AiException) {
            throw e
        } catch (_: Exception) {
            throw AiException("AI 配置保存失败，请重试。")
        }
        return normalized
    }
}
