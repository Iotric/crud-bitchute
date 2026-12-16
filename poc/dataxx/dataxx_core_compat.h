#ifndef DATAXX_CORE_COMPAT_H
#define DATAXX_CORE_COMPAT_H

#include <keyxx/optdict.h>

/* The current core exports this symbol; DataXX's cgo callers still require it. */
uint64_t kxx_opt_cipher_int_plain_id(const KxxOptIntCipher *cipher, const KxxOptDict *opt);

#endif
