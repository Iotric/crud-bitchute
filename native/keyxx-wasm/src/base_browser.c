#include "keyxx/base.h"

#include <inttypes.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if !defined(__EMSCRIPTEN__)
#  error "base_browser.c must only be compiled for WebAssembly with Emscripten"
#endif
#include <emscripten.h>

/* The browser PoC is deliberately single-threaded and has no seeded RNG state. */

/* Browser randomness must come from WebCrypto.  The native xorshift state and
   fixed default seed are deliberately absent from this build.  A failed draw is
   remembered and the public wrapper discards the whole encryption result. */
EM_JS(int, awc_webcrypto_fill, (uint8_t *dst, size_t len), {
    try {
        if (!globalThis.crypto || typeof globalThis.crypto.getRandomValues !== 'function') return 0;
        globalThis.crypto.getRandomValues(new Uint8Array(HEAPU8.buffer, dst, len));
        return 1;
    } catch (_) {
        return 0;
    }
});

static int awc_rng_failed = 0;

void awc_rng_reset(void) {
    awc_rng_failed = 0;
}

int awc_rng_has_failed(void) {
    return awc_rng_failed;
}

static uint64_t kxx_next_u64(void) {
    uint8_t bytes[8];
    uint64_t value = 0;
    if (awc_webcrypto_fill(bytes, sizeof(bytes)) != 1) {
        awc_rng_failed = 1;
        return 0;
    }
    for (size_t i = 0; i < sizeof(bytes); i++) value |= ((uint64_t)bytes[i]) << (8u * i);
    return value;
}

void kxx_seed(uint64_t seed) {
    (void)seed;
}

void kxx_seed_thread(uint64_t seed) {
    (void)seed;
}

uint64_t kxx_rand_u64(void) {
    return kxx_next_u64();
}

int kxx_rand_int(int max_exclusive) {
    if (max_exclusive <= 0) return 0;
    const uint64_t bound = (uint64_t)max_exclusive;
    const uint64_t threshold = (uint64_t)(0u - bound) % bound;
    uint64_t value;
    do {
        value = kxx_next_u64();
        if (awc_rng_failed) return 0;
    } while (value < threshold);
    return (int)(value % bound);
}

KxxIntMat kxx_int_mat_new(size_t rows, size_t cols) {
    KxxIntMat mat;
    mat.rows = rows;
    mat.cols = cols;
    mat.data = (int *)calloc(rows * cols, sizeof(int));
    return mat;
}

KxxIntTensor3 kxx_int_tensor3_new(size_t d0, size_t d1, size_t d2) {
    KxxIntTensor3 t;
    t.d0 = d0;
    t.d1 = d1;
    t.d2 = d2;
    t.data = (int *)calloc(d0 * d1 * d2, sizeof(int));
    return t;
}

KxxIntTensor4 kxx_int_tensor4_new(size_t d0, size_t d1, size_t d2, size_t d3) {
    KxxIntTensor4 t;
    t.d0 = d0;
    t.d1 = d1;
    t.d2 = d2;
    t.d3 = d3;
    t.data = (int *)calloc(d0 * d1 * d2 * d3, sizeof(int));
    return t;
}

KxxI64Tensor3 kxx_i64_tensor3_new(size_t d0, size_t d1, size_t d2) {
    KxxI64Tensor3 t;
    t.d0 = d0;
    t.d1 = d1;
    t.d2 = d2;
    t.data = (int64_t *)calloc(d0 * d1 * d2, sizeof(int64_t));
    return t;
}

KxxDoubleMat kxx_double_mat_new(size_t rows, size_t cols) {
    KxxDoubleMat mat;
    mat.rows = rows;
    mat.cols = cols;
    mat.data = (double *)calloc(rows * cols, sizeof(double));
    return mat;
}

KxxU16Mat kxx_u16_mat_new(size_t rows, size_t cols) {
    KxxU16Mat mat;
    mat.rows = rows;
    mat.cols = cols;
    mat.data = (uint16_t *)calloc(rows * cols, sizeof(uint16_t));
    return mat;
}

KxxDoubleTensor3 kxx_double_tensor3_new(size_t d0, size_t d1, size_t d2) {
    KxxDoubleTensor3 t;
    t.d0 = d0;
    t.d1 = d1;
    t.d2 = d2;
    t.data = (double *)calloc(d0 * d1 * d2, sizeof(double));
    return t;
}

void kxx_int_mat_free(KxxIntMat *mat) {
    if (mat == NULL) {
        return;
    }
    free(mat->data);
    mat->data = NULL;
    mat->rows = 0;
    mat->cols = 0;
}

void kxx_int_tensor3_free(KxxIntTensor3 *t) {
    if (t == NULL) {
        return;
    }
    free(t->data);
    t->data = NULL;
    t->d0 = 0;
    t->d1 = 0;
    t->d2 = 0;
}

void kxx_int_tensor4_free(KxxIntTensor4 *t) {
    if (t == NULL) return;
    free(t->data);
    t->data = NULL;
    t->d0 = 0;
    t->d1 = 0;
    t->d2 = 0;
    t->d3 = 0;
}

void kxx_i64_tensor3_free(KxxI64Tensor3 *t) {
    if (t == NULL) return;
    free(t->data);
    t->data = NULL;
    t->d0 = 0;
    t->d1 = 0;
    t->d2 = 0;
}

void kxx_cipher_tensor4_free(KxxCipherTensor4 *t) {
    if (t == NULL) return;
    free(t->data);
    free(t->x_data);
    free(t->a_data);
    t->data = NULL;
    t->x_data = NULL;
    t->a_data = NULL;
    t->cipher_rows = 0;
    t->cipher_cols = 0;
    t->cipher_a_len = 0;
    t->d0 = 0;
    t->d1 = 0;
    t->d2 = 0;
    t->d3 = 0;
}

void kxx_cipherb_tensor3_free(KxxCipherBTensor3 *t) {
    if (t == NULL) return;
    free(t->data);
    free(t->x_data);
    free(t->a_data);
    free(t->b_data);
    t->data = NULL;
    t->x_data = NULL;
    t->a_data = NULL;
    t->b_data = NULL;
    t->cipher_rows = 0;
    t->cipher_cols = 0;
    t->d0 = 0;
    t->d1 = 0;
    t->d2 = 0;
}

void kxx_double_mat_free(KxxDoubleMat *mat) {
    if (mat == NULL) {
        return;
    }
    free(mat->data);
    mat->data = NULL;
    mat->rows = 0;
    mat->cols = 0;
}

void kxx_u16_mat_free(KxxU16Mat *mat) {
    if (mat == NULL) {
        return;
    }
    free(mat->data);
    mat->data = NULL;
    mat->rows = 0;
    mat->cols = 0;
}

void kxx_double_tensor3_free(KxxDoubleTensor3 *t) {
    if (t == NULL) {
        return;
    }
    free(t->data);
    t->data = NULL;
    t->d0 = 0;
    t->d1 = 0;
    t->d2 = 0;
}

void kxx_bytes_mat_free(KxxBytesMat *mat) {
    if (mat == NULL) {
        return;
    }
    if (mat->data != NULL) {
        for (size_t i = 0; i < mat->rows * mat->cols; i++) {
            free(mat->data[i].data);
        }
    }
    free(mat->data);
    mat->data = NULL;
    mat->rows = 0;
    mat->cols = 0;
}

void kxx_bytes_tensor3_free(KxxBytesTensor3 *t) {
    if (t == NULL) {
        return;
    }
    if (t->data != NULL) {
        for (size_t i = 0; i < t->d0 * t->d1 * t->d2; i++) {
            free(t->data[i].data);
        }
    }
    free(t->data);
    t->data = NULL;
    t->d0 = 0;
    t->d1 = 0;
    t->d2 = 0;
}

int kxx_mat_get(const KxxIntMat *mat, size_t row, size_t col) {
    if (mat == NULL || mat->data == NULL || row >= mat->rows || col >= mat->cols) {
        return 0;
    }
    return mat->data[row * mat->cols + col];
}

void kxx_mat_set(KxxIntMat *mat, size_t row, size_t col, int value) {
    if (mat == NULL || mat->data == NULL || row >= mat->rows || col >= mat->cols) {
        return;
    }
    mat->data[row * mat->cols + col] = value;
}

int kxx_t3_get(const KxxIntTensor3 *t, size_t i, size_t j, size_t k) {
    if (t == NULL || t->data == NULL || i >= t->d0 || j >= t->d1 || k >= t->d2) {
        return 0;
    }
    return t->data[(i * t->d1 + j) * t->d2 + k];
}

void kxx_t3_set(KxxIntTensor3 *t, size_t i, size_t j, size_t k, int value) {
    if (t == NULL || t->data == NULL || i >= t->d0 || j >= t->d1 || k >= t->d2) {
        return;
    }
    t->data[(i * t->d1 + j) * t->d2 + k] = value;
}

int kxx_t4_get(const KxxIntTensor4 *t, size_t i, size_t j, size_t k, size_t l) {
    if (t == NULL || t->data == NULL || i >= t->d0 || j >= t->d1 || k >= t->d2 || l >= t->d3) {
        return 0;
    }
    return t->data[((i * t->d1 + j) * t->d2 + k) * t->d3 + l];
}

KxxI64Mat kxx_i64_mat_new(size_t rows, size_t cols) {
    KxxI64Mat m;
    m.rows = rows;
    m.cols = cols;
    m.data = (rows * cols) == 0 ? NULL : (int64_t *)calloc(rows * cols, sizeof(int64_t));
    if (m.data == NULL && rows * cols != 0) exit(70);
    return m;
}

int64_t kxx_i64_mat_get(const KxxI64Mat *mat, size_t row, size_t col) {
    return mat->data[row * mat->cols + col];
}

void kxx_i64_mat_set(KxxI64Mat *mat, size_t row, size_t col, int64_t value) {
    mat->data[row * mat->cols + col] = value;
}

void kxx_i64_mat_free(KxxI64Mat *mat) {
    if (mat == NULL) return;
    free(mat->data);
    mat->data = NULL;
    mat->rows = 0;
    mat->cols = 0;
}

int64_t kxx_i64_t3_get(const KxxI64Tensor3 *t, size_t i, size_t j, size_t k) {
    if (t == NULL || t->data == NULL || i >= t->d0 || j >= t->d1 || k >= t->d2) {
        return 0;
    }
    return t->data[(i * t->d1 + j) * t->d2 + k];
}

double kxx_dmat_get(const KxxDoubleMat *mat, size_t row, size_t col) {
    if (mat == NULL || mat->data == NULL || row >= mat->rows || col >= mat->cols) {
        return 1.0;
    }
    return mat->data[row * mat->cols + col];
}

void kxx_dmat_set(KxxDoubleMat *mat, size_t row, size_t col, double value) {
    if (mat == NULL || mat->data == NULL || row >= mat->rows || col >= mat->cols) {
        return;
    }
    mat->data[row * mat->cols + col] = value;
}

static int64_t mod_pos(int64_t x, int64_t q) {
    if (q == 0) {
        return x;
    }
    int64_t r = x % q;
    return r < 0 ? r + q : r;
}

/* q is 2^32 + 15 in production, so residues need 33 bits and their product
   needs 65.  Both overflow the int/int64 the legacy layer used to assume. */
static uint64_t rand_below_u64(uint64_t n) {
    if (n == 0) return 0;
    return kxx_next_u64() % n;
}

int64_t kxx_multi_gf(int64_t x, int64_t y, int64_t q) {
    if (q == 0) return x * y;
    __uint128_t z = (__uint128_t)(uint64_t)mod_pos(x, q) * (__uint128_t)(uint64_t)mod_pos(y, q);
    return (int64_t)(uint64_t)(z % (__uint128_t)(uint64_t)q);
}

int64_t kxx_add_gf(int64_t x, int64_t y, int64_t q) {
    return mod_pos(x + y, q);
}

int64_t kxx_sub_gf(int64_t x, int64_t y, int64_t q) {
    return mod_pos(x - y, q);
}

int64_t kxx_reverse_gf(int64_t x, int64_t q) {
    int64_t t = 0;
    int64_t new_t = 1;
    int64_t r = q;
    int64_t new_r = mod_pos(x, q);
    while (new_r != 0) {
        int64_t quotient = r / new_r;
        int64_t tmp_t = t - quotient * new_t;
        t = new_t;
        new_t = tmp_t;
        int64_t tmp_r = r - quotient * new_r;
        r = new_r;
        new_r = tmp_r;
    }
    if (r > 1) {
        return 0;
    }
    return mod_pos(t, q);
}

int64_t kxx_divide_gf(int64_t x, int64_t y, int64_t q) {
    return kxx_multi_gf(x, kxx_reverse_gf(y, q), q);
}

static uint32_t rotl32(uint32_t x, int n) {
    return (x << n) | (x >> (32 - n));
}

static uint32_t sm3_p0(uint32_t x) {
    return x ^ rotl32(x, 9) ^ rotl32(x, 17);
}

static uint32_t sm3_p1(uint32_t x) {
    return x ^ rotl32(x, 15) ^ rotl32(x, 23);
}

static const uint32_t sm3_t[64] = {
    0x79CC4519,0xF3988A32,0xE7311465,0xCE6228CB,0x9CC45197,0x3988A32F,0x7311465E,0xE6228CBC,
    0xCC451979,0x988A32F3,0x311465E7,0x6228CBCE,0xC451979C,0x88A32F39,0x11465E73,0x228CBCE6,
    0x9D8A7A87,0x3B14F50F,0x7629EA1E,0xEC53D43C,0xD8A7A879,0xB14F50F3,0x629EA1E7,0xC53D43CE,
    0x8A7A879D,0x14F50F3B,0x29EA1E76,0x53D43CEC,0xA7A879D8,0x4F50F3B1,0x9EA1E762,0x3D43CEC5,
    0x7A879D8A,0xF50F3B14,0xEA1E7629,0xD43CEC53,0xA879D8A7,0x50F3B14F,0xA1E7629E,0x43CEC53D,
    0x879D8A7A,0x0F3B14F5,0x1E7629EA,0x3CEC53D4,0x79D8A7A8,0xF3B14F50,0xE7629EA1,0xCEC53D43,
    0x9D8A7A87,0x3B14F50F,0x7629EA1E,0xEC53D43C,0xD8A7A879,0xB14F50F3,0x629EA1E7,0xC53D43CE,
    0x8A7A879D,0x14F50F3B,0x29EA1E76,0x53D43CEC,0xA7A879D8,0x4F50F3B1,0x9EA1E762,0x3D43CEC5
};

void kxx_sm3_hash(const uint8_t *msg, size_t len, uint8_t out[32]) {
    uint32_t v[8] = {0x7380166F,0x4914B2B9,0x172442D7,0xDA8A0600,0xA96F30BC,0x163138AA,0xE38DEE4D,0xB0FB0E4E};
    uint64_t bitlen = (uint64_t)len * 8;
    size_t total = len + 1 + 8;
    while (total % 64) total++;
    uint8_t *buf = (uint8_t *)calloc(total, 1);
    if (buf == NULL) {
        memset(out, 0, 32u);
        return;
    }
    memcpy(buf, msg, len);
    buf[len] = 0x80;
    for (int i = 0; i < 8; i++) buf[total - 1 - i] = (uint8_t)(bitlen >> (8 * i));
    for (size_t off = 0; off < total; off += 64) {
        uint32_t w[68];
        for (int j = 0; j < 16; j++) {
            w[j] = ((uint32_t)buf[off + 4 * j] << 24) |
                   ((uint32_t)buf[off + 4 * j + 1] << 16) |
                   ((uint32_t)buf[off + 4 * j + 2] << 8) |
                   (uint32_t)buf[off + 4 * j + 3];
        }
        for (int j = 16; j < 68; j++) {
            w[j] = sm3_p1(w[j - 16] ^ w[j - 9] ^ rotl32(w[j - 3], 15)) ^ rotl32(w[j - 13], 7) ^ w[j - 6];
        }
        uint32_t a = v[0], b = v[1], c = v[2], d = v[3], e = v[4], f = v[5], g = v[6], h = v[7];
        for (int j = 0; j < 64; j++) {
            uint32_t a12 = rotl32(a, 12);
            uint32_t ss1 = rotl32(a12 + e + sm3_t[j], 7);
            uint32_t ss2 = ss1 ^ a12;
            uint32_t w1 = w[j] ^ w[j + 4];
            uint32_t ff = j < 16 ? (a ^ b ^ c) : ((a & b) | (a & c) | (b & c));
            uint32_t gg = j < 16 ? (e ^ f ^ g) : ((e & f) | ((~e) & g));
            uint32_t tt1 = ff + d + ss2 + w1;
            uint32_t tt2 = gg + h + ss1 + w[j];
            d = c;
            c = rotl32(b, 9);
            b = a;
            a = tt1;
            h = g;
            g = rotl32(f, 19);
            f = e;
            e = sm3_p0(tt2);
        }
        v[0] ^= a; v[1] ^= b; v[2] ^= c; v[3] ^= d;
        v[4] ^= e; v[5] ^= f; v[6] ^= g; v[7] ^= h;
    }
    free(buf);
    for (int i = 0; i < 8; i++) {
        out[4 * i] = (uint8_t)(v[i] >> 24);
        out[4 * i + 1] = (uint8_t)(v[i] >> 16);
        out[4 * i + 2] = (uint8_t)(v[i] >> 8);
        out[4 * i + 3] = (uint8_t)v[i];
    }
}

static void hash_input_string(char *out, size_t out_len, int x, uint64_t key) {
    snprintf(out, out_len, "%" PRIu64 "%d", key, x);
}

uint64_t kxx_get_hash_f_u64(uint64_t x, uint64_t key, uint64_t q) {
    if (q <= 1) return 0;
    char s[128];
    uint8_t h[32];
    snprintf(s, sizeof(s), "%" PRIu64 "%" PRIu64, key, x);
    kxx_sm3_hash((const uint8_t *)s, strlen(s), h);
    uint64_t fx = 0;
    for (int i = 7; i >= 0; i--) fx = (fx << 8) | h[i];
    return (fx / 100000000ull) % (q - 1) + 1;
}

int64_t kxx_get_hash_f(int64_t x, uint64_t key, int64_t q) {
    char s[128];
    uint8_t h[32];
    hash_input_string(s, sizeof(s), x, key);
    kxx_sm3_hash((const uint8_t *)s, strlen(s), h);
    uint64_t fx = 0;
    for (int i = 7; i >= 0; i--) fx = (fx << 8) | h[i];
    return (int64_t)((fx / 100000000ull) % (uint64_t)(q - 1) + 1);
}

int kxx_get_hash_fb(int64_t x, uint64_t key, int64_t q) {
    (void)q;
    (void)q;
    char s[128];
    uint8_t h[32];
    hash_input_string(s, sizeof(s), x, key);
    kxx_sm3_hash((const uint8_t *)s, strlen(s), h);
    uint64_t v = 0;
    for (int i = 7; i >= 0; i--) v = (v << 8) | h[i];
    return (int)(((uint32_t)v) ^ 0xffffffffu);
}

int kxx_get_h(const KxxComputekey *ck, int x, int y, int n, int p) {
    int k = (ck != NULL && ck->key != NULL && ck->key_len > 0) ? ck->key[(size_t)n % ck->key_len] : n + 1;
    return mod_pos(x + y + k, p);
}

int kxx_get_hr(const KxxComputekey *ck, int x, int y, int n, int p) {
    int k = (ck != NULL && ck->key != NULL && ck->key_len > 0) ? ck->key[(size_t)n % ck->key_len] : n + 1;
    return mod_pos(x - y - k, p);
}

int kxx_get_htk(const int *tk, size_t tk_len, int x, int y, int n, int p) {
    int k = (tk != NULL && tk_len > 0) ? tk[(size_t)n % tk_len] : n + 1;
    return mod_pos(x + y + k, p);
}

int kxx_get_htkr(const int *tk, size_t tk_len, int x, int y, int n, int p) {
    int k = (tk != NULL && tk_len > 0) ? tk[(size_t)n % tk_len] : n + 1;
    return mod_pos(x - y - k, p);
}


/* ---------------------------------------------------------------------------
   Deterministic acos, ported from Go's math.Asin / math.Atan (asin.go,
   atan.go).  Needed because kxx_cal_tn below evaluates the Chebyshev
   polynomial as cos(n * acos(x)) with n on the order of 4.2e13.  At that
   magnitude one ulp of the product is ~1.5e-5 radians, so a 1-ulp difference
   in acos -- which is all it takes to be a different, equally valid libm --
   moves the cosine in the third decimal place.

   That is exactly what happened: glibc's acos and Apple's acos disagree by one
   ulp on some inputs, and the amplification turned that into 6+2 decrypting as
   7.9954 on linux/x86-64 while macOS/arm64 gave 8.  The dictionary is built by
   the Go SDK, whose math package is pure Go and therefore bit-identical on
   every platform, so Go's value is the reference and the platform libm is the
   odd one out.  This is pure arithmetic plus sqrt (correctly rounded per
   IEEE-754), so it reproduces Go everywhere.

   Note this does not make the formula well conditioned -- it is still
   ill-conditioned by ~13 orders of magnitude, and any future change to how n
   is derived will move every ciphertext.  It makes it *reproducible*, which is
   what correctness against a pre-built dictionary requires.
   --------------------------------------------------------------------------- */
#define KXX_PI 3.14159265358979323846264338327950288419716939937510582097494459

static double kxx_xatan(double x) {
    const double P0 = -8.750608600031904122785e-01;
    const double P1 = -1.615753718733365076637e+01;
    const double P2 = -7.500855792314704667340e+01;
    const double P3 = -1.228866684490136173410e+02;
    const double P4 = -6.485021904942025371773e+01;
    const double Q0 = +2.485846490142306297962e+01;
    const double Q1 = +1.650270098316988542046e+02;
    const double Q2 = +4.328810604912902668951e+02;
    const double Q3 = +4.853903996359136964868e+02;
    const double Q4 = +1.945506571482613964425e+02;
    double z = x * x;
    z = z * ((((P0*z+P1)*z+P2)*z+P3)*z + P4) / (((((z+Q0)*z+Q1)*z+Q2)*z+Q3)*z + Q4);
    z = x*z + x;
    return z;
}

static double kxx_satan(double x) {
    const double Morebits = 6.123233995736765886130e-17;
    const double Tan3pio8 = 2.41421356237309504880;
    if (x <= 0.66) return kxx_xatan(x);
    if (x > Tan3pio8) return KXX_PI/2 - kxx_xatan(1/x) + Morebits;
    return KXX_PI/4 + kxx_xatan((x-1)/(x+1)) + 0.5*Morebits;
}

static double kxx_asin_det(double x) {
    if (x == 0) return x;
    int sign = 0;
    if (x < 0) { x = -x; sign = 1; }
    if (x > 1) return (double)NAN;
    double temp = sqrt(1 - x*x);
    if (x > 0.7) temp = KXX_PI/2 - kxx_satan(temp/x);
    else         temp = kxx_satan(x/temp);
    return sign ? -temp : temp;
}

static double kxx_acos_det(double x) { return KXX_PI/2 - kxx_asin_det(x); }

static double kxx_cal_tn(int64_t n, double x) {
    /* kxx_acos_det, not the platform acos -- see the note above it. */
    return cos((double)n * kxx_acos_det(x));
}

static double kxx_cal_f(int64_t n, double x, double y, double z, double delta) {
    return (kxx_cal_tn(n, 1.0 / (x + y)) + 1.0) / 2.0 * z + delta;
}

double kxx_get_2bezier_y(double x, const double *point_x, const double *point_y, size_t len) {
    (void)point_x;
    if (point_y == NULL || len < 6) {
        return 1.0;
    }
    int64_t n = (int64_t)(point_y[2] * 100000000000.0);
    double y = point_y[3];
    double z = point_y[4];
    double delta = point_y[5] * 10.0;
    return kxx_cal_f(n, x, y, z, delta);
}

uint32_t kxx_get_h_real_mix(uint32_t x, uint32_t y, uint32_t n, int32_t p) {
    if (p <= 0) {
        return 0;
    }
    /* Two odd multipliers so x and y land on different bit patterns, then an
       xorshift-multiply avalanche so the low bits depend on all of the input.
       Affine in neither argument, which is the whole point. */
    uint32_t v = x * 0x9E3779B1u + y * 0x85EBCA77u + n * 0xC2B2AE3Du;
    v ^= v >> 15;
    v *= 0x2545F491u;
    v ^= v >> 13;
    v *= 0x27D4EB2Fu;
    v ^= v >> 16;
    return v % (uint32_t)p;
}

double kxx_get_h_real(double x, double y, uint16_t n, int32_t p) {
    if (p <= 0) {
        return 0;
    }
    double z = fmod(x + y + (double)n, (double)p);
    return z < 0 ? z + p : z;
}

uint16_t kxx_get_h_u16(uint16_t x, uint16_t y, uint16_t n, uint16_t p) {
    if (p == 0) {
        return 0;
    }
    return (uint16_t)(((uint32_t)x + (uint32_t)y + (uint32_t)n) % p);
}

KxxCipher kxx_cipher_new(size_t m, size_t n) {
    KxxCipher c;
    c.a = (uint64_t *)calloc(m, sizeof(uint64_t));
    c.a_len = m;
    c.x = kxx_int_mat_new(m, n);
    return c;
}

void kxx_cipher_free(KxxCipher *cipher) {
    if (cipher == NULL) {
        return;
    }
    free(cipher->a);
    cipher->a = NULL;
    cipher->a_len = 0;
    kxx_int_mat_free(&cipher->x);
}

void kxx_cipher_gen_rand(KxxCipher *cipher, size_t m, size_t n, int64_t q, int p) {
    *cipher = kxx_cipher_new(m, n);
    for (size_t i = 0; i < m; i++) {
        cipher->a[i] = 1 + rand_below_u64((uint64_t)q - 1u);
        for (size_t j = 0; j < n; j++) {
            kxx_mat_set(&cipher->x, i, j, 1 + kxx_rand_int(p - 1));
        }
    }
}

void kxx_cipher_gen_rand_zero(KxxCipher *cipher, size_t m, size_t n, int64_t q, int p) {
    (void)q;
    *cipher = kxx_cipher_new(m, n);
    for (size_t i = 0; i < m; i++) {
        cipher->a[i] = 0;
        for (size_t j = 0; j < n; j++) {
            kxx_mat_set(&cipher->x, i, j, 1 + kxx_rand_int(p - 1));
        }
    }
}

KxxCipher kxx_cipher_clone(const KxxCipher *cipher) {
    KxxCipher c = kxx_cipher_new(cipher->x.rows, cipher->x.cols);
    memcpy(c.a, cipher->a, cipher->a_len * sizeof(uint64_t));
    memcpy(c.x.data, cipher->x.data, cipher->x.rows * cipher->x.cols * sizeof(int));
    return c;
}

KxxCipherPart kxx_cipher_get_part(const KxxCipher *cipher, size_t index) {
    KxxCipherPart p;
    p.x_len = cipher->x.cols;
    p.x = (int *)calloc(p.x_len, sizeof(int));
    p.a = cipher->a[index];
    for (size_t j = 0; j < p.x_len; j++) {
        p.x[j] = kxx_mat_get(&cipher->x, index, j);
    }
    return p;
}

void kxx_cipher_set_part(KxxCipher *cipher, size_t index, const KxxCipherPart *part) {
    cipher->a[index] = part->a;
    for (size_t j = 0; j < part->x_len; j++) {
        kxx_mat_set(&cipher->x, index, j, part->x[j]);
    }
}

void kxx_cipher_part_free(KxxCipherPart *part) {
    if (part == NULL) {
        return;
    }
    free(part->x);
    part->x = NULL;
    part->x_len = 0;
}

KxxCipherB kxx_cipherb_new(size_t m, size_t n) {
    KxxCipherB c;
    c.a = (int *)calloc(m, sizeof(int));
    c.b = (int *)calloc(m, sizeof(int));
    c.len = m;
    c.x = kxx_int_mat_new(m, n);
    c.c = 0;
    return c;
}

void kxx_cipherb_free(KxxCipherB *cipher) {
    if (cipher == NULL) {
        return;
    }
    free(cipher->a);
    free(cipher->b);
    cipher->a = NULL;
    cipher->b = NULL;
    cipher->len = 0;
    cipher->c = 0;
    kxx_int_mat_free(&cipher->x);
}

void kxx_cipherb_gen_rand(KxxCipherB *cipher, size_t m, size_t n, int64_t q, int p) {
    (void)q; /* a and b are bit-masks, not residues: see the note below */
    *cipher = kxx_cipherb_new(m, n);
    for (size_t i = 0; i < m; i++) {
        /* a and b are 32-bit selector masks here, not residues: the binary
           decode is ((a & x) ^ b) & zb, pure bitwise, and kxx_get_hash_fb
           ignores q entirely.  Bounding them by q was a category error -- with q
           truncated to 15 it left 28 of 32 plaintext bits in the public c. */
        cipher->a[i] = (int)(uint32_t)kxx_next_u64();
        cipher->b[i] = (int)(uint32_t)kxx_next_u64();
        for (size_t j = 0; j < n; j++) {
            kxx_mat_set(&cipher->x, i, j, 1 + kxx_rand_int(p - 1));
        }
    }
}

void kxx_cipherb_gen_rand_zero(KxxCipherB *cipher, size_t m, size_t n, int64_t q, int p) {
    (void)q;
    *cipher = kxx_cipherb_new(m, n);
    for (size_t i = 0; i < m; i++) {
        cipher->a[i] = 0;
        cipher->b[i] = 0;
        for (size_t j = 0; j < n; j++) {
            kxx_mat_set(&cipher->x, i, j, 1 + kxx_rand_int(p - 1));
        }
    }
}

KxxCipherB kxx_cipherb_clone(const KxxCipherB *cipher) {
    KxxCipherB c = kxx_cipherb_new(cipher->x.rows, cipher->x.cols);
    memcpy(c.a, cipher->a, cipher->len * sizeof(int));
    memcpy(c.b, cipher->b, cipher->len * sizeof(int));
    memcpy(c.x.data, cipher->x.data, cipher->x.rows * cipher->x.cols * sizeof(int));
    c.c = cipher->c;
    return c;
}

KxxCipherPartB kxx_cipherb_get_part(const KxxCipherB *cipher, size_t index) {
    KxxCipherPartB p;
    p.x_len = cipher->x.cols;
    p.x = (int *)calloc(p.x_len, sizeof(int));
    p.a = cipher->a[index];
    p.b = cipher->b[index];
    for (size_t j = 0; j < p.x_len; j++) {
        p.x[j] = kxx_mat_get(&cipher->x, index, j);
    }
    return p;
}

void kxx_cipherb_set_part(KxxCipherB *cipher, size_t index, const KxxCipherPartB *part) {
    cipher->a[index] = part->a;
    cipher->b[index] = part->b;
    for (size_t j = 0; j < part->x_len; j++) {
        kxx_mat_set(&cipher->x, index, j, part->x[j]);
    }
}

void kxx_cipher_partb_free(KxxCipherPartB *part) {
    if (part == NULL) {
        return;
    }
    free(part->x);
    part->x = NULL;
    part->x_len = 0;
}
