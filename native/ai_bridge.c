#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <wincred.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

#include "ai_bridge.h"

#define AI_PARSED_HOST_MAX 256u
#define AI_CONFIG_BLOB_MAX 2048u

typedef struct ParsedBaseUrl {
    int secure;
    int hasPort;
    unsigned port;
    char host[AI_PARSED_HOST_MAX];
    char canonical[MYLIFEOS_AI_MAX_BASE_URL + 1u];
} ParsedBaseUrl;

typedef struct StoredConfig {
    int present;
    char baseUrl[MYLIFEOS_AI_MAX_BASE_URL + 1u];
    char model[MYLIFEOS_AI_MAX_MODEL + 1u];
} StoredConfig;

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

static int build_target_name(wchar_t *out, size_t cap, const wchar_t *suffix) {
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
    int written = _snwprintf(out, cap, L"%ls.%ls", base, suffix);
    if (written < 0 || (size_t)written >= cap) {
        if (cap > 0u) out[0] = L'\0';
        return 0;
    }
    out[cap - 1u] = L'\0';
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

static int load_config(StoredConfig *cfg) {
    memset(cfg, 0, sizeof(*cfg));
    wchar_t target[160];
    if (!build_target_name(target, sizeof(target) / sizeof(target[0]), L"Config")) return -1;
    uint8_t *blob = NULL;
    size_t len = 0u;
    int found = 0;
    if (cred_read(target, &blob, &len, &found) != 0) return -1;
    if (!found) return 0;
    if (blob && len > 0u && len <= AI_CONFIG_BLOB_MAX && memchr(blob, 0, len) == NULL) {
        const char *s = (const char *)blob;
        const char *nl = (const char *)memchr(s, '\n', len);
        if (nl && memchr(nl + 1, '\n', len - (size_t)(nl + 1 - s)) == NULL) {
            size_t blen = (size_t)(nl - s);
            size_t mlen = len - blen - 1u;
            if (blen > 0u && blen <= MYLIFEOS_AI_MAX_BASE_URL && mlen > 0u && mlen <= MYLIFEOS_AI_MAX_MODEL) {
                char tmpBase[MYLIFEOS_AI_MAX_BASE_URL + 1u];
                char tmpModel[MYLIFEOS_AI_MAX_MODEL + 1u];
                memcpy(tmpBase, s, blen);
                tmpBase[blen] = '\0';
                memcpy(tmpModel, nl + 1, mlen);
                tmpModel[mlen] = '\0';
                ParsedBaseUrl parsed;
                char ignored[8];
                if (parse_base_url(tmpBase, &parsed, ignored, sizeof(ignored)) == 0 &&
                    strcmp(parsed.canonical, tmpBase) == 0 &&
                    validate_model(tmpModel, ignored, sizeof(ignored)) == 0) {
                    memcpy(cfg->baseUrl, tmpBase, blen + 1u);
                    memcpy(cfg->model, tmpModel, mlen + 1u);
                    cfg->present = 1;
                }
            }
        }
    }
    free(blob);
    return 0;
}

static int load_key(char *out, size_t cap, size_t *out_len, int *found) {
    out[0] = '\0';
    *out_len = 0u;
    *found = 0;
    wchar_t target[160];
    if (!build_target_name(target, sizeof(target) / sizeof(target[0]), L"Key")) return -1;
    uint8_t *blob = NULL;
    size_t len = 0u;
    int read_found = 0;
    if (cred_read(target, &blob, &len, &read_found) != 0) return -1;
    int result = 0;
    if (read_found && blob && len > 0u && len <= MYLIFEOS_AI_MAX_API_KEY && len < cap) {
        if (valid_api_key((const char *)blob, len)) {
            memcpy(out, blob, len);
            out[len] = '\0';
            *out_len = len;
            *found = 1;
        }
    }
    if (blob) {
        SecureZeroMemory(blob, len);
        free(blob);
    }
    return result;
}

int32_t mylifeos_ai_get_config(AiConfigView *out, char *error, size_t error_cap) {
    if (!out) return -1;
    memset(out, 0, sizeof(*out));
    StoredConfig cfg;
    if (load_config(&cfg) != 0) {
        set_error(error, error_cap, "无法读取 AI 配置，请重试。");
        return -1;
    }
    if (!cfg.present) return 0;
    char key[MYLIFEOS_AI_MAX_API_KEY + 1u];
    size_t key_len = 0u;
    int key_found = 0;
    if (load_key(key, sizeof(key), &key_len, &key_found) != 0) {
        SecureZeroMemory(key, sizeof(key));
        set_error(error, error_cap, "无法读取 AI 配置，请重试。");
        return -1;
    }
    memcpy(out->baseUrl, cfg.baseUrl, sizeof(out->baseUrl));
    memcpy(out->model, cfg.model, sizeof(out->model));
    out->hasKey = key_found ? 1 : 0;
    SecureZeroMemory(key, sizeof(key));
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
    wchar_t config_target[160];
    wchar_t key_target[160];
    if (!build_target_name(config_target, sizeof(config_target) / sizeof(config_target[0]), L"Config") ||
        !build_target_name(key_target, sizeof(key_target) / sizeof(key_target[0]), L"Key")) {
        set_error(error, error_cap, "无法保存 AI 配置，请重试。");
        return -1;
    }
    if (baseUrl[0] == '\0') {
        if (model[0] != '\0' || (!apiKeyIsNull && apiKey && apiKey[0] != '\0')) {
            set_error(error, error_cap, "服务地址不能为空。");
            return -1;
        }
        if (cred_delete(key_target) != 0 || cred_delete(config_target) != 0) {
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
    StoredConfig current;
    if (load_config(&current) != 0) {
        set_error(error, error_cap, "无法读取 AI 配置，请重试。");
        return -1;
    }
    char oldKey[MYLIFEOS_AI_MAX_API_KEY + 1u];
    size_t oldKeyLen = 0u;
    int oldKeyFound = 0;
    int key_state = load_key(oldKey, sizeof(oldKey), &oldKeyLen, &oldKeyFound);
    if (key_state != 0) {
        SecureZeroMemory(oldKey, sizeof(oldKey));
        set_error(error, error_cap, "无法读取 AI 配置，请重试。");
        return -1;
    }
    const char *newKey = NULL;
    size_t newKeyLen = 0u;
    if (apiKeyIsNull) {
        if (!current.present || strcmp(parsed.canonical, current.baseUrl) != 0) {
            SecureZeroMemory(oldKey, sizeof(oldKey));
            set_error(error, error_cap, "更换服务地址时请重新填写密钥。");
            return -1;
        }
        if (oldKeyFound) {
            newKey = oldKey;
            newKeyLen = oldKeyLen;
        }
    } else if (apiKey && apiKey[0] != '\0') {
        newKey = apiKey;
        newKeyLen = strlen(apiKey);
    }
    int key_changed = 0;
    if (newKey == NULL) {
        if (oldKeyFound) key_changed = 1;
    } else if (!oldKeyFound || oldKeyLen != newKeyLen || memcmp(oldKey, newKey, newKeyLen) != 0) {
        key_changed = 1;
    }
    int32_t result = -1;
    if (key_changed) {
        if (newKey == NULL) {
            if (cred_delete(key_target) != 0) {
                set_error(error, error_cap, "无法保存 AI 配置，请重试。");
                goto cleanup;
            }
        } else if (cred_write(key_target, newKey, newKeyLen) != 0) {
            set_error(error, error_cap, "无法保存 AI 配置，请重试。");
            goto cleanup;
        }
    }
    char blob[AI_CONFIG_BLOB_MAX + 1u];
    int blob_len = _snprintf(blob, sizeof(blob), "%s\n%s", parsed.canonical, model);
    if (blob_len <= 0 || (size_t)blob_len >= sizeof(blob) || cred_write(config_target, blob, (size_t)blob_len) != 0) {
        if (key_changed) {
            if (oldKeyFound) {
                (void)cred_write(key_target, oldKey, oldKeyLen);
            } else {
                (void)cred_delete(key_target);
            }
        }
        set_error(error, error_cap, "无法保存 AI 配置，请重试。");
        goto cleanup;
    }
    memcpy(out->baseUrl, parsed.canonical, sizeof(out->baseUrl));
    memcpy(out->model, model, strlen(model) + 1u);
    out->hasKey = newKey != NULL ? 1 : 0;
    result = 0;
cleanup:
    SecureZeroMemory(oldKey, sizeof(oldKey));
    return result;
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
        while (i < n && s[i] != '.') {
            if (s[i] < '0' || s[i] > '9') return 0;
            v = v * 10u + (unsigned)(s[i] - '0');
            if (v > 255u) return 0;
            digits++;
            i++;
        }
        if (digits == 0u) return 0;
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
