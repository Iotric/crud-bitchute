#!/usr/bin/env bash
set -euo pipefail

CC=${CC:-clang}
CORE_DIR=${CORE_DIR:-/opt/dataxx-poc/src/keyxx.core.c}
SDK_DIR=${SDK_DIR:-/opt/dataxx-poc/keyxx.sdk/keyxx.sdk.v8}
BUILD_DIR="$SDK_DIR/build-dataxx-maincore"
COMMON_FLAGS=(-O2 -g -Wall -Wextra -Wpedantic -ffp-contract=fast -mfma)
COMMON_INCLUDES=(-I"$SDK_DIR/include" -I"$CORE_DIR/include")

mkdir -p "$BUILD_DIR"

"$CC" "${COMMON_FLAGS[@]}" -std=c11 \
  -DKXX_CORE_NO_INT_BATCH_HOOK=1 \
  "${COMMON_INCLUDES[@]}" \
  -c "$SDK_DIR/src/sdk_v8.c" -o "$BUILD_DIR/sdk_v8.o"
ar rcs "$BUILD_DIR/libkeyxx_sdk_v8.a" "$BUILD_DIR/sdk_v8.o"

"$CC" "${COMMON_FLAGS[@]}" -std=gnu11 \
  -I"$SDK_DIR/card" "${COMMON_INCLUDES[@]}" \
  -c "$SDK_DIR/card/kxx_card_v8.c" -o "$SDK_DIR/card/kxx_card_v8.o"
"$CC" "${COMMON_FLAGS[@]}" -std=gnu11 \
  -DKXX_CORE_NO_INT_BATCH_HOOK=1 \
  -I"$SDK_DIR/card" "${COMMON_INCLUDES[@]}" \
  -c "$SDK_DIR/card/kxx_v8_card_backend.c" -o "$SDK_DIR/card/kxx_v8_card_backend.o"
ar rcs "$SDK_DIR/card/libkxx_card_v8.a" \
  "$SDK_DIR/card/kxx_card_v8.o" "$SDK_DIR/card/kxx_v8_card_backend.o"

sha256sum "$BUILD_DIR/libkeyxx_sdk_v8.a" "$SDK_DIR/card/libkxx_card_v8.a"
