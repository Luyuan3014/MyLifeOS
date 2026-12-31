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
#include <winioctl.h>
#include <shellapi.h>
#include <bcrypt.h>
#include <process.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>
#include <stdint.h>

#ifndef IO_REPARSE_TAG_MOUNT_POINT
#define IO_REPARSE_TAG_MOUNT_POINT 0xA0000003UL
#endif
#ifndef FSCTL_SET_REPARSE_POINT
#define FSCTL_SET_REPARSE_POINT 0x000900A4UL
#endif
#ifndef SYMBOLIC_LINK_FLAG_ALLOW_UNPRIVILEGED_CREATE
#define SYMBOLIC_LINK_FLAG_ALLOW_UNPRIVILEGED_CREATE 0x2
#endif

/* 白盒包含被测实现以覆盖内部冲突键/路径边界单元测试；独立库构建由 setup-vault-deps.ps1 单独验证。 */
#include "vault.c"

static int g_checks = 0;
static int g_failures = 0;
static BCRYPT_ALG_HANDLE g_sha_alg = NULL;

static void check(int cond, const char *name) {
    g_checks++;
    if (!cond) {
        g_failures++;
        fprintf(stderr, "FAIL: %s\n", name);
    }
}

static void check_i32(int32_t got, int32_t want, const char *name) {
    g_checks++;
    if (got != want) {
        g_failures++;
        fprintf(stderr, "FAIL: %s (got=%d want=%d)\n", name, (int)got, (int)want);
    }
}

static int w_len(const wchar_t *s) {
    if (!s) return 0;
    size_t n = 0;
    while (s[n] != L'\0') n++;
    return (int)n;
}

static wchar_t *w_dup(const wchar_t *s) {
    if (!s) return NULL;
    size_t n = (size_t)w_len(s);
    wchar_t *out = (wchar_t *)malloc((n + 1u) * sizeof(wchar_t));
    if (out) memcpy(out, s, (n + 1u) * sizeof(wchar_t));
    return out;
}

static wchar_t *w_join2(const wchar_t *a, const wchar_t *b) {
    if (!a || !b) return NULL;
    size_t al = (size_t)w_len(a);
    size_t bl = (size_t)w_len(b);
    int sep = (al > 0u && a[al - 1u] != L'\\') ? 1 : 0;
    wchar_t *out = (wchar_t *)malloc((al + (size_t)sep + bl + 1u) * sizeof(wchar_t));
    if (!out) return NULL;
    memcpy(out, a, al * sizeof(wchar_t));
    if (sep) out[al] = L'\\';
    memcpy(out + al + (size_t)sep, b, (bl + 1u) * sizeof(wchar_t));
    return out;
}

static wchar_t *w_from_u8(const uint8_t *s, size_t len) {
    wchar_t *w = NULL;
    size_t wlen = 0u;
    if (!utf8_to_wide(s, len, &w, &wlen)) return NULL;
    return w;
}

static uint8_t *attach_u8(const char *tail, uint8_t *out_buf, size_t out_cap, size_t *out_len) {
    size_t tl = strlen(tail);
    size_t total = MLV_ATTACH_PREFIX_LEN + tl;
    if (total > out_cap) return NULL;
    memcpy(out_buf, MLV_ATTACH_DIR_UTF8, 6u);
    out_buf[6] = (uint8_t)'/';
    memcpy(out_buf + 7u, tail, tl);
    *out_len = total;
    return out_buf;
}

static int ensure_dir_w(const wchar_t *dir_w) {
    if (!dir_w) return 0;
    if (CreateDirectoryW(dir_w, NULL)) return 1;
    if (GetLastError() != ERROR_ALREADY_EXISTS) return 0;
    DWORD attr = GetFileAttributesW(dir_w);
    if (attr == INVALID_FILE_ATTRIBUTES) return 0;
    return (attr & FILE_ATTRIBUTE_DIRECTORY) != 0 && (attr & FILE_ATTRIBUTE_REPARSE_POINT) == 0;
}

static wchar_t *full_path_normalized_w(const wchar_t *path_w, size_t *out_len) {
    if (!path_w || !out_len) return NULL;
    DWORD need = GetFullPathNameW(path_w, 0u, NULL, NULL);
    if (need == 0u || need > 32700u) return NULL;
    wchar_t *buf = (wchar_t *)malloc(((size_t)need + 2u) * sizeof(wchar_t));
    if (!buf) return NULL;
    DWORD got = GetFullPathNameW(path_w, need + 1u, buf, NULL);
    if (got == 0u || got > need) { free(buf); return NULL; }
    size_t len = (size_t)got;
    while (len > 3u && buf[len - 1u] == L'\\') len--;
    buf[len] = L'\0';
    *out_len = len;
    return buf;
}

/* 只在已知测试根 root_w 内部创建目标文件的父目录；绝不触碰盘符或测试根之上的任何外部祖先目录。 */
static int ensure_parent_dirs_w(const wchar_t *root_w, const wchar_t *full_file_w) {
    if (!root_w || !full_file_w) return 0;
    DWORD rattr = GetFileAttributesW(root_w);
    if (rattr == INVALID_FILE_ATTRIBUTES || !(rattr & FILE_ATTRIBUTE_DIRECTORY) ||
        (rattr & FILE_ATTRIBUTE_REPARSE_POINT)) {
        return 0;
    }
    size_t root_len = 0u, full_len = 0u;
    wchar_t *root_norm = full_path_normalized_w(root_w, &root_len);
    wchar_t *full_norm = full_path_normalized_w(full_file_w, &full_len);
    if (!root_norm || !full_norm || root_len == 0u || full_len <= root_len + 1u) {
        free(root_norm);
        free(full_norm);
        return 0;
    }
    int inside = (full_norm[root_len] == L'\\' &&
                  CompareStringOrdinal(root_norm, (int)root_len, full_norm, (int)root_len, TRUE) == CSTR_EQUAL);
    if (!inside) {
        free(root_norm);
        free(full_norm);
        return 0;
    }
    int ok = 1;
    /* 只遍历 root_w 边界之后且位于文件名之前的目录分隔符，因此候选路径必为 root_w 的严格内部子目录。 */
    for (size_t i = root_len + 1u; i < full_len; i++) {
        if (full_norm[i] != L'\\') continue;
        wchar_t saved = full_norm[i];
        full_norm[i] = L'\0';
        ok = ensure_dir_w(full_norm);
        full_norm[i] = saved;
        if (!ok) break;
    }
    free(root_norm);
    free(full_norm);
    return ok;
}

static int write_bytes_w(const wchar_t *full_w, const uint8_t *data, size_t len) {
    HANDLE h = CreateFileW(full_w, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (h == INVALID_HANDLE_VALUE) return 0;
    int ok = 1;
    size_t off = 0u;
    while (off < len) {
        DWORD chunk = (DWORD)((len - off) > 1048576u ? 1048576u : (len - off));
        DWORD wr = 0u;
        if (!WriteFile(h, data + off, chunk, &wr, NULL) || wr != chunk) { ok = 0; break; }
        off += (size_t)chunk;
    }
    CloseHandle(h);
    return ok;
}

static int write_rel_w(const wchar_t *root_w, const wchar_t *rel_w, const uint8_t *data, size_t len) {
    wchar_t *rel_norm = w_dup(rel_w);
    if (!rel_norm) return 0;
    for (wchar_t *p = rel_norm; *p; p++) if (*p == L'/') *p = L'\\';
    wchar_t *full = w_join2(root_w, rel_norm);
    free(rel_norm);
    if (!full) return 0;
    int ok = ensure_parent_dirs_w(root_w, full) && write_bytes_w(full, data, len);
    free(full);
    return ok;
}

static int read_bytes_w(const wchar_t *full_w, uint8_t **out, size_t *out_len) {
    *out = NULL;
    *out_len = 0u;
    HANDLE h = CreateFileW(full_w, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING,
                           FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT, NULL);
    if (h == INVALID_HANDLE_VALUE) return 0;
    LARGE_INTEGER sz;
    if (!GetFileSizeEx(h, &sz) || sz.QuadPart < 0 || (uint64_t)sz.QuadPart > (uint64_t)1024u * 1024u * 1024u) {
        CloseHandle(h);
        return 0;
    }
    size_t n = (size_t)sz.QuadPart;
    uint8_t *buf = (uint8_t *)malloc(n ? n : 1u);
    if (!buf) { CloseHandle(h); return 0; }
    size_t off = 0u;
    int ok = 1;
    while (off < n) {
        DWORD chunk = (DWORD)((n - off) > 1048576u ? 1048576u : (n - off));
        DWORD rd = 0u;
        if (!ReadFile(h, buf + off, chunk, &rd, NULL) || rd != chunk) { ok = 0; break; }
        off += (size_t)rd;
    }
    CloseHandle(h);
    if (!ok) { free(buf); return 0; }
    *out = buf;
    *out_len = n;
    return 1;
}

static int hash_feed(BCRYPT_HASH_HANDLE hh, const uint8_t *data, size_t len) {
    if (len == 0u) return 1;
    return nt_ok(BCryptHashData(hh, (PUCHAR)data, (ULONG)len, 0));
}

static int tree_digest_rec(BCRYPT_HASH_HANDLE hh, const wchar_t *cur_w, const wchar_t *rel_w) {
    size_t pw = 0u;
    wchar_t *pat = join_wide(cur_w, (size_t)w_len(cur_w), L"*", 1u, &pw);
    if (!pat) return 0;
    WIN32_FIND_DATAW fd;
    HANDLE hFind = FindFirstFileW(pat, &fd);
    free(pat);
    if (hFind == INVALID_HANDLE_VALUE) return GetLastError() == ERROR_FILE_NOT_FOUND;

    wchar_t **names = NULL;
    size_t count = 0u, cap = 0u;
    for (;;) {
        if (wcscmp(fd.cFileName, L".") != 0 && wcscmp(fd.cFileName, L"..") != 0) {
            if (count == cap) {
                size_t nc = cap ? cap * 2u : 16u;
                wchar_t **p = (wchar_t **)realloc(names, nc * sizeof(wchar_t *));
                if (!p) break;
                names = p;
                cap = nc;
            }
            names[count] = w_dup(fd.cFileName);
            if (!names[count]) break;
            count++;
        }
        if (!FindNextFileW(hFind, &fd)) break;
    }
    FindClose(hFind);
    for (size_t i = 1u; i < count; i++) {
        wchar_t *key = names[i];
        size_t j = i;
        while (j > 0u && wcscmp(names[j - 1u], key) > 0) { names[j] = names[j - 1u]; j--; }
        names[j] = key;
    }

    int ok = 1;
    for (size_t i = 0u; ok && i < count; i++) {
        wchar_t *full = w_join2(cur_w, names[i]);
        size_t rl = (rel_w && rel_w[0] != L'\0') ? (size_t)w_len(rel_w) : 0u;
        size_t nl = (size_t)w_len(names[i]);
        wchar_t *rel = (wchar_t *)malloc((rl + 1u + nl + 1u) * sizeof(wchar_t));
        if (rel) {
            if (rl > 0u) memcpy(rel, rel_w, rl * sizeof(wchar_t));
            size_t pos = rl;
            if (rl > 0u) rel[pos++] = L'/';
            memcpy(rel + pos, names[i], (nl + 1u) * sizeof(wchar_t));
        }
        ok = (full != NULL && rel != NULL);
        DWORD attr = full ? GetFileAttributesW(full) : INVALID_FILE_ATTRIBUTES;
        if (ok && attr == INVALID_FILE_ATTRIBUTES) ok = 0;
        if (ok) {
            uint8_t type_b = (attr & FILE_ATTRIBUTE_REPARSE_POINT) ? 2u : ((attr & FILE_ATTRIBUTE_DIRECTORY) ? 1u : 0u);
            size_t rel_u8_len = 0u;
            uint8_t *rel_u8 = NULL;
            if (!wide_to_utf8(rel, (size_t)w_len(rel), &rel_u8, &rel_u8_len)) ok = 0;
            if (ok) {
                ok = hash_feed(hh, rel_u8, rel_u8_len) && hash_feed(hh, &type_b, 1u);
            }
            free(rel_u8);
            if (ok && type_b == 1u) {
                ok = tree_digest_rec(hh, full, rel);
            } else if (ok && type_b == 0u) {
                uint8_t *content = NULL;
                size_t clen = 0u;
                if (!read_bytes_w(full, &content, &clen)) ok = 0;
                if (ok) ok = hash_feed(hh, content, clen);
                free(content);
            }
        }
        free(full);
        free(rel);
    }
    for (size_t i = 0u; i < count; i++) free(names[i]);
    free(names);
    return ok;
}

static int tree_sha256_w(const wchar_t *root_w, uint8_t out32[32]) {
    BCRYPT_HASH_HANDLE hh = NULL;
    if (!nt_ok(BCryptCreateHash(g_sha_alg, &hh, NULL, 0, NULL, 0, 0)) || !hh) return 0;
    int ok = tree_digest_rec(hh, root_w, L"");
    if (ok) ok = nt_ok(BCryptFinishHash(hh, out32, 32u, 0));
    BCryptDestroyHash(hh);
    return ok;
}

typedef struct {
    int total_entries;
    int enc_files;
    int vault_mlv_files;
    int reparse_entries;
    int tmp_files;
} FlatStats;

static int dir_entry_count_w(const wchar_t *dir_w);

static int flat_stats_w(const wchar_t *dir_w, FlatStats *st) {
    memset(st, 0, sizeof(*st));
    wchar_t *pat = w_join2(dir_w, L"*");
    if (!pat) return 0;
    WIN32_FIND_DATAW fd;
    HANDLE hFind = FindFirstFileW(pat, &fd);
    free(pat);
    if (hFind == INVALID_HANDLE_VALUE) return 0;
    do {
        if (wcscmp(fd.cFileName, L".") == 0 || wcscmp(fd.cFileName, L"..") == 0) continue;
        st->total_entries++;
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) st->reparse_entries++;
        if (wcscmp(fd.cFileName, L"vault.mlv") == 0) st->vault_mlv_files++;
        else {
            st->enc_files++;
            size_t n = (size_t)w_len(fd.cFileName);
            if (n >= 4u && wcscmp(fd.cFileName + n - 4u, L".tmp") == 0) st->tmp_files++;
        }
    } while (FindNextFileW(hFind, &fd));
    FindClose(hFind);
    return 1;
}

static wchar_t *find_first_enc_path_w(const wchar_t *dir_w) {
    wchar_t *pat = w_join2(dir_w, L"*.enc");
    if (!pat) return NULL;
    WIN32_FIND_DATAW fd;
    HANDLE hFind = FindFirstFileW(pat, &fd);
    free(pat);
    if (hFind == INVALID_HANDLE_VALUE) return NULL;
    wchar_t *out = NULL;
    do {
        if (!(fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) {
            out = w_join2(dir_w, fd.cFileName);
            break;
        }
    } while (FindNextFileW(hFind, &fd));
    FindClose(hFind);
    return out;
}

static int copy_flat_vault_w(const wchar_t *src_w, const wchar_t *dst_w) {
    if (!ensure_dir_w(dst_w)) return 0;
    wchar_t *pat = w_join2(src_w, L"*");
    if (!pat) return 0;
    WIN32_FIND_DATAW fd;
    HANDLE hFind = FindFirstFileW(pat, &fd);
    free(pat);
    if (hFind == INVALID_HANDLE_VALUE) return 0;
    int ok = 1;
    do {
        if (wcscmp(fd.cFileName, L".") == 0 || wcscmp(fd.cFileName, L"..") == 0) continue;
        wchar_t *sf = w_join2(src_w, fd.cFileName);
        wchar_t *df = w_join2(dst_w, fd.cFileName);
        if (!sf || !df || !CopyFileW(sf, df, TRUE)) ok = 0;
        free(sf);
        free(df);
    } while (ok && FindNextFileW(hFind, &fd));
    FindClose(hFind);
    return ok;
}

static int make_junction_w(const wchar_t *target_dir_w, const wchar_t *junction_w) {
    if (!CreateDirectoryW(junction_w, NULL) && GetLastError() != ERROR_ALREADY_EXISTS) return 0;
    wchar_t full_target[32768];
    DWORD n = GetFullPathNameW(target_dir_w, 32768u, full_target, NULL);
    if (n == 0u || n >= 32768u) return 0;
    wchar_t sub[32768];
    wcscpy(sub, L"\\??\\");
    wcscat(sub, full_target);
    size_t sub_chars = (size_t)w_len(sub);
    size_t print_chars = (size_t)w_len(full_target);
    USHORT sub_bytes = (USHORT)(sub_chars * 2u);
    USHORT print_bytes = (USHORT)(print_chars * 2u);
    USHORT data_len = (USHORT)(sub_bytes + print_bytes + 12u);
    size_t alloc = 16u + (size_t)sub_bytes + 2u + (size_t)print_bytes + 2u;
    uint8_t *buf = (uint8_t *)calloc(alloc, 1u);
    if (!buf) return 0;
    DWORD tag = (DWORD)IO_REPARSE_TAG_MOUNT_POINT;
    USHORT sub_off = 0u;
    USHORT print_off = (USHORT)(sub_bytes + 2u);
    memcpy(buf + 0u, &tag, 4u);
    memcpy(buf + 4u, &data_len, 2u);
    memcpy(buf + 8u, &sub_off, 2u);
    memcpy(buf + 10u, &sub_bytes, 2u);
    memcpy(buf + 12u, &print_off, 2u);
    memcpy(buf + 14u, &print_bytes, 2u);
    memcpy(buf + 16u, sub, (size_t)sub_bytes + 2u);
    memcpy(buf + 16u + (size_t)sub_bytes + 2u, full_target, (size_t)print_bytes + 2u);
    HANDLE h = CreateFileW(junction_w, GENERIC_WRITE, 0, NULL, OPEN_EXISTING,
                           FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, NULL);
    if (h == INVALID_HANDLE_VALUE) { free(buf); return 0; }
    DWORD ret = 0u;
    BOOL ok = DeviceIoControl(h, FSCTL_SET_REPARSE_POINT, buf, (DWORD)(8u + data_len), NULL, 0u, &ret, NULL);
    CloseHandle(h);
    free(buf);
    return ok ? 1 : 0;
}

static void remove_tree_w(const wchar_t *path_w) {
    DWORD attr = GetFileAttributesW(path_w);
    if (attr == INVALID_FILE_ATTRIBUTES) return;
    if (attr & FILE_ATTRIBUTE_REPARSE_POINT) {
        if (attr & FILE_ATTRIBUTE_DIRECTORY) RemoveDirectoryW(path_w);
        else DeleteFileW(path_w);
        return;
    }
    if (attr & FILE_ATTRIBUTE_DIRECTORY) {
        wchar_t *pat = w_join2(path_w, L"*");
        if (pat) {
            WIN32_FIND_DATAW fd;
            HANDLE hFind = FindFirstFileW(pat, &fd);
            free(pat);
            if (hFind != INVALID_HANDLE_VALUE) {
                do {
                    if (wcscmp(fd.cFileName, L".") == 0 || wcscmp(fd.cFileName, L"..") == 0) continue;
                    wchar_t *child = w_join2(path_w, fd.cFileName);
                    if (child) { remove_tree_w(child); free(child); }
                } while (FindNextFileW(hFind, &fd));
                FindClose(hFind);
            }
        }
        RemoveDirectoryW(path_w);
    } else {
        SetFileAttributesW(path_w, FILE_ATTRIBUTE_NORMAL);
        DeleteFileW(path_w);
    }
}

static int contains_subbytes(const uint8_t *hay, size_t hlen, const uint8_t *needle, size_t nlen) {
    if (nlen == 0u || hlen < nlen) return 0;
    for (size_t i = 0u; i <= hlen - nlen; i++) {
        if (memcmp(hay + i, needle, nlen) == 0) return 1;
    }
    return 0;
}

static size_t test_utf8_encode(uint32_t cp, uint8_t out[4]) {
    if (cp <= 0x7Fu) { out[0] = (uint8_t)cp; return 1u; }
    if (cp <= 0x7FFu) { out[0] = (uint8_t)(0xC0u | (cp >> 6)); out[1] = (uint8_t)(0x80u | (cp & 0x3Fu)); return 2u; }
    if (cp <= 0xFFFFu) {
        out[0] = (uint8_t)(0xE0u | (cp >> 12));
        out[1] = (uint8_t)(0x80u | ((cp >> 6) & 0x3Fu));
        out[2] = (uint8_t)(0x80u | (cp & 0x3Fu));
        return 3u;
    }
    out[0] = (uint8_t)(0xF0u | (cp >> 18));
    out[1] = (uint8_t)(0x80u | ((cp >> 12) & 0x3Fu));
    out[2] = (uint8_t)(0x80u | ((cp >> 6) & 0x3Fu));
    out[3] = (uint8_t)(0x80u | (cp & 0x3Fu));
    return 4u;
}

static void check_ck_eq(const uint8_t *in, size_t in_len, const char *want, const char *name) {
    uint8_t *ck = NULL;
    size_t ck_len = 0u;
    int32_t rc = compute_conflict_key(in, in_len, &ck, &ck_len);
    size_t wl = strlen(want);
    check(rc == 0 && ck_len == wl && ck && memcmp(ck, want, wl) == 0, name);
    if (ck) free(ck);
}

static int views_conflict_rc(const uint8_t *p1, const uint8_t *p2) {
    uint8_t b1[512], b2[512];
    size_t l1 = 0u, l2 = 0u;
    uint8_t *u1 = attach_u8((const char *)p1, b1, sizeof(b1), &l1);
    uint8_t *u2 = attach_u8((const char *)p2, b2, sizeof(b2), &l2);
    if (!u1 || !u2) return -999;
    NameView nv[2];
    nv[0].name = u1; nv[0].name_len = l1;
    nv[1].name = u2; nv[1].name_len = l2;
    return (int)check_name_views_conflicts(nv, 2u);
}

static void test_unicode_and_paths(void) {
    BCRYPT_HASH_HANDLE hh = NULL;
    check(nt_ok(BCryptCreateHash(g_sha_alg, &hh, NULL, 0, NULL, 0, 0)) && hh != NULL, "init digest hash handle");
    uint32_t exp_total = 0u;
    for (uint32_t cp = 0u; cp <= 0x10FFFFu; cp++) {
        if (cp >= 0xD800u && cp <= 0xDFFFu) continue;
        uint32_t m[2] = { 0u, 0u };
        uint32_t n = ucd15_lower_cp(cp, m);
        if (n > 2u || (n == 2u && cp != 0x0130u)) exp_total++;
        uint8_t cnt_b = (uint8_t)n;
        uint8_t cp_le[4] = { (uint8_t)cp, (uint8_t)(cp >> 8), (uint8_t)(cp >> 16), (uint8_t)(cp >> 24) };
        int ok = hash_feed(hh, cp_le, 4u) && hash_feed(hh, &cnt_b, 1u);
        for (uint32_t k = 0u; ok && k < n; k++) {
            uint8_t ub[4];
            size_t un = test_utf8_encode(m[k], ub);
            ok = (un > 0u && hash_feed(hh, ub, un));
        }
        check(ok, "ucd stream feed");
        if (!ok) break;
    }
    uint8_t digest[32];
    check(nt_ok(BCryptFinishHash(hh, digest, 32u, 0)) && hh != NULL, "finish digest");
    BCryptDestroyHash(hh);
    const char *want_hex = "a813ee72a7a56c7e190e0293136857da314810bcd0559a6a0ff435d63762c1d7";
    uint8_t want_bin[32];
    for (size_t i = 0u; i < 32u; i++) {
        int hi = hex_nibble_lower((uint8_t)want_hex[2u * i]);
        int lo = hex_nibble_lower((uint8_t)want_hex[2u * i + 1u]);
        want_bin[i] = (uint8_t)((hi << 4) | lo);
    }
    check(memcmp(digest, want_bin, 32u) == 0, "all 1112064 codepoints lower digest matches Python 3.12 Unicode 15.0");
    check(exp_total == 0u, "only U+0130 expands in UCD 15.0 lower");

    check_ck_eq((const uint8_t *)"ΟΣ-Α", strlen("ΟΣ-Α"), "οσ-α", "anchor ΟΣ-Α -> οσ-α (no contextual final sigma)");
    check_ck_eq((const uint8_t *)"\xC4\xB0", 2u, "i\xCC\x87", "anchor İ (U+0130) -> i+U+0307");
    check_ck_eq((const uint8_t *)"\xC3\x9F", 2u, "\xC3\x9F", "ß lowercase maps to itself");
    check_ck_eq((const uint8_t *)"\xE1\x8E\xA0", 3u, "\xEA\xAD\xB0", "anchor U+13A0 -> U+AB70");
    check_ck_eq((const uint8_t *)"\xF0\x90\x90\x80", 4u, "\xF0\x90\x90\xA8", "supplementary U+10400 maps to U+10428 by codepoint not UTF16 unit");
    check(views_conflict_rc((const uint8_t *)"\xC3\x9F.txt", (const uint8_t *)"ss.txt") == 0, "ß and ss do not conflict");
    check(views_conflict_rc((const uint8_t *)"\xC4\xB0.txt", (const uint8_t *)"i\xCC\x87.txt") == MYLIFEOS_VAULT_ERR_DUPLICATE, "İ and i+U+0307 conflict");
    check(views_conflict_rc((const uint8_t *)"\xC3\xA9.txt", (const uint8_t *)"e\xCC\x81.txt") == MYLIFEOS_VAULT_ERR_DUPLICATE, "NFC é and NFD e+combining acute conflict");
    check(views_conflict_rc((const uint8_t *)"\xF0\x90\x90\x80.txt", (const uint8_t *)"\xF0\x90\x90\xA8.txt") == MYLIFEOS_VAULT_ERR_DUPLICATE, "Deseret upper and lower conflict");
    check(views_conflict_rc((const uint8_t *)"a", (const uint8_t *)"a/b.txt") == MYLIFEOS_VAULT_ERR_DUPLICATE, "file vs dir conflict exact");
    check(views_conflict_rc((const uint8_t *)"A", (const uint8_t *)"a/b.txt") == MYLIFEOS_VAULT_ERR_DUPLICATE, "file vs dir conflict case-insensitive");
    check(views_conflict_rc((const uint8_t *)"a-b", (const uint8_t *)"a/b.txt") == 0, "non-boundary string prefix is not dir conflict");
    check(views_conflict_rc((const uint8_t *)"A.txt", (const uint8_t *)"a.txt") == MYLIFEOS_VAULT_ERR_DUPLICATE, "ASCII case-only difference conflicts");

    uint8_t single_nfd[64];
    size_t sn_len = 0u;
    attach_u8("cafe\xCC\x81.txt", single_nfd, sizeof(single_nfd), &sn_len);
    PathKind pk = PATH_KIND_NONE;
    check_i32(validate_rel_path(single_nfd, sn_len, &pk), 0, "single non-NFC attachment path allowed");
    NameView one_nv = { single_nfd, sn_len };
    check_i32(check_name_views_conflicts(&one_nv, 1u), 0, "single non-NFC path has no self conflict");

    check(validate_create_password((const uint8_t *)"abcdefghijk", 11u) == 0, "11 ASCII codepoints rejected");
    check(validate_create_password((const uint8_t *)"abcdefghijkl", 12u) == 1, "12 ASCII codepoints accepted");
    char emoji12[48];
    for (int i = 0; i < 12; i++) memcpy(emoji12 + i * 4, "\xF0\x9F\x98\x80", 4u);
    check(validate_create_password((const uint8_t *)emoji12, 48u) == 1, "12 emoji (48 UTF8 bytes) accepted as 12 codepoints");
    check(validate_create_password((const uint8_t *)emoji12, 44u) == 0, "11 emoji rejected despite 44 bytes");
    char pw1024[1025];
    memset(pw1024, 'a', sizeof(pw1024));
    check(validate_create_password((const uint8_t *)pw1024, 1024u) == 1, "1024 byte password accepted");
    check(validate_create_password((const uint8_t *)pw1024, 1025u) == 0, "1025 byte password rejected");
    const char pw_nul[] = "abcdefghijkl\0mnop";
    check(validate_create_password((const uint8_t *)pw_nul, sizeof(pw_nul) - 1u) == 0, "NUL inside password rejected");
    const uint8_t pw_bom[] = { 0xEF, 0xBB, 0xBF, 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l' };
    check(validate_create_password(pw_bom, sizeof(pw_bom)) == 1, "password with actual leading U+FEFF is not rejected");
    const uint8_t pw_feef_12[] = { 0xEF, 0xBB, 0xBF, 'a','a','a','a','a','a','a','a','a','a','a' };
    const uint8_t pw_feef_11[] = { 0xEF, 0xBB, 0xBF, 'a','a','a','a','a','a','a','a','a','a' };
    check(validate_create_password(pw_feef_12, sizeof(pw_feef_12)) == 1, "U+FEFF plus 11 chars counts as 12 codepoints (accepted)");
    check(validate_create_password(pw_feef_11, sizeof(pw_feef_11)) == 0, "U+FEFF plus 10 chars counts as 11 codepoints (rejected)");
    const uint8_t pw_bad_u8[] = { 'a','b','c','d','e','f','g','h','i','j','k', 0xED, 0xA0, 0x80 };
    check(validate_create_password(pw_bad_u8, sizeof(pw_bad_u8)) == 0, "surrogate UTF-8 password rejected");

    struct PathCase { const uint8_t *p; size_t len; int ok; PathKind kind; const char *name; };
#define PC_LIT(s, ok_v, kind_v) { (const uint8_t *)(s), sizeof(s) - 1u, (ok_v), (kind_v), s }
    struct PathCase cases[] = {
        PC_LIT("档案格式.md", 0, PATH_KIND_GUIDE),
        PC_LIT("档案格式.MD", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("0123456789abcdef.1.md", 0, PATH_KIND_RECORD),
        PC_LIT("0123456789abcdef.9223372036854775807.md", 0, PATH_KIND_RECORD),
        PC_LIT("0123456789abcdef.10.md", 0, PATH_KIND_RECORD),
        PC_LIT("0123456789abcdef.0.md", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("0123456789abcdef.01.md", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("0123456789abcdef.9223372036854775808.md", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("0123456789abcde.1.md", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("0123456789abcdeg.1.md", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("ABCDEF0123456789.1.md", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("notes.txt", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/a.txt", 0, PATH_KIND_ATTACHMENT),
        PC_LIT("附件/.hidden", 0, PATH_KIND_ATTACHMENT),
        PC_LIT("附件/.dir/.hidden2", 0, PATH_KIND_ATTACHMENT),
        PC_LIT("附件/中文 多层/子目录/文件 1.bin", 0, PATH_KIND_ATTACHMENT),
        PC_LIT("附件", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件//a", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("/abs", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("a/", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/a/", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/../a", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/./a", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/...", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/a\\b", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/a:b", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("C:/x", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/a*b", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/a?b", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/a\"b", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/a<b", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/a>b", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/a|b", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/CON", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/con.txt", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/PRN.md", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/AUX", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/nul.bin", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/COM1", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/com9.txt", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/LPT1.log", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/lpt9", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/conin$", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/CONOUT$", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/COM0", 0, PATH_KIND_ATTACHMENT),
        PC_LIT("附件/COM\xC2\xB9", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/com\xC2\xB2.txt", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/LPT\xC2\xB3.log", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/lpt\xC2\xB9", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/CONIN$.txt", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/conout$.log", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/CON .txt", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/COM1  .md", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/COM10.txt", 0, PATH_KIND_ATTACHMENT),
        PC_LIT("附件/COM\xC2\xB9""0.txt", 0, PATH_KIND_ATTACHMENT),
        PC_LIT("附件/ a", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/a ", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/a.", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/a\x01""b", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/a\x7F""b", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/a\xC2\x85""b", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/a\xEF\xBB\xBF""b", 0, PATH_KIND_ATTACHMENT),
        PC_LIT("附件/\xEF\xBB\xBF""lead.txt", 0, PATH_KIND_ATTACHMENT),
        PC_LIT("\xEF\xBB\xBF""0123456789abcdef.1.md", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/\xC0\xAF", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/\xED\xA0\x80", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/\xF4\x90\x80\x80", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/\xE6\xA1", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/\xE6\xA1\xA3\x00x", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("0123456789abcdef.1.md/", MYLIFEOS_VAULT_ERR_PATH, PATH_KIND_NONE),
        PC_LIT("附件/子目录/0123456789abcdef.1.md", 0, PATH_KIND_ATTACHMENT)
    };
    for (size_t i = 0u; i < sizeof(cases) / sizeof(cases[0]); i++) {
        PathKind k = PATH_KIND_NONE;
        int32_t rc = validate_rel_path(cases[i].p, cases[i].len, &k);
        if (cases[i].ok == 0) check_i32(rc, 0, cases[i].name);
        else check(rc == cases[i].ok && k == cases[i].kind, cases[i].name);
    }
#undef PC_LIT

    uint8_t seg255[7 + 255];
    uint8_t seg256[7 + 256];
    memcpy(seg255, "\xE9\x99\x84\xE4\xBB\xB6/", 7u);
    memcpy(seg256, "\xE9\x99\x84\xE4\xBB\xB6/", 7u);
    memset(seg255 + 7, 'a', 255u);
    memset(seg256 + 7, 'a', 256u);
    check_i32(validate_rel_path(seg255, sizeof(seg255), NULL), 0, "255 byte segment accepted");
    check_i32(validate_rel_path(seg256, sizeof(seg256), NULL), MYLIFEOS_VAULT_ERR_PATH, "256 byte segment rejected");

    uint8_t *p4096 = (uint8_t *)malloc(4104u);
    check(p4096 != NULL, "alloc 4097 path");
    if (p4096) {
        memcpy(p4096, "\xE9\x99\x84\xE4\xBB\xB6/", 7u);
        size_t pos = 7u;
        while (pos < 4096u) {
            size_t room = 4096u - pos;
            size_t seg_take = room > 255u ? 255u : room;
            memset(p4096 + pos, 'b', seg_take);
            pos += seg_take;
            if (pos < 4096u) p4096[pos++] = '/';
        }
        p4096[4095] = 'c';
        p4096[4096] = 0u;
        int ok4096 = (validate_rel_path(p4096, 4096u, NULL) == 0);
        check(ok4096, "4096 byte multi-segment path accepted");
        p4096[4096] = '/';
        p4096[4097] = 'd';
        check_i32(validate_rel_path(p4096, 4098u, NULL), MYLIFEOS_VAULT_ERR_PATH, "4098 byte path rejected");
        free(p4096);
    }
}

static wchar_t *make_subdir(const wchar_t *root_w, const wchar_t *name) {
    wchar_t *p = w_join2(root_w, name);
    if (!p) return NULL;
    if (!ensure_dir_w(p)) { free(p); return NULL; }
    return p;
}

static int find_h_or_nonh_enc(const wchar_t *dir_w, int want_initial, wchar_t **out_full, wchar_t **out_leaf) {
    *out_full = NULL;
    *out_leaf = NULL;
    wchar_t *hdr_p = w_join2(dir_w, L"vault.mlv");
    if (!hdr_p) return 0;
    uint8_t *vb = NULL;
    size_t vblen = 0u;
    int ok = read_bytes_w(hdr_p, &vb, &vblen);
    free(hdr_p);
    if (!ok || vblen < 176u) { free(vb); return 0; }
    uint32_t n_init = get_be32(vb + 20u);
    wchar_t *pat = w_join2(dir_w, L"*");
    if (!pat) { free(vb); return 0; }
    WIN32_FIND_DATAW fd;
    HANDLE hFind = FindFirstFileW(pat, &fd);
    free(pat);
    if (hFind == INVALID_HANDLE_VALUE) { free(vb); return 0; }
    int found = 0;
    do {
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
        uint8_t id[32];
        if (!is_obj_leaf_wide(fd.cFileName, id)) continue;
        int in_h = 0;
        for (uint32_t i = 0u; i < n_init; i++) {
            if (memcmp(vb + 24u + (size_t)i * 32u, id, 32u) == 0) { in_h = 1; break; }
        }
        if ((want_initial && in_h) || (!want_initial && !in_h)) {
            *out_leaf = w_dup(fd.cFileName);
            *out_full = w_join2(dir_w, fd.cFileName);
            found = (*out_full != NULL && *out_leaf != NULL);
            break;
        }
    } while (FindNextFileW(hFind, &fd));
    FindClose(hFind);
    free(vb);
    return found;
}

typedef struct {
    int64_t session;
    int thread_idx;
    int loops;
} AppendThreadArg;

static unsigned __stdcall append_worker(void *param) {
    AppendThreadArg *a = (AppendThreadArg *)param;
    for (int i = 0u; i < a->loops; i++) {
        char name[40];
        snprintf(name, sizeof(name), "%016llx.%d.md",
                 (unsigned long long)(0xB000ull + (uint64_t)a->thread_idx * 1000u + (uint64_t)i), i + 1);
        char body[96];
        int bl = snprintf(body, sizeof(body), "fictional concurrent record t=%d i=%d", a->thread_idx, i);
        int32_t rc = mylifeos_vault_append(a->session, (const uint8_t *)name, strlen(name), (const uint8_t *)body, (size_t)bl);
        if (rc != 0) return (unsigned)(100u + (unsigned)(rc % 1000));
        int64_t c = mylifeos_vault_count(a->session);
        if (c <= 0) return 99u;
    }
    return 0u;
}

static uint8_t *path_u8(const wchar_t *w, size_t *out_len) {
    if (out_len) *out_len = 0u;
    if (!w || !out_len) return NULL;
    uint8_t *u8 = NULL;
    size_t ul = 0u;
    if (!wide_to_utf8(w, (size_t)w_len(w), &u8, &ul)) return NULL;
    *out_len = ul;
    return u8;
}

static int is_hex64_lower(const uint8_t *s) {
    for (size_t i = 0u; i < 64u; i++) {
        if (!is_lower_hex_byte(s[i])) return 0;
    }
    return 1;
}

static VaultSession *peek_session_for_test(int64_t handle) {
    if (!ensure_init() || handle <= 0) return NULL;
    uint64_t idx = ((uint64_t)handle) & 0xFFu;
    uint64_t gen = ((uint64_t)handle) >> 8;
    if (idx >= MLV_SESSION_SLOTS) return NULL;
    VaultSession *s = NULL;
    EnterCriticalSection(&g_table_lock);
    if (g_slots[idx].used && g_slots[idx].generation == gen) s = g_slots[idx].session;
    LeaveCriticalSection(&g_table_lock);
    return s;
}

static void test_lifecycle(const uint8_t *guide, size_t guide_len, const wchar_t *root_w) {
    const char *pw = "虚构口令AlphaBeta2026";
    size_t pw_len = strlen(pw);
    const char *wrong_pw = "错误口令WrongPass9999";
    size_t wrong_pw_len = strlen(wrong_pw);

    wchar_t *dir_main = make_subdir(root_w, L"dir_main");
    check(dir_main != NULL, "mkdir dir_main");
    if (!dir_main) return;
    size_t dir_len = 0u;
    uint8_t *dir_u8 = path_u8(dir_main, &dir_len);
    check(dir_u8 != NULL, "dir_main utf8");

    uint8_t rbuf[66];
    memset(rbuf, 0xAA, sizeof(rbuf));
    int64_t h1 = dir_u8 ? mylifeos_vault_create(dir_u8, dir_len, (const uint8_t *)pw, pw_len,
                                                 guide, guide_len, rbuf, sizeof(rbuf)) : -1;
    check(h1 > 0, "create empty vault returns positive session handle");
    check(is_hex64_lower(rbuf) && rbuf[64] == 0xAAu && rbuf[65] == 0xAAu, "recovery hex 64 lowercase chars and no NUL overwrite");
    uint8_t rhex[64];
    memcpy(rhex, rbuf, 64u);

    FlatStats st;
    check(flat_stats_w(dir_main, &st) && st.total_entries == 2 && st.vault_mlv_files == 1 &&
          st.enc_files == 1 && st.reparse_entries == 0 && st.tmp_files == 0,
          "new vault contains only vault.mlv and one .enc (no temp files)");
    wchar_t *hdr_w = w_join2(dir_main, L"vault.mlv");
    uint8_t *vb0 = NULL;
    size_t vblen0 = 0u;
    check(hdr_w && read_bytes_w(hdr_w, &vb0, &vblen0) && vblen0 == 176u, "vault.mlv initial size 176 for N=1");
    check_i32(mylifeos_vault_count(h1), 1, "new vault count is 1");

    uint8_t nm_buf[64];
    memset(nm_buf, 0x55, sizeof(nm_buf));
    check_i32(mylifeos_vault_name(h1, 0u, nm_buf, 0u), MLV_GUIDE_UTF8_LEN, "name size query with out_cap 0");
    check_i32(mylifeos_vault_name(h1, 0u, nm_buf, sizeof(nm_buf)), MLV_GUIDE_UTF8_LEN, "name length returned");
    check(memcmp(nm_buf, MLV_GUIDE_UTF8, MLV_GUIDE_UTF8_LEN) == 0, "name is 档案格式.md");
    memset(nm_buf, 0x55, sizeof(nm_buf));
    check_i32(mylifeos_vault_name(h1, 0u, nm_buf, 10u), -(int32_t)ERROR_INSUFFICIENT_BUFFER, "short buffer returns -ERROR_INSUFFICIENT_BUFFER");
    int all_canary = 1;
    for (size_t ci = 0u; ci < sizeof(nm_buf); ci++) if (nm_buf[ci] != 0x55u) all_canary = 0;
    check(all_canary, "short buffer did not write partial bytes");
    check_i32(mylifeos_vault_name(h1, 1u, nm_buf, sizeof(nm_buf)), -(int32_t)MYLIFEOS_VAULT_ERR_RANGE, "index out of range returns -51813");
    check_i32(mylifeos_vault_name(h1, 0u, NULL, 8u), -(int32_t)ERROR_INVALID_PARAMETER, "NULL out with positive cap rejected");

    int64_t dlen = mylifeos_vault_data(h1, 0u, NULL, 0u);
    check(dlen == (int64_t)guide_len, "guide data length query matches");
    uint8_t *g_back = (uint8_t *)malloc(guide_len ? guide_len : 1u);
    check(g_back && mylifeos_vault_data(h1, 0u, g_back, (size_t)dlen) == (int64_t)guide_len &&
          (guide_len == 0u || memcmp(g_back, guide, guide_len) == 0), "guide bytes roundtrip exact");
    free(g_back);

    int64_t h_pw = dir_u8 ? mylifeos_vault_unlock_password(dir_u8, dir_len, (const uint8_t *)pw, pw_len) : -1;
    int64_t h_rec = dir_u8 ? mylifeos_vault_unlock_recovery(dir_u8, dir_len, rhex, 64u) : -1;
    check(h_pw > 0 && h_rec > 0 && h_pw != h1 && h_rec != h1 && h_pw != h_rec, "password and recovery concurrent sessions distinct");
    check_i32(mylifeos_vault_count(h_pw), 1, "password session initial count");
    check_i32(mylifeos_vault_count(h_rec), 1, "recovery session initial count");

    check(dir_u8 && mylifeos_vault_unlock_password(dir_u8, dir_len, (const uint8_t *)wrong_pw, wrong_pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_AUTH,
          "wrong password returns -AUTH (no fallback)");
    uint8_t bad_rhex[64];
    memcpy(bad_rhex, rhex, 64u);
    bad_rhex[63] = (uint8_t)(bad_rhex[63] == '0' ? '1' : '0');
    check(dir_u8 && mylifeos_vault_unlock_recovery(dir_u8, dir_len, bad_rhex, 64u) == -(int64_t)MYLIFEOS_VAULT_ERR_AUTH,
          "wrong recovery key returns -AUTH");
    uint8_t up_rhex[64];
    memcpy(up_rhex, rhex, 64u);
    for (size_t i = 0u; i < 64u; i++) {
        if (up_rhex[i] >= 'a' && up_rhex[i] <= 'f') { up_rhex[i] = (uint8_t)(up_rhex[i] - 32u); break; }
    }
    int has_letter = 0;
    for (size_t i = 0u; i < 64u; i++) if (rhex[i] >= 'a' && rhex[i] <= 'f') has_letter = 1;
    if (has_letter) {
        check(dir_u8 && mylifeos_vault_unlock_recovery(dir_u8, dir_len, up_rhex, 64u) == -(int64_t)MYLIFEOS_VAULT_ERR_RECOVERY_HEX,
              "uppercase hex recovery input rejected with -RECOVERY_HEX");
    }
    check(dir_u8 && mylifeos_vault_unlock_recovery(dir_u8, dir_len, rhex, 63u) == -(int64_t)MYLIFEOS_VAULT_ERR_RECOVERY_HEX,
          "63-char recovery input rejected");
    uint8_t g_rhex[64];
    memcpy(g_rhex, rhex, 64u);
    g_rhex[5] = 'g';
    check(dir_u8 && mylifeos_vault_unlock_recovery(dir_u8, dir_len, g_rhex, 64u) == -(int64_t)MYLIFEOS_VAULT_ERR_RECOVERY_HEX,
          "non-hex recovery input rejected");

    const char *rec1 = "0123456789abcdef.1.md";
    const char *body1 = "# 经历\n\n虚构第一次版本正文 MyLifeOS-PLAINTEXT-CHECK-MARKER\n";
    int32_t arc = mylifeos_vault_append(h1, (const uint8_t *)rec1, strlen(rec1), (const uint8_t *)body1, strlen(body1));
    check_i32(arc, 0, "append first record succeeds");
    check_i32(mylifeos_vault_count(h1), 2, "creator session count updates to 2 after append");
    check_i32(mylifeos_vault_count(h_pw), 1, "other session keeps snapshot until reload");
    uint8_t *vb_after = NULL;
    size_t vblen_after = 0u;
    check(hdr_w && read_bytes_w(hdr_w, &vb_after, &vblen_after) && vb_after &&
          vblen_after == vblen0 && memcmp(vb_after, vb0, vblen0) == 0, "vault.mlv unchanged after append");
    check_i32(mylifeos_vault_reload(h_pw), 0, "reload on second session succeeds");
    check_i32(mylifeos_vault_count(h_pw), 2, "reload picks up appended record from disk");

    const char *rec5 = "0123456789abcdef.5.md";
    const char *body5 = "# 经历\n\n虚构跳号版本第五版\r\n内容保留";
    check_i32(mylifeos_vault_append(h1, (const uint8_t *)rec5, strlen(rec5), (const uint8_t *)body5, strlen(body5)),
              0, "append skipped version 5 allowed");
    check_i32(mylifeos_vault_count(h1), 3, "count becomes 3 after second append");

    uint8_t dir_hash_before[32], dir_hash_after[32];
    check(tree_sha256_w(dir_main, dir_hash_before), "digest before duplicate append");
    const char *evil = "OVERWRITE ATTEMPT";
    check_i32(mylifeos_vault_append(h1, (const uint8_t *)rec1, strlen(rec1), (const uint8_t *)evil, strlen(evil)),
              ERROR_FILE_EXISTS, "duplicate record append returns ERROR_FILE_EXISTS");
    check(tree_sha256_w(dir_main, dir_hash_after) && memcmp(dir_hash_before, dir_hash_after, 32u) == 0,
          "duplicate append does not modify any file on disk");
    check_i32(mylifeos_vault_count(h1), 3, "count unchanged after duplicate rejection");

    check_i32(mylifeos_vault_append(h1, (const uint8_t *)"档案格式.md", MLV_GUIDE_UTF8_LEN, (const uint8_t *)body1, 4u),
              MYLIFEOS_VAULT_ERR_PATH, "append guide path rejected");
    uint8_t att_name[64];
    size_t att_nlen = 0u;
    attach_u8("note.txt", att_name, sizeof(att_name), &att_nlen);
    check_i32(mylifeos_vault_append(h1, att_name, att_nlen, (const uint8_t *)body1, 4u),
              MYLIFEOS_VAULT_ERR_PATH, "append attachment path rejected");
    check_i32(mylifeos_vault_append(h1, (const uint8_t *)"0123456789abcdef.0.md", 21u, (const uint8_t *)body1, 4u),
              MYLIFEOS_VAULT_ERR_PATH, "append version 0 rejected");
    check_i32(mylifeos_vault_append(h1, (const uint8_t *)"ABCDEF0123456789.1.md", 21u, (const uint8_t *)body1, 4u),
              MYLIFEOS_VAULT_ERR_PATH, "append uppercase uid rejected");
    check_i32(mylifeos_vault_append(h1, (const uint8_t *)"0123456789abcdef.9223372036854775808.md", sizeof("0123456789abcdef.9223372036854775808.md") - 1u, (const uint8_t *)body1, 4u),
              MYLIFEOS_VAULT_ERR_PATH, "append version above INT64_MAX rejected");

    check_i32(mylifeos_vault_append(h1, (const uint8_t *)"0123456789abcdef.77.md", 22u, (const uint8_t *)"x",
                                    (size_t)MYLIFEOS_VAULT_MAX_OBJECT_BYTES + 1u),
              MYLIFEOS_VAULT_ERR_TOO_LARGE, "append object larger than 256 MiB rejected");

    VaultSession *ps = peek_session_for_test(h1);
    check(ps != NULL, "whitebox locate session for record cap test");
    if (ps) {
        EnterCriticalSection(&ps->lock);
        size_t saved_records = ps->record_count;
        ps->record_count = MLV_RECORD_LIMIT;
        LeaveCriticalSection(&ps->lock);
        check_i32(mylifeos_vault_append(h1, (const uint8_t *)"aaaaaaaaaaaaaaaa.1.md", 21u, (const uint8_t *)"x", 1u),
                  MYLIFEOS_VAULT_ERR_TOO_LARGE, "record versions total limit 10000 blocks append");
        check(tree_sha256_w(dir_main, dir_hash_after) && memcmp(dir_hash_before, dir_hash_after, 32u) == 0,
              "record cap rejection wrote nothing");
        EnterCriticalSection(&ps->lock);
        ps->record_count = saved_records;
        LeaveCriticalSection(&ps->lock);
    }

    /* 外部把原目录改名并在原路径放入新目录：会话目录标识校验必须拒绝写入新目录 */
    int rm_orig = RemoveDirectoryW(dir_main);
    (void)rm_orig;
    wchar_t *moved_dir = w_join2(root_w, L"dir_main_moved");
    check(moved_dir && MoveFileExW(dir_main, moved_dir, 0u) == 1, "test renames open directory externally");
    check(ensure_dir_w(dir_main), "create replacement directory at old path");
    check_i32(mylifeos_vault_append(h1, (const uint8_t *)"9999999999999999.1.md", 21u, (const uint8_t *)"x", 1u),
              MYLIFEOS_VAULT_ERR_CHANGED, "append refuses to write into replaced directory at old path");
    check(dir_entry_count_w(dir_main) == 0, "replacement directory stays empty (nothing written)");
    check(RemoveDirectoryW(dir_main), "remove empty replacement directory");
    check(MoveFileExW(moved_dir, dir_main, 0u), "restore original directory name");
    free(moved_dir);

    check_i32(mylifeos_vault_close(h_rec), 0, "close recovery session");
    check_i32(mylifeos_vault_close(h_rec), 0, "double close is idempotent 0");
    check_i32(mylifeos_vault_count(h_rec), -MYLIFEOS_VAULT_ERR_SESSION, "closed handle rejected with -SESSION");
    mylifeos_vault_close(h_pw);
    mylifeos_vault_close(h1);
    free(vb0);
    free(vb_after);
    free(hdr_w);
    free(dir_u8);
    free(dir_main);
}

static wchar_t *prep_vault_copy(const wchar_t *src_w, const wchar_t *root_w, const wchar_t *name) {
    wchar_t *dst = make_subdir(root_w, name);
    if (!dst) return NULL;
    if (!copy_flat_vault_w(src_w, dst)) { free(dst); return NULL; }
    return dst;
}

static int64_t open_pw_w(const wchar_t *dir_w, const uint8_t *pw, size_t pw_len) {
    size_t dl = 0u;
    uint8_t *du8 = path_u8(dir_w, &dl);
    int64_t r = du8 ? mylifeos_vault_unlock_password(du8, dl, pw, pw_len) : -999999;
    free(du8);
    return r;
}

static int64_t open_rec_w(const wchar_t *dir_w, const uint8_t *rhex) {
    size_t dl = 0u;
    uint8_t *du8 = path_u8(dir_w, &dl);
    int64_t r = du8 ? mylifeos_vault_unlock_recovery(du8, dl, rhex, 64u) : -999999;
    free(du8);
    return r;
}

static void test_tamper_and_layout(const uint8_t *guide, size_t guide_len, const wchar_t *root_w) {
    const char *pw = "虚构口令AlphaBeta2026";
    size_t pw_len = strlen(pw);

    wchar_t *clean = make_subdir(root_w, L"clean_src");
    check(clean != NULL, "mkdir clean_src");
    if (!clean) return;
    uint8_t rhex[64];
    memset(rhex, 0, sizeof(rhex));
    int64_t hc = -1;
    size_t cl = 0u;
    uint8_t *cu8 = path_u8(clean, &cl);
    if (cu8) {
        hc = mylifeos_vault_create(cu8, cl, (const uint8_t *)pw, pw_len, guide, guide_len, rhex, 64u);
    }
    int clean_ok = (hc > 0 && is_hex64_lower(rhex));
    check(clean_ok, "clean source vault created with recovery hex");
    int32_t ca1 = clean_ok ? mylifeos_vault_append(hc, (const uint8_t *)"1111111111111111.1.md", 21u, (const uint8_t *)"alpha", 5u) : -1;
    int32_t ca2 = clean_ok ? mylifeos_vault_append(hc, (const uint8_t *)"1111111111111111.2.md", 21u, (const uint8_t *)"beta2", 5u) : -1;
    check_i32(ca1, 0, "clean append 1");
    check_i32(ca2, 0, "clean append 2");
    if (hc > 0) mylifeos_vault_close(hc);
    if (!clean_ok || ca1 != 0 || ca2 != 0) {
        if (clean) remove_tree_w(clean);
        free(cu8); free(clean);
        return;
    }
    FlatStats st_clean;
    check(flat_stats_w(clean, &st_clean) && st_clean.enc_files == 3 && st_clean.total_entries == 4, "clean vault has 3 objects + vault.mlv");

    wchar_t *d = prep_vault_copy(clean, root_w, L"t_obj_tamper");
    wchar_t *enc_p = d ? find_first_enc_path_w(d) : NULL;
    uint8_t *eb = NULL;
    size_t el = 0u;
    check(d && enc_p && read_bytes_w(enc_p, &eb, &el) && el > 28u, "read object for tamper");
    if (eb && el > 0u) {
        eb[el - 1u] ^= 0x80u;
        check(write_bytes_w(enc_p, eb, el), "write tampered object");
    }
    check(open_pw_w(d, (const uint8_t *)pw, pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_OBJECT_AUTH, "tampered object tag rejected by password unlock");
    check(open_rec_w(d, rhex) == -(int64_t)MYLIFEOS_VAULT_ERR_OBJECT_AUTH, "tampered object tag rejected by recovery unlock");
    free(eb); free(enc_p); free(d);

    d = prep_vault_copy(clean, root_w, L"t_reload_tamper");
    int64_t h_rt = d ? open_pw_w(d, (const uint8_t *)pw, pw_len) : -1;
    enc_p = d ? find_first_enc_path_w(d) : NULL;
    eb = NULL; el = 0u;
    if (h_rt > 0 && enc_p && read_bytes_w(enc_p, &eb, &el) && el > 0u) {
        eb[0] ^= 0x01u;
        check(write_bytes_w(enc_p, eb, el), "write tampered object for reload");
        check_i32(mylifeos_vault_reload(h_rt), MYLIFEOS_VAULT_ERR_OBJECT_AUTH, "reload rejects tampered object");
        check_i32(mylifeos_vault_count(h_rt), 3, "failed reload keeps previous view intact");
    } else check(0, "setup reload tamper");
    mylifeos_vault_close(h_rt);
    free(eb); free(enc_p); free(d);

    d = prep_vault_copy(clean, root_w, L"t_renamed_obj");
    wchar_t *rleaf = NULL;
    wchar_t *rfull = NULL;
    check(d && find_h_or_nonh_enc(d, 0, &rfull, &rleaf), "find appended non-H object");
    if (d) {
        wchar_t new_leaf[69];
        for (int i = 0; i < 64; i++) new_leaf[i] = L'0';
        new_leaf[63] = L'7';
        memcpy(new_leaf + 64, L".enc", 5 * sizeof(wchar_t));
        wchar_t *new_full = w_join2(d, new_leaf);
        while (new_full && GetFileAttributesW(new_full) != INVALID_FILE_ATTRIBUTES) {
            new_leaf[0] = (new_leaf[0] == L'1') ? L'2' : L'1';
            free(new_full);
            new_full = w_join2(d, new_leaf);
        }
        check(rfull && new_full && MoveFileExW(rfull, new_full, MOVEFILE_WRITE_THROUGH), "rename .enc to another valid hex name");
        check(open_pw_w(d, (const uint8_t *)pw, pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_OBJECT_AUTH,
              "renamed .enc fails filename ID binding");
        free(new_full);
    }
    free(rfull); free(rleaf); free(d);

    int64_t h_open = open_pw_w(clean, (const uint8_t *)pw, pw_len);
    VaultSession *s_clean = peek_session_for_test(h_open);
    check(s_clean != NULL, "open clean session for forgery construction");
    if (s_clean) {
        const char *relA = "4444444444444444.1.md";
        uint8_t id_b[32];
        check(compute_id_from_name_key(s_clean->name_key, (const uint8_t *)"3333333333333333.1.md", 21u, id_b), "compute id_b");
        uint8_t *env = NULL;
        size_t env_len = 0u;
        check_i32(seal_object_envelope(s_clean->h_key_m, s_clean->salt, id_b,
                                       (const uint8_t *)relA, strlen(relA),
                                       (const uint8_t *)"payload", 7u, &env, &env_len), 0, "seal path/ID mismatch envelope");
        d = prep_vault_copy(clean, root_w, L"t_id_mismatch");
        wchar_t leaf_b[69];
        id_to_leaf_wide(id_b, leaf_b);
        wchar_t *dst_enc = d ? w_join2(d, leaf_b) : NULL;
        check(d && dst_enc && GetFileAttributesW(dst_enc) == INVALID_FILE_ATTRIBUTES && write_bytes_w(dst_enc, env, env_len),
              "write forged envelope into vault copy");
        check(open_pw_w(d, (const uint8_t *)pw, pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_OBJECT_AUTH,
              "valid GCM with wrong filename ID rejected by ID recompute");
        free(dst_enc); free(d); free(env);

        uint8_t att_rel[64];
        size_t att_len = 0u;
        attach_u8("forged.txt", att_rel, sizeof(att_rel), &att_len);
        uint8_t id_att[32];
        compute_id_from_name_key(s_clean->name_key, att_rel, att_len, id_att);
        env = NULL;
        check_i32(seal_object_envelope(s_clean->h_key_m, s_clean->salt, id_att, att_rel, att_len,
                                       (const uint8_t *)"att", 3u, &env, &env_len), 0, "seal forged non-H attachment");
        d = prep_vault_copy(clean, root_w, L"t_nonh_attach");
        id_to_leaf_wide(id_att, leaf_b);
        dst_enc = d ? w_join2(d, leaf_b) : NULL;
        check(d && dst_enc && write_bytes_w(dst_enc, env, env_len), "write forged non-H attachment");
        check(open_pw_w(d, (const uint8_t *)pw, pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_PATH,
              "non-initial attachment outside H rejected on load");
        free(dst_enc); free(d); free(env);
    }
    mylifeos_vault_close(h_open);

    /* 头槽篡改与槽位交换 */
    d = prep_vault_copy(clean, root_w, L"t_slot1_tamper");
    wchar_t *hdr_w = d ? w_join2(d, L"vault.mlv") : NULL;
    uint8_t *vb = NULL;
    size_t vblen = 0u;
    check(d && hdr_w && read_bytes_w(hdr_w, &vb, &vblen) && vblen == 176u, "read clean vault.mlv");
    if (vb && vblen == 176u) {
        vb[56 + 15] ^= 0x01u;
        check(write_bytes_w(hdr_w, vb, vblen), "write slot1 tampered header");
        check(open_pw_w(d, (const uint8_t *)pw, pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_AUTH, "slot1 tamper fails password auth");
        int64_t hr_ok = open_rec_w(d, rhex);
        check(hr_ok > 0, "slot2 recovery still works when slot1 tampered");
        mylifeos_vault_close(hr_ok);

        free(vb); vb = NULL;
        wchar_t *orig_hdr = w_join2(clean, L"vault.mlv");
        check(orig_hdr && read_bytes_w(orig_hdr, &vb, &vblen), "read original header");
        free(orig_hdr);
        vb[56 + 60 + 15] ^= 0x01u;
        check(write_bytes_w(hdr_w, vb, vblen), "write slot2 tampered header");
        check(open_rec_w(d, rhex) == -(int64_t)MYLIFEOS_VAULT_ERR_AUTH, "slot2 tamper fails recovery auth");
        int64_t hp_ok = open_pw_w(d, (const uint8_t *)pw, pw_len);
        check(hp_ok > 0, "password unlock still works when slot2 tampered");
        mylifeos_vault_close(hp_ok);

        free(vb); vb = NULL;
        orig_hdr = w_join2(clean, L"vault.mlv");
        read_bytes_w(orig_hdr, &vb, &vblen);
        free(orig_hdr);
        uint8_t slot_tmp[60];
        memcpy(slot_tmp, vb + 56, 60u);
        memcpy(vb + 56, vb + 116, 60u);
        memcpy(vb + 116, slot_tmp, 60u);
        check(write_bytes_w(hdr_w, vb, vblen), "write swapped header slots");
        check(open_pw_w(d, (const uint8_t *)pw, pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_AUTH, "swapped slots fail password unlock (AAD domain separation)");
        check(open_rec_w(d, rhex) == -(int64_t)MYLIFEOS_VAULT_ERR_AUTH, "swapped slots fail recovery unlock (AAD domain separation)");
        free(vb); vb = NULL;
    }
    free(hdr_w); free(d);

    /* 头格式：魔数、总长截断/追加、N=0、N 不匹配 */
    const wchar_t *fmt_names[4] = { L"t_hdr_magic", L"t_hdr_trail", L"t_hdr_trunc", L"t_hdr_n0" };
    for (int fi = 0; fi < 4; fi++) {
        d = prep_vault_copy(clean, root_w, fmt_names[fi]);
        hdr_w = d ? w_join2(d, L"vault.mlv") : NULL;
        uint8_t *fvb = NULL;
        size_t flen = 0u;
        if (hdr_w && read_bytes_w(hdr_w, &fvb, &flen) && flen == 176u) {
            if (fi == 0) fvb[0] = 'X';
            if (fi == 2) flen = 175u;
            if (fi == 3) { fvb[20] = 0u; fvb[21] = 0u; fvb[22] = 0u; fvb[23] = 0u; }
            if (fi == 1) { fvb = (uint8_t *)realloc(fvb, 177u); fvb[176] = 0u; flen = 177u; }
            check(write_bytes_w(hdr_w, fvb, flen), "write malformed header variant");
        } else check(0, "read header for format variant");
        check(open_pw_w(d, (const uint8_t *)pw, pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_FORMAT, "header format variant returns -FORMAT");
        free(fvb); free(hdr_w); free(d);
    }

    /* 缺失初始对象 */
    d = prep_vault_copy(clean, root_w, L"t_missing_init");
    rleaf = NULL; rfull = NULL;
    check(d && find_h_or_nonh_enc(d, 1, &rfull, &rleaf), "find initial H object to delete");
    check(rfull && DeleteFileW(rfull), "delete initial H .enc");
    check(open_pw_w(d, (const uint8_t *)pw, pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_LAYOUT, "missing initial H object rejected with -LAYOUT");
    free(rleaf); free(rfull); free(d);

    /* 未知项、子目录、大写 hex 名、残留临时文件 */
    d = prep_vault_copy(clean, root_w, L"t_unknown_file");
    wchar_t *u = d ? w_join2(d, L"extra.txt") : NULL;
    check(u && write_bytes_w(u, (const uint8_t *)"x", 1u), "create unknown file in vault root");
    check(open_pw_w(d, (const uint8_t *)pw, pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_LAYOUT, "unknown root file rejected");
    free(u); free(d);

    d = prep_vault_copy(clean, root_w, L"t_unknown_dir");
    u = d ? w_join2(d, L"subdir") : NULL;
    check(u && CreateDirectoryW(u, NULL), "create subdir in vault root");
    check(open_pw_w(d, (const uint8_t *)pw, pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_LAYOUT, "subdirectory in flat vault root rejected");
    free(u); free(d);

    d = prep_vault_copy(clean, root_w, L"t_upper_hex");
    rleaf = NULL; rfull = NULL;
    find_h_or_nonh_enc(d, 0, &rfull, &rleaf);
    if (d) {
        wchar_t up_leaf[69];
        for (int i = 0; i < 64; i++) up_leaf[i] = (i < 32) ? L'A' : L'B';
        memcpy(up_leaf + 64, L".enc", 5 * sizeof(wchar_t));
        wchar_t *up_full = w_join2(d, up_leaf);
        while (up_full && GetFileAttributesW(up_full) != INVALID_FILE_ATTRIBUTES) {
            up_leaf[0] = (up_leaf[0] == L'A') ? L'C' : L'A';
            free(up_full);
            up_full = w_join2(d, up_leaf);
        }
        check(rfull && up_full && MoveFileExW(rfull, up_full, MOVEFILE_WRITE_THROUGH), "rename .enc to uppercase hex name");
        check(open_pw_w(d, (const uint8_t *)pw, pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_LAYOUT, "uppercase hex .enc filename rejected as unknown layout item");
        free(up_full);
    }
    free(rfull); free(rleaf); free(d);

    d = prep_vault_copy(clean, root_w, L"t_tmp_left");
    u = d ? w_join2(d, L".vault-tmp-deadbeef.tmp") : NULL;
    check(u && write_bytes_w(u, (const uint8_t *)"ct", 2u), "create leftover tmp file");
    check(open_pw_w(d, (const uint8_t *)pw, pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_LAYOUT, "leftover temp item rejected (no silent recovery)");
    free(u); free(d);

    /* 硬链接检测（外部链接，不破坏库根名单） */
    d = prep_vault_copy(clean, root_w, L"t_hardlink_hdr");
    hdr_w = d ? w_join2(d, L"vault.mlv") : NULL;
    wchar_t *hl_out = w_join2(root_w, L"outside_hardlink_hdr.bin");
    check(hl_out && hdr_w && CreateHardLinkW(hl_out, hdr_w, NULL), "create external hard link to vault.mlv");
    check(open_pw_w(d, (const uint8_t *)pw, pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_LINK, "vault.mlv with nNumberOfLinks>1 rejected with -LINK");
    check(hl_out && DeleteFileW(hl_out), "remove external hard link");
    int64_t h_after_hl = open_pw_w(d, (const uint8_t *)pw, pw_len);
    check(h_after_hl > 0, "vault opens normally after hard link removed");
    mylifeos_vault_close(h_after_hl);
    free(hl_out); free(hdr_w); free(d);

    /* 库根内 junction（作为 .enc 名字）与库根本身为 junction */
    wchar_t *jtarget = make_subdir(root_w, L"junc_target");
    wchar_t *probe_in_target = jtarget ? w_join2(jtarget, L"keep.txt") : NULL;
    check(probe_in_target && write_bytes_w(probe_in_target, (const uint8_t *)"keep", 4u), "create probe file in junction target");
    d = prep_vault_copy(clean, root_w, L"t_junc_in_root");
    wchar_t *j_in = NULL;
    if (d) {
        wchar_t jl[69];
        for (int i = 0; i < 64; i++) jl[i] = L'f';
        memcpy(jl + 64, L".enc", 5 * sizeof(wchar_t));
        j_in = w_join2(d, jl);
    }
    check(jtarget && j_in && make_junction_w(jtarget, j_in), "create NTFS junction named as .enc inside vault root");
    check(open_pw_w(d, (const uint8_t *)pw, pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_LINK, "junction/reparse entry in vault root rejected with -LINK");
    check(j_in && RemoveDirectoryW(j_in), "remove junction itself without touching target");
    uint8_t *probe_b = NULL; size_t probe_l = 0u;
    check(probe_in_target && read_bytes_w(probe_in_target, &probe_b, &probe_l) && probe_l == 4u, "junction removal left target intact");
    free(probe_b);
    free(j_in); free(d);

    wchar_t *j_root = w_join2(root_w, L"junc_vault_root");
    check(jtarget && clean && make_junction_w(clean, j_root), "create junction as vault root alias");
    check(open_pw_w(j_root, (const uint8_t *)pw, pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_LINK, "vault root itself as reparse junction rejected");
    check(RemoveDirectoryW(j_root), "remove root junction cleanly");
    free(j_root);
    free(probe_in_target);
    free(jtarget);

    /* 文件符号链接（有权限时验证） */
    d = prep_vault_copy(clean, root_w, L"t_file_symlink");
    wchar_t *sym_p = NULL;
    if (d) {
        wchar_t sl[69];
        for (int i = 0; i < 64; i++) sl[i] = L'e';
        memcpy(sl + 64, L".enc", 5 * sizeof(wchar_t));
        sym_p = w_join2(d, sl);
    }
    wchar_t *sym_target = find_first_enc_path_w(clean);
    if (sym_p && sym_target) {
        BOOL sy = CreateSymbolicLinkW(sym_p, sym_target, SYMBOLIC_LINK_FLAG_ALLOW_UNPRIVILEGED_CREATE);
        if (sy) {
            check(open_pw_w(d, (const uint8_t *)pw, pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_LINK, "file symlink in vault root rejected with -LINK");
            DeleteFileW(sym_p);
        }
    }
    free(sym_p); free(sym_target); free(d);

    /* 文档化协议边界：H 外新增文件被删除与整库回滚不报错 */
    d = prep_vault_copy(clean, root_w, L"t_del_nonh");
    rleaf = NULL; rfull = NULL;
    check(d && find_h_or_nonh_enc(d, 0, &rfull, &rleaf), "find non-H object for deletion");
    check(rfull && DeleteFileW(rfull), "delete non-H appended object");
    int64_t h_del = open_pw_w(d, (const uint8_t *)pw, pw_len);
    check(h_del > 0 && mylifeos_vault_count(h_del) == 2, "documented MLV1 boundary: deleting non-H .enc is not detected and drops that entry");
    mylifeos_vault_close(h_del);
    free(rleaf); free(rfull); free(d);

    d = prep_vault_copy(clean, root_w, L"t_rollback");
    if (d) {
        size_t dl8 = 0u; uint8_t *du8 = path_u8(d, &dl8);
        int64_t h_rb = du8 ? mylifeos_vault_unlock_password(du8, dl8, (const uint8_t *)pw, pw_len) : -1;
        check_i32(mylifeos_vault_append(h_rb, (const uint8_t *)"7777777777777777.1.md", 21u, (const uint8_t *)"v1", 2u), 0, "append before simulated rollback");
        mylifeos_vault_close(h_rb);
        free(du8);
        remove_tree_w(d);
        check(ensure_dir_w(d) && copy_flat_vault_w(clean, d), "restore earlier snapshot directory (rollback)");
        int64_t h_rolled = open_pw_w(d, (const uint8_t *)pw, pw_len);
        check(h_rolled > 0 && mylifeos_vault_count(h_rolled) == 3, "documented MLV1 boundary: whole-vault rollback to snapshot accepted");
        mylifeos_vault_close(h_rolled);
    }
    free(d);

    /* reload 在 vault.mlv 改变时返回 CHANGED 且保留旧视图 */
    d = prep_vault_copy(clean, root_w, L"t_reload_hdr_chg");
    int64_t h_rc = d ? open_pw_w(d, (const uint8_t *)pw, pw_len) : -1;
    hdr_w = d ? w_join2(d, L"vault.mlv") : NULL;
    uint8_t *cvb = NULL; size_t cvl = 0u;
    if (h_rc > 0 && hdr_w && read_bytes_w(hdr_w, &cvb, &cvl) && cvl == 176u) {
        cvb[130] ^= 0x02u;
        check(write_bytes_w(hdr_w, cvb, cvl), "modify vault.mlv bytes");
        check_i32(mylifeos_vault_reload(h_rc), MYLIFEOS_VAULT_ERR_CHANGED, "reload detects vault.mlv change");
        check_i32(mylifeos_vault_count(h_rc), 3, "reload CHANGED keeps old view");
    } else check(0, "setup reload CHANGED");
    mylifeos_vault_close(h_rc);
    free(cvb); free(hdr_w); free(d);

    /* IO / 参数错误路径与失败清零恢复密钥缓冲 */
    wchar_t *no_dir = w_join2(root_w, L"no_such_vault_dir");
    int64_t no_h = open_pw_w(no_dir, (const uint8_t *)pw, pw_len);
    check(no_h < 0 && (-no_h == ERROR_FILE_NOT_FOUND || -no_h == ERROR_PATH_NOT_FOUND), "unlock nonexistent dir fails with file/path not found");
    free(no_dir);

    wchar_t *empty_d = make_subdir(root_w, L"empty_no_header");
    int64_t eh = open_pw_w(empty_d, (const uint8_t *)pw, pw_len);
    check(eh < 0 && (-eh == ERROR_FILE_NOT_FOUND || -eh == MYLIFEOS_VAULT_ERR_LAYOUT), "unlock dir without vault.mlv fails");
    free(empty_d);

    wchar_t *nonempty_d = make_subdir(root_w, L"nonempty_for_create");
    wchar_t *nf = nonempty_d ? w_join2(nonempty_d, L"existing.txt") : NULL;
    check(nf && write_bytes_w(nf, (const uint8_t *)"x", 1u), "populate target dir for create conflict");
    uint8_t rb_small[64];
    memset(rb_small, 0x5A, sizeof(rb_small));
    size_t ndl = 0u; uint8_t *ndu8 = nonempty_d ? path_u8(nonempty_d, &ndl) : NULL;
    int64_t c_fail = ndu8 ? mylifeos_vault_create(ndu8, ndl, (const uint8_t *)pw, pw_len, guide, guide_len, rb_small, 64u) : -1;
    check(c_fail == -(int64_t)MYLIFEOS_VAULT_ERR_NOT_EMPTY, "create into non-empty dir returns -NOT_EMPTY");
    check(rb_small[0] == 0 && rb_small[63] == 0, "failed create zeroizes recovery output buffer");
    FlatStats st_ne;
    check(flat_stats_w(nonempty_d, &st_ne) && st_ne.total_entries == 1, "failed create did not write into non-empty dir");
    free(nf); free(nonempty_d); free(ndu8);

    wchar_t *weak_d = make_subdir(root_w, L"weak_pw_create");
    size_t wdl = 0u; uint8_t *wdu8 = weak_d ? path_u8(weak_d, &wdl) : NULL;
    uint8_t rb_weak[66];
    memset(rb_weak, 0x5A, sizeof(rb_weak));
    int64_t c_weak = wdu8 ? mylifeos_vault_create(wdu8, wdl, (const uint8_t *)"short", 5u, guide, guide_len, rb_weak, 66u) : -1;
    check(c_weak == -(int64_t)MYLIFEOS_VAULT_ERR_PASSWORD, "create with weak password returns -PASSWORD");
    int rb_zero = 1;
    for (size_t i = 0; i < 66; i++) if (rb_weak[i] != 0) rb_zero = 0;
    check(rb_zero, "failed weak password create zeroes entire supplied recovery buffer");
    FlatStats st_wk;
    check(flat_stats_w(weak_d, &st_wk) && st_wk.total_entries == 0, "weak password create leaves empty dir with 0 files");
    free(wdu8); free(weak_d);

    wchar_t *cap_d = make_subdir(root_w, L"cap63_create");
    size_t cdl = 0u; uint8_t *cdu8 = cap_d ? path_u8(cap_d, &cdl) : NULL;
    uint8_t rb_cap[64];
    memset(rb_cap, 0x5A, sizeof(rb_cap));
    rb_cap[63] = 0x7E;
    int64_t c_cap = cdu8 ? mylifeos_vault_create(cdu8, cdl, (const uint8_t *)pw, pw_len, guide, guide_len, rb_cap, 63u) : -1;
    check(c_cap == -(int64_t)ERROR_INVALID_PARAMETER, "recovery buffer cap 63 rejected with -ERROR_INVALID_PARAMETER");
    int first63_zero = (rb_cap[63] == 0x7Eu);
    for (int i = 0; i < 63; i++) if (rb_cap[i] != 0) first63_zero = 0;
    check(first63_zero, "cap 63 failure zeroes exactly first 63 bytes and leaves byte 63 untouched");
    free(cdu8); free(cap_d);

    /* 密码首字符 U+FEFF：原样参与 Argon2 与解包，不剥离不拒绝 */
    const char *pwUfeff = "\xEF\xBB\xBF""虚构口令Fezz2026";
    size_t pfuLen = strlen(pwUfeff);
    check(validate_create_password((const uint8_t *)pwUfeff, pfuLen) == 1, "create password starting with U+FEFF accepted");
    wchar_t *feffDir = make_subdir(root_w, L"dir_pw_feef");
    size_t fdl = 0u;
    uint8_t *fdu8 = feffDir ? path_u8(feffDir, &fdl) : NULL;
    uint8_t feR[64];
    int64_t hfe = (fdu8 && pwUfeff) ? mylifeos_vault_create(fdu8, fdl, (const uint8_t *)pwUfeff, pfuLen, guide, guide_len, feR, 64u) : -1;
    check(hfe > 0, "create vault with U+FEFF-leading password succeeds");
    mylifeos_vault_close(hfe);
    int64_t hfeOpen = fdu8 ? mylifeos_vault_unlock_password(fdu8, fdl, (const uint8_t *)pwUfeff, pfuLen) : -1;
    check(hfeOpen > 0, "unlock with exact U+FEFF-leading password succeeds");
    mylifeos_vault_close(hfeOpen);
    int64_t hfeStrip = fdu8 ? mylifeos_vault_unlock_password(fdu8, fdl, (const uint8_t *)(pwUfeff + 3), pfuLen - 3u) : -1;
    check(hfeStrip == -(int64_t)MYLIFEOS_VAULT_ERR_AUTH, "stripping U+FEFF from password fails KDF/auth (proves bytes not stripped)");
    free(fdu8); free(feffDir);
    free(cu8);
    free(clean);
}

static void test_concurrency(const uint8_t *guide, size_t guide_len, const wchar_t *root_w) {
    const char *pw = "虚构口令AlphaBeta2026";
    size_t pw_len = strlen(pw);
    wchar_t *dir_c = make_subdir(root_w, L"conc_dir");
    if (!dir_c) { check(0, "mkdir conc_dir"); return; }
    size_t dl = 0u;
    uint8_t *du8 = path_u8(dir_c, &dl);
    uint8_t rhex[64];
    int64_t h_init = du8 ? mylifeos_vault_create(du8, dl, (const uint8_t *)pw, pw_len, guide, guide_len, rhex, 64u) : -1;
    check(h_init > 0, "concurrency base vault created");
    mylifeos_vault_close(h_init);

    int64_t hA = du8 ? mylifeos_vault_unlock_password(du8, dl, (const uint8_t *)pw, pw_len) : -1;
    int64_t hB = du8 ? mylifeos_vault_unlock_recovery(du8, dl, rhex, 64u) : -1;
    int64_t hC = du8 ? mylifeos_vault_unlock_password(du8, dl, (const uint8_t *)pw, pw_len) : -1;
    int64_t hD = du8 ? mylifeos_vault_unlock_password(du8, dl, (const uint8_t *)pw, pw_len) : -1;
    check(hA > 0 && hB > 0 && hC > 0 && hD > 0, "four concurrent sessions open on same vault");
    if (!(hA > 0 && hB > 0 && hC > 0 && hD > 0)) {
        if (hA > 0) mylifeos_vault_close(hA);
        if (hB > 0) mylifeos_vault_close(hB);
        if (hC > 0) mylifeos_vault_close(hC);
        if (hD > 0) mylifeos_vault_close(hD);
        free(du8); free(dir_c);
        return;
    }

    AppendThreadArg args[5];
    HANDLE threads[5];
    int64_t hs[5] = { hA, hA, hB, hC, hD };
    for (int t = 0; t < 5; t++) {
        args[t].session = hs[t];
        args[t].thread_idx = t;
        args[t].loops = 6;
        threads[t] = (HANDLE)_beginthreadex(NULL, 0u, append_worker, &args[t], 0u, NULL);
    }
    DWORD wr = WaitForMultipleObjects(5u, threads, TRUE, 120000u);
    check(wr == WAIT_OBJECT_0, "all 5 append worker threads finished within timeout");
    for (int t = 0; t < 5; t++) {
        DWORD code = 999u;
        if (threads[t]) { GetExitCodeThread(threads[t], &code); CloseHandle(threads[t]); }
        if (code != 0u) fprintf(stderr, "thread %d exit code=%lu\n", t, (unsigned long)code);
        check(code == 0u, "concurrent append worker exited 0");
    }
    mylifeos_vault_close(hA);
    mylifeos_vault_close(hB);
    mylifeos_vault_close(hC);
    mylifeos_vault_close(hD);

    int64_t h_v = du8 ? mylifeos_vault_unlock_password(du8, dl, (const uint8_t *)pw, pw_len) : -1;
    check(h_v > 0, "reopen concurrent vault");
    check_i32(mylifeos_vault_count(h_v), 1 + 30, "all 30 concurrent appends persisted (no lost updates)");
    int matched = 0;
    for (int t = 0; t < 5; t++) {
        for (int i = 0; i < 6; i++) {
            char name[40];
            char body[96];
            snprintf(name, sizeof(name), "%016llx.%d.md",
                     (unsigned long long)(0xB000ull + (uint64_t)t * 1000u + (uint64_t)i), i + 1);
            int bl = snprintf(body, sizeof(body), "fictional concurrent record t=%d i=%d", t, i);
            int64_t cnt = mylifeos_vault_count(h_v);
            for (int64_t k = 0; k < cnt; k++) {
                int64_t nl = mylifeos_vault_name(h_v, (uint64_t)k, NULL, 0u);
                if (nl == (int64_t)strlen(name)) {
                    uint8_t nb[64];
                    if (mylifeos_vault_name(h_v, (uint64_t)k, nb, sizeof(nb)) == (int64_t)strlen(name) &&
                        memcmp(nb, name, strlen(name)) == 0) {
                        int64_t dl2 = mylifeos_vault_data(h_v, (uint64_t)k, NULL, 0u);
                        uint8_t db[128];
                        if (dl2 == bl && mylifeos_vault_data(h_v, (uint64_t)k, db, sizeof(db)) == bl &&
                            memcmp(db, body, (size_t)bl) == 0) matched++;
                        break;
                    }
                }
            }
        }
    }
    check(matched == 30, "every concurrent record content verified byte-for-byte after reopen");
    mylifeos_vault_close(h_v);
    free(du8);
    free(dir_c);
}

typedef struct {
    uint8_t *rel_u8;
    size_t rel_len;
    uint8_t *data;
    size_t data_len;
} ExpItem;

static void free_exp_items(ExpItem *exps, size_t n) {
    for (size_t i = 0u; i < n; i++) {
        free(exps[i].rel_u8);
        if (exps[i].data) { mem_zero(exps[i].data, exps[i].data_len); free(exps[i].data); }
    }
}

static int track_fixture(int ok, const char *label) {
    check(ok, label);
    return ok;
}

static int add_fixture_file(const wchar_t *src_root_w, const char *rel_u8, const uint8_t *data, size_t data_len,
                            ExpItem *exps, size_t *n_exp, size_t max_exp) {
    if (*n_exp >= max_exp) return 0;
    size_t rl = strlen(rel_u8);
    uint8_t *ru8 = (uint8_t *)malloc(rl + 1u);
    uint8_t *dc = (uint8_t *)malloc(data_len ? data_len : 1u);
    if (!ru8 || !dc) { free(ru8); free(dc); return 0; }
    memcpy(ru8, rel_u8, rl + 1u);
    if (data_len > 0u) memcpy(dc, data, data_len);
    wchar_t *rw = w_from_u8((const uint8_t *)rel_u8, rl);
    if (!rw) { free(ru8); free(dc); return 0; }
    for (wchar_t *p = rw; *p; p++) if (*p == L'/') *p = L'\\';
    int ok = write_rel_w(src_root_w, rw, data, data_len);
    free(rw);
    if (!ok) { free(ru8); mem_zero(dc, data_len); free(dc); return 0; }
    exps[*n_exp].rel_u8 = ru8;
    exps[*n_exp].rel_len = rl;
    exps[*n_exp].data = dc;
    exps[*n_exp].data_len = data_len;
    (*n_exp)++;
    return 1;
}

static wchar_t *make_min_plain_src(const wchar_t *root_w, const wchar_t *name,
                                   const uint8_t *guide, size_t guide_len, int with_guide) {
    wchar_t *s = make_subdir(root_w, name);
    if (!s) return NULL;
    if (with_guide) {
        if (!write_rel_w(s, L"档案格式.md", guide, guide_len)) { remove_tree_w(s); free(s); return NULL; }
    }
    const char *md = "# 经历\n\n- 判断状态：待确认\n\n---\n虚构单条记录\n";
    if (!write_rel_w(s, L"0123456789abcdef.1.md", (const uint8_t *)md, strlen(md))) { remove_tree_w(s); free(s); return NULL; }
    return s;
}

static int dir_entry_count_w(const wchar_t *dir_w) {
    FlatStats st;
    if (!flat_stats_w(dir_w, &st)) return -1;
    return st.total_entries;
}

static void expect_migrate_fail(const wchar_t *src_w, const wchar_t *root_w, const wchar_t *dst_name,
                                const uint8_t *pw, size_t pw_len, int32_t want_err, const char *label) {
    if (!src_w || !root_w) { check(0, label); return; }
    wchar_t *dst_w = make_subdir(root_w, dst_name);
    if (!dst_w) { check(0, label); return; }
    size_t sl = 0u, dl = 0u;
    uint8_t *su8 = path_u8(src_w, &sl);
    uint8_t *du8 = path_u8(dst_w, &dl);
    uint8_t rbuf[64];
    memset(rbuf, 0x7A, sizeof(rbuf));
    int64_t h = (su8 && du8) ? mylifeos_vault_migrate(su8, sl, du8, dl, pw, pw_len, rbuf, 64u) : -1;
    check(h == -(int64_t)want_err, label);
    if (h > 0) mylifeos_vault_close(h);
    check(rbuf[0] == 0 && rbuf[63] == 0, "failed migrate zeroes recovery output");
    check(dir_entry_count_w(dst_w) == 0, "failed migrate wrote nothing before validation passed");
    free(su8); free(du8); free(dst_w);
}

static void test_migration(const uint8_t *guide, size_t guide_len, const wchar_t *root_w) {
    const char *pw = "迁移口令MigPass2026中文";
    size_t pw_len = strlen(pw);
    wchar_t *src_w = make_subdir(root_w, L"mig_src");
    wchar_t *dst_w = make_subdir(root_w, L"mig_dst");
    check(src_w && dst_w, "create migration source and target dirs");
    if (!src_w || !dst_w) return;

    ExpItem exps[64];
    memset(exps, 0, sizeof(exps));
    size_t n_exp = 0u;
    int fixture_ok = (src_w != NULL && dst_w != NULL);

    fixture_ok &= track_fixture(add_fixture_file(src_w, "档案格式.md", guide, guide_len, exps, &n_exp, 64), "fixture guide written");
    const char *m1 = "# 经历\n\n- 记录时间：2026-01-01T10:00:00+08:00\n\n---\n虚构经历第一版 MyLifeOS-SECRET-MARKER-不可明文落盘\r\n";
    const char *m2 = "# 经历\n\n- 记录时间：2026-02-02T10:00:00+08:00\n\n---\n虚构经历第二版修订（历史版本保留）\r\n";
    const char *m9 = "# 经历\n\n---\n跳号第九版 v9\r\n";
    const char *ma = "# 人物\n\n---\n虚构人物甲代称\r\n";
    fixture_ok &= track_fixture(add_fixture_file(src_w, "0123456789abcdef.1.md", (const uint8_t *)m1, strlen(m1), exps, &n_exp, 64), "fixture record .1");
    fixture_ok &= track_fixture(add_fixture_file(src_w, "0123456789abcdef.2.md", (const uint8_t *)m2, strlen(m2), exps, &n_exp, 64), "fixture record .2");
    fixture_ok &= track_fixture(add_fixture_file(src_w, "0123456789abcdef.9.md", (const uint8_t *)m9, strlen(m9), exps, &n_exp, 64), "fixture record .9 skipped versions");
    fixture_ok &= track_fixture(add_fixture_file(src_w, "aaaaaaaaaaaaaaaa.1.md", (const uint8_t *)ma, strlen(ma), exps, &n_exp, 64), "fixture second uid record");

    uint8_t bin_png[4096 + 256];
    for (size_t i = 0; i < 4; i++) bin_png[i] = (uint8_t)(0x89 + i);
    uint32_t lcg = 123456789u;
    for (size_t i = 4u; i < sizeof(bin_png); i++) {
        lcg = lcg * 1664525u + 1013904223u;
        bin_png[i] = (uint8_t)(lcg >> 24);
    }
    for (size_t i = 0; i < 256u; i++) bin_png[4000u + i] = (uint8_t)i;
    fixture_ok &= track_fixture(add_fixture_file(src_w, "附件/说明 文本.txt", (const uint8_t *)"虚构附件文本：保持原始 UTF-8 字节，不做换行转换。\r\n", strlen("虚构附件文本：保持原始 UTF-8 字节，不做换行转换。\r\n"), exps, &n_exp, 64), "fixture chinese attachment txt");
    fixture_ok &= track_fixture(add_fixture_file(src_w, "附件/图片/样本 图.png", bin_png, sizeof(bin_png), exps, &n_exp, 64), "fixture binary attachment png with all byte values");

    size_t big_n = 65536u + 17u;
    uint8_t *big_bin = (uint8_t *)malloc(big_n);
    if (!big_bin) { check(0, "alloc big binary fixture"); fixture_ok = 0; }
    if (big_bin) {
        for (size_t i = 0; i < big_n; i++) big_bin[i] = (uint8_t)((i * 31u + (i >> 3u)) & 0xFFu);
        fixture_ok &= track_fixture(add_fixture_file(src_w, "附件/图片/深层/raw 数据.bin", big_bin, big_n, exps, &n_exp, 64), "fixture 64KiB binary attachment");
        free(big_bin);
    }
    fixture_ok &= track_fixture(add_fixture_file(src_w, "附件/.hidden", (const uint8_t *)"\x00\x01\x02hidden", 9u, exps, &n_exp, 64), "fixture .hidden attachment allowed");
    fixture_ok &= track_fixture(add_fixture_file(src_w, "附件/\xC3\x9F.txt", (const uint8_t *)"sharp-s", 7u, exps, &n_exp, 64), "fixture attachment ß.txt");
    fixture_ok &= track_fixture(add_fixture_file(src_w, "附件/ss.txt", (const uint8_t *)"double-s", 8u, exps, &n_exp, 64), "fixture attachment ss.txt alongside ß");
    fixture_ok &= track_fixture(add_fixture_file(src_w, "附件/非归一化/cafe\xCC\x81.txt", (const uint8_t *)"NFD path preserved raw", 22u, exps, &n_exp, 64), "fixture single non-NFC path allowed");

    if (!fixture_ok || n_exp != 12u) {
        check(0, "migration fixture setup failed; abort scenario and clean up without touching partial arrays");
        if (src_w) remove_tree_w(src_w);
        if (dst_w) remove_tree_w(dst_w);
        free_exp_items(exps, n_exp);
        free(src_w);
        free(dst_w);
        return;
    }
    check(n_exp == 12u, "all 12 migration fixture files created");

    uint8_t src_hash_before[32], src_hash_after[32];
    check(tree_sha256_w(src_w, src_hash_before), "source digest before migration");

    size_t sl = 0u, dl = 0u;
    uint8_t *su8 = path_u8(src_w, &sl);
    uint8_t *du8 = path_u8(dst_w, &dl);
    uint8_t rhex_m[64];
    memset(rhex_m, 0, sizeof(rhex_m));
    int64_t hm = (su8 && du8) ? mylifeos_vault_migrate(su8, sl, du8, dl, (const uint8_t *)pw, pw_len, rhex_m, 64u) : -1;
    check(hm > 0 && is_hex64_lower(rhex_m), "migrate legacy plaintext vault succeeds and returns session + R hex");
    check(tree_sha256_w(src_w, src_hash_after) && memcmp(src_hash_before, src_hash_after, 32u) == 0, "source plaintext tree byte-for-byte unchanged after migration");

    FlatStats st_dst;
    check(flat_stats_w(dst_w, &st_dst) && st_dst.enc_files == (int)n_exp &&
          st_dst.vault_mlv_files == 1 && st_dst.total_entries == (int)n_exp + 1 &&
          st_dst.tmp_files == 0 && st_dst.reparse_entries == 0, "migrated target has only vault.mlv and N .enc files");

    wchar_t *hdr_w = w_join2(dst_w, L"vault.mlv");
    uint8_t *vb = NULL;
    size_t vblen = 0u;
    check(hdr_w && read_bytes_w(hdr_w, &vb, &vblen) && vblen == 24u + 32u * n_exp + 120u, "migrated vault.mlv exact length for N");
    if (vb && vblen >= 24u) {
        check(memcmp(vb, "MLV1", 4u) == 0 && get_be32(vb + 20u) == (uint32_t)n_exp, "migrated header magic and BE32 N match source file count");
        int asc = 1;
        for (size_t i = 1u; i < n_exp; i++) {
            if (memcmp(vb + 24u + (i - 1u) * 32u, vb + 24u + i * 32u, 32u) >= 0) asc = 0;
        }
        check(asc, "H initial IDs strictly ascending unsigned bytes");
    }
    free(vb); vb = NULL;

    /* 无明文扫描：所有密文与头文件均不含秘密标记或密码字节 */
    int leak = 0;
    const uint8_t *marker = (const uint8_t *)"MyLifeOS-SECRET-MARKER";
    size_t marker_len = strlen("MyLifeOS-SECRET-MARKER");
    wchar_t *pat = w_join2(dst_w, L"*");
    if (pat) {
        WIN32_FIND_DATAW fd;
        HANDLE hFind = FindFirstFileW(pat, &fd);
        free(pat);
        if (hFind != INVALID_HANDLE_VALUE) {
            do {
                if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
                wchar_t *fp = w_join2(dst_w, fd.cFileName);
                uint8_t *fb = NULL; size_t fl = 0u;
                if (fp && read_bytes_w(fp, &fb, &fl)) {
                    if (contains_subbytes(fb, fl, marker, marker_len) ||
                        contains_subbytes(fb, fl, (const uint8_t *)pw, pw_len)) leak = 1;
                }
                free(fb); free(fp);
            } while (FindNextFileW(hFind, &fd));
            FindClose(hFind);
        }
    }
    check(!leak, "no plaintext marker or password bytes appear in any vault file on disk");

    /* 遍历会话全部条目与源原始路径+字节逐项核对 */
    check_i32(mylifeos_vault_count(hm), (int32_t)n_exp, "migrated session entry count equals source file count");
    int matched_exp = 0;
    int sorted_names = 1;
    uint8_t prev_name[512];
    size_t prev_len = 0u;
    for (int64_t idx = 0; idx < (int64_t)n_exp; idx++) {
        uint8_t nb[512];
        int64_t nl = mylifeos_vault_name(hm, (uint64_t)idx, nb, sizeof(nb));
        check(nl > 0 && nl <= (int64_t)sizeof(nb), "migrated entry name read fits");
        if (idx > 0 && nl > 0) {
            if (bytes_cmp(prev_name, prev_len, nb, (size_t)nl) >= 0) sorted_names = 0;
        }
        if (nl > 0 && nl <= (int64_t)sizeof(prev_name)) {
            memcpy(prev_name, nb, (size_t)nl);
            prev_len = (size_t)nl;
        }
        for (size_t ei = 0u; ei < n_exp; ei++) {
            if (exps[ei].rel_len == (size_t)nl && memcmp(exps[ei].rel_u8, nb, exps[ei].rel_len) == 0) {
                int64_t need = mylifeos_vault_data(hm, (uint64_t)idx, NULL, 0u);
                uint8_t *got = (uint8_t *)malloc(exps[ei].data_len ? exps[ei].data_len : 1u);
                int ok = (need == (int64_t)exps[ei].data_len && got &&
                          mylifeos_vault_data(hm, (uint64_t)idx, got, exps[ei].data_len) == (int64_t)exps[ei].data_len &&
                          (exps[ei].data_len == 0u || memcmp(got, exps[ei].data, exps[ei].data_len) == 0));
                free(got);
                if (ok) matched_exp++;
                break;
            }
        }
    }
    check(matched_exp == (int)n_exp, "every migrated record/guide/binary attachment path and raw bytes match source exactly");
    check(sorted_names, "session iteration names strictly ascending by UTF-8 bytes");

    /* 恢复通道独立重开迁移库并抽查二进制附件 */
    int64_t hm_rec = open_rec_w(dst_w, rhex_m);
    check(hm_rec > 0 && mylifeos_vault_count(hm_rec) == (int64_t)n_exp, "migrated vault unlocks via recovery key with same entry count");
    mylifeos_vault_close(hm_rec);

    /* 追加新记录不改 H 头且 reload 后可见 */
    const char *r42 = "0123456789abcdef.42.md";
    int64_t app_m = mylifeos_vault_append(hm, (const uint8_t *)r42, strlen(r42), (const uint8_t *)m9, strlen(m9));
    check_i32((int32_t)app_m, 0, "append record on migrated vault succeeds");
    check_i32(mylifeos_vault_reload(hm), 0, "reload migrated vault after append");
    check_i32(mylifeos_vault_count(hm), (int32_t)n_exp + 1, "appended record visible on reload");
    uint8_t *vb2 = NULL; size_t vl2 = 0u;
    check(hdr_w && read_bytes_w(hdr_w, &vb2, &vl2) && vblen > 0u && vl2 == 24u + 32u * n_exp + 120u, "vault.mlv size unchanged after migrated append");
    free(vb2);
    mylifeos_vault_close(hm);

    /* H 内 ID 顺序破坏 -> FORMAT */
    wchar_t *ho_w = prep_vault_copy(dst_w, root_w, L"mig_bad_h_order");
    if (ho_w) {
        wchar_t *hoh = w_join2(ho_w, L"vault.mlv");
        uint8_t *hov = NULL; size_t hovl = 0u;
        if (hoh && read_bytes_w(hoh, &hov, &hovl) && hovl >= 88u) {
            uint8_t tmp32[32];
            memcpy(tmp32, hov + 24, 32u);
            memcpy(hov + 24, hov + 56, 32u);
            memcpy(hov + 56, tmp32, 32u);
            check(write_bytes_w(hoh, hov, hovl), "swap first two H IDs");
            check(open_pw_w(ho_w, (const uint8_t *)pw, pw_len) == -(int64_t)MYLIFEOS_VAULT_ERR_FORMAT, "non-ascending H initial IDs rejected with -FORMAT");
        }
        free(hov); free(hoh); free(ho_w);
    }

    /* 迁移负例 */
    wchar_t *s_no_g = make_min_plain_src(root_w, L"src_no_guide", guide, guide_len, 0);
    expect_migrate_fail(s_no_g, root_w, L"dst_no_guide", (const uint8_t *)pw, pw_len, MYLIFEOS_VAULT_ERR_SOURCE_ITEM, "migrate missing 档案格式.md rejected");
    free(s_no_g);

    wchar_t *s_unk = make_min_plain_src(root_w, L"src_unknown_file", guide, guide_len, 1);
    if (s_unk) write_rel_w(s_unk, L"notes.txt", (const uint8_t *)"x", 1u);
    expect_migrate_fail(s_unk, root_w, L"dst_unknown_file", (const uint8_t *)pw, pw_len, MYLIFEOS_VAULT_ERR_SOURCE_ITEM, "migrate unknown root file notes.txt rejected (no silent omission)");
    free(s_unk);

    wchar_t *s_badrec = make_min_plain_src(root_w, L"src_bad_recname", guide, guide_len, 1);
    if (s_badrec) write_rel_w(s_badrec, L"BadUid.1.md", (const uint8_t *)"x", 1u);
    expect_migrate_fail(s_badrec, root_w, L"dst_bad_recname", (const uint8_t *)pw, pw_len, MYLIFEOS_VAULT_ERR_SOURCE_ITEM, "migrate malformed record filename rejected");
    free(s_badrec);

    wchar_t *s_udir = make_min_plain_src(root_w, L"src_unknown_dir", guide, guide_len, 1);
    if (s_udir) {
        wchar_t *ud = w_join2(s_udir, L"其他目录");
        if (ud) { CreateDirectoryW(ud, NULL); free(ud); }
    }
    expect_migrate_fail(s_udir, root_w, L"dst_unknown_dir", (const uint8_t *)pw, pw_len, MYLIFEOS_VAULT_ERR_SOURCE_ITEM, "migrate unknown root subdirectory rejected");
    free(s_udir);

    wchar_t *s_att_bad = make_min_plain_src(root_w, L"src_att_devname", guide, guide_len, 1);
    uint8_t att_con[32]; size_t att_con_len = 0u;
    attach_u8("CON.txt", att_con, sizeof(att_con), &att_con_len);
    if (s_att_bad) {
        wchar_t *aw = w_from_u8(att_con, att_con_len);
        if (aw) {
            for (wchar_t *p = aw; *p; p++) if (*p == L'/') *p = L'\\';
            write_rel_w(s_att_bad, aw, (const uint8_t *)"x", 1u);
            free(aw);
        }
    }
    expect_migrate_fail(s_att_bad, root_w, L"dst_att_devname", (const uint8_t *)pw, pw_len, MYLIFEOS_VAULT_ERR_SOURCE_ITEM, "migrate unsafe attachment device-name path rejected");
    free(s_att_bad);

    /* 源硬链接 */
    wchar_t *s_hl = make_min_plain_src(root_w, L"src_hardlink", guide, guide_len, 1);
    wchar_t *s_hl_file = s_hl ? w_join2(s_hl, L"0123456789abcdef.1.md") : NULL;
    wchar_t *hl_ext = w_join2(root_w, L"source_hardlink_external.md");
    check(s_hl_file && hl_ext && CreateHardLinkW(hl_ext, s_hl_file, NULL), "create external hard link to source record");
    expect_migrate_fail(s_hl, root_w, L"dst_hardlink", (const uint8_t *)pw, pw_len, MYLIFEOS_VAULT_ERR_LINK, "source hard-linked file rejected");
    check(DeleteFileW(hl_ext), "remove source external hard link");
    free(s_hl_file); free(hl_ext); free(s_hl);

    /* 源附件内 junction */
    wchar_t *s_jn = make_min_plain_src(root_w, L"src_junction", guide, guide_len, 1);
    wchar_t *s_jt = make_subdir(root_w, L"src_junc_target");
    wchar_t *s_jp = s_jn ? w_join2(s_jn, L"附件\\junc_sub") : NULL;
    if (s_jn) {
        wchar_t *att_dir = w_join2(s_jn, L"附件");
        if (att_dir) { CreateDirectoryW(att_dir, NULL); free(att_dir); }
    }
    check(s_jn && s_jt && s_jp && make_junction_w(s_jt, s_jp), "create junction inside source 附件");
    expect_migrate_fail(s_jn, root_w, L"dst_junction", (const uint8_t *)pw, pw_len, MYLIFEOS_VAULT_ERR_LINK, "junction in source attachment tree rejected");
    check(s_jp && RemoveDirectoryW(s_jp), "cleanup source junction");
    free(s_jn); free(s_jt); free(s_jp);

    /* 目标非空 */
    wchar_t *s_min1 = make_min_plain_src(root_w, L"src_for_dst_nonempty", guide, guide_len, 1);
    wchar_t *d_nonempty = make_subdir(root_w, L"dst_already_nonempty");
    wchar_t *marker_f = d_nonempty ? w_join2(d_nonempty, L"already_here.txt") : NULL;
    if (marker_f) write_bytes_w(marker_f, (const uint8_t *)"z", 1u);
    if (s_min1 && d_nonempty) {
        size_t a1 = 0u, a2 = 0u;
        uint8_t *u1 = path_u8(s_min1, &a1), *u2 = path_u8(d_nonempty, &a2);
        uint8_t r64[64];
        int64_t mh = (u1 && u2) ? mylifeos_vault_migrate(u1, a1, u2, a2, (const uint8_t *)pw, pw_len, r64, 64u) : -1;
        check(mh == -(int64_t)MYLIFEOS_VAULT_ERR_NOT_EMPTY, "migrate into non-empty target returns -NOT_EMPTY");
        free(u1); free(u2);
    } else check(0, "setup non-empty migrate target");
    free(s_min1); free(d_nonempty); free(marker_f);

    /* 路径重叠、互相包含与 junction 别名 */
    wchar_t *s_ov = make_min_plain_src(root_w, L"src_overlap_base", guide, guide_len, 1);
    if (s_ov) {
        size_t a1 = 0u; uint8_t *u1 = path_u8(s_ov, &a1);
        uint8_t r64[64];
        int64_t same_h = u1 ? mylifeos_vault_migrate(u1, a1, u1, a1, (const uint8_t *)pw, pw_len, r64, 64u) : -1;
        check(same_h == -(int64_t)MYLIFEOS_VAULT_ERR_OVERLAP, "migrate src == dst rejected with -OVERLAP");
        free(u1);

        wchar_t *sub_dst = w_join2(s_ov, L"inner_empty_dst");
        if (sub_dst && ensure_dir_w(sub_dst)) {
            size_t a2 = 0u;
            uint8_t *u2 = path_u8(sub_dst, &a2);
            size_t s_ov_len = 0u; uint8_t *s_ov_u8 = path_u8(s_ov, &s_ov_len);
            int64_t h_nest = (s_ov_u8 && u2) ? mylifeos_vault_migrate(s_ov_u8, s_ov_len, u2, a2, (const uint8_t *)pw, pw_len, r64, 64u) : -1;
            check(h_nest == -(int64_t)MYLIFEOS_VAULT_ERR_OVERLAP, "migrate dst inside src rejected with -OVERLAP before walk");
            free(s_ov_u8); free(u2);
        }
        free(sub_dst);
        /* s_ov 现在在迁移源目录内多了 inner_empty_dst，但源未被修改（OVERLAP 在扫描前返回） */
        check(dir_entry_count_w(s_ov) >= 2, "overlap reject left source entries intact");
    }

    /* src 在 dst 内（且 dst 非空但 OVERLAP 优先） */
    wchar_t *outer_d = make_subdir(root_w, L"outer_containing_src");
    wchar_t *inner_s = outer_d ? w_join2(outer_d, L"inner_src") : NULL;
    if (inner_s) {
        ensure_dir_w(inner_s);
        write_rel_w(inner_s, L"档案格式.md", guide, guide_len);
    }
    if (outer_d && inner_s) {
        size_t a1 = 0u, a2 = 0u; uint8_t *u1 = path_u8(inner_s, &a1), *u2 = path_u8(outer_d, &a2);
        uint8_t r64[64];
        int64_t h_inv = (u1 && u2) ? mylifeos_vault_migrate(u1, a1, u2, a2, (const uint8_t *)pw, pw_len, r64, 64u) : -1;
        check(h_inv == -(int64_t)MYLIFEOS_VAULT_ERR_OVERLAP, "migrate src inside dst rejected with -OVERLAP");
        free(u1); free(u2);
    }
    free(outer_d); free(inner_s);

    /* junction 父目录别名指向同一真实源目录 */
    wchar_t *real_parent = make_subdir(root_w, L"real_parent_alias");
    wchar_t *real_src = real_parent ? make_min_plain_src(real_parent, L"shared_dir", guide, guide_len, 1) : NULL;
    wchar_t *alias_parent = w_join2(root_w, L"junction_parent_alias");
    if (real_parent && make_junction_w(real_parent, alias_parent)) {
        wchar_t *alias_dst = w_join2(alias_parent, L"shared_dir");
        if (real_src && alias_dst) {
            size_t a1 = 0u, a2 = 0u; uint8_t *u1 = path_u8(real_src, &a1), *u2 = path_u8(alias_dst, &a2);
            uint8_t r64[64];
            int64_t h_al = (u1 && u2) ? mylifeos_vault_migrate(u1, a1, u2, a2, (const uint8_t *)pw, pw_len, r64, 64u) : -1;
            check(h_al == -(int64_t)MYLIFEOS_VAULT_ERR_OVERLAP, "junction-aliased src/dst alias detected via file identity/canonical path");
            free(u1); free(u2);
        }
        free(alias_dst);
        check(RemoveDirectoryW(alias_parent), "remove alias parent junction");
    } else check(0, "create alias parent junction");
    free(real_parent); free(real_src); free(alias_parent);

    /* 迁移弱密码拒绝且目标空 */
    wchar_t *s_wp = make_min_plain_src(root_w, L"src_weak_pw", guide, guide_len, 1);
    expect_migrate_fail(s_wp, root_w, L"dst_weak_pw", (const uint8_t *)"short", 5u, MYLIFEOS_VAULT_ERR_PASSWORD, "migrate weak password rejected");
    free(s_wp);

    /* 源附件 NFC / NFD 冲突拒绝 */
    wchar_t *s_nfc = make_min_plain_src(root_w, L"src_nfc_conflict", guide, guide_len, 1);
    if (s_nfc) {
        uint8_t p1[64], p2[64]; size_t l1 = 0u, l2 = 0u;
        attach_u8("\xC3\xA9.txt", p1, sizeof(p1), &l1);
        attach_u8("e\xCC\x81.txt", p2, sizeof(p2), &l2);
        wchar_t *w1 = w_from_u8(p1, l1), *w2 = w_from_u8(p2, l2);
        if (w1 && w2) {
            for (wchar_t *p = w1; *p; p++) if (*p == L'/') *p = L'\\';
            for (wchar_t *p = w2; *p; p++) if (*p == L'/') *p = L'\\';
            int ok1 = write_rel_w(s_nfc, w1, (const uint8_t *)"nfd1", 4u);
            int ok2 = write_rel_w(s_nfc, w2, (const uint8_t *)"nfd2", 4u);
            check(ok1 && ok2, "NTFS holds both NFC and NFD attachment names");
        }
        free(w1); free(w2);
    }
    expect_migrate_fail(s_nfc, root_w, L"dst_nfc_conflict", (const uint8_t *)pw, pw_len, MYLIFEOS_VAULT_ERR_DUPLICATE, "migrate NFC/NFD conflicting attachment names rejected");
    free(s_nfc);

    free_exp_items(exps, n_exp);
    free(su8); free(du8); free(src_w); free(dst_w); free(hdr_w);
}

static void test_fixture_root_safety(const wchar_t *root_w) {
    check(root_w != NULL, "fixture scope test root non-NULL");
    if (!root_w) return;
    size_t root_len = 0u;
    wchar_t *root_norm = full_path_normalized_w(root_w, &root_len);
    check(root_norm != NULL, "fixture scope root normalizes");
    wchar_t *inside_file = w_join2(root_w, L"scope_ok_a\\scope_ok_b\\fixture.txt");
    check(inside_file && ensure_parent_dirs_w(root_w, inside_file) == 1, "parent dirs created strictly inside known test root");
    wchar_t *inside_dir = w_join2(root_w, L"scope_ok_a\\scope_ok_b");
    check(inside_dir && ensure_dir_w(inside_dir), "inside parent directory exists as regular dir");
    free(inside_dir);

    wchar_t *escape_rel = w_join2(root_w, L"..\\escape_sibling_must_not_exist\\f.txt");
    check(escape_rel && ensure_parent_dirs_w(root_w, escape_rel) == 0, ".. escape above known test root rejected");
    wchar_t *escape_dir = w_join2(root_w, L"..\\escape_sibling_must_not_exist");
    check(escape_dir && GetFileAttributesW(escape_dir) == INVALID_FILE_ATTRIBUTES, "no directory created outside test root via ..");
    free(escape_dir);

    const wchar_t *outside_abs = L"C:\\vault_scope_outside_probe_must_not_exist\\a\\b.txt";
    check(GetFileAttributesW(L"C:\\vault_scope_outside_probe_must_not_exist") == INVALID_FILE_ATTRIBUTES, "precondition: outside probe path absent");
    check(ensure_parent_dirs_w(root_w, outside_abs) == 0, "absolute path outside test root rejected without touching drive root");
    check(GetFileAttributesW(L"C:\\vault_scope_outside_probe_must_not_exist") == INVALID_FILE_ATTRIBUTES, "outside drive path not created");

    check(ensure_parent_dirs_w(NULL, inside_file) == 0, "NULL root rejected");
    check(ensure_parent_dirs_w(root_w, NULL) == 0, "NULL file rejected");
    size_t tl = 99u;
    check(path_u8(NULL, &tl) == NULL && tl == 0u, "path_u8(NULL) safely returns NULL without dereference");
    free(escape_rel);
    free(inside_file);
    free(root_norm);
}

static void test_argon2_kat(void) {
    uint8_t pwd[32], salt[16], sec[8], ad[12], out_tag[32];
    memset(pwd, 0x01, sizeof(pwd));
    memset(salt, 0x02, sizeof(salt));
    memset(sec, 0x03, sizeof(sec));
    memset(ad, 0x04, sizeof(ad));
    memset(out_tag, 0, sizeof(out_tag));
    argon2_context ctx;
    memset(&ctx, 0, sizeof(ctx));
    ctx.out = out_tag; ctx.outlen = 32u;
    ctx.pwd = pwd; ctx.pwdlen = 32u;
    ctx.salt = salt; ctx.saltlen = 16u;
    ctx.secret = sec; ctx.secretlen = 8u;
    ctx.ad = ad; ctx.adlen = 12u;
    ctx.t_cost = 3u; ctx.m_cost = 32u; ctx.lanes = 4u; ctx.threads = 4u;
    ctx.version = ARGON2_VERSION_13;
    ctx.flags = ARGON2_DEFAULT_FLAGS;
    int rc = argon2_ctx(&ctx, Argon2_id);
    static const uint8_t want_kat[32] = {
        0x0d, 0x64, 0x0d, 0xf5, 0x8d, 0x78, 0x76, 0x6c,
        0x08, 0xc0, 0x37, 0xa3, 0x4a, 0x8b, 0x53, 0xc9,
        0xd0, 0x1e, 0xf0, 0x45, 0x2d, 0x75, 0xb6, 0x5e,
        0xb5, 0x25, 0x20, 0xe9, 0x6b, 0x01, 0xe6, 0x59
    };
    check(rc == ARGON2_OK && memcmp(out_tag, want_kat, 32u) == 0, "official Argon2id v19 KAT vector matches pinned kats/argon2id");
}

static int fixture_main(const wchar_t *base_dir_w, const uint8_t *guide, size_t guide_len) {
    char pw_buf[2048];
    if (!fgets(pw_buf, (int)sizeof(pw_buf), stdin)) {
        fprintf(stderr, "fixture: missing password on stdin\n");
        return 2;
    }
    size_t pl = strlen(pw_buf);
    while (pl > 0u && (pw_buf[pl - 1u] == '\n' || pw_buf[pl - 1u] == '\r')) pw_buf[--pl] = '\0';
    if (pl == 0u || pl > MYLIFEOS_VAULT_PASSWORD_MAX_BYTES) {
        fprintf(stderr, "fixture: invalid password length\n");
        return 3;
    }
    const uint8_t *pw = (const uint8_t *)pw_buf;
    wchar_t *plain = w_join2(base_dir_w, L"plain_src");
    wchar_t *vault_m = w_join2(base_dir_w, L"vault_mig");
    wchar_t *vault_n = w_join2(base_dir_w, L"vault_new");
    int64_t hm = -1, hn = -1;
    int step = 1;
    uint8_t r1[64], r2[64];

    if (!plain || !vault_m || !vault_n || !ensure_dir_w(plain) || !ensure_dir_w(vault_m) || !ensure_dir_w(vault_n)) {
        goto done;
    }
    step = 2;
    if (!write_rel_w(plain, L"档案格式.md", guide, guide_len)) goto done;
    const char *rec1 = "# 经历\n\n---\n独立工具验收虚构正文 A（含中文）\r\n";
    const char *rec3 = "# 经历\n\n---\n独立工具验收虚构历史第三版 C\n";
    const char *reca = "# 项目\n\n---\n独立工具验收虚构项目甲\n";
    if (!write_rel_w(plain, L"0123456789abcdef.1.md", (const uint8_t *)rec1, strlen(rec1)) ||
        !write_rel_w(plain, L"0123456789abcdef.3.md", (const uint8_t *)rec3, strlen(rec3)) ||
        !write_rel_w(plain, L"aaaaaaaaaaaaaaaa.1.md", (const uint8_t *)reca, strlen(reca))) goto done;

    uint8_t att_bin[9000];
    for (size_t i = 0; i < sizeof(att_bin); i++) att_bin[i] = (uint8_t)((i * 73u + 19u) & 0xFFu);
    if (!write_rel_w(plain, L"附件/文本 验收.txt", (const uint8_t *)"虚构附件验收文本 UTF-8\n", strlen("虚构附件验收文本 UTF-8\n")) ||
        !write_rel_w(plain, L"附件/嵌套/二进制 数据.bin", att_bin, sizeof(att_bin))) goto done;

    step = 3;
    size_t pdl = 0u, mdl = 0u, ndl = 0u;
    uint8_t *pdu8 = path_u8(plain, &pdl);
    uint8_t *mdu8 = path_u8(vault_m, &mdl);
    uint8_t *ndu8 = path_u8(vault_n, &ndl);
    if (!pdu8 || !mdu8 || !ndu8) { free(pdu8); free(mdu8); free(ndu8); goto done; }

    step = 4;
    hm = mylifeos_vault_migrate(pdu8, pdl, mdu8, mdl, pw, pl, r1, 64u);
    free(pdu8); free(mdu8);
    if (hm <= 0 || !is_hex64_lower(r1)) goto done;
    mylifeos_vault_close(hm);
    hm = -1;

    step = 5;
    hn = mylifeos_vault_create(ndu8, ndl, pw, pl, guide, guide_len, r2, 64u);
    if (hn <= 0 || !is_hex64_lower(r2)) goto done;
    step = 6;
    if (mylifeos_vault_append(hn, (const uint8_t *)"0123456789abcdef.1.md", 21u, (const uint8_t *)rec1, strlen(rec1)) != 0) goto done;
    if (mylifeos_vault_append(hn, (const uint8_t *)"bbbbbbbbbbbbbbbb.7.md", 21u, (const uint8_t *)rec3, strlen(rec3)) != 0) goto done;
    mylifeos_vault_close(hn);
    hn = -1;
    free(ndu8);

    /* stdout 仅输出两行恢复密钥 hex，由调用脚本在内存中接收，绝不写文件或参数。 */
    printf("%.*s\n%.*s\n", 64, (const char *)r1, 64, (const char *)r2);
    fflush(stdout);
    mem_zero(r1, sizeof(r1));
    mem_zero(r2, sizeof(r2));
    mem_zero(pw_buf, sizeof(pw_buf));
    free(plain); free(vault_m); free(vault_n);
    return 0;

done:
    if (hm > 0) mylifeos_vault_close(hm);
    if (hn > 0) mylifeos_vault_close(hn);
    fprintf(stderr, "fixture creation failed (step=%d hm=%lld hn=%lld pl=%zu)\n", step, (long long)hm, (long long)hn, pl);
    free(plain); free(vault_m); free(vault_n);
    mem_zero(pw_buf, sizeof(pw_buf));
    return 5;
}

typedef struct {
    const uint8_t *p;
    size_t pl;
    const uint8_t *d;
    size_t dl;
} VecSlice;

static int verify_session_manifest(int64_t h, const VecSlice *exps, size_t n_exp) {
    if (mylifeos_vault_count(h) != (int64_t)n_exp) return 0;
    uint8_t *seen = (uint8_t *)calloc(n_exp ? n_exp : 1u, 1u);
    uint8_t nb[4100];
    if (!seen) return 0;
    int ok = 1;
    for (int64_t k = 0; ok && k < (int64_t)n_exp; k++) {
        int64_t nl = mylifeos_vault_name(h, (uint64_t)k, nb, sizeof(nb));
        if (nl <= 0 || nl > (int64_t)sizeof(nb)) { ok = 0; break; }
        int found = -1;
        for (size_t j = 0u; j < n_exp; j++) {
            if (!seen[j] && exps[j].pl == (size_t)nl && memcmp(exps[j].p, nb, (size_t)nl) == 0) {
                found = (int)j;
                break;
            }
        }
        if (found < 0) { ok = 0; break; }
        seen[found] = 1;
        size_t dl = exps[found].dl;
        uint8_t *got = (uint8_t *)malloc(dl ? dl : 1u);
        if (!got) { ok = 0; break; }
        int64_t need = mylifeos_vault_data(h, (uint64_t)k, NULL, 0u);
        int64_t rd = mylifeos_vault_data(h, (uint64_t)k, got, dl);
        if (need != (int64_t)dl || rd != (int64_t)dl || (dl > 0u && memcmp(got, exps[found].d, dl) != 0)) ok = 0;
        mem_zero(got, dl);
        free(got);
    }
    free(seen);
    return ok;
}

static int verify_vault_mode(const wchar_t *vault_w, const wchar_t *manifest_w) {
    char l1[4096] = { 0 }, l2[128] = { 0 };
    if (!fgets(l1, (int)sizeof(l1), stdin) || !fgets(l2, (int)sizeof(l2), stdin)) return 2;
    size_t n1 = strlen(l1), n2 = strlen(l2);
    while (n1 > 0u && (l1[n1 - 1u] == '\n' || l1[n1 - 1u] == '\r')) l1[--n1] = '\0';
    while (n2 > 0u && (l2[n2 - 1u] == '\n' || l2[n2 - 1u] == '\r')) l2[--n2] = '\0';
    if (n1 == 0u || n1 % 2u != 0u || n1 > 2048u || n2 != 64u) return 3;
    uint8_t pw_bytes[1024];
    size_t pw_len = n1 / 2u;
    for (size_t i = 0u; i < pw_len; i++) {
        int hi = hex_nibble_lower((uint8_t)l1[2u * i]);
        int lo = hex_nibble_lower((uint8_t)l1[2u * i + 1u]);
        if (hi < 0 || lo < 0) { mem_zero(pw_bytes, sizeof(pw_bytes)); return 3; }
        pw_bytes[i] = (uint8_t)((hi << 4) | lo);
    }
    const uint8_t *rhex = (const uint8_t *)l2;

    uint8_t *mf = NULL;
    size_t mflen = 0u;
    int ok = read_bytes_w(manifest_w, &mf, &mflen);
    VecSlice *exps = (VecSlice *)calloc(1024u, sizeof(VecSlice));
    size_t n_exp = 0u;
    if (!ok || !exps) { free(mf); free(exps); mem_zero(pw_bytes, sizeof(pw_bytes)); return 4; }
    size_t off = 0u;
    while (off < mflen && n_exp < 1024u) {
        if (off + 4u > mflen) { free(mf); free(exps); mem_zero(pw_bytes, sizeof(pw_bytes)); return 4; }
        uint32_t pl = (uint32_t)mf[off] | ((uint32_t)mf[off + 1u] << 8) |
                      ((uint32_t)mf[off + 2u] << 16) | ((uint32_t)mf[off + 3u] << 24);
        off += 4u;
        if (pl == 0u || pl > MYLIFEOS_VAULT_MAX_PATH_BYTES || off + (size_t)pl + 8u > mflen) {
            free(mf); free(exps); mem_zero(pw_bytes, sizeof(pw_bytes)); return 4;
        }
        exps[n_exp].p = mf + off;
        exps[n_exp].pl = (size_t)pl;
        off += (size_t)pl;
        uint64_t dl = 0u;
        for (int b = 0; b < 8; b++) dl |= (uint64_t)mf[off + (size_t)b] << (8 * b);
        off += 8u;
        if (dl > MYLIFEOS_VAULT_MAX_OBJECT_BYTES || (size_t)dl > mflen - off) {
            free(mf); free(exps); mem_zero(pw_bytes, sizeof(pw_bytes)); return 4;
        }
        exps[n_exp].d = mf + off;
        exps[n_exp].dl = (size_t)dl;
        off += (size_t)dl;
        n_exp++;
    }
    if (off != mflen || n_exp == 0u) {
        free(mf); free(exps); mem_zero(pw_bytes, sizeof(pw_bytes)); return 4;
    }

    size_t vl = 0u;
    uint8_t *vu8 = path_u8(vault_w, &vl);
    int ok_pw_open = 0, ok_pw_man = 0, ok_rec_open = 0, ok_rec_man = 0;
    int64_t hp = vu8 ? mylifeos_vault_unlock_password(vu8, vl, pw_bytes, pw_len) : -1;
    ok_pw_open = (hp > 0);
    if (hp > 0) ok_pw_man = verify_session_manifest(hp, exps, n_exp);
    if (hp > 0) mylifeos_vault_close(hp);

    int64_t hr = vu8 ? mylifeos_vault_unlock_recovery(vu8, vl, rhex, 64u) : -1;
    ok_rec_open = (hr > 0);
    if (hr > 0) ok_rec_man = verify_session_manifest(hr, exps, n_exp);
    if (hr > 0) mylifeos_vault_close(hr);

    const char *wrong_pw = "wrong-password-for-android-vector-999";
    int64_t hw = vu8 ? mylifeos_vault_unlock_password(vu8, vl, (const uint8_t *)wrong_pw, strlen(wrong_pw)) : 0;
    int ok_wrong = (hw == -(int64_t)MYLIFEOS_VAULT_ERR_AUTH);
    if (hw > 0) mylifeos_vault_close(hw);
    int all_ok = (ok_pw_open && ok_pw_man && ok_rec_open && ok_rec_man && ok_wrong);

    free(vu8);
    mem_zero(mf, mflen);
    free(mf);
    free(exps);
    mem_zero(pw_bytes, sizeof(pw_bytes));
    mem_zero(l1, sizeof(l1));
    mem_zero(l2, sizeof(l2));
    if (all_ok) {
        printf("VECTOR_INTEROP: password=OK recovery=OK wrong_password=REJECTED objects=%zu\n", n_exp);
        fflush(stdout);
        return 0;
    }
    fprintf(stderr, "VECTOR_INTEROP FAILED (flags=%d%d%d%d%d, objects=%zu)\n",
            ok_pw_open, ok_pw_man, ok_rec_open, ok_rec_man, ok_wrong, n_exp);
    return 1;
}

int main(int argc, char **argv) {
    (void)argc; (void)argv;
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
    if (!nt_ok(BCryptOpenAlgorithmProvider(&g_sha_alg, BCRYPT_SHA256_ALGORITHM, NULL, 0))) {
        fprintf(stderr, "failed to open SHA-256 provider\n");
        return 2;
    }

    int wargc = 0;
    LPWSTR *wargv = CommandLineToArgvW(GetCommandLineW(), &wargc);

    if (wargc >= 4 && wcscmp(wargv[1], L"--fixture") == 0) {
        uint8_t *guide = NULL;
        size_t guide_len = 0u;
        int ok = read_bytes_w(wargv[3], &guide, &guide_len) && guide_len > 0u;
        int rc = ok ? fixture_main(wargv[2], guide, guide_len) : 6;
        free(guide);
        LocalFree(wargv);
        BCryptCloseAlgorithmProvider(g_sha_alg, 0);
        return rc;
    }
    if (wargc >= 4 && wcscmp(wargv[1], L"--verify-vault") == 0) {
        int rc = verify_vault_mode(wargv[2], wargv[3]);
        LocalFree(wargv);
        BCryptCloseAlgorithmProvider(g_sha_alg, 0);
        return rc;
    }
    LocalFree(wargv);

    wchar_t cwd[32768];
    DWORD cl = GetCurrentDirectoryW((DWORD)(sizeof(cwd) / sizeof(cwd[0])), cwd);
    if (cl == 0u || cl >= (DWORD)(sizeof(cwd) / sizeof(cwd[0]))) {
        fprintf(stderr, "GetCurrentDirectoryW failed\n");
        BCryptCloseAlgorithmProvider(g_sha_alg, 0);
        return 2;
    }
    wchar_t *guide_path = w_join2(cwd, L"档案格式.md");
    uint8_t *guide = NULL;
    size_t guide_len = 0u;
    if (!guide_path || !read_bytes_w(guide_path, &guide, &guide_len) || guide_len == 0u) {
        fprintf(stderr, "cannot read repo guide 档案格式.md from cwd; run from repo root\n");
        free(guide_path);
        BCryptCloseAlgorithmProvider(g_sha_alg, 0);
        return 2;
    }
    free(guide_path);

    wchar_t tmp_base[MAX_PATH];
    DWORD tb = GetTempPathW(MAX_PATH, tmp_base);
    if (tb == 0u || tb >= MAX_PATH) {
        free(guide);
        BCryptCloseAlgorithmProvider(g_sha_alg, 0);
        return 2;
    }
    uint8_t rnd[8];
    BCryptGenRandom(NULL, rnd, 8u, BCRYPT_USE_SYSTEM_PREFERRED_RNG);
    uint8_t hx[16];
    bytes_to_hex_lower(rnd, 8u, hx);
    wchar_t suffix[64];
    wcscpy(suffix, L"mylifeos-vault-selftest-");
    for (int i = 0; i < 16; i++) suffix[24 + i] = (wchar_t)hx[i];
    suffix[40] = L'\0';
    wchar_t *root_w = w_join2(tmp_base, suffix);
    if (!root_w || !CreateDirectoryW(root_w, NULL)) {
        fprintf(stderr, "failed to create selftest temp root\n");
        free(root_w); free(guide);
        BCryptCloseAlgorithmProvider(g_sha_alg, 0);
        return 2;
    }

    if (!ensure_init()) {
        free(root_w); free(guide);
        BCryptCloseAlgorithmProvider(g_sha_alg, 0);
        return 2;
    }
    for (int pass = 0; pass < 2; pass++) {
        wchar_t pname[32];
        swprintf(pname, 32, L"pass_%d", pass);
        wchar_t *pw_root = w_join2(root_w, pname);
        if (!pw_root || !ensure_dir_w(pw_root)) {
            free(pw_root); free(root_w); free(guide);
            BCryptCloseAlgorithmProvider(g_sha_alg, 0);
            return 2;
        }
        DWORD hb = 0u, ha = 0u;
        if (pass == 1) GetProcessHandleCount(GetCurrentProcess(), &hb);
        test_fixture_root_safety(pw_root);
        test_argon2_kat();
        test_unicode_and_paths();
        test_lifecycle(guide, guide_len, pw_root);
        test_tamper_and_layout(guide, guide_len, pw_root);
        test_concurrency(guide, guide_len, pw_root);
        test_migration(guide, guide_len, pw_root);
        if (pass == 1) {
            GetProcessHandleCount(GetCurrentProcess(), &ha);
            check(ha <= hb, "steady-state second pass grows zero Win32 handles");
        }
        free(pw_root);
    }

    int open_slots = 0;
    EnterCriticalSection(&g_table_lock);
    for (size_t i = 0u; i < MLV_SESSION_SLOTS; i++) if (g_slots[i].used) open_slots++;
    LeaveCriticalSection(&g_table_lock);
    check(open_slots == 0, "all test sessions closed (zero open session slots remaining)");

    remove_tree_w(root_w);
    check(GetFileAttributesW(root_w) == INVALID_FILE_ATTRIBUTES, "selftest temp root cleaned up (no leftover plaintext or ciphertext fixtures)");

    printf("SELFTEST SUMMARY: checks=%d failures=%d\n", g_checks, g_failures);
    free(root_w);
    free(guide);
    BCryptCloseAlgorithmProvider(g_sha_alg, 0);
    return g_failures == 0 ? 0 : 1;
}
