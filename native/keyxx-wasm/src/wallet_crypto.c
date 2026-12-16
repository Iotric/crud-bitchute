#include "keyxx/sdk_types.h"

#include <errno.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define AWC_ABI_VERSION 1
#define AWC_ADDRESS_BYTES 42u
#define AWC_MAX_PUBLIC_KEY_BYTES (64u * 1024u * 1024u)
#define AWC_MAX_CIPHERTEXT_BYTES (1024u * 1024u)

#define AWC_OK 0
#define AWC_INVALID_ARGUMENT 1
#define AWC_INVALID_PUBLIC_KEY 2
#define AWC_OUT_OF_MEMORY 3
#define AWC_FILE_IO_ERROR 4
#define AWC_INVALID_ADDRESS 5
#define AWC_ENCRYPTION_FAILED 6
#define AWC_RANDOMNESS_FAILED 7
#define AWC_CIPHERTEXT_LIMIT 8

typedef struct {
    KxxOptIntPubkey public_key;
} AwcContext;

void awc_rng_reset(void);
int awc_rng_has_failed(void);

static int awc_hex(uint8_t c) {
    return (c >= (uint8_t)'0' && c <= (uint8_t)'9') ||
           (c >= (uint8_t)'a' && c <= (uint8_t)'f') ||
           (c >= (uint8_t)'A' && c <= (uint8_t)'F');
}

int awc_abi_version(void) {
    return AWC_ABI_VERSION;
}

int awc_create(const uint8_t *public_key, size_t public_key_len, void **context_out) {
    if (context_out == NULL) return AWC_INVALID_ARGUMENT;
    *context_out = NULL;
    if (public_key == NULL || public_key_len == 0u) return AWC_INVALID_PUBLIC_KEY;
    if (public_key_len > AWC_MAX_PUBLIC_KEY_BYTES) return AWC_INVALID_PUBLIC_KEY;

    AwcContext *context = (AwcContext *)calloc(1, sizeof(*context));
    if (context == NULL) return AWC_OUT_OF_MEMORY;

    /* Emscripten supplies an in-memory filesystem.  The temporary file never
       reaches a server filesystem and is removed immediately after parsing. */
    static unsigned long next_file_id = 0;
    char path[80];
    int path_len = snprintf(path, sizeof(path), "/accountly-wallet-pkb-%lu", next_file_id++);
    if (path_len <= 0 || (size_t)path_len >= sizeof(path)) {
        free(context);
        return AWC_FILE_IO_ERROR;
    }
    FILE *file = fopen(path, "wb");
    if (file == NULL) {
        free(context);
        return AWC_FILE_IO_ERROR;
    }
    size_t written = fwrite(public_key, 1u, public_key_len, file);
    int close_result = fclose(file);
    if (written != public_key_len || close_result != 0) {
        remove(path);
        free(context);
        return AWC_FILE_IO_ERROR;
    }

    int result = kxx_opt_load_int_pubkey_file(path, &context->public_key);
    remove(path);
    if (result != 0 || context->public_key.split == NULL) {
        kxx_opt_int_pubkey_free(&context->public_key);
        free(context);
        return AWC_INVALID_PUBLIC_KEY;
    }
    *context_out = context;
    return AWC_OK;
}

int awc_encrypt_wallet_address(void *opaque, const uint8_t *address, size_t address_len,
                               uint8_t **ciphertext_out, size_t *ciphertext_len_out) {
    if (ciphertext_out == NULL || ciphertext_len_out == NULL) return AWC_INVALID_ARGUMENT;
    *ciphertext_out = NULL;
    *ciphertext_len_out = 0u;
    AwcContext *context = (AwcContext *)opaque;
    if (context == NULL || address == NULL) return AWC_INVALID_ARGUMENT;
    if (address_len != AWC_ADDRESS_BYTES || address[0] != (uint8_t)'0' || address[1] != (uint8_t)'x') {
        return AWC_INVALID_ADDRESS;
    }

    char normalized[AWC_ADDRESS_BYTES + 1u];
    normalized[0] = '0';
    normalized[1] = 'x';
    normalized[AWC_ADDRESS_BYTES] = '\0';
    for (size_t i = 2u; i < AWC_ADDRESS_BYTES; i++) {
        if (!awc_hex(address[i])) return AWC_INVALID_ADDRESS;
        uint8_t c = address[i];
        normalized[i] = (char)((c >= (uint8_t)'A' && c <= (uint8_t)'F') ? c + 32u : c);
    }

    awc_rng_reset();
    KxxBytes ciphertext = {0};
    int result = kxx_cipher_string_encrypt_public_bytes(&ciphertext, normalized, &context->public_key);
    if (awc_rng_has_failed()) {
        free(ciphertext.data);
        return AWC_RANDOMNESS_FAILED;
    }
    if (result != 0) {
        free(ciphertext.data);
        return result == ENOMEM ? AWC_OUT_OF_MEMORY : AWC_ENCRYPTION_FAILED;
    }
    if (ciphertext.data == NULL || ciphertext.len == 0u || ciphertext.len > AWC_MAX_CIPHERTEXT_BYTES) {
        free(ciphertext.data);
        return AWC_CIPHERTEXT_LIMIT;
    }
    *ciphertext_out = ciphertext.data;
    *ciphertext_len_out = ciphertext.len;
    return AWC_OK;
}

void awc_free_bytes(uint8_t *bytes) {
    free(bytes);
}

void awc_destroy(void *opaque) {
    AwcContext *context = (AwcContext *)opaque;
    if (context == NULL) return;
    kxx_opt_int_pubkey_free(&context->public_key);
    memset(context, 0, sizeof(*context));
    free(context);
}
