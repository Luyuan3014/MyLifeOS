#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef _CRT_SECURE_NO_WARNINGS
#define _CRT_SECURE_NO_WARNINGS
#endif
#include <windows.h>
#include <bcrypt.h>
#include <stringapiset.h>
#include <winnls.h>
#include <wchar.h>
#include <stdint.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>

#ifndef A2_VISCTL
#define A2_VISCTL 1
#endif
#include "argon2.h"

#include "vault.h"
#include "vault_unicode_tables.h"

#define MLV_MAGIC "MLV1"
#define MLV_NAME_DOMAIN "MLV1-name"
#define MLV_NAME_DOMAIN_LEN 9u
#define MLV_KEY_LEN 32u
#define MLV_SALT_LEN 16u
#define MLV_NONCE_LEN 12u
#define MLV_TAG_LEN 16u
#define MLV_WRAP_LEN 60u
#define MLV_ID_LEN 32u
#define MLV_OBJ_AAD_LEN 52u
#define MLV_H_FIXED_LEN 24u
#define MLV_H_WRAP_TOTAL_LEN 120u
#define MLV_MIN_HEADER_BYTES (MLV_H_FIXED_LEN + 32u + MLV_H_WRAP_TOTAL_LEN)
#define MLV_MAX_HEADER_BYTES (MLV_H_FIXED_LEN + 32u * MYLIFEOS_VAULT_MAX_INITIAL_OBJECTS + MLV_H_WRAP_TOTAL_LEN)
#define MLV_MIN_ENV_BYTES (MLV_NONCE_LEN + 15u + 1u + MLV_TAG_LEN)
#define MLV_MAX_ENV_BYTES ((uint64_t)MYLIFEOS_VAULT_MAX_OBJECT_BYTES + (uint64_t)MYLIFEOS_VAULT_MAX_PATH_BYTES + 1u + MLV_NONCE_LEN + MLV_TAG_LEN)
#define MLV_RECORD_LIMIT 10000u
#define MLV_MAX_DIR_UTF8 16384u
#define MLV_SESSION_SLOTS 128u
#define MLV_IO_CHUNK (1u << 20)
#define MLV_GEN_MASK 0xFFFFFFFFFFFFULL

#define MLV_ARGON2_T 3u
#define MLV_ARGON2_M 65536u
#define MLV_ARGON2_P 4u
#define MLV_ARGON2_VERSION 0x13u

typedef enum {
    PATH_KIND_NONE = 0,
    PATH_KIND_GUIDE = 1,
    PATH_KIND_RECORD = 2,
    PATH_KIND_ATTACHMENT = 3
} PathKind;

static const uint8_t MLV_GUIDE_UTF8[15] = {
    0xE6, 0xA1, 0xA3, 0xE6, 0xA1, 0x88, 0xE6, 0xA0, 0xBC, 0xE5, 0xBC, 0x8F, '.', 'm', 'd'
};
#define MLV_GUIDE_UTF8_LEN 15u

static const uint8_t MLV_ATTACH_DIR_UTF8[6] = { 0xE9, 0x99, 0x84, 0xE4, 0xBB, 0xB6 };
#define MLV_ATTACH_PREFIX_LEN 7u

typedef struct {
    uint8_t *name;
    size_t name_len;
    uint8_t *data;
    size_t data_len;
    PathKind kind;
    int in_initial;
} VaultEntry;

typedef struct {
    CRITICAL_SECTION lock;
    int lock_init;
    size_t refs;
    int closing;
    HANDLE h_root;
    BCRYPT_KEY_HANDLE h_key_m;
    uint8_t name_key[MLV_KEY_LEN];
    uint8_t salt[MLV_SALT_LEN];
    uint8_t *vault_bytes;
    size_t vault_len;
    wchar_t *root_wide;
    size_t root_wlen;
    DWORD root_vol;
    DWORD root_idx_hi;
    DWORD root_idx_lo;
    VaultEntry *entries;
    size_t entry_count;
    size_t record_count;
} VaultSession;

typedef struct {
    int used;
    uint64_t generation;
    VaultSession *session;
} SessionSlot;

typedef struct {
    uint8_t *data;
    size_t len;
    size_t cap;
} ByteBuf;

static INIT_ONCE g_init_once = INIT_ONCE_STATIC_INIT;
static CRITICAL_SECTION g_table_lock;
static BCRYPT_ALG_HANDLE g_aes_alg = NULL;
static BCRYPT_ALG_HANDLE g_hmac_alg = NULL;
static SessionSlot g_slots[MLV_SESSION_SLOTS];

static void mem_zero(void *p, size_t n) {
    if (p && n > 0u) SecureZeroMemory(p, n);
}

static int nt_ok(NTSTATUS st) {
    return st >= 0;
}

static int ct_equal32(const uint8_t *a, const uint8_t *b) {
    uint8_t diff = 0;
    for (size_t i = 0; i < 32u; i++) diff |= (uint8_t)(a[i] ^ b[i]);
    return diff == 0;
}

static int bytes_cmp(const uint8_t *a, size_t alen, const uint8_t *b, size_t blen) {
    size_t min_len = alen < blen ? alen : blen;
    int m = min_len > 0u ? memcmp(a, b, min_len) : 0;
    if (m != 0) return m;
    return (alen > blen) ? 1 : ((alen < blen) ? -1 : 0);
}

static void bb_free(ByteBuf *b) {
    if (b->data) {
        mem_zero(b->data, b->cap);
        free(b->data);
    }
    b->data = NULL;
    b->len = 0u;
    b->cap = 0u;
}

static int bb_reserve(ByteBuf *b, size_t extra) {
    if (extra > (size_t)-1 - b->len) return 0;
    size_t need = b->len + extra;
    if (need <= b->cap) return 1;
    size_t cap = b->cap > 0u ? b->cap : 64u;
    while (cap < need) {
        size_t next = cap * 2u;
        if (next < cap) { cap = need; break; }
        cap = next;
    }
    uint8_t *p = (uint8_t *)realloc(b->data, cap);
    if (!p) return 0;
    b->data = p;
    b->cap = cap;
    return 1;
}

static int bb_append(ByteBuf *b, const void *src, size_t n) {
    if (n == 0u) return 1;
    if (!src || !bb_reserve(b, n)) return 0;
    memcpy(b->data + b->len, src, n);
    b->len += n;
    return 1;
}

static int utf8_next(const uint8_t *s, size_t len, size_t *pos, uint32_t *cp_out) {
    size_t i = *pos;
    if (i >= len) return 0;
    uint8_t b0 = s[i];
    if (b0 < 0x80u) {
        *cp_out = b0;
        *pos = i + 1u;
        return 1;
    }
    if (b0 >= 0xC2u && b0 <= 0xDFu) {
        if (i + 2u > len) return 0;
        uint8_t b1 = s[i + 1u];
        if ((b1 & 0xC0u) != 0x80u) return 0;
        *cp_out = ((uint32_t)(b0 & 0x1Fu) << 6) | (uint32_t)(b1 & 0x3Fu);
        *pos = i + 2u;
        return 1;
    }
    if (b0 >= 0xE0u && b0 <= 0xEFu) {
        if (i + 3u > len) return 0;
        uint8_t b1 = s[i + 1u];
        uint8_t b2 = s[i + 2u];
        if ((b2 & 0xC0u) != 0x80u) return 0;
        if (b0 == 0xE0u) { if (b1 < 0xA0u || b1 > 0xBFu) return 0; }
        else if (b0 == 0xEDu) { if (b1 < 0x80u || b1 > 0x9Fu) return 0; }
        else if ((b1 & 0xC0u) != 0x80u) return 0;
        *cp_out = ((uint32_t)(b0 & 0x0Fu) << 12) | ((uint32_t)(b1 & 0x3Fu) << 6) | (uint32_t)(b2 & 0x3Fu);
        *pos = i + 3u;
        return 1;
    }
    if (b0 >= 0xF0u && b0 <= 0xF4u) {
        if (i + 4u > len) return 0;
        uint8_t b1 = s[i + 1u];
        uint8_t b2 = s[i + 2u];
        uint8_t b3 = s[i + 3u];
        if ((b2 & 0xC0u) != 0x80u || (b3 & 0xC0u) != 0x80u) return 0;
        if (b0 == 0xF0u) { if (b1 < 0x90u || b1 > 0xBFu) return 0; }
        else if (b0 == 0xF4u) { if (b1 < 0x80u || b1 > 0x8Fu) return 0; }
        else if ((b1 & 0xC0u) != 0x80u) return 0;
        *cp_out = ((uint32_t)(b0 & 0x07u) << 18) | ((uint32_t)(b1 & 0x3Fu) << 12) | ((uint32_t)(b2 & 0x3Fu) << 6) | (uint32_t)(b3 & 0x3Fu);
        *pos = i + 4u;
        return 1;
    }
    return 0;
}

static int utf8_to_wide(const uint8_t *s, size_t len, wchar_t **out_w, size_t *out_wlen) {
    *out_w = NULL;
    *out_wlen = 0u;
    if (len > 0x7FFFFFF0u || (!s && len > 0u)) return 0;
    wchar_t *w = (wchar_t *)malloc((len + 1u) * sizeof(wchar_t));
    if (!w) return 0;
    int n = 0;
    if (len > 0u) {
        n = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (const char *)s, (int)len, w, (int)len);
        if (n <= 0) { free(w); return 0; }
    }
    w[n] = L'\0';
    *out_w = w;
    *out_wlen = (size_t)n;
    return 1;
}

static int wide_to_utf8(const wchar_t *w, size_t wlen, uint8_t **out_u8, size_t *out_ulen) {
    *out_u8 = NULL;
    *out_ulen = 0u;
    if (wlen > 0x7FFFFFF0u || (!w && wlen > 0u)) return 0;
    int need = 0;
    if (wlen > 0u) {
        need = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, w, (int)wlen, NULL, 0, NULL, NULL);
        if (need <= 0) return 0;
    }
    uint8_t *buf = (uint8_t *)malloc((size_t)need + 1u);
    if (!buf) return 0;
    int got = 0;
    if (need > 0) {
        got = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, w, (int)wlen, (char *)buf, need, NULL, NULL);
        if (got != need) { free(buf); return 0; }
    }
    buf[need] = 0;
    *out_u8 = buf;
    *out_ulen = (size_t)need;
    return 1;
}

static BOOL CALLBACK vault_global_init_cb(PINIT_ONCE once, PVOID param, PVOID *ctx) {
    (void)once; (void)param; (void)ctx;
    InitializeCriticalSection(&g_table_lock);
    NTSTATUS st = BCryptOpenAlgorithmProvider(&g_aes_alg, BCRYPT_AES_ALGORITHM, NULL, 0);
    if (nt_ok(st)) {
        st = BCryptSetProperty(g_aes_alg, BCRYPT_CHAINING_MODE, (PUCHAR)BCRYPT_CHAIN_MODE_GCM, (ULONG)sizeof(BCRYPT_CHAIN_MODE_GCM), 0);
    }
    if (!nt_ok(st)) {
        if (g_aes_alg) { BCryptCloseAlgorithmProvider(g_aes_alg, 0); g_aes_alg = NULL; }
        DeleteCriticalSection(&g_table_lock);
        return FALSE;
    }
    st = BCryptOpenAlgorithmProvider(&g_hmac_alg, BCRYPT_SHA256_ALGORITHM, NULL, BCRYPT_ALG_HANDLE_HMAC_FLAG);
    if (!nt_ok(st) || !g_hmac_alg) {
        if (g_hmac_alg) { BCryptCloseAlgorithmProvider(g_hmac_alg, 0); g_hmac_alg = NULL; }
        BCryptCloseAlgorithmProvider(g_aes_alg, 0);
        g_aes_alg = NULL;
        DeleteCriticalSection(&g_table_lock);
        return FALSE;
    }
    return TRUE;
}

static int ensure_init(void) {
    return InitOnceExecuteOnce(&g_init_once, vault_global_init_cb, NULL, NULL) ? 1 : 0;
}

static int crypto_rng(void *buf, ULONG n) {
    if (n == 0u) return 1;
    if (!buf) return 0;
    return nt_ok(BCryptGenRandom(NULL, (PUCHAR)buf, n, BCRYPT_USE_SYSTEM_PREFERRED_RNG));
}

static int hmac_sha256(const uint8_t *key, ULONG key_len, const uint8_t *data, size_t data_len, uint8_t out[32]) {
    if (data_len > 0xFFFFFFFFu) return 0;
    BCRYPT_HASH_HANDLE hh = NULL;
    NTSTATUS st = BCryptCreateHash(g_hmac_alg, &hh, NULL, 0, (PUCHAR)key, key_len, 0);
    if (!nt_ok(st) || !hh) return 0;
    int ok = 1;
    if (data_len > 0u) {
        st = BCryptHashData(hh, (PUCHAR)data, (ULONG)data_len, 0);
        if (!nt_ok(st)) ok = 0;
    }
    if (ok) {
        st = BCryptFinishHash(hh, out, 32u, 0);
        if (!nt_ok(st)) ok = 0;
    }
    BCryptDestroyHash(hh);
    return ok;
}

static int derive_name_key(const uint8_t m32[MLV_KEY_LEN], uint8_t out[MLV_KEY_LEN]) {
    return hmac_sha256(m32, MLV_KEY_LEN, (const uint8_t *)MLV_NAME_DOMAIN, MLV_NAME_DOMAIN_LEN, out);
}

static int compute_id_from_name_key(const uint8_t name_key[MLV_KEY_LEN], const uint8_t *path, size_t path_len, uint8_t out[MLV_ID_LEN]) {
    return hmac_sha256(name_key, MLV_KEY_LEN, path, path_len, out);
}

static int derive_k(const uint8_t *password, size_t password_len, const uint8_t salt[MLV_SALT_LEN], uint8_t out_k[MLV_KEY_LEN]) {
    int rc = argon2_hash(MLV_ARGON2_T, MLV_ARGON2_M, MLV_ARGON2_P, password, password_len,
                         salt, MLV_SALT_LEN, out_k, MLV_KEY_LEN, NULL, 0, Argon2_id, MLV_ARGON2_VERSION);
    return rc == ARGON2_OK;
}

static int key_import32(const uint8_t key[MLV_KEY_LEN], BCRYPT_KEY_HANDLE *out_h) {
    *out_h = NULL;
    NTSTATUS st = BCryptGenerateSymmetricKey(g_aes_alg, out_h, NULL, 0, (PUCHAR)key, MLV_KEY_LEN, 0);
    if (!nt_ok(st) || !*out_h) {
        if (*out_h) { BCryptDestroyKey(*out_h); *out_h = NULL; }
        return 0;
    }
    return 1;
}

static int aes_gcm_seal_env(BCRYPT_KEY_HANDLE hkey, const uint8_t *aad, ULONG aad_len,
                            const uint8_t *pt, size_t pt_len, uint8_t *env_out) {
    if (pt_len > 0xFFFFFFFFu) return 0;
    if (!crypto_rng(env_out, MLV_NONCE_LEN)) return 0;
    BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO ai;
    BCRYPT_INIT_AUTH_MODE_INFO(ai);
    ai.pbNonce = env_out;
    ai.cbNonce = MLV_NONCE_LEN;
    ai.pbAuthData = (PUCHAR)aad;
    ai.cbAuthData = aad_len;
    ai.pbTag = env_out + MLV_NONCE_LEN + pt_len;
    ai.cbTag = MLV_TAG_LEN;
    ULONG cb = 0;
    NTSTATUS st = BCryptEncrypt(hkey, (PUCHAR)pt, (ULONG)pt_len, &ai, NULL, 0,
                                env_out + MLV_NONCE_LEN, (ULONG)pt_len, &cb, 0);
    return nt_ok(st) && cb == (ULONG)pt_len;
}

static int aes_gcm_open_env(BCRYPT_KEY_HANDLE hkey, const uint8_t *aad, ULONG aad_len,
                            const uint8_t *env, size_t env_len, uint8_t *pt_out) {
    if (env_len < MLV_NONCE_LEN + MLV_TAG_LEN) return 0;
    size_t pt_len = env_len - MLV_NONCE_LEN - MLV_TAG_LEN;
    if (pt_len > 0xFFFFFFFFu) return 0;
    BCRYPT_AUTHENTICATED_CIPHER_MODE_INFO ai;
    BCRYPT_INIT_AUTH_MODE_INFO(ai);
    ai.pbNonce = (PUCHAR)env;
    ai.cbNonce = MLV_NONCE_LEN;
    ai.pbAuthData = (PUCHAR)aad;
    ai.cbAuthData = aad_len;
    ai.pbTag = (PUCHAR)(env + env_len - MLV_TAG_LEN);
    ai.cbTag = MLV_TAG_LEN;
    ULONG cb = 0;
    NTSTATUS st = BCryptDecrypt(hkey, (PUCHAR)(env + MLV_NONCE_LEN), (ULONG)pt_len, &ai, NULL, 0,
                                pt_out, (ULONG)pt_len, &cb, 0);
    return nt_ok(st) && cb == (ULONG)pt_len;
}

static int wrap_m_with_key32(const uint8_t key32[MLV_KEY_LEN], const uint8_t *hdr_h, size_t h_size,
                             uint8_t slot_tag, const uint8_t m32[MLV_KEY_LEN], uint8_t out60[MLV_WRAP_LEN]) {
    BCRYPT_KEY_HANDLE hk = NULL;
    if (!key_import32(key32, &hk)) return 0;
    uint8_t *aad = (uint8_t *)malloc(h_size + 1u);
    int ok = 0;
    if (aad) {
        memcpy(aad, hdr_h, h_size);
        aad[h_size] = slot_tag;
        ok = aes_gcm_seal_env(hk, aad, (ULONG)(h_size + 1u), m32, MLV_KEY_LEN, out60);
        free(aad);
    }
    BCryptDestroyKey(hk);
    return ok;
}

static int unwrap_m_with_key32(const uint8_t key32[MLV_KEY_LEN], const uint8_t *hdr_h, size_t h_size,
                               uint8_t slot_tag, const uint8_t wrap60[MLV_WRAP_LEN], uint8_t out_m[MLV_KEY_LEN]) {
    BCRYPT_KEY_HANDLE hk = NULL;
    if (!key_import32(key32, &hk)) return 0;
    uint8_t *aad = (uint8_t *)malloc(h_size + 1u);
    int ok = 0;
    if (aad) {
        memcpy(aad, hdr_h, h_size);
        aad[h_size] = slot_tag;
        ok = aes_gcm_open_env(hk, aad, (ULONG)(h_size + 1u), wrap60, MLV_WRAP_LEN, out_m);
        free(aad);
    }
    BCryptDestroyKey(hk);
    return ok;
}

static int is_lower_hex_byte(uint8_t c) {
    return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
}

static int hex_nibble_lower(uint8_t c) {
    if (c >= '0' && c <= '9') return (int)(c - '0');
    if (c >= 'a' && c <= 'f') return (int)(c - 'a') + 10;
    return -1;
}

static uint8_t hex_digit_lower(uint8_t v) {
    return (uint8_t)(v < 10u ? ('0' + v) : ('a' + (v - 10u)));
}

static void bytes_to_hex_lower(const uint8_t *in, size_t n, uint8_t *out) {
    for (size_t i = 0; i < n; i++) {
        out[2u * i] = hex_digit_lower((uint8_t)(in[i] >> 4));
        out[2u * i + 1u] = hex_digit_lower((uint8_t)(in[i] & 0x0Fu));
    }
}

static void id_to_leaf_wide(const uint8_t id[MLV_ID_LEN], wchar_t out69[69]) {
    uint8_t hex64[64];
    bytes_to_hex_lower(id, MLV_ID_LEN, hex64);
    for (size_t i = 0; i < 64u; i++) out69[i] = (wchar_t)hex64[i];
    out69[64] = L'.';
    out69[65] = L'e';
    out69[66] = L'n';
    out69[67] = L'c';
    out69[68] = L'\0';
}

static int is_obj_leaf_wide(const wchar_t *s, uint8_t out_id[MLV_ID_LEN]) {
    size_t n = 0;
    while (n < 69u && s[n] != L'\0') n++;
    if (n != 68u) return 0;
    if (s[64] != L'.' || s[65] != L'e' || s[66] != L'n' || s[67] != L'c') return 0;
    for (size_t i = 0; i < 32u; i++) {
        uint16_t hi = (uint16_t)s[2u * i];
        uint16_t lo = (uint16_t)s[2u * i + 1u];
        if (hi > 0x7Fu || lo > 0x7Fu) return 0;
        int a = hex_nibble_lower((uint8_t)hi);
        int b = hex_nibble_lower((uint8_t)lo);
        if (a < 0 || b < 0) return 0;
        out_id[i] = (uint8_t)((a << 4) | b);
    }
    return 1;
}

static int validate_create_password(const uint8_t *p, size_t len) {
    if (!p || len == 0u || len > MYLIFEOS_VAULT_PASSWORD_MAX_BYTES) return 0;
    size_t pos = 0;
    size_t count = 0u;
    while (pos < len) {
        uint32_t cp = 0;
        if (!utf8_next(p, len, &pos, &cp)) return 0;
        if (cp == 0u) return 0;
        count++;
    }
    return count >= MYLIFEOS_VAULT_PASSWORD_MIN_CODEPOINTS;
}

static int validate_recovery_hex(const uint8_t *hex, size_t len, uint8_t out_r[MLV_KEY_LEN]) {
    if (!hex || len != MYLIFEOS_VAULT_RECOVERY_HEX_BYTES) return 0;
    for (size_t i = 0; i < MLV_KEY_LEN; i++) {
        int hi = hex_nibble_lower(hex[2u * i]);
        int lo = hex_nibble_lower(hex[2u * i + 1u]);
        if (hi < 0 || lo < 0) return 0;
        out_r[i] = (uint8_t)((hi << 4) | lo);
    }
    return 1;
}

static uint8_t ascii_lower_byte(uint8_t c) {
    return (c >= 'A' && c <= 'Z') ? (uint8_t)(c + 32u) : c;
}

static int seg_eq_ci(const uint8_t *s, size_t n, const char *lit, size_t lit_len) {
    if (n != lit_len) return 0;
    for (size_t i = 0; i < n; i++) {
        if (ascii_lower_byte(s[i]) != (uint8_t)lit[i]) return 0;
    }
    return 1;
}

static int segment_has_device_name(const uint8_t *seg, size_t len) {
    size_t dot = len;
    for (size_t i = 0; i < len; i++) {
        if (seg[i] == '.') { dot = i; break; }
    }
    while (dot > 0u && seg[dot - 1u] == 0x20u) dot--;
    if (seg_eq_ci(seg, dot, "con", 3u) || seg_eq_ci(seg, dot, "prn", 3u) ||
        seg_eq_ci(seg, dot, "aux", 3u) || seg_eq_ci(seg, dot, "nul", 3u) ||
        seg_eq_ci(seg, dot, "conin$", 6u) || seg_eq_ci(seg, dot, "conout$", 7u)) {
        return 1;
    }
    if (dot >= 4u && (seg_eq_ci(seg, 3u, "com", 3u) || seg_eq_ci(seg, 3u, "lpt", 3u))) {
        if (dot == 4u && seg[3] >= '1' && seg[3] <= '9') return 1;
        if (dot == 5u && seg[3] == 0xC2u && (seg[4] == 0xB9u || seg[4] == 0xB2u || seg[4] == 0xB3u)) return 1;
    }
    return 0;
}

static int validate_segment_bytes(const uint8_t *seg, size_t len) {
    if (len == 0u || len > 255u) return 0;
    if (seg[0] == 0x20u || seg[len - 1u] == 0x20u || seg[len - 1u] == '.') return 0;
    for (size_t i = 0; i < len; i++) {
        uint8_t b = seg[i];
        if (b < 0x20u || b == 0x7Fu) return 0;
        if (b == '\\' || b == '/' || b == ':' || b == '*' || b == '?' || b == '"' ||
            b == '<' || b == '>' || b == '|') return 0;
    }
    if (segment_has_device_name(seg, len)) return 0;
    return 1;
}

static int validate_record_name(const uint8_t *p, size_t len) {
    if (len < 21u || len > 39u) return 0;
    for (size_t i = 0; i < 16u; i++) {
        if (!is_lower_hex_byte(p[i])) return 0;
    }
    if (p[16] != '.' || p[len - 3u] != '.' || p[len - 2u] != 'm' || p[len - 1u] != 'd') return 0;
    size_t digits = len - 20u;
    if (p[17] < '1' || p[17] > '9') return 0;
    uint64_t v = 0;
    for (size_t i = 0; i < digits; i++) {
        uint8_t c = p[17u + i];
        if (c < '0' || c > '9') return 0;
        uint64_t d = (uint64_t)(c - '0');
        if (v > (MYLIFEOS_VAULT_MAX_RECORD_VERSION - d) / 10ULL) return 0;
        v = v * 10ULL + d;
    }
    return v >= 1ULL;
}

static int32_t validate_rel_path(const uint8_t *p, size_t len, PathKind *kind_out) {
    if (!p || len == 0u || len > MYLIFEOS_VAULT_MAX_PATH_BYTES) return MYLIFEOS_VAULT_ERR_PATH;
    if (len >= 3u && p[0] == 0xEFu && p[1] == 0xBBu && p[2] == 0xBFu) return MYLIFEOS_VAULT_ERR_PATH;
    size_t pos = 0u;
    while (pos < len) {
        uint32_t cp = 0;
        if (!utf8_next(p, len, &pos, &cp)) return MYLIFEOS_VAULT_ERR_PATH;
        if (cp < 0x20u || cp == 0x7Fu || (cp >= 0x80u && cp <= 0x9Fu)) {
            return MYLIFEOS_VAULT_ERR_PATH;
        }
    }
    size_t seg_start = 0u;
    for (size_t i = 0u; i <= len; i++) {
        if (i == len || p[i] == (uint8_t)'/') {
            if (!validate_segment_bytes(p + seg_start, i - seg_start)) return MYLIFEOS_VAULT_ERR_PATH;
            seg_start = i + 1u;
        }
    }
    if (len == MLV_GUIDE_UTF8_LEN && memcmp(p, MLV_GUIDE_UTF8, MLV_GUIDE_UTF8_LEN) == 0) {
        if (kind_out) *kind_out = PATH_KIND_GUIDE;
        return 0;
    }
    if (!memchr(p, '/', len)) {
        if (validate_record_name(p, len)) {
            if (kind_out) *kind_out = PATH_KIND_RECORD;
            return 0;
        }
        return MYLIFEOS_VAULT_ERR_PATH;
    }
    if (len > MLV_ATTACH_PREFIX_LEN && memcmp(p, MLV_ATTACH_DIR_UTF8, 6u) == 0 &&
        p[6] == (uint8_t)'/' && validate_segment_bytes(p, 6u)) {
        if (kind_out) *kind_out = PATH_KIND_ATTACHMENT;
        return 0;
    }
    return MYLIFEOS_VAULT_ERR_PATH;
}

static uint32_t ucd15_lower_cp(uint32_t cp, uint32_t out[2]) {
    uint32_t lo = 0u, hi = g_mylifeos_ucd15_lower_range_count;
    while (lo < hi) {
        uint32_t mid = lo + (hi - lo) / 2u;
        const MylifeosUcd15LowerRange *r = &g_mylifeos_ucd15_lower_ranges[mid];
        if (cp < r->first) hi = mid;
        else if (cp > r->last) lo = mid + 1u;
        else {
            out[0] = (uint32_t)((int64_t)cp + (int64_t)r->delta);
            return 1u;
        }
    }
    for (uint32_t i = 0u; i < g_mylifeos_ucd15_lower_expansion_count; i++) {
        const MylifeosUcd15LowerExpansion *e = &g_mylifeos_ucd15_lower_expansions[i];
        if (e->cp == cp) {
            out[0] = e->out[0];
            out[1] = e->out[1];
            return e->count;
        }
    }
    out[0] = cp;
    return 1u;
}

static int nfc_utf16(const wchar_t *src, size_t wlen, wchar_t **dst_out, size_t *dst_len_out) {
    *dst_out = NULL;
    *dst_len_out = 0u;
    if (wlen > 0x1FFFFFFFu) return 0;
    size_t cap = wlen * 2u + 32u;
    for (int attempt = 0; attempt < 5; attempt++) {
        if (cap > 0x7FFFFFFFu) return 0;
        wchar_t *buf = (wchar_t *)malloc(cap * sizeof(wchar_t));
        if (!buf) return 0;
        SetLastError(0);
        int n = NormalizeString(NormalizationC, src, (int)wlen, buf, (int)cap);
        if (n > 0) {
            *dst_out = buf;
            *dst_len_out = (size_t)n;
            return 1;
        }
        DWORD err = GetLastError();
        free(buf);
        if (err != ERROR_INSUFFICIENT_BUFFER) return 0;
        cap *= 2u;
    }
    return 0;
}

static int bb_append_wchar_cp(ByteBuf *wbuf, uint32_t cp) {
    wchar_t units[2];
    size_t n = 0u;
    if (cp <= 0xFFFFu) {
        if (cp >= 0xD800u && cp <= 0xDFFFu) return 0;
        units[0] = (wchar_t)cp;
        n = 1u;
    } else if (cp <= 0x10FFFFu) {
        uint32_t v = cp - 0x10000u;
        units[0] = (wchar_t)(0xD800u + (v >> 10));
        units[1] = (wchar_t)(0xDC00u + (v & 0x3FFu));
        n = 2u;
    } else {
        return 0;
    }
    return bb_append(wbuf, units, n * sizeof(wchar_t));
}

static int32_t compute_conflict_key(const uint8_t *p, size_t len, uint8_t **out_ck, size_t *out_ck_len) {
    *out_ck = NULL;
    *out_ck_len = 0u;
    ByteBuf out = { 0 };
    size_t seg_start = 0u;
    for (size_t i = 0u; i <= len; i++) {
        if (i != len && p[i] != (uint8_t)'/') continue;
        size_t seg_len = i - seg_start;
        wchar_t *wA = NULL;
        size_t wA_len = 0u;
        if (!utf8_to_wide(p + seg_start, seg_len, &wA, &wA_len)) {
            bb_free(&out);
            return ERROR_OUTOFMEMORY;
        }
        wchar_t *wB = NULL;
        size_t wB_len = 0u;
        int nfc_ok = nfc_utf16(wA, wA_len, &wB, &wB_len);
        free(wA);
        if (!nfc_ok) {
            bb_free(&out);
            return MYLIFEOS_VAULT_ERR_CRYPTO;
        }
        ByteBuf wC = { 0 };
        size_t j = 0u;
        while (j < wB_len) {
            uint32_t u = (uint32_t)wB[j];
            uint32_t cp = 0u;
            if (u >= 0xD800u && u <= 0xDBFFu) {
                if (j + 1u >= wB_len) { bb_free(&wC); free(wB); bb_free(&out); return MYLIFEOS_VAULT_ERR_CRYPTO; }
                uint32_t lo = (uint32_t)wB[j + 1u];
                if (lo < 0xDC00u || lo > 0xDFFFu) { bb_free(&wC); free(wB); bb_free(&out); return MYLIFEOS_VAULT_ERR_CRYPTO; }
                cp = 0x10000u + ((u - 0xD800u) << 10) + (lo - 0xDC00u);
                j += 2u;
            } else if (u >= 0xDC00u && u <= 0xDFFFu) {
                bb_free(&wC); free(wB); bb_free(&out); return MYLIFEOS_VAULT_ERR_CRYPTO;
            } else {
                cp = u;
                j += 1u;
            }
            uint32_t mapped[2];
            uint32_t mcount = ucd15_lower_cp(cp, mapped);
            for (uint32_t k = 0u; k < mcount; k++) {
                if (!bb_append_wchar_cp(&wC, mapped[k])) {
                    bb_free(&wC); free(wB); bb_free(&out); return ERROR_OUTOFMEMORY;
                }
            }
        }
        free(wB);
        wchar_t *wD = NULL;
        size_t wD_len = 0u;
        nfc_ok = nfc_utf16((const wchar_t *)wC.data, wC.len / sizeof(wchar_t), &wD, &wD_len);
        bb_free(&wC);
        if (!nfc_ok) {
            bb_free(&out);
            return MYLIFEOS_VAULT_ERR_CRYPTO;
        }
        uint8_t *seg_u8 = NULL;
        size_t seg_ulen = 0u;
        int u_ok = wide_to_utf8(wD, wD_len, &seg_u8, &seg_ulen);
        free(wD);
        if (!u_ok) {
            bb_free(&out);
            return ERROR_OUTOFMEMORY;
        }
        int append_ok = bb_append(&out, seg_u8, seg_ulen);
        free(seg_u8);
        if (!append_ok || (i < len && !bb_append(&out, "/", 1u))) {
            bb_free(&out);
            return ERROR_OUTOFMEMORY;
        }
        seg_start = i + 1u;
    }
    if (!out.data) {
        out.data = (uint8_t *)malloc(1u);
        if (!out.data) return ERROR_OUTOFMEMORY;
        out.cap = 1u;
        out.len = 0u;
    }
    *out_ck = out.data;
    *out_ck_len = out.len;
    return 0;
}

typedef struct {
    const uint8_t *name;
    size_t name_len;
} NameView;

typedef struct {
    uint8_t *ck;
    size_t len;
} CkItem;

static int ck_item_cmp(const void *a, const void *b) {
    const CkItem *ia = (const CkItem *)a;
    const CkItem *ib = (const CkItem *)b;
    return bytes_cmp(ia->ck, ia->len, ib->ck, ib->len);
}

static int ck_slice_in_sorted(const CkItem *items, size_t count, const uint8_t *key, size_t key_len) {
    size_t lo = 0u, hi = count;
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2u;
        int c = bytes_cmp(items[mid].ck, items[mid].len, key, key_len);
        if (c < 0) lo = mid + 1u;
        else if (c > 0) hi = mid;
        else return 1;
    }
    return 0;
}

static int32_t check_name_views_conflicts(const NameView *views, size_t count) {
    if (count <= 1u) return 0;
    CkItem *items = (CkItem *)calloc(count, sizeof(CkItem));
    if (!items) return ERROR_OUTOFMEMORY;
    size_t built = 0u;
    int32_t rc = 0;
    for (size_t i = 0u; i < count; i++) {
        rc = compute_conflict_key(views[i].name, views[i].name_len, &items[i].ck, &items[i].len);
        if (rc != 0) goto cleanup;
        built++;
    }
    qsort(items, count, sizeof(CkItem), ck_item_cmp);
    for (size_t i = 1u; i < count; i++) {
        if (bytes_cmp(items[i - 1u].ck, items[i - 1u].len, items[i].ck, items[i].len) == 0) {
            rc = MYLIFEOS_VAULT_ERR_DUPLICATE;
            goto cleanup;
        }
    }
    for (size_t i = 0u; i < count; i++) {
        for (size_t j = 1u; j < items[i].len; j++) {
            if (items[i].ck[j] == (uint8_t)'/' &&
                ck_slice_in_sorted(items, count, items[i].ck, j)) {
                rc = MYLIFEOS_VAULT_ERR_DUPLICATE;
                goto cleanup;
            }
        }
    }
cleanup:
    for (size_t i = 0u; i < built; i++) {
        if (items[i].ck) free(items[i].ck);
    }
    free(items);
    return rc;
}

static int32_t open_wide_dir_pinned(const wchar_t *wpath, HANDLE *out_h,
                                    wchar_t **out_final_wide, size_t *out_final_wlen,
                                    BY_HANDLE_FILE_INFORMATION *out_fbi) {
    *out_h = INVALID_HANDLE_VALUE;
    *out_final_wide = NULL;
    *out_final_wlen = 0u;
    HANDLE h = CreateFileW(wpath, FILE_READ_ATTRIBUTES, FILE_SHARE_READ, NULL, OPEN_EXISTING,
                           FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, NULL);
    if (h == INVALID_HANDLE_VALUE) return (int32_t)GetLastError();
    BY_HANDLE_FILE_INFORMATION fbi;
    memset(&fbi, 0, sizeof(fbi));
    if (!GetFileInformationByHandle(h, &fbi)) {
        int32_t e = (int32_t)GetLastError();
        CloseHandle(h);
        return e ? e : ERROR_INVALID_PARAMETER;
    }
    if (!(fbi.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) || GetFileType(h) != FILE_TYPE_DISK) {
        CloseHandle(h);
        return ERROR_DIRECTORY;
    }
    if (fbi.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) {
        CloseHandle(h);
        return MYLIFEOS_VAULT_ERR_LINK;
    }
    FILE_ATTRIBUTE_TAG_INFO tag;
    memset(&tag, 0, sizeof(tag));
    if (!GetFileInformationByHandleEx(h, FileAttributeTagInfo, &tag, (DWORD)sizeof(tag))) {
        int32_t e = (int32_t)GetLastError();
        CloseHandle(h);
        return e ? e : MYLIFEOS_VAULT_ERR_LINK;
    }
    if (tag.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) {
        CloseHandle(h);
        return MYLIFEOS_VAULT_ERR_LINK;
    }
    DWORD need = GetFinalPathNameByHandleW(h, NULL, 0u, FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
    if (need == 0u || need > 32700u) {
        int32_t e = (int32_t)GetLastError();
        CloseHandle(h);
        return e ? e : ERROR_FILENAME_EXCED_RANGE;
    }
    size_t cap = (size_t)need + 4u;
    wchar_t *final_w = (wchar_t *)malloc(cap * sizeof(wchar_t));
    if (!final_w) {
        CloseHandle(h);
        return ERROR_OUTOFMEMORY;
    }
    DWORD got = GetFinalPathNameByHandleW(h, final_w, (DWORD)cap, FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
    if (got == 0u || got >= (DWORD)cap) {
        int32_t e = (int32_t)GetLastError();
        free(final_w);
        CloseHandle(h);
        return e ? e : ERROR_FILENAME_EXCED_RANGE;
    }
    final_w[got] = L'\0';
    *out_h = h;
    *out_final_wide = final_w;
    *out_final_wlen = (size_t)got;
    if (out_fbi) *out_fbi = fbi;
    return 0;
}

static int32_t open_dir_pinned(const uint8_t *utf8, size_t utf8_len, HANDLE *out_h,
                               wchar_t **out_final_wide, size_t *out_final_wlen,
                               BY_HANDLE_FILE_INFORMATION *out_fbi) {
    if (!utf8 || utf8_len == 0u || utf8_len > MLV_MAX_DIR_UTF8) return ERROR_INVALID_PARAMETER;
    wchar_t *wpath = NULL;
    size_t wlen = 0u;
    if (!utf8_to_wide(utf8, utf8_len, &wpath, &wlen)) return ERROR_INVALID_PARAMETER;
    int32_t rc = open_wide_dir_pinned(wpath, out_h, out_final_wide, out_final_wlen, out_fbi);
    free(wpath);
    return rc;
}

static wchar_t *join_wide(const wchar_t *dir, size_t dir_wlen,
                          const wchar_t *leaf, size_t leaf_wlen, size_t *out_total_wlen) {
    if (dir_wlen > 32700u || leaf_wlen > 32700u) return NULL;
    size_t sep = (dir_wlen > 0u && dir[dir_wlen - 1u] != L'\\') ? 1u : 0u;
    size_t total = dir_wlen + sep + leaf_wlen;
    if (total >= 32700u) return NULL;
    wchar_t *out = (wchar_t *)malloc((total + 1u) * sizeof(wchar_t));
    if (!out) return NULL;
    if (dir_wlen > 0u) memcpy(out, dir, dir_wlen * sizeof(wchar_t));
    if (sep) out[dir_wlen] = L'\\';
    if (leaf_wlen > 0u) memcpy(out + dir_wlen + sep, leaf, leaf_wlen * sizeof(wchar_t));
    out[total] = L'\0';
    if (out_total_wlen) *out_total_wlen = total;
    return out;
}

static int32_t open_regular_handle(const wchar_t *dir_wide, size_t dir_wlen,
                                   const wchar_t *leaf_wide, size_t leaf_wlen,
                                   HANDLE *out_h, uint64_t *out_size,
                                   BY_HANDLE_FILE_INFORMATION *out_fbi) {
    *out_h = INVALID_HANDLE_VALUE;
    *out_size = 0u;
    size_t full_wlen = 0u;
    wchar_t *full = join_wide(dir_wide, dir_wlen, leaf_wide, leaf_wlen, &full_wlen);
    if (!full) return ERROR_FILENAME_EXCED_RANGE;
    HANDLE h = CreateFileW(full, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING,
                           FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT, NULL);
    free(full);
    if (h == INVALID_HANDLE_VALUE) return (int32_t)GetLastError();
    BY_HANDLE_FILE_INFORMATION fbi;
    memset(&fbi, 0, sizeof(fbi));
    if (!GetFileInformationByHandle(h, &fbi)) {
        int32_t e = (int32_t)GetLastError();
        CloseHandle(h);
        return e ? e : ERROR_INVALID_PARAMETER;
    }
    if (fbi.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) {
        CloseHandle(h);
        return MYLIFEOS_VAULT_ERR_LINK;
    }
    if ((fbi.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) || GetFileType(h) != FILE_TYPE_DISK) {
        CloseHandle(h);
        return ERROR_DIRECTORY;
    }
    if (fbi.nNumberOfLinks != 1u) {
        CloseHandle(h);
        return MYLIFEOS_VAULT_ERR_LINK;
    }
    FILE_ATTRIBUTE_TAG_INFO tag;
    memset(&tag, 0, sizeof(tag));
    if (!GetFileInformationByHandleEx(h, FileAttributeTagInfo, &tag, (DWORD)sizeof(tag))) {
        int32_t e = (int32_t)GetLastError();
        CloseHandle(h);
        return e ? e : MYLIFEOS_VAULT_ERR_LINK;
    }
    if (tag.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) {
        CloseHandle(h);
        return MYLIFEOS_VAULT_ERR_LINK;
    }
    LARGE_INTEGER sz;
    sz.QuadPart = 0;
    if (!GetFileSizeEx(h, &sz) || sz.QuadPart < 0) {
        int32_t e = GetLastError() ? (int32_t)GetLastError() : ERROR_READ_FAULT;
        CloseHandle(h);
        return e;
    }
    *out_h = h;
    *out_size = (uint64_t)sz.QuadPart;
    if (out_fbi) *out_fbi = fbi;
    return 0;
}

static int32_t read_exact_from_handle(HANDLE h, size_t size, uint8_t **out_buf) {
    uint8_t *buf = (uint8_t *)malloc(size > 0u ? size : 1u);
    if (!buf) return ERROR_OUTOFMEMORY;
    size_t off = 0u;
    while (off < size) {
        size_t left = size - off;
        DWORD chunk = (DWORD)(left > (size_t)MLV_IO_CHUNK ? (size_t)MLV_IO_CHUNK : left);
        DWORD got = 0u;
        if (!ReadFile(h, buf + off, chunk, &got, NULL) || got != chunk) {
            int32_t e = GetLastError() ? (int32_t)GetLastError() : ERROR_READ_FAULT;
            mem_zero(buf, size);
            free(buf);
            return e;
        }
        off += (size_t)chunk;
    }
    uint8_t extra = 0u;
    DWORD extra_got = 0u;
    if (!ReadFile(h, &extra, 1u, &extra_got, NULL) || extra_got != 0u) {
        int32_t e = GetLastError() ? (int32_t)GetLastError() : ERROR_READ_FAULT;
        mem_zero(buf, size);
        free(buf);
        return e;
    }
    *out_buf = buf;
    return 0;
}

static int32_t read_regular_checked(const wchar_t *dir_wide, size_t dir_wlen,
                                    const wchar_t *leaf_wide, size_t leaf_wlen,
                                    uint64_t max_bytes, int32_t too_big_err,
                                    uint8_t **out_buf, size_t *out_len) {
    *out_buf = NULL;
    *out_len = 0u;
    HANDLE h = INVALID_HANDLE_VALUE;
    uint64_t size = 0u;
    int32_t rc = open_regular_handle(dir_wide, dir_wlen, leaf_wide, leaf_wlen, &h, &size, NULL);
    if (rc != 0) return rc;
    if (size > max_bytes) {
        CloseHandle(h);
        return too_big_err;
    }
    uint8_t *buf = NULL;
    rc = read_exact_from_handle(h, (size_t)size, &buf);
    CloseHandle(h);
    if (rc != 0) return rc;
    *out_buf = buf;
    *out_len = (size_t)size;
    return 0;
}

static int32_t assert_dir_empty(const wchar_t *dir_wide, size_t dir_wlen) {
    size_t pw = 0u;
    wchar_t *pattern = join_wide(dir_wide, dir_wlen, L"*", 1u, &pw);
    if (!pattern) return ERROR_FILENAME_EXCED_RANGE;
    WIN32_FIND_DATAW fd;
    HANDLE hFind = FindFirstFileW(pattern, &fd);
    free(pattern);
    if (hFind == INVALID_HANDLE_VALUE) {
        DWORD e = GetLastError();
        return e == ERROR_FILE_NOT_FOUND ? 0 : (int32_t)e;
    }
    int32_t rc = 0;
    for (;;) {
        if (wcscmp(fd.cFileName, L".") != 0 && wcscmp(fd.cFileName, L"..") != 0) {
            rc = MYLIFEOS_VAULT_ERR_NOT_EMPTY;
            break;
        }
        if (!FindNextFileW(hFind, &fd)) {
            DWORD e = GetLastError();
            rc = (e == ERROR_NO_MORE_FILES) ? 0 : (int32_t)e;
            break;
        }
    }
    FindClose(hFind);
    return rc;
}

static int id32_qsort_cmp(const void *a, const void *b) {
    return memcmp(a, b, MLV_ID_LEN);
}

static int32_t enum_vault_disk_ids(const wchar_t *root_wide, size_t root_wlen,
                                   uint8_t **ids_out, size_t *count_out, int *has_hdr_out) {
    *ids_out = NULL;
    *count_out = 0u;
    *has_hdr_out = 0;
    size_t pw = 0u;
    wchar_t *pattern = join_wide(root_wide, root_wlen, L"*", 1u, &pw);
    if (!pattern) return ERROR_FILENAME_EXCED_RANGE;
    WIN32_FIND_DATAW fd;
    HANDLE hFind = FindFirstFileW(pattern, &fd);
    free(pattern);
    if (hFind == INVALID_HANDLE_VALUE) {
        DWORD e = GetLastError();
        return e == ERROR_FILE_NOT_FOUND ? 0 : (int32_t)e;
    }
    ByteBuf ids = { 0 };
    int hdr = 0;
    int32_t rc = 0;
    for (;;) {
        if (wcscmp(fd.cFileName, L".") == 0 || wcscmp(fd.cFileName, L"..") == 0) {
            /* skip */
        } else if (fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) {
            rc = MYLIFEOS_VAULT_ERR_LINK;
            break;
        } else if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
            rc = MYLIFEOS_VAULT_ERR_LAYOUT;
            break;
        } else if (wcscmp(fd.cFileName, L"vault.mlv") == 0) {
            hdr = 1;
        } else {
            uint8_t id[MLV_ID_LEN];
            if (!is_obj_leaf_wide(fd.cFileName, id)) {
                rc = MYLIFEOS_VAULT_ERR_LAYOUT;
                break;
            }
            if (!bb_append(&ids, id, MLV_ID_LEN)) {
                rc = ERROR_OUTOFMEMORY;
                break;
            }
        }
        if (!FindNextFileW(hFind, &fd)) {
            DWORD e = GetLastError();
            rc = (e == ERROR_NO_MORE_FILES) ? 0 : (int32_t)e;
            break;
        }
    }
    FindClose(hFind);
    if (rc != 0) {
        bb_free(&ids);
        return rc;
    }
    size_t count = ids.len / MLV_ID_LEN;
    if (count > 1u) {
        qsort(ids.data, count, MLV_ID_LEN, id32_qsort_cmp);
        for (size_t i = 1u; i < count; i++) {
            if (memcmp(ids.data + (i - 1u) * MLV_ID_LEN, ids.data + i * MLV_ID_LEN, MLV_ID_LEN) == 0) {
                bb_free(&ids);
                return MYLIFEOS_VAULT_ERR_DUPLICATE;
            }
        }
    }
    *ids_out = ids.data;
    *count_out = count;
    *has_hdr_out = hdr;
    return 0;
}

static int32_t atomic_write_no_replace(const wchar_t *dir_wide, size_t dir_wlen,
                                       const wchar_t *leaf_wide, size_t leaf_wlen,
                                       const uint8_t *data, size_t data_len) {
    size_t target_wlen = 0u;
    wchar_t *target_full = join_wide(dir_wide, dir_wlen, leaf_wide, leaf_wlen, &target_wlen);
    if (!target_full) return ERROR_FILENAME_EXCED_RANGE;
    for (int attempt = 0; attempt < 16; attempt++) {
        uint8_t rnd[8];
        if (!crypto_rng(rnd, (ULONG)sizeof(rnd))) {
            free(target_full);
            return MYLIFEOS_VAULT_ERR_CRYPTO;
        }
        wchar_t temp_leaf[32];
        memcpy(temp_leaf, L".vault-tmp-", 11u * sizeof(wchar_t));
        for (size_t i = 0u; i < 16u; i++) {
            uint8_t v = (i % 2u == 0u) ? (uint8_t)(rnd[i / 2u] >> 4) : (uint8_t)(rnd[i / 2u] & 0x0Fu);
            temp_leaf[11u + i] = (wchar_t)hex_digit_lower(v);
        }
        temp_leaf[27] = L'.';
        temp_leaf[28] = L't';
        temp_leaf[29] = L'm';
        temp_leaf[30] = L'p';
        temp_leaf[31] = L'\0';
        size_t temp_wlen = 0u;
        wchar_t *temp_full = join_wide(dir_wide, dir_wlen, temp_leaf, 31u, &temp_wlen);
        if (!temp_full) {
            free(target_full);
            return ERROR_FILENAME_EXCED_RANGE;
        }
        HANDLE h = CreateFileW(temp_full, GENERIC_WRITE, 0, NULL, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, NULL);
        if (h == INVALID_HANDLE_VALUE) {
            DWORD e = GetLastError();
            free(temp_full);
            if (e == ERROR_FILE_EXISTS || e == ERROR_ALREADY_EXISTS) continue;
            free(target_full);
            return (int32_t)e;
        }
        int32_t werr = 0;
        size_t off = 0u;
        while (off < data_len) {
            size_t left = data_len - off;
            DWORD chunk = (DWORD)(left > (size_t)MLV_IO_CHUNK ? (size_t)MLV_IO_CHUNK : left);
            DWORD written = 0u;
            if (!WriteFile(h, data + off, chunk, &written, NULL) || written != chunk) {
                werr = GetLastError() ? (int32_t)GetLastError() : ERROR_WRITE_FAULT;
                break;
            }
            off += (size_t)chunk;
        }
        if (werr == 0 && !FlushFileBuffers(h)) {
            werr = GetLastError() ? (int32_t)GetLastError() : ERROR_WRITE_FAULT;
        }
        if (!CloseHandle(h) && werr == 0) {
            werr = GetLastError() ? (int32_t)GetLastError() : ERROR_WRITE_FAULT;
        }
        if (werr != 0) {
            DeleteFileW(temp_full);
            free(temp_full);
            free(target_full);
            return werr;
        }
        if (MoveFileExW(temp_full, target_full, MOVEFILE_WRITE_THROUGH)) {
            free(temp_full);
            free(target_full);
            return 0;
        }
        DWORD me = GetLastError();
        DeleteFileW(temp_full);
        free(temp_full);
        free(target_full);
        return (me == ERROR_ALREADY_EXISTS || me == ERROR_FILE_EXISTS) ? ERROR_FILE_EXISTS : (int32_t)me;
    }
    free(target_full);
    return ERROR_FILE_EXISTS;
}

static uint32_t get_be32(const uint8_t p[4]) {
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) | ((uint32_t)p[2] << 8) | (uint32_t)p[3];
}

static void put_be32(uint8_t p[4], uint32_t v) {
    p[0] = (uint8_t)(v >> 24);
    p[1] = (uint8_t)(v >> 16);
    p[2] = (uint8_t)(v >> 8);
    p[3] = (uint8_t)v;
}

static int32_t parse_header_checked(const uint8_t *v, size_t vlen, uint32_t *out_n, size_t *out_hsize) {
    if (!v || vlen < MLV_MIN_HEADER_BYTES || vlen > MLV_MAX_HEADER_BYTES) return MYLIFEOS_VAULT_ERR_FORMAT;
    if (memcmp(v, MLV_MAGIC, 4u) != 0) return MYLIFEOS_VAULT_ERR_FORMAT;
    uint32_t n = get_be32(v + 20u);
    if (n < 1u || n > MYLIFEOS_VAULT_MAX_INITIAL_OBJECTS) return MYLIFEOS_VAULT_ERR_FORMAT;
    size_t expected = MLV_H_FIXED_LEN + (size_t)n * MLV_ID_LEN + MLV_H_WRAP_TOTAL_LEN;
    if (vlen != expected) return MYLIFEOS_VAULT_ERR_FORMAT;
    for (uint32_t i = 1u; i < n; i++) {
        const uint8_t *prev = v + MLV_H_FIXED_LEN + (size_t)(i - 1u) * MLV_ID_LEN;
        const uint8_t *cur = v + MLV_H_FIXED_LEN + (size_t)i * MLV_ID_LEN;
        if (memcmp(prev, cur, MLV_ID_LEN) >= 0) return MYLIFEOS_VAULT_ERR_FORMAT;
    }
    *out_n = n;
    *out_hsize = MLV_H_FIXED_LEN + (size_t)n * MLV_ID_LEN;
    return 0;
}

static void free_entries_array(VaultEntry *entries, size_t count) {
    if (!entries) return;
    for (size_t i = 0u; i < count; i++) {
        if (entries[i].data) {
            mem_zero(entries[i].data, entries[i].data_len);
            free(entries[i].data);
        }
        free(entries[i].name);
    }
    free(entries);
}

static void free_session(VaultSession *s) {
    if (!s) return;
    free_entries_array(s->entries, s->entry_count);
    if (s->h_key_m) BCryptDestroyKey(s->h_key_m);
    mem_zero(s->name_key, sizeof(s->name_key));
    if (s->vault_bytes) {
        mem_zero(s->vault_bytes, s->vault_len);
        free(s->vault_bytes);
    }
    free(s->root_wide);
    if (s->h_root && s->h_root != INVALID_HANDLE_VALUE) CloseHandle(s->h_root);
    if (s->lock_init) DeleteCriticalSection(&s->lock);
    mem_zero(s, sizeof(*s));
    free(s);
}

static int64_t register_session(VaultSession *s) {
    if (!s || !ensure_init()) return -(int64_t)MYLIFEOS_VAULT_ERR_CRYPTO;
    EnterCriticalSection(&g_table_lock);
    int slot_idx = -1;
    for (size_t i = 0u; i < MLV_SESSION_SLOTS; i++) {
        if (!g_slots[i].used) { slot_idx = (int)i; break; }
    }
    if (slot_idx < 0) {
        LeaveCriticalSection(&g_table_lock);
        return -(int64_t)ERROR_TOO_MANY_OPEN_FILES;
    }
    uint64_t gen = (g_slots[slot_idx].generation + 1u) & MLV_GEN_MASK;
    if (gen == 0u) gen = 1u;
    g_slots[slot_idx].generation = gen;
    g_slots[slot_idx].session = s;
    g_slots[slot_idx].used = 1;
    s->refs = 1u;
    LeaveCriticalSection(&g_table_lock);
    return (int64_t)((gen << 8) | (uint64_t)slot_idx);
}

static VaultSession *acquire_session(int64_t handle) {
    if (handle <= 0 || !ensure_init()) return NULL;
    uint64_t idx = ((uint64_t)handle) & 0xFFu;
    uint64_t gen = ((uint64_t)handle) >> 8;
    if (idx >= MLV_SESSION_SLOTS || gen == 0u) return NULL;
    VaultSession *s = NULL;
    EnterCriticalSection(&g_table_lock);
    if (g_slots[idx].used && g_slots[idx].generation == gen && g_slots[idx].session) {
        s = g_slots[idx].session;
        s->refs++;
    }
    LeaveCriticalSection(&g_table_lock);
    if (s) EnterCriticalSection(&s->lock);
    return s;
}

static void release_session(VaultSession *s) {
    LeaveCriticalSection(&s->lock);
    int do_free = 0;
    EnterCriticalSection(&g_table_lock);
    s->refs--;
    if (s->closing && s->refs == 0u) do_free = 1;
    LeaveCriticalSection(&g_table_lock);
    if (do_free) free_session(s);
}

static int32_t close_session_internal(int64_t handle) {
    if (handle <= 0 || !ensure_init()) return 0;
    uint64_t idx = ((uint64_t)handle) & 0xFFu;
    uint64_t gen = ((uint64_t)handle) >> 8;
    if (idx >= MLV_SESSION_SLOTS) return 0;
    VaultSession *s = NULL;
    int do_free = 0;
    EnterCriticalSection(&g_table_lock);
    if (g_slots[idx].used && g_slots[idx].generation == gen && g_slots[idx].session) {
        s = g_slots[idx].session;
        g_slots[idx].used = 0;
        g_slots[idx].session = NULL;
        s->closing = 1;
        s->refs--;
        if (s->refs == 0u) do_free = 1;
    }
    LeaveCriticalSection(&g_table_lock);
    if (do_free) free_session(s);
    return 0;
}

static int entry_name_qsort_cmp(const void *a, const void *b) {
    const VaultEntry *ea = (const VaultEntry *)a;
    const VaultEntry *eb = (const VaultEntry *)b;
    return bytes_cmp(ea->name, ea->name_len, eb->name, eb->name_len);
}

static int entries_find_index(const VaultEntry *entries, size_t count,
                              const uint8_t *name, size_t name_len, size_t *pos_out) {
    size_t lo = 0u, hi = count;
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2u;
        int c = bytes_cmp(entries[mid].name, entries[mid].name_len, name, name_len);
        if (c < 0) lo = mid + 1u;
        else if (c > 0) hi = mid;
        else { *pos_out = mid; return 1; }
    }
    *pos_out = lo;
    return 0;
}

static int32_t load_entries_from_disk(VaultSession *s, uint32_t n_init,
                                      VaultEntry **out_entries, size_t *out_count, size_t *out_records) {
    uint8_t *disk_ids = NULL;
    size_t disk_count = 0u;
    int has_hdr = 0;
    uint8_t *is_init = NULL;
    VaultEntry *entries = NULL;
    uint8_t *disk2 = NULL;
    size_t count2 = 0u;
    uint8_t *env = NULL;
    uint8_t *pt = NULL;
    size_t pt_alloc = 0u;
    uint8_t *name_copy = NULL;
    uint8_t *data_copy = NULL;
    size_t data_copy_len = 0u;
    NameView *views = NULL;
    int32_t rc = 0;
    size_t record_total = 0u;
    size_t guide_total = 0u;
    size_t i = 0u;

    rc = enum_vault_disk_ids(s->root_wide, s->root_wlen, &disk_ids, &disk_count, &has_hdr);
    if (rc != 0) goto fail;
    if (!has_hdr) { rc = MYLIFEOS_VAULT_ERR_LAYOUT; goto fail; }
    is_init = (uint8_t *)calloc(disk_count ? disk_count : 1u, 1u);
    if (!is_init) { rc = ERROR_OUTOFMEMORY; goto fail; }

    const uint8_t *h_ids = s->vault_bytes + MLV_H_FIXED_LEN;
    size_t hi = 0u, di = 0u;
    while (hi < (size_t)n_init) {
        const uint8_t *hid = h_ids + hi * MLV_ID_LEN;
        while (di < disk_count && memcmp(disk_ids + di * MLV_ID_LEN, hid, MLV_ID_LEN) < 0) di++;
        if (di >= disk_count || memcmp(disk_ids + di * MLV_ID_LEN, hid, MLV_ID_LEN) != 0) {
            rc = MYLIFEOS_VAULT_ERR_LAYOUT;
            goto fail;
        }
        is_init[di] = 1;
        hi++;
        di++;
    }

    entries = (VaultEntry *)calloc(disk_count ? disk_count : 1u, sizeof(VaultEntry));
    if (!entries) { rc = ERROR_OUTOFMEMORY; goto fail; }

    for (i = 0u; i < disk_count; i++) {
        env = NULL;
        pt = NULL;
        pt_alloc = 0u;
        name_copy = NULL;
        data_copy = NULL;
        data_copy_len = 0u;
        const uint8_t *raw_id = disk_ids + i * MLV_ID_LEN;
        wchar_t leaf[69];
        id_to_leaf_wide(raw_id, leaf);
        size_t env_len = 0u;
        rc = read_regular_checked(s->root_wide, s->root_wlen, leaf, 68u, MLV_MAX_ENV_BYTES,
                                  MYLIFEOS_VAULT_ERR_TOO_LARGE, &env, &env_len);
        if (rc != 0) goto fail;
        if (env_len < MLV_MIN_ENV_BYTES) { rc = MYLIFEOS_VAULT_ERR_FORMAT; goto fail; }
        size_t pt_len = env_len - MLV_NONCE_LEN - MLV_TAG_LEN;
        uint8_t aad[MLV_OBJ_AAD_LEN];
        memcpy(aad, MLV_MAGIC, 4u);
        memcpy(aad + 4u, s->vault_bytes + 4u, MLV_SALT_LEN);
        memcpy(aad + 20u, raw_id, MLV_ID_LEN);
        pt = (uint8_t *)malloc(pt_len ? pt_len : 1u);
        if (!pt) { rc = ERROR_OUTOFMEMORY; goto fail; }
        memset(pt, 0, pt_len);
        pt_alloc = pt_len;
        int ok = aes_gcm_open_env(s->h_key_m, aad, MLV_OBJ_AAD_LEN, env, env_len, pt);
        free(env);
        env = NULL;
        if (!ok) { rc = MYLIFEOS_VAULT_ERR_OBJECT_AUTH; goto fail; }
        uint8_t *sep = (uint8_t *)memchr(pt, 0, pt_len);
        if (!sep) { rc = MYLIFEOS_VAULT_ERR_FORMAT; goto fail; }
        size_t path_len = (size_t)(sep - pt);
        size_t data_len = pt_len - path_len - 1u;
        PathKind kind = PATH_KIND_NONE;
        rc = validate_rel_path(pt, path_len, &kind);
        if (rc != 0) goto fail;
        if (!is_init[i] && kind != PATH_KIND_RECORD) { rc = MYLIFEOS_VAULT_ERR_PATH; goto fail; }
        uint8_t recalc[MLV_ID_LEN];
        if (!compute_id_from_name_key(s->name_key, pt, path_len, recalc)) {
            rc = MYLIFEOS_VAULT_ERR_CRYPTO;
            goto fail;
        }
        if (!ct_equal32(recalc, raw_id)) { rc = MYLIFEOS_VAULT_ERR_OBJECT_AUTH; goto fail; }
        if (data_len > MYLIFEOS_VAULT_MAX_OBJECT_BYTES) { rc = MYLIFEOS_VAULT_ERR_TOO_LARGE; goto fail; }
        name_copy = (uint8_t *)malloc(path_len);
        data_copy = (uint8_t *)malloc(data_len ? data_len : 1u);
        data_copy_len = data_len;
        if (!name_copy || !data_copy) { rc = ERROR_OUTOFMEMORY; goto fail; }
        memcpy(name_copy, pt, path_len);
        if (data_len > 0u) memcpy(data_copy, pt + path_len + 1u, data_len);
        mem_zero(pt, pt_alloc);
        free(pt);
        pt = NULL;
        pt_alloc = 0u;
        entries[i].name = name_copy;
        entries[i].name_len = path_len;
        entries[i].data = data_copy;
        entries[i].data_len = data_len;
        entries[i].kind = kind;
        entries[i].in_initial = is_init[i];
        name_copy = NULL;
        data_copy = NULL;
        data_copy_len = 0u;
        if (kind == PATH_KIND_RECORD) record_total++;
        else if (kind == PATH_KIND_GUIDE) guide_total++;
    }

    if (guide_total != 1u) { rc = MYLIFEOS_VAULT_ERR_LAYOUT; goto fail; }
    if (record_total > MLV_RECORD_LIMIT) { rc = MYLIFEOS_VAULT_ERR_TOO_LARGE; goto fail; }

    views = (NameView *)calloc(disk_count ? disk_count : 1u, sizeof(NameView));
    if (!views) { rc = ERROR_OUTOFMEMORY; goto fail; }
    for (i = 0u; i < disk_count; i++) {
        views[i].name = entries[i].name;
        views[i].name_len = entries[i].name_len;
    }
    rc = check_name_views_conflicts(views, disk_count);
    free(views);
    views = NULL;
    if (rc != 0) goto fail;

    qsort(entries, disk_count, sizeof(VaultEntry), entry_name_qsort_cmp);

    uint8_t *vb2 = NULL;
    size_t vblen2 = 0u;
    rc = read_regular_checked(s->root_wide, s->root_wlen, L"vault.mlv", 9u, MLV_MAX_HEADER_BYTES,
                              MYLIFEOS_VAULT_ERR_FORMAT, &vb2, &vblen2);
    if (rc != 0) goto fail;
    int same_hdr = (vblen2 == s->vault_len && memcmp(vb2, s->vault_bytes, vblen2) == 0);
    mem_zero(vb2, vblen2);
    free(vb2);
    if (!same_hdr) { rc = MYLIFEOS_VAULT_ERR_CHANGED; goto fail; }

    int has_hdr2 = 0;
    rc = enum_vault_disk_ids(s->root_wide, s->root_wlen, &disk2, &count2, &has_hdr2);
    if (rc != 0) goto fail;
    if (!has_hdr2 || count2 != disk_count ||
        (count2 > 0u && memcmp(disk2, disk_ids, count2 * MLV_ID_LEN) != 0)) {
        rc = MYLIFEOS_VAULT_ERR_CHANGED;
        goto fail;
    }
    free(disk2);
    disk2 = NULL;
    free(is_init);
    free(disk_ids);
    *out_entries = entries;
    *out_count = disk_count;
    *out_records = record_total;
    return 0;

fail:
    if (env) free(env);
    if (pt) { mem_zero(pt, pt_alloc); free(pt); }
    free(name_copy);
    if (data_copy) { mem_zero(data_copy, data_copy_len); free(data_copy); }
    free(views);
    free(is_init);
    free(disk_ids);
    free(disk2);
    free_entries_array(entries, disk_count);
    return rc;
}

static int32_t open_session_from_dir(const uint8_t *dir, size_t dir_len,
                                     const uint8_t *credential, size_t credential_len,
                                     int use_recovery, VaultSession **out_s) {
    *out_s = NULL;
    HANDLE h_root = INVALID_HANDLE_VALUE;
    wchar_t *root_wide = NULL;
    size_t root_wlen = 0u;
    BY_HANDLE_FILE_INFORMATION fbi;
    memset(&fbi, 0, sizeof(fbi));
    uint8_t *vb = NULL;
    size_t vblen = 0u;
    uint8_t m32[MLV_KEY_LEN] = { 0 };
    uint8_t k32[MLV_KEY_LEN] = { 0 };
    uint8_t r32[MLV_KEY_LEN] = { 0 };
    VaultSession *s = NULL;
    int32_t rc = ERROR_INVALID_PARAMETER;

    if (!ensure_init()) {
        rc = MYLIFEOS_VAULT_ERR_CRYPTO;
        goto fail;
    }
    if (use_recovery) {
        if (!validate_recovery_hex(credential, credential_len, r32)) {
            rc = MYLIFEOS_VAULT_ERR_RECOVERY_HEX;
            goto fail;
        }
    } else {
        if (!credential || credential_len == 0u || credential_len > MYLIFEOS_VAULT_PASSWORD_MAX_BYTES) {
            rc = MYLIFEOS_VAULT_ERR_PASSWORD;
            goto fail;
        }
    }

    rc = open_dir_pinned(dir, dir_len, &h_root, &root_wide, &root_wlen, &fbi);
    if (rc != 0) goto fail;
    rc = read_regular_checked(root_wide, root_wlen, L"vault.mlv", 9u, MLV_MAX_HEADER_BYTES,
                              MYLIFEOS_VAULT_ERR_FORMAT, &vb, &vblen);
    if (rc != 0) goto fail;
    uint32_t n_init = 0u;
    size_t h_size = 0u;
    rc = parse_header_checked(vb, vblen, &n_init, &h_size);
    if (rc != 0) goto fail;

    if (use_recovery) {
        int ok = unwrap_m_with_key32(r32, vb, h_size, 0x52u, vb + h_size + MLV_WRAP_LEN, m32);
        mem_zero(r32, sizeof(r32));
        if (!ok) { rc = MYLIFEOS_VAULT_ERR_AUTH; goto fail; }
    } else {
        if (!derive_k(credential, credential_len, vb + 4u, k32)) {
            mem_zero(k32, sizeof(k32));
            rc = MYLIFEOS_VAULT_ERR_CRYPTO;
            goto fail;
        }
        int ok = unwrap_m_with_key32(k32, vb, h_size, 0x50u, vb + h_size, m32);
        mem_zero(k32, sizeof(k32));
        if (!ok) { rc = MYLIFEOS_VAULT_ERR_AUTH; goto fail; }
    }

    s = (VaultSession *)calloc(1u, sizeof(VaultSession));
    if (!s) { rc = ERROR_OUTOFMEMORY; goto fail; }
    InitializeCriticalSection(&s->lock);
    s->lock_init = 1;
    s->h_root = h_root;
    h_root = INVALID_HANDLE_VALUE;
    s->root_wide = root_wide;
    s->root_wlen = root_wlen;
    root_wide = NULL;
    s->root_vol = fbi.dwVolumeSerialNumber;
    s->root_idx_hi = fbi.nFileIndexHigh;
    s->root_idx_lo = fbi.nFileIndexLow;
    s->vault_bytes = vb;
    s->vault_len = vblen;
    vb = NULL;
    memcpy(s->salt, s->vault_bytes + 4u, MLV_SALT_LEN);

    int mk_ok = key_import32(m32, &s->h_key_m);
    int nk_ok = mk_ok ? derive_name_key(m32, s->name_key) : 0;
    mem_zero(m32, sizeof(m32));
    if (!mk_ok || !nk_ok) { rc = MYLIFEOS_VAULT_ERR_CRYPTO; goto fail; }

    rc = load_entries_from_disk(s, n_init, &s->entries, &s->entry_count, &s->record_count);
    if (rc != 0) goto fail;
    *out_s = s;
    return 0;

fail:
    mem_zero(m32, sizeof(m32));
    mem_zero(k32, sizeof(k32));
    mem_zero(r32, sizeof(r32));
    if (s) {
        free_session(s);
    } else {
        if (vb) { mem_zero(vb, vblen); free(vb); }
        free(root_wide);
        if (h_root != INVALID_HANDLE_VALUE) CloseHandle(h_root);
    }
    return rc ? rc : ERROR_INVALID_PARAMETER;
}

static int32_t session_check_root_and_header(VaultSession *s) {
    BY_HANDLE_FILE_INFORMATION fbi_cur;
    memset(&fbi_cur, 0, sizeof(fbi_cur));
    if (!GetFileInformationByHandle(s->h_root, &fbi_cur)) return (int32_t)GetLastError();
    if (fbi_cur.dwVolumeSerialNumber != s->root_vol ||
        fbi_cur.nFileIndexHigh != s->root_idx_hi ||
        fbi_cur.nFileIndexLow != s->root_idx_lo) {
        return MYLIFEOS_VAULT_ERR_CHANGED;
    }
    HANDLE h_path = INVALID_HANDLE_VALUE;
    wchar_t *final_w = NULL;
    size_t final_wlen = 0u;
    BY_HANDLE_FILE_INFORMATION fbi_path;
    int32_t rc = open_wide_dir_pinned(s->root_wide, &h_path, &final_w, &final_wlen, &fbi_path);
    free(final_w);
    if (rc != 0) return rc;
    CloseHandle(h_path);
    if (fbi_path.dwVolumeSerialNumber != s->root_vol ||
        fbi_path.nFileIndexHigh != s->root_idx_hi ||
        fbi_path.nFileIndexLow != s->root_idx_lo) {
        return MYLIFEOS_VAULT_ERR_CHANGED;
    }

    uint8_t *vb = NULL;
    size_t vblen = 0u;
    rc = read_regular_checked(s->root_wide, s->root_wlen, L"vault.mlv", 9u, MLV_MAX_HEADER_BYTES,
                              MYLIFEOS_VAULT_ERR_FORMAT, &vb, &vblen);
    if (rc != 0) return rc;
    int same = (vblen == s->vault_len && memcmp(vb, s->vault_bytes, vblen) == 0);
    mem_zero(vb, vblen);
    free(vb);
    return same ? 0 : MYLIFEOS_VAULT_ERR_CHANGED;
}

static int32_t seal_object_envelope(BCRYPT_KEY_HANDLE h_key_m, const uint8_t salt16[MLV_SALT_LEN],
                                    const uint8_t id32[MLV_ID_LEN],
                                    const uint8_t *rel, size_t rel_len,
                                    const uint8_t *data, size_t data_len,
                                    uint8_t **out_env, size_t *out_env_len) {
    *out_env = NULL;
    *out_env_len = 0u;
    if (data_len > MYLIFEOS_VAULT_MAX_OBJECT_BYTES) return MYLIFEOS_VAULT_ERR_TOO_LARGE;
    if (rel_len == 0u || rel_len > MYLIFEOS_VAULT_MAX_PATH_BYTES || (!data && data_len > 0u)) {
        return ERROR_INVALID_PARAMETER;
    }
    size_t pt_len = rel_len + 1u + data_len;
    uint8_t *pt = (uint8_t *)malloc(pt_len);
    if (!pt) return ERROR_OUTOFMEMORY;
    memcpy(pt, rel, rel_len);
    pt[rel_len] = 0u;
    if (data_len > 0u) memcpy(pt + rel_len + 1u, data, data_len);
    uint8_t aad[MLV_OBJ_AAD_LEN];
    memcpy(aad, MLV_MAGIC, 4u);
    memcpy(aad + 4u, salt16, MLV_SALT_LEN);
    memcpy(aad + 20u, id32, MLV_ID_LEN);
    size_t env_len = MLV_NONCE_LEN + pt_len + MLV_TAG_LEN;
    uint8_t *env = (uint8_t *)malloc(env_len);
    if (!env) {
        mem_zero(pt, pt_len);
        free(pt);
        return ERROR_OUTOFMEMORY;
    }
    int ok = aes_gcm_seal_env(h_key_m, aad, MLV_OBJ_AAD_LEN, pt, pt_len, env);
    mem_zero(pt, pt_len);
    free(pt);
    if (!ok) {
        mem_zero(env, env_len);
        free(env);
        return MYLIFEOS_VAULT_ERR_CRYPTO;
    }
    *out_env = env;
    *out_env_len = env_len;
    return 0;
}

int64_t mylifeos_vault_unlock_password(const uint8_t *dir, size_t dir_len,
                                       const uint8_t *password, size_t password_len) {
    VaultSession *s = NULL;
    int32_t rc = open_session_from_dir(dir, dir_len, password, password_len, 0, &s);
    if (rc != 0) return -(int64_t)rc;
    int64_t h = register_session(s);
    if (h <= 0) { free_session(s); return h; }
    return h;
}

int64_t mylifeos_vault_unlock_recovery(const uint8_t *dir, size_t dir_len,
                                       const uint8_t *recovery_hex, size_t recovery_hex_len) {
    VaultSession *s = NULL;
    int32_t rc = open_session_from_dir(dir, dir_len, recovery_hex, recovery_hex_len, 1, &s);
    if (rc != 0) return -(int64_t)rc;
    int64_t h = register_session(s);
    if (h <= 0) { free_session(s); return h; }
    return h;
}

int32_t mylifeos_vault_close(int64_t session) {
    return close_session_internal(session);
}

int32_t mylifeos_vault_reload(int64_t session) {
    VaultSession *s = acquire_session(session);
    if (!s) return MYLIFEOS_VAULT_ERR_SESSION;
    int32_t rc = session_check_root_and_header(s);
    if (rc != 0) {
        release_session(s);
        return rc;
    }
    uint32_t n_init = get_be32(s->vault_bytes + 20u);
    VaultEntry *ne = NULL;
    size_t nc = 0u, nr = 0u;
    rc = load_entries_from_disk(s, n_init, &ne, &nc, &nr);
    if (rc == 0) {
        free_entries_array(s->entries, s->entry_count);
        s->entries = ne;
        s->entry_count = nc;
        s->record_count = nr;
    }
    release_session(s);
    return rc;
}

int64_t mylifeos_vault_count(int64_t session) {
    VaultSession *s = acquire_session(session);
    if (!s) return -(int64_t)MYLIFEOS_VAULT_ERR_SESSION;
    int64_t n = (int64_t)s->entry_count;
    release_session(s);
    return n;
}

static int64_t session_read_field(int64_t session, uint64_t index, uint8_t *out, size_t out_cap, int is_name) {
    VaultSession *s = acquire_session(session);
    if (!s) return -(int64_t)MYLIFEOS_VAULT_ERR_SESSION;
    int64_t res = 0;
    if (index >= (uint64_t)s->entry_count) {
        res = -(int64_t)MYLIFEOS_VAULT_ERR_RANGE;
    } else {
        VaultEntry *e = &s->entries[(size_t)index];
        const uint8_t *src = is_name ? e->name : e->data;
        size_t n = is_name ? e->name_len : e->data_len;
        if (out_cap == 0u) {
            res = (int64_t)n;
        } else if (!out) {
            res = -(int64_t)ERROR_INVALID_PARAMETER;
        } else if (out_cap < n) {
            res = -(int64_t)ERROR_INSUFFICIENT_BUFFER;
        } else {
            if (n > 0u) memcpy(out, src, n);
            res = (int64_t)n;
        }
    }
    release_session(s);
    return res;
}

int64_t mylifeos_vault_name(int64_t session, uint64_t index, uint8_t *out, size_t out_cap) {
    return session_read_field(session, index, out, out_cap, 1);
}

int64_t mylifeos_vault_data(int64_t session, uint64_t index, uint8_t *out, size_t out_cap) {
    return session_read_field(session, index, out, out_cap, 0);
}

int32_t mylifeos_vault_zero(uint8_t *ptr, size_t len) {
    if (!ptr && len > 0u) return ERROR_INVALID_PARAMETER;
    if (ptr && len > 0u) SecureZeroMemory(ptr, len);
    return 0;
}

int32_t mylifeos_vault_append(int64_t session, const uint8_t *name, size_t name_len,
                              const uint8_t *data, size_t data_len) {
    if (!name || name_len == 0u || name_len > MYLIFEOS_VAULT_MAX_PATH_BYTES || (!data && data_len > 0u)) {
        return ERROR_INVALID_PARAMETER;
    }
    if (data_len > MYLIFEOS_VAULT_MAX_OBJECT_BYTES) return MYLIFEOS_VAULT_ERR_TOO_LARGE;
    PathKind kind = PATH_KIND_NONE;
    int32_t rc = validate_rel_path(name, name_len, &kind);
    if (rc != 0) return rc;
    if (kind != PATH_KIND_RECORD) return MYLIFEOS_VAULT_ERR_PATH;

    VaultSession *s = acquire_session(session);
    if (!s) return MYLIFEOS_VAULT_ERR_SESSION;
    size_t pos = 0u;
    uint8_t *name_copy = NULL;
    uint8_t *data_copy = NULL;
    uint8_t *env = NULL;
    uint8_t *r_env = NULL;
    uint8_t *r_pt = NULL;
    size_t r_pt_len = 0u;

    if (s->record_count >= MLV_RECORD_LIMIT) { rc = MYLIFEOS_VAULT_ERR_TOO_LARGE; goto done; }
    if (entries_find_index(s->entries, s->entry_count, name, name_len, &pos)) {
        rc = ERROR_FILE_EXISTS;
        goto done;
    }
    name_copy = (uint8_t *)malloc(name_len);
    data_copy = (uint8_t *)malloc(data_len ? data_len : 1u);
    if (!name_copy || !data_copy) { rc = ERROR_OUTOFMEMORY; goto done; }
    memcpy(name_copy, name, name_len);
    if (data_len > 0u) memcpy(data_copy, data, data_len);
    if (s->entry_count == (size_t)-1 / sizeof(VaultEntry)) { rc = ERROR_OUTOFMEMORY; goto done; }
    VaultEntry *grown = (VaultEntry *)realloc(s->entries, (s->entry_count + 1u) * sizeof(VaultEntry));
    if (!grown) { rc = ERROR_OUTOFMEMORY; goto done; }
    s->entries = grown;

    rc = session_check_root_and_header(s);
    if (rc != 0) goto done;

    uint8_t id[MLV_ID_LEN];
    if (!compute_id_from_name_key(s->name_key, name, name_len, id)) { rc = MYLIFEOS_VAULT_ERR_CRYPTO; goto done; }
    size_t env_len = 0u;
    rc = seal_object_envelope(s->h_key_m, s->salt, id, name, name_len, data, data_len, &env, &env_len);
    if (rc != 0) goto done;
    wchar_t leaf[69];
    id_to_leaf_wide(id, leaf);
    rc = atomic_write_no_replace(s->root_wide, s->root_wlen, leaf, 68u, env, env_len);
    if (rc != 0) goto done;

    size_t r_env_len = 0u;
    rc = read_regular_checked(s->root_wide, s->root_wlen, leaf, 68u, MLV_MAX_ENV_BYTES,
                              MYLIFEOS_VAULT_ERR_TOO_LARGE, &r_env, &r_env_len);
    if (rc != 0) goto done;
    if (r_env_len < MLV_MIN_ENV_BYTES) { rc = MYLIFEOS_VAULT_ERR_VERIFY; goto done; }
    r_pt_len = r_env_len - MLV_NONCE_LEN - MLV_TAG_LEN;
    r_pt = (uint8_t *)malloc(r_pt_len ? r_pt_len : 1u);
    if (!r_pt) { rc = ERROR_OUTOFMEMORY; goto done; }
    uint8_t aad[MLV_OBJ_AAD_LEN];
    memcpy(aad, MLV_MAGIC, 4u);
    memcpy(aad + 4u, s->salt, MLV_SALT_LEN);
    memcpy(aad + 20u, id, MLV_ID_LEN);
    int dec_ok = aes_gcm_open_env(s->h_key_m, aad, MLV_OBJ_AAD_LEN, r_env, r_env_len, r_pt);
    if (!dec_ok || r_pt_len != name_len + 1u + data_len ||
        memcmp(r_pt, name, name_len) != 0 || r_pt[name_len] != 0u ||
        (data_len > 0u && memcmp(r_pt + name_len + 1u, data, data_len) != 0)) {
        rc = MYLIFEOS_VAULT_ERR_VERIFY;
        goto done;
    }
    uint8_t id_verify[MLV_ID_LEN];
    if (!compute_id_from_name_key(s->name_key, r_pt, name_len, id_verify) ||
        !ct_equal32(id_verify, id)) {
        rc = MYLIFEOS_VAULT_ERR_VERIFY;
        goto done;
    }

    memmove(s->entries + pos + 1u, s->entries + pos, (s->entry_count - pos) * sizeof(VaultEntry));
    s->entries[pos].name = name_copy;
    s->entries[pos].name_len = name_len;
    s->entries[pos].data = data_copy;
    s->entries[pos].data_len = data_len;
    s->entries[pos].kind = PATH_KIND_RECORD;
    s->entries[pos].in_initial = 0;
    name_copy = NULL;
    data_copy = NULL;
    s->entry_count++;
    s->record_count++;
    rc = 0;

done:
    if (env) free(env);
    if (r_env) free(r_env);
    if (r_pt) { mem_zero(r_pt, r_pt_len); free(r_pt); }
    free(name_copy);
    if (data_copy) { mem_zero(data_copy, data_len); free(data_copy); }
    release_session(s);
    return rc;
}

int64_t mylifeos_vault_create(const uint8_t *dir, size_t dir_len,
                              const uint8_t *password, size_t password_len,
                              const uint8_t *guide, size_t guide_len,
                              uint8_t *out_recovery_hex, size_t recovery_hex_cap) {
    int64_t ret = -1;
    int32_t rc = 0;
    HANDLE h_dir = INVALID_HANDLE_VALUE;
    wchar_t *dst_wide = NULL;
    size_t dst_wlen = 0u;
    uint8_t m32[MLV_KEY_LEN] = { 0 };
    uint8_t r32[MLV_KEY_LEN] = { 0 };
    uint8_t k32[MLV_KEY_LEN] = { 0 };
    uint8_t salt16[MLV_SALT_LEN] = { 0 };
    uint8_t name_key[MLV_KEY_LEN] = { 0 };
    uint8_t r_hex[MYLIFEOS_VAULT_RECOVERY_HEX_BYTES] = { 0 };
    BCRYPT_KEY_HANDLE hM = NULL;
    uint8_t *env = NULL;
    VaultSession *s = NULL;
    VaultSession *s_rec = NULL;

    if (!out_recovery_hex || recovery_hex_cap < MYLIFEOS_VAULT_RECOVERY_HEX_BYTES) {
        rc = ERROR_INVALID_PARAMETER;
        goto done;
    }
    if (!validate_create_password(password, password_len)) {
        rc = MYLIFEOS_VAULT_ERR_PASSWORD;
        goto done;
    }
    if (!guide && guide_len > 0u) { rc = ERROR_INVALID_PARAMETER; goto done; }
    if (guide_len > MYLIFEOS_VAULT_MAX_OBJECT_BYTES) { rc = MYLIFEOS_VAULT_ERR_TOO_LARGE; goto done; }
    if (!ensure_init()) { rc = MYLIFEOS_VAULT_ERR_CRYPTO; goto done; }

    rc = open_dir_pinned(dir, dir_len, &h_dir, &dst_wide, &dst_wlen, NULL);
    if (rc != 0) goto done;
    rc = assert_dir_empty(dst_wide, dst_wlen);
    if (rc != 0) goto done;

    if (!crypto_rng(m32, MLV_KEY_LEN) || !crypto_rng(r32, MLV_KEY_LEN) || !crypto_rng(salt16, MLV_SALT_LEN)) {
        rc = MYLIFEOS_VAULT_ERR_CRYPTO;
        goto done;
    }
    if (!derive_k(password, password_len, salt16, k32) || !derive_name_key(m32, name_key)) {
        rc = MYLIFEOS_VAULT_ERR_CRYPTO;
        goto done;
    }
    uint8_t id_guide[MLV_ID_LEN];
    if (!compute_id_from_name_key(name_key, MLV_GUIDE_UTF8, MLV_GUIDE_UTF8_LEN, id_guide)) {
        rc = MYLIFEOS_VAULT_ERR_CRYPTO;
        goto done;
    }

    uint8_t hv[MLV_MIN_HEADER_BYTES];
    memset(hv, 0, sizeof(hv));
    memcpy(hv, MLV_MAGIC, 4u);
    memcpy(hv + 4u, salt16, MLV_SALT_LEN);
    put_be32(hv + 20u, 1u);
    memcpy(hv + 24u, id_guide, MLV_ID_LEN);
    const size_t h_size = MLV_H_FIXED_LEN + MLV_ID_LEN;
    int wrap_k_ok = wrap_m_with_key32(k32, hv, h_size, 0x50u, m32, hv + h_size);
    mem_zero(k32, sizeof(k32));
    int wrap_r_ok = wrap_m_with_key32(r32, hv, h_size, 0x52u, m32, hv + h_size + MLV_WRAP_LEN);
    if (!wrap_k_ok || !wrap_r_ok) { rc = MYLIFEOS_VAULT_ERR_CRYPTO; goto done; }

    if (!key_import32(m32, &hM)) { rc = MYLIFEOS_VAULT_ERR_CRYPTO; goto done; }
    size_t env_len = 0u;
    rc = seal_object_envelope(hM, salt16, id_guide, MLV_GUIDE_UTF8, MLV_GUIDE_UTF8_LEN,
                              guide, guide_len, &env, &env_len);
    BCryptDestroyKey(hM);
    hM = NULL;
    if (rc != 0) goto done;

    wchar_t obj_leaf[69];
    id_to_leaf_wide(id_guide, obj_leaf);
    rc = atomic_write_no_replace(dst_wide, dst_wlen, obj_leaf, 68u, env, env_len);
    free(env);
    env = NULL;
    if (rc != 0) goto done;
    rc = atomic_write_no_replace(dst_wide, dst_wlen, L"vault.mlv", 9u, hv, (size_t)h_size + MLV_H_WRAP_TOTAL_LEN);
    if (rc != 0) goto done;
    CloseHandle(h_dir);
    h_dir = INVALID_HANDLE_VALUE;
    free(dst_wide);
    dst_wide = NULL;

    rc = open_session_from_dir(dir, dir_len, password, password_len, 0, &s);
    if (rc != 0) goto done;
    if (s->entry_count != 1u || s->entries[0].kind != PATH_KIND_GUIDE ||
        !s->entries[0].in_initial || s->entries[0].name_len != MLV_GUIDE_UTF8_LEN ||
        memcmp(s->entries[0].name, MLV_GUIDE_UTF8, MLV_GUIDE_UTF8_LEN) != 0 ||
        s->entries[0].data_len != guide_len ||
        (guide_len > 0u && memcmp(s->entries[0].data, guide, guide_len) != 0)) {
        rc = MYLIFEOS_VAULT_ERR_VERIFY;
        goto done;
    }

    bytes_to_hex_lower(r32, MLV_KEY_LEN, r_hex);
    rc = open_session_from_dir(dir, dir_len, r_hex, MYLIFEOS_VAULT_RECOVERY_HEX_BYTES, 1, &s_rec);
    if (rc != 0) goto done;
    if (s_rec->entry_count != 1u || s_rec->entries[0].data_len != guide_len ||
        (guide_len > 0u && memcmp(s_rec->entries[0].data, guide, guide_len) != 0)) {
        rc = MYLIFEOS_VAULT_ERR_VERIFY;
        goto done;
    }
    free_session(s_rec);
    s_rec = NULL;

    int64_t handle = register_session(s);
    if (handle <= 0) { rc = (int32_t)(-handle); goto done; }
    s = NULL;
    memcpy(out_recovery_hex, r_hex, MYLIFEOS_VAULT_RECOVERY_HEX_BYTES);
    ret = handle;
    rc = 0;

done:
    if (env) free(env);
    if (hM) BCryptDestroyKey(hM);
    if (s) free_session(s);
    if (s_rec) free_session(s_rec);
    if (dst_wide) free(dst_wide);
    if (h_dir != INVALID_HANDLE_VALUE) CloseHandle(h_dir);
    mem_zero(m32, sizeof(m32));
    mem_zero(r32, sizeof(r32));
    mem_zero(k32, sizeof(k32));
    mem_zero(name_key, sizeof(name_key));
    mem_zero(r_hex, sizeof(r_hex));
    if (ret < 0) {
        if (out_recovery_hex) mem_zero(out_recovery_hex, recovery_hex_cap);
        return -(int64_t)(rc ? rc : ERROR_INVALID_PARAMETER);
    }
    return ret;
}

typedef struct {
    uint8_t *rel;
    size_t rel_len;
    uint64_t size;
    PathKind kind;
    DWORD vol;
    DWORD idx_hi;
    DWORD idx_lo;
    uint8_t id[MLV_ID_LEN];
} SourceItem;

typedef struct {
    SourceItem *items;
    size_t count;
    size_t cap;
} SourceVec;

static void source_vec_free(SourceVec *v) {
    if (v->items) {
        for (size_t i = 0u; i < v->count; i++) {
            if (v->items[i].rel) {
                mem_zero(v->items[i].rel, v->items[i].rel_len);
                free(v->items[i].rel);
            }
        }
        free(v->items);
    }
    v->items = NULL;
    v->count = 0u;
    v->cap = 0u;
}

static int source_vec_push(SourceVec *v, SourceItem *it) {
    if (v->count == v->cap) {
        size_t ncap = v->cap ? v->cap * 2u : 64u;
        if (ncap < v->cap || ncap > 1000000u) return 0;
        SourceItem *p = (SourceItem *)realloc(v->items, ncap * sizeof(SourceItem));
        if (!p) return 0;
        v->items = p;
        v->cap = ncap;
    }
    v->items[v->count] = *it;
    v->count++;
    it->rel = NULL;
    return 1;
}

static int paths_overlap_wide(const wchar_t *a, size_t alen, const wchar_t *b, size_t blen) {
    while (alen > 1u && a[alen - 1u] == L'\\') alen--;
    while (blen > 1u && b[blen - 1u] == L'\\') blen--;
    size_t min_len = alen < blen ? alen : blen;
    if (min_len == 0u || min_len > 32700u) return -1;
    int r = CompareStringOrdinal(a, (int)min_len, b, (int)min_len, TRUE);
    if (r == 0) return -1;
    if (r != CSTR_EQUAL) return 0;
    if (alen == blen) return 1;
    wchar_t next_ch = (alen > min_len) ? a[min_len] : b[min_len];
    return next_ch == L'\\' ? 1 : 0;
}

static int build_child_rel(const uint8_t *parent_rel, size_t parent_rel_len,
                           const uint8_t *seg, size_t seg_len, uint8_t **out_rel, size_t *out_rel_len) {
    *out_rel = NULL;
    *out_rel_len = 0u;
    size_t total = (parent_rel_len > 0u ? parent_rel_len + 1u : 0u) + seg_len;
    uint8_t *rel = (uint8_t *)malloc(total ? total : 1u);
    if (!rel) return 0;
    size_t pos = 0u;
    if (parent_rel_len > 0u) {
        memcpy(rel, parent_rel, parent_rel_len);
        rel[parent_rel_len] = (uint8_t)'/';
        pos = parent_rel_len + 1u;
    }
    memcpy(rel + pos, seg, seg_len);
    *out_rel = rel;
    *out_rel_len = total;
    return 1;
}

static wchar_t *rel_to_wide_path(const uint8_t *rel, size_t rel_len, size_t *out_wlen) {
    wchar_t *w = NULL;
    size_t wlen = 0u;
    if (!utf8_to_wide(rel, rel_len, &w, &wlen)) return NULL;
    for (size_t i = 0u; i < wlen; i++) {
        if (w[i] == L'/') w[i] = L'\\';
    }
    *out_wlen = wlen;
    return w;
}

static int32_t open_checked_subdir(const wchar_t *full_wide, HANDLE *out_h) {
    *out_h = INVALID_HANDLE_VALUE;
    HANDLE h = CreateFileW(full_wide, FILE_READ_ATTRIBUTES, FILE_SHARE_READ, NULL, OPEN_EXISTING,
                           FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, NULL);
    if (h == INVALID_HANDLE_VALUE) return (int32_t)GetLastError();
    BY_HANDLE_FILE_INFORMATION fbi;
    memset(&fbi, 0, sizeof(fbi));
    if (!GetFileInformationByHandle(h, &fbi)) {
        int32_t e = (int32_t)GetLastError();
        CloseHandle(h);
        return e ? e : ERROR_INVALID_PARAMETER;
    }
    if (fbi.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) {
        CloseHandle(h);
        return MYLIFEOS_VAULT_ERR_LINK;
    }
    if (!(fbi.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) || GetFileType(h) != FILE_TYPE_DISK) {
        CloseHandle(h);
        return ERROR_DIRECTORY;
    }
    *out_h = h;
    return 0;
}

static int32_t walk_source_tree(const wchar_t *cur_wide, size_t cur_wlen,
                                const uint8_t *parent_rel, size_t parent_rel_len,
                                int is_root, int depth, SourceVec *vec,
                                size_t *record_count, size_t *guide_count) {
    if (depth > 128) return MYLIFEOS_VAULT_ERR_SOURCE_ITEM;
    size_t pw = 0u;
    wchar_t *pattern = join_wide(cur_wide, cur_wlen, L"*", 1u, &pw);
    if (!pattern) return ERROR_FILENAME_EXCED_RANGE;
    WIN32_FIND_DATAW fd;
    HANDLE hFind = FindFirstFileW(pattern, &fd);
    free(pattern);
    if (hFind == INVALID_HANDLE_VALUE) {
        DWORD e = GetLastError();
        return e == ERROR_FILE_NOT_FOUND ? 0 : (int32_t)e;
    }
    uint8_t *u8 = NULL;
    uint8_t *rel = NULL;
    wchar_t *sub_wide = NULL;
    int32_t rc = 0;
    for (;;) {
        u8 = NULL;
        rel = NULL;
        sub_wide = NULL;
        if (wcscmp(fd.cFileName, L".") == 0 || wcscmp(fd.cFileName, L"..") == 0) goto next_entry;
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) { rc = MYLIFEOS_VAULT_ERR_LINK; goto fail; }
        size_t wlen = 0u;
        while (wlen < 260u && fd.cFileName[wlen] != L'\0') wlen++;
        if (wlen == 0u || wlen >= 260u) { rc = MYLIFEOS_VAULT_ERR_SOURCE_ITEM; goto fail; }
        size_t u8len = 0u;
        if (!wide_to_utf8(fd.cFileName, wlen, &u8, &u8len) || u8len == 0u ||
            memchr(u8, '/', u8len) != NULL || memchr(u8, '\\', u8len) != NULL) {
            rc = MYLIFEOS_VAULT_ERR_SOURCE_ITEM;
            goto fail;
        }

        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
            if (is_root) {
                if (u8len != 6u || memcmp(u8, MLV_ATTACH_DIR_UTF8, 6u) != 0) {
                    rc = MYLIFEOS_VAULT_ERR_SOURCE_ITEM;
                    goto fail;
                }
            } else {
                if (!validate_segment_bytes(u8, u8len)) { rc = MYLIFEOS_VAULT_ERR_SOURCE_ITEM; goto fail; }
            }
            size_t rel_len = 0u;
            if (!build_child_rel(parent_rel, parent_rel_len, u8, u8len, &rel, &rel_len)) {
                rc = ERROR_OUTOFMEMORY;
                goto fail;
            }
            if (rel_len > MYLIFEOS_VAULT_MAX_PATH_BYTES - 2u) {
                rc = MYLIFEOS_VAULT_ERR_SOURCE_ITEM;
                goto fail;
            }
            size_t sub_wlen = 0u;
            sub_wide = join_wide(cur_wide, cur_wlen, fd.cFileName, wlen, &sub_wlen);
            if (!sub_wide) { rc = ERROR_OUTOFMEMORY; goto fail; }
            HANDLE hd = INVALID_HANDLE_VALUE;
            rc = open_checked_subdir(sub_wide, &hd);
            if (rc != 0) goto fail;
            CloseHandle(hd);
            rc = walk_source_tree(sub_wide, sub_wlen, rel, rel_len, 0, depth + 1,
                                  vec, record_count, guide_count);
            if (rc != 0) goto fail;
            goto next_entry;
        }

        PathKind kind = PATH_KIND_NONE;
        size_t rel_len = 0u;
        if (!build_child_rel(parent_rel, parent_rel_len, u8, u8len, &rel, &rel_len)) {
            rc = ERROR_OUTOFMEMORY;
            goto fail;
        }
        if (is_root) {
            if (rel_len == MLV_GUIDE_UTF8_LEN && memcmp(rel, MLV_GUIDE_UTF8, MLV_GUIDE_UTF8_LEN) == 0) {
                kind = PATH_KIND_GUIDE;
            } else {
                if (validate_rel_path(rel, rel_len, &kind) != 0 || kind != PATH_KIND_RECORD) {
                    rc = MYLIFEOS_VAULT_ERR_SOURCE_ITEM;
                    goto fail;
                }
            }
        } else {
            if (validate_rel_path(rel, rel_len, &kind) != 0 || kind != PATH_KIND_ATTACHMENT) {
                rc = MYLIFEOS_VAULT_ERR_SOURCE_ITEM;
                goto fail;
            }
        }
        HANDLE hf = INVALID_HANDLE_VALUE;
        uint64_t fsize = 0u;
        BY_HANDLE_FILE_INFORMATION ffbi;
        memset(&ffbi, 0, sizeof(ffbi));
        rc = open_regular_handle(cur_wide, cur_wlen, fd.cFileName, wlen, &hf, &fsize, &ffbi);
        if (rc != 0) goto fail;
        CloseHandle(hf);
        if (fsize > MYLIFEOS_VAULT_MAX_OBJECT_BYTES) { rc = MYLIFEOS_VAULT_ERR_TOO_LARGE; goto fail; }
        if (kind == PATH_KIND_GUIDE) {
            (*guide_count)++;
            if (*guide_count > 1u) { rc = MYLIFEOS_VAULT_ERR_SOURCE_ITEM; goto fail; }
        } else if (kind == PATH_KIND_RECORD) {
            (*record_count)++;
            if (*record_count > MLV_RECORD_LIMIT) { rc = MYLIFEOS_VAULT_ERR_TOO_LARGE; goto fail; }
        }
        SourceItem it;
        memset(&it, 0, sizeof(it));
        it.rel = rel;
        it.rel_len = rel_len;
        it.size = fsize;
        it.kind = kind;
        it.vol = ffbi.dwVolumeSerialNumber;
        it.idx_hi = ffbi.nFileIndexHigh;
        it.idx_lo = ffbi.nFileIndexLow;
        if (vec->count >= MYLIFEOS_VAULT_MAX_INITIAL_OBJECTS) {
            rc = MYLIFEOS_VAULT_ERR_TOO_LARGE;
            goto fail;
        }
        if (!source_vec_push(vec, &it)) { rc = ERROR_OUTOFMEMORY; goto fail; }
        rel = NULL;

next_entry:
        free(u8);
        free(rel);
        free(sub_wide);
        u8 = NULL;
        rel = NULL;
        sub_wide = NULL;
        if (!FindNextFileW(hFind, &fd)) {
            DWORD e = GetLastError();
            rc = (e == ERROR_NO_MORE_FILES) ? 0 : (int32_t)e;
            break;
        }
    }
    FindClose(hFind);
    return rc;

fail:
    free(u8);
    free(rel);
    free(sub_wide);
    FindClose(hFind);
    return rc ? rc : ERROR_INVALID_PARAMETER;
}

static int32_t read_source_item_bytes(const wchar_t *src_wide, size_t src_wlen,
                                      const SourceItem *it, uint8_t **out_data, size_t *out_len) {
    *out_data = NULL;
    *out_len = 0u;
    size_t wrel_len = 0u;
    wchar_t *wrel = rel_to_wide_path(it->rel, it->rel_len, &wrel_len);
    if (!wrel) return ERROR_OUTOFMEMORY;
    HANDLE h = INVALID_HANDLE_VALUE;
    uint64_t size = 0u;
    BY_HANDLE_FILE_INFORMATION fbi;
    memset(&fbi, 0, sizeof(fbi));
    int32_t rc = open_regular_handle(src_wide, src_wlen, wrel, wrel_len, &h, &size, &fbi);
    free(wrel);
    if (rc != 0) return rc;
    if (size != it->size || size > MYLIFEOS_VAULT_MAX_OBJECT_BYTES ||
        fbi.dwVolumeSerialNumber != it->vol || fbi.nFileIndexHigh != it->idx_hi ||
        fbi.nFileIndexLow != it->idx_lo) {
        CloseHandle(h);
        return MYLIFEOS_VAULT_ERR_VERIFY;
    }
    uint8_t *buf = NULL;
    rc = read_exact_from_handle(h, (size_t)size, &buf);
    CloseHandle(h);
    if (rc != 0) return rc;
    *out_data = buf;
    *out_len = (size_t)size;
    return 0;
}

static int source_item_id_qsort_cmp(const void *a, const void *b) {
    const SourceItem *sa = (const SourceItem *)a;
    const SourceItem *sb = (const SourceItem *)b;
    return memcmp(sa->id, sb->id, MLV_ID_LEN);
}

int64_t mylifeos_vault_migrate(const uint8_t *src_dir, size_t src_dir_len,
                               const uint8_t *dst_dir, size_t dst_dir_len,
                               const uint8_t *password, size_t password_len,
                               uint8_t *out_recovery_hex, size_t recovery_hex_cap) {
    int64_t ret = -1;
    int32_t rc = 0;
    HANDLE h_src = INVALID_HANDLE_VALUE;
    HANDLE h_dst = INVALID_HANDLE_VALUE;
    wchar_t *src_wide = NULL;
    wchar_t *dst_wide = NULL;
    size_t src_wlen = 0u, dst_wlen = 0u;
    BY_HANDLE_FILE_INFORMATION src_fbi, dst_fbi;
    memset(&src_fbi, 0, sizeof(src_fbi));
    memset(&dst_fbi, 0, sizeof(dst_fbi));
    SourceVec sv;
    memset(&sv, 0, sizeof(sv));
    NameView *views = NULL;
    uint8_t m32[MLV_KEY_LEN] = { 0 };
    uint8_t r32[MLV_KEY_LEN] = { 0 };
    uint8_t k32[MLV_KEY_LEN] = { 0 };
    uint8_t salt16[MLV_SALT_LEN] = { 0 };
    uint8_t name_key[MLV_KEY_LEN] = { 0 };
    uint8_t r_hex[MYLIFEOS_VAULT_RECOVERY_HEX_BYTES] = { 0 };
    uint8_t *vb = NULL;
    size_t vb_len = 0u;
    uint8_t *env = NULL;
    uint8_t *fdata = NULL;
    size_t fdata_len = 0u;
    BCRYPT_KEY_HANDLE hM = NULL;
    VaultSession *s = NULL;
    size_t i = 0u;

    if (!out_recovery_hex || recovery_hex_cap < MYLIFEOS_VAULT_RECOVERY_HEX_BYTES) {
        rc = ERROR_INVALID_PARAMETER;
        goto done;
    }
    if (!validate_create_password(password, password_len)) {
        rc = MYLIFEOS_VAULT_ERR_PASSWORD;
        goto done;
    }
    if (!src_dir || !dst_dir || src_dir_len == 0u || dst_dir_len == 0u ||
        src_dir_len > MLV_MAX_DIR_UTF8 || dst_dir_len > MLV_MAX_DIR_UTF8) {
        rc = ERROR_INVALID_PARAMETER;
        goto done;
    }
    if (!ensure_init()) { rc = MYLIFEOS_VAULT_ERR_CRYPTO; goto done; }

    rc = open_dir_pinned(src_dir, src_dir_len, &h_src, &src_wide, &src_wlen, &src_fbi);
    if (rc != 0) goto done;
    rc = open_dir_pinned(dst_dir, dst_dir_len, &h_dst, &dst_wide, &dst_wlen, &dst_fbi);
    if (rc != 0) goto done;
    if (src_fbi.dwVolumeSerialNumber == dst_fbi.dwVolumeSerialNumber &&
        src_fbi.nFileIndexHigh == dst_fbi.nFileIndexHigh &&
        src_fbi.nFileIndexLow == dst_fbi.nFileIndexLow) {
        rc = MYLIFEOS_VAULT_ERR_OVERLAP;
        goto done;
    }
    int overlap = paths_overlap_wide(src_wide, src_wlen, dst_wide, dst_wlen);
    if (overlap != 0) { rc = MYLIFEOS_VAULT_ERR_OVERLAP; goto done; }
    rc = assert_dir_empty(dst_wide, dst_wlen);
    if (rc != 0) goto done;

    size_t rec_count = 0u, guide_count = 0u;
    rc = walk_source_tree(src_wide, src_wlen, NULL, 0u, 1, 0, &sv, &rec_count, &guide_count);
    if (rc != 0) goto done;
    if (guide_count != 1u) { rc = MYLIFEOS_VAULT_ERR_SOURCE_ITEM; goto done; }
    if (sv.count == 0u || sv.count > MYLIFEOS_VAULT_MAX_INITIAL_OBJECTS) {
        rc = MYLIFEOS_VAULT_ERR_TOO_LARGE;
        goto done;
    }
    if (rec_count > MLV_RECORD_LIMIT) { rc = MYLIFEOS_VAULT_ERR_TOO_LARGE; goto done; }

    views = (NameView *)calloc(sv.count, sizeof(NameView));
    if (!views) { rc = ERROR_OUTOFMEMORY; goto done; }
    for (i = 0u; i < sv.count; i++) {
        views[i].name = sv.items[i].rel;
        views[i].name_len = sv.items[i].rel_len;
    }
    rc = check_name_views_conflicts(views, sv.count);
    free(views);
    views = NULL;
    if (rc != 0) goto done;

    if (!crypto_rng(m32, MLV_KEY_LEN) || !crypto_rng(r32, MLV_KEY_LEN) || !crypto_rng(salt16, MLV_SALT_LEN)) {
        rc = MYLIFEOS_VAULT_ERR_CRYPTO;
        goto done;
    }
    if (!derive_k(password, password_len, salt16, k32) || !derive_name_key(m32, name_key) ||
        !key_import32(m32, &hM)) {
        rc = MYLIFEOS_VAULT_ERR_CRYPTO;
        goto done;
    }
    for (i = 0u; i < sv.count; i++) {
        if (!compute_id_from_name_key(name_key, sv.items[i].rel, sv.items[i].rel_len, sv.items[i].id)) {
            rc = MYLIFEOS_VAULT_ERR_CRYPTO;
            goto done;
        }
    }
    qsort(sv.items, sv.count, sizeof(SourceItem), source_item_id_qsort_cmp);
    for (i = 1u; i < sv.count; i++) {
        if (memcmp(sv.items[i - 1u].id, sv.items[i].id, MLV_ID_LEN) == 0) {
            rc = MYLIFEOS_VAULT_ERR_DUPLICATE;
            goto done;
        }
    }

    size_t h_size = MLV_H_FIXED_LEN + (size_t)sv.count * MLV_ID_LEN;
    vb_len = h_size + MLV_H_WRAP_TOTAL_LEN;
    vb = (uint8_t *)malloc(vb_len);
    if (!vb) { rc = ERROR_OUTOFMEMORY; goto done; }
    memset(vb, 0, vb_len);
    memcpy(vb, MLV_MAGIC, 4u);
    memcpy(vb + 4u, salt16, MLV_SALT_LEN);
    put_be32(vb + 20u, (uint32_t)sv.count);
    for (i = 0u; i < sv.count; i++) {
        memcpy(vb + MLV_H_FIXED_LEN + i * MLV_ID_LEN, sv.items[i].id, MLV_ID_LEN);
    }
    int wrap_k_ok = wrap_m_with_key32(k32, vb, h_size, 0x50u, m32, vb + h_size);
    mem_zero(k32, sizeof(k32));
    int wrap_r_ok = wrap_m_with_key32(r32, vb, h_size, 0x52u, m32, vb + h_size + MLV_WRAP_LEN);
    if (!wrap_k_ok || !wrap_r_ok) { rc = MYLIFEOS_VAULT_ERR_CRYPTO; goto done; }

    for (i = 0u; i < sv.count; i++) {
        fdata = NULL;
        fdata_len = 0u;
        rc = read_source_item_bytes(src_wide, src_wlen, &sv.items[i], &fdata, &fdata_len);
        if (rc != 0) goto done;
        size_t env_len = 0u;
        rc = seal_object_envelope(hM, salt16, sv.items[i].id, sv.items[i].rel, sv.items[i].rel_len,
                                  fdata, fdata_len, &env, &env_len);
        mem_zero(fdata, fdata_len);
        free(fdata);
        fdata = NULL;
        if (rc != 0) goto done;
        wchar_t obj_leaf[69];
        id_to_leaf_wide(sv.items[i].id, obj_leaf);
        rc = atomic_write_no_replace(dst_wide, dst_wlen, obj_leaf, 68u, env, env_len);
        free(env);
        env = NULL;
        if (rc != 0) goto done;
    }
    BCryptDestroyKey(hM);
    hM = NULL;

    rc = atomic_write_no_replace(dst_wide, dst_wlen, L"vault.mlv", 9u, vb, vb_len);
    if (rc != 0) goto done;

    rc = open_session_from_dir(dst_dir, dst_dir_len, password, password_len, 0, &s);
    if (rc != 0) goto done;
    if (s->entry_count != sv.count) { rc = MYLIFEOS_VAULT_ERR_VERIFY; goto done; }
    for (i = 0u; i < sv.count; i++) {
        size_t idx = 0u;
        if (!entries_find_index(s->entries, s->entry_count, sv.items[i].rel, sv.items[i].rel_len, &idx)) {
            rc = MYLIFEOS_VAULT_ERR_VERIFY;
            goto done;
        }
        VaultEntry *e = &s->entries[idx];
        if (!e->in_initial || e->kind != sv.items[i].kind ||
            e->name_len != sv.items[i].rel_len ||
            memcmp(e->name, sv.items[i].rel, sv.items[i].rel_len) != 0) {
            rc = MYLIFEOS_VAULT_ERR_VERIFY;
            goto done;
        }
        fdata = NULL;
        fdata_len = 0u;
        rc = read_source_item_bytes(src_wide, src_wlen, &sv.items[i], &fdata, &fdata_len);
        if (rc != 0) goto done;
        int same = (e->data_len == fdata_len &&
                    (fdata_len == 0u || memcmp(e->data, fdata, fdata_len) == 0));
        mem_zero(fdata, fdata_len);
        free(fdata);
        fdata = NULL;
        if (!same) { rc = MYLIFEOS_VAULT_ERR_VERIFY; goto done; }
    }

    bytes_to_hex_lower(r32, MLV_KEY_LEN, r_hex);
    int64_t handle = register_session(s);
    if (handle <= 0) { rc = (int32_t)(-handle); goto done; }
    s = NULL;
    memcpy(out_recovery_hex, r_hex, MYLIFEOS_VAULT_RECOVERY_HEX_BYTES);
    ret = handle;
    rc = 0;

done:
    free(views);
    if (fdata) { mem_zero(fdata, fdata_len); free(fdata); }
    if (env) free(env);
    if (hM) BCryptDestroyKey(hM);
    if (s) free_session(s);
    if (vb) { mem_zero(vb, vb_len); free(vb); }
    source_vec_free(&sv);
    if (src_wide) free(src_wide);
    if (dst_wide) free(dst_wide);
    if (h_src != INVALID_HANDLE_VALUE) CloseHandle(h_src);
    if (h_dst != INVALID_HANDLE_VALUE) CloseHandle(h_dst);
    mem_zero(m32, sizeof(m32));
    mem_zero(r32, sizeof(r32));
    mem_zero(k32, sizeof(k32));
    mem_zero(name_key, sizeof(name_key));
    mem_zero(r_hex, sizeof(r_hex));
    if (ret < 0) {
        if (out_recovery_hex) mem_zero(out_recovery_hex, recovery_hex_cap);
        return -(int64_t)(rc ? rc : ERROR_INVALID_PARAMETER);
    }
    return ret;
}
