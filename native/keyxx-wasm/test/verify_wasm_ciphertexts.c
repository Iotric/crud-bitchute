#include "keyxx/keyxx_core.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int load_der(const char *directory, const char *name, KxxBytes *out) {
    char path[4096];
    int length = snprintf(path, sizeof(path), "%s/%s.der", directory, name);
    if (length <= 0 || (size_t)length >= sizeof(path)) return 1;
    return kxx_bytes_from_file(path, out);
}

static int decrypts_to(const KxxBytes *der, const KxxOptIntPrivkey *secret_key, const char *expected) {
    char *plaintext = NULL;
    int result = kxx_cipher_string_decrypt_bytes(der->data, der->len, secret_key, &plaintext);
    int matches = result == 0 && plaintext != NULL && strcmp(plaintext, expected) == 0;
    if (plaintext != NULL) {
        memset(plaintext, 0, strlen(plaintext));
        kxx_string_free(plaintext);
    }
    return matches;
}

static int equals_cipher(const KxxBytes *left, const KxxBytes *right, const KxxOptDict *opt, int expected) {
    KxxCipherString a = {0};
    KxxCipherString b = {0};
    int equal = 0;
    int result = kxx_asn1_unmarshal_cipher_string(left->data, left->len, &a);
    if (result == 0) result = kxx_asn1_unmarshal_cipher_string(right->data, right->len, &b);
    if (result == 0) result = kxx_cipher_string_equal(&a, &b, opt, &equal);
    kxx_cipher_string_free(&b);
    kxx_cipher_string_free(&a);
    return result == 0 && equal == expected;
}

int main(int argc, char **argv) {
    if (argc != 4) {
        fprintf(stderr, "usage: %s KEY_DIR OPT_DICT CIPHER_DIR\n", argv[0]);
        return 2;
    }
    static const char address[] = "0x0000000000000000000000000000000000000001";
    static const char uppercase_normalized[] = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd";
    static const char other[] = "0x0000000000000000000000000000000000000002";
    const char *names[] = {"a1", "a2", "a3", "upper", "b"};
    const char *expected[] = {address, address, address, uppercase_normalized, other};
    KxxBytes ciphers[5] = {{0}};
    KxxOptIntPrivkey secret_key = {0};
    KxxOptDict opt = {0};
    char path[4096];
    int status = 1;

    int length = snprintf(path, sizeof(path), "%s/skb", argv[1]);
    if (length <= 0 || (size_t)length >= sizeof(path)) return 2;
    if (kxx_opt_load_int_privkey_file(path, &secret_key) != 0 || kxx_optdict_load_file(argv[2], &opt) != 0) {
        fprintf(stderr, "controlled native fixture loading failed\n");
        goto cleanup;
    }
    for (size_t i = 0; i < 5; i++) {
        if (load_der(argv[3], names[i], &ciphers[i]) != 0 || !decrypts_to(&ciphers[i], &secret_key, expected[i])) {
            fprintf(stderr, "controlled decrypt validation failed for fixture %zu\n", i);
            goto cleanup;
        }
    }
    if (!equals_cipher(&ciphers[0], &ciphers[1], &opt, 1) ||
        !equals_cipher(&ciphers[0], &ciphers[2], &opt, 1) ||
        !equals_cipher(&ciphers[0], &ciphers[4], &opt, 0) ||
        !equals_cipher(&ciphers[3], &ciphers[4], &opt, 0)) {
        fprintf(stderr, "controlled equality validation failed\n");
        goto cleanup;
    }
    printf("WALLET_WASM_NATIVE_VERIFY_OK decrypted=5 same_address_equal=3 different_address_equal=0\n");
    status = 0;

cleanup:
    for (size_t i = 0; i < 5; i++) kxx_bytes_free(&ciphers[i]);
    kxx_optdict_free(&opt);
    kxx_opt_int_privkey_free(&secret_key);
    return status;
}
