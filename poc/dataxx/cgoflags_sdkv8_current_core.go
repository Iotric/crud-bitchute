//go:build linux && amd64 && cgo && !kxxcard_r730s100

package fpgacard

// Build SDK v8 and the card archive against the same in-repo core used by
// internal/keyxxcore. The compatibility header only restores a declaration for
// a symbol that the current core still exports.

/*
#cgo CFLAGS: -include /opt/dataxx-poc/patches/dataxx_core_compat.h -I${SRCDIR}/../../../../keyxx.sdk/keyxx.sdk.v8/include -I${SRCDIR}/../../../../keyxx.sdk/keyxx.sdk.v8/card -I${SRCDIR}/../../../keyxx.core.c/include
#cgo LDFLAGS: ${SRCDIR}/../../../../keyxx.sdk/keyxx.sdk.v8/card/libkxx_card_v8.a ${SRCDIR}/../../../../keyxx.sdk/keyxx.sdk.v8/build-dataxx-maincore/libkeyxx_sdk_v8.a ${SRCDIR}/../../../keyxx.core.c/build/libkeyxx_core.a -laio -lpthread -lm
*/
import "C"
