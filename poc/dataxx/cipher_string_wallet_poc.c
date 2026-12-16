#include "keyxx/keyxx_core.h"

#include <stdio.h>
#include <string.h>

#define CHECK(expr)                                                        \
    do {                                                                   \
        if ((expr) != 0) {                                                 \
            fprintf(stderr, "operation failed: %s\n", #expr);            \
            goto cleanup;                                                  \
        }                                                                  \
    } while (0)

static void path_join(char *out, size_t out_len, const char *dir, const char *name) {
    snprintf(out, out_len, "%s/%s", dir, name);
}

static int expect_decrypted(const KxxCipherString *cipher,
                            const KxxOptIntPrivkey *sk,
                            const char *expected) {
    char *plain = NULL;
    int ok = 0;

    if (kxx_cipher_string_decrypt(cipher, sk, &plain) != 0) {
        fprintf(stderr, "controlled decrypt failed\n");
        goto cleanup;
    }
    if (strcmp(plain, expected) != 0) {
        fprintf(stderr, "controlled decrypt returned unexpected plaintext\n");
        goto cleanup;
    }
    ok = 1;

cleanup:
    kxx_string_free(plain);
    return ok;
}

static int expect_der_decrypted(const KxxBytes *der,
                                const KxxOptIntPrivkey *sk,
                                const char *expected) {
    char *plain = NULL;
    int ok = 0;

    if (kxx_cipher_string_decrypt_bytes(der->data, der->len, sk, &plain) != 0) {
        fprintf(stderr, "controlled DER decrypt failed\n");
        goto cleanup;
    }
    if (strcmp(plain, expected) != 0) {
        fprintf(stderr, "controlled DER decrypt returned unexpected plaintext\n");
        goto cleanup;
    }
    ok = 1;

cleanup:
    kxx_string_free(plain);
    return ok;
}

static int der_differs(const KxxBytes *left, const KxxBytes *right) {
    return left->len != right->len ||
           memcmp(left->data, right->data, left->len) != 0;
}

int main(int argc, char **argv) {
    static const char address_a[] = "0x0000000000000000000000000000000000000001";
    static const char address_b[] = "0x0000000000000000000000000000000000000002";

    int ret = 1;
    int equal = 0;
    char path[4096];
    KxxOptIntPrivkey sk = {0};
    KxxOptIntPubkey pk = {0};
    KxxOptDict opt = {0};
    KxxCipherString a1 = {0};
    KxxCipherString a2 = {0};
    KxxCipherString b = {0};
    KxxCipherString roundtrip = {0};
    KxxBytes der_a1 = {0};
    KxxBytes der_a2 = {0};
    KxxBytes der_b = {0};

    if (argc != 3) {
        fprintf(stderr, "usage: %s KEY_DIR OPT_DICT\n", argv[0]);
        return 2;
    }
    if (strlen(address_a) != 42 || strlen(address_b) != 42) {
        fprintf(stderr, "invalid built-in test address length\n");
        return 2;
    }

    path_join(path, sizeof(path), argv[1], "skb");
    CHECK(kxx_opt_load_int_privkey_file(path, &sk));
    path_join(path, sizeof(path), argv[1], "pkb");
    CHECK(kxx_opt_load_int_pubkey_file(path, &pk));
    CHECK(kxx_optdict_load_file(argv[2], &opt));

    if (pk.split == NULL) {
        fprintf(stderr, "public-key encryption material is incomplete\n");
        goto cleanup;
    }

    /* Fixed seed is for this public non-production PoC only, never for WASM. */
    kxx_seed(20261216);

    CHECK(kxx_cipher_string_encrypt_public(&a1, address_a, &pk));
    CHECK(kxx_cipher_string_encrypt_public(&a2, address_a, &pk));
    CHECK(kxx_cipher_string_encrypt_public(&b, address_b, &pk));

    CHECK(kxx_asn1_marshal_cipher_string(&a1, &der_a1));
    CHECK(kxx_asn1_marshal_cipher_string(&a2, &der_a2));
    CHECK(kxx_asn1_marshal_cipher_string(&b, &der_b));
    if (!der_differs(&der_a1, &der_a2)) {
        fprintf(stderr, "independent public encryptions produced identical DER\n");
        goto cleanup;
    }

    CHECK(kxx_asn1_unmarshal_cipher_string(der_a1.data, der_a1.len, &roundtrip));
    if (!expect_decrypted(&a2, &sk, address_a) ||
        !expect_decrypted(&roundtrip, &sk, address_a) ||
        !expect_der_decrypted(&der_b, &sk, address_b)) {
        goto cleanup;
    }

    CHECK(kxx_cipher_string_equal(&a1, &a2, &opt, &equal));
    if (equal != 1) {
        fprintf(stderr, "same-address ciphertexts were not equal\n");
        goto cleanup;
    }
    CHECK(kxx_cipher_string_equal(&a1, &roundtrip, &opt, &equal));
    if (equal != 1) {
        fprintf(stderr, "ASN.1 roundtrip changed equality semantics\n");
        goto cleanup;
    }
    CHECK(kxx_cipher_string_equal(&a1, &b, &opt, &equal));
    if (equal != 0) {
        fprintf(stderr, "different addresses compared equal\n");
        goto cleanup;
    }

    printf("WALLET_CIPHER_STRING_POC_OK address_chars=42 der_a1=%zu der_a2=%zu der_b=%zu\n",
           der_a1.len, der_a2.len, der_b.len);
    ret = 0;

cleanup:
    kxx_bytes_free(&der_b);
    kxx_bytes_free(&der_a2);
    kxx_bytes_free(&der_a1);
    kxx_cipher_string_free(&roundtrip);
    kxx_cipher_string_free(&b);
    kxx_cipher_string_free(&a2);
    kxx_cipher_string_free(&a1);
    kxx_optdict_free(&opt);
    kxx_opt_int_pubkey_free(&pk);
    kxx_opt_int_privkey_free(&sk);
    return ret;
}
