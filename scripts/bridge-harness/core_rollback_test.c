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

static char g_save_path[2048] = "";
static char g_last_suggest[512] = "";
static int g_save_mode = 0;

int64_t mylifeos_host_save_file(const uint8_t *suggest, size_t suggest_len, uint8_t *out, size_t out_len) {
    if (suggest && suggest_len > 0u && suggest_len < sizeof(g_last_suggest)) {
        memcpy(g_last_suggest, suggest, suggest_len);
        g_last_suggest[suggest_len] = 0;
    } else {
        g_last_suggest[0] = 0;
    }
    if (g_save_mode <= 0) return (int64_t)g_save_mode;
    size_t n = strlen(g_save_path);
    if (n == 0u || n > out_len) return -2;
    memcpy(out, g_save_path, n);
    return (int64_t)n;
}

static char g_choose_src[2048] = "";
static char g_choose_dst[2048] = "";
static char g_password_in[2048] = "";
static char g_recovery_in[256] = "";
static int g_unlock_mode = 1;
static int g_pw_prompt_calls = 0;
static int g_show_recovery_calls = 0;
static int g_warn_calls = 0;
static int g_pw_cancel = 0;
static int g_unlock_cancel = 0;
static int g_save_recovery_ok = 1;
static int g_warn_ok = 1;
static char g_last_recovery_hex[65] = "";
static char g_last_warn_message[8192] = "";
static wchar_t g_guide_src_w[2048] = L"";

__declspec(dllexport) int64_t mylifeos_host_choose_dir(const uint8_t *title, size_t title_len, uint8_t *out, size_t out_len) {
    char t[512];
    size_t tn = title_len < sizeof(t) - 1u ? title_len : sizeof(t) - 1u;
    if (title && tn) memcpy(t, title, tn);
    t[tn] = '\0';
    const char *path = strstr(t, "源目录") ? g_choose_src : g_choose_dst;
    size_t n = strlen(path);
    if (n == 0u) return 0;
    if (n > out_len) return -2;
    memcpy(out, path, n);
    return (int64_t)n;
}

__declspec(dllexport) int64_t mylifeos_host_password_prompt(const uint8_t *title, size_t title_len, const uint8_t *message, size_t message_len, uint8_t *out, size_t out_len) {
    (void)title; (void)title_len; (void)message; (void)message_len;
    g_pw_prompt_calls++;
    if (g_pw_cancel) return 0;
    size_t n = strlen(g_password_in);
    if (n > out_len) return -1;
    if (n) memcpy(out, g_password_in, n);
    return (int64_t)n;
}

__declspec(dllexport) int64_t mylifeos_host_unlock_prompt(const uint8_t *title, size_t title_len, const uint8_t *message, size_t message_len, int32_t *mode, uint8_t *out, size_t out_len) {
    (void)title; (void)title_len; (void)message; (void)message_len;
    if (g_unlock_cancel || !mode) return 0;
    *mode = g_unlock_mode;
    const char *src = g_unlock_mode == 2 ? g_recovery_in : g_password_in;
    size_t n = strlen(src);
    if (n > out_len) return -1;
    if (n) memcpy(out, src, n);
    return (int64_t)n;
}

__declspec(dllexport) int32_t mylifeos_host_show_recovery(const uint8_t *recovery, size_t recovery_len) {
    g_show_recovery_calls++;
    if (recovery && recovery_len == 64u) {
        memcpy(g_last_recovery_hex, recovery, 64u);
        g_last_recovery_hex[64] = '\0';
    }
    return g_save_recovery_ok ? 1 : 0;
}

__declspec(dllexport) int32_t mylifeos_host_confirm_warning(const uint8_t *title, size_t title_len, const uint8_t *message, size_t message_len) {
    (void)title; (void)title_len;
    g_warn_calls++;
    size_t n = message_len < sizeof(g_last_warn_message) - 1u ? message_len : sizeof(g_last_warn_message) - 1u;
    if (message && n) memcpy(g_last_warn_message, message, n);
    g_last_warn_message[n] = '\0';
    return g_warn_ok ? 1 : 0;
}

static void seed_plain_guide_w(const wchar_t *dir) {
    wchar_t dst[2400];
    _snwprintf(dst, 2400, L"%ls\\%ls", dir, L"档案格式.md");
    CopyFileW(g_guide_src_w, dst, FALSE);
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

static int extract_selected_key(char *out, size_t cap) {
    const char *needle = "\"selected\":\"";
    char *p = g_last ? strstr(g_last, needle) : NULL;
    if (!p) return 0;
    p += strlen(needle);
    char *end = strchr(p, '"');
    if (!end || (size_t)(end - p) >= cap) return 0;
    size_t n = (size_t)(end - p);
    memcpy(out, p, n);
    out[n] = '\0';
    return n > 0;
}

static int json_escape(const char *src, char *dst, size_t cap) {
    size_t w = 0u;
    for (const char *p = src; *p; p++) {
        unsigned char c = (unsigned char)*p;
        const char *rep = NULL;
        char tmp[3] = {'\\', (char)c, '\0'};
        if (c == '\\' || c == '"') rep = tmp;
        else if (c == '\n') rep = "\\n";
        else if (c == '\r') rep = "\\r";
        else if (c < 0x20u) return 0;
        if (rep) {
            size_t rl = strlen(rep);
            if (w + rl >= cap) return 0;
            memcpy(dst + w, rep, rl);
            w += rl;
        } else {
            if (w + 1u >= cap) return 0;
            dst[w++] = (char)c;
        }
    }
    dst[w] = '\0';
    return 1;
}

static int send_save_custom(handle_request_fn fn, const char *id, const char *kind, const char *body, const char *links_json, const char *prev_key, const char *app_utf8, uint64_t *state) {
    char ekind[64], ebody[16384], links_buf[4096];
    if (!json_escape(kind, ekind, sizeof(ekind)) || !json_escape(body, ebody, sizeof(ebody))) return -1;
    strncpy(links_buf, links_json ? links_json : "[]", sizeof(links_buf) - 1u);
    links_buf[sizeof(links_buf) - 1u] = '\0';
    char prev[96];
    if (prev_key) snprintf(prev, sizeof(prev), "\"%s\"", prev_key);
    else snprintf(prev, sizeof(prev), "null");
    size_t need = strlen(id) + strlen(ekind) + strlen(ebody) + strlen(links_buf) + strlen(prev) + 256u;
    char *req = (char *)malloc(need);
    if (!req) return -1;
    snprintf(req, need, "{\"id\":\"%s\",\"method\":\"save\",\"params\":{\"values\":{\"kind\":\"%s\",\"when\":\"\",\"state\":\"\",\"body\":\"%s\",\"links\":%s},\"previous\":%s}}",
        id, ekind, ebody, links_buf, prev);
    int32_t rc = call_req(fn, req, strlen(req), app_utf8, state);
    free(req);
    return rc;
}

static int achievement_bridge_flow(handle_request_fn fn, const wchar_t *dir_ach, const char *app_utf8, uint64_t *state, int *subchecks, int *file_delta_after_reject) {
    CreateDirectoryW(dir_ach, NULL);
    seed_plain_guide_w(dir_ach);
    char ach_utf8[2048];
    wide_to_utf8(dir_ach, ach_utf8, sizeof(ach_utf8));
    strncpy(g_choose_path, ach_utf8, sizeof(g_choose_path) - 1u);
    g_respond_rc = 0;
    const char *c0 = "{\"id\":\"ach-c0\",\"method\":\"choose\",\"params\":{}}";
    int c_ok = (call_req(fn, c0, strlen(c0), app_utf8, state) == 0 && g_last && strstr(g_last, "\"ok\":true") && strstr(g_last, "\"achievements\":[]"));

    const char *priv_body = "私人童年回忆与第三人林某某的秘密标记ZUOWEN100";
    int priv_ok = (send_save_custom(fn, "ach-priv", "经历", priv_body, "[]", NULL, app_utf8, state) == 0 && g_last && strstr(g_last, "\"ok\":true"));

    const char *src1 = "我和同事甲整理了交付问题，写了清单，后来两组采用了我的清单。";
    int e1_ok = (send_save_custom(fn, "ach-e1", "经历", src1, "[]", NULL, app_utf8, state) == 0 && g_last && strstr(g_last, "\"ok\":true"));
    char e1_key[64] = "", e2_key[64] = "", a1_key[64] = "";
    int k1_ok = extract_selected_key(e1_key, sizeof(e1_key));

    char links1[128];
    snprintf(links1, sizeof(links1), "[\"%s\"]", e1_key);
    const char *abody1 = "【MyLifeOS 成果整理 v1】\n- 个人行动：编写交付检查清单\n- 结果：两组采用了清单\n- 量化依据：\n- 能力判断：";
    int a1_ok = (send_save_custom(fn, "ach-a1", "项目", abody1, links1, NULL, app_utf8, state) == 0 && g_last && strstr(g_last, "\"ok\":true"));
    int ka1_ok = extract_selected_key(a1_key, sizeof(a1_key));
    int a1_draft_ok = (g_last && strstr(g_last, "\"draft\":\"编写交付检查清单；两组采用了清单\"") && strstr(g_last, "\"status\":\"已核对\"") && strstr(g_last, "\"ready\":true"));

    int e2_ok = (send_save_custom(fn, "ach-e2", "经历", "我写了清单，后来只有一组试用过。", "[]", e1_key, app_utf8, state) == 0 && g_last && strstr(g_last, "\"ok\":true"));
    int k2_ok = extract_selected_key(e2_key, sizeof(e2_key));

    int stale_ok = 0;
    if (g_last && strstr(g_last, "\"ok\":true")) {
        char pat_links[160], pat_lk[160];
        snprintf(pat_links, sizeof(pat_links), "\"links\":[\"%s\"]", e1_key);
        snprintf(pat_lk, sizeof(pat_lk), "\"latest_key\":\"%s\"", e2_key);
        stale_ok = (strstr(g_last, "\"achievements\":[{") != NULL
            && strstr(g_last, "\"status\":\"待复核\"") != NULL
            && strstr(g_last, pat_links) != NULL
            && strstr(g_last, pat_lk) != NULL);
    }

    wchar_t pat1[2200];
    _snwprintf(pat1, 2200, L"%ls\\*.md", dir_ach);
    WIN32_FIND_DATAW fd;
    int files_before = 0;
    HANDLE h = FindFirstFileW(pat1, &fd);
    if (h != INVALID_HANDLE_VALUE) {
        do { if (wcscmp(fd.cFileName, L"档案格式.md") != 0) files_before++; } while (FindNextFileW(h, &fd));
        FindClose(h);
    }
    int reject_ok = (send_save_custom(fn, "ach-bad", "项目", "【MyLifeOS 成果整理 v1】\n- 个人行动：坏格式", links1, NULL, app_utf8, state) == 0
        && g_last && strstr(g_last, "\"ok\":false") && strstr(g_last, "成果整理格式无效"));
    int files_after = 0;
    h = FindFirstFileW(pat1, &fd);
    if (h != INVALID_HANDLE_VALUE) {
        do { if (wcscmp(fd.cFileName, L"档案格式.md") != 0) files_after++; } while (FindNextFileW(h, &fd));
        FindClose(h);
    }
    *file_delta_after_reject = files_after - files_before;

    char links2[128];
    snprintf(links2, sizeof(links2), "[\"%s\"]", e2_key);
    const char *abody2 = "【MyLifeOS 成果整理 v1】\n- 个人行动：编写交付检查清单\n- 结果：一组试用过清单\n- 量化依据：\n- 能力判断：";
    int re_ok = (send_save_custom(fn, "ach-a2", "项目", abody2, links2, a1_key, app_utf8, state) == 0
        && g_last && strstr(g_last, "\"ok\":true") && strstr(g_last, "\"status\":\"已核对\"") && strstr(g_last, "\"ready\":true"));

    subchecks[0] = c_ok; subchecks[1] = priv_ok; subchecks[2] = e1_ok && k1_ok;
    subchecks[3] = a1_ok && ka1_ok && a1_draft_ok; subchecks[4] = e2_ok && k2_ok;
    subchecks[5] = stale_ok; subchecks[6] = reject_ok; subchecks[7] = re_ok;
    return c_ok && priv_ok && e1_ok && k1_ok && a1_ok && ka1_ok && a1_draft_ok && e2_ok && k2_ok && stale_ok && reject_ok && re_ok && (files_after == files_before);
}

static int hex4(const char *s, unsigned *out) {
    unsigned v = 0;
    for (int i = 0; i < 4; i++) {
        char c = s[i];
        unsigned d;
        if (c >= '0' && c <= '9') d = (unsigned)(c - '0');
        else if (c >= 'a' && c <= 'f') d = (unsigned)(c - 'a' + 10u);
        else if (c >= 'A' && c <= 'F') d = (unsigned)(c - 'A' + 10u);
        else return 0;
        v = v * 16u + d;
    }
    *out = v;
    return 1;
}

static int utf8_push_cp(char *out, size_t cap, size_t *w, unsigned cp) {
    unsigned char b[4];
    int n = 0;
    if (cp < 0x80u) { b[n++] = (unsigned char)cp; }
    else if (cp < 0x800u) {
        b[n++] = (unsigned char)(0xC0u | (cp >> 6));
        b[n++] = (unsigned char)(0x80u | (cp & 0x3Fu));
    } else if (cp < 0x10000u) {
        b[n++] = (unsigned char)(0xE0u | (cp >> 12));
        b[n++] = (unsigned char)(0x80u | ((cp >> 6) & 0x3Fu));
        b[n++] = (unsigned char)(0x80u | (cp & 0x3Fu));
    } else {
        b[n++] = (unsigned char)(0xF0u | (cp >> 18));
        b[n++] = (unsigned char)(0x80u | ((cp >> 12) & 0x3Fu));
        b[n++] = (unsigned char)(0x80u | ((cp >> 6) & 0x3Fu));
        b[n++] = (unsigned char)(0x80u | (cp & 0x3Fu));
    }
    if (*w + (size_t)n >= cap) return 0;
    for (int i = 0; i < n; i++) out[(*w)++] = (char)b[i];
    return 1;
}

static int extract_json_str(const char *src, const char *field, char *out, size_t cap) {
    if (!src) return 0;
    const char *p = strstr(src, field);
    if (!p) return 0;
    p += strlen(field);
    while (*p == ' ') p++;
    if (*p != '"') return 0;
    p++;
    size_t w = 0;
    while (*p && *p != '"') {
        unsigned char c = (unsigned char)*p;
        if (c != '\\') {
            if (w + 1 >= cap) return 0;
            out[w++] = (char)c;
            p++;
            continue;
        }
        p++;
        char esc = *p++;
        if (esc == 'n') c = '\n';
        else if (esc == 'r') c = '\r';
        else if (esc == 't') c = '\t';
        else if (esc == 'b') c = '\b';
        else if (esc == 'f') c = '\f';
        else if (esc == 'u') {
            unsigned cp = 0;
            if (!hex4(p, &cp)) return 0;
            p += 4;
            if (!utf8_push_cp(out, cap, &w, cp)) return 0;
            continue;
        } else c = (unsigned char)esc;
        if (w + 1 >= cap) return 0;
        out[w++] = (char)c;
    }
    if (*p != '"') return 0;
    out[w] = '\0';
    return 1;
}

static long read_file_bytes(const wchar_t *path, char *buf, size_t cap) {
    if (cap == 0u) return -2;
    HANDLE h = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
    if (h == INVALID_HANDLE_VALUE) return -1;
    DWORD sz = 0;
    BOOL ok = ReadFile(h, buf, (DWORD)(cap - 1u), &sz, NULL);
    CloseHandle(h);
    if (!ok) return -2;
    buf[sz] = '\0';
    return (long)sz;
}

static int file_absent_w(const wchar_t *path) {
    return GetFileAttributesW(path) == INVALID_FILE_ATTRIBUTES;
}

static int call_method_json(handle_request_fn fn, const char *id, const char *method, const char *params_json, const char *app_utf8, uint64_t *state) {
    size_t need = strlen(id) + strlen(method) + strlen(params_json) + 64u;
    char *req = (char *)malloc(need);
    if (!req) return -1;
    snprintf(req, need, "{\"id\":\"%s\",\"method\":\"%s\",\"params\":%s}", id, method, params_json);
    int32_t rc = call_req(fn, req, strlen(req), app_utf8, state);
    free(req);
    return rc;
}
static int resume_bridge_flow(handle_request_fn fn, const wchar_t *base, const wchar_t *app_dir, const char *app_utf8, uint64_t *state, int *sub) {
    wchar_t dir_r[2048], dir_e[2048];
    _snwprintf(dir_r, 2048, L"%ls\\dataResume", base);
    _snwprintf(dir_e, 2048, L"%ls\\dataExport", base);
    CreateDirectoryW(dir_r, NULL);
    seed_plain_guide_w(dir_r);
    CreateDirectoryW(dir_e, NULL);
    char dir_r_utf8[2048], dir_e_utf8[2048], target_utf8[2400];
    wide_to_utf8(dir_r, dir_r_utf8, sizeof(dir_r_utf8));
    wide_to_utf8(dir_e, dir_e_utf8, sizeof(dir_e_utf8));

    strncpy(g_choose_path, dir_r_utf8, sizeof(g_choose_path) - 1u);
    g_choose_path[sizeof(g_choose_path) - 1u] = '\0';
    g_save_mode = 0;
    g_save_path[0] = '\0';

    sub[0] = (call_method_json(fn, "rs-c0", "choose", "{}", app_utf8, state) == 0 && g_last && strstr(g_last, "\"ok\":true")) ? 1 : 0;

    send_save_custom(fn, "rs-person", "人物", "林晓华", "[]", NULL, app_utf8, state);
    char person_key[64] = "";
    extract_selected_key(person_key, sizeof(person_key));
    char exp_links[128];
    snprintf(exp_links, sizeof(exp_links), "[\"%s\"]", person_key);
    send_save_custom(fn, "rs-exp", "经历", "我编写交付清单，两组采用。SECRET_RAW_C_原文隐私", exp_links, NULL, app_utf8, state);
    char exp_key[64] = "";
    extract_selected_key(exp_key, sizeof(exp_key));
    char links_exp[128];
    snprintf(links_exp, sizeof(links_exp), "[\"%s\"]", exp_key);
    send_save_custom(fn, "rs-ach", "项目", "【MyLifeOS 成果整理 v1】\n- 个人行动：编写交付清单\n- 结果：两组采用\n- 量化依据：\n- 能力判断：", links_exp, NULL, app_utf8, state);
    char ach_key[64] = "";
    extract_selected_key(ach_key, sizeof(ach_key));
    send_save_custom(fn, "rs-jd", "求职", "【MyLifeOS 岗位JD v1】\n- 岗位名称：流程专员\n- 要求：推动清单落地", "[]", NULL, app_utf8, state);
    char jd_key[64] = "";
    extract_selected_key(jd_key, sizeof(jd_key));
    sub[1] = (person_key[0] && exp_key[0] && ach_key[0] && jd_key[0]) ? 1 : 0;

    char rbody[2048];
    snprintf(rbody, sizeof(rbody),
        "【MyLifeOS 简历草稿 v1】\n- 简历标题：个人简历\n- 目标岗位：流程专员\n- 来源岗位：%s\n"
        "- 要求：推动清单落地\n- 条目：编写交付清单，两组采用\n- 备注：NOTE_C_私人备注\n- 核对：已核对\n- 依据：%s %s",
        jd_key, ach_key, exp_key);
    char rlinks[256];
    snprintf(rlinks, sizeof(rlinks), "[\"%s\",\"%s\"]", ach_key, exp_key);
    int rsave_ok = (send_save_custom(fn, "rs-draft", "求职", rbody, rlinks, NULL, app_utf8, state) == 0 && g_last && strstr(g_last, "\"ok\":true"));
    sub[2] = rsave_ok ? 1 : 0;

    char *draft_obj = (char *)malloc(32768);
    char *prev_params = (char *)malloc(33200);
    char *eparams = (char *)malloc(196608);
    char *exp_esc = (char *)malloc(131072);
    if (!draft_obj || !prev_params || !eparams || !exp_esc) {
        free(draft_obj); free(prev_params); free(eparams); free(exp_esc);
        for (int i = 3; i < 10; i++) sub[i] = 0;
        return 0;
    }
    snprintf(draft_obj, 32768,
        "{\"title\":\"个人简历\",\"target_title\":\"林晓华内部目标岗\",\"source_key\":\"%s\",\"items\":["
        "{\"requirement\":\"推动清单落地\",\"text\":\"编写交付清单，两组采用\",\"note\":\"NOTE_C_私人备注\",\"confirmed\":true,\"links\":[\"%s\",\"%s\"]},"
        "{\"requirement\":\"提效\",\"text\":\"效率提升99%%\",\"note\":\"BAD_ITEM_NOTE\",\"confirmed\":false,\"links\":[\"%s\"]}"
        "]}", jd_key, ach_key, exp_key, exp_key);
    snprintf(prev_params, 33200, "{\"draft\":%s}", draft_obj);

    char export_text[32768] = "";
    call_method_json(fn, "rs-prev", "resume_preview", prev_params, app_utf8, state);
    int extracted = g_last && strstr(g_last, "\"ok\":true") && extract_json_str(g_last, "\"export_text\":", export_text, sizeof(export_text));
    sub[3] = (extracted && strstr(g_last, "\"ready\":true") && strstr(g_last, "\"exportable_count\":1") && strstr(g_last, "\"excluded_count\":1")) ? 1 : 0;
    sub[4] = (extracted && export_text[0] &&
        strstr(export_text, "编写交付清单，两组采用") &&
        !strstr(export_text, "NOTE_C_私人备注") &&
        !strstr(export_text, "SECRET_RAW_C_原文隐私") &&
        !strstr(export_text, "效率提升99%") &&
        !strstr(export_text, "BAD_ITEM_NOTE") &&
        !strstr(export_text, "林晓华") &&
        !strstr(export_text, ach_key) &&
        !strstr(export_text, exp_key)) ? 1 : 0;

    wchar_t target_w[2048];
    _snwprintf(target_w, 2048, L"%ls\\简历桥测.md", dir_e);
    wide_to_utf8(target_w, target_utf8, sizeof(target_utf8));
    json_escape(export_text, exp_esc, 131072);

    // 5: 未确认隐私核对拒绝
    snprintf(eparams, 196608, "{\"draft\":%s,\"expected_text\":\"%s\",\"confirmed\":false}", draft_obj, exp_esc);
    call_method_json(fn, "rs-ex-noconfirm", "export_resume", eparams, app_utf8, state);
    sub[5] = (g_last && strstr(g_last, "\"ok\":false") && file_absent_w(target_w)) ? 1 : 0;

    // 6: 预览文本不一致拒绝
    strncpy(g_save_path, target_utf8, sizeof(g_save_path) - 1u);
    g_save_mode = 1;
    snprintf(eparams, 196608, "{\"draft\":%s,\"expected_text\":\"wrong\",\"confirmed\":true}", draft_obj);
    call_method_json(fn, "rs-ex-stale", "export_resume", eparams, app_utf8, state);
    sub[6] = (g_last && strstr(g_last, "\"ok\":false") && file_absent_w(target_w)) ? 1 : 0;

    // 7: 用户取消另存对话框 -> 干净取消不写盘
    g_save_mode = 0;
    snprintf(eparams, 196608, "{\"draft\":%s,\"expected_text\":\"%s\",\"confirmed\":true}", draft_obj, exp_esc);
    call_method_json(fn, "rs-ex-cancel", "export_resume", eparams, app_utf8, state);
    sub[7] = (g_last && strstr(g_last, "\"ok\":true") && strstr(g_last, "\"cancelled\":true") && file_absent_w(target_w)) ? 1 : 0;

    // 8: 确认后真实导出 UTF-8 无 BOM，字节与预览完全一致
    g_save_mode = 1;
    strncpy(g_save_path, target_utf8, sizeof(g_save_path) - 1u);
    call_method_json(fn, "rs-ex-ok", "export_resume", eparams, app_utf8, state);
    char disk[131072];
    long n1 = read_file_bytes(target_w, disk, sizeof(disk));
    sub[8] = (g_last && strstr(g_last, "\"ok\":true") && strstr(g_last, "\"exported\":true") &&
        n1 == (long)strlen(export_text) && n1 > 0 && memcmp(disk, export_text, (size_t)n1) == 0 &&
        !((unsigned char)disk[0] == 0xEFu && (unsigned char)disk[1] == 0xBBu && (unsigned char)disk[2] == 0xBFu) &&
        strcmp(g_last_suggest, "简历.md") == 0) ? 1 : 0;

    // 9: 同名再导出拒绝覆盖且原文件字节不变；软件目录内目标同样拒绝
    call_method_json(fn, "rs-ex-dup", "export_resume", eparams, app_utf8, state);
    char disk2[131072];
    long n2 = read_file_bytes(target_w, disk2, sizeof(disk2));
    int overwrite_blocked = (g_last && strstr(g_last, "\"ok\":false") && n1 == n2 && n1 > 0 && memcmp(disk, disk2, (size_t)n1) == 0);

    wchar_t app_target[2048];
    _snwprintf(app_target, 2048, L"%ls\\软件目录导出.md", app_dir);
    char app_target_utf8[2400];
    wide_to_utf8(app_target, app_target_utf8, sizeof(app_target_utf8));
    strncpy(g_save_path, app_target_utf8, sizeof(g_save_path) - 1u);
    call_method_json(fn, "rs-ex-appdir", "export_resume", eparams, app_utf8, state);
    int appdir_blocked = (g_last && strstr(g_last, "\"ok\":false") && file_absent_w(app_target));
    g_save_mode = 0;

    sub[9] = (overwrite_blocked && appdir_blocked) ? 1 : 0;

    free(draft_obj); free(prev_params); free(eparams); free(exp_esc);
    for (int i = 0; i < 10; i++) if (!sub[i]) return 0;
    return 1;
}
static int range_has_c(const char *start, const char *end, const char *needle) {
    size_t n = strlen(needle);
    if (n == 0u || end < start || (size_t)(end - start) < n) return 0;
    for (const char *p = start; p + n <= end; p++) {
        if (memcmp(p, needle, n) == 0) return 1;
    }
    return 0;
}

static int item_slice_has(const char *json, const char *item_id, const char *needle) {
    if (!json) return 0;
    char pat[64];
    snprintf(pat, sizeof(pat), "\"item_id\":\"%s\"", item_id);
    const char *p = strstr(json, pat);
    if (!p) return 0;
    const char *next = strstr(p + strlen(pat), "\"item_id\":\"");
    const char *end = next ? next : (json + strlen(json));
    return range_has_c(p, end, needle);
}

static int file_absent_leaf(const wchar_t *dir, const wchar_t *leaf) {
    wchar_t full[2400];
    _snwprintf(full, 2400, L"%ls\\%ls", dir, leaf);
    return file_absent_w(full);
}

static long read_leaf_bytes(const wchar_t *dir, const wchar_t *leaf, char *buf, size_t cap) {
    wchar_t full[2400];
    _snwprintf(full, 2400, L"%ls\\%ls", dir, leaf);
    return read_file_bytes(full, buf, cap);
}

static size_t count_substr_c(const char *s, const char *needle) {
    if (!s) return 0u;
    size_t n = strlen(needle), cnt = 0u;
    const char *p = s;
    while ((p = strstr(p, needle)) != NULL) { cnt++; p += n; }
    return cnt;
}

static int plan_item_json(const char *item_id, const char *uid, const char *kind, const char *when, const char *body, const char *links_json, char *out, size_t cap) {
    char ebody[16384], ekind[128], ewhen[512];
    if (!json_escape(body, ebody, sizeof(ebody)) || !json_escape(kind, ekind, sizeof(ekind)) || !json_escape(when, ewhen, sizeof(ewhen))) return 0;
    int n = snprintf(out, cap, "{\"item_id\":\"%s\",\"uid\":\"%s\",\"kind\":\"%s\",\"when\":\"%s\",\"state\":\"\",\"body\":\"%s\",\"links\":%s}",
        item_id, uid, ekind, ewhen, ebody, links_json);
    return n > 0 && (size_t)n < cap;
}

static int send_plan_batch_c(handle_request_fn fn, const char *id, const char *batch_id, int confirmed, const char *items_inner, const char *app_utf8, uint64_t *state) {
    char params[65536];
    int n = snprintf(params, sizeof(params), "{\"batch_id\":\"%s\",\"confirmed\":%s,\"items\":[%s]}", batch_id, confirmed ? "true" : "false", items_inner);
    if (n <= 0 || (size_t)n >= sizeof(params)) return -1;
    return call_method_json(fn, id, "plan_save", params, app_utf8, state);
}

static int plan_bridge_flow(handle_request_fn fn, const wchar_t *base, uint64_t *outer_state, const char *app_utf8, int *sub) {
    call_method_json(fn, "pl-outer-b0", "refresh", "{}", app_utf8, outer_state);
    const char *bdata0 = g_last ? strstr(g_last, "\"data\":") : NULL;
    size_t b0_len = bdata0 ? strlen(bdata0) : 0u;
    char *outer_snap0 = (char *)malloc(b0_len + 1u);
    if (outer_snap0 && b0_len > 0u) { memcpy(outer_snap0, bdata0, b0_len + 1u); }
    wchar_t dir_p[2048];
    _snwprintf(dir_p, 2048, L"%ls\\dataPlan", base);
    CreateDirectoryW(dir_p, NULL);
    seed_plain_guide_w(dir_p);
    char dir_p_utf8[2048];
    wide_to_utf8(dir_p, dir_p_utf8, sizeof(dir_p_utf8));

    uint64_t sp = 0;
    g_choose_path[0] = '\0';
    strncpy(g_choose_path, dir_p_utf8, sizeof(g_choose_path) - 1u);
    g_respond_rc = 0;

    const char *g_body = "【MyLifeOS 规划目标 v1】\n- 标题：桥测试规划目标\n- 状态：进行中\n- 进度：0\n- 说明：虚构背景\n- 结果：";
    const char *p_body = "【MyLifeOS 规划项目 v1】\n- 标题：桥测试规划项目\n- 状态：进行中\n- 进度：0\n- 上级：1111111111111111.1\n- 说明：\n- 结果：";
    const char *m_body = "【MyLifeOS 里程碑 v1】\n- 标题：桥测试里程碑\n- 状态：进行中\n- 进度：0\n- 达成条件：完成并核对记录\n- 结果：\n- 上级：2222222222222222.1";
    const char *a_body = "【MyLifeOS 今日行动 v1】\n- 重点：桥测试行动\n- 下一步：先写一行\n- 状态：进行中\n- 回看：";
    const char *bad_m_body = "【MyLifeOS 里程碑 v1】\n- 标题：坏里程碑\n- 状态：进行中\n- 进度：0\n- 达成条件：\n- 结果：\n- 上级：2222222222222222.1";

    char ig[2048], ip[2048], im[2048], ia[2048], ibad[2048], i5[2048], i6bad[2048], i6fix[2048], i7[2048], tmp[16384], all4[12000];
    plan_item_json("g", "1111111111111111", "目标", "2027 春", g_body, "[]", ig, sizeof(ig));
    plan_item_json("p", "2222222222222222", "项目", "", p_body, "[\"1111111111111111.1\"]", ip, sizeof(ip));
    plan_item_json("m", "3333333333333333", "项目", "", m_body, "[\"2222222222222222.1\"]", im, sizeof(im));
    plan_item_json("a", "4444444444444444", "项目", "2027-03-05", a_body, "[\"3333333333333333.1\"]", ia, sizeof(ia));
    plan_item_json("badm", "5555555555555555", "项目", "", bad_m_body, "[]", ibad, sizeof(ibad));
    snprintf(all4, sizeof(all4), "%s,%s,%s,%s", ig, ip, im, ia);

    int ok_choose = (call_method_json(fn, "pl-c0", "choose", "{}", app_utf8, &sp) == 0 && g_last && strstr(g_last, "\"ok\":true") && count_record_files(dir_p) == 0);
    sub[0] = ok_choose ? 1 : 0;

    send_plan_batch_c(fn, "pl-unconf", "b-unconf", 0, ig, app_utf8, &sp);
    int unconf_ok = (g_last && strstr(g_last, "\"ok\":false") && strstr(g_last, "未确认") && count_record_files(dir_p) == 0);
    snprintf(tmp, sizeof(tmp), "%s,%s", ig, ibad);
    send_plan_batch_c(fn, "pl-badpre", "b-badpre", 1, tmp, app_utf8, &sp);
    int badpre_ok = (g_last && strstr(g_last, "\"ok\":false") && count_record_files(dir_p) == 0);
    sub[1] = (unconf_ok && badpre_ok) ? 1 : 0;

    send_plan_batch_c(fn, "pl-valid1", "b-valid1", 1, all4, app_utf8, &sp);
    int valid_ok = (g_last && strstr(g_last, "\"ok\":true")
        && item_slice_has(g_last, "g", "\"ok\":true") && item_slice_has(g_last, "g", "\"key\":\"1111111111111111.1\"")
        && item_slice_has(g_last, "p", "\"ok\":true") && item_slice_has(g_last, "p", "\"key\":\"2222222222222222.1\"")
        && item_slice_has(g_last, "m", "\"ok\":true") && item_slice_has(g_last, "m", "\"key\":\"3333333333333333.1\"")
        && item_slice_has(g_last, "a", "\"ok\":true") && item_slice_has(g_last, "a", "\"key\":\"4444444444444444.1\"")
        && count_record_files(dir_p) == 4);
    sub[2] = valid_ok ? 1 : 0;

    char file_p[8192], file_a[8192];
    long np = read_leaf_bytes(dir_p, L"2222222222222222.1.md", file_p, sizeof(file_p));
    long na = read_leaf_bytes(dir_p, L"4444444444444444.1.md", file_a, sizeof(file_a));
    sub[3] = (np > 0 && na > 0 && strstr(file_p, "- 上级：1111111111111111.1") && strstr(file_p, "[1111111111111111.1](1111111111111111.1.md)")
        && strstr(file_a, "3333333333333333.1") && strstr(file_a, "- 重点：桥测试行动")) ? 1 : 0;

    plan_item_json("gB", "55555555555555aa", "目标", "", g_body, "[]", i5, sizeof(i5));
    plan_item_json("mB", "66666666666666bb", "项目", "", m_body, "[\"2222222222222222.1\",\"dddddddddddddddd.1\"]", i6bad, sizeof(i6bad));
    plan_item_json("aB", "77777777777777cc", "项目", "", a_body, "[\"66666666666666bb.1\"]", i7, sizeof(i7));
    snprintf(tmp, sizeof(tmp), "%s,%s,%s", i5, i6bad, i7);
    send_plan_batch_c(fn, "pl-partial", "b-partial", 1, tmp, app_utf8, &sp);
    int partial_ok = (g_last && strstr(g_last, "\"ok\":true")
        && item_slice_has(g_last, "gB", "\"ok\":true") && item_slice_has(g_last, "gB", "\"key\":\"55555555555555aa.1\"")
        && item_slice_has(g_last, "mB", "\"ok\":false") && item_slice_has(g_last, "aB", "\"ok\":false")
        && count_record_files(dir_p) == 5
        && file_absent_leaf(dir_p, L"66666666666666bb.1.md") && file_absent_leaf(dir_p, L"77777777777777cc.1.md"));
    sub[4] = partial_ok ? 1 : 0;

    char gB_before[8192], gB_after[8192];
    long nBefore5 = read_leaf_bytes(dir_p, L"55555555555555aa.1.md", gB_before, sizeof(gB_before));
    plan_item_json("mB", "66666666666666bb", "项目", "", m_body, "[\"2222222222222222.1\"]", i6fix, sizeof(i6fix));
    snprintf(tmp, sizeof(tmp), "%s,%s,%s", i5, i6fix, i7);
    send_plan_batch_c(fn, "pl-retry1", "b-partial", 1, tmp, app_utf8, &sp);
    int retry1_ok = (g_last && strstr(g_last, "\"ok\":true")
        && item_slice_has(g_last, "gB", "\"reused\":true")
        && item_slice_has(g_last, "mB", "\"ok\":true") && item_slice_has(g_last, "mB", "\"reused\":false") && item_slice_has(g_last, "mB", "\"key\":\"66666666666666bb.1\"")
        && item_slice_has(g_last, "aB", "\"ok\":true") && item_slice_has(g_last, "aB", "\"key\":\"77777777777777cc.1\"")
        && count_record_files(dir_p) == 7);
    long nAfter5 = read_leaf_bytes(dir_p, L"55555555555555aa.1.md", gB_after, sizeof(gB_after));
    int gB_unchanged = (nBefore5 > 0 && nBefore5 == nAfter5 && memcmp(gB_before, gB_after, (size_t)nBefore5) == 0);
    sub[5] = (retry1_ok && gB_unchanged) ? 1 : 0;

    send_plan_batch_c(fn, "pl-retry2", "b-partial", 1, tmp, app_utf8, &sp);
    int again_ok = (g_last && item_slice_has(g_last, "gB", "\"reused\":true") && item_slice_has(g_last, "mB", "\"reused\":true") && item_slice_has(g_last, "aB", "\"reused\":true")
        && count_record_files(dir_p) == 7 && file_absent_leaf(dir_p, L"55555555555555aa.2.md")
        && file_absent_leaf(dir_p, L"66666666666666bb.2.md") && file_absent_leaf(dir_p, L"77777777777777cc.2.md")
        && file_absent_leaf(dir_p, L"1111111111111111.2.md"));
    sub[6] = again_ok ? 1 : 0;

    call_method_json(fn, "pl-refresh1", "refresh", "{}", app_utf8, &sp);
    int refresh_ok = (g_last && strstr(g_last, "\"ok\":true") && count_record_files(dir_p) == 7);
    call_method_json(fn, "pl-refresh-bad", "refresh", "{\"extra\":1}", app_utf8, &sp);
    refresh_ok = refresh_ok && (g_last && strstr(g_last, "\"ok\":false"));
    uint64_t extState = 0;
    call_method_json(fn, "pl-ext-choose", "choose", "{}", app_utf8, &extState);
    send_save_custom(fn, "pl-ext-save", "经历", "外部新写入规划测试经历", "[]", NULL, app_utf8, &extState);
    call_method_json(fn, "pl-refresh2", "refresh", "{}", app_utf8, &sp);
    refresh_ok = refresh_ok && (g_last && strstr(g_last, "\"ok\":true") && strstr(g_last, "外部新写入规划测试经历") && count_record_files(dir_p) == 8);
    sub[7] = refresh_ok ? 1 : 0;

    uint64_t freshState = 0;
    g_choose_path[0] = '\0';
    strncpy(g_choose_path, dir_p_utf8, sizeof(g_choose_path) - 1u);
    call_method_json(fn, "pl-fresh-choose", "choose", "{}", app_utf8, &freshState);
    sub[8] = (g_last && strstr(g_last, "\"ok\":true") && count_substr_c(g_last, "\"uid\":\"") == 8u
        && strstr(g_last, "达成条件：完成并核对记录") && strstr(g_last, "1111111111111111.1")) ? 1 : 0;

    int outer_state_valid = (outer_snap0 && b0_len > 0u) ? 1 : 0;
    call_method_json(fn, "pl-outer-refresh", "refresh", "{}", app_utf8, outer_state);
    const char *bdata1 = g_last ? strstr(g_last, "\"data\":") : NULL;
    int outer_same = (outer_state_valid && g_last && strstr(g_last, "\"ok\":true") && bdata1 && strcmp(bdata1, outer_snap0) == 0) ? 1 : 0;
    free(outer_snap0);
    sub[9] = (outer_same && count_record_files(dir_p) == 8) ? 1 : 0;

    for (int i = 0; i < 10; i++) if (!sub[i]) return 0;
    return 1;
}


typedef int32_t (*vault_close_core_fn)(uint64_t *state);

static void reset_vault_prompts(void) {
    g_pw_cancel = 0;
    g_unlock_cancel = 0;
    g_save_recovery_ok = 1;
    g_warn_ok = 1;
    g_unlock_mode = 1;
    g_password_in[0] = '\0';
    g_recovery_in[0] = '\0';
    g_choose_src[0] = '\0';
    g_choose_dst[0] = '\0';
}

static int count_files_all(const wchar_t *dir) {
    wchar_t pat[2400];
    _snwprintf(pat, 2400, L"%ls\\*", dir);
    WIN32_FIND_DATAW fd;
    HANDLE h = FindFirstFileW(pat, &fd);
    if (h == INVALID_HANDLE_VALUE) return -1;
    int n = 0;
    do {
        if (wcscmp(fd.cFileName, L".") != 0 && wcscmp(fd.cFileName, L"..") != 0) n++;
    } while (FindNextFileW(h, &fd));
    FindClose(h);
    return n;
}

static int is_lower_hex64_narrow(const char *s, size_t n) {
    if (n != 64u) return 0;
    for (size_t i = 0; i < 64u; i++) {
        char c = s[i];
        if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return 0;
    }
    return 1;
}

static int vault_layout_ok(const wchar_t *dir) {
    wchar_t pat[2400];
    _snwprintf(pat, 2400, L"%ls\\*", dir);
    WIN32_FIND_DATAW fd;
    HANDLE h = FindFirstFileW(pat, &fd);
    if (h == INVALID_HANDLE_VALUE) return 0;
    int has_header = 0, bad = 0, enc_cnt = 0;
    do {
        if (wcscmp(fd.cFileName, L".") == 0 || wcscmp(fd.cFileName, L"..") == 0) continue;
        if (fd.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)) { bad = 1; break; }
        if (wcscmp(fd.cFileName, L"vault.mlv") == 0) { has_header++; continue; }
        char narrow[80] = "";
        int n = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, fd.cFileName, -1, narrow, 79, NULL, NULL);
        if (n <= 0) { bad = 1; break; }
        size_t len = (size_t)(n - 1);
        if (len != 68u || strcmp(narrow + 64, ".enc") != 0 || !is_lower_hex64_narrow(narrow, 64u)) { bad = 1; break; }
        enc_cnt++;
    } while (FindNextFileW(h, &fd));
    FindClose(h);
    return !bad && has_header == 1 && enc_cnt >= 1;
}

static int dir_raw_contains(const wchar_t *dir, const char *needle) {
    wchar_t pat[2400];
    _snwprintf(pat, 2400, L"%ls\\*", dir);
    WIN32_FIND_DATAW fd;
    HANDLE h = FindFirstFileW(pat, &fd);
    if (h == INVALID_HANDLE_VALUE) return 1;
    int found = 0;
    char *buf = (char *)malloc(1048576u);
    if (!buf) { FindClose(h); return 1; }
    do {
        if (fd.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) continue;
        wchar_t full[2600];
        _snwprintf(full, 2600, L"%ls\\%ls", dir, fd.cFileName);
        long n = read_file_bytes(full, buf, 1048576u);
        if (n < 0) { found = 1; break; }
        if (range_has_c(buf, buf + n, needle)) { found = 1; break; }
    } while (FindNextFileW(h, &fd));
    free(buf);
    FindClose(h);
    return found;
}

static int range_count_c(const char *start, const char *end, const char *needle) {
    size_t n = strlen(needle), cnt = 0u;
    if (!n || end < start || (size_t)(end - start) < n) return 0;
    for (const char *p = start; p + n <= end; p++) {
        if (memcmp(p, needle, n) == 0) cnt++;
    }
    return (int)cnt;
}

static int snapshot_record_count(const char *json) {
    if (!json) return -1;
    const char *a = strstr(json, "\"records\":[");
    if (!a) return -1;
    const char *b = strstr(a, "\"latest\":[");
    if (!b) return -1;
    return range_count_c(a, b, "\"key\":\"");
}

static int write_small_file_w(const wchar_t *path, const char *bytes) {
    HANDLE h = CreateFileW(path, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (h == INVALID_HANDLE_VALUE) return 0;
    DWORD wr = 0;
    size_t n = strlen(bytes);
    int ok = WriteFile(h, bytes, (DWORD)n, &wr, NULL) && wr == n;
    CloseHandle(h);
    return ok;
}

static int save_judgment_c(handle_request_fn fn, const char *id, const char *body, const char *links_json, const char *app_utf8, uint64_t *state) {
    char body_esc[8192], params[16384];
    if (!json_escape(body, body_esc, sizeof(body_esc))) return 0;
    snprintf(params, sizeof(params), "{\"values\":{\"kind\":\"判断\",\"when\":\"\",\"state\":\"已确认\",\"body\":\"%s\",\"links\":%s},\"previous\":null}", body_esc, links_json);
    call_method_json(fn, id, "save", params, app_utf8, state);
    return g_last && strstr(g_last, "\"ok\":true") != NULL;
}

static void set_choose_path_w(const wchar_t *dir) {
    char u[2048];
    wide_to_utf8(dir, u, sizeof(u));
    strncpy(g_choose_path, u, sizeof(g_choose_path) - 1u);
    g_choose_path[sizeof(g_choose_path) - 1u] = '\0';
}

struct VaultChecks {
    int empty_no_plain, legacy_open_marked, create, write_rev_link, plan_save, disk_no_plain;
    int pwd_reopen, rec_unlock, wrong_pw_keep, switch_clean, migrate_ok, migrate_src_same;
    int migrate_precheck, create_refusal, export_guard, tamper_fail_closed, ufeff_pw, close_core;
};

static int vault_bridge_flow(handle_request_fn fn, vault_close_core_fn close_core, uint64_t *main_state, const wchar_t *base, const char *app_utf8, char *out_json, size_t out_cap) {
    struct VaultChecks c;
    memset(&c, 0, sizeof(c));
    wchar_t v1[2048], v2[2048], msrc[2048], mdst[2048], mdst2[2048], exp_out[2048], dir_e[2048], vc_refuse[2048], bad_src[2048], bad_dst[2048], v_ufeff[2048];
    _snwprintf(v1, 2048, L"%ls\\v1", base);
    _snwprintf(v2, 2048, L"%ls\\v2", base);
    _snwprintf(msrc, 2048, L"%ls\\msrc", base);
    _snwprintf(mdst, 2048, L"%ls\\mdst", base);
    _snwprintf(mdst2, 2048, L"%ls\\mdst2", base);
    _snwprintf(exp_out, 2048, L"%ls\\exp_out", base);
    _snwprintf(dir_e, 2048, L"%ls\\emptyDir", base);
    _snwprintf(vc_refuse, 2048, L"%ls\\vcRefuse", base);
    _snwprintf(bad_src, 2048, L"%ls\\badSrc", base);
    _snwprintf(bad_dst, 2048, L"%ls\\badDst", base);
    _snwprintf(v_ufeff, 2048, L"%ls\\vUfeff", base);
    wchar_t *dirs[] = { v1, v2, msrc, mdst, mdst2, exp_out, dir_e, vc_refuse, bad_src, bad_dst, v_ufeff };
    for (int i = 0; i < 11; i++) CreateDirectoryW(dirs[i], NULL);

    uint64_t st_tmp = 0;
    set_choose_path_w(dir_e);
    call_method_json(fn, "v-empty", "choose", "{}", app_utf8, &st_tmp);
    int empty_ok = (g_last && strstr(g_last, "\"ok\":false")) && count_files_all(dir_e) == 0;
    close_core(&st_tmp);
    c.empty_no_plain = (empty_ok && st_tmp == 0);

    seed_plain_guide_w(msrc);
    set_choose_path_w(msrc);
    call_method_json(fn, "v-leg-choose", "choose", "{}", app_utf8, &st_tmp);
    int leg_marked = (g_last && strstr(g_last, "\"ok\":true") && strstr(g_last, "\"encrypted\":false")) ? 1 : 0;
    send_save_custom(fn, "v-leg-save", "经历", "我编写桥接迁移清单，两组采用 SRC_C_PLAIN_SECRET_123", "[]", NULL, app_utf8, &st_tmp);
    char exp_src_key[64] = "";
    int got_src_key = extract_selected_key(exp_src_key, sizeof(exp_src_key));
    close_core(&st_tmp);
    st_tmp = 0;

    // Missing-header mixed directory (guide + 64hex.enc, no vault.mlv) rejected on plaintext choose
    wchar_t mix_dir[2048], mix_enc[2400];
    _snwprintf(mix_dir, 2048, L"%ls\\mixPlain", base);
    CreateDirectoryW(mix_dir, NULL);
    seed_plain_guide_w(mix_dir);
    _snwprintf(mix_enc, 2400, L"%ls\\%hs.enc", mix_dir, "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
    write_small_file_w(mix_enc, "cipher");
    set_choose_path_w(mix_dir);
    uint64_t st_mix = 0;
    call_method_json(fn, "v-mix-choose", "choose", "{}", app_utf8, &st_mix);
    int mix_blocked = g_last && strstr(g_last, "\"ok\":false") && count_record_files(mix_dir) == 0 && count_files_all(mix_dir) == 2;
    close_core(&st_mix);
    c.legacy_open_marked = leg_marked && mix_blocked && count_files_all(mix_dir) == 2;

    wchar_t src_rec_name[128], src_rec_leaf[140];
    MultiByteToWideChar(CP_UTF8, 0, exp_src_key, -1, src_rec_name, 128);
    _snwprintf(src_rec_leaf, 140, L"%ls.md", src_rec_name);
    char *src_rec_before = (char *)malloc(16384u);
    char *src_guide_before = (char *)malloc(16384u);
    long src_rec_len_before = (got_src_key && src_rec_before) ? read_leaf_bytes(msrc, src_rec_leaf, src_rec_before, 16384u) : -1;
    long src_guide_len_before = src_guide_before ? read_leaf_bytes(msrc, L"档案格式.md", src_guide_before, 16384u) : -1;
    int src_md_before = count_record_files(msrc);

    const char *pw1 = "原生桥接密码 Alpha-2026";
    const char *pw2 = "第二加密库密码 Beta-2026";
    reset_vault_prompts();
    char v1_u[2048], v2_u[2048], mdst_u[2048];
    wide_to_utf8(v1, v1_u, sizeof(v1_u)); wide_to_utf8(v2, v2_u, sizeof(v2_u)); wide_to_utf8(mdst, mdst_u, sizeof(mdst_u));

    // Create A on main_state
    strncpy(g_choose_dst, v1_u, sizeof(g_choose_dst) - 1u);
    strncpy(g_password_in, pw1, sizeof(g_password_in) - 1u);
    int rec_shown_before = g_show_recovery_calls;
    call_method_json(fn, "v-create-a", "vault_create", "{}", app_utf8, main_state);
    c.create = (g_last && strstr(g_last, "\"ok\":true") && strstr(g_last, "\"encrypted\":true") &&
        g_show_recovery_calls == rec_shown_before + 1 && strlen(g_last_recovery_hex) == 64u &&
        strstr(g_last, "\"folder\":\"v1\"")) ? 1 : 0;
    char rec1[65];
    memcpy(rec1, g_last_recovery_hex, 65);

    // Save, invalid business rejection, linked judgment, revision history
    send_save_custom(fn, "v-e1", "经历", "SECRET_C_VAULT_555 我编写交付清单", "[]", NULL, app_utf8, main_state);
    char k1[64] = "";
    int k1_ok = extract_selected_key(k1, sizeof(k1));
    char links_k1[96]; snprintf(links_k1, sizeof(links_k1), "[\"%s\"]", k1);
    int bad_j_ok = save_judgment_c(fn, "v-badj", "缺依据判断不应写", "[]", app_utf8, main_state);
    int good_j_ok = save_judgment_c(fn, "v-goodj", "判断：适合流程工作", links_k1, app_utf8, main_state);
    send_save_custom(fn, "v-e2rev", "经历", "REV_C_MARK_666 修订正文", "[]", k1_ok ? k1 : NULL, app_utf8, main_state);
    char k2[64] = "";
    int k2_ok = extract_selected_key(k2, sizeof(k2));
    int rec_after_writes = snapshot_record_count(g_last);
    c.write_rev_link = (k1_ok && k2_ok && !bad_j_ok && good_j_ok && k2_ok && strcmp(k1, k2) != 0 &&
        strstr(k2, ".2") != NULL && rec_after_writes == 3 && g_last && strstr(g_last, "\"encrypted\":true")) ? 1 : 0;

    // Plan batch on encrypted vault + idempotent retry
    const char *gu = "aaaaaaaaaaaa0001", *pu = "bbbbbbbbbbbb0002";
    char gbody[512], pbody[1024], i1[4096], i2[4096], both[8192];
    snprintf(gbody, sizeof(gbody), "【MyLifeOS 规划目标 v1】\n- 标题：桥接目标\n- 状态：进行中\n- 进度：0\n- 说明：\n- 结果：");
    snprintf(pbody, sizeof(pbody), "【MyLifeOS 规划项目 v1】\n- 标题：桥接项目\n- 状态：进行中\n- 进度：0\n- 上级：%s.1\n- 说明：\n- 结果：", gu);
    char glinks[128]; snprintf(glinks, sizeof(glinks), "[\"%s\"]", k1);
    char plinks[192]; snprintf(plinks, sizeof(plinks), "[\"%s.1\",\"%s\"]", gu, k1);
    plan_item_json("pg", gu, "目标", "2027", gbody, glinks, i1, sizeof(i1));
    plan_item_json("pp", pu, "项目", "2027", pbody, plinks, i2, sizeof(i2));
    snprintf(both, sizeof(both), "%s,%s", i1, i2);
    send_plan_batch_c(fn, "v-pl1", "vb-c1", 1, both, app_utf8, main_state);
    int pl_first = g_last && strstr(g_last, "\"ok\":true") && item_slice_has(g_last, "pg", "\"ok\":true") && item_slice_has(g_last, "pp", "\"ok\":true");
    send_plan_batch_c(fn, "v-pl2", "vb-c1", 1, both, app_utf8, main_state);
    int pl_retry = g_last && item_slice_has(g_last, "pg", "\"reused\":true") && item_slice_has(g_last, "pp", "\"reused\":true");
    c.plan_save = (pl_first && pl_retry) ? 1 : 0;

    c.disk_no_plain = (vault_layout_ok(v1) && count_record_files(v1) == 0 && file_absent_leaf(v1, L"档案格式.md") &&
        !dir_raw_contains(v1, "SECRET_C_VAULT_555") && !dir_raw_contains(v1, "REV_C_MARK_666") &&
        !dir_raw_contains(v1, pw1) && !dir_raw_contains(v1, rec1)) ? 1 : 0;

    // Password reopen on independent handle
    uint64_t st_b = 0;
    set_choose_path_w(v1); g_unlock_mode = 1; strncpy(g_password_in, pw1, sizeof(g_password_in) - 1u);
    call_method_json(fn, "v-pw-reopen", "choose", "{}", app_utf8, &st_b);
    int re_snap_cnt = snapshot_record_count(g_last);
    c.pwd_reopen = (g_last && strstr(g_last, "\"ok\":true") && strstr(g_last, "\"encrypted\":true") && re_snap_cnt >= 5) ? 1 : 0;
    close_core(&st_b); st_b = 0;

    // Recovery unlock (64 lowercase hex) works and never re-shows recovery key
    int rec_before_unlock = g_show_recovery_calls;
    set_choose_path_w(v1); g_unlock_mode = 2; strncpy(g_recovery_in, rec1, sizeof(g_recovery_in) - 1u);
    call_method_json(fn, "v-rec-open", "choose", "{}", app_utf8, &st_b);
    c.rec_unlock = (g_last && strstr(g_last, "\"ok\":true") && strstr(g_last, "\"encrypted\":true") &&
        strstr(g_last, "REV_C_MARK_666") && g_show_recovery_calls == rec_before_unlock) ? 1 : 0;
    close_core(&st_b); st_b = 0;

    // Second vault B, then wrong password switch to B must keep A open
    reset_vault_prompts();
    uint64_t st_b2 = 0;
    strncpy(g_choose_dst, v2_u, sizeof(g_choose_dst) - 1u);
    strncpy(g_password_in, pw2, sizeof(g_password_in) - 1u);
    call_method_json(fn, "v-create-b", "vault_create", "{}", app_utf8, &st_b2);
    close_core(&st_b2);
    int v1_n_before = count_files_all(v1), v2_n_before = count_files_all(v2);
    set_choose_path_w(v2); g_unlock_mode = 1; strncpy(g_password_in, "wrong-password-xyz-123", sizeof(g_password_in) - 1u);
    call_method_json(fn, "v-wrong-switch", "choose", "{}", app_utf8, main_state);
    int failed_switch = (g_last && strstr(g_last, "\"ok\":false")) ? 1 : 0;
    send_save_custom(fn, "v-after-fail-save", "经历", "AFTER_WRONG_PW_SAVE_MARK", "[]", NULL, app_utf8, main_state);
    c.wrong_pw_keep = (failed_switch && g_last && strstr(g_last, "\"ok\":true") &&
        count_files_all(v1) == v1_n_before + 1 && count_files_all(v2) == v2_n_before) ? 1 : 0;

    // Correct switch to B closes A handle and targets B afterwards
    g_unlock_mode = 1; strncpy(g_password_in, pw2, sizeof(g_password_in) - 1u);
    call_method_json(fn, "v-switch-b", "choose", "{}", app_utf8, main_state);
    int switched_b = g_last && strstr(g_last, "\"ok\":true") && strstr(g_last, "\"folder\":\"v2\"");
    int v1_nb2 = count_files_all(v1), v2_nb2 = count_files_all(v2);
    send_save_custom(fn, "v-b-save", "经历", "B_VAULT_SAVE_MARK", "[]", NULL, app_utf8, main_state);
    c.switch_clean = (switched_b && g_last && strstr(g_last, "\"ok\":true") &&
        count_files_all(v2) == v2_nb2 + 1 && count_files_all(v1) == v1_nb2) ? 1 : 0;

    // Migration from legacy source to another empty dir
    reset_vault_prompts();
    char msrc_u[2048]; wide_to_utf8(msrc, msrc_u, sizeof(msrc_u));
    strncpy(g_choose_src, msrc_u, sizeof(g_choose_src) - 1u);
    strncpy(g_choose_dst, mdst_u, sizeof(g_choose_dst) - 1u);
    char mig_pw[] = "迁移桥接密码 Migrate-2026";
    strncpy(g_password_in, mig_pw, sizeof(g_password_in) - 1u);
    int pw_calls_b = g_pw_prompt_calls;
    call_method_json(fn, "v-migrate", "vault_migrate", "{}", app_utf8, main_state);
    c.migrate_ok = (g_last && strstr(g_last, "\"ok\":true") && strstr(g_last, "\"encrypted\":true") &&
        strstr(g_last, "\"folder\":\"mdst\"") && strstr(g_last, "SRC_C_PLAIN_SECRET_123") && vault_layout_ok(mdst)) ? 1 : 0;

    char rbuf[16384], gbuf[16384];
    long rn = read_leaf_bytes(msrc, src_rec_leaf, rbuf, sizeof(rbuf));
    long gn = read_leaf_bytes(msrc, L"档案格式.md", gbuf, sizeof(gbuf));
    wchar_t mlv_check[2400]; _snwprintf(mlv_check, 2400, L"%ls\\vault.mlv", msrc);
    c.migrate_src_same = (src_rec_len_before >= 0 && rn == src_rec_len_before && memcmp(rbuf, src_rec_before, (size_t)rn) == 0 &&
        src_guide_len_before >= 0 && gn == src_guide_len_before && memcmp(gbuf, src_guide_before, (size_t)gn) == 0 &&
        count_record_files(msrc) == src_md_before && file_absent_w(mlv_check) &&
        g_pw_prompt_calls == pw_calls_b + 1 && strstr(g_last_warn_message, "明文") != NULL) ? 1 : 0;

    // Precheck before password prompt: bad source app validation, overlap/non-empty target, warning cancel
    seed_plain_guide_w(bad_src);
    wchar_t bad_rec_w[2400]; _snwprintf(bad_rec_w, 2400, L"%ls\\0123456789abcdef.1.md", bad_src);
    write_small_file_w(bad_rec_w, "# broken record body");
    char bad_src_u[2048], bad_dst_u[2048], mdst2_u[2048];
    wide_to_utf8(bad_src, bad_src_u, sizeof(bad_src_u));
    wide_to_utf8(bad_dst, bad_dst_u, sizeof(bad_dst_u));
    wide_to_utf8(mdst2, mdst2_u, sizeof(mdst2_u));
    pw_calls_b = g_pw_prompt_calls;
    strncpy(g_choose_src, bad_src_u, sizeof(g_choose_src) - 1u);
    strncpy(g_choose_dst, bad_dst_u, sizeof(g_choose_dst) - 1u);
    call_method_json(fn, "v-mig-badsrc", "vault_migrate", "{}", app_utf8, main_state);
    int bad_src_ok = g_last && strstr(g_last, "\"ok\":false") && g_pw_prompt_calls == pw_calls_b && count_files_all(bad_dst) == 0;

    pw_calls_b = g_pw_prompt_calls;
    g_warn_ok = 0;
    strncpy(g_choose_src, msrc_u, sizeof(g_choose_src) - 1u);
    strncpy(g_choose_dst, mdst2_u, sizeof(g_choose_dst) - 1u);
    call_method_json(fn, "v-mig-cancel", "vault_migrate", "{}", app_utf8, main_state);
    int cancel_ok = g_last && strstr(g_last, "\"data\":null") && g_pw_prompt_calls == pw_calls_b && count_files_all(mdst2) == 0;
    g_warn_ok = 1;
    int mdst_n_b = count_files_all(mdst);
    send_save_custom(fn, "v-after-mig-cancel", "经历", "STILL_ON_MDST_MARK", "[]", NULL, app_utf8, main_state);
    c.migrate_precheck = (bad_src_ok && cancel_ok && count_files_all(mdst) == mdst_n_b + 1 && count_files_all(mdst2) == 0) ? 1 : 0;

    // Refuse recovery offline-save on create: show once, fail, keep old session, close handle
    char vc_refuse_u[2048]; wide_to_utf8(vc_refuse, vc_refuse_u, sizeof(vc_refuse_u));
    g_save_recovery_ok = 0;
    strncpy(g_choose_dst, vc_refuse_u, sizeof(g_choose_dst) - 1u);
    strncpy(g_password_in, pw1, sizeof(g_password_in) - 1u);
    int rec_calls_b = g_show_recovery_calls;
    call_method_json(fn, "v-create-refuse", "vault_create", "{}", app_utf8, main_state);
    int refused_ok = g_last && strstr(g_last, "\"ok\":false") && g_show_recovery_calls == rec_calls_b + 1;
    g_save_recovery_ok = 1;
    call_method_json(fn, "v-refresh-mdts", "refresh", "{}", app_utf8, main_state);
    c.create_refusal = (refused_ok && g_last && strstr(g_last, "\"ok\":true") && strstr(g_last, "\"folder\":\"mdst\"")) ? 1 : 0;

    // Resume export: blocked inside current vault, cancellable & risk-acknowledged outside
    set_choose_path_w(v1); g_unlock_mode = 1; strncpy(g_password_in, pw1, sizeof(g_password_in) - 1u);
    call_method_json(fn, "v-rechoose-a", "choose", "{}", app_utf8, main_state);
    send_save_custom(fn, "v-rs-e", "经历", "我编写桥接交付清单，两组采用", "[]", NULL, app_utf8, main_state);
    char e2_key[64] = ""; extract_selected_key(e2_key, sizeof(e2_key));
    char e2_links[96]; snprintf(e2_links, sizeof(e2_links), "[\"%s\"]", e2_key);
    send_save_custom(fn, "v-rs-a", "项目", "【MyLifeOS 成果整理 v1】\n- 个人行动：编写桥接交付清单\n- 结果：两组采用\n- 量化依据：\n- 能力判断：", e2_links, NULL, app_utf8, main_state);
    char a_key[64] = ""; extract_selected_key(a_key, sizeof(a_key));
    send_save_custom(fn, "v-rs-j", "求职", "【MyLifeOS 岗位JD v1】\n- 岗位名称：流程专员\n- 要求：推动交付清单落地", "[]", NULL, app_utf8, main_state);
    char j_key[64] = ""; extract_selected_key(j_key, sizeof(j_key));

    char *draft_obj = (char *)malloc(8192u);
    char *prev_params = (char *)malloc(12288u);
    char *eparams = (char *)malloc(32768u);
    char *exp_esc = (char *)malloc(32768u);
    char export_text[8192] = "";
    int pv_ok = 0;
    if (draft_obj && prev_params && eparams && exp_esc) {
        snprintf(draft_obj, 8192, "{\"title\":\"个人简历\",\"target_title\":\"流程专员\",\"source_key\":\"%s\",\"items\":[{\"requirement\":\"交付\",\"text\":\"编写桥接交付清单，两组采用\",\"note\":\"\",\"confirmed\":true,\"links\":[\"%s\",\"%s\"]}]}", j_key, a_key, e2_key);
        snprintf(prev_params, 12288, "{\"draft\":%s}", draft_obj);
        call_method_json(fn, "v-rs-prev", "resume_preview", prev_params, app_utf8, main_state);
        pv_ok = g_last && strstr(g_last, "\"ready\":true") && extract_json_str(g_last, "\"export_text\":", export_text, sizeof(export_text));
    }
    int ex_in_ok = 0, ex_cancel_ok = 0, ex_out_ok = 0;
    if (pv_ok && exp_esc) {
        json_escape(export_text, exp_esc, 32768u);
        snprintf(eparams, 32768, "{\"draft\":%s,\"expected_text\":\"%s\",\"confirmed\":true}", draft_obj, exp_esc);
        wchar_t in_path[2400]; _snwprintf(in_path, 2400, L"%ls\\inside-resume.md", v1);
        char in_u[2048]; wide_to_utf8(in_path, in_u, sizeof(in_u));
        strncpy(g_save_path, in_u, sizeof(g_save_path) - 1u); g_save_mode = 1;
        int w_b = g_warn_calls;
        call_method_json(fn, "v-ex-in", "export_resume", eparams, app_utf8, main_state);
        ex_in_ok = (g_last && strstr(g_last, "\"ok\":false") && file_absent_w(in_path) && g_warn_calls == w_b) ? 1 : 0;

        wchar_t out_path[2400]; _snwprintf(out_path, 2400, L"%ls\\vault-resume.md", exp_out);
        char out_u[2048]; wide_to_utf8(out_path, out_u, sizeof(out_u));
        strncpy(g_save_path, out_u, sizeof(g_save_path) - 1u);
        g_warn_ok = 0;
        call_method_json(fn, "v-ex-out-cancel", "export_resume", eparams, app_utf8, main_state);
        ex_cancel_ok = (g_last && strstr(g_last, "\"ok\":true") && strstr(g_last, "\"cancelled\":true") && file_absent_w(out_path)) ? 1 : 0;
        g_warn_ok = 1;
        call_method_json(fn, "v-ex-out-ok", "export_resume", eparams, app_utf8, main_state);
        char disk_buf[16384];
        long dn = read_file_bytes(out_path, disk_buf, sizeof(disk_buf));
        ex_out_ok = (g_last && strstr(g_last, "\"ok\":true") && strstr(g_last, "\"exported\":true") &&
            dn == (long)strlen(export_text) && dn > 0 && memcmp(disk_buf, export_text, (size_t)dn) == 0 &&
            strstr(g_last, "明文") != NULL) ? 1 : 0;
        g_save_mode = 0;
    }
    free(draft_obj); free(prev_params); free(eparams); free(exp_esc);
    c.export_guard = (ex_in_ok && ex_cancel_ok && ex_out_ok && vault_layout_ok(v1)) ? 1 : 0;

    // Tamper current vault root with unknown plaintext file -> refresh/save fail closed, recover after removal
    call_method_json(fn, "v-tamper-r0", "refresh", "{}", app_utf8, main_state);
    const char *b0 = g_last ? strstr(g_last, "\"data\":") : NULL;
    char *snap_copy = (b0 && g_last && strstr(g_last, "\"ok\":true")) ? _strdup(b0) : NULL;
    wchar_t stray_w[2400]; _snwprintf(stray_w, 2400, L"%ls\\stray-injected.md", v1);
    int n_v1_t0 = count_files_all(v1);
    int w_tamper = write_small_file_w(stray_w, "plaintext injected outside encryption");
    call_method_json(fn, "v-tamper-r1", "refresh", "{}", app_utf8, main_state);
    int r_failed = g_last && strstr(g_last, "\"ok\":false");
    send_save_custom(fn, "v-tamper-save", "经历", "TAMPER_MUST_NOT_WRITE", "[]", NULL, app_utf8, main_state);
    int s_failed = g_last && strstr(g_last, "\"ok\":false");
    int count_kept = (count_files_all(v1) == n_v1_t0 + 1);
    DeleteFileW(stray_w);
    call_method_json(fn, "v-tamper-r2", "refresh", "{}", app_utf8, main_state);
    const char *b1 = g_last ? strstr(g_last, "\"data\":") : NULL;
    c.tamper_fail_closed = (w_tamper && r_failed && s_failed && count_kept && snap_copy && b1 &&
        g_last && strstr(g_last, "\"ok\":true") && strcmp(snap_copy, b1) == 0) ? 1 : 0;
    free(snap_copy);

    // U+FEFF leading password encoded raw; password without U+FEFF must not unlock
    uint64_t st_u = 0;
    const char *pw_uf = "\xEF\xBB\xBF" "桥接首字符FEFF密码一二三四五六";
    char vu_u[2048]; wide_to_utf8(v_ufeff, vu_u, sizeof(vu_u));
    reset_vault_prompts();
    strncpy(g_choose_dst, vu_u, sizeof(g_choose_dst) - 1u);
    strncpy(g_password_in, pw_uf, sizeof(g_password_in) - 1u);
    call_method_json(fn, "v-ufeff-create", "vault_create", "{}", app_utf8, &st_u);
    int uf_create = g_last && strstr(g_last, "\"ok\":true");
    close_core(&st_u); st_u = 0;
    set_choose_path_w(v_ufeff); g_unlock_mode = 1; strncpy(g_password_in, pw_uf, sizeof(g_password_in) - 1u);
    call_method_json(fn, "v-ufeff-open", "choose", "{}", app_utf8, &st_u);
    int uf_open = g_last && strstr(g_last, "\"ok\":true");
    close_core(&st_u); st_u = 0;
    strncpy(g_password_in, pw_uf + 3, sizeof(g_password_in) - 1u);
    call_method_json(fn, "v-ufeff-stripped", "choose", "{}", app_utf8, &st_u);
    int uf_stripped_bad = g_last && strstr(g_last, "\"ok\":false");
    close_core(&st_u);
    c.ufeff_pw = (uf_create && uf_open && uf_stripped_bad) ? 1 : 0;

    // Shutdown cleanup closes vault session and drops box; subsequent request starts fresh
    call_method_json(fn, "v-preclose-refresh", "refresh", "{}", app_utf8, main_state);
    int pre_close_ok = g_last && strstr(g_last, "\"ok\":true") && strstr(g_last, "\"folder\":\"v1\"");
    int cc1 = close_core(main_state);
    int after_first_close_zero = (*main_state == 0);
    int cc2 = close_core(main_state);
    int cc3 = close_core(main_state);
    send_save_custom(fn, "v-after-close-save", "经历", "AFTER_CLOSE_MUST_NOT_WRITE_VAULT", "[]", NULL, app_utf8, main_state);
    c.close_core = (pre_close_ok && cc1 == 0 && after_first_close_zero && cc2 == 0 && cc3 == 0 &&
        g_last && strstr(g_last, "\"ok\":false") && count_record_files(v1) == 0) ? 1 : 0;
    close_core(main_state);

    free(src_rec_before); free(src_guide_before);
    int total = c.empty_no_plain + c.legacy_open_marked + c.create + c.write_rev_link + c.plan_save + c.disk_no_plain +
        c.pwd_reopen + c.rec_unlock + c.wrong_pw_keep + c.switch_clean + c.migrate_ok + c.migrate_src_same +
        c.migrate_precheck + c.create_refusal + c.export_guard + c.tamper_fail_closed + c.ufeff_pw + c.close_core;
    snprintf(out_json, out_cap,
        "\"vault\":{\"emptyNoPlain\":%s,\"legacyMarkedAndMixRejected\":%s,\"create\":%s,\"writeRevLink\":%s,\"planSave\":%s,\"diskNoPlain\":%s,\"pwdReopen\":%s,\"recUnlock\":%s,\"wrongPwKeep\":%s,\"switchClean\":%s,\"migrateOk\":%s,\"migrateSrcSame\":%s,\"migratePrecheck\":%s,\"createRefusal\":%s,\"exportGuard\":%s,\"tamperFailClosed\":%s,\"ufeffPw\":%s,\"closeCore\":%s}",
        c.empty_no_plain ? "true" : "false", c.legacy_open_marked ? "true" : "false", c.create ? "true" : "false",
        c.write_rev_link ? "true" : "false", c.plan_save ? "true" : "false", c.disk_no_plain ? "true" : "false",
        c.pwd_reopen ? "true" : "false", c.rec_unlock ? "true" : "false", c.wrong_pw_keep ? "true" : "false",
        c.switch_clean ? "true" : "false", c.migrate_ok ? "true" : "false", c.migrate_src_same ? "true" : "false",
        c.migrate_precheck ? "true" : "false", c.create_refusal ? "true" : "false", c.export_guard ? "true" : "false",
        c.tamper_fail_closed ? "true" : "false", c.ufeff_pw ? "true" : "false", c.close_core ? "true" : "false");
    return total == 18;
}

int main(void) {

    wchar_t exe[2048];
    if (!GetModuleFileNameW(NULL, exe, 2048)) return 2;
    wchar_t *slash = wcsrchr(exe, L'\\');
    if (!slash) return 2;
    *slash = L'\0';
    wchar_t app_dir[2048];
    wcscpy(app_dir, exe);
    _snwprintf(g_guide_src_w, 2048, L"%ls\\%ls", app_dir, L"档案格式.md");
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
    seed_plain_guide_w(dir_a);
    seed_plain_guide_w(dir_b);
    HMODULE mod = LoadLibraryW(dll_path);
    if (!mod) {
        printf("{\"passed\":false,\"error\":\"load dll failed %lu\"}\n", (unsigned long)GetLastError());
        return 1;
    }
    handle_request_fn handle = (handle_request_fn)(void *)GetProcAddress(mod, "mylifeos_handle_request");
    vault_close_core_fn close_core = (vault_close_core_fn)(void *)GetProcAddress(mod, "mylifeos_close_core");
    if (!handle || !close_core) {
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

    wchar_t dir_ach[2048];
    _snwprintf(dir_ach, 2048, L"%ls\\dataAch", base);
    int ach_sub[8] = {0};
    int ach_file_delta = -99;
    int ach_flow_ok = achievement_bridge_flow(handle, dir_ach, app_utf8, &state, ach_sub, &ach_file_delta);

    int rs_sub[10] = {0};
    int rs_flow_ok = resume_bridge_flow(handle, base, app_dir, app_utf8, &state, rs_sub);

    int pl_sub[10] = {0};
    int pl_flow_ok = plan_bridge_flow(handle, base, &state, app_utf8, pl_sub);

    char vault_json[2560] = "";
    int vault_ok = vault_bridge_flow(handle, close_core, &state, base, app_utf8, vault_json, sizeof(vault_json));
    int passed = choose_a && choose_b_failed && save_stayed_a && big_save_ok && big_choose_ok && ach_flow_ok && ach_file_delta == 0 && rs_flow_ok && pl_flow_ok && vault_ok;
    printf("{\"passed\":%s,\"checks\":{\"chooseA\":%s,\"chooseBResponseDelivered\":%s,\"saveStayedInA\":%s,\"bigSaveResponse\":%s,\"bigChooseResponse\":%s,\"achChoose\":%s,\"achPrivateSaved\":%s,\"achSourceSaved\":%s,\"achDraftSaved\":%s,\"achRevisedSource\":%s,\"achStaleReview\":%s,\"achBadRejected\":%s,\"achManualReconfirmed\":%s,\"achRejectWroteNothing\":%s},\"rs\":{\"rsChoose\":%s,\"rsSourcesSaved\":%s,\"rsDraftSaved\":%s,\"rsPreview\":%s,\"rsPrivacyIsolated\":%s,\"rsUnconfirmedRejected\":%s,\"rsStalePreviewRejected\":%s,\"rsCancelClean\":%s,\"rsExportExactBytes\":%s,\"rsNoOverwriteAndIsolation\":%s},\"plan\":{\"plChoose\":%s,\"plCancelAndPreflightZeroWrite\":%s,\"plBatchExactKeys\":%s,\"plDiskLinksExact\":%s,\"plPartialFailureSkipsDeps\":%s,\"plRetryNoDuplicate\":%s,\"plUncertainRetryAllReused\":%s,\"plRefreshReadOnly\":%s,\"plReopenFreshSession\":%s,\"plOuterSessionIsolated\":%s},%s,\"bigSaveResponseBytes\":%zu,\"bigChooseResponseBytes\":%zu,\"recordsA\":%d,\"recordsB\":%d}\n",
        passed ? "true" : "false",
        choose_a ? "true" : "false",
        choose_b_failed ? "true" : "false",
        save_stayed_a ? "true" : "false",
        big_save_ok ? "true" : "false",
        big_choose_ok ? "true" : "false",
        ach_sub[0] ? "true" : "false",
        ach_sub[1] ? "true" : "false",
        ach_sub[2] ? "true" : "false",
        ach_sub[3] ? "true" : "false",
        ach_sub[4] ? "true" : "false",
        ach_sub[5] ? "true" : "false",
        ach_sub[6] ? "true" : "false",
        ach_sub[7] ? "true" : "false",
        ach_file_delta == 0 ? "true" : "false",
        rs_sub[0] ? "true" : "false", rs_sub[1] ? "true" : "false", rs_sub[2] ? "true" : "false", rs_sub[3] ? "true" : "false",
        rs_sub[4] ? "true" : "false", rs_sub[5] ? "true" : "false", rs_sub[6] ? "true" : "false", rs_sub[7] ? "true" : "false",
        rs_sub[8] ? "true" : "false", rs_sub[9] ? "true" : "false",
        pl_sub[0] ? "true" : "false", pl_sub[1] ? "true" : "false", pl_sub[2] ? "true" : "false", pl_sub[3] ? "true" : "false",
        pl_sub[4] ? "true" : "false", pl_sub[5] ? "true" : "false", pl_sub[6] ? "true" : "false", pl_sub[7] ? "true" : "false",
        pl_sub[8] ? "true" : "false", pl_sub[9] ? "true" : "false",
        vault_json, big_save_response, big_choose_response, count_record_files(dir_a), count_record_files(dir_b));
    free(g_last);
    return passed ? 0 : 1;
}
