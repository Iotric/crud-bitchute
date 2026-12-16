#!/usr/bin/env bash
set -euo pipefail
export TERM=dumb LC_ALL=C CI=true

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
CORE=${KEYXX_CORE_DIR:-/opt/dataxx-poc/src/keyxx.core.c}
EMCC=${EMCC:-/opt/dataxx-poc/emsdk-3.1.74/upstream/emscripten/emcc}
OUT=${1:-"$ROOT/dist"}

if [ ! -x "$EMCC" ]; then
  echo "emcc not found at $EMCC" >&2
  exit 2
fi
if [ ! -f "$CORE/include/keyxx/sdk_types.h" ]; then
  echo "KeyXX core not found at $CORE" >&2
  exit 2
fi
mkdir -p "$OUT"

COMMON=(
  -O3 -std=c11 -DKXX_NO_THREADS
  -I"$CORE/include" -I"$CORE/src"
  -ffunction-sections -fdata-sections
  -Wall -Wextra -Werror
)
SOURCES=(
  "$ROOT/src/base_browser.c"
  "$ROOT/src/wallet_crypto.c"
  "$CORE/src/asn1.c"
  "$CORE/src/cipheropt.c"
  "$CORE/src/encdec.c"
  "$CORE/src/optdict.c"
  "$CORE/src/sdk_types.c"
)

"$EMCC" "${COMMON[@]}" "${SOURCES[@]}" -o "$OUT/keyxx-wallet.mjs" \
  -Wl,--gc-sections --no-entry \
  -sWASM=1 -sMODULARIZE=1 -sEXPORT_ES6=1 \
  -sEXPORT_NAME=AccountlyWalletCrypto \
  -sENVIRONMENT=web,worker,node \
  -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=1073741824 \
  -sINITIAL_MEMORY=16777216 -sSTACK_SIZE=1048576 \
  -sFILESYSTEM=1 -sFORCE_FILESYSTEM=1 -sDYNAMIC_EXECUTION=0 \
  -sASSERTIONS=1 \
  '-sEXPORTED_FUNCTIONS=_malloc,_free,_awc_abi_version,_awc_create,_awc_encrypt_wallet_address,_awc_free_bytes,_awc_destroy'

python3 - "$OUT" <<'PY'
import hashlib
import json
from pathlib import Path
import sys

out = Path(sys.argv[1])
assets = {}
for name in ("keyxx-wallet.mjs", "keyxx-wallet.wasm"):
    data = (out / name).read_bytes()
    assets[name] = {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
manifest = {
    "abiVersion": 1,
    "emscripten": "3.1.74",
    "addressFormat": "evm-lowercase-42",
    "cipherFormat": "keyxx-cipherstring-asn1-der",
    "randomness": "webcrypto-getRandomValues",
    "assets": assets,
}
(out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
print(json.dumps(manifest, indent=2))
PY
