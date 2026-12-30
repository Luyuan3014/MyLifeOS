#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <wincred.h>
#include <winhttp.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

#include "ai_bridge.h"

#define AI_PARSED_HOST_MAX 256u

typedef struct ParsedBaseUrl {
    int secure;
    int hasPort;
    unsigned port;
    char host[AI_PARSED_HOST_MAX];
    char path[MYLIFEOS_AI_MAX_BASE_URL + 1u];
    char canonical[MYLIFEOS_AI_MAX_BASE_URL + 1u];
} ParsedBaseUrl;

typedef struct AiSnapshot {
    int present;
    int hasKey;
    char baseUrl[MYLIFEOS_AI_MAX_BASE_URL + 1u];
    char model[MYLIFEOS_AI_MAX_MODEL + 1u];
    char apiKey[MYLIFEOS_AI_MAX_API_KEY + 1u];
    size_t apiKeyLen;
} AiSnapshot;

static int valid_api_key(const char *key, size_t len);
static int parse_base_url(const char *input, ParsedBaseUrl *out, char *error, size_t error_cap);

static void set_error(char *error, size_t cap, const char *message) {
    if (!error || cap == 0u) return;
    size_t n = strlen(message);
    if (n >= cap) n = cap - 1u;
    memcpy(error, message, n);
    error[n] = '\0';
}

static int hex_value(char ch) {
    if (ch >= '0' && ch <= '9') return ch - '0';
    if (ch >= 'a' && ch <= 'f') return ch - 'a' + 10;
    if (ch >= 'A' && ch <= 'F') return ch - 'A' + 10;
    return -1;
}

static int validate_model(const char *model, char *error, size_t error_cap) {
    if (!model) {
        set_error(error, error_cap, "模型名称不能为空。");
        return -1;
    }
    size_t n = strlen(model);
    if (n == 0u) {
        set_error(error, error_cap, "模型名称不能为空。");
        return -1;
    }
    if (n > MYLIFEOS_AI_MAX_MODEL) {
        set_error(error, error_cap, "模型名称过长。");
        return -1;
    }
    for (size_t i = 0u; i < n; i++) {
        unsigned char ch = (unsigned char)model[i];
        if (ch < 0x20u || ch == 0x7Fu) {
            set_error(error, error_cap, "模型名称无效。");
            return -1;
        }
    }
    return 0;
}

static int ai_credential_target(wchar_t *out, size_t cap) {
    wchar_t base[128];
    base[0] = L'\0';
    DWORD n = GetEnvironmentVariableW(L"MYLIFEOS_AI_CREDENTIAL_TARGET", base, (DWORD)(sizeof(base) / sizeof(base[0])));
    int use = 0;
    if (n > 0u && n < (DWORD)(sizeof(base) / sizeof(base[0]))) {
        static const wchar_t prefix[] = L"MyLifeOS.AI.Test.";
        const size_t plen = (sizeof(prefix) / sizeof(prefix[0])) - 1u;
        if ((size_t)n > plen && _wcsnicmp(base, prefix, plen) == 0) {
            use = 1;
            for (DWORD i = 0u; i < n; i++) {
                wchar_t ch = base[i];
                int ok = (ch >= L'A' && ch <= L'Z') || (ch >= L'a' && ch <= L'z') ||
                    (ch >= L'0' && ch <= L'9') || ch == L'.' || ch == L'-' || ch == L'_';
                if (!ok) {
                    use = 0;
                    break;
                }
            }
        }
    }
    if (!use) wcscpy(base, L"MyLifeOS.AI");
    if (wcslen(base) >= cap) return 0;
    wcscpy(out, base);
    return 1;
}

static int cred_read(const wchar_t *target, uint8_t **out, size_t *out_len, int *found) {
    *out = NULL;
    *out_len = 0u;
    *found = 0;
    PCREDENTIALW cred = NULL;
    if (!CredReadW(target, CRED_TYPE_GENERIC, 0u, &cred)) {
        DWORD err = GetLastError();
        if (err == ERROR_NOT_FOUND) return 0;
        return -1;
    }
    if (!cred) return -1;
    size_t n = cred->CredentialBlobSize;
    if (n > 0u && !cred->CredentialBlob) {
        CredFree(cred);
        return -1;
    }
    uint8_t *buf = (uint8_t *)malloc(n + 1u);
    if (!buf) {
        CredFree(cred);
        return -1;
    }
    if (n > 0u) memcpy(buf, cred->CredentialBlob, n);
    buf[n] = 0;
    CredFree(cred);
    *out = buf;
    *out_len = n;
    *found = 1;
    return 0;
}

static int cred_write(const wchar_t *target, const void *data, size_t len) {
    if (len > CRED_MAX_CREDENTIAL_BLOB_SIZE) return -1;
    CREDENTIALW cred;
    ZeroMemory(&cred, sizeof(cred));
    cred.Type = CRED_TYPE_GENERIC;
    cred.TargetName = (LPWSTR)target;
    cred.UserName = (LPWSTR)L"MyLifeOS";
    cred.CredentialBlobSize = (DWORD)len;
    cred.CredentialBlob = (LPBYTE)data;
    cred.Persist = CRED_PERSIST_LOCAL_MACHINE;
    return CredWriteW(&cred, 0u) ? 0 : -1;
}

static int cred_delete(const wchar_t *target) {
    if (CredDeleteW(target, CRED_TYPE_GENERIC, 0u)) return 0;
    DWORD err = GetLastError();
    return err == ERROR_NOT_FOUND ? 0 : -1;
}

static void ai_snapshot_clear(AiSnapshot *snap) {
    SecureZeroMemory(snap, sizeof(*snap));
}

static int load_snapshot(AiSnapshot *snap) {
    memset(snap, 0, sizeof(*snap));
    wchar_t target[160];
    if (!ai_credential_target(target, sizeof(target) / sizeof(target[0]))) return -1;
    uint8_t *blob = NULL;
    size_t len = 0u;
    int found = 0;
    if (cred_read(target, &blob, &len, &found) != 0) return -1;
    if (!found) return 0;
    static const char magic[] = "MLAI1\n";
    const size_t magic_len = 6u;
    int ok = 0;
    if (blob && len > magic_len && len <= CRED_MAX_CREDENTIAL_BLOB_SIZE &&
        memcmp(blob, magic, magic_len) == 0 && memchr(blob, 0, len) == NULL) {
        const char *s = (const char *)blob + magic_len;
        size_t rest = len - magic_len;
        const char *nl1 = (const char *)memchr(s, '\n', rest);
        if (nl1) {
            size_t url_len = (size_t)(nl1 - s);
            const char *model_s = nl1 + 1;
            size_t model_rest = rest - url_len - 1u;
            const char *nl2 = (const char *)memchr(model_s, '\n', model_rest);
            if (nl2) {
                size_t model_len = (size_t)(nl2 - model_s);
                const char *key_s = nl2 + 1;
                size_t key_len = model_rest - model_len - 1u;
                if (url_len > 0u && url_len <= MYLIFEOS_AI_MAX_BASE_URL &&
                    model_len > 0u && model_len <= MYLIFEOS_AI_MAX_MODEL &&
                    key_len <= MYLIFEOS_AI_MAX_API_KEY) {
                    char tmp_url[MYLIFEOS_AI_MAX_BASE_URL + 1u];
                    char tmp_model[MYLIFEOS_AI_MAX_MODEL + 1u];
                    memcpy(tmp_url, s, url_len);
                    tmp_url[url_len] = '\0';
                    memcpy(tmp_model, model_s, model_len);
                    tmp_model[model_len] = '\0';
                    ParsedBaseUrl parsed;
                    char ignored[8];
                    if (parse_base_url(tmp_url, &parsed, ignored, sizeof(ignored)) == 0 &&
                        strcmp(parsed.canonical, tmp_url) == 0 &&
                        validate_model(tmp_model, ignored, sizeof(ignored)) == 0 &&
                        (key_len == 0u || valid_api_key(key_s, key_len))) {
                        memcpy(snap->baseUrl, tmp_url, url_len + 1u);
                        memcpy(snap->model, tmp_model, model_len + 1u);
                        if (key_len > 0u) {
                            memcpy(snap->apiKey, key_s, key_len);
                            snap->apiKey[key_len] = '\0';
                            snap->apiKeyLen = key_len;
                            snap->hasKey = 1;
                        }
                        snap->present = 1;
                        ok = 1;
                    }
                }
            }
        }
    }
    if (blob) {
        SecureZeroMemory(blob, len);
        free(blob);
    }
    if (!ok) ai_snapshot_clear(snap);
    return 0;
}

int32_t mylifeos_ai_get_config(AiConfigView *out, char *error, size_t error_cap) {
    if (!out) return -1;
    memset(out, 0, sizeof(*out));
    AiSnapshot snap;
    if (load_snapshot(&snap) != 0) {
        set_error(error, error_cap, "无法读取 AI 配置，请重试。");
        return -1;
    }
    if (snap.present) {
        memcpy(out->baseUrl, snap.baseUrl, sizeof(out->baseUrl));
        memcpy(out->model, snap.model, sizeof(out->model));
        out->hasKey = snap.hasKey;
    }
    ai_snapshot_clear(&snap);
    return 0;
}

int32_t mylifeos_ai_configure(
    const char *baseUrl,
    const char *model,
    const char *apiKey,
    int apiKeyIsNull,
    AiConfigView *out,
    char *error,
    size_t error_cap
) {
    if (!out || !baseUrl || !model) {
        set_error(error, error_cap, "请求参数无效。");
        return -1;
    }
    memset(out, 0, sizeof(*out));
    if (strlen(baseUrl) > MYLIFEOS_AI_MAX_BASE_URL) {
        set_error(error, error_cap, "服务地址过长。");
        return -1;
    }
    if (strlen(model) > MYLIFEOS_AI_MAX_MODEL) {
        set_error(error, error_cap, "模型名称过长。");
        return -1;
    }
    wchar_t target[160];
    if (!ai_credential_target(target, sizeof(target) / sizeof(target[0]))) {
        set_error(error, error_cap, "无法保存 AI 配置，请重试。");
        return -1;
    }
    if (baseUrl[0] == '\0') {
        if (model[0] != '\0' || (!apiKeyIsNull && apiKey && apiKey[0] != '\0')) {
            set_error(error, error_cap, "服务地址不能为空。");
            return -1;
        }
        if (cred_delete(target) != 0) {
            set_error(error, error_cap, "无法清除 AI 配置，请重试。");
            return -1;
        }
        return 0;
    }
    ParsedBaseUrl parsed;
    if (parse_base_url(baseUrl, &parsed, error, error_cap) != 0) return -1;
    if (validate_model(model, error, error_cap) != 0) return -1;
    if (!apiKeyIsNull && apiKey && apiKey[0] != '\0') {
        size_t klen = strlen(apiKey);
        if (klen > MYLIFEOS_AI_MAX_API_KEY) {
            set_error(error, error_cap, "密钥过长。");
            return -1;
        }
        if (!valid_api_key(apiKey, klen)) {
            set_error(error, error_cap, "密钥格式无效。");
            return -1;
        }
    }
    AiSnapshot current;
    if (load_snapshot(&current) != 0) {
        set_error(error, error_cap, "无法读取 AI 配置，请重试。");
        return -1;
    }
    char newKey[MYLIFEOS_AI_MAX_API_KEY + 1u];
    size_t newKeyLen = 0u;
    if (apiKeyIsNull) {
        if (!current.present || strcmp(parsed.canonical, current.baseUrl) != 0) {
            ai_snapshot_clear(&current);
            set_error(error, error_cap, "更换服务地址时请重新填写密钥。");
            return -1;
        }
        if (current.hasKey) {
            newKeyLen = current.apiKeyLen;
            memcpy(newKey, current.apiKey, newKeyLen);
            newKey[newKeyLen] = '\0';
        }
    } else if (apiKey && apiKey[0] != '\0') {
        newKeyLen = strlen(apiKey);
        memcpy(newKey, apiKey, newKeyLen);
        newKey[newKeyLen] = '\0';
    }
    ai_snapshot_clear(&current);
    size_t url_len = strlen(parsed.canonical);
    size_t model_len = strlen(model);
    size_t blob_len = 6u + url_len + 1u + model_len + 1u + newKeyLen;
    if (blob_len > CRED_MAX_CREDENTIAL_BLOB_SIZE) {
        SecureZeroMemory(newKey, sizeof(newKey));
        set_error(error, error_cap, "配置内容过长，请缩短服务地址、模型名称或密钥。");
        return -1;
    }
    char *blob = (char *)malloc(blob_len);
    if (!blob) {
        SecureZeroMemory(newKey, sizeof(newKey));
        set_error(error, error_cap, "内存不足，无法完成 AI 请求。");
        return -1;
    }
    size_t pos = 0u;
    memcpy(blob + pos, "MLAI1\n", 6u);
    pos += 6u;
    memcpy(blob + pos, parsed.canonical, url_len);
    pos += url_len;
    blob[pos++] = '\n';
    memcpy(blob + pos, model, model_len);
    pos += model_len;
    blob[pos++] = '\n';
    if (newKeyLen > 0u) {
        memcpy(blob + pos, newKey, newKeyLen);
        pos += newKeyLen;
    }
    int write_rc = cred_write(target, blob, pos);
    SecureZeroMemory(blob, blob_len);
    free(blob);
    SecureZeroMemory(newKey, sizeof(newKey));
    if (write_rc != 0) {
        set_error(error, error_cap, "无法保存 AI 配置，请重试。");
        return -1;
    }
    memcpy(out->baseUrl, parsed.canonical, sizeof(out->baseUrl));
    memcpy(out->model, model, strlen(model) + 1u);
    out->hasKey = newKeyLen > 0u ? 1 : 0;
    return 0;
}

static int valid_api_key(const char *key, size_t len) {
    if (len == 0u || len > MYLIFEOS_AI_MAX_API_KEY) return 0;
    for (size_t i = 0u; i < len; i++) {
        unsigned char ch = (unsigned char)key[i];
        if (ch < 0x21u || ch > 0x7Eu) return 0;
    }
    return 1;
}

static int parse_ipv4(const char *s, size_t n, int *is_loopback) {
    unsigned values[4];
    int parts = 0;
    size_t i = 0u;
    while (i < n) {
        if (parts >= 4) return 0;
        size_t digits = 0u;
        unsigned v = 0u;
        char first = '\0';
        while (i < n && s[i] != '.') {
            if (s[i] < '0' || s[i] > '9') return 0;
            if (digits == 0u) first = s[i];
            v = v * 10u + (unsigned)(s[i] - '0');
            if (v > 255u) return 0;
            digits++;
            i++;
        }
        if (digits == 0u) return 0;
        if (digits > 1u && first == '0') return 0;
        values[parts++] = v;
        if (i < n && s[i] == '.') {
            i++;
            if (i == n) return 0;
        }
    }
    if (parts != 4) return 0;
    *is_loopback = (values[0] == 127u && values[1] == 0u && values[2] == 0u && values[3] == 1u);
    return 1;
}

static int validate_hostname(const char *s, size_t n, char *out, size_t cap) {
    if (n == 0u || n > 253u || cap <= n) return 0;
    size_t label_len = 0u;
    for (size_t i = 0u; i < n; i++) {
        unsigned char ch = (unsigned char)s[i];
        if (ch == '.') {
            if (label_len == 0u || label_len > 63u) return 0;
            if (s[i - 1u] == '-') return 0;
            out[i] = '.';
            label_len = 0u;
            continue;
        }
        int ok = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '-';
        if (!ok) return 0;
        if (ch == '-' && label_len == 0u) return 0;
        out[i] = (ch >= 'A' && ch <= 'Z') ? (char)(ch - 'A' + 'a') : (char)ch;
        label_len++;
        if (label_len > 63u) return 0;
    }
    if (label_len == 0u || s[n - 1u] == '-') return 0;
    out[n] = '\0';
    return 1;
}

static int valid_path_char(unsigned char ch) {
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9')) return 1;
    switch (ch) {
        case '-': case '.': case '_': case '~': case '/': case '%':
        case '!': case '$': case '&': case '\'': case '(': case ')':
        case '*': case '+': case ',': case ';': case '=': case ':':
            return 1;
        default:
            return 0;
    }
}

static int validate_path(const char *path, size_t n, char *out, size_t cap) {
    if (n > 0u && path[0] != '/') return 0;
    if (n >= cap) return 0;
    size_t segment_start = 0u;
    for (size_t i = 0u; i < n; i++) {
        unsigned char ch = (unsigned char)path[i];
        if (ch == '/') {
            size_t seg_len = i - segment_start;
            if ((seg_len == 1u && path[segment_start] == '.') ||
                (seg_len == 2u && path[segment_start] == '.' && path[segment_start + 1u] == '.')) {
                return 0;
            }
            segment_start = i + 1u;
            out[i] = '/';
            continue;
        }
        if (ch == '%') {
            if (i + 2u >= n) return 0;
            int hi = hex_value(path[i + 1u]);
            int lo = hex_value(path[i + 2u]);
            if (hi < 0 || lo < 0) return 0;
            unsigned v = (unsigned)((hi << 4) | lo);
            if (v < 0x20u || v == 0x7Fu) return 0;
            out[i] = '%';
            out[i + 1u] = path[i + 1u];
            out[i + 2u] = path[i + 2u];
            i += 2u;
            continue;
        }
        if (!valid_path_char(ch)) return 0;
        out[i] = (char)ch;
    }
    size_t seg_len = n - segment_start;
    if ((seg_len == 1u && n >= 1u && path[segment_start] == '.') ||
        (seg_len == 2u && n >= 2u && path[segment_start] == '.' && path[segment_start + 1u] == '.')) {
        return 0;
    }
    out[n] = '\0';
    return 1;
}

static int parse_base_url(const char *input, ParsedBaseUrl *out, char *error, size_t error_cap) {
    memset(out, 0, sizeof(*out));
    if (!input || input[0] == '\0') {
        set_error(error, error_cap, "服务地址不能为空。");
        return -1;
    }
    size_t len = strlen(input);
    if (len > MYLIFEOS_AI_MAX_BASE_URL) {
        set_error(error, error_cap, "服务地址过长。");
        return -1;
    }
    for (size_t i = 0u; i < len; i++) {
        unsigned char ch = (unsigned char)input[i];
        if (ch <= 0x20u || ch >= 0x7Fu) {
            set_error(error, error_cap, "服务地址格式无效。");
            return -1;
        }
        if (ch == '"' || ch == '<' || ch == '>' || ch == '\\' || ch == '^' || ch == '`' ||
            ch == '{' || ch == '|' || ch == '}' || ch == '?' || ch == '#' || ch == '@') {
            set_error(error, error_cap, "服务地址格式无效。");
            return -1;
        }
    }
    const char *p = input;
    int secure;
    if (_strnicmp(p, "https://", 8u) == 0) {
        secure = 1;
        p += 8u;
    } else if (_strnicmp(p, "http://", 7u) == 0) {
        secure = 0;
        p += 7u;
    } else {
        set_error(error, error_cap, "服务地址仅支持 https 或 http 回环地址。");
        return -1;
    }
    const char *slash = strchr(p, '/');
    const char *auth_end = slash ? slash : p + strlen(p);
    if (auth_end == p) {
        set_error(error, error_cap, "服务地址格式无效。");
        return -1;
    }
    const char *host_start = p;
    const char *host_end = auth_end;
    const char *port_start = NULL;
    const char *port_end = NULL;
    int bracketed = 0;
    if (*host_start == '[') {
        const char *rb = (const char *)memchr(host_start, ']', (size_t)(auth_end - host_start));
        if (!rb || rb == host_start + 1u) {
            set_error(error, error_cap, "服务地址格式无效。");
            return -1;
        }
        size_t inner = (size_t)(rb - (host_start + 1u));
        if (inner != 3u || memcmp(host_start + 1u, "::1", 3u) != 0) {
            set_error(error, error_cap, "服务地址格式无效。");
            return -1;
        }
        if (secure) {
            set_error(error, error_cap, "服务地址格式无效。");
            return -1;
        }
        host_start += 1u;
        host_end = rb;
        bracketed = 1;
        if (rb + 1u < auth_end) {
            if (rb[1] != ':') {
                set_error(error, error_cap, "服务地址格式无效。");
                return -1;
            }
            port_start = rb + 2u;
            port_end = auth_end;
        }
    } else {
        const char *colon = (const char *)memchr(host_start, ':', (size_t)(auth_end - host_start));
        if (colon) {
            host_end = colon;
            port_start = colon + 1u;
            port_end = auth_end;
            if (memchr(port_start, ':', (size_t)(port_end - port_start)) != NULL) {
                set_error(error, error_cap, "服务地址格式无效。");
                return -1;
            }
        }
    }
    size_t host_len = (size_t)(host_end - host_start);
    if (host_len == 0u || host_len >= sizeof(out->host)) {
        set_error(error, error_cap, "服务地址格式无效。");
        return -1;
    }
    int loopback = 0;
    if (bracketed) {
        memcpy(out->host, "::1", 4u);
        loopback = 1;
    } else {
        int all_digits_dots = 1;
        for (size_t i = 0u; i < host_len; i++) {
            char ch = host_start[i];
            if (!((ch >= '0' && ch <= '9') || ch == '.')) {
                all_digits_dots = 0;
                break;
            }
        }
        if (all_digits_dots) {
            char ipv4[32];
            if (host_len >= sizeof(ipv4)) {
                set_error(error, error_cap, "服务地址格式无效。");
                return -1;
            }
            memcpy(ipv4, host_start, host_len);
            ipv4[host_len] = '\0';
            if (!parse_ipv4(ipv4, host_len, &loopback)) {
                set_error(error, error_cap, "服务地址格式无效。");
                return -1;
            }
            memcpy(out->host, ipv4, host_len + 1u);
        } else {
            if (!validate_hostname(host_start, host_len, out->host, sizeof(out->host))) {
                set_error(error, error_cap, "服务地址格式无效。");
                return -1;
            }
            loopback = strcmp(out->host, "localhost") == 0;
        }
    }
    if (!secure && !loopback) {
        set_error(error, error_cap, "HTTP 仅允许本机回环地址。");
        return -1;
    }
    if (port_start) {
        if (port_start == port_end) {
            set_error(error, error_cap, "服务地址格式无效。");
            return -1;
        }
        unsigned port = 0u;
        for (const char *q = port_start; q < port_end; q++) {
            if (*q < '0' || *q > '9') {
                set_error(error, error_cap, "服务地址格式无效。");
                return -1;
            }
            port = port * 10u + (unsigned)(*q - '0');
            if (port > 65535u) {
                set_error(error, error_cap, "服务地址格式无效。");
                return -1;
            }
        }
        if (port == 0u) {
            set_error(error, error_cap, "服务地址格式无效。");
            return -1;
        }
        out->hasPort = 1;
        out->port = port;
    } else {
        out->hasPort = 0;
        out->port = secure ? 443u : 80u;
    }
    const char *path = slash ? slash : "";
    size_t path_len = strlen(path);
    while (path_len > 0u && path[path_len - 1u] == '/') path_len--;
    char path_buf[MYLIFEOS_AI_MAX_BASE_URL + 1u];
    if (!validate_path(path, path_len, path_buf, sizeof(path_buf))) {
        set_error(error, error_cap, "服务地址格式无效。");
        return -1;
    }
    memcpy(out->path, path_buf, path_len + 1u);
    out->secure = secure;
    char port_buf[16];
    port_buf[0] = '\0';
    if (out->hasPort) _snprintf(port_buf, sizeof(port_buf), ":%u", out->port);
    port_buf[sizeof(port_buf) - 1u] = '\0';
    int n = _snprintf(
        out->canonical,
        sizeof(out->canonical),
        "%s://%s%s%s%s%s",
        secure ? "https" : "http",
        bracketed ? "[" : "",
        out->host,
        bracketed ? "]" : "",
        port_buf,
        path_buf
    );
    if (n < 0 || (size_t)n >= sizeof(out->canonical)) {
        set_error(error, error_cap, "服务地址过长。");
        return -1;
    }
    return 0;
}

#ifndef MYLIFEOS_AI_TIMEOUT_MS
#define MYLIFEOS_AI_TIMEOUT_MS 120000u
#endif
#ifndef MYLIFEOS_AI_IDLE_TIMEOUT_MS
#define MYLIFEOS_AI_IDLE_TIMEOUT_MS 30000u
#endif

typedef struct AiJob {
    struct AiJob *next;
    struct AiJob *all_next;
    volatile LONG refs;
    volatile LONG cancelled;
    char id[80];
    char baseUrl[MYLIFEOS_AI_MAX_BASE_URL + 1u];
    char model[MYLIFEOS_AI_MAX_MODEL + 1u];
    char *prompt;
    size_t prompt_len;
    char *apiKey;
    size_t apiKey_len;
    HANDLE thread;
    HINTERNET hRequest;
} AiJob;

typedef struct AiEvent {
    struct AiEvent *next;
    AiJob *job;
    int kind;
    char *text;
    size_t len;
} AiEvent;

static CRITICAL_SECTION g_ai_lock;
static int g_ai_lock_ready = 0;
static HWND g_ai_hwnd = NULL;
static UINT g_ai_msg = 0u;
static mylifeos_ai_emit_fn g_ai_emit = NULL;
static AiJob *g_ai_active = NULL;
static AiJob *g_ai_all = NULL;
static AiEvent *g_ai_events_head = NULL;
static AiEvent *g_ai_events_tail = NULL;
static unsigned g_ai_live = 0u;
static volatile LONG g_ai_stopping = 0;
static volatile LONG g_ai_stopped = 0;

static const char AI_ERR_TIMEOUT[] = "AI 服务响应超时。";
static const char AI_ERR_NETWORK[] = "无法连接 AI 服务，请检查网络后重试。";
static const char AI_ERR_TLS[] = "AI 服务证书校验失败。";
static const char AI_ERR_OVERSIZE[] = "AI 响应内容过长，已停止。";
static const char AI_ERR_REDIRECT[] = "AI 服务返回了重定向，已拒绝。";
static const char AI_ERR_GENERIC[] = "AI 请求失败，请重试。";
static const char AI_ERR_MEMORY[] = "内存不足，无法完成 AI 请求。";

static int ai_is_stopping(void) {
    return InterlockedCompareExchange(&g_ai_stopping, 0, 0) != 0;
}

static int ai_job_is_cancelled(AiJob *job) {
    return InterlockedCompareExchange(&job->cancelled, 0, 0) != 0;
}

static char *ai_strdup_n(const char *s, size_t n) {
    char *out = (char *)malloc(n + 1u);
    if (!out) return NULL;
    if (n > 0u) memcpy(out, s, n);
    out[n] = '\0';
    return out;
}

static char *ai_base64_encode(const uint8_t *data, size_t len, size_t *out_len) {
    static const char table[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    size_t cap = ((len + 2u) / 3u) * 4u;
    char *out = (char *)malloc(cap + 1u);
    if (!out) return NULL;
    size_t i = 0u;
    size_t j = 0u;
    while (i + 3u <= len) {
        unsigned v = ((unsigned)data[i] << 16) | ((unsigned)data[i + 1u] << 8) | (unsigned)data[i + 2u];
        out[j++] = table[(v >> 18) & 0x3Fu];
        out[j++] = table[(v >> 12) & 0x3Fu];
        out[j++] = table[(v >> 6) & 0x3Fu];
        out[j++] = table[v & 0x3Fu];
        i += 3u;
    }
    if (i < len) {
        unsigned v = (unsigned)data[i] << 16;
        if (i + 1u < len) v |= (unsigned)data[i + 1u] << 8;
        out[j++] = table[(v >> 18) & 0x3Fu];
        out[j++] = table[(v >> 12) & 0x3Fu];
        out[j++] = (i + 1u < len) ? table[(v >> 6) & 0x3Fu] : '=';
        out[j++] = '=';
    }
    out[j] = '\0';
    if (out_len) *out_len = j;
    return out;
}

static int ai_append_escaped(char *out, size_t cap, size_t *pos, const char *text) {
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
            tmp[4] = hex[ch >> 4];
            tmp[5] = hex[ch & 0x0Fu];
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

static char *ai_build_body(const char *model, const char *prompt, size_t *out_len) {
    size_t mlen = strlen(model);
    size_t plen = strlen(prompt);
    if (mlen > (SIZE_MAX - 256u) / 6u || plen > (SIZE_MAX - 256u) / 6u) return NULL;
    size_t cap = (mlen + plen) * 6u + 192u;
    char *buf = (char *)malloc(cap);
    if (!buf) return NULL;
    size_t pos = 0u;
    const char *head = "{\"model\":\"";
    size_t hn = strlen(head);
    memcpy(buf, head, hn);
    pos = hn;
    if (!ai_append_escaped(buf, cap, &pos, model)) { free(buf); return NULL; }
    const char *mid = "\",\"stream\":true,\"messages\":[{\"role\":\"user\",\"content\":\"";
    size_t mn = strlen(mid);
    if (pos + mn >= cap) { free(buf); return NULL; }
    memcpy(buf + pos, mid, mn);
    pos += mn;
    if (!ai_append_escaped(buf, cap, &pos, prompt)) { free(buf); return NULL; }
    const char *tail = "\"}]}";
    size_t tn = strlen(tail);
    if (pos + tn >= cap) { free(buf); return NULL; }
    memcpy(buf + pos, tail, tn);
    pos += tn;
    buf[pos] = '\0';
    *out_len = pos;
    return buf;
}

static void ai_winhttp_error(DWORD err, char *out, size_t cap) {
    const char *message = AI_ERR_GENERIC;
    if (err == ERROR_WINHTTP_TIMEOUT) message = AI_ERR_TIMEOUT;
    else if (err == ERROR_WINHTTP_NAME_NOT_RESOLVED || err == ERROR_WINHTTP_CANNOT_CONNECT || err == ERROR_WINHTTP_CONNECTION_ERROR) message = AI_ERR_NETWORK;
    else if (err == ERROR_WINHTTP_SECURE_FAILURE) message = AI_ERR_TLS;
    set_error(out, cap, message);
}

static int ai_timeout_part(unsigned value, unsigned limit) {
    return (int)(value < limit ? value : limit);
}

static void ai_job_retain(AiJob *job) {
    InterlockedIncrement(&job->refs);
}

static void ai_job_release(AiJob *job) {
    if (InterlockedDecrement(&job->refs) != 0) return;
    if (job->thread) CloseHandle(job->thread);
    if (job->prompt) {
        SecureZeroMemory(job->prompt, job->prompt_len);
        free(job->prompt);
    }
    if (job->apiKey) {
        SecureZeroMemory(job->apiKey, job->apiKey_len);
        free(job->apiKey);
    }
    free(job);
}

static void ai_event_free(AiEvent *ev) {
    if (!ev) return;
    if (ev->text) free(ev->text);
    if (ev->job) ai_job_release(ev->job);
    free(ev);
}

static int ai_post_event(AiJob *job, int kind, char *text, size_t len) {
    if (ai_job_is_cancelled(job) || ai_is_stopping()) {
        if (text) free(text);
        return 0;
    }
    AiEvent *ev = (AiEvent *)calloc(1u, sizeof(AiEvent));
    if (!ev) {
        if (text) free(text);
        return 0;
    }
    ev->job = job;
    ev->kind = kind;
    ev->text = text;
    ev->len = len;
    ai_job_retain(job);
    int queued = 0;
    EnterCriticalSection(&g_ai_lock);
    if (!ai_job_is_cancelled(job) && !ai_is_stopping() && g_ai_hwnd && g_ai_msg != 0u) {
        int was_empty = (g_ai_events_head == NULL);
        if (was_empty) {
            g_ai_events_head = ev;
            g_ai_events_tail = ev;
        } else {
            g_ai_events_tail->next = ev;
            g_ai_events_tail = ev;
        }
        if (!was_empty || PostMessageW(g_ai_hwnd, g_ai_msg, 0, 0)) {
            queued = 1;
        } else {
            g_ai_events_head = NULL;
            g_ai_events_tail = NULL;
        }
    }
    LeaveCriticalSection(&g_ai_lock);
    if (!queued) {
        if (text) free(text);
        ai_job_release(job);
        free(ev);
        return 0;
    }
    return 1;
}

static int ai_detach_active(AiJob *job) {
    int removed = 0;
    EnterCriticalSection(&g_ai_lock);
    AiJob **pp = &g_ai_active;
    while (*pp) {
        if (*pp == job) {
            *pp = job->next;
            job->next = NULL;
            removed = 1;
            break;
        }
        pp = &(*pp)->next;
    }
    LeaveCriticalSection(&g_ai_lock);
    return removed;
}

static int ai_register_request(AiJob *job, HINTERNET hRequest) {
    int ok = 0;
    EnterCriticalSection(&g_ai_lock);
    if (!ai_job_is_cancelled(job) && !ai_is_stopping()) {
        job->hRequest = hRequest;
        ok = 1;
    }
    LeaveCriticalSection(&g_ai_lock);
    return ok;
}

static HINTERNET ai_take_request(AiJob *job) {
    HINTERNET h = NULL;
    EnterCriticalSection(&g_ai_lock);
    h = job->hRequest;
    job->hRequest = NULL;
    LeaveCriticalSection(&g_ai_lock);
    return h;
}

static DWORD WINAPI ai_worker_main(LPVOID param) {
    AiJob *job = (AiJob *)param;
    ParsedBaseUrl url;
    char parse_error[128];
    HINTERNET hSession = NULL;
    HINTERNET hConnect = NULL;
    HINTERNET hRequest = NULL;
    char *body = NULL;
    size_t body_len = 0u;
    int result_kind = 2;
    char result_error[160];
    result_error[0] = '\0';
    ULONGLONG start = GetTickCount64();

    if (parse_base_url(job->baseUrl, &url, parse_error, sizeof(parse_error)) != 0) {
        set_error(result_error, sizeof(result_error), AI_ERR_GENERIC);
        goto finish;
    }
    DWORD access_type = url.secure ? WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY : WINHTTP_ACCESS_TYPE_NO_PROXY;
    hSession = WinHttpOpen(L"MyLifeOS/0.3", access_type, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!hSession && url.secure) {
        hSession = WinHttpOpen(L"MyLifeOS/0.3", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    }
    if (!hSession && url.secure) {
        hSession = WinHttpOpen(L"MyLifeOS/0.3", WINHTTP_ACCESS_TYPE_NO_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    }
    if (!hSession) {
        set_error(result_error, sizeof(result_error), AI_ERR_GENERIC);
        goto finish;
    }
    int resolve_ms = ai_timeout_part(10000u, MYLIFEOS_AI_TIMEOUT_MS);
    int connect_ms = ai_timeout_part(15000u, MYLIFEOS_AI_TIMEOUT_MS);
    int send_ms = ai_timeout_part(30000u, MYLIFEOS_AI_TIMEOUT_MS);
    int recv_ms = ai_timeout_part(MYLIFEOS_AI_IDLE_TIMEOUT_MS, MYLIFEOS_AI_TIMEOUT_MS);
    if (!WinHttpSetTimeouts(hSession, resolve_ms, connect_ms, send_ms, recv_ms)) {
        set_error(result_error, sizeof(result_error), AI_ERR_GENERIC);
        goto finish;
    }
    wchar_t host_w[AI_PARSED_HOST_MAX];
    if (strcmp(url.host, "::1") == 0) {
        wcscpy(host_w, L"[::1]");
    } else if (MultiByteToWideChar(CP_UTF8, 0, url.host, -1, host_w, (int)(sizeof(host_w) / sizeof(host_w[0]))) <= 0) {
        set_error(result_error, sizeof(result_error), AI_ERR_GENERIC);
        goto finish;
    }
    if (ai_job_is_cancelled(job) || ai_is_stopping()) goto finish;
    hConnect = WinHttpConnect(hSession, host_w, (INTERNET_PORT)url.port, 0);
    if (!hConnect) {
        set_error(result_error, sizeof(result_error), AI_ERR_GENERIC);
        goto finish;
    }
    char endpoint[MYLIFEOS_AI_MAX_BASE_URL + 32u];
    int epn = snprintf(endpoint, sizeof(endpoint), "%s/chat/completions", url.path);
    if (epn < 0 || (size_t)epn >= sizeof(endpoint)) {
        set_error(result_error, sizeof(result_error), AI_ERR_GENERIC);
        goto finish;
    }
    wchar_t path_w[MYLIFEOS_AI_MAX_BASE_URL + 32u];
    if (MultiByteToWideChar(CP_UTF8, 0, endpoint, -1, path_w, (int)(sizeof(path_w) / sizeof(path_w[0]))) <= 0) {
        set_error(result_error, sizeof(result_error), AI_ERR_GENERIC);
        goto finish;
    }
    if (ai_job_is_cancelled(job) || ai_is_stopping()) goto finish;
    DWORD flags = url.secure ? WINHTTP_FLAG_SECURE : 0u;
    hRequest = WinHttpOpenRequest(hConnect, L"POST", path_w, NULL, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags);
    if (!hRequest) {
        set_error(result_error, sizeof(result_error), AI_ERR_GENERIC);
        goto finish;
    }
    DWORD redirect_policy = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    if (!WinHttpSetOption(hRequest, WINHTTP_OPTION_REDIRECT_POLICY, &redirect_policy, sizeof(redirect_policy))) {
        set_error(result_error, sizeof(result_error), AI_ERR_GENERIC);
        goto finish;
    }
    DWORD disabled = WINHTTP_DISABLE_REDIRECTS;
    (void)WinHttpSetOption(hRequest, WINHTTP_OPTION_DISABLE_FEATURE, &disabled, sizeof(disabled));
    if (!ai_register_request(job, hRequest)) {
        WinHttpCloseHandle(hRequest);
        hRequest = NULL;
        goto finish;
    }
    body = ai_build_body(job->model, job->prompt, &body_len);
    if (!body) {
        set_error(result_error, sizeof(result_error), AI_ERR_MEMORY);
        goto finish;
    }
    char headers[MYLIFEOS_AI_MAX_API_KEY + 160u];
    int hn = snprintf(headers, sizeof(headers), "Content-Type: application/json\r\nAccept: text/event-stream, application/json\r\n");
    if (hn < 0 || (size_t)hn >= sizeof(headers)) {
        set_error(result_error, sizeof(result_error), AI_ERR_GENERIC);
        goto finish;
    }
    if (job->apiKey && job->apiKey_len > 0u) {
        int an = snprintf(headers + hn, sizeof(headers) - (size_t)hn, "Authorization: Bearer %s\r\n", job->apiKey);
        if (an < 0 || (size_t)an >= sizeof(headers) - (size_t)hn) {
            set_error(result_error, sizeof(result_error), AI_ERR_GENERIC);
            goto finish;
        }
        hn += an;
    }
    wchar_t headers_w[MYLIFEOS_AI_MAX_API_KEY + 160u];
    if (MultiByteToWideChar(CP_UTF8, 0, headers, -1, headers_w, (int)(sizeof(headers_w) / sizeof(headers_w[0]))) <= 0) {
        set_error(result_error, sizeof(result_error), AI_ERR_GENERIC);
        goto finish;
    }
    if (ai_job_is_cancelled(job) || ai_is_stopping()) goto finish;
    if (!WinHttpSendRequest(hRequest, headers_w, (DWORD)-1L, WINHTTP_NO_REQUEST_DATA, 0u, (DWORD)body_len, 0u)) {
        DWORD err = GetLastError();
        if (ai_job_is_cancelled(job) || ai_is_stopping() || err == ERROR_WINHTTP_OPERATION_CANCELLED) goto finish;
        ai_winhttp_error(err, result_error, sizeof(result_error));
        goto finish;
    }
    DWORD sent_total = 0u;
    while (sent_total < (DWORD)body_len) {
        if (ai_job_is_cancelled(job) || ai_is_stopping()) goto finish;
        DWORD written = 0u;
        if (!WinHttpWriteData(hRequest, body + sent_total, (DWORD)body_len - sent_total, &written)) {
            DWORD err = GetLastError();
            if (ai_job_is_cancelled(job) || ai_is_stopping() || err == ERROR_WINHTTP_OPERATION_CANCELLED) goto finish;
            ai_winhttp_error(err, result_error, sizeof(result_error));
            goto finish;
        }
        if (written == 0u) {
            set_error(result_error, sizeof(result_error), AI_ERR_GENERIC);
            goto finish;
        }
        sent_total += written;
    }
    if (GetTickCount64() - start >= MYLIFEOS_AI_TIMEOUT_MS) {
        set_error(result_error, sizeof(result_error), AI_ERR_TIMEOUT);
        goto finish;
    }
    if (!WinHttpReceiveResponse(hRequest, NULL)) {
        DWORD err = GetLastError();
        if (ai_job_is_cancelled(job) || ai_is_stopping() || err == ERROR_WINHTTP_OPERATION_CANCELLED) goto finish;
        ai_winhttp_error(err, result_error, sizeof(result_error));
        goto finish;
    }
    DWORD status = 0u;
    DWORD status_size = sizeof(status);
    if (!WinHttpQueryHeaders(hRequest, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX, &status, &status_size, WINHTTP_NO_HEADER_INDEX)) {
        if (ai_job_is_cancelled(job) || ai_is_stopping()) goto finish;
        set_error(result_error, sizeof(result_error), AI_ERR_GENERIC);
        goto finish;
    }
    if (status >= 300u && status < 400u) {
        set_error(result_error, sizeof(result_error), AI_ERR_REDIRECT);
        goto finish;
    }
    if (status < 200u || status >= 300u) {
        snprintf(result_error, sizeof(result_error), "AI 服务返回错误（HTTP %lu）。", (unsigned long)status);
        goto finish;
    }
    uint8_t buf[16384];
    size_t total = 0u;
    for (;;) {
        if (ai_job_is_cancelled(job) || ai_is_stopping()) goto finish;
        if (GetTickCount64() - start >= MYLIFEOS_AI_TIMEOUT_MS) {
            set_error(result_error, sizeof(result_error), AI_ERR_TIMEOUT);
            goto finish;
        }
        DWORD avail = 0u;
        if (!WinHttpQueryDataAvailable(hRequest, &avail)) {
            DWORD err = GetLastError();
            if (ai_job_is_cancelled(job) || ai_is_stopping() || err == ERROR_WINHTTP_OPERATION_CANCELLED) goto finish;
            ai_winhttp_error(err, result_error, sizeof(result_error));
            goto finish;
        }
        if (avail == 0u) break;
        while (avail > 0u) {
            if (ai_job_is_cancelled(job) || ai_is_stopping()) goto finish;
            DWORD want = avail > (DWORD)sizeof(buf) ? (DWORD)sizeof(buf) : avail;
            DWORD got = 0u;
            if (!WinHttpReadData(hRequest, buf, want, &got)) {
                DWORD err = GetLastError();
                if (ai_job_is_cancelled(job) || ai_is_stopping() || err == ERROR_WINHTTP_OPERATION_CANCELLED) goto finish;
                ai_winhttp_error(err, result_error, sizeof(result_error));
                goto finish;
            }
            if (got == 0u) {
                avail = 0u;
                break;
            }
            if (total + (size_t)got > MYLIFEOS_AI_MAX_RESPONSE_BYTES) {
                set_error(result_error, sizeof(result_error), AI_ERR_OVERSIZE);
                goto finish;
            }
            total += (size_t)got;
            size_t b64_len = 0u;
            char *b64 = ai_base64_encode(buf, (size_t)got, &b64_len);
            if (!b64) {
                set_error(result_error, sizeof(result_error), AI_ERR_MEMORY);
                goto finish;
            }
            if (!ai_post_event(job, 0, b64, b64_len)) {
                if (ai_job_is_cancelled(job) || ai_is_stopping()) goto finish;
                set_error(result_error, sizeof(result_error), AI_ERR_MEMORY);
                goto finish;
            }
            avail -= got;
            if (GetTickCount64() - start >= MYLIFEOS_AI_TIMEOUT_MS) {
                set_error(result_error, sizeof(result_error), AI_ERR_TIMEOUT);
                goto finish;
            }
        }
    }
    result_kind = 1;
finish:
    {
        HINTERNET req = ai_take_request(job);
        if (req) WinHttpCloseHandle(req);
    }
    if (hConnect) WinHttpCloseHandle(hConnect);
    if (hSession) WinHttpCloseHandle(hSession);
    if (body) {
        SecureZeroMemory(body, body_len);
        free(body);
    }
    if (ai_job_is_cancelled(job) || ai_is_stopping()) {
        if (ai_detach_active(job)) ai_job_release(job);
    } else if (result_kind == 1) {
        int posted = ai_post_event(job, 1, NULL, 0u);
        if (!posted && ai_detach_active(job)) ai_job_release(job);
    } else {
        if (result_error[0] == '\0') set_error(result_error, sizeof(result_error), AI_ERR_GENERIC);
        char *copy = ai_strdup_n(result_error, strlen(result_error));
        int posted = 0;
        if (copy) posted = ai_post_event(job, 2, copy, strlen(copy));
        if (!posted && ai_detach_active(job)) ai_job_release(job);
    }
    EnterCriticalSection(&g_ai_lock);
    {
        AiJob **pp = &g_ai_all;
        while (*pp && *pp != job) pp = &(*pp)->all_next;
        if (*pp) *pp = job->all_next;
        if (g_ai_live > 0u) g_ai_live--;
    }
    LeaveCriticalSection(&g_ai_lock);
    ai_job_release(job);
    ai_job_release(job);
    return 0;
}

int32_t mylifeos_ai_init(HWND hwnd, UINT event_message, mylifeos_ai_emit_fn emit) {
    if (!hwnd || event_message == 0u || !emit) return -1;
    if (!g_ai_lock_ready) {
        InitializeCriticalSection(&g_ai_lock);
        g_ai_lock_ready = 1;
    }
    EnterCriticalSection(&g_ai_lock);
    g_ai_hwnd = hwnd;
    g_ai_msg = event_message;
    g_ai_emit = emit;
    g_ai_active = NULL;
    g_ai_all = NULL;
    g_ai_events_head = NULL;
    g_ai_events_tail = NULL;
    g_ai_live = 0u;
    InterlockedExchange(&g_ai_stopping, 0);
    InterlockedExchange(&g_ai_stopped, 0);
    LeaveCriticalSection(&g_ai_lock);
    return 0;
}

static void ai_cancel_job(AiJob *job) {
    HINTERNET h = NULL;
    int removed = 0;
    EnterCriticalSection(&g_ai_lock);
    InterlockedExchange(&job->cancelled, 1);
    h = job->hRequest;
    job->hRequest = NULL;
    AiJob **pp = &g_ai_active;
    while (*pp) {
        if (*pp == job) {
            *pp = job->next;
            job->next = NULL;
            removed = 1;
            break;
        }
        pp = &(*pp)->next;
    }
    LeaveCriticalSection(&g_ai_lock);
    if (h) WinHttpCloseHandle(h);
    if (removed) ai_job_release(job);
}

void mylifeos_ai_stop(void) {
    if (!g_ai_lock_ready) return;
    if (InterlockedExchange(&g_ai_stopped, 1) != 0) return;
    InterlockedExchange(&g_ai_stopping, 1);
    HINTERNET close_handles[MYLIFEOS_AI_MAX_ACTIVE];
    size_t close_count = 0u;
    AiJob *wait_jobs[MYLIFEOS_AI_MAX_ACTIVE];
    size_t wait_count = 0u;
    EnterCriticalSection(&g_ai_lock);
    for (AiJob *job = g_ai_all; job; job = job->all_next) {
        InterlockedExchange(&job->cancelled, 1);
        if (job->hRequest) {
            if (close_count < MYLIFEOS_AI_MAX_ACTIVE) close_handles[close_count++] = job->hRequest;
            job->hRequest = NULL;
        }
        if (wait_count < MYLIFEOS_AI_MAX_ACTIVE) {
            ai_job_retain(job);
            wait_jobs[wait_count++] = job;
        }
    }
    LeaveCriticalSection(&g_ai_lock);
    for (size_t i = 0u; i < close_count; i++) WinHttpCloseHandle(close_handles[i]);
    ULONGLONG deadline = GetTickCount64() + 5000u;
    for (size_t i = 0u; i < wait_count; i++) {
        if (!wait_jobs[i]->thread) continue;
        ULONGLONG now = GetTickCount64();
        DWORD wait_ms = now >= deadline ? 0u : (DWORD)(deadline - now);
        (void)WaitForSingleObject(wait_jobs[i]->thread, wait_ms);
    }
    AiEvent *events = NULL;
    EnterCriticalSection(&g_ai_lock);
    events = g_ai_events_head;
    g_ai_events_head = NULL;
    g_ai_events_tail = NULL;
    AiJob *active = g_ai_active;
    g_ai_active = NULL;
    g_ai_emit = NULL;
    LeaveCriticalSection(&g_ai_lock);
    while (events) {
        AiEvent *next = events->next;
        events->next = NULL;
        ai_event_free(events);
        events = next;
    }
    while (active) {
        AiJob *next = active->next;
        active->next = NULL;
        ai_job_release(active);
        active = next;
    }
    for (size_t i = 0u; i < wait_count; i++) {
        if (!wait_jobs[i]->thread || WaitForSingleObject(wait_jobs[i]->thread, 0u) == WAIT_OBJECT_0) {
            ai_job_release(wait_jobs[i]);
        }
    }
}

void mylifeos_ai_dispatch(void) {
    for (;;) {
        AiEvent *ev = NULL;
        EnterCriticalSection(&g_ai_lock);
        ev = g_ai_events_head;
        if (ev) {
            g_ai_events_head = ev->next;
            if (!g_ai_events_head) g_ai_events_tail = NULL;
            ev->next = NULL;
        }
        LeaveCriticalSection(&g_ai_lock);
        if (!ev) return;
        AiJob *job = ev->job;
        int cancelled = ai_job_is_cancelled(job) || ai_is_stopping();
        int emit_failed = 0;
        if (!cancelled && g_ai_emit) {
            if (ev->kind == 0) {
                size_t cap = ev->len + 96u;
                char *json = (char *)malloc(cap);
                if (json) {
                    int n = snprintf(json, cap, "{\"id\":\"%s\",\"chunk\":\"%s\"}", job->id, ev->text ? ev->text : "");
                    if (n > 0 && (size_t)n < cap) {
                        if (g_ai_emit(json, (size_t)n) != 0) emit_failed = 1;
                    } else {
                        emit_failed = 1;
                    }
                    free(json);
                } else {
                    emit_failed = 1;
                }
            } else if (ev->kind == 1) {
                char json[160];
                int n = snprintf(json, sizeof(json), "{\"id\":\"%s\",\"ok\":true,\"data\":true}", job->id);
                if (n > 0 && (size_t)n < sizeof(json)) {
                    if (g_ai_emit(json, (size_t)n) != 0) emit_failed = 1;
                } else {
                    emit_failed = 1;
                }
            } else {
                char json[512];
                int n = snprintf(json, sizeof(json), "{\"id\":\"%s\",\"ok\":false,\"error\":\"%s\"}", job->id, ev->text ? ev->text : AI_ERR_GENERIC);
                if (n > 0 && (size_t)n < sizeof(json)) {
                    if (g_ai_emit(json, (size_t)n) != 0) emit_failed = 1;
                } else {
                    emit_failed = 1;
                }
            }
        }
        if (ev->kind != 0) {
            if (ai_detach_active(job)) ai_job_release(job);
        } else if (emit_failed && !cancelled) {
            ai_cancel_job(job);
        }
        ai_event_free(ev);
    }
}

static int ai_safe_id(const char *id) {
    size_t n = strlen(id);
    if (n == 0u || n >= 80u) return 0;
    for (size_t i = 0u; i < n; i++) {
        unsigned char ch = (unsigned char)id[i];
        int ok = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
            (ch >= '0' && ch <= '9') || ch == '.' || ch == '_' || ch == '-';
        if (!ok) return 0;
    }
    return 1;
}

int32_t mylifeos_ai_chat(
    const char *id,
    const char *baseUrl,
    const char *model,
    const char *prompt,
    char *error,
    size_t error_cap
) {
    if (!id || !baseUrl || !model || !prompt) {
        set_error(error, error_cap, "请求参数无效。");
        return -1;
    }
    if (!ai_safe_id(id)) {
        set_error(error, error_cap, "请求编号无效。");
        return -1;
    }
    ParsedBaseUrl parsed;
    if (parse_base_url(baseUrl, &parsed, error, error_cap) != 0) return -1;
    if (validate_model(model, error, error_cap) != 0) return -1;
    size_t prompt_len = strlen(prompt);
    if (prompt_len == 0u) {
        set_error(error, error_cap, "提示词不能为空。");
        return -1;
    }
    if (prompt_len > MYLIFEOS_AI_MAX_PROMPT_BYTES) {
        set_error(error, error_cap, "提示词过长。");
        return -1;
    }
    AiSnapshot snap;
    if (load_snapshot(&snap) != 0) {
        set_error(error, error_cap, "无法读取 AI 配置，请重试。");
        return -1;
    }
    if (!snap.present) {
        ai_snapshot_clear(&snap);
        set_error(error, error_cap, "尚未配置 AI 服务。");
        return -1;
    }
    if (strcmp(parsed.canonical, snap.baseUrl) != 0 || strcmp(model, snap.model) != 0) {
        ai_snapshot_clear(&snap);
        set_error(error, error_cap, "当前配置不匹配，请先保存配置。");
        return -1;
    }
    char *prompt_copy = ai_strdup_n(prompt, prompt_len);
    size_t key_len = snap.apiKeyLen;
    int key_found = snap.hasKey;
    char *key_copy = key_found ? ai_strdup_n(snap.apiKey, key_len) : NULL;
    ai_snapshot_clear(&snap);
    if (!prompt_copy || (key_found && !key_copy)) {
        if (prompt_copy) {
            SecureZeroMemory(prompt_copy, prompt_len);
            free(prompt_copy);
        }
        if (key_copy) {
            SecureZeroMemory(key_copy, key_len);
            free(key_copy);
        }
        set_error(error, error_cap, AI_ERR_MEMORY);
        return -1;
    }
    AiJob *job = (AiJob *)calloc(1u, sizeof(AiJob));
    if (!job) {
        SecureZeroMemory(prompt_copy, prompt_len);
        free(prompt_copy);
        if (key_copy) {
            SecureZeroMemory(key_copy, key_len);
            free(key_copy);
        }
        set_error(error, error_cap, AI_ERR_MEMORY);
        return -1;
    }
    job->refs = 3;
    job->cancelled = 0;
    memcpy(job->id, id, strlen(id) + 1u);
    memcpy(job->baseUrl, parsed.canonical, strlen(parsed.canonical) + 1u);
    memcpy(job->model, model, strlen(model) + 1u);
    job->prompt = prompt_copy;
    job->prompt_len = prompt_len;
    job->apiKey = key_copy;
    job->apiKey_len = key_copy ? key_len : 0u;

    int32_t result = 0;
    EnterCriticalSection(&g_ai_lock);
    if (ai_is_stopping()) {
        set_error(error, error_cap, "正在关闭，无法发送 AI 请求。");
        result = -1;
    } else if (g_ai_live >= MYLIFEOS_AI_MAX_ACTIVE) {
        set_error(error, error_cap, "同时进行的 AI 请求过多，请稍候重试。");
        result = -1;
    } else {
        int duplicate = 0;
        for (AiJob *j = g_ai_active; j; j = j->next) {
            if (strcmp(j->id, job->id) == 0) {
                duplicate = 1;
                break;
            }
        }
        if (duplicate) {
            set_error(error, error_cap, "请求编号重复。");
            result = -1;
        } else {
            job->next = g_ai_active;
            g_ai_active = job;
            job->all_next = g_ai_all;
            g_ai_all = job;
            g_ai_live++;
        }
    }
    LeaveCriticalSection(&g_ai_lock);
    if (result != 0) {
        SecureZeroMemory(prompt_copy, prompt_len);
        free(prompt_copy);
        if (key_copy) {
            SecureZeroMemory(key_copy, key_len);
            free(key_copy);
        }
        free(job);
        return -1;
    }
    HANDLE thread = CreateThread(NULL, 0u, ai_worker_main, job, 0u, NULL);
    if (!thread) {
        EnterCriticalSection(&g_ai_lock);
        AiJob **pp = &g_ai_active;
        while (*pp && *pp != job) pp = &(*pp)->next;
        if (*pp) *pp = job->next;
        pp = &g_ai_all;
        while (*pp && *pp != job) pp = &(*pp)->all_next;
        if (*pp) *pp = job->all_next;
        if (g_ai_live > 0u) g_ai_live--;
        LeaveCriticalSection(&g_ai_lock);
        ai_job_release(job);
        ai_job_release(job);
        ai_job_release(job);
        set_error(error, error_cap, "无法启动 AI 请求，请重试。");
        return -1;
    }
    job->thread = thread;
    return 0;
}

int32_t mylifeos_ai_cancel(const char *requestId) {
    if (!g_ai_lock_ready || !requestId) return 0;
    AiJob *job = NULL;
    EnterCriticalSection(&g_ai_lock);
    for (AiJob *j = g_ai_active; j; j = j->next) {
        if (strcmp(j->id, requestId) == 0) {
            job = j;
            ai_job_retain(job);
            break;
        }
    }
    LeaveCriticalSection(&g_ai_lock);
    if (job) {
        ai_cancel_job(job);
        ai_job_release(job);
    }
    return 0;
}
