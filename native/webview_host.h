#ifndef MYLIFEOS_WEBVIEW_HOST_H
#define MYLIFEOS_WEBVIEW_HOST_H

#include <stddef.h>
#include <stdint.h>

#define MYLIFEOS_MAX_REQUEST_BYTES (16u * 1024u * 1024u)
#define MYLIFEOS_MAX_BODY_BYTES (8u * 1024u * 1024u)

int32_t mylifeos_publish_no_replace(
    const uint8_t *dir,
    size_t dir_len,
    const uint8_t *leaf,
    size_t leaf_len,
    const uint8_t *data,
    size_t data_len
);

int32_t mylifeos_host_run(void);
int32_t mylifeos_host_respond(const uint8_t *ptr, size_t len);
int64_t mylifeos_host_choose_folder(uint8_t *out, size_t out_len);
int32_t mylifeos_host_confirm_create(const uint8_t *message, size_t len);
int64_t mylifeos_host_save_file(const uint8_t *suggest, size_t suggest_len, uint8_t *out, size_t out_len);
int64_t mylifeos_host_choose_dir(const uint8_t *title, size_t title_len, uint8_t *out, size_t out_len);
int32_t mylifeos_host_confirm_warning(const uint8_t *title, size_t title_len, const uint8_t *message, size_t message_len);
int64_t mylifeos_host_password_prompt(const uint8_t *title, size_t title_len, const uint8_t *message, size_t message_len, uint8_t *out, size_t out_len);
int64_t mylifeos_host_unlock_prompt(const uint8_t *title, size_t title_len, const uint8_t *message, size_t message_len, int32_t *mode, uint8_t *out, size_t out_len);
int32_t mylifeos_host_show_recovery(const uint8_t *recovery, size_t recovery_len);

#endif
