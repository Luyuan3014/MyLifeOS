#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <stdint.h>
#include <stdlib.h>
#include <wchar.h>

#include "webview_host.h"

#if !defined(MYLIFEOS_HOST_ONLY)
#define MYLIFEOS_PUBLISH_MAX_BYTES (256u * 1024u * 1024u)

static volatile LONG mylifeos_temp_sequence = 0;

static wchar_t *mylifeos_utf8_to_utf16(const uint8_t *data, size_t len) {
    if ((!data && len > 0u) || len > 32768u) return NULL;
    if (len == 0u) {
        wchar_t *empty = (wchar_t *)malloc(sizeof(wchar_t));
        if (empty) empty[0] = L'\0';
        return empty;
    }
    int n = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (const char *)data, (int)len, NULL, 0);
    if (n <= 0) return NULL;
    wchar_t *buf = (wchar_t *)malloc(((size_t)n + 1u) * sizeof(wchar_t));
    if (!buf) return NULL;
    if (MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (const char *)data, (int)len, buf, n) != n) {
        free(buf);
        return NULL;
    }
    buf[n] = L'\0';
    if (wcslen(buf) != (size_t)n) {
        free(buf);
        return NULL;
    }
    return buf;
}

static int mylifeos_valid_leaf(const wchar_t *leaf) {
    if (!leaf || leaf[0] == L'\0') return 0;
    if (wcscmp(leaf, L".") == 0 || wcscmp(leaf, L"..") == 0) return 0;
    for (const wchar_t *p = leaf; *p; p++) {
        if (*p == L'\\' || *p == L'/') return 0;
    }
    return 1;
}

int32_t mylifeos_publish_no_replace(
    const uint8_t *dir,
    size_t dir_len,
    const uint8_t *leaf,
    size_t leaf_len,
    const uint8_t *data,
    size_t data_len
) {
    if (dir_len == 0u || leaf_len == 0u || (!data && data_len > 0u) || data_len > MYLIFEOS_PUBLISH_MAX_BYTES) {
        return ERROR_INVALID_PARAMETER;
    }
    wchar_t *wdir = mylifeos_utf8_to_utf16(dir, dir_len);
    wchar_t *wleaf = mylifeos_utf8_to_utf16(leaf, leaf_len);
    if (!wdir || !wleaf || !mylifeos_valid_leaf(wleaf)) {
        free(wdir);
        free(wleaf);
        return ERROR_INVALID_PARAMETER;
    }
    size_t dir_wlen = wcslen(wdir);
    size_t leaf_wlen = wcslen(wleaf);
    int has_sep = dir_wlen > 0u && (wdir[dir_wlen - 1u] == L'\\' || wdir[dir_wlen - 1u] == L'/');
    size_t sep_len = has_sep ? 0u : 1u;
    size_t target_cap = dir_wlen + sep_len + leaf_wlen + 1u;
    size_t temp_cap = target_cap + 96u;
    wchar_t *target = (wchar_t *)malloc(target_cap * sizeof(wchar_t));
    wchar_t *temp = (wchar_t *)malloc(temp_cap * sizeof(wchar_t));
    int32_t result = ERROR_OUTOFMEMORY;
    if (!target || !temp) goto cleanup;
    if (swprintf(target, target_cap, L"%ls%ls%ls", wdir, has_sep ? L"" : L"\\", wleaf) < 0) {
        result = ERROR_BUFFER_OVERFLOW;
        goto cleanup;
    }
    DWORD pid = (DWORD)GetCurrentProcessId();
    ULONGLONG tick = GetTickCount64();
    for (unsigned attempt = 0u; attempt < 64u; attempt++) {
        LONG seq = InterlockedIncrement(&mylifeos_temp_sequence);
        int n = swprintf(temp, temp_cap, L"%ls%ls.%ls.tmp-%lu-%llu-%ld", wdir, has_sep ? L"" : L"\\", wleaf, (unsigned long)pid, (unsigned long long)tick, (long)seq);
        if (n < 0) {
            result = ERROR_BUFFER_OVERFLOW;
            goto cleanup;
        }
        HANDLE h = CreateFileW(temp, GENERIC_WRITE, 0, NULL, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, NULL);
        if (h == INVALID_HANDLE_VALUE) {
            DWORD err = GetLastError();
            if (err == ERROR_FILE_EXISTS || err == ERROR_ALREADY_EXISTS) continue;
            result = (int32_t)err;
            goto cleanup;
        }
        int32_t write_err = 0;
        size_t offset = 0u;
        while (offset < data_len) {
            size_t left = data_len - offset;
            DWORD chunk = (DWORD)(left > (1u << 20) ? (1u << 20) : left);
            DWORD written = 0u;
            if (!WriteFile(h, data + offset, chunk, &written, NULL) || written != chunk) {
                write_err = (int32_t)GetLastError();
                if (write_err == 0) write_err = ERROR_WRITE_FAULT;
                break;
            }
            offset += (size_t)written;
        }
        if (write_err == 0 && !FlushFileBuffers(h)) {
            write_err = (int32_t)GetLastError();
            if (write_err == 0) write_err = ERROR_WRITE_FAULT;
        }
        CloseHandle(h);
        if (write_err != 0) {
            DeleteFileW(temp);
            result = write_err;
            goto cleanup;
        }
        if (MoveFileExW(temp, target, MOVEFILE_WRITE_THROUGH)) {
            result = 0;
            goto cleanup;
        }
        DWORD move_err = GetLastError();
        DeleteFileW(temp);
        result = (int32_t)move_err;
        goto cleanup;
    }
    result = ERROR_FILE_EXISTS;
cleanup:
    free(target);
    free(temp);
    free(wdir);
    free(wleaf);
    return result;
}
#endif

#if !defined(MYLIFEOS_PUBLISH_ONLY)
#define COBJMACROS
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <objbase.h>
#include <shobjidl.h>
#include <shlobj.h>
#include <stdarg.h>
#include <limits.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>
#include "WebView2.h"
#include "ai_bridge.h"

#define WM_APP_REQUEST (WM_APP + 1)
#define WM_APP_INIT_FAILED (WM_APP + 2)
#define WM_APP_AI_EVENT (WM_APP + 3)
#define TIMER_INIT 1
#define MAX_SMALL_STRING 64u
#define MAX_WHEN_BYTES 4096u
#define MAX_LINKS 256u
#define MAX_JSON_DEPTH 16

typedef int32_t (*handle_request_fn)(const uint8_t *req, size_t req_len, const uint8_t *app_root, size_t app_root_len, uint64_t *state);
typedef int32_t (*last_trap_code_fn)(void);
typedef const char *(*last_trap_msg_fn)(void);

typedef struct PostedMessage {
    wchar_t *source;
    wchar_t *message;
} PostedMessage;

typedef struct EnvHandler {
    ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler base;
    LONG ref;
    HWND hwnd;
} EnvHandler;

typedef struct CtrlHandler {
    ICoreWebView2CreateCoreWebView2ControllerCompletedHandler base;
    LONG ref;
    HWND hwnd;
} CtrlHandler;

typedef struct MsgHandler {
    ICoreWebView2WebMessageReceivedEventHandler base;
    LONG ref;
    HWND hwnd;
} MsgHandler;

typedef struct NavHandler {
    ICoreWebView2NavigationStartingEventHandler base;
    LONG ref;
} NavHandler;

typedef struct NwHandler {
    ICoreWebView2NewWindowRequestedEventHandler base;
    LONG ref;
} NwHandler;

static HWND g_hwnd = NULL;
static DWORD g_ui_thread_id = 0;
static HMODULE g_core = NULL;
static handle_request_fn g_handle_request = NULL;
static last_trap_code_fn g_last_trap_code = NULL;
static last_trap_msg_fn g_last_trap_msg = NULL;
static uint64_t g_core_state = 0;
static ICoreWebView2Controller *g_controller = NULL;
static ICoreWebView2 *g_webview = NULL;
static ICoreWebView2_3 *g_webview3 = NULL;
static ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *g_env_handler = NULL;
static ICoreWebView2CreateCoreWebView2ControllerCompletedHandler *g_ctrl_handler = NULL;
static wchar_t g_exe_dir[MAX_PATH];
static wchar_t g_core_path[MAX_PATH];
static wchar_t g_ui_dir[MAX_PATH];
static wchar_t g_user_data[MAX_PATH];
static char g_app_root_utf8[MAX_PATH * 4];
static size_t g_app_root_len = 0;
static wchar_t g_failure_w[1024];
static int g_failure_shown = 0;
static int g_init_done = 0;
static int g_initial_nav_seen = 0;
static int g_in_handler = 0;
static int g_request_responded = 0;
static int g_exit_code = 0;

static void path_join(wchar_t *dst, size_t cap, const wchar_t *a, const wchar_t *b) {
    _snwprintf(dst, cap, L"%ls\\%ls", a, b);
    dst[cap - 1u] = L'\0';
}

static char *utf16_to_utf8(const wchar_t *text, size_t *out_len) {
    int n = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text, -1, NULL, 0, NULL, NULL);
    if (n <= 0) return NULL;
    char *buf = (char *)malloc((size_t)n);
    if (!buf) return NULL;
    int wrote = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text, -1, buf, n, NULL, NULL);
    if (wrote <= 0) {
        free(buf);
        return NULL;
    }
    if (out_len) *out_len = (size_t)(wrote - 1);
    return buf;
}

static wchar_t *utf8_to_utf16(const uint8_t *data, size_t len, int *out_chars) {
    if (len > (size_t)INT_MAX) return NULL;
    int n = 0;
    if (len > 0u) {
        n = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (const char *)data, (int)len, NULL, 0);
        if (n <= 0) return NULL;
    }
    if ((size_t)n > (SIZE_MAX / sizeof(wchar_t)) - 1u) return NULL;
    wchar_t *buf = (wchar_t *)malloc(((size_t)n + 1u) * sizeof(wchar_t));
    if (!buf) return NULL;
    if (n > 0 && MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (const char *)data, (int)len, buf, n) <= 0) {
        free(buf);
        return NULL;
    }
    buf[n] = L'\0';
    if (out_chars) *out_chars = n;
    return buf;
}

static BOOL origin_is_allowed(const wchar_t *uri) {
    static const wchar_t prefix[] = L"https://app.mylifeos.local";
    const size_t n = (sizeof(prefix) / sizeof(prefix[0])) - 1u;
    if (!uri) return FALSE;
    if (_wcsnicmp(uri, prefix, n) != 0) return FALSE;
    return uri[n] == L'\0' || uri[n] == L'/';
}

static void set_failure_w(const wchar_t *message) {
    if (!message) return;
    wcsncpy(g_failure_w, message, (sizeof(g_failure_w) / sizeof(g_failure_w[0])) - 1u);
    g_failure_w[(sizeof(g_failure_w) / sizeof(g_failure_w[0])) - 1u] = L'\0';
}

typedef struct JsonCursor {
    const char *p;
    const char *end;
} JsonCursor;

static void j_skip(JsonCursor *c) {
    while (c->p < c->end && (*c->p == ' ' || *c->p == '\t' || *c->p == '\r' || *c->p == '\n')) c->p++;
}

static int j_expect(JsonCursor *c, char ch) {
    j_skip(c);
    if (c->p >= c->end || *c->p != ch) return 0;
    c->p++;
    return 1;
}

static int j_at_end(JsonCursor *c) {
    j_skip(c);
    return c->p == c->end;
}

static int j_hex4(JsonCursor *c, unsigned *out) {
    unsigned v = 0u;
    for (int i = 0; i < 4; i++) {
        if (c->p >= c->end) return 0;
        unsigned char ch = (unsigned char)*c->p++;
        unsigned d;
        if (ch >= '0' && ch <= '9') d = (unsigned)(ch - '0');
        else if (ch >= 'a' && ch <= 'f') d = (unsigned)(ch - 'a' + 10);
        else if (ch >= 'A' && ch <= 'F') d = (unsigned)(ch - 'A' + 10);
        else return 0;
        v = (v << 4) | d;
    }
    *out = v;
    return 1;
}

static int j_parse_string(JsonCursor *c, char *out, size_t cap, size_t *out_len, size_t max_len) {
    j_skip(c);
    if (c->p >= c->end || *c->p != '"') return 0;
    c->p++;
    size_t n = 0u;
    while (c->p < c->end) {
        unsigned char ch = (unsigned char)*c->p++;
        if (ch == '"') {
            if (out && cap > 0u) out[n < cap ? n : cap - 1u] = '\0';
            if (out_len) *out_len = n;
            return n <= max_len;
        }
        if (ch < 0x20u) return 0;
        unsigned char decoded[4];
        size_t dl = 0u;
        if (ch == '\\') {
            if (c->p >= c->end) return 0;
            char e = *c->p++;
            if (e == '"' || e == '\\' || e == '/') { decoded[0] = (unsigned char)e; dl = 1u; }
            else if (e == 'b') { decoded[0] = '\b'; dl = 1u; }
            else if (e == 'f') { decoded[0] = '\f'; dl = 1u; }
            else if (e == 'n') { decoded[0] = '\n'; dl = 1u; }
            else if (e == 'r') { decoded[0] = '\r'; dl = 1u; }
            else if (e == 't') { decoded[0] = '\t'; dl = 1u; }
            else if (e == 'u') {
                unsigned cp = 0u;
                if (!j_hex4(c, &cp)) return 0;
                if (cp == 0u) return 0;
                if (cp >= 0xD800u && cp <= 0xDBFFu) {
                    if (c->p + 2u > c->end || c->p[0] != '\\' || c->p[1] != 'u') return 0;
                    c->p += 2u;
                    unsigned lo = 0u;
                    if (!j_hex4(c, &lo) || lo < 0xDC00u || lo > 0xDFFFu) return 0;
                    cp = 0x10000u + ((cp - 0xD800u) << 10) + (lo - 0xDC00u);
                } else if (cp >= 0xDC00u && cp <= 0xDFFFu) {
                    return 0;
                }
                if (cp <= 0x7Fu) { decoded[0] = (unsigned char)cp; dl = 1u; }
                else if (cp <= 0x7FFu) {
                    decoded[0] = (unsigned char)(0xC0u | (cp >> 6));
                    decoded[1] = (unsigned char)(0x80u | (cp & 0x3Fu));
                    dl = 2u;
                } else if (cp <= 0xFFFFu) {
                    decoded[0] = (unsigned char)(0xE0u | (cp >> 12));
                    decoded[1] = (unsigned char)(0x80u | ((cp >> 6) & 0x3Fu));
                    decoded[2] = (unsigned char)(0x80u | (cp & 0x3Fu));
                    dl = 3u;
                } else {
                    decoded[0] = (unsigned char)(0xF0u | (cp >> 18));
                    decoded[1] = (unsigned char)(0x80u | ((cp >> 12) & 0x3Fu));
                    decoded[2] = (unsigned char)(0x80u | ((cp >> 6) & 0x3Fu));
                    decoded[3] = (unsigned char)(0x80u | (cp & 0x3Fu));
                    dl = 4u;
                }
            } else {
                return 0;
            }
        } else {
            decoded[0] = ch;
            dl = 1u;
        }
        if (n + dl > max_len) return 0;
        for (size_t i = 0u; i < dl; i++) {
            if (out && n < cap) out[n] = (char)decoded[i];
            n++;
        }
    }
    return 0;
}

static int j_scan_value(JsonCursor *c, int depth) {
    if (depth > MAX_JSON_DEPTH) return 0;
    j_skip(c);
    if (c->p >= c->end) return 0;
    char ch = *c->p;
    if (ch == '"') return j_parse_string(c, NULL, 0u, NULL, (size_t)-1);
    if (ch == '{') {
        c->p++;
        j_skip(c);
        if (c->p < c->end && *c->p == '}') { c->p++; return 1; }
        for (;;) {
            if (!j_parse_string(c, NULL, 0u, NULL, (size_t)-1)) return 0;
            if (!j_expect(c, ':')) return 0;
            if (!j_scan_value(c, depth + 1)) return 0;
            j_skip(c);
            if (c->p < c->end && *c->p == ',') { c->p++; continue; }
            if (c->p < c->end && *c->p == '}') { c->p++; return 1; }
            return 0;
        }
    }
    if (ch == '[') {
        c->p++;
        j_skip(c);
        if (c->p < c->end && *c->p == ']') { c->p++; return 1; }
        for (;;) {
            if (!j_scan_value(c, depth + 1)) return 0;
            j_skip(c);
            if (c->p < c->end && *c->p == ',') { c->p++; continue; }
            if (c->p < c->end && *c->p == ']') { c->p++; return 1; }
            return 0;
        }
    }
    if (c->end - c->p >= 4 && memcmp(c->p, "true", 4u) == 0) { c->p += 4; return 1; }
    if (c->end - c->p >= 5 && memcmp(c->p, "false", 5u) == 0) { c->p += 5; return 1; }
    if (c->end - c->p >= 4 && memcmp(c->p, "null", 4u) == 0) { c->p += 4; return 1; }
    const char *start = c->p;
    if (c->p < c->end && *c->p == '-') c->p++;
    if (c->p >= c->end) return 0;
    if (*c->p == '0') c->p++;
    else if (*c->p >= '1' && *c->p <= '9') {
        while (c->p < c->end && *c->p >= '0' && *c->p <= '9') c->p++;
    } else return 0;
    if (c->p < c->end && *c->p == '.') {
        c->p++;
        if (c->p >= c->end || *c->p < '0' || *c->p > '9') return 0;
        while (c->p < c->end && *c->p >= '0' && *c->p <= '9') c->p++;
    }
    if (c->p < c->end && (*c->p == 'e' || *c->p == 'E')) {
        c->p++;
        if (c->p < c->end && (*c->p == '+' || *c->p == '-')) c->p++;
        if (c->p >= c->end || *c->p < '0' || *c->p > '9') return 0;
        while (c->p < c->end && *c->p >= '0' && *c->p <= '9') c->p++;
    }
    return c->p > start;
}

static int j_capture_value(JsonCursor *c, const char **start, const char **end) {
    j_skip(c);
    *start = c->p;
    if (!j_scan_value(c, 0)) return 0;
    *end = c->p;
    return 1;
}

static int parse_string_span(const char *start, const char *end, char *out, size_t cap, size_t max_len) {
    JsonCursor c = { start, end };
    if (!j_parse_string(&c, out, cap, NULL, max_len)) return 0;
    return j_at_end(&c);
}

static int is_safe_id_str(const char *s) {
    size_t n = strlen(s);
    if (n == 0u || n > MAX_SMALL_STRING) return 0;
    for (size_t i = 0u; i < n; i++) {
        unsigned char b = (unsigned char)s[i];
        int ok = (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z') || (b >= '0' && b <= '9') || b == '.' || b == '_' || b == '-';
        if (!ok) return 0;
    }
    return 1;
}

static int is_previous_key_str(const char *s) {
    size_t n = strlen(s);
    if (n < 18u || n > MAX_SMALL_STRING || s[16] != '.') return 0;
    for (size_t i = 0u; i < 16u; i++) {
        char b = s[i];
        if (!((b >= '0' && b <= '9') || (b >= 'a' && b <= 'f'))) return 0;
    }
    if (s[17] < '1' || s[17] > '9') return 0;
    for (size_t i = 18u; i < n; i++) if (s[i] < '0' || s[i] > '9') return 0;
    return 1;
}

typedef struct RequestCheck {
    int ok;
    char id[80];
    char method[16];
    char error[128];
    const char *params_start;
    const char *params_end;
} RequestCheck;

static int validate_choose_params(const char *start, const char *end) {
    JsonCursor c = { start, end };
    if (!j_expect(&c, '{')) return 0;
    if (!j_expect(&c, '}')) return 0;
    return j_at_end(&c);
}

static int validate_links(const char *start, const char *end) {
    JsonCursor c = { start, end };
    if (!j_expect(&c, '[')) return 0;
    j_skip(&c);
    if (c.p < c.end && *c.p == ']') { c.p++; return j_at_end(&c); }
    size_t count = 0u;
    for (;;) {
        if (count >= MAX_LINKS) return 0;
        if (!j_parse_string(&c, NULL, 0u, NULL, MAX_SMALL_STRING)) return 0;
        count++;
        j_skip(&c);
        if (c.p < c.end && *c.p == ',') { c.p++; continue; }
        if (c.p < c.end && *c.p == ']') { c.p++; return j_at_end(&c); }
        return 0;
    }
}

static int validate_values(const char *start, const char *end) {
    JsonCursor c = { start, end };
    if (!j_expect(&c, '{')) return 0;
    unsigned seen = 0u;
    j_skip(&c);
    if (c.p < c.end && *c.p == '}') return 0;
    for (;;) {
        char key[32];
        if (!j_parse_string(&c, key, sizeof(key), NULL, 31u)) return 0;
        if (!j_expect(&c, ':')) return 0;
        const char *vs, *ve;
        if (!j_capture_value(&c, &vs, &ve)) return 0;
        if (strcmp(key, "kind") == 0) {
            if ((seen & 1u) || !parse_string_span(vs, ve, NULL, 0u, MAX_SMALL_STRING)) return 0;
            seen |= 1u;
        } else if (strcmp(key, "when") == 0) {
            if ((seen & 2u) || !parse_string_span(vs, ve, NULL, 0u, MAX_WHEN_BYTES)) return 0;
            seen |= 2u;
        } else if (strcmp(key, "state") == 0) {
            if ((seen & 4u) || !parse_string_span(vs, ve, NULL, 0u, MAX_SMALL_STRING)) return 0;
            seen |= 4u;
        } else if (strcmp(key, "body") == 0) {
            if ((seen & 8u) || !parse_string_span(vs, ve, NULL, 0u, MYLIFEOS_MAX_BODY_BYTES)) return 0;
            seen |= 8u;
        } else if (strcmp(key, "links") == 0) {
            if ((seen & 16u) || !validate_links(vs, ve)) return 0;
            seen |= 16u;
        } else {
            return 0;
        }
        j_skip(&c);
        if (c.p < c.end && *c.p == ',') { c.p++; continue; }
        if (c.p < c.end && *c.p == '}') { c.p++; break; }
        return 0;
    }
    return seen == 31u && j_at_end(&c);
}

static int validate_save_params(const char *start, const char *end) {
    JsonCursor c = { start, end };
    if (!j_expect(&c, '{')) return 0;
    int has_values = 0, has_previous = 0;
    const char *vs = NULL, *ve = NULL, *ps = NULL, *pe = NULL;
    j_skip(&c);
    if (c.p < c.end && *c.p == '}') return 0;
    for (;;) {
        char key[32];
        if (!j_parse_string(&c, key, sizeof(key), NULL, 31u)) return 0;
        if (!j_expect(&c, ':')) return 0;
        const char *s, *e;
        if (!j_capture_value(&c, &s, &e)) return 0;
        if (strcmp(key, "values") == 0) {
            if (has_values) return 0;
            has_values = 1; vs = s; ve = e;
        } else if (strcmp(key, "previous") == 0) {
            if (has_previous) return 0;
            has_previous = 1; ps = s; pe = e;
        } else {
            return 0;
        }
        j_skip(&c);
        if (c.p < c.end && *c.p == ',') { c.p++; continue; }
        if (c.p < c.end && *c.p == '}') { c.p++; break; }
        return 0;
    }
    if (!has_values || !has_previous || !j_at_end(&c)) return 0;
    if (!validate_values(vs, ve)) return 0;
    JsonCursor pc = { ps, pe };
    j_skip(&pc);
    if (pc.end - pc.p >= 4 && memcmp(pc.p, "null", 4u) == 0) {
        pc.p += 4;
        return j_at_end(&pc);
    }
    char key[80];
    if (!parse_string_span(ps, pe, key, sizeof(key), MAX_SMALL_STRING)) return 0;
    return is_previous_key_str(key);
}

#define MAX_RESUME_ITEMS 128u
#define MAX_RESUME_ITEM_FIELD_BYTES (16u * 1024u)

static int parse_bool_span(const char *start, const char *end) {
    JsonCursor c = { start, end };
    j_skip(&c);
    if (c.end - c.p >= 4 && memcmp(c.p, "true", 4u) == 0) c.p += 4;
    else if (c.end - c.p >= 5 && memcmp(c.p, "false", 5u) == 0) c.p += 5;
    else return 0;
    j_skip(&c);
    return c.p == c.end;
}

static int validate_source_key_span(const char *start, const char *end) {
    char buf[80];
    if (!parse_string_span(start, end, buf, sizeof(buf), MAX_SMALL_STRING)) return 0;
    if (buf[0] == '\0') return 1;
    return is_previous_key_str(buf);
}

static int validate_resume_item_c(const char *start, const char *end) {
    JsonCursor c = { start, end };
    if (!j_expect(&c, '{')) return 0;
    unsigned seen = 0u;
    j_skip(&c);
    if (c.p < c.end && *c.p == '}') return 0;
    for (;;) {
        char key[32];
        if (!j_parse_string(&c, key, sizeof(key), NULL, 31u)) return 0;
        if (!j_expect(&c, ':')) return 0;
        const char *vs, *ve;
        if (!j_capture_value(&c, &vs, &ve)) return 0;
        if (strcmp(key, "requirement") == 0) {
            if ((seen & 1u) || !parse_string_span(vs, ve, NULL, 0u, MAX_WHEN_BYTES)) return 0;
            seen |= 1u;
        } else if (strcmp(key, "text") == 0) {
            if ((seen & 2u) || !parse_string_span(vs, ve, NULL, 0u, MAX_RESUME_ITEM_FIELD_BYTES)) return 0;
            seen |= 2u;
        } else if (strcmp(key, "note") == 0) {
            if ((seen & 4u) || !parse_string_span(vs, ve, NULL, 0u, MAX_RESUME_ITEM_FIELD_BYTES)) return 0;
            seen |= 4u;
        } else if (strcmp(key, "confirmed") == 0) {
            if ((seen & 8u) || !parse_bool_span(vs, ve)) return 0;
            seen |= 8u;
        } else if (strcmp(key, "links") == 0) {
            if ((seen & 16u) || !validate_links(vs, ve)) return 0;
            seen |= 16u;
        } else {
            return 0;
        }
        j_skip(&c);
        if (c.p < c.end && *c.p == ',') { c.p++; continue; }
        if (c.p < c.end && *c.p == '}') { c.p++; break; }
        return 0;
    }
    return seen == 31u && j_at_end(&c);
}

static int validate_resume_items_c(const char *start, const char *end) {
    JsonCursor c = { start, end };
    if (!j_expect(&c, '[')) return 0;
    j_skip(&c);
    if (c.p < c.end && *c.p == ']') { c.p++; return j_at_end(&c); }
    size_t count = 0u;
    for (;;) {
        if (count >= MAX_RESUME_ITEMS) return 0;
        const char *vs, *ve;
        if (!j_capture_value(&c, &vs, &ve)) return 0;
        if (!validate_resume_item_c(vs, ve)) return 0;
        count++;
        j_skip(&c);
        if (c.p < c.end && *c.p == ',') { c.p++; continue; }
        if (c.p < c.end && *c.p == ']') { c.p++; return j_at_end(&c); }
        return 0;
    }
}

static int validate_resume_draft_c(const char *start, const char *end) {
    JsonCursor c = { start, end };
    if (!j_expect(&c, '{')) return 0;
    unsigned seen = 0u;
    j_skip(&c);
    if (c.p < c.end && *c.p == '}') return 0;
    for (;;) {
        char key[32];
        if (!j_parse_string(&c, key, sizeof(key), NULL, 31u)) return 0;
        if (!j_expect(&c, ':')) return 0;
        const char *vs, *ve;
        if (!j_capture_value(&c, &vs, &ve)) return 0;
        if (strcmp(key, "title") == 0) {
            if ((seen & 1u) || !parse_string_span(vs, ve, NULL, 0u, MAX_WHEN_BYTES)) return 0;
            seen |= 1u;
        } else if (strcmp(key, "target_title") == 0) {
            if ((seen & 2u) || !parse_string_span(vs, ve, NULL, 0u, MAX_WHEN_BYTES)) return 0;
            seen |= 2u;
        } else if (strcmp(key, "source_key") == 0) {
            if ((seen & 4u) || !validate_source_key_span(vs, ve)) return 0;
            seen |= 4u;
        } else if (strcmp(key, "items") == 0) {
            if ((seen & 8u) || !validate_resume_items_c(vs, ve)) return 0;
            seen |= 8u;
        } else {
            return 0;
        }
        j_skip(&c);
        if (c.p < c.end && *c.p == ',') { c.p++; continue; }
        if (c.p < c.end && *c.p == '}') { c.p++; break; }
        return 0;
    }
    return seen == 15u && j_at_end(&c);
}

static int validate_resume_preview_params(const char *start, const char *end) {
    JsonCursor c = { start, end };
    if (!j_expect(&c, '{')) return 0;
    j_skip(&c);
    if (c.p < c.end && *c.p == '}') return 0;
    char key[32];
    if (!j_parse_string(&c, key, sizeof(key), NULL, 31u)) return 0;
    if (!j_expect(&c, ':')) return 0;
    const char *vs, *ve;
    if (!j_capture_value(&c, &vs, &ve)) return 0;
    if (strcmp(key, "draft") != 0 || !validate_resume_draft_c(vs, ve)) return 0;
    j_skip(&c);
    if (!j_expect(&c, '}')) return 0;
    return j_at_end(&c);
}

static int validate_export_resume_params(const char *start, const char *end) {
    JsonCursor c = { start, end };
    if (!j_expect(&c, '{')) return 0;
    unsigned seen = 0u;
    j_skip(&c);
    if (c.p < c.end && *c.p == '}') return 0;
    for (;;) {
        char key[32];
        if (!j_parse_string(&c, key, sizeof(key), NULL, 31u)) return 0;
        if (!j_expect(&c, ':')) return 0;
        const char *vs, *ve;
        if (!j_capture_value(&c, &vs, &ve)) return 0;
        if (strcmp(key, "draft") == 0) {
            if ((seen & 1u) || !validate_resume_draft_c(vs, ve)) return 0;
            seen |= 1u;
        } else if (strcmp(key, "expected_text") == 0) {
            if ((seen & 2u) || !parse_string_span(vs, ve, NULL, 0u, MYLIFEOS_MAX_BODY_BYTES)) return 0;
            seen |= 2u;
        } else if (strcmp(key, "confirmed") == 0) {
            if ((seen & 4u) || !parse_bool_span(vs, ve)) return 0;
            seen |= 4u;
        } else {
            return 0;
        }
        j_skip(&c);
        if (c.p < c.end && *c.p == ',') { c.p++; continue; }
        if (c.p < c.end && *c.p == '}') { c.p++; break; }
        return 0;
    }
    return seen == 7u && j_at_end(&c);
}

#define MAX_PLAN_ITEMS 64u
#define MAX_PLAN_BODY_C (64u * 1024u)

static int is_uid16_hex_str(const char *s) {
    if (strlen(s) != 16u) return 0;
    for (size_t i = 0u; i < 16u; i++) {
        char b = s[i];
        if (!((b >= '0' && b <= '9') || (b >= 'a' && b <= 'f'))) return 0;
    }
    return 1;
}

static int validate_plan_item_c(const char *start, const char *end) {
    JsonCursor c = { start, end };
    if (!j_expect(&c, '{')) return 0;
    unsigned seen = 0u;
    j_skip(&c);
    if (c.p < c.end && *c.p == '}') return 0;
    for (;;) {
        char key[32];
        if (!j_parse_string(&c, key, sizeof(key), NULL, 31u)) return 0;
        if (!j_expect(&c, ':')) return 0;
        const char *vs, *ve;
        if (!j_capture_value(&c, &vs, &ve)) return 0;
        if (strcmp(key, "item_id") == 0) {
            char idbuf[80];
            if ((seen & 1u) || !parse_string_span(vs, ve, idbuf, sizeof(idbuf), MAX_SMALL_STRING) || !is_safe_id_str(idbuf)) return 0;
            seen |= 1u;
        } else if (strcmp(key, "uid") == 0) {
            char ubuf[24];
            if ((seen & 2u) || !parse_string_span(vs, ve, ubuf, sizeof(ubuf), 16u) || !is_uid16_hex_str(ubuf)) return 0;
            seen |= 2u;
        } else if (strcmp(key, "kind") == 0) {
            if ((seen & 4u) || !parse_string_span(vs, ve, NULL, 0u, MAX_SMALL_STRING)) return 0;
            seen |= 4u;
        } else if (strcmp(key, "when") == 0) {
            if ((seen & 8u) || !parse_string_span(vs, ve, NULL, 0u, MAX_WHEN_BYTES)) return 0;
            seen |= 8u;
        } else if (strcmp(key, "state") == 0) {
            if ((seen & 16u) || !parse_string_span(vs, ve, NULL, 0u, MAX_SMALL_STRING)) return 0;
            seen |= 16u;
        } else if (strcmp(key, "body") == 0) {
            if ((seen & 32u) || !parse_string_span(vs, ve, NULL, 0u, MAX_PLAN_BODY_C)) return 0;
            seen |= 32u;
        } else if (strcmp(key, "links") == 0) {
            if ((seen & 64u) || !validate_links(vs, ve)) return 0;
            seen |= 64u;
        } else {
            return 0;
        }
        j_skip(&c);
        if (c.p < c.end && *c.p == ',') { c.p++; continue; }
        if (c.p < c.end && *c.p == '}') { c.p++; break; }
        return 0;
    }
    return seen == 127u && j_at_end(&c);
}

static int validate_plan_items_c(const char *start, const char *end) {
    JsonCursor c = { start, end };
    if (!j_expect(&c, '[')) return 0;
    j_skip(&c);
    if (c.p < c.end && *c.p == ']') return 0;
    size_t count = 0u;
    for (;;) {
        if (count >= MAX_PLAN_ITEMS) return 0;
        const char *vs, *ve;
        if (!j_capture_value(&c, &vs, &ve)) return 0;
        if (!validate_plan_item_c(vs, ve)) return 0;
        count++;
        j_skip(&c);
        if (c.p < c.end && *c.p == ',') { c.p++; continue; }
        if (c.p < c.end && *c.p == ']') { c.p++; break; }
        return 0;
    }
    return count >= 1u && j_at_end(&c);
}

static int validate_plan_save_params(const char *start, const char *end) {
    JsonCursor c = { start, end };
    if (!j_expect(&c, '{')) return 0;
    unsigned seen = 0u;
    j_skip(&c);
    if (c.p < c.end && *c.p == '}') return 0;
    for (;;) {
        char key[32];
        if (!j_parse_string(&c, key, sizeof(key), NULL, 31u)) return 0;
        if (!j_expect(&c, ':')) return 0;
        const char *vs, *ve;
        if (!j_capture_value(&c, &vs, &ve)) return 0;
        if (strcmp(key, "batch_id") == 0) {
            char bbuf[80];
            if ((seen & 1u) || !parse_string_span(vs, ve, bbuf, sizeof(bbuf), MAX_SMALL_STRING) || !is_safe_id_str(bbuf)) return 0;
            seen |= 1u;
        } else if (strcmp(key, "confirmed") == 0) {
            if ((seen & 2u) || !parse_bool_span(vs, ve)) return 0;
            seen |= 2u;
        } else if (strcmp(key, "items") == 0) {
            if ((seen & 4u) || !validate_plan_items_c(vs, ve)) return 0;
            seen |= 4u;
        } else {
            return 0;
        }
        j_skip(&c);
        if (c.p < c.end && *c.p == ',') { c.p++; continue; }
        if (c.p < c.end && *c.p == '}') { c.p++; break; }
        return 0;
    }
    return seen == 7u && j_at_end(&c);
}

static int parse_null_span(const char *start, const char *end) {
    JsonCursor c = { start, end };
    j_skip(&c);
    if (c.end - c.p >= 4 && memcmp(c.p, "null", 4u) == 0) c.p += 4;
    else return 0;
    j_skip(&c);
    return c.p == c.end;
}

static int validate_ai_config_params(const char *start, const char *end) {
    JsonCursor c = { start, end };
    if (!j_expect(&c, '{')) return 0;
    if (!j_expect(&c, '}')) return 0;
    return j_at_end(&c);
}

static int validate_ai_configure_params(const char *start, const char *end) {
    JsonCursor c = { start, end };
    if (!j_expect(&c, '{')) return 0;
    unsigned seen = 0u;
    j_skip(&c);
    if (c.p < c.end && *c.p == '}') return 0;
    for (;;) {
        char key[32];
        if (!j_parse_string(&c, key, sizeof(key), NULL, 31u)) return 0;
        if (!j_expect(&c, ':')) return 0;
        const char *vs, *ve;
        if (!j_capture_value(&c, &vs, &ve)) return 0;
        if (strcmp(key, "baseUrl") == 0) {
            if ((seen & 1u) || !parse_string_span(vs, ve, NULL, 0u, MYLIFEOS_AI_MAX_BASE_URL)) return 0;
            seen |= 1u;
        } else if (strcmp(key, "model") == 0) {
            if ((seen & 2u) || !parse_string_span(vs, ve, NULL, 0u, MYLIFEOS_AI_MAX_MODEL)) return 0;
            seen |= 2u;
        } else if (strcmp(key, "apiKey") == 0) {
            if ((seen & 4u) || !(parse_null_span(vs, ve) || parse_string_span(vs, ve, NULL, 0u, MYLIFEOS_AI_MAX_API_KEY))) return 0;
            seen |= 4u;
        } else {
            return 0;
        }
        j_skip(&c);
        if (c.p < c.end && *c.p == ',') { c.p++; continue; }
        if (c.p < c.end && *c.p == '}') { c.p++; break; }
        return 0;
    }
    return seen == 7u && j_at_end(&c);
}

static int validate_ai_chat_params(const char *start, const char *end) {
    JsonCursor c = { start, end };
    if (!j_expect(&c, '{')) return 0;
    unsigned seen = 0u;
    j_skip(&c);
    if (c.p < c.end && *c.p == '}') return 0;
    for (;;) {
        char key[32];
        if (!j_parse_string(&c, key, sizeof(key), NULL, 31u)) return 0;
        if (!j_expect(&c, ':')) return 0;
        const char *vs, *ve;
        if (!j_capture_value(&c, &vs, &ve)) return 0;
        if (strcmp(key, "baseUrl") == 0) {
            if ((seen & 1u) || !parse_string_span(vs, ve, NULL, 0u, MYLIFEOS_AI_MAX_BASE_URL)) return 0;
            seen |= 1u;
        } else if (strcmp(key, "model") == 0) {
            if ((seen & 2u) || !parse_string_span(vs, ve, NULL, 0u, MYLIFEOS_AI_MAX_MODEL)) return 0;
            seen |= 2u;
        } else if (strcmp(key, "prompt") == 0) {
            if ((seen & 4u) || !parse_string_span(vs, ve, NULL, 0u, MYLIFEOS_AI_MAX_PROMPT_BYTES)) return 0;
            seen |= 4u;
        } else if (strcmp(key, "confirmed") == 0) {
            if ((seen & 8u) || !parse_bool_span(vs, ve)) return 0;
            seen |= 8u;
        } else {
            return 0;
        }
        j_skip(&c);
        if (c.p < c.end && *c.p == ',') { c.p++; continue; }
        if (c.p < c.end && *c.p == '}') { c.p++; break; }
        return 0;
    }
    return seen == 15u && j_at_end(&c);
}

static int validate_ai_cancel_params(const char *start, const char *end) {
    JsonCursor c = { start, end };
    if (!j_expect(&c, '{')) return 0;
    j_skip(&c);
    if (c.p < c.end && *c.p == '}') return 0;
    char key[32];
    if (!j_parse_string(&c, key, sizeof(key), NULL, 31u)) return 0;
    if (strcmp(key, "requestId") != 0) return 0;
    if (!j_expect(&c, ':')) return 0;
    const char *vs, *ve;
    if (!j_capture_value(&c, &vs, &ve)) return 0;
    char request_id[80];
    if (!parse_string_span(vs, ve, request_id, sizeof(request_id), MAX_SMALL_STRING) || !is_safe_id_str(request_id)) return 0;
    j_skip(&c);
    if (!j_expect(&c, '}')) return 0;
    return j_at_end(&c);
}

static void validate_request(const char *json, size_t len, RequestCheck *out) {
    memset(out, 0, sizeof(*out));
    if (len > MYLIFEOS_MAX_REQUEST_BYTES) {
        snprintf(out->error, sizeof(out->error), "请求内容过长。");
        return;
    }
    JsonCursor c = { json, json + len };
    if (!j_expect(&c, '{')) {
        snprintf(out->error, sizeof(out->error), "请求格式无效。");
        return;
    }
    int has_id = 0, has_method = 0, has_params = 0, id_valid = 0;
    char id[80] = "";
    char method[16] = "";
    const char *params_start = NULL, *params_end = NULL;
    j_skip(&c);
    if (c.p < c.end && *c.p == '}') {
        snprintf(out->error, sizeof(out->error), "请求格式无效。");
        return;
    }
    for (;;) {
        char key[32];
        if (!j_parse_string(&c, key, sizeof(key), NULL, 31u)) {
            snprintf(out->error, sizeof(out->error), "请求格式无效。");
            return;
        }
        if (!j_expect(&c, ':')) {
            snprintf(out->error, sizeof(out->error), "请求格式无效。");
            return;
        }
        const char *vs, *ve;
        if (!j_capture_value(&c, &vs, &ve)) {
            snprintf(out->error, sizeof(out->error), "请求格式无效。");
            return;
        }
        if (strcmp(key, "id") == 0) {
            if (has_id) { snprintf(out->error, sizeof(out->error), "请求格式无效。"); return; }
            has_id = 1;
            if (parse_string_span(vs, ve, id, sizeof(id), MAX_SMALL_STRING) && is_safe_id_str(id)) {
                id_valid = 1;
                strncpy(out->id, id, sizeof(out->id) - 1u);
                out->id[sizeof(out->id) - 1u] = '\0';
            }
        } else if (strcmp(key, "method") == 0) {
            if (has_method) { snprintf(out->error, sizeof(out->error), "请求格式无效。"); return; }
            has_method = 1;
            if (!parse_string_span(vs, ve, method, sizeof(method), 15u)) method[0] = '\0';
        } else if (strcmp(key, "params") == 0) {
            if (has_params) { snprintf(out->error, sizeof(out->error), "请求格式无效。"); return; }
            has_params = 1;
            params_start = vs; params_end = ve;
        } else {
            snprintf(out->error, sizeof(out->error), "请求格式无效。");
            return;
        }
        j_skip(&c);
        if (c.p < c.end && *c.p == ',') { c.p++; continue; }
        if (c.p < c.end && *c.p == '}') { c.p++; break; }
        snprintf(out->error, sizeof(out->error), "请求格式无效。");
        return;
    }
    if (!j_at_end(&c) || !has_id || !has_method || !has_params) {
        snprintf(out->error, sizeof(out->error), "请求格式无效。");
        return;
    }
    if (!id_valid) {
        snprintf(out->error, sizeof(out->error), "请求编号无效。");
        return;
    }
    strncpy(out->id, id, sizeof(out->id) - 1u);
    out->id[sizeof(out->id) - 1u] = '\0';
    int m_kind = 0;
    if (strcmp(method, "choose") == 0) m_kind = 1;
    else if (strcmp(method, "save") == 0) m_kind = 2;
    else if (strcmp(method, "resume_preview") == 0) m_kind = 3;
    else if (strcmp(method, "export_resume") == 0) m_kind = 4;
    else if (strcmp(method, "ai_config") == 0) m_kind = 5;
    else if (strcmp(method, "ai_configure") == 0) m_kind = 6;
    else if (strcmp(method, "ai_chat") == 0) m_kind = 7;
    else if (strcmp(method, "ai_cancel") == 0) m_kind = 8;
    else if (strcmp(method, "plan_save") == 0) m_kind = 9;
    else if (strcmp(method, "refresh") == 0) m_kind = 10;
    if (m_kind == 0) {
        snprintf(out->error, sizeof(out->error), "未知方法。");
        return;
    }
    strncpy(out->method, method, sizeof(out->method) - 1u);
    out->method[sizeof(out->method) - 1u] = '\0';
    out->params_start = params_start;
    out->params_end = params_end;
    int params_ok = 0;
    if (m_kind == 1) params_ok = validate_choose_params(params_start, params_end);
    else if (m_kind == 2) params_ok = validate_save_params(params_start, params_end);
    else if (m_kind == 3) params_ok = validate_resume_preview_params(params_start, params_end);
    else if (m_kind == 4) params_ok = validate_export_resume_params(params_start, params_end);
    else if (m_kind == 5) params_ok = validate_ai_config_params(params_start, params_end);
    else if (m_kind == 6) params_ok = validate_ai_configure_params(params_start, params_end);
    else if (m_kind == 7) params_ok = validate_ai_chat_params(params_start, params_end);
    else if (m_kind == 8) params_ok = validate_ai_cancel_params(params_start, params_end);
    else if (m_kind == 9) params_ok = validate_plan_save_params(params_start, params_end);
    else params_ok = validate_choose_params(params_start, params_end);
    if (!params_ok) {
        snprintf(out->error, sizeof(out->error), "请求参数无效。");
        return;
    }
    out->ok = 1;
}

static void safe_id_from_json(const char *json, size_t len, char *out, size_t cap) {
    RequestCheck check;
    validate_request(json, len, &check);
    if (check.id[0]) {
        strncpy(out, check.id, cap - 1u);
        out[cap - 1u] = '\0';
    } else {
        out[0] = '\0';
    }
}

static int post_web_message_utf8(const uint8_t *ptr, size_t len) {
    if (!g_webview || GetCurrentThreadId() != g_ui_thread_id) return -1;
    if (len > 0u && !ptr) return -2;
    wchar_t *wide = utf8_to_utf16(ptr, len, NULL);
    if (!wide) return -3;
    HRESULT hr = ICoreWebView2_PostWebMessageAsString(g_webview, wide);
    free(wide);
    return SUCCEEDED(hr) ? 0 : -4;
}

static int ai_emit_web_message(const char *json, size_t len) {
    return post_web_message_utf8((const uint8_t *)json, len);
}

static int post_fallback(const char *id, const char *error_utf8) {
    char payload[1024];
    _snprintf(payload, sizeof(payload), "{\"id\":\"%s\",\"ok\":false,\"error\":\"%s\"}", id ? id : "", error_utf8);
    payload[sizeof(payload) - 1u] = '\0';
    return post_web_message_utf8((const uint8_t *)payload, strlen(payload));
}

typedef struct JsonField {
    const char *start;
    const char *end;
    int found;
} JsonField;

static int extract_fields(const char *start, const char *end, const char *const *names, size_t count, JsonField *out) {
    memset(out, 0, count * sizeof(*out));
    JsonCursor c = { start, end };
    if (!j_expect(&c, '{')) return 0;
    j_skip(&c);
    if (c.p < c.end && *c.p == '}') {
        c.p++;
        return j_at_end(&c);
    }
    for (;;) {
        char key[32];
        if (!j_parse_string(&c, key, sizeof(key), NULL, 31u)) return 0;
        if (!j_expect(&c, ':')) return 0;
        const char *vs, *ve;
        if (!j_capture_value(&c, &vs, &ve)) return 0;
        size_t index = count;
        for (size_t i = 0u; i < count; i++) {
            if (strcmp(key, names[i]) == 0) {
                index = i;
                break;
            }
        }
        if (index == count || out[index].found) return 0;
        out[index].start = vs;
        out[index].end = ve;
        out[index].found = 1;
        j_skip(&c);
        if (c.p < c.end && *c.p == ',') { c.p++; continue; }
        if (c.p < c.end && *c.p == '}') { c.p++; break; }
        return 0;
    }
    return j_at_end(&c);
}

static int json_escape_append(char *out, size_t cap, size_t *pos, const char *text) {
    static const char hex[] = "0123456789abcdef";
    for (const unsigned char *p = (const unsigned char *)text; *p; p++) {
        unsigned char ch = *p;
        char tmp[8];
        size_t n = 0u;
        if (ch == '"' || ch == '\\') { tmp[0] = '\\'; tmp[1] = (char)ch; n = 2u; }
        else if (ch == '\b') { tmp[0] = '\\'; tmp[1] = 'b'; n = 2u; }
        else if (ch == '\f') { tmp[0] = '\\'; tmp[1] = 'f'; n = 2u; }
        else if (ch == '\n') { tmp[0] = '\\'; tmp[1] = 'n'; n = 2u; }
        else if (ch == '\r') { tmp[0] = '\\'; tmp[1] = 'r'; n = 2u; }
        else if (ch == '\t') { tmp[0] = '\\'; tmp[1] = 't'; n = 2u; }
        else if (ch < 0x20u) {
            tmp[0] = '\\'; tmp[1] = 'u'; tmp[2] = '0'; tmp[3] = '0';
            tmp[4] = hex[ch >> 4]; tmp[5] = hex[ch & 0x0Fu];
            n = 6u;
        } else {
            tmp[0] = (char)ch;
            n = 1u;
        }
        if (*pos + n >= cap) return 0;
        memcpy(out + *pos, tmp, n);
        *pos += n;
    }
    out[*pos] = '\0';
    return 1;
}

static int post_ai_config(const char *id, const AiConfigView *cfg) {
    char payload[8192];
    size_t pos = 0u;
    int n = snprintf(payload, sizeof(payload), "{\"id\":\"%s\",\"ok\":true,\"data\":{\"baseUrl\":\"", id);
    if (n < 0 || (size_t)n >= sizeof(payload)) return -1;
    pos = (size_t)n;
    if (!json_escape_append(payload, sizeof(payload), &pos, cfg->baseUrl)) return -1;
    n = snprintf(payload + pos, sizeof(payload) - pos, "\",\"model\":\"");
    if (n < 0 || (size_t)n >= sizeof(payload) - pos) return -1;
    pos += (size_t)n;
    if (!json_escape_append(payload, sizeof(payload), &pos, cfg->model)) return -1;
    n = snprintf(payload + pos, sizeof(payload) - pos, "\",\"hasKey\":%s}}", cfg->hasKey ? "true" : "false");
    if (n < 0 || (size_t)n >= sizeof(payload) - pos) return -1;
    pos += (size_t)n;
    return post_web_message_utf8((const uint8_t *)payload, pos);
}

static void handle_ai_request(const RequestCheck *check) {
    if (strcmp(check->method, "ai_config") == 0) {
        AiConfigView cfg;
        char error[256];
        if (mylifeos_ai_get_config(&cfg, error, sizeof(error)) != 0) {
            post_fallback(check->id, error);
            return;
        }
        post_ai_config(check->id, &cfg);
        return;
    }
    if (strcmp(check->method, "ai_configure") == 0) {
        static const char *const names[3] = { "baseUrl", "model", "apiKey" };
        JsonField fields[3];
        if (!extract_fields(check->params_start, check->params_end, names, 3u, fields)) {
            post_fallback(check->id, "请求参数无效。");
            return;
        }
        char baseUrl[MYLIFEOS_AI_MAX_BASE_URL + 1u];
        char model[MYLIFEOS_AI_MAX_MODEL + 1u];
        char apiKey[MYLIFEOS_AI_MAX_API_KEY + 1u];
        if (!parse_string_span(fields[0].start, fields[0].end, baseUrl, sizeof(baseUrl), MYLIFEOS_AI_MAX_BASE_URL) ||
            !parse_string_span(fields[1].start, fields[1].end, model, sizeof(model), MYLIFEOS_AI_MAX_MODEL)) {
            post_fallback(check->id, "请求参数无效。");
            return;
        }
        int keyNull = parse_null_span(fields[2].start, fields[2].end);
        apiKey[0] = '\0';
        if (!keyNull && !parse_string_span(fields[2].start, fields[2].end, apiKey, sizeof(apiKey), MYLIFEOS_AI_MAX_API_KEY)) {
            post_fallback(check->id, "请求参数无效。");
            return;
        }
        AiConfigView cfg;
        char error[256];
        if (mylifeos_ai_configure(baseUrl, model, apiKey, keyNull, &cfg, error, sizeof(error)) != 0) {
            SecureZeroMemory(apiKey, sizeof(apiKey));
            post_fallback(check->id, error);
            return;
        }
        SecureZeroMemory(apiKey, sizeof(apiKey));
        post_ai_config(check->id, &cfg);
        return;
    }
    if (strcmp(check->method, "ai_chat") == 0) {
        static const char *const names[4] = { "baseUrl", "model", "prompt", "confirmed" };
        JsonField fields[4];
        if (!extract_fields(check->params_start, check->params_end, names, 4u, fields)) {
            post_fallback(check->id, "请求参数无效。");
            return;
        }
        char baseUrl[MYLIFEOS_AI_MAX_BASE_URL + 1u];
        char model[MYLIFEOS_AI_MAX_MODEL + 1u];
        char prompt[MYLIFEOS_AI_MAX_PROMPT_BYTES + 1u];
        if (!parse_string_span(fields[0].start, fields[0].end, baseUrl, sizeof(baseUrl), MYLIFEOS_AI_MAX_BASE_URL) ||
            !parse_string_span(fields[1].start, fields[1].end, model, sizeof(model), MYLIFEOS_AI_MAX_MODEL) ||
            !parse_string_span(fields[2].start, fields[2].end, prompt, sizeof(prompt), MYLIFEOS_AI_MAX_PROMPT_BYTES)) {
            SecureZeroMemory(prompt, sizeof(prompt));
            post_fallback(check->id, "请求参数无效。");
            return;
        }
        JsonCursor bc = { fields[3].start, fields[3].end };
        j_skip(&bc);
        int confirmed = (bc.end - bc.p >= 4 && memcmp(bc.p, "true", 4u) == 0);
        if (!confirmed) {
            SecureZeroMemory(prompt, sizeof(prompt));
            post_fallback(check->id, "请先确认后再发送。");
            return;
        }
        char error[256];
        int32_t chat_rc = mylifeos_ai_chat(check->id, baseUrl, model, prompt, error, sizeof(error));
        SecureZeroMemory(prompt, sizeof(prompt));
        if (chat_rc != 0) {
            post_fallback(check->id, error);
            return;
        }
        return;
    }
    if (strcmp(check->method, "ai_cancel") == 0) {
        static const char *const names[1] = { "requestId" };
        JsonField fields[1];
        if (!extract_fields(check->params_start, check->params_end, names, 1u, fields)) {
            post_fallback(check->id, "请求参数无效。");
            return;
        }
        char request_id[80];
        if (!parse_string_span(fields[0].start, fields[0].end, request_id, sizeof(request_id), MAX_SMALL_STRING) ||
            !is_safe_id_str(request_id)) {
            post_fallback(check->id, "请求参数无效。");
            return;
        }
        mylifeos_ai_cancel(request_id);
        char payload[160];
        int n = snprintf(payload, sizeof(payload), "{\"id\":\"%s\",\"ok\":true,\"data\":true}", check->id);
        if (n > 0 && (size_t)n < sizeof(payload)) {
            post_web_message_utf8((const uint8_t *)payload, (size_t)n);
        }
        return;
    }
    post_fallback(check->id, "未知方法。");
}

__declspec(dllexport) int32_t mylifeos_host_respond(const uint8_t *ptr, size_t len) {
    if (!g_in_handler || g_request_responded) return -5;
    int rc = post_web_message_utf8(ptr, len);
    if (rc == 0) g_request_responded = 1;
    return rc;
}

static int load_core(void) {
    DWORD attrs = GetFileAttributesW(g_core_path);
    if (attrs == INVALID_FILE_ATTRIBUTES || (attrs & FILE_ATTRIBUTE_DIRECTORY) != 0) {
        set_failure_w(L"缺少核心组件：请确认 webview_core.dll 与程序位于同一目录，然后重新启动。");
        return -1;
    }
    g_core = LoadLibraryExW(g_core_path, NULL, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (!g_core) {
        DWORD err = GetLastError();
        wchar_t msg[1024];
        _snwprintf(msg, sizeof(msg) / sizeof(msg[0]), L"无法加载核心组件（错误码 %lu）：请确认 webview_core.dll 与程序位于同一目录且文件完整，然后重新启动。", (unsigned long)err);
        msg[(sizeof(msg) / sizeof(msg[0])) - 1u] = L'\0';
        set_failure_w(msg);
        return -2;
    }
    g_handle_request = (handle_request_fn)GetProcAddress(g_core, "mylifeos_handle_request");
    g_last_trap_code = (last_trap_code_fn)GetProcAddress(g_core, "mylifeos_last_trap_code");
    g_last_trap_msg = (last_trap_msg_fn)GetProcAddress(g_core, "mylifeos_last_trap_msg");
    if (!g_handle_request || !g_last_trap_code || !g_last_trap_msg) {
        set_failure_w(L"核心组件缺少必要入口：请重新构建或替换 webview_core.dll，然后重新启动。");
        return -3;
    }
    return 0;
}

static void show_fatal_w(const wchar_t *message) {
    if (g_failure_shown) return;
    g_failure_shown = 1;
    MessageBoxW(g_hwnd, message, L"MyLifeOS 启动失败", MB_OK | MB_ICONERROR);
}

static void fail_init_w(const wchar_t *message) {
    if (g_failure_w[0]) return;
    set_failure_w(message);
    if (g_hwnd) PostMessageW(g_hwnd, WM_APP_INIT_FAILED, 0, 0);
}

static void cleanup_webview(void) {
    if (g_controller) {
        ICoreWebView2Controller_Close(g_controller);
        ICoreWebView2Controller_Release(g_controller);
        g_controller = NULL;
    }
    if (g_webview3) {
        ICoreWebView2_3_Release(g_webview3);
        g_webview3 = NULL;
    }
    if (g_webview) {
        ICoreWebView2_Release(g_webview);
        g_webview = NULL;
    }
    if (g_ctrl_handler) {
        ICoreWebView2CreateCoreWebView2ControllerCompletedHandler_Release(g_ctrl_handler);
        g_ctrl_handler = NULL;
    }
    if (g_env_handler) {
        ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler_Release(g_env_handler);
        g_env_handler = NULL;
    }
}

__declspec(dllexport) int64_t mylifeos_host_choose_folder(uint8_t *out, size_t out_len) {
    if (!out || out_len == 0u) return -1;
    if (GetCurrentThreadId() != g_ui_thread_id) return -1;
    IFileOpenDialog *dialog = NULL;
    HRESULT hr = CoCreateInstance(&CLSID_FileOpenDialog, NULL, CLSCTX_INPROC_SERVER, &IID_IFileOpenDialog, (void **)&dialog);
    if (FAILED(hr) || !dialog) return -1;
    DWORD options = 0u;
    if (SUCCEEDED(IFileOpenDialog_GetOptions(dialog, &options))) {
        IFileOpenDialog_SetOptions(dialog, options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_NOCHANGEDIR);
    }
    IFileOpenDialog_SetTitle(dialog, L"选择档案文件夹");
    hr = IFileOpenDialog_Show(dialog, g_hwnd);
    if (hr == HRESULT_FROM_WIN32(ERROR_CANCELLED) || hr == E_ABORT) {
        IFileOpenDialog_Release(dialog);
        return 0;
    }
    if (FAILED(hr)) {
        IFileOpenDialog_Release(dialog);
        return -1;
    }
    IShellItem *item = NULL;
    hr = IFileOpenDialog_GetResult(dialog, &item);
    if (FAILED(hr) || !item) {
        IFileOpenDialog_Release(dialog);
        return -1;
    }
    PWSTR path = NULL;
    hr = IShellItem_GetDisplayName(item, SIGDN_FILESYSPATH, &path);
    IShellItem_Release(item);
    IFileOpenDialog_Release(dialog);
    if (FAILED(hr) || !path) return -1;
    size_t utf8_len = 0u;
    char *utf8 = utf16_to_utf8(path, &utf8_len);
    CoTaskMemFree(path);
    if (!utf8 || utf8_len == 0u || utf8_len > out_len) {
        free(utf8);
        return -2;
    }
    memcpy(out, utf8, utf8_len);
    free(utf8);
    return (int64_t)utf8_len;
}

__declspec(dllexport) int64_t mylifeos_host_save_file(const uint8_t *suggest, size_t suggest_len, uint8_t *out, size_t out_len) {
    if (!out || out_len == 0u) return -1;
    if (GetCurrentThreadId() != g_ui_thread_id) return -1;
    if (!suggest || suggest_len == 0u || suggest_len > 1024u || memchr(suggest, 0, suggest_len) != NULL) return -1;
    wchar_t *wname = utf8_to_utf16(suggest, suggest_len, NULL);
    if (!wname) return -1;
    IFileSaveDialog *dialog = NULL;
    HRESULT hr = CoCreateInstance(&CLSID_FileSaveDialog, NULL, CLSCTX_INPROC_SERVER, &IID_IFileSaveDialog, (void **)&dialog);
    if (FAILED(hr) || !dialog) {
        free(wname);
        return -1;
    }
    DWORD options = 0u;
    if (SUCCEEDED(IFileSaveDialog_GetOptions(dialog, &options))) {
        IFileSaveDialog_SetOptions(dialog, options | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_NOCHANGEDIR | FOS_OVERWRITEPROMPT);
    }
    IFileSaveDialog_SetTitle(dialog, L"导出简历（本地 UTF-8 文件）");
    IFileSaveDialog_SetFileName(dialog, wname);
    IFileSaveDialog_SetDefaultExtension(dialog, L"md");
    const COMDLG_FILTERSPEC filters[2] = {
        { L"Markdown / 文本 (*.md)", L"*.md" },
        { L"纯文本 (*.txt)", L"*.txt" },
    };
    IFileSaveDialog_SetFileTypes(dialog, 2u, filters);
    IFileSaveDialog_SetFileTypeIndex(dialog, 1u);
    free(wname);
    hr = IFileSaveDialog_Show(dialog, g_hwnd);
    if (hr == HRESULT_FROM_WIN32(ERROR_CANCELLED) || hr == E_ABORT) {
        IFileSaveDialog_Release(dialog);
        return 0;
    }
    if (FAILED(hr)) {
        IFileSaveDialog_Release(dialog);
        return -1;
    }
    IShellItem *item = NULL;
    hr = IFileSaveDialog_GetResult(dialog, &item);
    IFileSaveDialog_Release(dialog);
    if (FAILED(hr) || !item) return -1;
    PWSTR path = NULL;
    hr = IShellItem_GetDisplayName(item, SIGDN_FILESYSPATH, &path);
    IShellItem_Release(item);
    if (FAILED(hr) || !path) return -1;
    size_t utf8_len = 0u;
    char *utf8 = utf16_to_utf8(path, &utf8_len);
    CoTaskMemFree(path);
    if (!utf8 || utf8_len == 0u || utf8_len > out_len) {
        free(utf8);
        return -2;
    }
    memcpy(out, utf8, utf8_len);
    free(utf8);
    return (int64_t)utf8_len;
}

__declspec(dllexport) int32_t mylifeos_host_confirm_create(const uint8_t *message, size_t len) {
    if (!message || len == 0u || len > 65536u) return -1;
    wchar_t *wide = utf8_to_utf16(message, len, NULL);
    if (!wide) return -1;
    int result = MessageBoxW(g_hwnd, wide, L"建立私人档案", MB_YESNO | MB_ICONQUESTION | MB_DEFBUTTON2);
    free(wide);
    return result == IDYES ? 1 : 0;
}

static HRESULT STDMETHODCALLTYPE Env_QueryInterface(ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *This, REFIID riid, void **ppv);
static ULONG STDMETHODCALLTYPE Env_AddRef(ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *This);
static ULONG STDMETHODCALLTYPE Env_Release(ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *This);
static HRESULT STDMETHODCALLTYPE Env_Invoke(ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *This, HRESULT errorCode, ICoreWebView2Environment *result);
static const ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandlerVtbl env_vtbl;

static HRESULT STDMETHODCALLTYPE Ctrl_QueryInterface(ICoreWebView2CreateCoreWebView2ControllerCompletedHandler *This, REFIID riid, void **ppv);
static ULONG STDMETHODCALLTYPE Ctrl_AddRef(ICoreWebView2CreateCoreWebView2ControllerCompletedHandler *This);
static ULONG STDMETHODCALLTYPE Ctrl_Release(ICoreWebView2CreateCoreWebView2ControllerCompletedHandler *This);
static HRESULT STDMETHODCALLTYPE Ctrl_Invoke(ICoreWebView2CreateCoreWebView2ControllerCompletedHandler *This, HRESULT errorCode, ICoreWebView2Controller *result);
static const ICoreWebView2CreateCoreWebView2ControllerCompletedHandlerVtbl ctrl_vtbl;

static HRESULT STDMETHODCALLTYPE Msg_QueryInterface(ICoreWebView2WebMessageReceivedEventHandler *This, REFIID riid, void **ppv);
static ULONG STDMETHODCALLTYPE Msg_AddRef(ICoreWebView2WebMessageReceivedEventHandler *This);
static ULONG STDMETHODCALLTYPE Msg_Release(ICoreWebView2WebMessageReceivedEventHandler *This);
static HRESULT STDMETHODCALLTYPE Msg_Invoke(ICoreWebView2WebMessageReceivedEventHandler *This, ICoreWebView2 *sender, ICoreWebView2WebMessageReceivedEventArgs *args);
static const ICoreWebView2WebMessageReceivedEventHandlerVtbl msg_vtbl;

static HRESULT STDMETHODCALLTYPE Nav_QueryInterface(ICoreWebView2NavigationStartingEventHandler *This, REFIID riid, void **ppv);
static ULONG STDMETHODCALLTYPE Nav_AddRef(ICoreWebView2NavigationStartingEventHandler *This);
static ULONG STDMETHODCALLTYPE Nav_Release(ICoreWebView2NavigationStartingEventHandler *This);
static HRESULT STDMETHODCALLTYPE Nav_Invoke(ICoreWebView2NavigationStartingEventHandler *This, ICoreWebView2 *sender, ICoreWebView2NavigationStartingEventArgs *args);
static const ICoreWebView2NavigationStartingEventHandlerVtbl nav_vtbl;

static HRESULT STDMETHODCALLTYPE Nw_QueryInterface(ICoreWebView2NewWindowRequestedEventHandler *This, REFIID riid, void **ppv);
static ULONG STDMETHODCALLTYPE Nw_AddRef(ICoreWebView2NewWindowRequestedEventHandler *This);
static ULONG STDMETHODCALLTYPE Nw_Release(ICoreWebView2NewWindowRequestedEventHandler *This);
static HRESULT STDMETHODCALLTYPE Nw_Invoke(ICoreWebView2NewWindowRequestedEventHandler *This, ICoreWebView2 *sender, ICoreWebView2NewWindowRequestedEventArgs *args);
static const ICoreWebView2NewWindowRequestedEventHandlerVtbl nw_vtbl;

static EnvHandler *alloc_env_handler(HWND hwnd) {
    EnvHandler *self = (EnvHandler *)calloc(1u, sizeof(EnvHandler));
    if (!self) return NULL;
    self->base.lpVtbl = &env_vtbl;
    self->ref = 1;
    self->hwnd = hwnd;
    return self;
}

static CtrlHandler *alloc_ctrl_handler(HWND hwnd) {
    CtrlHandler *self = (CtrlHandler *)calloc(1u, sizeof(CtrlHandler));
    if (!self) return NULL;
    self->base.lpVtbl = &ctrl_vtbl;
    self->ref = 1;
    self->hwnd = hwnd;
    return self;
}

static MsgHandler *alloc_msg_handler(HWND hwnd) {
    MsgHandler *self = (MsgHandler *)calloc(1u, sizeof(MsgHandler));
    if (!self) return NULL;
    self->base.lpVtbl = &msg_vtbl;
    self->ref = 1;
    self->hwnd = hwnd;
    return self;
}

static NavHandler *alloc_nav_handler(void) {
    NavHandler *self = (NavHandler *)calloc(1u, sizeof(NavHandler));
    if (!self) return NULL;
    self->base.lpVtbl = &nav_vtbl;
    self->ref = 1;
    return self;
}

static NwHandler *alloc_nw_handler(void) {
    NwHandler *self = (NwHandler *)calloc(1u, sizeof(NwHandler));
    if (!self) return NULL;
    self->base.lpVtbl = &nw_vtbl;
    self->ref = 1;
    return self;
}

static HRESULT STDMETHODCALLTYPE Env_QueryInterface(ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *This, REFIID riid, void **ppv) {
    if (!ppv) return E_POINTER;
    *ppv = NULL;
    if (IsEqualIID(riid, &IID_IUnknown) || IsEqualIID(riid, &IID_ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler)) {
        *ppv = This;
        Env_AddRef(This);
        return S_OK;
    }
    return E_NOINTERFACE;
}

static ULONG STDMETHODCALLTYPE Env_AddRef(ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *This) {
    EnvHandler *self = (EnvHandler *)This;
    return (ULONG)InterlockedIncrement(&self->ref);
}

static ULONG STDMETHODCALLTYPE Env_Release(ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *This) {
    EnvHandler *self = (EnvHandler *)This;
    LONG ref = InterlockedDecrement(&self->ref);
    if (ref == 0) free(self);
    return (ULONG)ref;
}

static HRESULT STDMETHODCALLTYPE Env_Invoke(ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *This, HRESULT errorCode, ICoreWebView2Environment *result) {
    EnvHandler *self = (EnvHandler *)This;
    if (FAILED(errorCode) || !result) {
        fail_init_w(L"无法启动 WebView2 运行时：请安装或修复 Microsoft Edge WebView2 Runtime。\n下载地址：https://developer.microsoft.com/microsoft-edge/webview2/\n安装后重新启动程序。");
        return S_OK;
    }
    CtrlHandler *ctrl = alloc_ctrl_handler(self->hwnd);
    if (!ctrl) {
        fail_init_w(L"内存不足，无法初始化 WebView2，请重新启动程序。");
        return S_OK;
    }
    g_ctrl_handler = &ctrl->base;
    HRESULT hr = ICoreWebView2Environment_CreateCoreWebView2Controller(result, self->hwnd, &ctrl->base);
    if (FAILED(hr)) {
        fail_init_w(L"无法创建 WebView2 控制器，请检查 WebView2 Runtime 后重新启动。");
    }
    return S_OK;
}

static HRESULT STDMETHODCALLTYPE Ctrl_QueryInterface(ICoreWebView2CreateCoreWebView2ControllerCompletedHandler *This, REFIID riid, void **ppv) {
    if (!ppv) return E_POINTER;
    *ppv = NULL;
    if (IsEqualIID(riid, &IID_IUnknown) || IsEqualIID(riid, &IID_ICoreWebView2CreateCoreWebView2ControllerCompletedHandler)) {
        *ppv = This;
        Ctrl_AddRef(This);
        return S_OK;
    }
    return E_NOINTERFACE;
}

static ULONG STDMETHODCALLTYPE Ctrl_AddRef(ICoreWebView2CreateCoreWebView2ControllerCompletedHandler *This) {
    CtrlHandler *self = (CtrlHandler *)This;
    return (ULONG)InterlockedIncrement(&self->ref);
}

static ULONG STDMETHODCALLTYPE Ctrl_Release(ICoreWebView2CreateCoreWebView2ControllerCompletedHandler *This) {
    CtrlHandler *self = (CtrlHandler *)This;
    LONG ref = InterlockedDecrement(&self->ref);
    if (ref == 0) free(self);
    return (ULONG)ref;
}

static HRESULT STDMETHODCALLTYPE Ctrl_Invoke(ICoreWebView2CreateCoreWebView2ControllerCompletedHandler *This, HRESULT errorCode, ICoreWebView2Controller *result) {
    CtrlHandler *self = (CtrlHandler *)This;
    if (FAILED(errorCode) || !result) {
        fail_init_w(L"WebView2 控制器初始化失败，请检查 WebView2 Runtime 后重新启动。");
        return S_OK;
    }
    ICoreWebView2Controller_AddRef(result);
    g_controller = result;
    HRESULT hr = ICoreWebView2Controller_get_CoreWebView2(g_controller, &g_webview);
    if (FAILED(hr) || !g_webview) {
        fail_init_w(L"无法取得 WebView2 页面对象，请检查 WebView2 Runtime 后重新启动。");
        return S_OK;
    }
    hr = ICoreWebView2_QueryInterface(g_webview, &IID_ICoreWebView2_3, (void **)&g_webview3);
    if (FAILED(hr) || !g_webview3) {
        fail_init_w(L"当前 WebView2 Runtime 版本过旧，请更新后重新启动。");
        return S_OK;
    }
    hr = ICoreWebView2_3_SetVirtualHostNameToFolderMapping(
        g_webview3,
        L"app.mylifeos.local",
        g_ui_dir,
        COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY_CORS
    );
    if (FAILED(hr)) {
        fail_init_w(L"无法映射本地界面资源，请检查 ui/dist 目录后重新启动。");
        return S_OK;
    }
    ICoreWebView2Settings *settings = NULL;
    hr = ICoreWebView2_get_Settings(g_webview, &settings);
    if (FAILED(hr) || !settings) {
        if (settings) { ICoreWebView2Settings_Release(settings); settings = NULL; }
        fail_init_w(L"无法应用 WebView2 安全设置：请更新 Microsoft Edge WebView2 Runtime 后重新启动。\n下载地址：https://developer.microsoft.com/microsoft-edge/webview2/");
        return S_OK;
    }
    hr = ICoreWebView2Settings_put_AreDevToolsEnabled(settings, FALSE);
    if (SUCCEEDED(hr)) hr = ICoreWebView2Settings_put_AreDefaultContextMenusEnabled(settings, FALSE);
    if (SUCCEEDED(hr)) hr = ICoreWebView2Settings_put_IsStatusBarEnabled(settings, FALSE);
    if (SUCCEEDED(hr)) hr = ICoreWebView2Settings_put_AreHostObjectsAllowed(settings, FALSE);
    ICoreWebView2Settings4 *settings4 = NULL;
    if (SUCCEEDED(hr)) {
        hr = ICoreWebView2Settings_QueryInterface(settings, &IID_ICoreWebView2Settings4, (void **)&settings4);
        if (SUCCEEDED(hr) && settings4) {
            hr = ICoreWebView2Settings4_put_IsGeneralAutofillEnabled(settings4, FALSE);
            if (SUCCEEDED(hr)) hr = ICoreWebView2Settings4_put_IsPasswordAutosaveEnabled(settings4, FALSE);
        } else {
            hr = E_NOINTERFACE;
        }
    }
    if (settings4) { ICoreWebView2Settings4_Release(settings4); settings4 = NULL; }
    ICoreWebView2Settings_Release(settings);
    settings = NULL;
    if (FAILED(hr)) {
        fail_init_w(L"无法应用 WebView2 安全设置：请更新 Microsoft Edge WebView2 Runtime 后重新启动。\n下载地址：https://developer.microsoft.com/microsoft-edge/webview2/");
        return S_OK;
    }
    ICoreWebView2Controller4 *controller4 = NULL;
    hr = ICoreWebView2Controller_QueryInterface(g_controller, &IID_ICoreWebView2Controller4, (void **)&controller4);
    if (FAILED(hr) || !controller4) {
        if (controller4) { ICoreWebView2Controller4_Release(controller4); controller4 = NULL; }
        fail_init_w(L"无法应用 WebView2 安全设置：请更新 Microsoft Edge WebView2 Runtime 后重新启动。\n下载地址：https://developer.microsoft.com/microsoft-edge/webview2/");
        return S_OK;
    }
    hr = ICoreWebView2Controller4_put_AllowExternalDrop(controller4, FALSE);
    ICoreWebView2Controller4_Release(controller4);
    controller4 = NULL;
    if (FAILED(hr)) {
        fail_init_w(L"无法应用 WebView2 安全设置：请更新 Microsoft Edge WebView2 Runtime 后重新启动。\n下载地址：https://developer.microsoft.com/microsoft-edge/webview2/");
        return S_OK;
    }
    MsgHandler *msg = alloc_msg_handler(self->hwnd);
    NavHandler *nav = alloc_nav_handler();
    NwHandler *nw = alloc_nw_handler();
    if (!msg || !nav || !nw) {
        if (msg) Msg_Release(&msg->base);
        if (nav) Nav_Release(&nav->base);
        if (nw) Nw_Release(&nw->base);
        fail_init_w(L"内存不足，无法初始化 WebView2 事件，请重新启动程序。");
        return S_OK;
    }
    EventRegistrationToken token;
    hr = ICoreWebView2_add_WebMessageReceived(g_webview, &msg->base, &token);
    if (FAILED(hr)) {
        Msg_Release(&msg->base);
        Nav_Release(&nav->base);
        Nw_Release(&nw->base);
        fail_init_w(L"无法初始化页面消息通道，请重新启动程序。");
        return S_OK;
    }
    Msg_Release(&msg->base);
    hr = ICoreWebView2_add_NavigationStarting(g_webview, &nav->base, &token);
    if (FAILED(hr)) {
        Nav_Release(&nav->base);
        Nw_Release(&nw->base);
        fail_init_w(L"无法初始化导航隔离，请重新启动程序。");
        return S_OK;
    }
    Nav_Release(&nav->base);
    hr = ICoreWebView2_add_NewWindowRequested(g_webview, &nw->base, &token);
    if (FAILED(hr)) {
        Nw_Release(&nw->base);
        fail_init_w(L"无法初始化新窗口拦截，请重新启动程序。");
        return S_OK;
    }
    Nw_Release(&nw->base);
    RECT bounds;
    GetClientRect(self->hwnd, &bounds);
    ICoreWebView2Controller_put_Bounds(g_controller, bounds);
    ICoreWebView2Controller_put_IsVisible(g_controller, TRUE);
    g_init_done = 1;
    KillTimer(self->hwnd, TIMER_INIT);
    hr = ICoreWebView2_Navigate(g_webview, L"https://app.mylifeos.local/index.html");
    if (FAILED(hr)) fail_init_w(L"无法加载本地界面，请检查 ui/dist 目录后重新启动。");
    return S_OK;
}

static HRESULT STDMETHODCALLTYPE Msg_QueryInterface(ICoreWebView2WebMessageReceivedEventHandler *This, REFIID riid, void **ppv) {
    if (!ppv) return E_POINTER;
    *ppv = NULL;
    if (IsEqualIID(riid, &IID_IUnknown) || IsEqualIID(riid, &IID_ICoreWebView2WebMessageReceivedEventHandler)) {
        *ppv = This;
        Msg_AddRef(This);
        return S_OK;
    }
    return E_NOINTERFACE;
}

static ULONG STDMETHODCALLTYPE Msg_AddRef(ICoreWebView2WebMessageReceivedEventHandler *This) {
    MsgHandler *self = (MsgHandler *)This;
    return (ULONG)InterlockedIncrement(&self->ref);
}

static ULONG STDMETHODCALLTYPE Msg_Release(ICoreWebView2WebMessageReceivedEventHandler *This) {
    MsgHandler *self = (MsgHandler *)This;
    LONG ref = InterlockedDecrement(&self->ref);
    if (ref == 0) free(self);
    return (ULONG)ref;
}

static HRESULT STDMETHODCALLTYPE Msg_Invoke(ICoreWebView2WebMessageReceivedEventHandler *This, ICoreWebView2 *sender, ICoreWebView2WebMessageReceivedEventArgs *args) {
    MsgHandler *self = (MsgHandler *)This;
    (void)sender;
    LPWSTR source = NULL;
    if (FAILED(ICoreWebView2WebMessageReceivedEventArgs_get_Source(args, &source)) || !source) return S_OK;
    if (!origin_is_allowed(source)) {
        CoTaskMemFree(source);
        return S_OK;
    }
    LPWSTR message = NULL;
    HRESULT hr = ICoreWebView2WebMessageReceivedEventArgs_TryGetWebMessageAsString(args, &message);
    CoTaskMemFree(source);
    if (FAILED(hr) || !message) {
        if (message) CoTaskMemFree(message);
        return S_OK;
    }
    if (wcslen(message) > (size_t)MYLIFEOS_MAX_REQUEST_BYTES) {
        post_fallback("", "请求内容过长。");
        CoTaskMemFree(message);
        return S_OK;
    }
    PostedMessage *item = (PostedMessage *)calloc(1u, sizeof(PostedMessage));
    if (item) item->message = _wcsdup(message);
    CoTaskMemFree(message);
    if (!item || !item->message) {
        if (item) free(item->message);
        if (item) free(item);
        return S_OK;
    }
    if (!PostMessageW(self->hwnd, WM_APP_REQUEST, 0, (LPARAM)item)) {
        free(item->message);
        free(item);
    }
    return S_OK;
}

static HRESULT STDMETHODCALLTYPE Nav_QueryInterface(ICoreWebView2NavigationStartingEventHandler *This, REFIID riid, void **ppv) {
    if (!ppv) return E_POINTER;
    *ppv = NULL;
    if (IsEqualIID(riid, &IID_IUnknown) || IsEqualIID(riid, &IID_ICoreWebView2NavigationStartingEventHandler)) {
        *ppv = This;
        Nav_AddRef(This);
        return S_OK;
    }
    return E_NOINTERFACE;
}

static ULONG STDMETHODCALLTYPE Nav_AddRef(ICoreWebView2NavigationStartingEventHandler *This) {
    NavHandler *self = (NavHandler *)This;
    return (ULONG)InterlockedIncrement(&self->ref);
}

static ULONG STDMETHODCALLTYPE Nav_Release(ICoreWebView2NavigationStartingEventHandler *This) {
    NavHandler *self = (NavHandler *)This;
    LONG ref = InterlockedDecrement(&self->ref);
    if (ref == 0) free(self);
    return (ULONG)ref;
}

static HRESULT STDMETHODCALLTYPE Nav_Invoke(ICoreWebView2NavigationStartingEventHandler *This, ICoreWebView2 *sender, ICoreWebView2NavigationStartingEventArgs *args) {
    (void)This;
    (void)sender;
    LPWSTR uri = NULL;
    BOOL allow = FALSE;
    static const wchar_t initial[] = L"https://app.mylifeos.local/index.html";
    const size_t initial_len = (sizeof(initial) / sizeof(initial[0])) - 1u;
    if (SUCCEEDED(ICoreWebView2NavigationStartingEventArgs_get_Uri(args, &uri)) && uri) {
        if (!g_initial_nav_seen && _wcsnicmp(uri, initial, initial_len) == 0 &&
            (uri[initial_len] == L'\0' || uri[initial_len] == L'?' || uri[initial_len] == L'#')) {
            g_initial_nav_seen = 1;
            allow = TRUE;
        }
    }
    if (uri) CoTaskMemFree(uri);
    if (!allow) {
        BOOL cancel = TRUE;
        ICoreWebView2NavigationStartingEventArgs_put_Cancel(args, cancel);
    }
    return S_OK;
}

static HRESULT STDMETHODCALLTYPE Nw_QueryInterface(ICoreWebView2NewWindowRequestedEventHandler *This, REFIID riid, void **ppv) {
    if (!ppv) return E_POINTER;
    *ppv = NULL;
    if (IsEqualIID(riid, &IID_IUnknown) || IsEqualIID(riid, &IID_ICoreWebView2NewWindowRequestedEventHandler)) {
        *ppv = This;
        Nw_AddRef(This);
        return S_OK;
    }
    return E_NOINTERFACE;
}

static ULONG STDMETHODCALLTYPE Nw_AddRef(ICoreWebView2NewWindowRequestedEventHandler *This) {
    NwHandler *self = (NwHandler *)This;
    return (ULONG)InterlockedIncrement(&self->ref);
}

static ULONG STDMETHODCALLTYPE Nw_Release(ICoreWebView2NewWindowRequestedEventHandler *This) {
    NwHandler *self = (NwHandler *)This;
    LONG ref = InterlockedDecrement(&self->ref);
    if (ref == 0) free(self);
    return (ULONG)ref;
}

static HRESULT STDMETHODCALLTYPE Nw_Invoke(ICoreWebView2NewWindowRequestedEventHandler *This, ICoreWebView2 *sender, ICoreWebView2NewWindowRequestedEventArgs *args) {
    (void)This;
    (void)sender;
    BOOL handled = TRUE;
    ICoreWebView2NewWindowRequestedEventArgs_put_Handled(args, handled);
    return S_OK;
}

static const ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandlerVtbl env_vtbl = {
    Env_QueryInterface, Env_AddRef, Env_Release, Env_Invoke,
};
static const ICoreWebView2CreateCoreWebView2ControllerCompletedHandlerVtbl ctrl_vtbl = {
    Ctrl_QueryInterface, Ctrl_AddRef, Ctrl_Release, Ctrl_Invoke,
};
static const ICoreWebView2WebMessageReceivedEventHandlerVtbl msg_vtbl = {
    Msg_QueryInterface, Msg_AddRef, Msg_Release, Msg_Invoke,
};
static const ICoreWebView2NavigationStartingEventHandlerVtbl nav_vtbl = {
    Nav_QueryInterface, Nav_AddRef, Nav_Release, Nav_Invoke,
};
static const ICoreWebView2NewWindowRequestedEventHandlerVtbl nw_vtbl = {
    Nw_QueryInterface, Nw_AddRef, Nw_Release, Nw_Invoke,
};

static void handle_posted_message(PostedMessage *item) {
    if (!item) return;
    size_t len = 0u;
    char *utf8 = utf16_to_utf8(item->message, &len);
    free(item->message);
    free(item);
    if (!utf8) {
        post_fallback("", "请求格式无效。");
        return;
    }
    if (len > MYLIFEOS_MAX_REQUEST_BYTES) {
        char id[80] = "";
        size_t probe = len < 4096u ? len : 4096u;
        safe_id_from_json(utf8, probe, id, sizeof(id));
        post_fallback(id, "请求内容过长。");
        free(utf8);
        return;
    }
    RequestCheck check;
    validate_request(utf8, len, &check);
    if (!check.ok) {
        post_fallback(check.id, check.error);
        free(utf8);
        return;
    }
    if (strncmp(check.method, "ai_", 3u) == 0) {
        handle_ai_request(&check);
        SecureZeroMemory(utf8, len);
        free(utf8);
        return;
    }
    g_request_responded = 0;
    int32_t rc = g_handle_request((const uint8_t *)utf8, len, (const uint8_t *)g_app_root_utf8, g_app_root_len, &g_core_state);
    int32_t trap_code = g_last_trap_code();
    int responded = g_request_responded;
    if (!responded) {
        const char *error = strcmp(check.method, "save") == 0
            ? "无法确认保存结果，请保留正文并检查档案"
            : (strcmp(check.method, "plan_save") == 0
                ? "无法确认规划批次保存结果，请保留草稿并用原批次重试核对"
                : (strcmp(check.method, "export_resume") == 0
                    ? "无法确认导出结果，请检查目标位置是否已生成文件；草稿未受影响"
                    : "桌面操作失败，请重试"));
        (void)trap_code;
        (void)rc;
        post_fallback(check.id, error);
    }
    free(utf8);
}

static LRESULT CALLBACK WndProc(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam) {
    switch (message) {
        case WM_SIZE:
            if (g_controller) {
                RECT bounds;
                GetClientRect(hwnd, &bounds);
                ICoreWebView2Controller_put_Bounds(g_controller, bounds);
            }
            return 0;
        case WM_GETMINMAXINFO: {
            MINMAXINFO *info = (MINMAXINFO *)lParam;
            if (info) {
                info->ptMinTrackSize.x = 780;
                info->ptMinTrackSize.y = 560;
            }
            return 0;
        }
        case WM_TIMER:
            if (wParam == TIMER_INIT) {
                KillTimer(hwnd, TIMER_INIT);
                if (!g_init_done) {
                    fail_init_w(L"WebView2 初始化超时，请检查 WebView2 Runtime 后重新启动。\n下载地址：https://developer.microsoft.com/microsoft-edge/webview2/");
                }
            }
            return 0;
        case WM_APP_REQUEST: {
            PostedMessage *item = (PostedMessage *)lParam;
            if (!item) return 0;
            if (g_in_handler) {
                char id[80] = "";
                size_t len = 0u;
                char *utf8 = utf16_to_utf8(item->message, &len);
                if (utf8 && len <= 4096u) safe_id_from_json(utf8, len, id, sizeof(id));
                free(utf8);
                free(item->message);
                free(item);
                post_fallback(id, "正在处理上一个请求，请稍候重试。");
                return 0;
            }
            g_in_handler = 1;
            handle_posted_message(item);
            g_in_handler = 0;
            return 0;
        }
        case WM_APP_INIT_FAILED:
            show_fatal_w(g_failure_w[0] ? g_failure_w : L"无法启动桌面窗口，请重新启动程序。");
            g_exit_code = 3;
            DestroyWindow(hwnd);
            return 0;
        case WM_APP_AI_EVENT:
            mylifeos_ai_dispatch();
            return 0;
        case WM_CLOSE:
            mylifeos_ai_stop();
            DestroyWindow(hwnd);
            return 0;
        case WM_DESTROY:
            mylifeos_ai_stop();
            cleanup_webview();
            PostQuitMessage(0);
            return 0;
        default:
            return DefWindowProcW(hwnd, message, wParam, lParam);
    }
}

static int init_paths(void) {
    DWORD n = GetModuleFileNameW(NULL, g_exe_dir, MAX_PATH);
    if (n == 0u || n >= MAX_PATH) return 0;
    wchar_t *slash = wcsrchr(g_exe_dir, L'\\');
    if (!slash) return 0;
    *slash = L'\0';
    path_join(g_core_path, MAX_PATH, g_exe_dir, L"webview_core.dll");
    path_join(g_ui_dir, MAX_PATH, g_exe_dir, L"ui\\dist");
    size_t converted = 0u;
    char *root = utf16_to_utf8(g_exe_dir, &converted);
    if (!root || converted >= sizeof(g_app_root_utf8)) {
        free(root);
        return 0;
    }
    memcpy(g_app_root_utf8, root, converted);
    g_app_root_utf8[converted] = '\0';
    g_app_root_len = converted;
    free(root);
    wchar_t local[MAX_PATH];
    DWORD ln = GetEnvironmentVariableW(L"LOCALAPPDATA", local, MAX_PATH);
    if (ln == 0u || ln >= MAX_PATH) return 0;
    wchar_t app_dir[MAX_PATH];
    path_join(app_dir, MAX_PATH, local, L"MyLifeOS");
    int rc = SHCreateDirectoryExW(NULL, app_dir, NULL);
    if (rc != ERROR_SUCCESS && rc != ERROR_ALREADY_EXISTS && rc != ERROR_FILE_EXISTS) return 0;
    path_join(g_user_data, MAX_PATH, app_dir, L"WebView2");
    rc = SHCreateDirectoryExW(NULL, g_user_data, NULL);
    if (rc != ERROR_SUCCESS && rc != ERROR_ALREADY_EXISTS && rc != ERROR_FILE_EXISTS) return 0;
    return 1;
}

static int ui_resources_present(void) {
    DWORD attrs = GetFileAttributesW(g_ui_dir);
    if (attrs == INVALID_FILE_ATTRIBUTES || (attrs & FILE_ATTRIBUTE_DIRECTORY) == 0u) return 0;
    static const wchar_t *files[] = { L"index.html", L"style.css", L"app.js" };
    wchar_t path[MAX_PATH];
    for (size_t i = 0u; i < sizeof(files) / sizeof(files[0]); i++) {
        path_join(path, MAX_PATH, g_ui_dir, files[i]);
        DWORD a = GetFileAttributesW(path);
        if (a == INVALID_FILE_ATTRIBUTES || (a & FILE_ATTRIBUTE_DIRECTORY) != 0u) return 0;
    }
    return 1;
}

static int start_webview(HWND hwnd) {
    if (!ui_resources_present()) {
        fail_init_w(L"缺少界面资源：请确认 ui/dist 与程序位于同一目录，然后重新启动。");
        return -1;
    }
    EnvHandler *env = alloc_env_handler(hwnd);
    if (!env) {
        fail_init_w(L"内存不足，无法初始化 WebView2，请重新启动程序。");
        return -1;
    }
    g_env_handler = &env->base;
    HRESULT hr = CreateCoreWebView2EnvironmentWithOptions(NULL, g_user_data, NULL, &env->base);
    if (FAILED(hr)) {
        wchar_t msg[1024];
        _snwprintf(msg, sizeof(msg) / sizeof(msg[0]), L"无法启动 WebView2 运行时（错误码 0x%08lx）：请安装或修复 Microsoft Edge WebView2 Runtime。\n下载地址：https://developer.microsoft.com/microsoft-edge/webview2/\n安装后重新启动程序。", (unsigned long)hr);
        msg[(sizeof(msg) / sizeof(msg[0])) - 1u] = L'\0';
        fail_init_w(msg);
        return -1;
    }
    return 0;
}

int32_t mylifeos_host_run(void) {
    g_ui_thread_id = GetCurrentThreadId();
    if (!init_paths()) {
        MessageBoxW(NULL, L"无法确定程序目录或创建本地应用数据目录，请检查权限后重新启动。", L"MyLifeOS 启动失败", MB_OK | MB_ICONERROR);
        return 2;
    }
    if (load_core() != 0) {
        show_fatal_w(g_failure_w);
        return 4;
    }
    HRESULT co = CoInitializeEx(NULL, COINIT_APARTMENTTHREADED);
    if (FAILED(co)) {
        show_fatal_w(L"无法初始化 Windows COM 组件，请重新启动程序。");
        return 2;
    }
    HINSTANCE hinst = GetModuleHandleW(NULL);
    WNDCLASSEXW wc;
    ZeroMemory(&wc, sizeof(wc));
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = WndProc;
    wc.hInstance = hinst;
    wc.hCursor = LoadCursorW(NULL, IDC_ARROW);
    wc.hbrBackground = (HBRUSH)(COLOR_WINDOW + 1);
    wc.lpszClassName = L"MyLifeOSWindow";
    if (!RegisterClassExW(&wc) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) {
        CoUninitialize();
        return 2;
    }
    RECT rc = { 0, 0, 1260, 820 };
    AdjustWindowRectEx(&rc, WS_OVERLAPPEDWINDOW, FALSE, 0);
    g_hwnd = CreateWindowExW(
        0, wc.lpszClassName, L"MyLifeOS · Pulse", WS_OVERLAPPEDWINDOW,
        CW_USEDEFAULT, CW_USEDEFAULT, rc.right - rc.left, rc.bottom - rc.top,
        NULL, NULL, hinst, NULL
    );
    if (!g_hwnd) {
        CoUninitialize();
        return 2;
    }
    if (mylifeos_ai_init(g_hwnd, WM_APP_AI_EVENT, ai_emit_web_message) != 0) {
        DestroyWindow(g_hwnd);
        CoUninitialize();
        return 2;
    }
    ShowWindow(g_hwnd, SW_SHOWNORMAL);
    UpdateWindow(g_hwnd);
    SetTimer(g_hwnd, TIMER_INIT, 15000u, NULL);
    if (start_webview(g_hwnd) != 0 && !g_failure_w[0]) {
        fail_init_w(L"无法启动桌面窗口，请重新启动程序。");
    }
    MSG msg;
    while (GetMessageW(&msg, NULL, 0, 0) > 0) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    mylifeos_ai_stop();
    cleanup_webview();
    CoUninitialize();
    return g_exit_code;
}
#endif
