#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

#include "../../native/ai_bridge.h"

static int g_checks = 0;
static int g_failures = 0;
static char g_names[512][96];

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

int main(int argc, char **argv) {
    if (argc < 2) {
        fprintf(stderr, "usage: ai_unit_test <test-credential-target>\n");
        return 2;
    }
    wchar_t target[256];
    if (MultiByteToWideChar(CP_UTF8, 0, argv[1], -1, target, 256) <= 0) return 2;
    if (!SetEnvironmentVariableW(L"MYLIFEOS_AI_CREDENTIAL_TARGET", target)) return 2;
    test_urls();
    test_key_semantics();
    printf("{\"passed\":%s,\"checks\":%d,\"failures\":%d}\n", g_failures == 0 ? "true" : "false", g_checks, g_failures);
    return g_failures == 0 ? 0 : 1;
}
