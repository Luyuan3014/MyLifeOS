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

    wchar_t dir_ach[2048];
    _snwprintf(dir_ach, 2048, L"%ls\\dataAch", base);
    int ach_sub[8] = {0};
    int ach_file_delta = -99;
    int ach_flow_ok = achievement_bridge_flow(handle, dir_ach, app_utf8, &state, ach_sub, &ach_file_delta);

    int rs_sub[10] = {0};
    int rs_flow_ok = resume_bridge_flow(handle, base, app_dir, app_utf8, &state, rs_sub);

    int pl_sub[10] = {0};
    int pl_flow_ok = plan_bridge_flow(handle, base, &state, app_utf8, pl_sub);

    int passed = choose_a && choose_b_failed && save_stayed_a && big_save_ok && big_choose_ok && ach_flow_ok && ach_file_delta == 0 && rs_flow_ok && pl_flow_ok;
    printf("{\"passed\":%s,\"checks\":{\"chooseA\":%s,\"chooseBResponseDelivered\":%s,\"saveStayedInA\":%s,\"bigSaveResponse\":%s,\"bigChooseResponse\":%s,\"achChoose\":%s,\"achPrivateSaved\":%s,\"achSourceSaved\":%s,\"achDraftSaved\":%s,\"achRevisedSource\":%s,\"achStaleReview\":%s,\"achBadRejected\":%s,\"achManualReconfirmed\":%s,\"achRejectWroteNothing\":%s},\"rs\":{\"rsChoose\":%s,\"rsSourcesSaved\":%s,\"rsDraftSaved\":%s,\"rsPreview\":%s,\"rsPrivacyIsolated\":%s,\"rsUnconfirmedRejected\":%s,\"rsStalePreviewRejected\":%s,\"rsCancelClean\":%s,\"rsExportExactBytes\":%s,\"rsNoOverwriteAndIsolation\":%s},\"plan\":{\"plChoose\":%s,\"plCancelAndPreflightZeroWrite\":%s,\"plBatchExactKeys\":%s,\"plDiskLinksExact\":%s,\"plPartialFailureSkipsDeps\":%s,\"plRetryNoDuplicate\":%s,\"plUncertainRetryAllReused\":%s,\"plRefreshReadOnly\":%s,\"plReopenFreshSession\":%s,\"plOuterSessionIsolated\":%s},\"bigSaveResponseBytes\":%zu,\"bigChooseResponseBytes\":%zu,\"recordsA\":%d,\"recordsB\":%d}\n",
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
        big_save_response, big_choose_response, count_record_files(dir_a), count_record_files(dir_b));
    free(g_last);
    return passed ? 0 : 1;
}
