#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

__declspec(dllimport) int32_t mylifeos_host_respond(const uint8_t *ptr, size_t len);

static HMODULE g_mod = NULL;
static int32_t g_trap_code = 0;

BOOL WINAPI DllMain(HINSTANCE inst, DWORD reason, LPVOID reserved) {
    (void)reserved;
    if (reason == DLL_PROCESS_ATTACH) g_mod = inst;
    return TRUE;
}

static void path_for(const char *leaf, wchar_t *out, size_t cap) {
    wchar_t dir[1024];
    GetModuleFileNameW(g_mod, dir, 1024);
    wchar_t *s = wcsrchr(dir, L'\\');
    if (s) *s = L'\0';
    wchar_t wleaf[128];
    MultiByteToWideChar(CP_UTF8, 0, leaf, -1, wleaf, 128);
    _snwprintf(out, cap, L"%ls\\%ls", dir, wleaf);
    out[cap - 1] = L'\0';
}

static void append_bytes(const char *name, const char *data, size_t len) {
    wchar_t path[1100];
    path_for(name, path, 1100);
    HANDLE h = CreateFileW(path, FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (h == INVALID_HANDLE_VALUE) return;
    DWORD written = 0;
    WriteFile(h, data, (DWORD)len, &written, NULL);
    CloseHandle(h);
}

static void write_text(const char *name, const char *text) {
    wchar_t path[1100];
    path_for(name, path, 1100);
    HANDLE h = CreateFileW(path, GENERIC_WRITE, FILE_SHARE_READ, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (h == INVALID_HANDLE_VALUE) return;
    DWORD written = 0;
    WriteFile(h, text, (DWORD)strlen(text), &written, NULL);
    CloseHandle(h);
}

static void extract_id(const uint8_t *req, size_t len, char *out, size_t cap) {
    out[0] = '\0';
    const char *pat = "\"id\"";
    for (size_t i = 0; i + 5 < len; i++) {
        if (memcmp(req + i, pat, 4) == 0) {
            size_t j = i + 4;
            while (j < len && (req[j] == ' ' || req[j] == '\t')) j++;
            if (j < len && req[j] == ':') j++;
            while (j < len && (req[j] == ' ' || req[j] == '\t')) j++;
            if (j >= len || req[j] != '"') return;
            j++;
            size_t k = 0;
            while (j < len && req[j] != '"' && k + 1 < cap) out[k++] = (char)req[j++];
            out[k] = '\0';
            return;
        }
    }
}

static int respond_ok(const char *id) {
    char buf[512];
    _snprintf(buf, sizeof(buf), "{\"id\":\"%s\",\"ok\":true,\"data\":{\"tag\":\"ok\"}}", id);
    return mylifeos_host_respond((const uint8_t *)buf, strlen(buf));
}

static int respond_big_snapshot(const char *id) {
    const size_t body_len = 17u * 1024u * 1024u;
    const char *head_fmt = "{\"id\":\"%s\",\"ok\":true,\"data\":{\"folder\":\"大快照\",\"kinds\":[\"经历\"],\"states\":[\"待确认\",\"已确认\",\"已撤回\"],\"records\":[{\"uid\":\"0000000000000001\",\"version\":1,\"kind\":\"经历\",\"created\":\"2026-01-01T00:00:00+00:00\",\"when\":\"\",\"state\":\"\",\"links\":[],\"body\":\"";
    const char *tail = "\",\"key\":\"0000000000000001.1\",\"review\":false}],\"latest\":[\"0000000000000001.1\"],\"selected\":null}}";
    size_t head_cap = strlen(head_fmt) + strlen(id) + 32u;
    size_t tail_len = strlen(tail);
    size_t total = head_cap + body_len + tail_len;
    char *buf = (char *)malloc(total + 1u);
    if (!buf) return -5;
    int n = snprintf(buf, head_cap, head_fmt, id);
    if (n < 0 || (size_t)n + 1u > head_cap) { free(buf); return -5; }
    memset(buf + n, 'A', body_len);
    memcpy(buf + n + body_len, tail, tail_len);
    size_t len = (size_t)n + body_len + tail_len;
    int rc = mylifeos_host_respond((const uint8_t *)buf, len);
    free(buf);
    return rc;
}

static int respond_over64_snapshot(const char *id) {
    const size_t body_len = 65u * 1024u * 1024u;
    const char *head_fmt = "{\"id\":\"%s\",\"ok\":true,\"data\":{\"folder\":\"超大快照\",\"kinds\":[\"经历\"],\"states\":[\"待确认\",\"已确认\",\"已撤回\"],\"records\":[{\"uid\":\"0000000000000002\",\"version\":1,\"kind\":\"经历\",\"created\":\"2026-01-01T00:00:00+00:00\",\"when\":\"\",\"state\":\"\",\"links\":[],\"body\":\"";
    const char *tail = "\",\"key\":\"0000000000000002.1\",\"review\":false}],\"latest\":[\"0000000000000002.1\"],\"selected\":null}}";
    size_t head_cap = strlen(head_fmt) + strlen(id) + 32u;
    size_t tail_len = strlen(tail);
    size_t total = head_cap + body_len + tail_len;
    char *buf = (char *)malloc(total + 1u);
    if (!buf) return -5;
    int n = snprintf(buf, head_cap, head_fmt, id);
    if (n < 0 || (size_t)n + 1u > head_cap) { free(buf); return -5; }
    memset(buf + n, 'A', body_len);
    memcpy(buf + n + body_len, tail, tail_len);
    size_t len = (size_t)n + body_len + tail_len;
    int rc = mylifeos_host_respond((const uint8_t *)buf, len);
    free(buf);
    return rc;
}

__declspec(dllexport) int32_t mylifeos_handle_request(const uint8_t *req, size_t len, const uint8_t *app_root, size_t app_root_len, uint64_t *state) {
    (void)app_root; (void)app_root_len; (void)state;
    char id[80] = "";
    extract_id(req, len, id, sizeof(id));
    char line[128];
    _snprintf(line, sizeof(line), "%s\n", id);
    append_bytes("calls.log", line, strlen(line));

    if (strncmp(id, "big-snapshot", 12) == 0) {
        int rc = respond_big_snapshot(id);
        char txt[32];
        _snprintf(txt, sizeof(txt), "%d", rc);
        write_text("big_rc.txt", txt);
        return 0;
    }
    if (strncmp(id, "over64", 6) == 0) {
        int rc = respond_over64_snapshot(id);
        char txt[32];
        _snprintf(txt, sizeof(txt), "%d", rc);
        write_text("over64_rc.txt", txt);
        return 0;
    }
    if (strncmp(id, "trap-choose", 11) == 0) { g_trap_code = 4; return 0; }
    if (strncmp(id, "trap-save", 9) == 0) {
        append_bytes("trap_writes.bin", "W", 1);
        g_trap_code = 4;
        return 0;
    }
    if (strncmp(id, "trap-plan-save", 14) == 0) {
        append_bytes("trap_plan_writes.bin", "P", 1);
        g_trap_code = 4;
        return 0;
    }
    if (strncmp(id, "double-respond", 14) == 0) {
        respond_ok(id);
        char buf[512];
        _snprintf(buf, sizeof(buf), "{\"id\":\"%s\",\"ok\":true,\"data\":{\"tag\":\"second\"}}", id);
        int rc = mylifeos_host_respond((const uint8_t *)buf, strlen(buf));
        char txt[64];
        _snprintf(txt, sizeof(txt), "%d", rc);
        write_text("double_rc.txt", txt);
        return 0;
    }
    if (strncmp(id, "reenter-first", 13) == 0) {
        DWORD start = GetTickCount();
        while (GetTickCount() - start < 400u) {
            MSG msg;
            while (PeekMessage(&msg, NULL, 0, 0, PM_REMOVE)) { TranslateMessage(&msg); DispatchMessage(&msg); }
            Sleep(5u);
        }
        respond_ok(id);
        return 0;
    }
    const char *marker = "HARNESS_RESULT:";
    for (size_t i = 0; i + 15 < len; i++) {
        if (memcmp(req + i, marker, 15) == 0) {
            size_t j = i + 15;
            size_t k = j;
            while (k < len && req[k] != '"' && req[k] != '\\' && req[k] != ' ') k++;
            char *tmp = (char *)malloc(k - j + 1u);
            if (tmp) { memcpy(tmp, req + j, k - j); tmp[k - j] = '\0'; write_text("report.b64", tmp); free(tmp); }
            respond_ok(id);
            return 0;
        }
    }
    respond_ok(id);
    return 0;
}

__declspec(dllexport) int32_t mylifeos_last_trap_code(void) {
    int32_t c = g_trap_code;
    g_trap_code = 0;
    return c;
}

__declspec(dllexport) const char *mylifeos_last_trap_msg(void) { return "harness trap"; }
