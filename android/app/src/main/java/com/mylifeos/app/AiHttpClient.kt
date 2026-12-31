package com.mylifeos.app

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.SSLException

class AiHttpCall {
    private val cancelled = AtomicBoolean(false)

    @Volatile
    private var connection: HttpURLConnection? = null

    val isCancelled: Boolean get() = cancelled.get()

    fun cancel() {
        if (cancelled.compareAndSet(false, true)) {
            val current = connection
            try {
                current?.disconnect()
            } catch (_: Exception) {
            }
        }
    }

    internal fun attach(target: HttpURLConnection) {
        connection = target
        if (cancelled.get()) {
            try {
                target.disconnect()
            } catch (_: Exception) {
            }
            throw AiCancelledException()
        }
    }

    internal fun detach(target: HttpURLConnection) {
        if (connection === target) connection = null
    }

    internal fun checkCancelled() {
        if (cancelled.get()) throw AiCancelledException()
    }
}

class AiHttpClient(
    private val connectTimeoutMs: Int = AiLimits.CONNECT_TIMEOUT_MS,
    private val readTimeoutMs: Int = AiLimits.READ_TIMEOUT_MS,
    private val totalTimeoutMs: Long = AiLimits.TOTAL_TIMEOUT_MS,
    private val clock: () -> Long = { System.nanoTime() / 1_000_000L },
    private val resolver: (String) -> List<InetAddress> = { host -> InetAddress.getAllByName(host).toList() },
    private val openConnection: (URL) -> HttpURLConnection = { url -> url.openConnection() as HttpURLConnection },
) {
    fun postChat(config: AiConfig, prompt: String, call: AiHttpCall): String {
        val endpoint = AiUrl.buildChatEndpoint(config.baseUrl)
        val model = AiUrl.validateModel(config.model)
        val apiKey = AiUrl.validateApiKey(config.apiKey, allowEmpty = true)
        AiPrompt.validateBuiltPrompt(prompt)
        call.checkCancelled()

        val url = try {
            URL(endpoint)
        } catch (_: Exception) {
            throw AiException("接口地址格式无效，请填写以 https:// 开头的完整地址。")
        }
        val host = (url.host ?: throw AiException("接口地址格式无效，请填写以 https:// 开头的完整地址。"))
            .removePrefix("[")
            .removeSuffix("]")
        if (!isIpLiteral(host)) {
            val addresses = try {
                resolver(host)
            } catch (_: UnknownHostException) {
                throw AiException("无法解析服务地址，请检查网络与接口地址后重试。")
            } catch (_: Exception) {
                throw AiException("无法解析服务地址，请检查网络与接口地址后重试。")
            }
            if (addresses.isEmpty()) throw AiException("无法解析服务地址，请检查网络与接口地址后重试。")
            if (addresses.any { AiUrl.isDangerousAddress(it) }) {
                throw AiException("接口地址指向本机、内网或保留地址，已拒绝连接。")
            }
        }
        call.checkCancelled()

        val bodyBytes = buildRequestBody(model, prompt).toByteArray(Charsets.UTF_8)
        val startedAt = clock()
        var connection: HttpURLConnection? = null
        try {
            val target = openConnection(url)
            connection = target
            target.instanceFollowRedirects = false
            target.requestMethod = "POST"
            target.doOutput = true
            target.useCaches = false
            target.connectTimeout = connectTimeoutMs
            target.readTimeout = readTimeoutMs
            target.setRequestProperty("Content-Type", "application/json; charset=utf-8")
            target.setRequestProperty("Accept", "application/json")
            target.setRequestProperty("Accept-Encoding", "identity")
            target.setRequestProperty("User-Agent", "MyLifeOS-Android")
            if (apiKey.isNotEmpty()) target.setRequestProperty("Authorization", "Bearer $apiKey")
            target.setFixedLengthStreamingMode(bodyBytes.size)
            call.attach(target)
            target.outputStream.use { stream ->
                stream.write(bodyBytes)
                stream.flush()
            }
            call.checkCancelled()
            val code = target.responseCode
            call.checkCancelled()
            if (code in 300..399) throw AiException("AI 服务返回了重定向，已拒绝。")
            if (code !in 200..299) throw AiException(httpErrorMessage(code))
            val declaredLength = target.contentLengthLong
            if (declaredLength > AiLimits.MAX_RESPONSE_BYTES.toLong()) {
                throw AiException("AI 回复超过 1 MiB 上限，已停止接收。")
            }
            val bytes = readLimited(target.inputStream, call, startedAt)
            call.checkCancelled()
            return AiResponseParser.parseChatContent(String(bytes, Charsets.UTF_8))
        } catch (e: AiException) {
            throw e
        } catch (e: SSLException) {
            if (call.isCancelled) throw AiCancelledException()
            throw AiException("AI 服务证书校验失败。")
        } catch (e: SocketTimeoutException) {
            if (call.isCancelled) throw AiCancelledException()
            throw AiException("AI 服务响应超时。")
        } catch (e: IOException) {
            if (call.isCancelled) throw AiCancelledException()
            throw AiException("无法连接 AI 服务，请检查网络后重试。")
        } catch (_: IllegalArgumentException) {
            throw AiException("AI 请求无法完成，请检查配置后重试。")
        } finally {
            if (connection != null) {
                try {
                    call.detach(connection)
                } catch (_: Exception) {
                }
                try {
                    connection.disconnect()
                } catch (_: Exception) {
                }
            }
        }
    }

    private fun readLimited(stream: InputStream, call: AiHttpCall, startedAt: Long): ByteArray {
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        var total = 0
        stream.use { input ->
            while (true) {
                call.checkCancelled()
                if (clock() - startedAt > totalTimeoutMs) throw AiException("AI 服务响应超时。")
                val read = input.read(buffer)
                if (read < 0) break
                if (read == 0) continue
                total += read
                if (total > AiLimits.MAX_RESPONSE_BYTES) throw AiException("AI 回复超过 1 MiB 上限，已停止接收。")
                out.write(buffer, 0, read)
            }
        }
        return out.toByteArray()
    }

    private fun isIpLiteral(host: String): Boolean {
        if (host.indexOf(':') >= 0) return true
        return host.isNotEmpty() && host.all { it in '0'..'9' || it == '.' }
    }

    private fun httpErrorMessage(code: Int): String = when (code) {
        401, 403 -> "AI 服务拒绝访问（HTTP $code），请检查密钥与模型后重试。"
        404 -> "AI 服务地址或模型不存在（HTTP $code），请检查接口地址与模型后重试。"
        429 -> "AI 服务请求过于频繁或额度不足（HTTP $code），请稍后重试。"
        else -> "AI 服务返回错误（HTTP $code），请检查配置后重试。"
    }

    internal fun buildRequestBody(model: String, prompt: String): String =
        "{\"model\":" + AiJson.quote(model) + ",\"stream\":false,\"messages\":[{\"role\":\"user\",\"content\":" +
            AiJson.quote(prompt) + "}]}"
}
