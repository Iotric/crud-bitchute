"""Inspect KeyXX public-key and optimized-dictionary compatibility without printing key bytes."""

import argparse
import ctypes as C
import os
from pathlib import Path


class KxxIntMat(C.Structure):
    _fields_ = [("data", C.c_void_p), ("rows", C.c_size_t), ("cols", C.c_size_t)]


class KxxIntTensor3(C.Structure):
    _fields_ = [
        ("data", C.c_void_p),
        ("d0", C.c_size_t),
        ("d1", C.c_size_t),
        ("d2", C.c_size_t),
    ]


class KxxI64Mat(C.Structure):
    _fields_ = [("data", C.c_void_p), ("rows", C.c_size_t), ("cols", C.c_size_t)]


class KxxBytes(C.Structure):
    _fields_ = [("data", C.c_void_p), ("len", C.c_size_t)]


class KxxCipher(C.Structure):
    _fields_ = [("x", KxxIntMat), ("a", C.c_void_p), ("a_len", C.c_size_t)]


class KxxCipherB(C.Structure):
    _fields_ = [
        ("x", C.c_void_p),
        ("x_len", C.c_size_t),
        ("a", C.c_void_p),
        ("b", C.c_void_p),
        ("len", C.c_size_t),
        ("c", C.c_int),
    ]


class KxxPubkey(C.Structure):
    _fields_ = [
        ("key_x", C.c_void_p),
        ("key_x_len", C.c_size_t),
        ("z", C.c_int64),
        ("zb", C.c_int),
        ("zc", KxxCipher),
        ("zcb", KxxCipher),
        ("q", C.c_int64),
        ("p", C.c_int),
        ("m", C.c_int),
        ("tg", KxxI64Mat),
        ("tk", C.c_void_p),
        ("tk_len", C.c_size_t),
        ("zcb2", KxxCipherB),
        ("tgb", KxxI64Mat),
        ("add_g", KxxIntTensor3),
        ("add_ck", C.c_void_p),
        ("add_ck_len", C.c_size_t),
    ]


class KxxPubkeyBlock(C.Structure):
    _fields_ = [
        ("pk", KxxPubkey),
        ("pk2", KxxPubkey),
        ("has_pk2", C.c_int),
        ("pk_real_der", KxxBytes),
        ("dict_async_der", KxxBytes),
        ("version", C.c_char_p),
    ]


def path_arg(path: Path) -> bytes:
    return os.fsencode(str(path.resolve()))


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("dll", type=Path)
    parser.add_argument("key_dir", type=Path)
    parser.add_argument("opt_dict", type=Path)
    args = parser.parse_args()

    lib = C.CDLL(str(args.dll.resolve()))
    pkb = KxxPubkeyBlock()
    load_pkb = lib.kxx_load_pubkey_block_file
    load_pkb.argtypes = [C.c_char_p, C.POINTER(KxxPubkeyBlock)]
    load_pkb.restype = C.c_int
    free_pkb = lib.kxx_pubkey_block_free
    free_pkb.argtypes = [C.POINTER(KxxPubkeyBlock)]
    free_pkb.restype = None
    can_encrypt = lib.kxx_pubkey_block_can_encrypt
    can_encrypt.argtypes = [C.POINTER(KxxPubkeyBlock)]
    can_encrypt.restype = C.c_int

    pkb_path = args.key_dir / "pkb"
    err = load_pkb(path_arg(pkb_path), C.byref(pkb))
    print(f"pkb_load={err}")
    if err == 0:
        version = pkb.version.decode("ascii", errors="replace") if pkb.version else ""
        print(
            "pkb:"
            f" q={pkb.pk.q} p={pkb.pk.p} m={pkb.pk.m}"
            f" key_x={pkb.pk.key_x_len} has_pk2={pkb.has_pk2}"
            f" add_g={'yes' if pkb.pk.add_g.data else 'no'}"
            f" add_ck={'yes' if pkb.pk.add_ck else 'no'}"
            f" can_encrypt={can_encrypt(C.byref(pkb))} version={version}"
        )
        free_pkb(C.byref(pkb))

    # KxxOptDict is opaque to this probe. The public header defines a small
    # pointer/scalar-only structure; generous zeroed storage avoids reproducing
    # its many fields solely to call the loader and destructor.
    opt_storage = C.create_string_buffer(65536)
    load_opt = lib.kxx_optdict_load_file
    load_opt.argtypes = [C.c_char_p, C.c_void_p]
    load_opt.restype = C.c_int
    free_opt = lib.kxx_optdict_free
    free_opt.argtypes = [C.c_void_p]
    free_opt.restype = None
    err = load_opt(path_arg(args.opt_dict), opt_storage)
    print(f"opt_dict_load={err}")
    free_opt(opt_storage)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
