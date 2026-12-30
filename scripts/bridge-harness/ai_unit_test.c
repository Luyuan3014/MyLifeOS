#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <wincred.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

#include "../../native/ai_bridge.h"

static int g_checks = 0;
static int g_failures = 0;
static char g_names[512][96];
static HWND g_hwnd = NULL;
#define WM_TEST_AI (WM_APP + 1)
static char *g_messages[2048];
static int g_message_count = 0;

static void record(const char *name, int ok) {
    if (g_checks < 512) {
        strncpy(g_names[g_checks], name, sizeof(g_names[g_checks]) - 1u);
        g_names[g_checks][sizeof(g_names[g_checks]) - 1u] = '\0';
    }
    g_checks++;
    if (!ok) {
        g_failures++;
        fprintf(stderr, "FAIL: %s\n", name);
    }
}

static int expect_config(
    const char *name,
    const char *baseUrl,
    const char *model,
    const char *apiKey,
    int keyNull,
    const char *wantUrl,
    const char *wantModel,
    int wantHasKey
) {
    AiConfigView cfg;
    char error[256] = "";
    int32_t rc = mylifeos_ai_configure(baseUrl, model, apiKey, keyNull, &cfg, error, sizeof(error));
    int ok = rc == 0 && strcmp(cfg.baseUrl, wantUrl) == 0 && strcmp(cfg.model, wantModel) == 0 && cfg.hasKey == wantHasKey;
    if (!ok) fprintf(stderr, "  configure %s: rc=%d err=%s baseUrl=[%s] model=[%s] hasKey=%d\n", name, (int)rc, error, cfg.baseUrl, cfg.model, cfg.hasKey);
    record(name, ok);
    return ok;
}

static int expect_config_fail(const char *name, const char *baseUrl, const char *model, const char *apiKey, int keyNull) {
    AiConfigView cfg;
    char error[256] = "";
    int32_t rc = mylifeos_ai_configure(baseUrl, model, apiKey, keyNull, &cfg, error, sizeof(error));
    int ok = rc != 0 && error[0] != '\0';
    record(name, ok);
    return ok;
}

static int expect_get(const char *name, const char *wantUrl, const char *wantModel, int wantHasKey) {
    AiConfigView cfg;
    char error[256] = "";
    int32_t rc = mylifeos_ai_get_config(&cfg, error, sizeof(error));
    int ok = rc == 0 && strcmp(cfg.baseUrl, wantUrl) == 0 && strcmp(cfg.model, wantModel) == 0 && cfg.hasKey == wantHasKey;
    if (!ok) fprintf(stderr, "  get %s: rc=%d err=%s baseUrl=[%s] model=[%s] hasKey=%d\n", name, (int)rc, error, cfg.baseUrl, cfg.model, cfg.hasKey);
    record(name, ok);
    return ok;
}

static LRESULT CALLBACK test_wndproc(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam) {
    if (message == WM_TEST_AI) {
        mylifeos_ai_dispatch();
        return 0;
    }
    return DefWindowProcW(hwnd, message, wParam, lParam);
}

static int test_emit(const char *json, size_t len) {
    if (g_message_count < 2048) {
        char *copy = (char *)malloc(len + 1u);
        if (copy) {
            memcpy(copy, json, len);
            copy[len] = '\0';
            g_messages[g_message_count++] = copy;
        }
    }
    return 0;
}

static void pump_messages(void) {
    MSG msg;
    while (PeekMessageW(&msg, NULL, 0u, 0u, PM_REMOVE)) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
}

static int message_has_id(const char *message, const char *id) {
    char prefix[128];
    snprintf(prefix, sizeof(prefix), "{\"id\":\"%s\"", id);
    return strncmp(message, prefix, strlen(prefix)) == 0;
}

static int count_for_id(const char *id) {
    int count = 0;
    for (int i = 0; i < g_message_count; i++) {
        if (message_has_id(g_messages[i], id)) count++;
    }
    return count;
}

static int terminal_for(const char *id, char *out, size_t cap) {
    for (int i = 0; i < g_message_count; i++) {
        if (message_has_id(g_messages[i], id) && strstr(g_messages[i], "\"ok\":") != NULL) {
            if (out && cap > 0u) {
                strncpy(out, g_messages[i], cap - 1u);
                out[cap - 1u] = '\0';
            }
            return 1;
        }
    }
    return 0;
}

static int wait_terminal(const char *id, char *out, size_t cap, DWORD timeout_ms) {
    ULONGLONG deadline = GetTickCount64() + timeout_ms;
    for (;;) {
        pump_messages();
        if (terminal_for(id, out, cap)) return 1;
        if (GetTickCount64() >= deadline) return 0;
        Sleep(5u);
    }
}

static int wait_chunk_count(const char *id, int want, DWORD timeout_ms) {
    ULONGLONG deadline = GetTickCount64() + timeout_ms;
    for (;;) {
        pump_messages();
        int count = 0;
        for (int i = 0; i < g_message_count; i++) {
            if (message_has_id(g_messages[i], id) && strstr(g_messages[i], "\"chunk\":") != NULL) count++;
        }
        if (count >= want) return 1;
        if (GetTickCount64() >= deadline) return 0;
        Sleep(5u);
    }
}

static int b64_value(char ch) {
    if (ch >= 'A' && ch <= 'Z') return ch - 'A';
    if (ch >= 'a' && ch <= 'z') return ch - 'a' + 26;
    if (ch >= '0' && ch <= '9') return ch - '0' + 52;
    if (ch == '+') return 62;
    if (ch == '/') return 63;
    return -1;
}

static int decode_chunk(const char *b64, size_t n, uint8_t *out, size_t cap) {
    if (n == 0u || (n % 4u) != 0u) return -1;
    size_t pos = 0u;
    for (size_t i = 0u; i < n; i += 4u) {
        int v0 = b64_value(b64[i]);
        int v1 = b64_value(b64[i + 1u]);
        int v2 = b64[i + 2u] == '=' ? -2 : b64_value(b64[i + 2u]);
        int v3 = b64[i + 3u] == '=' ? -2 : b64_value(b64[i + 3u]);
        if (v0 < 0 || v1 < 0 || v2 == -1 || v3 == -1) return -1;
        if (v2 == -2 && v3 != -2) return -1;
        unsigned triple = ((unsigned)v0 << 18) | ((unsigned)v1 << 12) |
            ((v2 >= 0 ? (unsigned)v2 : 0u) << 6) | (v3 >= 0 ? (unsigned)v3 : 0u);
        if (pos >= cap) return -1;
        out[pos++] = (uint8_t)((triple >> 16) & 0xFFu);
        if (v2 >= 0) {
            if (pos >= cap) return -1;
            out[pos++] = (uint8_t)((triple >> 8) & 0xFFu);
        }
        if (v3 >= 0) {
            if (pos >= cap) return -1;
            out[pos++] = (uint8_t)(triple & 0xFFu);
        }
    }
    return (int)pos;
}

static uint8_t *collect_chunks(const char *id, size_t *out_len, int *out_chunks) {
    size_t cap = 4096u;
    size_t len = 0u;
    int chunks = 0;
    uint8_t *buf = (uint8_t *)malloc(cap);
    if (!buf) return NULL;
    for (int i = 0; i < g_message_count; i++) {
        if (!message_has_id(g_messages[i], id)) continue;
        const char *mark = strstr(g_messages[i], "\"chunk\":\"");
        if (!mark) continue;
        mark += 9;
        const char *end = strchr(mark, '"');
        if (!end) continue;
        size_t n = (size_t)(end - mark);
        if (len + (n / 4u) * 3u + 8u > cap) {
            size_t new_cap = (len + (n / 4u) * 3u + 8u) * 2u;
            uint8_t *grown = (uint8_t *)realloc(buf, new_cap);
            if (!grown) { free(buf); return NULL; }
            buf = grown;
            cap = new_cap;
        }
        int got = decode_chunk(mark, n, buf + len, cap - len);
        if (got < 0) { free(buf); return NULL; }
        len += (size_t)got;
        chunks++;
    }
    *out_len = len;
    *out_chunks = chunks;
    return buf;
}

static int g_stream_chunks = 0;

static void route_url(char *out, size_t cap, const char *host, int port, const char *path) {
    snprintf(out, cap, "http://%s:%d%s", host, port, path);
}

static int configure_route(const char *name, const char *host, int port, const char *path, const char *apiKey) {
    char url[512];
    route_url(url, sizeof(url), host, port, path);
    return expect_config(name, url, "unit-model", apiKey, 0, url, "unit-model", (apiKey && apiKey[0] != '\0') ? 1 : 0);
}

static int start_chat(const char *id, const char *url, const char *model, const char *prompt, char *error, size_t error_cap) {
    error[0] = '\0';
    return (int)mylifeos_ai_chat(id, url, model, prompt, error, error_cap);
}

static void test_chat_streams(int port) {
    const char *key = "sk-test-unit-key-123456";
    char url[512];
    char error[256];
    char term[512];
    configure_route("chat configure v1", "127.0.0.1", port, "/v1", key);
    route_url(url, sizeof(url), "127.0.0.1", port, "/v1");
    int rc = start_chat("req-stream-1", url, "unit-model", "你好\"\\\n世界", error, sizeof(error));
    record("chat stream start", rc == 0);
    int got = wait_terminal("req-stream-1", term, sizeof(term), 4000u);
    record("chat stream terminal", got && strcmp(term, "{\"id\":\"req-stream-1\",\"ok\":true,\"data\":true}") == 0);
    size_t len = 0u;
    int chunks = 0;
    uint8_t *body = collect_chunks("req-stream-1", &len, &chunks);
    const char *expected = "data: {\"choices\":[{\"delta\":{\"content\":\"你好，\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\"世界\"}}]}\n\ndata: [DONE]\n\n";
    int bytes_ok = body && len == strlen(expected) && memcmp(body, expected, len) == 0 && chunks >= 1;
    if (!bytes_ok && body) fprintf(stderr, "  stream len=%zu chunks=%d expected=%zu\n", len, chunks, strlen(expected));
    record("chat stream bytes base64", bytes_ok);
    g_stream_chunks = chunks;
    free(body);
}

static void test_chat_json_and_validation(int port) {
    char url[512];
    char error[256];
    char term[512];
    configure_route("chat configure json", "127.0.0.1", port, "/json", "sk-test-unit-key-123456");
    route_url(url, sizeof(url), "127.0.0.1", port, "/json");
    int rc = start_chat("req-json-1", url, "unit-model", "json", error, sizeof(error));
    record("chat json start", rc == 0);
    int got = wait_terminal("req-json-1", term, sizeof(term), 4000u);
    record("chat json terminal", got && strcmp(term, "{\"id\":\"req-json-1\",\"ok\":true,\"data\":true}") == 0);
    size_t len = 0u;
    int chunks = 0;
    uint8_t *body = collect_chunks("req-json-1", &len, &chunks);
    const char *expected = "{\"choices\":[{\"message\":{\"content\":\"普通响应\"}}]}";
    record("chat json bytes", body && len == strlen(expected) && memcmp(body, expected, len) == 0);
    free(body);

    route_url(url, sizeof(url), "127.0.0.1", port, "/v1");
    rc = start_chat("req-mismatch-1", url, "unit-model", "x", error, sizeof(error));
    record("chat mismatch baseUrl rejected", rc != 0 && strstr(error, "不匹配") != NULL);
    route_url(url, sizeof(url), "127.0.0.1", port, "/json");
    rc = start_chat("req-mismatch-2", url, "other-model", "x", error, sizeof(error));
    record("chat mismatch model rejected", rc != 0 && strstr(error, "不匹配") != NULL);
    rc = start_chat("req-bad-url-1", "http://example.com/v1", "unit-model", "x", error, sizeof(error));
    record("chat non-loopback rejected", rc != 0);

    configure_route("chat configure echo no key", "127.0.0.1", port, "/echo", "");
    route_url(url, sizeof(url), "127.0.0.1", port, "/echo");
    rc = start_chat("req-nokey-1", url, "unit-model", "no-key-prompt", error, sizeof(error));
    record("chat no-key start", rc == 0);
    got = wait_terminal("req-nokey-1", term, sizeof(term), 4000u);
    record("chat no-key terminal", got && strstr(term, "\"ok\":true") != NULL);

    char *big = (char *)malloc(MYLIFEOS_AI_MAX_PROMPT_BYTES + 2u);
    if (big) {
        memset(big, 'A', MYLIFEOS_AI_MAX_PROMPT_BYTES + 1u);
        big[MYLIFEOS_AI_MAX_PROMPT_BYTES] = '\0';
        rc = start_chat("req-limit-ok", url, "unit-model", big, error, sizeof(error));
        record("chat prompt 16KiB accepted", rc == 0);
        got = wait_terminal("req-limit-ok", term, sizeof(term), 4000u);
        record("chat prompt 16KiB terminal", got && strstr(term, "\"ok\":true") != NULL);
        big[MYLIFEOS_AI_MAX_PROMPT_BYTES] = 'A';
        big[MYLIFEOS_AI_MAX_PROMPT_BYTES + 1u] = '\0';
        rc = start_chat("req-limit-too-big", url, "unit-model", big, error, sizeof(error));
        record("chat prompt over 16KiB rejected", rc != 0 && strstr(error, "过长") != NULL);
        free(big);
    } else {
        record("chat prompt 16KiB accepted", 0);
        record("chat prompt 16KiB terminal", 0);
        record("chat prompt over 16KiB rejected", 0);
    }
    rc = start_chat("req-empty-prompt", url, "unit-model", "", error, sizeof(error));
    record("chat empty prompt rejected", rc != 0);

    AiConfigView cfg;
    rc = (int)mylifeos_ai_configure("", "", "", 0, &cfg, error, sizeof(error));
    record("chat clear config", rc == 0);
    rc = start_chat("req-unconfigured", url, "unit-model", "x", error, sizeof(error));
    record("chat unconfigured rejected", rc != 0 && strstr(error, "尚未配置") != NULL);
}

static void test_chat_errors(int port) {
    char url[512];
    char error[256];
    char term[512];
    int rc;
    int got;
    configure_route("chat configure error", "127.0.0.1", port, "/error", "sk-test-unit-key-123456");
    route_url(url, sizeof(url), "127.0.0.1", port, "/error");
    rc = start_chat("req-error-1", url, "unit-model", "x", error, sizeof(error));
    record("chat http error start", rc == 0);
    got = wait_terminal("req-error-1", term, sizeof(term), 4000u);
    record("chat http error terminal", got && strstr(term, "\"ok\":false") != NULL && strstr(term, "HTTP 500") != NULL && strstr(term, "server-secret") == NULL);

    configure_route("chat configure redirect", "127.0.0.1", port, "/redirect", "sk-test-unit-key-123456");
    route_url(url, sizeof(url), "127.0.0.1", port, "/redirect");
    rc = start_chat("req-redirect-1", url, "unit-model", "x", error, sizeof(error));
    record("chat redirect start", rc == 0);
    got = wait_terminal("req-redirect-1", term, sizeof(term), 4000u);
    record("chat redirect rejected", got && strstr(term, "\"ok\":false") != NULL && strstr(term, "重定向") != NULL && strstr(term, "redirect-body") == NULL);

    configure_route("chat configure big", "127.0.0.1", port, "/big", "sk-test-unit-key-123456");
    route_url(url, sizeof(url), "127.0.0.1", port, "/big");
    rc = start_chat("req-big-1", url, "unit-model", "x", error, sizeof(error));
    record("chat oversize start", rc == 0);
    got = wait_terminal("req-big-1", term, sizeof(term), 8000u);
    size_t big_len = 0u;
    int big_chunks = 0;
    uint8_t *big_body = collect_chunks("req-big-1", &big_len, &big_chunks);
    record("chat oversize rejected", got && strstr(term, "\"ok\":false") != NULL && strstr(term, "过长") != NULL && big_len <= MYLIFEOS_AI_MAX_RESPONSE_BYTES);
    free(big_body);

    configure_route("chat configure stall", "127.0.0.1", port, "/stall", "sk-test-unit-key-123456");
    route_url(url, sizeof(url), "127.0.0.1", port, "/stall");
    rc = start_chat("req-stall-1", url, "unit-model", "x", error, sizeof(error));
    record("chat stall start", rc == 0);
    got = wait_terminal("req-stall-1", term, sizeof(term), 3500u);
    record("chat stall timeout", got && strstr(term, "\"ok\":false") != NULL && strstr(term, "超时") != NULL);

    configure_route("chat configure hang", "127.0.0.1", port, "/hang", "sk-test-unit-key-123456");
    route_url(url, sizeof(url), "127.0.0.1", port, "/hang");
    rc = start_chat("req-hang-1", url, "unit-model", "x", error, sizeof(error));
    record("chat hang start", rc == 0);
    got = wait_terminal("req-hang-1", term, sizeof(term), 6000u);
    record("chat hang timeout", got && strstr(term, "\"ok\":false") != NULL && strstr(term, "超时") != NULL);
}

static void pump_for(DWORD ms) {
    ULONGLONG deadline = GetTickCount64() + ms;
    while (GetTickCount64() < deadline) {
        pump_messages();
        Sleep(5u);
    }
    pump_messages();
}

static void test_ui_notification_isolation(void) {
    int before = g_message_count;
    PostMessageW(g_hwnd, WM_TEST_AI, 0, (LPARAM)(uintptr_t)0x1234u);
    SendMessageW(g_hwnd, WM_TEST_AI, 0, (LPARAM)(uintptr_t)0xDEADBEEFu);
    pump_for(50u);
    record("ui ignores notification payload", g_message_count == before);
}

static void test_cancel_and_limits(int port) {
    const char *key = "sk-test-unit-key-123456";
    char url[512];
    char error[256];
    char term[512];
    int rc;
    int got;
    configure_route("cancel configure slow", "127.0.0.1", port, "/slow", key);
    route_url(url, sizeof(url), "127.0.0.1", port, "/slow");
    rc = start_chat("req-cancel-1", url, "unit-model", "x", error, sizeof(error));
    record("cancel start", rc == 0);
    record("cancel first chunk", wait_chunk_count("req-cancel-1", 1, 2000u));
    mylifeos_ai_cancel("req-cancel-1");
    int count_after_cancel = count_for_id("req-cancel-1");
    pump_for(1200u);
    record("cancel drops late messages", count_for_id("req-cancel-1") == count_after_cancel && !terminal_for("req-cancel-1", term, sizeof(term)));
    record("cancel unknown id no-op", mylifeos_ai_cancel("req-does-not-exist") == 0);

    configure_route("cancel recovery json", "127.0.0.1", port, "/json", key);
    route_url(url, sizeof(url), "127.0.0.1", port, "/json");
    rc = start_chat("req-after-cancel", url, "unit-model", "x", error, sizeof(error));
    record("cancel recovery start", rc == 0);
    got = wait_terminal("req-after-cancel", term, sizeof(term), 4000u);
    record("cancel recovery terminal", got && strstr(term, "\"ok\":true") != NULL);

    configure_route("dup configure slow", "127.0.0.1", port, "/slow", key);
    route_url(url, sizeof(url), "127.0.0.1", port, "/slow");
    rc = start_chat("req-dup-1", url, "unit-model", "x", error, sizeof(error));
    record("dup first start", rc == 0);
    rc = start_chat("req-dup-1", url, "unit-model", "x", error, sizeof(error));
    record("dup active id rejected", rc != 0 && strstr(error, "重复") != NULL);
    mylifeos_ai_cancel("req-dup-1");
    pump_for(200u);

    configure_route("conc configure slow", "127.0.0.1", port, "/slow", key);
    route_url(url, sizeof(url), "127.0.0.1", port, "/slow");
    int started = 1;
    for (int i = 1; i <= (int)MYLIFEOS_AI_MAX_ACTIVE; i++) {
        char id[32];
        snprintf(id, sizeof(id), "req-conc-%d", i);
        if (start_chat(id, url, "unit-model", "x", error, sizeof(error)) != 0) started = 0;
    }
    record("conc max active started", started);
    int all_chunk = 1;
    for (int i = 1; i <= (int)MYLIFEOS_AI_MAX_ACTIVE; i++) {
        char id[32];
        snprintf(id, sizeof(id), "req-conc-%d", i);
        if (!wait_chunk_count(id, 1, 2500u)) all_chunk = 0;
    }
    record("conc max active streaming", all_chunk);
    rc = start_chat("req-conc-over", url, "unit-model", "x", error, sizeof(error));
    record("conc overflow rejected", rc != 0 && strstr(error, "过多") != NULL);
    for (int i = 1; i <= (int)MYLIFEOS_AI_MAX_ACTIVE; i++) {
        char id[32];
        snprintf(id, sizeof(id), "req-conc-%d", i);
        mylifeos_ai_cancel(id);
    }
    pump_for(400u);
    int no_terminal = 1;
    for (int i = 1; i <= (int)MYLIFEOS_AI_MAX_ACTIVE; i++) {
        char id[32];
        snprintf(id, sizeof(id), "req-conc-%d", i);
        if (terminal_for(id, term, sizeof(term))) no_terminal = 0;
    }
    record("conc cancelled dropped", no_terminal);

    configure_route("hang cancel configure", "127.0.0.1", port, "/hang", key);
    route_url(url, sizeof(url), "127.0.0.1", port, "/hang");
    int hang_started = 1;
    for (int i = 1; i <= (int)MYLIFEOS_AI_MAX_ACTIVE; i++) {
        char id[32];
        snprintf(id, sizeof(id), "req-hc-%d", i);
        if (start_chat(id, url, "unit-model", "x", error, sizeof(error)) != 0) hang_started = 0;
    }
    record("hang cancel four started", hang_started);
    pump_for(250u);
    for (int i = 1; i <= (int)MYLIFEOS_AI_MAX_ACTIVE; i++) {
        char id[32];
        snprintf(id, sizeof(id), "req-hc-%d", i);
        mylifeos_ai_cancel(id);
    }
    pump_for(300u);
    configure_route("hang cancel recovery json", "127.0.0.1", port, "/json", key);
    route_url(url, sizeof(url), "127.0.0.1", port, "/json");
    rc = start_chat("req-after-hang-cancel", url, "unit-model", "x", error, sizeof(error));
    record("hang cancel recovery start", rc == 0);
    if (rc == 0) {
        got = wait_terminal("req-after-hang-cancel", term, sizeof(term), 4000u);
        record("hang cancel recovery terminal", got && strstr(term, "\"ok\":true") != NULL);
    } else {
        record("hang cancel recovery terminal", 0);
    }

    configure_route("stop configure slow", "127.0.0.1", port, "/slow", key);
    route_url(url, sizeof(url), "127.0.0.1", port, "/slow");
    rc = start_chat("req-stop-1", url, "unit-model", "x", error, sizeof(error));
    record("stop start", rc == 0);
    record("stop first chunk", wait_chunk_count("req-stop-1", 1, 2000u));
    int count_before_stop = count_for_id("req-stop-1");
    ULONGLONG t0 = GetTickCount64();
    mylifeos_ai_stop();
    ULONGLONG elapsed = GetTickCount64() - t0;
    pump_for(500u);
    record("stop cancels promptly", elapsed < 2000u);
    record("stop drops late messages", count_for_id("req-stop-1") == count_before_stop && !terminal_for("req-stop-1", term, sizeof(term)));
}

static void test_ipv6(int port6) {
    if (port6 <= 0) return;
    char url[512];
    char error[256];
    char term[512];
    AiConfigView cfg;
    snprintf(url, sizeof(url), "http://[::1]:%d/v1", port6);
    int32_t rc = mylifeos_ai_configure(url, "unit-model", "", 0, &cfg, error, sizeof(error));
    record("chat ipv6 configure", rc == 0);
    if (rc != 0) return;
    rc = start_chat("req-ipv6-1", url, "unit-model", "x", error, sizeof(error));
    if (rc != 0) fprintf(stderr, "  ipv6 start err=%s\n", error);
    record("chat ipv6 start", rc == 0);
    if (rc != 0) return;
    int got = wait_terminal("req-ipv6-1", term, sizeof(term), 4000u);
    size_t len = 0u;
    int chunks = 0;
    uint8_t *body = collect_chunks("req-ipv6-1", &len, &chunks);
    const char *expected = "{\"choices\":[{\"message\":{\"content\":\"ipv6\"}}]}";
    record("chat ipv6 terminal", got && strstr(term, "\"ok\":true") != NULL && body && len == strlen(expected) && memcmp(body, expected, len) == 0);
    free(body);
}

static void test_urls(void) {
    expect_get("initial empty", "", "", 0);
    expect_config("https canonical", "HTTPS://API.Example.COM/v1/", "m1", "", 0, "https://api.example.com/v1", "m1", 0);
    expect_get("https canonical persisted", "https://api.example.com/v1", "m1", 0);
    expect_config("http loopback 127", "http://127.0.0.1:8080/v1/", "m1", "", 0, "http://127.0.0.1:8080/v1", "m1", 0);
    expect_config("http loopback localhost", "http://LOCALHOST:1234/", "m1", "", 0, "http://localhost:1234", "m1", 0);
    expect_config("http loopback ipv6", "http://[::1]:1234/v1", "m1", "", 0, "http://[::1]:1234/v1", "m1", 0);
    expect_config("https explicit port", "https://api.example.com:8443/v1", "m1", "", 0, "https://api.example.com:8443/v1", "m1", 0);
    expect_config("https ip loopback", "https://127.0.0.1/v1", "m1", "", 0, "https://127.0.0.1/v1", "m1", 0);
    expect_config("path preserved case", "https://api.example.com/V1/Models/", "m1", "", 0, "https://api.example.com/V1/Models", "m1", 0);
    expect_config("percent path", "https://api.example.com/v1/%E4%B8%AD", "m1", "", 0, "https://api.example.com/v1/%E4%B8%AD", "m1", 0);

    expect_config_fail("reject ftp", "ftp://api.example.com/v1", "m1", "", 0);
    expect_config_fail("reject file", "file:///C:/x", "m1", "", 0);
    expect_config_fail("reject non-loopback http", "http://api.example.com/v1", "m1", "", 0);
    expect_config_fail("reject loopback lookalike", "http://127.0.0.1.evil.example/v1", "m1", "", 0);
    expect_config_fail("reject localhost lookalike", "http://localhost.evil.example/v1", "m1", "", 0);
    expect_config_fail("reject 127.0.0.2", "http://127.0.0.2/v1", "m1", "", 0);
    expect_config_fail("reject leading zero ipv4 loopback", "http://127.000.000.001/v1", "m1", "", 0);
    expect_config_fail("reject leading zero ipv4 octet", "https://010.0.0.1/v1", "m1", "", 0);
    expect_config_fail("reject userinfo", "https://user:pass@api.example.com/v1", "m1", "", 0);
    expect_config_fail("reject at sign", "https://api.example.com@evil.example/v1", "m1", "", 0);
    expect_config_fail("reject query", "https://api.example.com/v1?x=1", "m1", "", 0);
    expect_config_fail("reject fragment", "https://api.example.com/v1#frag", "m1", "", 0);
    expect_config_fail("reject crlf", "https://api.example.com/v1\r\nX-Test: 1", "m1", "", 0);
    expect_config_fail("reject space", "https://api.example.com/v1 bad", "m1", "", 0);
    expect_config_fail("reject backslash", "https://api.example.com\\v1", "m1", "", 0);
    expect_config_fail("reject percent control", "https://api.example.com/v1%0d%0aX", "m1", "", 0);
    expect_config_fail("reject dot segment", "https://api.example.com/v1/../v2", "m1", "", 0);
    expect_config_fail("reject empty host", "https:///v1", "m1", "", 0);
    expect_config_fail("reject port zero", "https://api.example.com:0/v1", "m1", "", 0);
    expect_config_fail("reject port large", "https://api.example.com:65536/v1", "m1", "", 0);
    expect_config_fail("reject port alpha", "https://api.example.com:abc/v1", "m1", "", 0);
    expect_config_fail("reject non-ascii host", "https://例子.example/v1", "m1", "", 0);
    expect_config_fail("reject empty model", "https://api.example.com/v1", "", "", 0);
    expect_config_fail("reject model newline", "https://api.example.com/v1", "m\n1", "", 0);
    expect_config_fail("reject key space", "https://api.example.com/v1", "m1", "bad key", 0);
    expect_config_fail("reject key newline", "https://api.example.com/v1", "m1", "bad\nkey", 0);
    expect_config_fail("reject key non-ascii", "https://api.example.com/v1", "m1", "密钥", 0);
}

static void test_key_semantics(void) {
    const char *key1 = "sk-test-key-one-1234567890";
    const char *key2 = "sk-test-key-two-0987654321";
    expect_config("set key", "https://api.example.com/v1/", "model-a", key1, 0, "https://api.example.com/v1", "model-a", 1);
    expect_get("key persisted", "https://api.example.com/v1", "model-a", 1);
    expect_config("null keeps key same address trailing slash", "https://api.example.com/v1", "model-b", NULL, 1, "https://api.example.com/v1", "model-b", 1);
    expect_get("null kept key", "https://api.example.com/v1", "model-b", 1);
    expect_config_fail("null rejected on address change", "https://api2.example.com/v1", "model-b", NULL, 1);
    expect_get("address change failure unchanged", "https://api.example.com/v1", "model-b", 1);
    expect_config("empty key clears on address change", "https://api2.example.com/v1", "model-c", "", 0, "https://api2.example.com/v1", "model-c", 0);
    expect_get("cleared key persisted", "https://api2.example.com/v1", "model-c", 0);
    expect_config("null keeps no-key same address", "https://api2.example.com/v1", "model-c", NULL, 1, "https://api2.example.com/v1", "model-c", 0);
    expect_config("set key two", "https://api2.example.com/v1", "model-c", key2, 0, "https://api2.example.com/v1", "model-c", 1);
    expect_config("replace key same address", "https://api2.example.com/v1", "model-c", key1, 0, "https://api2.example.com/v1", "model-c", 1);
    expect_config("empty key clears same address", "https://api2.example.com/v1", "model-c", "", 0, "https://api2.example.com/v1", "model-c", 0);
    expect_config("unicode model and escapes", "https://api.example.com/v1", "模型\"x\\y", key1, 0, "https://api.example.com/v1", "模型\"x\\y", 1);
    expect_get("unicode model roundtrip", "https://api.example.com/v1", "模型\"x\\y", 1);
    expect_config("clear config with empty fields", "", "", "", 0, "", "", 0);
    expect_get("cleared config empty", "", "", 0);
    expect_config("clear config with null key", "", "", NULL, 1, "", "", 0);
    expect_config_fail("empty base with non-empty model", "", "m1", "", 0);
    expect_config_fail("empty base with non-empty key", "", "", key1, 0);
}

static int blob_contains(const uint8_t *blob, size_t len, const char *needle) {
    size_t n = strlen(needle);
    if (n == 0u || n > len) return 0;
    for (size_t i = 0u; i + n <= len; i++) {
        if (memcmp(blob + i, needle, n) == 0) return 1;
    }
    return 0;
}

static void test_single_credential(const char *target_utf8) {
    const char *key1 = "sk-test-single-key-one-123";
    const char *key2 = "sk-test-single-key-two-456";
    wchar_t target[256];
    MultiByteToWideChar(CP_UTF8, 0, target_utf8, -1, target, 256);
    expect_config("single configure A", "https://api.example.com/v1", "model-a", key1, 0, "https://api.example.com/v1", "model-a", 1);
    PCREDENTIALW cred = NULL;
    int read_ok = CredReadW(target, CRED_TYPE_GENERIC, 0u, &cred) ? 1 : 0;
    int blob_ok = read_ok && cred && cred->CredentialBlob && cred->CredentialBlobSize > 0u &&
        blob_contains(cred->CredentialBlob, cred->CredentialBlobSize, "MLAI1\n") &&
        blob_contains(cred->CredentialBlob, cred->CredentialBlobSize, "https://api.example.com/v1") &&
        blob_contains(cred->CredentialBlob, cred->CredentialBlobSize, key1);
    if (cred) CredFree(cred);
    record("single credential stores address and key together", blob_ok);
    wchar_t old_target[300];
    _snwprintf(old_target, 300, L"%ls.Config", target);
    old_target[299] = L'\0';
    PCREDENTIALW old_cred = NULL;
    int old_found = CredReadW(old_target, CRED_TYPE_GENERIC, 0u, &old_cred) ? 1 : 0;
    if (old_cred) CredFree(old_cred);
    _snwprintf(old_target, 300, L"%ls.Key", target);
    old_target[299] = L'\0';
    old_cred = NULL;
    int old_key_found = CredReadW(old_target, CRED_TYPE_GENERIC, 0u, &old_cred) ? 1 : 0;
    if (old_cred) CredFree(old_cred);
    record("single credential leaves no split targets", !old_found && !old_key_found);

    expect_config("single configure B", "https://api2.example.com/v1", "model-b", key2, 0, "https://api2.example.com/v1", "model-b", 1);
    cred = NULL;
    read_ok = CredReadW(target, CRED_TYPE_GENERIC, 0u, &cred) ? 1 : 0;
    int replaced_ok = read_ok && cred && cred->CredentialBlob &&
        blob_contains(cred->CredentialBlob, cred->CredentialBlobSize, "https://api2.example.com/v1") &&
        blob_contains(cred->CredentialBlob, cred->CredentialBlobSize, key2) &&
        !blob_contains(cred->CredentialBlob, cred->CredentialBlobSize, key1) &&
        !blob_contains(cred->CredentialBlob, cred->CredentialBlobSize, "api.example.com");
    if (cred) CredFree(cred);
    record("single credential replaces old endpoint and key", replaced_ok);

    char *huge_url = (char *)malloc(MYLIFEOS_AI_MAX_BASE_URL + 1u);
    char *huge_model = (char *)malloc(MYLIFEOS_AI_MAX_MODEL + 1u);
    char *huge_key = (char *)malloc(MYLIFEOS_AI_MAX_API_KEY + 1u);
    if (huge_url && huge_model && huge_key) {
        const char *prefix = "https://api.example.com/";
        size_t plen = strlen(prefix);
        memset(huge_url, 'a', MYLIFEOS_AI_MAX_BASE_URL);
        huge_url[MYLIFEOS_AI_MAX_BASE_URL] = '\0';
        memcpy(huge_url, prefix, plen);
        memset(huge_model, 'm', MYLIFEOS_AI_MAX_MODEL);
        huge_model[MYLIFEOS_AI_MAX_MODEL] = '\0';
        memset(huge_key, 'k', MYLIFEOS_AI_MAX_API_KEY);
        huge_key[MYLIFEOS_AI_MAX_API_KEY] = '\0';
        expect_config_fail("combined blob over credential limit rejected", huge_url, huge_model, huge_key, 0);
        expect_get("over-limit write leaves previous snapshot", "https://api2.example.com/v1", "model-b", 1);
        free(huge_url);
        free(huge_model);
        free(huge_key);
    } else {
        record("combined blob over credential limit rejected", 0);
        record("over-limit write leaves previous snapshot", 0);
    }
    expect_config("single clear", "", "", "", 0, "", "", 0);
}

int main(int argc, char **argv) {
    if (argc < 3) {
        fprintf(stderr, "usage: ai_unit_test <test-credential-target> <mock-port> [mock-ipv6-port]\n");
        return 2;
    }
    wchar_t target[256];
    if (MultiByteToWideChar(CP_UTF8, 0, argv[1], -1, target, 256) <= 0) return 2;
    if (!SetEnvironmentVariableW(L"MYLIFEOS_AI_CREDENTIAL_TARGET", target)) return 2;
    int port = atoi(argv[2]);
    int port6 = argc > 3 ? atoi(argv[3]) : 0;
    test_urls();
    test_key_semantics();
    test_single_credential(argv[1]);
    HINSTANCE hinst = GetModuleHandleW(NULL);
    WNDCLASSW wc;
    ZeroMemory(&wc, sizeof(wc));
    wc.lpfnWndProc = test_wndproc;
    wc.hInstance = hinst;
    wc.lpszClassName = L"MyLifeOSAiUnitTest";
    if (!RegisterClassW(&wc)) return 2;
    g_hwnd = CreateWindowExW(0u, wc.lpszClassName, L"", WS_OVERLAPPED, 0, 0, 0, 0, NULL, NULL, hinst, NULL);
    if (!g_hwnd) return 2;
    if (mylifeos_ai_init(g_hwnd, WM_TEST_AI, test_emit) != 0) return 2;
    test_ui_notification_isolation();
    test_chat_streams(port);
    test_chat_json_and_validation(port);
    test_chat_errors(port);
    test_ipv6(port6);
    test_cancel_and_limits(port);
    DestroyWindow(g_hwnd);
    printf("{\"passed\":%s,\"checks\":%d,\"failures\":%d,\"streamChunks\":%d}\n", g_failures == 0 ? "true" : "false", g_checks, g_failures, g_stream_chunks);
    return g_failures == 0 ? 0 : 1;
}
