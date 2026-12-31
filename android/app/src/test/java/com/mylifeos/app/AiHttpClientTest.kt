package com.mylifeos.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.FilterOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.SocketTimeoutException
import java.net.URL
import java.net.UnknownHostException
import javax.net.ssl.SSLException

class AiHttpClientTest {
    private class FakeConnection(
        private val code: Int = 200,
        private val body: ByteArray = ByteArray(0),
        private val declaredLength: Long = -1L,
        private val streamFactory: (() -> InputStream)? = null,
        private val outputFailure: Exception? = null,
        private val responseFailure: Exception? = null,
    ) : HttpURLConnection(URL("https://api.example.com/v1/chat/completions")) {
        val requestProperties = LinkedHashMap<String, String>()
        val written = ByteArrayOutputStream()
        var disconnected = false
        var inputStreamOpened = false
        var outputStreamOpened = false

        override fun disconnect() {
            disconnected = true
        }

        override fun usingProxy(): Boolean = false

        override fun connect() = Unit

        override fun setRequestProperty(key: String, value: String) {
            requestProperties[key] = value
        }

        override fun getRequestProperty(key: String): String? = requestProperties[key]

        override fun getOutputStream(): OutputStream {
            outputStreamOpened = true
            val failure = outputFailure
            if (failure != null) throw failure
            return object : FilterOutputStream(written) {}
        }

        override fun getResponseCode(): Int {
            val failure = responseFailure
            if (failure != null) throw failure
            return code
        }

        override fun getInputStream(): InputStream {
            inputStreamOpened = true
            return streamFactory?.invoke() ?: ByteArrayInputStream(body)
        }

        override fun getContentLengthLong(): Long = declaredLength
    }

    private val config = AiConfig("https://api.example.com/v1", "gpt-4o-mini", "sk-test-123")
    private val publicResolver: (String) -> List<InetAddress> = {
        listOf(InetAddress.getByAddress(byteArrayOf(93.toByte(), 184.toByte(), 216.toByte(), 34)))
    }

    private fun clientFor(
        fake: FakeConnection,
        openedUrls: MutableList<URL> = mutableListOf(),
        resolver: (String) -> List<InetAddress> = publicResolver,
        clock: () -> Long = { System.nanoTime() / 1_000_000L },
    ): AiHttpClient = AiHttpClient(
        resolver = resolver,
        clock = clock,
        openConnection = { url ->
            openedUrls.add(url)
            fake
        },
    )

    private fun okBody(content: String): ByteArray {
        val json = "{\"choices\":[{\"index\":0,\"message\":{\"role\":\"assistant\",\"content\":" +
            AiJson.quote(content) + "},\"finish_reason\":\"stop\"}]}"
        return json.toByteArray(Charsets.UTF_8)
    }

    @Test
    fun sendsNonStreamingPostWithExpectedHeadersAndJson() {
        val fake = FakeConnection(200, okBody("重点：写简历\n下一步：打开模板"))
        val urls = mutableListOf<URL>()
        val prompt = AiPrompt.buildSuggestionPrompt("想换工作 \"重点\" \n")
        val result = clientFor(fake, urls).postChat(config, prompt, AiHttpCall())

        assertEquals("重点：写简历\n下一步：打开模板", result)
        assertEquals(listOf("https://api.example.com/v1/chat/completions"), urls.map { it.toString() })
        assertFalse(fake.instanceFollowRedirects)
        assertEquals("POST", fake.requestMethod)
        assertTrue(fake.doOutput)
        assertFalse(fake.useCaches)
        assertEquals(AiLimits.CONNECT_TIMEOUT_MS, fake.connectTimeout)
        assertEquals(AiLimits.READ_TIMEOUT_MS, fake.readTimeout)
        assertEquals("Bearer sk-test-123", fake.requestProperties["Authorization"])
        assertEquals("application/json; charset=utf-8", fake.requestProperties["Content-Type"])
        assertEquals("application/json", fake.requestProperties["Accept"])
        assertEquals("identity", fake.requestProperties["Accept-Encoding"])

        val sent = AiJson.parse(fake.written.toByteArray().toString(Charsets.UTF_8)) as Map<*, *>
        assertEquals("gpt-4o-mini", sent["model"])
        assertEquals(false, sent["stream"])
        val messages = sent["messages"] as List<*>
        assertEquals(1, messages.size)
        val message = messages[0] as Map<*, *>
        assertEquals("user", message["role"])
        assertEquals(prompt, message["content"])
        assertTrue(fake.disconnected)
    }

    @Test
    fun omitsAuthorizationWhenKeyEmpty() {
        val fake = FakeConnection(200, okBody("重点：a\n下一步：b"))
        val noKey = config.copy(apiKey = "")
        clientFor(fake).postChat(noKey, "测试", AiHttpCall())
        assertFalse(fake.requestProperties.containsKey("Authorization"))
    }

    @Test
    fun rejectsRedirectsWithoutReadingBody() {
        for (code in listOf(301, 302, 303, 307, 308)) {
            val fake = FakeConnection(code, "redirect-secret-body".toByteArray())
            val error = assertThrows(AiException::class.java) {
                clientFor(fake).postChat(config, "测试", AiHttpCall())
            }
            assertTrue(error.message!!.contains("重定向"))
            assertFalse(fake.inputStreamOpened)
            assertTrue(fake.disconnected)
        }
    }

    @Test
    fun httpErrorsNeverEchoServiceBody() {
        val secret = "SECRET-SERVICE-BODY-777"
        val cases = listOf(401, 403, 404, 429, 500, 503)
        for (code in cases) {
            val fake = FakeConnection(code, secret.toByteArray())
            val error = assertThrows(AiException::class.java) {
                clientFor(fake).postChat(config, "测试", AiHttpCall())
            }
            assertFalse(error.message!!.contains(secret))
            assertTrue(error.message!!.contains("HTTP $code"))
            assertFalse(fake.inputStreamOpened)
            assertTrue(fake.disconnected)
        }
    }

    @Test
    fun rejectsOversizedResponsesByDeclaredLengthAndActualStream() {
        val declared = FakeConnection(200, okBody("x"), declaredLength = AiLimits.MAX_RESPONSE_BYTES.toLong() + 1)
        val declaredError = assertThrows(AiException::class.java) {
            clientFor(declared).postChat(config, "测试", AiHttpCall())
        }
        assertTrue(declaredError.message!!.contains("1 MiB"))
        assertFalse(declared.inputStreamOpened)

        val huge = FakeConnection(200, ByteArray(AiLimits.MAX_RESPONSE_BYTES + 16))
        val streamError = assertThrows(AiException::class.java) {
            clientFor(huge).postChat(config, "测试", AiHttpCall())
        }
        assertTrue(streamError.message!!.contains("1 MiB"))
        assertTrue(huge.disconnected)
    }

    @Test
    fun acceptsResponseExactlyAtSizeLimit() {
        val prefix = "{\"choices\":[{\"message\":{\"content\":\""
        val suffix = "\"},\"finish_reason\":\"stop\"}]}"
        val content = "a".repeat(AiLimits.MAX_RESPONSE_BYTES - prefix.length - suffix.length)
        val body = (prefix + content + suffix).toByteArray(Charsets.UTF_8)
        assertEquals(AiLimits.MAX_RESPONSE_BYTES, body.size)
        val fake = FakeConnection(200, body, declaredLength = AiLimits.MAX_RESPONSE_BYTES.toLong())
        assertEquals(content, clientFor(fake).postChat(config, "测试", AiHttpCall()))
    }

    @Test
    fun handlesMalformedEmptyAndServiceErrorResponses() {
        val errorJson = """{"error":{"message":"SECRET-ERR","type":"bad"}}"""
        val error = assertThrows(AiException::class.java) {
            clientFor(FakeConnection(200, errorJson.toByteArray())).postChat(config, "测试", AiHttpCall())
        }
        assertEquals("AI 服务返回了错误，请检查配置后重试。", error.message)

        val formatCases = listOf("not json", "{\"foo\":1}", "{\"choices\":{}}", "{\"choices\":[{}]}", "{\"choices\":[{\"message\":{}}]}")
        for (body in formatCases) {
            val e = assertThrows(AiException::class.java) {
                clientFor(FakeConnection(200, body.toByteArray())).postChat(config, "测试", AiHttpCall())
            }
            assertEquals("AI 返回格式无法识别，请重试。", e.message)
        }

        val emptyChoices = """{"choices":[]}"""
        assertEquals(
            "AI 没有返回可用内容，请重试。",
            assertThrows(AiException::class.java) {
                clientFor(FakeConnection(200, emptyChoices.toByteArray())).postChat(config, "测试", AiHttpCall())
            }.message,
        )

        val lengthCut = """{"choices":[{"message":{"content":"一半"},"finish_reason":"length"}]}"""
        assertTrue(
            assertThrows(AiException::class.java) {
                clientFor(FakeConnection(200, lengthCut.toByteArray())).postChat(config, "测试", AiHttpCall())
            }.message!!.contains("截断"),
        )
        val filtered = """{"choices":[{"message":{"content":"内容"},"finish_reason":"content_filter"}]}"""
        assertTrue(
            assertThrows(AiException::class.java) {
                clientFor(FakeConnection(200, filtered.toByteArray())).postChat(config, "测试", AiHttpCall())
            }.message!!.contains("内容策略"),
        )
    }

    @Test
    fun acceptsBomPrefixedJsonResponse() {
        val raw = "\uFEFF" + String(okBody("重点：a\n下一步：b"), Charsets.UTF_8)
        val result = clientFor(FakeConnection(200, raw.toByteArray(Charsets.UTF_8))).postChat(config, "测试", AiHttpCall())
        assertEquals("重点：a\n下一步：b", result)
    }

    @Test
    fun rejectsDangerousInputBeforeOpeningConnection() {
        var opened = 0
        val client = AiHttpClient(
            resolver = publicResolver,
            openConnection = {
                opened++
                FakeConnection(200, okBody("x"))
            },
        )
        assertThrows(AiException::class.java) {
            client.postChat(config.copy(apiKey = "sk\r\nX-Evil: 1"), "测试", AiHttpCall())
        }
        assertThrows(AiException::class.java) {
            client.postChat(config.copy(baseUrl = "http://api.example.com/v1"), "测试", AiHttpCall())
        }
        assertThrows(AiException::class.java) {
            client.postChat(config.copy(model = "bad\nmodel"), "测试", AiHttpCall())
        }
        assertThrows(AiException::class.java) {
            client.postChat(config, "a".repeat(AiLimits.MAX_PROMPT_BYTES + 1), AiHttpCall())
        }
        assertEquals(0, opened)
    }

    @Test
    fun rejectsDangerousDnsResolutionBeforeConnecting() {
        var opened = 0
        val client = AiHttpClient(
            resolver = {
                listOf(
                    InetAddress.getByName("10.1.2.3"),
                    InetAddress.getByAddress(byteArrayOf(93.toByte(), 184.toByte(), 216.toByte(), 34)),
                )
            },
            openConnection = {
                opened++
                FakeConnection(200)
            },
        )
        val error = assertThrows(AiException::class.java) { client.postChat(config, "测试", AiHttpCall()) }
        assertTrue(error.message!!.contains("本机、内网或保留地址"))
        assertEquals(0, opened)

        val failing = AiHttpClient(
            resolver = { throw UnknownHostException("not found") },
            openConnection = { error("不应连接") },
        )
        assertTrue(
            assertThrows(AiException::class.java) { failing.postChat(config, "测试", AiHttpCall()) }.message!!.contains("无法解析服务地址"),
        )
    }

    @Test
    fun cancellationBeforeAndDuringReadStopsRequest() {
        var opened = 0
        val client = AiHttpClient(
            resolver = publicResolver,
            openConnection = {
                opened++
                FakeConnection(200, okBody("x"))
            },
        )
        val cancelled = AiHttpCall()
        cancelled.cancel()
        assertThrows(AiCancelledException::class.java) { client.postChat(config, "测试", cancelled) }
        assertEquals(0, opened)

        val duringCall = AiHttpCall()
        val fake = FakeConnection(
            200,
            streamFactory = {
                object : InputStream() {
                    override fun read(): Int = throw IOException("closed")
                    override fun read(b: ByteArray, off: Int, len: Int): Int {
                        duringCall.cancel()
                        throw IOException("socket closed")
                    }
                }
            },
        )
        assertThrows(AiCancelledException::class.java) { clientFor(fake).postChat(config, "测试", duringCall) }
        assertTrue(fake.disconnected)
    }

    @Test
    fun timeoutAndNetworkErrorsUseGenericChineseMessages() {
        val socketTimeout = FakeConnection(
            200,
            streamFactory = {
                object : InputStream() {
                    override fun read(): Int = throw SocketTimeoutException("secret timeout")
                    override fun read(b: ByteArray, off: Int, len: Int): Int = throw SocketTimeoutException("secret timeout")
                }
            },
        )
        assertEquals(
            "AI 服务响应超时。",
            assertThrows(AiException::class.java) { clientFor(socketTimeout).postChat(config, "测试", AiHttpCall()) }.message,
        )

        val sslFailure = FakeConnection(200, responseFailure = SSLException("certificate detail"))
        assertEquals(
            "AI 服务证书校验失败。",
            assertThrows(AiException::class.java) { clientFor(sslFailure).postChat(config, "测试", AiHttpCall()) }.message,
        )

        val ioFailure = FakeConnection(200, outputFailure = IOException("inner secret"))
        val ioError = assertThrows(AiException::class.java) { clientFor(ioFailure).postChat(config, "测试", AiHttpCall()) }
        assertEquals("无法连接 AI 服务，请检查网络后重试。", ioError.message)
        assertTrue(ioFailure.disconnected)

        var now = 0L
        val slowStream = object : InputStream() {
            override fun read(): Int {
                now += 61_000L
                return '{'.code
            }
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                now += 61_000L
                b[off] = '{'.code.toByte()
                return 1
            }
        }
        val slow = FakeConnection(200, streamFactory = { slowStream })
        assertEquals(
            "AI 服务响应超时。",
            assertThrows(AiException::class.java) {
                clientFor(slow, clock = { now }).postChat(config, "测试", AiHttpCall())
            }.message,
        )
    }
}
