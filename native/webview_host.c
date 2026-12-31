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
typedef int32_t (*close_core_fn)(uint64_t *state);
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
static close_core_fn g_close_core = NULL;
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
    else if (strcmp(method, "vault_create") == 0) m_kind = 11;
    else if (strcmp(method, "vault_migrate") == 0) m_kind = 12;
    if (m_kind == 0) {
        snprintf(out->error, sizeof(out->error), "未知方法。");
        return;
    }
    strncpy(out->method, method, sizeof(out->method) - 1u);
    out->method[sizeof(out->method) - 1u] = '\0';
    out->params_start = params_start;
    out->params_end = params_end;
    int params_ok = 0;
    if (m_kind == 1 || m_kind == 11 || m_kind == 12) params_ok = validate_choose_params(params_start, params_end);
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
    g_close_core = (close_core_fn)GetProcAddress(g_core, "mylifeos_close_core");
    g_last_trap_code = (last_trap_code_fn)GetProcAddress(g_core, "mylifeos_last_trap_code");
    g_last_trap_msg = (last_trap_msg_fn)GetProcAddress(g_core, "mylifeos_last_trap_msg");
    if (!g_handle_request || !g_last_trap_code || !g_last_trap_msg) {
        set_failure_w(L"核心组件缺少必要入口：请重新构建或替换 webview_core.dll，然后重新启动。");
        return -3;
    }
    return 0;
}

static void shutdown_core_session(void) {
    if (g_close_core) {
        (void)g_close_core(&g_core_state);
    }
    g_core_state = 0u;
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

static int64_t choose_folder_impl(const uint8_t *title, size_t title_len, uint8_t *out, size_t out_len) {
    if (!out || out_len == 0u) return -1;
    if (GetCurrentThreadId() != g_ui_thread_id) return -1;
    wchar_t *wtitle = NULL;
    if (title_len > 0u) {
        if (!title || title_len > 512u || memchr(title, 0, title_len)) return -1;
        wtitle = utf8_to_utf16(title, title_len, NULL);
        if (!wtitle) return -1;
    }
    IFileOpenDialog *dialog = NULL;
    HRESULT hr = CoCreateInstance(&CLSID_FileOpenDialog, NULL, CLSCTX_INPROC_SERVER, &IID_IFileOpenDialog, (void **)&dialog);
    if (FAILED(hr) || !dialog) {
        free(wtitle);
        return -1;
    }
    DWORD options = 0u;
    if (SUCCEEDED(IFileOpenDialog_GetOptions(dialog, &options))) {
        IFileOpenDialog_SetOptions(dialog, options | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_NOCHANGEDIR);
    }
    IFileOpenDialog_SetTitle(dialog, wtitle ? wtitle : L"选择档案文件夹");
    free(wtitle);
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

__declspec(dllexport) int64_t mylifeos_host_choose_folder(uint8_t *out, size_t out_len) {
    return choose_folder_impl(NULL, 0u, out, out_len);
}

__declspec(dllexport) int64_t mylifeos_host_choose_dir(const uint8_t *title, size_t title_len, uint8_t *out, size_t out_len) {
    return choose_folder_impl(title, title_len, out, out_len);
}

__declspec(dllexport) int32_t mylifeos_host_confirm_warning(const uint8_t *title, size_t title_len, const uint8_t *message, size_t message_len) {
    if (!title || title_len == 0u || title_len > 512u || memchr(title, 0, title_len)) return -1;
    if (!message || message_len == 0u || message_len > 32768u || memchr(message, 0, message_len)) return -1;
    if (GetCurrentThreadId() != g_ui_thread_id) return -1;
    wchar_t *wtitle = utf8_to_utf16(title, title_len, NULL);
    wchar_t *wmsg = utf8_to_utf16(message, message_len, NULL);
    if (!wtitle || !wmsg) {
        free(wtitle);
        free(wmsg);
        return -1;
    }
    int r = MessageBoxW(g_hwnd, wmsg, wtitle, MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2);
    free(wtitle);
    free(wmsg);
    return r == IDYES ? 1 : 0;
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

/* Native secret-input and confirmation dialogs (credentials never cross WebView IPC). */

typedef struct {
    uint8_t *data;
    size_t len;
    size_t cap;
    size_t items_offset;
    uint16_t item_count;
    int ok;
} DlgBuf;

typedef struct {
    int dark;
    HBRUSH bg_brush;
    HBRUSH edit_brush;
    COLORREF bg_color;
    COLORREF edit_color;
    COLORREF text_color;
    COLORREF err_color;
} DlgTheme;

typedef struct {
    DlgTheme theme;
    int kind;
    uint8_t *out;
    size_t out_cap;
    int64_t result_len;
    int32_t *mode_out;
    int status_id;
    int status_error;
    int special_static_id;
    wchar_t rec_key[65];
} VaultDlgCtx;

static void dlg_raw(DlgBuf *b, const void *src, size_t n) {
    if (!b->ok || b->len + n > b->cap) { b->ok = 0; return; }
    if (n > 0u) memcpy(b->data + b->len, src, n);
    b->len += n;
}

static void dlg_u8(DlgBuf *b, uint8_t v) { dlg_raw(b, &v, 1u); }

static void dlg_u16(DlgBuf *b, uint16_t v) {
    uint8_t p[2]; p[0] = (uint8_t)(v & 0xffu); p[1] = (uint8_t)((v >> 8) & 0xffu);
    dlg_raw(b, p, 2u);
}

static void dlg_u32(DlgBuf *b, uint32_t v) {
    uint8_t p[4]; p[0] = (uint8_t)(v & 0xffu); p[1] = (uint8_t)((v >> 8) & 0xffu);
    p[2] = (uint8_t)((v >> 16) & 0xffu); p[3] = (uint8_t)((v >> 24) & 0xffu);
    dlg_raw(b, p, 4u);
}

static void dlg_align(DlgBuf *b) {
    while (b->ok && (b->len % 4u) != 0u) dlg_u8(b, 0u);
}

static void dlg_str(DlgBuf *b, const wchar_t *s) {
    if (!s) { dlg_u16(b, 0u); return; }
    for (const wchar_t *p = s; *p; p++) dlg_u16(b, (uint16_t)*p);
    dlg_u16(b, 0u);
}

static void dlg_begin(DlgBuf *b, const wchar_t *title, uint16_t cx, uint16_t cy) {
    memset(b, 0, sizeof(*b));
    b->cap = 131072u;
    b->data = (uint8_t *)malloc(b->cap);
    b->ok = b->data != NULL;
    b->len = 0u;
    if (!b->ok) return;
    dlg_u16(b, 1u);
    dlg_u16(b, 0xffffu);
    dlg_u32(b, 0u);
    dlg_u32(b, 0u);
    dlg_u32(b, (uint32_t)(WS_POPUP | WS_CAPTION | WS_SYSMENU | DS_MODALFRAME | DS_SETFONT | DS_CENTER));
    b->items_offset = b->len;
    dlg_u16(b, 0u);
    dlg_u16(b, 0u);
    dlg_u16(b, 0u);
    dlg_u16(b, cx);
    dlg_u16(b, cy);
    dlg_u16(b, 0u);
    dlg_u16(b, 0u);
    dlg_str(b, title);
    dlg_u16(b, 9u);
    dlg_u16(b, FW_NORMAL);
    dlg_u8(b, 0u);
    dlg_u8(b, DEFAULT_CHARSET);
    dlg_str(b, L"Microsoft YaHei UI");
}

static void dlg_item(DlgBuf *b, uint32_t style, uint16_t x, uint16_t y, uint16_t cx, uint16_t cy, uint32_t id, uint16_t atom, const wchar_t *text) {
    dlg_align(b);
    dlg_u32(b, 0u);
    dlg_u32(b, 0u);
    dlg_u32(b, style);
    dlg_u16(b, x);
    dlg_u16(b, y);
    dlg_u16(b, cx);
    dlg_u16(b, cy);
    dlg_u32(b, id);
    dlg_u16(b, 0xffffu);
    dlg_u16(b, atom);
    dlg_str(b, text);
    dlg_u16(b, 0u);
    b->item_count++;
}

static int dlg_finish(DlgBuf *b) {
    dlg_align(b);
    if (!b->ok || b->item_count > 64u) {
        free(b->data);
        memset(b, 0, sizeof(*b));
        return 0;
    }
    b->data[b->items_offset] = (uint8_t)(b->item_count & 0xffu);
    b->data[b->items_offset + 1u] = (uint8_t)((b->item_count >> 8) & 0xffu);
    return 1;
}

static int dlg_is_dark_mode(void) {
    wchar_t env[32];
    DWORD n = GetEnvironmentVariableW(L"MYLIFEOS_DIALOG_THEME", env, 32u);
    if (n > 0u && n < 32u) {
        if (_wcsicmp(env, L"dark") == 0) return 1;
        if (_wcsicmp(env, L"light") == 0) return 0;
    }
    DWORD val = 1u, sz = sizeof(val);
    if (RegGetValueW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", L"AppsUseLightTheme", RRF_RT_REG_DWORD, NULL, &val, &sz) == ERROR_SUCCESS && sz == sizeof(val)) {
        return val == 0u;
    }
    return 0;
}

static void dlg_apply_dwm_dark(HWND hwnd, int dark) {
    HMODULE m = LoadLibraryExW(L"dwmapi.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (!m) return;
    typedef HRESULT (WINAPI *dwm_set_fn)(HWND, DWORD, LPCVOID, DWORD);
    dwm_set_fn fn = (dwm_set_fn)(void *)GetProcAddress(m, "DwmSetWindowAttribute");
    if (fn) {
        BOOL enable = dark ? TRUE : FALSE;
        if (FAILED(fn(hwnd, 20u, &enable, sizeof(enable)))) (void)fn(hwnd, 19u, &enable, sizeof(enable));
    }
    FreeLibrary(m);
}

static void dlg_theme_init(DlgTheme *t, HWND hwnd) {
    memset(t, 0, sizeof(*t));
    t->dark = dlg_is_dark_mode();
    if (t->dark) {
        t->bg_color = RGB(30, 32, 38);
        t->edit_color = RGB(20, 22, 28);
        t->text_color = RGB(236, 237, 240);
        t->err_color = RGB(255, 135, 120);
    } else {
        t->bg_color = GetSysColor(COLOR_BTNFACE);
        t->edit_color = GetSysColor(COLOR_WINDOW);
        t->text_color = GetSysColor(COLOR_WINDOWTEXT);
        t->err_color = RGB(176, 28, 20);
    }
    t->bg_brush = CreateSolidBrush(t->bg_color);
    t->edit_brush = CreateSolidBrush(t->edit_color);
    dlg_apply_dwm_dark(hwnd, t->dark);
}

static void dlg_theme_destroy(DlgTheme *t) {
    if (t->bg_brush) { DeleteObject(t->bg_brush); t->bg_brush = NULL; }
    if (t->edit_brush) { DeleteObject(t->edit_brush); t->edit_brush = NULL; }
}

static int dlg_handle_color(VaultDlgCtx *ctx, HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam, LRESULT *out) {
    if (!ctx) return 0;
    HWND ctl = (HWND)lParam;
    HDC hdc = (HDC)wParam;
    if (msg == WM_CTLCOLORDLG) {
        *out = (LRESULT)(ctx->theme.bg_brush ? ctx->theme.bg_brush : GetSysColorBrush(COLOR_BTNFACE));
        return 1;
    }
    if (msg == WM_CTLCOLOREDIT || (msg == WM_CTLCOLORSTATIC && ctx->special_static_id != 0 && GetDlgItem(hwnd, ctx->special_static_id) == ctl)) {
        SetTextColor(hdc, ctx->theme.text_color);
        SetBkColor(hdc, ctx->theme.edit_color);
        *out = (LRESULT)(ctx->theme.edit_brush ? ctx->theme.edit_brush : GetSysColorBrush(COLOR_WINDOW));
        return 1;
    }
    if (msg == WM_CTLCOLORSTATIC || msg == WM_CTLCOLORBTN) {
        HWND hctl = ctl;
        int is_status = ctx->status_id != 0 && GetDlgItem(hwnd, ctx->status_id) == hctl;
        if (msg == WM_CTLCOLORSTATIC && ctx->special_static_id != 0 && hctl == GetDlgItem(hwnd, ctx->special_static_id)) {
            SetTextColor(hdc, ctx->theme.text_color);
            SetBkColor(hdc, ctx->theme.edit_color);
            SetBkMode(hdc, OPAQUE);
            *out = (LRESULT)ctx->theme.edit_brush;
            return 1;
        }
        if (!ctx->theme.dark && !(msg == WM_CTLCOLORSTATIC && is_status && ctx->status_error)) {
            return 0;
        }
        if (msg == WM_CTLCOLORSTATIC && is_status && ctx->status_error) {
            SetBkColor(hdc, ctx->theme.bg_color);
            SetBkMode(hdc, OPAQUE);
            SetTextColor(hdc, ctx->theme.err_color);
        } else if (ctx->theme.dark) {
            SetBkMode(hdc, TRANSPARENT);
            SetTextColor(hdc, ctx->theme.text_color);
        } else {
            *out = (LRESULT)GetSysColorBrush(COLOR_BTNFACE);
            return 1;
        }
        *out = (LRESULT)(ctx->theme.bg_brush ? ctx->theme.bg_brush : GetSysColorBrush(COLOR_BTNFACE));
        return 1;
    }
    return 0;
}
static void set_status_error(VaultDlgCtx *ctx, HWND hwnd, const wchar_t *text) {
    ctx->status_error = 1;
    if (ctx->status_id) SetDlgItemTextW(hwnd, ctx->status_id, text);
}

static void focus_select_edit(HWND hwnd, int id) {
    HWND h = GetDlgItem(hwnd, id);
    if (!h) return;
    SetFocus(h);
    SendMessageW(h, EM_SETSEL, 0, (LPARAM)-1);
}

static void toggle_password_char(HWND hwnd, int id, int show) {
    HWND h = GetDlgItem(hwnd, id);
    if (!h) return;
    SendMessageW(h, EM_SETPASSWORDCHAR, (WPARAM)(show ? 0u : (WPARAM)L'*'), 0);
    InvalidateRect(h, NULL, TRUE);
}

static int read_edit_utf8(HWND hwnd, int id, char *out, size_t out_cap, size_t *out_len) {
    HWND h = GetDlgItem(hwnd, id);
    if (!h || !out || out_cap < 2u || out_cap > (size_t)INT_MAX) return 0;
    int wlen = GetWindowTextLengthW(h);
    if (wlen < 0) return 0;
    if ((size_t)wlen >= 1200u) return -1;
    wchar_t wbuf[1200];
    int got = GetWindowTextW(h, wbuf, 1200);
    if (got != wlen || (size_t)wlen != wcslen(wbuf)) {
        SecureZeroMemory(wbuf, sizeof(wbuf));
        return 0;
    }
    int n = wlen > 0 ? WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, wbuf, wlen, out, (int)out_cap - 1, NULL, NULL) : 0;
    SecureZeroMemory(wbuf, sizeof(wbuf));
    if ((wlen > 0 && n <= 0) || (size_t)n >= out_cap) return -1;
    out[n] = '\0';
    *out_len = (size_t)n;
    return 1;
}

static uint64_t utf8_codepoints_local(const uint8_t *b, size_t n) {
    uint64_t cp = 0u;
    for (size_t i = 0; i < n; i++) if ((b[i] & 0xc0u) != 0x80u) cp++;
    return cp;
}

static int is_hex_lower_64(const uint8_t *b, size_t n) {
    if (n != 64u) return 0;
    for (size_t i = 0; i < 64u; i++) {
        uint8_t c = b[i];
        if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return 0;
    }
    return 1;
}

static INT_PTR CALLBACK password_dlg_proc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    VaultDlgCtx *ctx = (VaultDlgCtx *)GetWindowLongPtrW(hwnd, GWLP_USERDATA);
    if (msg == WM_INITDIALOG) {
        ctx = (VaultDlgCtx *)lParam;
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, (LONG_PTR)ctx);
        dlg_theme_init(&ctx->theme, hwnd);
        SetFocus(GetDlgItem(hwnd, 101));
        return FALSE;
    }
    if (msg == WM_DESTROY) {
        if (ctx) dlg_theme_destroy(&ctx->theme);
        return TRUE;
    }
    if (!ctx) return FALSE;
    if (msg == WM_CLOSE) {
        EndDialog(hwnd, 0);
        return TRUE;
    }
    LRESULT lres = 0;
    if (msg == WM_CTLCOLORDLG || msg == WM_CTLCOLOREDIT || msg == WM_CTLCOLORSTATIC || msg == WM_CTLCOLORBTN) {
        if (dlg_handle_color(ctx, hwnd, msg, wParam, lParam, &lres)) return lres;
        return FALSE;
    }
    if (msg == WM_COMMAND) {
        int cid = LOWORD(wParam);
        if (cid == 103) {
            int show = SendMessageW(GetDlgItem(hwnd, 103), BM_GETCHECK, 0, 0) == BST_CHECKED;
            toggle_password_char(hwnd, 101, show);
            toggle_password_char(hwnd, 102, show);
            return TRUE;
        }
        if (cid == IDCANCEL) {
            EndDialog(hwnd, 0);
            return TRUE;
        }
        if (cid == IDOK) {
            char p1[1100], p2[1100];
            memset(p1, 0, sizeof(p1)); memset(p2, 0, sizeof(p2));
            size_t n1 = 0u, n2 = 0u;
            int r1 = read_edit_utf8(hwnd, 101, p1, sizeof(p1), &n1);
            int r2 = read_edit_utf8(hwnd, 102, p2, sizeof(p2), &n2);
            const wchar_t *err = NULL;
            int bad_ctrl = 101;
            if (r1 < 0 || n1 > 1024u) {
                err = L"密码 UTF-8 长度超过 1024 字节上限。";
            } else if (r1 == 0 || n1 == 0u) {
                err = L"请输入密码（不能留空）。";
            } else if (memchr(p1, 0, n1) != NULL || (n1 >= 3u && (uint8_t)p1[0] == 0xEFu && (uint8_t)p1[1] == 0xBBu && (uint8_t)p1[2] == 0xBFu)) {
                err = L"密码不能包含 NUL 字符或以 UTF-8 BOM 开头。";
            } else if (utf8_codepoints_local((const uint8_t *)p1, n1) < 12u) {
                wchar_t buf[128];
                _snwprintf(buf, 128u, L"密码至少需要 12 个 Unicode 字符（当前 %llu 个，首尾空格计入长度）。", (unsigned long long)utf8_codepoints_local((const uint8_t *)p1, n1));
                set_status_error(ctx, hwnd, buf);
                SecureZeroMemory(p1, sizeof(p1)); SecureZeroMemory(p2, sizeof(p2));
                focus_select_edit(hwnd, 101);
                return TRUE;
            } else if (r2 <= 0 || n1 != n2 || memcmp(p1, p2, n1) != 0) {
                err = L"两次输入的密码不一致，请重新确认密码。";
                bad_ctrl = 102;
            }
            if (err) {
                set_status_error(ctx, hwnd, err);
                SecureZeroMemory(p1, sizeof(p1)); SecureZeroMemory(p2, sizeof(p2));
                focus_select_edit(hwnd, bad_ctrl);
                return TRUE;
            }
            if (!ctx->out || n1 > ctx->out_cap) {
                set_status_error(ctx, hwnd, L"密码缓冲区无效，请关闭窗口重试。");
                SecureZeroMemory(p1, sizeof(p1)); SecureZeroMemory(p2, sizeof(p2));
                return TRUE;
            }
            memcpy(ctx->out, p1, n1);
            ctx->result_len = (int64_t)n1;
            SecureZeroMemory(p1, sizeof(p1)); SecureZeroMemory(p2, sizeof(p2));
            SetWindowTextW(GetDlgItem(hwnd, 101), L"");
            SetWindowTextW(GetDlgItem(hwnd, 102), L"");
            EndDialog(hwnd, 1);
            return TRUE;
        }
    }
    return FALSE;
}

__declspec(dllexport) int64_t mylifeos_host_password_prompt(const uint8_t *title, size_t title_len, const uint8_t *message, size_t message_len, uint8_t *out, size_t out_len) {
    if (!out || out_len < 1024u) return -1;
    if (GetCurrentThreadId() != g_ui_thread_id) return -1;
    if (!title || title_len == 0u || title_len > 512u || memchr(title, 0, title_len)) return -1;
    if (!message || message_len == 0u || message_len > 8192u || memchr(message, 0, message_len)) return -1;
    wchar_t *wtitle = utf8_to_utf16(title, title_len, NULL);
    wchar_t *wmsg = utf8_to_utf16(message, message_len, NULL);
    if (!wtitle || !wmsg) { free(wtitle); free(wmsg); return -1; }
    DlgBuf b;
    dlg_begin(&b, wtitle, 272u, 244u);
    if (!b.ok) { free(wtitle); free(wmsg); return -1; }
    dlg_item(&b, WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX, 14, 12, 244, 46, 100, 0x0082, wmsg);
    free(wmsg);
    free(wtitle);
    dlg_item(&b, WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX, 14, 62, 244, 14, 105, 0x0082, L"密码（至少 12 个 Unicode 字符，UTF-8 不超过 1024 字节）");
    dlg_item(&b, WS_CHILD | WS_VISIBLE | WS_TABSTOP | WS_BORDER | ES_AUTOHSCROLL | ES_PASSWORD, 14, 78, 244, 20, 101, 0x0081, NULL);
    dlg_item(&b, WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX, 14, 104, 244, 14, 106, 0x0082, L"确认密码");
    dlg_item(&b, WS_CHILD | WS_VISIBLE | WS_TABSTOP | WS_BORDER | ES_AUTOHSCROLL | ES_PASSWORD, 14, 120, 244, 20, 102, 0x0081, NULL);
    dlg_item(&b, WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_AUTOCHECKBOX, 14, 146, 244, 14, 103, 0x0080, L"显示密码");
    dlg_item(&b, WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX, 14, 166, 244, 28, 104, 0x0082, L"首尾空格与符号均属于密码，不会自动 trim；不会写入日志。");
    dlg_item(&b, WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_DEFPUSHBUTTON, 132, 206, 62, 24, IDOK, 0x0080, L"确定");
    dlg_item(&b, WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON, 200, 206, 58, 24, IDCANCEL, 0x0080, L"取消");
    VaultDlgCtx ctx;
    memset(&ctx, 0, sizeof(ctx));
    ctx.kind = 1;
    ctx.out = out;
    ctx.out_cap = out_len;
    ctx.status_id = 104;
    if (!dlg_finish(&b)) return -1;
    INT_PTR rc = DialogBoxIndirectParamW(GetModuleHandleW(NULL), (LPCDLGTEMPLATEW)b.data, g_hwnd, password_dlg_proc, (LPARAM)&ctx);
    SecureZeroMemory(b.data, b.len);
    free(b.data);
    if (rc != 1) {
        SecureZeroMemory(out, out_len);
        return rc == 0 ? 0 : -1;
    }
    return ctx.result_len;
}static void update_unlock_hint(VaultDlgCtx *ctx, HWND hwnd, int is_password) {
    ctx->status_error = 0;
    SetDlgItemTextW(hwnd, 112, is_password ? L"密码：" : L"恢复密钥（64 位小写 hex）：");
    SetDlgItemTextW(hwnd, 115, is_password
        ? L"请输入创建档案时设置的密码（非空、不超过 1024 字节）。"
        : L"请输入 64 位小写十六进制恢复密钥（0-9、a-f），勿包含空格或换行。");
    HWND st = GetDlgItem(hwnd, 115);
    if (st) InvalidateRect(st, NULL, TRUE);
}

static INT_PTR CALLBACK unlock_dlg_proc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    VaultDlgCtx *ctx = (VaultDlgCtx *)GetWindowLongPtrW(hwnd, GWLP_USERDATA);
    if (msg == WM_INITDIALOG) {
        ctx = (VaultDlgCtx *)lParam;
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, (LONG_PTR)ctx);
        dlg_theme_init(&ctx->theme, hwnd);
        CheckRadioButton(hwnd, 110, 111, 110);
        update_unlock_hint(ctx, hwnd, 1);
        SetFocus(GetDlgItem(hwnd, 113));
        return FALSE;
    }
    if (msg == WM_DESTROY) {
        if (ctx) dlg_theme_destroy(&ctx->theme);
        return TRUE;
    }
    if (!ctx) return FALSE;
    if (msg == WM_CLOSE) {
        EndDialog(hwnd, 0);
        return TRUE;
    }
    LRESULT lres = 0;
    if (msg == WM_CTLCOLORDLG || msg == WM_CTLCOLOREDIT || msg == WM_CTLCOLORSTATIC || msg == WM_CTLCOLORBTN) {
        if (dlg_handle_color(ctx, hwnd, msg, wParam, lParam, &lres)) return lres;
        return FALSE;
    }
    if (msg == WM_COMMAND) {
        int cid = LOWORD(wParam);
        int code = HIWORD(wParam);
        if ((cid == 110 || cid == 111) && code == BN_CLICKED) {
            int is_pw = cid == 110;
            SendMessageW(GetDlgItem(hwnd, 110), BM_SETCHECK, is_pw ? BST_CHECKED : BST_UNCHECKED, 0);
            SendMessageW(GetDlgItem(hwnd, 111), BM_SETCHECK, is_pw ? BST_UNCHECKED : BST_CHECKED, 0);
            SetWindowTextW(GetDlgItem(hwnd, 113), L"");
            update_unlock_hint(ctx, hwnd, is_pw);
            focus_select_edit(hwnd, 113);
            return TRUE;
        }
        if (cid == 114) {
            int show = SendMessageW(GetDlgItem(hwnd, 114), BM_GETCHECK, 0, 0) == BST_CHECKED;
            toggle_password_char(hwnd, 113, show);
            return TRUE;
        }
        if (cid == IDCANCEL) {
            EndDialog(hwnd, 0);
            return TRUE;
        }
        if (cid == IDOK) {
            int is_pw = SendMessageW(GetDlgItem(hwnd, 110), BM_GETCHECK, 0, 0) == BST_CHECKED;
            char in[1100];
            memset(in, 0, sizeof(in));
            size_t n = 0u;
            int r = read_edit_utf8(hwnd, 113, in, sizeof(in), &n);
            const wchar_t *err = NULL;
            if (is_pw) {
                if (r < 0 || n > 1024u) err = L"密码 UTF-8 长度超过 1024 字节上限。";
                else if (r == 0 || n == 0u) err = L"密码不能为空。";
                else if (memchr(in, 0, n) != NULL) err = L"密码不能包含 NUL 字符。";
            } else {
                if (!is_hex_lower_64((const uint8_t *)in, r > 0 ? n : 0u)) {
                    err = L"恢复密钥须为严格 64 位小写十六进制字符（0-9、a-f），请勿含大写、空格或其他符号。";
                }
            }
            if (err) {
                set_status_error(ctx, hwnd, err);
                SecureZeroMemory(in, sizeof(in));
                focus_select_edit(hwnd, 113);
                return TRUE;
            }
            if (!ctx->out || !ctx->mode_out || n > ctx->out_cap) {
                set_status_error(ctx, hwnd, L"输入缓冲区无效，请关闭窗口重试。");
                SecureZeroMemory(in, sizeof(in));
                return TRUE;
            }
            *ctx->mode_out = is_pw ? 1 : 2;
            memcpy(ctx->out, in, n);
            ctx->result_len = (int64_t)n;
            SecureZeroMemory(in, sizeof(in));
            SetWindowTextW(GetDlgItem(hwnd, 113), L"");
            EndDialog(hwnd, 1);
            return TRUE;
        }
    }
    return FALSE;
}

__declspec(dllexport) int64_t mylifeos_host_unlock_prompt(const uint8_t *title, size_t title_len, const uint8_t *message, size_t message_len, int32_t *mode, uint8_t *out, size_t out_len) {
    if (!mode || !out || out_len < 1024u) return -1;
    *mode = 0;
    if (GetCurrentThreadId() != g_ui_thread_id) return -1;
    if (!title || title_len == 0u || title_len > 512u || memchr(title, 0, title_len)) return -1;
    if (!message || message_len == 0u || message_len > 8192u || memchr(message, 0, message_len)) return -1;
    wchar_t *wtitle = utf8_to_utf16(title, title_len, NULL);
    wchar_t *wmsg = utf8_to_utf16(message, message_len, NULL);
    if (!wtitle || !wmsg) { free(wtitle); free(wmsg); return -1; }
    DlgBuf b;
    dlg_begin(&b, wtitle, 272u, 214u);
    if (!b.ok) { free(wtitle); free(wmsg); return -1; }
    dlg_item(&b, WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX, 14, 12, 244, 42, 100, 0x0082, wmsg);
    free(wmsg); free(wtitle);
    dlg_item(&b, WS_CHILD | WS_VISIBLE | WS_TABSTOP | WS_GROUP | BS_AUTORADIOBUTTON, 14, 58, 110, 16, 110, 0x0080, L"使用密码");
    dlg_item(&b, WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_AUTORADIOBUTTON, 128, 58, 124, 16, 111, 0x0080, L"使用恢复密钥");
    dlg_item(&b, WS_CHILD | WS_VISIBLE | WS_GROUP | SS_LEFT | SS_NOPREFIX, 14, 80, 244, 14, 112, 0x0082, L"密码：");
    dlg_item(&b, WS_CHILD | WS_VISIBLE | WS_TABSTOP | WS_GROUP | WS_BORDER | ES_AUTOHSCROLL | ES_PASSWORD, 14, 96, 244, 20, 113, 0x0081, NULL);
    dlg_item(&b, WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_AUTOCHECKBOX, 14, 121, 244, 14, 114, 0x0080, L"显示输入内容");
    dlg_item(&b, WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX, 14, 141, 244, 30, 115, 0x0082, L"");
    dlg_item(&b, WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_DEFPUSHBUTTON, 132, 178, 62, 24, IDOK, 0x0080, L"解锁");
    dlg_item(&b, WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON, 200, 178, 58, 24, IDCANCEL, 0x0080, L"取消");
    VaultDlgCtx ctx;
    memset(&ctx, 0, sizeof(ctx));
    ctx.kind = 2;
    ctx.out = out;
    ctx.out_cap = out_len;
    ctx.mode_out = mode;
    ctx.status_id = 115;
    if (!dlg_finish(&b)) return -1;
    INT_PTR rc = DialogBoxIndirectParamW(GetModuleHandleW(NULL), (LPCDLGTEMPLATEW)b.data, g_hwnd, unlock_dlg_proc, (LPARAM)&ctx);
    SecureZeroMemory(b.data, b.len);
    free(b.data);
    if (rc != 1) {
        *mode = 0;
        SecureZeroMemory(out, out_len);
        return rc == 0 ? 0 : -1;
    }
    return ctx.result_len;
}

static int copy_text_excluding_clipboard_cloud(HWND owner, const wchar_t *text) {
    if (!text || wcslen(text) != 64u) return 0;
    UINT fmt_excl = RegisterClipboardFormatW(L"ExcludeClipboardContentFromMonitorProcessing");
    UINT fmt_hist = RegisterClipboardFormatW(L"CanIncludeInClipboardHistory");
    UINT fmt_cloud = RegisterClipboardFormatW(L"CanUploadToCloudClipboard");
    if (fmt_excl == 0u || fmt_hist == 0u || fmt_cloud == 0u) return 0;

    size_t tbytes = 65u * sizeof(wchar_t);
    HGLOBAL h_text = GlobalAlloc(GMEM_MOVEABLE, tbytes);
    HGLOBAL h_excl = GlobalAlloc(GMEM_MOVEABLE, sizeof(DWORD));
    HGLOBAL h_hist = GlobalAlloc(GMEM_MOVEABLE, sizeof(DWORD));
    HGLOBAL h_cloud = GlobalAlloc(GMEM_MOVEABLE, sizeof(DWORD));
    if (!h_text || !h_excl || !h_hist || !h_cloud) {
        if (h_text) GlobalFree(h_text);
        if (h_excl) GlobalFree(h_excl);
        if (h_hist) GlobalFree(h_hist);
        if (h_cloud) GlobalFree(h_cloud);
        return 0;
    }
    void *pt = GlobalLock(h_text);
    void *pe = GlobalLock(h_excl);
    void *ph = GlobalLock(h_hist);
    void *pc = GlobalLock(h_cloud);
    if (!pt || !pe || !ph || !pc) {
        if (pt) GlobalUnlock(h_text);
        if (pe) GlobalUnlock(h_excl);
        if (ph) GlobalUnlock(h_hist);
        if (pc) GlobalUnlock(h_cloud);
        GlobalFree(h_text); GlobalFree(h_excl); GlobalFree(h_hist); GlobalFree(h_cloud);
        return 0;
    }
    memcpy(pt, text, tbytes);
    ((uint32_t *)pe)[0] = 0u;
    ((uint32_t *)ph)[0] = 0u;
    ((uint32_t *)pc)[0] = 0u;
    GlobalUnlock(h_text); GlobalUnlock(h_excl); GlobalUnlock(h_hist); GlobalUnlock(h_cloud);

    if (!OpenClipboard(owner)) {
        GlobalFree(h_text); GlobalFree(h_excl); GlobalFree(h_hist); GlobalFree(h_cloud);
        return 0;
    }
    EmptyClipboard();
    int ok_text = SetClipboardData(CF_UNICODETEXT, h_text) != NULL;
    int ok_excl = SetClipboardData(fmt_excl, h_excl) != NULL;
    int ok_hist = SetClipboardData(fmt_hist, h_hist) != NULL;
    int ok_cloud = SetClipboardData(fmt_cloud, h_cloud) != NULL;
    int all_ok = ok_text && ok_excl && ok_hist && ok_cloud &&
        IsClipboardFormatAvailable(CF_UNICODETEXT) &&
        IsClipboardFormatAvailable(fmt_excl) &&
        IsClipboardFormatAvailable(fmt_hist) &&
        IsClipboardFormatAvailable(fmt_cloud);
    if (!all_ok) {
        EmptyClipboard();
        CloseClipboard();
        if (!ok_text) GlobalFree(h_text);
        if (!ok_excl) GlobalFree(h_excl);
        if (!ok_hist) GlobalFree(h_hist);
        if (!ok_cloud) GlobalFree(h_cloud);
        return 0;
    }
    CloseClipboard();
    return 1;
}

static INT_PTR CALLBACK recovery_dlg_proc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    VaultDlgCtx *ctx = (VaultDlgCtx *)GetWindowLongPtrW(hwnd, GWLP_USERDATA);
    if (msg == WM_INITDIALOG) {
        ctx = (VaultDlgCtx *)lParam;
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, (LONG_PTR)ctx);
        dlg_theme_init(&ctx->theme, hwnd);
        EnableWindow(GetDlgItem(hwnd, IDOK), FALSE);
        SetFocus(GetDlgItem(hwnd, 124));
        return FALSE;
    }
    if (msg == WM_DESTROY) {
        if (ctx) dlg_theme_destroy(&ctx->theme);
        return TRUE;
    }
    if (!ctx) return FALSE;
    if (msg == WM_CLOSE) {
        EndDialog(hwnd, 0);
        return TRUE;
    }
    LRESULT lres = 0;
    if (msg == WM_CTLCOLORDLG || msg == WM_CTLCOLOREDIT || msg == WM_CTLCOLORSTATIC || msg == WM_CTLCOLORBTN) {
        if (dlg_handle_color(ctx, hwnd, msg, wParam, lParam, &lres)) return lres;
        return FALSE;
    }
    if (msg == WM_COMMAND) {
        int cid = LOWORD(wParam);
        if (cid == 124) {
            int copied = copy_text_excluding_clipboard_cloud(hwnd, ctx->rec_key);
            HWND st = GetDlgItem(hwnd, 122);
            if (copied) {
                ctx->status_error = 0;
                SetDlgItemTextW(hwnd, 122, L"已复制（带历史/云同步排除标记）。粘贴到离线介质后请立即清空剪贴板。");
                SetFocus(GetDlgItem(hwnd, 121));
            } else {
                set_status_error(ctx, hwnd, L"复制失败或未打上排除标记，已拒绝本次复制（未保留未受保护的剪贴板内容），请重试。");
            }
            if (st) InvalidateRect(st, NULL, TRUE);
            return TRUE;
        }
        if (cid == 121) {
            int checked = SendMessageW(GetDlgItem(hwnd, 121), BM_GETCHECK, 0, 0) == BST_CHECKED;
            EnableWindow(GetDlgItem(hwnd, IDOK), checked ? TRUE : FALSE);
            set_status_error(ctx, hwnd, checked
                ? L"已勾选确认，点击「确认已离线保存」继续。"
                : L"未勾选离线保存确认，暂不能进入档案。");
            HWND st = GetDlgItem(hwnd, 122);
            if (st) InvalidateRect(st, NULL, TRUE);
            if (checked) SetFocus(GetDlgItem(hwnd, IDOK));
            return TRUE;
        }
        if (cid == IDCANCEL) {
            EndDialog(hwnd, 0);
            return TRUE;
        }
        if (cid == IDOK) {
            if (SendMessageW(GetDlgItem(hwnd, 121), BM_GETCHECK, 0, 0) != BST_CHECKED) {
                set_status_error(ctx, hwnd, L"必须先勾选已离线保存恢复密钥的确认项。");
                return TRUE;
            }
            EndDialog(hwnd, 1);
            return TRUE;
        }
    }
    return FALSE;
}

__declspec(dllexport) int32_t mylifeos_host_show_recovery(const uint8_t *recovery, size_t recovery_len) {
    if (!is_hex_lower_64(recovery, recovery_len)) return -1;
    if (GetCurrentThreadId() != g_ui_thread_id) return -1;
    wchar_t hex_w[65];
    for (size_t i = 0; i < 64u; i++) hex_w[i] = (wchar_t)recovery[i];
    hex_w[64] = L'\0';
    wchar_t disp_w[68];
    for (size_t i = 0; i < 32u; i++) disp_w[i] = hex_w[i];
    disp_w[32] = L'\r'; disp_w[33] = L'\n';
    for (size_t i = 32u; i < 64u; i++) disp_w[i + 2u] = hex_w[i];
    disp_w[66] = L'\0';
    DlgBuf b;
    dlg_begin(&b, L"保存恢复密钥（仅显示一次）", 272u, 262u);
    if (!b.ok) { SecureZeroMemory(hex_w, sizeof(hex_w)); SecureZeroMemory(disp_w, sizeof(disp_w)); free(b.data); return -1; }
    dlg_item(&b, WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX, 14, 10, 244, 70, 100, 0x0082,
        L"恢复密钥仅显示这一次，密码解锁不会再次显示。密码与恢复密钥同时遗失将无法找回。\n请点击下方按钮复制并粘贴到离线介质（已排除剪贴板历史和云同步）。\n注意：剪贴板仍可能被其他程序读取，粘贴后请立即清空剪贴板；勿截图或存明文文件。");
    dlg_item(&b, WS_CHILD | WS_VISIBLE | WS_BORDER | SS_LEFT | SS_NOPREFIX, 14, 84, 244, 32, 120, 0x0082, disp_w);
    SecureZeroMemory(disp_w, sizeof(disp_w));
    dlg_item(&b, WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON, 14, 121, 96, 23, 124, 0x0080, L"复制恢复密钥");
    dlg_item(&b, WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX, 14, 148, 244, 14, 123, 0x0082, L"上下两行合为完整 64 位密钥；仅上方专用按钮复制连续原文。");
    dlg_item(&b, WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_AUTOCHECKBOX, 14, 166, 244, 26, 121, 0x0080, L"我已将恢复密钥离线保存到安全位置（未存入本机明文文件或截图）");
    dlg_item(&b, WS_CHILD | WS_VISIBLE | SS_LEFT | SS_NOPREFIX, 14, 196, 244, 24, 122, 0x0082, L"请先复制离线保存（或手动抄录）并勾选上方确认项。");
    dlg_item(&b, WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_DEFPUSHBUTTON, 118, 226, 86, 24, IDOK, 0x0080, L"确认已离线保存");
    dlg_item(&b, WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON, 210, 226, 48, 24, IDCANCEL, 0x0080, L"取消");
    VaultDlgCtx ctx;
    memset(&ctx, 0, sizeof(ctx));
    ctx.kind = 3;
    ctx.status_id = 122;
    ctx.special_static_id = 120;
    memcpy(ctx.rec_key, hex_w, sizeof(ctx.rec_key));
    SecureZeroMemory(hex_w, sizeof(hex_w));
    if (!dlg_finish(&b)) { SecureZeroMemory(&ctx, sizeof(ctx)); return -1; }
    INT_PTR rc = DialogBoxIndirectParamW(GetModuleHandleW(NULL), (LPCDLGTEMPLATEW)b.data, g_hwnd, recovery_dlg_proc, (LPARAM)&ctx);
    SecureZeroMemory(&ctx, sizeof(ctx));
    SecureZeroMemory(b.data, b.len);
    free(b.data);
    if (rc == 1) return 1;
    if (rc == 0) return 0;
    return -1;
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
        SecureZeroMemory(utf8, len);
        free(utf8);
        return;
    }
    RequestCheck check;
    validate_request(utf8, len, &check);
    if (!check.ok) {
        post_fallback(check.id, check.error);
        SecureZeroMemory(utf8, len);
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
    SecureZeroMemory(utf8, len);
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
                if (utf8) SecureZeroMemory(utf8, len);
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
        shutdown_core_session();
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
        shutdown_core_session();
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
        shutdown_core_session();
        CoUninitialize();
        return 2;
    }
    if (mylifeos_ai_init(g_hwnd, WM_APP_AI_EVENT, ai_emit_web_message) != 0) {
        DestroyWindow(g_hwnd);
        shutdown_core_session();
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
    shutdown_core_session();
    CoUninitialize();
    return g_exit_code;
}
#endif
