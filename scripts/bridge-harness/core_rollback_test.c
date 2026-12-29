#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef int32_t (*handle_request_fn)(const uint8_t *req, size_t len, const uint8_t *app_root, size_t app_root_len, uint64_t *state);

static char g_choose_path[2048];
static int g_respond_rc = 0;
static int g_respond_calls = 0;
static char *g_last = NULL;
static size_t g_last_len = 0;

__declspec(dllexport) int32_t mylifeos_host_respond(const uint8_t *ptr, size_t len) {
    free(g_last);
    g_last = (char *)malloc(len + 1u);
    if (!g_last) return -3;
    if (len) memcpy(g_last, ptr, len);
    g_last[len] = '\0';
    g_last_len = len;
    g_respond_calls++;
    return g_respond_rc;
}

__declspec(dllexport) int64_t mylifeos_host_choose_folder(uint8_t *out, size_t out_len) {
    size_t n = strlen(g_choose_path);
    if (n == 0u || n > out_len) return -1;
    memcpy(out, g_choose_path, n);
    return (int64_t)n;
}

__declspec(dllexport) int32_t mylifeos_host_confirm_create(const uint8_t *message, size_t len) {
    (void)message; (void)len;
    return 1;
}

static int wide_to_utf8(const wchar_t *w, char *out, size_t cap) {
    int n = WideCharToMultiByte(CP_UTF8, 0, w, -1, out, (int)cap, NULL, NULL);
    return n > 0 ? n - 1 : 0;
}

static int count_record_files(const wchar_t *dir) {
    wchar_t pat[2048];
    _snwprintf(pat, 2048, L"%ls\\*.md", dir);
    WIN32_FIND_DATAW fd;
    HANDLE h = FindFirstFileW(pat, &fd);
    if (h == INVALID_HANDLE_VALUE) return 0;
    int count = 0;
    do {
        if (wcscmp(fd.cFileName, L"档案格式.md") != 0) count++;
    } while (FindNextFileW(h, &fd));
    FindClose(h);
    return count;
}

static int32_t call_req(handle_request_fn fn, const char *json, size_t len, const char *app_utf8, uint64_t *state) {
    g_respond_calls = 0;
    return fn((const uint8_t *)json, len, (const uint8_t *)app_utf8, strlen(app_utf8), state);
}

static char *build_big_save(const char *id, size_t body_len) {
    const char *fmt = "{\"id\":\"%s\",\"method\":\"save\",\"params\":{\"values\":{\"kind\":\"经历\",\"when\":\"\",\"state\":\"\",\"body\":\"";
    const char *suffix = "\",\"links\":[]},\"previous\":null}}";
    char prefix[256];
    int n = snprintf(prefix, sizeof(prefix), fmt, id);
    size_t total = (size_t)n + body_len + strlen(suffix);
    char *buf = (char *)malloc(total + 1u);
    if (!buf) return NULL;
    memcpy(buf, prefix, (size_t)n);
    memset(buf + n, 'B', body_len);
    memcpy(buf + n + body_len, suffix, strlen(suffix));
    buf[total] = '\0';
    return buf;
}

int main(void) {
    wchar_t exe[2048];
    if (!GetModuleFileNameW(NULL, exe, 2048)) return 2;
    wchar_t *slash = wcsrchr(exe, L'\\');
    if (!slash) return 2;
    *slash = L'\0';
    wchar_t app_dir[2048];
    wcscpy(app_dir, exe);
    wchar_t base[2048];
    wcscpy(base, exe);
    wchar_t *slash2 = wcsrchr(base, L'\\');
    if (!slash2) return 2;
    *slash2 = L'\0';
    wchar_t dir_a[2048], dir_b[2048], dll_path[2048];
    _snwprintf(dir_a, 2048, L"%ls\\dataA", base);
    _snwprintf(dir_b, 2048, L"%ls\\dataB", base);
    _snwprintf(dll_path, 2048, L"%ls\\webview_core.dll", app_dir);
    CreateDirectoryW(dir_a, NULL);
    CreateDirectoryW(dir_b, NULL);
    HMODULE mod = LoadLibraryW(dll_path);
    if (!mod) {
        printf("{\"passed\":false,\"error\":\"load dll failed %lu\"}\n", (unsigned long)GetLastError());
        return 1;
    }
    handle_request_fn handle = (handle_request_fn)(void *)GetProcAddress(mod, "mylifeos_handle_request");
    if (!handle) {
        printf("{\"passed\":false,\"error\":\"missing export\"}\n");
        return 1;
    }
    char app_utf8[4096], a_utf8[2048], b_utf8[2048];
    wide_to_utf8(app_dir, app_utf8, sizeof(app_utf8));
    wide_to_utf8(dir_a, a_utf8, sizeof(a_utf8));
    wide_to_utf8(dir_b, b_utf8, sizeof(b_utf8));
    uint64_t state = 0;

    strncpy(g_choose_path, a_utf8, sizeof(g_choose_path) - 1u);
    g_respond_rc = 0;
    const char *c1 = "{\"id\":\"c1\",\"method\":\"choose\",\"params\":{}}";
    int32_t rc1 = call_req(handle, c1, strlen(c1), app_utf8, &state);
    int choose_a = (rc1 == 0 && g_respond_calls == 1 && g_last && strstr(g_last, "\"ok\":true") && count_record_files(dir_a) == 0);

    strncpy(g_choose_path, b_utf8, sizeof(g_choose_path) - 1u);
    g_respond_rc = -1;
    const char *c2 = "{\"id\":\"c2\",\"method\":\"choose\",\"params\":{}}";
    int32_t rc2 = call_req(handle, c2, strlen(c2), app_utf8, &state);
    int choose_b_failed = (rc2 == 0 && g_respond_calls == 1 && g_last && strstr(g_last, "\"id\":\"c2\"") && strstr(g_last, "\"ok\":true"));
    g_respond_rc = 0;

    const char *s1 = "{\"id\":\"s1\",\"method\":\"save\",\"params\":{\"values\":{\"kind\":\"经历\",\"when\":\"\",\"state\":\"\",\"body\":\"回包失败后应写回A\",\"links\":[]},\"previous\":null}}";
    int32_t rc3 = call_req(handle, s1, strlen(s1), app_utf8, &state);
    int save_stayed_a = (rc3 == 0 && g_last && strstr(g_last, "\"ok\":true") && count_record_files(dir_a) == 1 && count_record_files(dir_b) == 0);

    int big_saves_ok = 1;
    for (int i = 1; i <= 3; i++) {
        char id[32];
        snprintf(id, sizeof(id), "bigsave%d", i);
        char *req = build_big_save(id, 6u * 1024u * 1024u);
        if (!req) { big_saves_ok = 0; break; }
        int32_t rc = call_req(handle, req, strlen(req), app_utf8, &state);
        if (rc != 0 || !g_last || !strstr(g_last, "\"ok\":true")) big_saves_ok = 0;
        free(req);
        if (!big_saves_ok) break;
    }
    size_t big_save_response = g_last_len;
    int big_save_ok = big_saves_ok && big_save_response > 16u * 1024u * 1024u;

    strncpy(g_choose_path, a_utf8, sizeof(g_choose_path) - 1u);
    const char *c3 = "{\"id\":\"bigchoose\",\"method\":\"choose\",\"params\":{}}";
    int32_t rc4 = call_req(handle, c3, strlen(c3), app_utf8, &state);
    size_t big_choose_response = g_last_len;
    int big_choose_ok = (rc4 == 0 && g_last && strstr(g_last, "\"ok\":true") && big_choose_response > 16u * 1024u * 1024u);

    int passed = choose_a && choose_b_failed && save_stayed_a && big_save_ok && big_choose_ok;
    printf("{\"passed\":%s,\"checks\":{\"chooseA\":%s,\"chooseBResponseDelivered\":%s,\"saveStayedInA\":%s,\"bigSaveResponse\":%s,\"bigChooseResponse\":%s},\"bigSaveResponseBytes\":%zu,\"bigChooseResponseBytes\":%zu,\"recordsA\":%d,\"recordsB\":%d}\n",
        passed ? "true" : "false",
        choose_a ? "true" : "false",
        choose_b_failed ? "true" : "false",
        save_stayed_a ? "true" : "false",
        big_save_ok ? "true" : "false",
        big_choose_ok ? "true" : "false",
        big_save_response, big_choose_response, count_record_files(dir_a), count_record_files(dir_b));
    free(g_last);
    return passed ? 0 : 1;
}
