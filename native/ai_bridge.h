#ifndef MYLIFEOS_AI_BRIDGE_H
#define MYLIFEOS_AI_BRIDGE_H

#include <stddef.h>
#include <stdint.h>
#include <windows.h>

#define MYLIFEOS_AI_MAX_BASE_URL 1024u
#define MYLIFEOS_AI_MAX_MODEL 256u
#define MYLIFEOS_AI_MAX_API_KEY 2048u
#define MYLIFEOS_AI_MAX_PROMPT_BYTES (16u * 1024u)
#define MYLIFEOS_AI_MAX_RESPONSE_BYTES (1024u * 1024u)
#define MYLIFEOS_AI_MAX_ACTIVE 4u

typedef struct AiConfigView {
    char baseUrl[MYLIFEOS_AI_MAX_BASE_URL + 1u];
    char model[MYLIFEOS_AI_MAX_MODEL + 1u];
    int hasKey;
} AiConfigView;

typedef int (*mylifeos_ai_emit_fn)(const char *json, size_t len);

int32_t mylifeos_ai_get_config(AiConfigView *out, char *error, size_t error_cap);
int32_t mylifeos_ai_configure(
    const char *baseUrl,
    const char *model,
    const char *apiKey,
    int apiKeyIsNull,
    AiConfigView *out,
    char *error,
    size_t error_cap
);

int32_t mylifeos_ai_init(HWND hwnd, UINT event_message, mylifeos_ai_emit_fn emit);
void mylifeos_ai_stop(HWND hwnd);
void mylifeos_ai_dispatch(uintptr_t lparam);
int32_t mylifeos_ai_chat(
    const char *id,
    const char *baseUrl,
    const char *model,
    const char *prompt,
    char *error,
    size_t error_cap
);
int32_t mylifeos_ai_cancel(const char *requestId);

#endif
