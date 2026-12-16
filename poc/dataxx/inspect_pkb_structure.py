"""Inspect only the DER structure and public metadata of a KeyXX PKB file."""

import argparse
from pathlib import Path


def read_tlv(data: bytes, offset: int = 0):
    if offset + 2 > len(data):
        raise ValueError("truncated DER header")
    tag = data[offset]
    first = data[offset + 1]
    pos = offset + 2
    if first < 0x80:
        length = first
    else:
        count = first & 0x7F
        if count == 0 or count > 4 or pos + count > len(data):
            raise ValueError("unsupported DER length")
        length = int.from_bytes(data[pos : pos + count], "big")
        pos += count
    end = pos + length
    if end > len(data):
        raise ValueError("truncated DER value")
    return tag, pos, end, end


def children(data: bytes):
    tag, start, end, following = read_tlv(data)
    if tag != 0x30 or following != len(data):
        raise ValueError("expected one complete DER sequence")
    result = []
    pos = start
    while pos < end:
        child_tag, value_start, value_end, following = read_tlv(data, pos)
        result.append((child_tag, value_start, value_end))
        pos = following
    if pos != end:
        raise ValueError("invalid DER sequence boundary")
    return result


def integer(data: bytes, field) -> int:
    tag, start, end = field
    if tag != 0x02 or end <= start:
        raise ValueError("expected a non-empty DER integer")
    return int.from_bytes(data[start:end], "big", signed=True)


def public_key_metadata(data: bytes, field):
    tag, start, end = field
    if tag != 0x04:
        raise ValueError("expected an octet-string public key")
    fields = children(data[start:end])
    if len(fields) not in (12, 14):
        raise ValueError(f"unexpected public-key field count: {len(fields)}")
    return {
        "q": integer(data[start:end], fields[5]),
        "p": integer(data[start:end], fields[6]),
        "m": integer(data[start:end], fields[7]),
        "add_material": len(fields) == 14,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("pkb", type=Path)
    args = parser.parse_args()
    data = args.pkb.read_bytes()
    fields = children(data)
    if len(fields) not in (4, 5):
        raise ValueError(f"unexpected PKB field count: {len(fields)}")

    pk = public_key_metadata(data, fields[0])
    has_pk2 = len(fields) == 5
    pk2 = public_key_metadata(data, fields[1]) if has_pk2 else None
    version_tag, version_start, version_end = fields[-1]
    if version_tag not in (0x0C, 0x13):
        raise ValueError("missing PKB version string")
    version = data[version_start:version_end].decode("ascii", errors="replace")

    print(f"version={version}")
    print(f"outer_fields={len(fields)} has_pk2={int(has_pk2)}")
    print(
        f"pk: q={pk['q']} p={pk['p']} m={pk['m']}"
        f" add_material={int(pk['add_material'])}"
    )
    if pk2 is not None:
        print(
            f"pk2: q={pk2['q']} p={pk2['p']} m={pk2['m']}"
            f" add_material={int(pk2['add_material'])}"
        )
    print(f"public_encrypt_structure={int(has_pk2 and pk['add_material'])}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
