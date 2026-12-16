#!/usr/bin/env python3
"""Report text that exceeds the intended Accountly PDF content frame."""

import sys
from pathlib import Path

import pdfplumber

LEFT = 22 * 72 / 25.4
RIGHT = 22 * 72 / 25.4
TOLERANCE = 1.0


def inspect(path: Path) -> int:
    failures = 0
    with pdfplumber.open(path) as pdf:
        print(f"FILE {path.name}: {len(pdf.pages)} pages")
        for number, page in enumerate(pdf.pages, 1):
            frame_right = page.width - RIGHT
            words = page.extract_words(use_text_flow=False, keep_blank_chars=False)
            outside = [
                word for word in words
                if word["x0"] < LEFT - TOLERANCE or word["x1"] > frame_right + TOLERANCE
            ]
            edge = [char for char in page.chars if char["x0"] < 0 or char["x1"] > page.width]
            if outside or edge:
                failures += 1
                print(f"  PAGE {number}: frame-overflow={len(outside)}, page-edge-overflow={len(edge)}")
                for word in outside[:20]:
                    print(
                        f"    {word['text']!r} x0={word['x0']:.2f} x1={word['x1']:.2f} "
                        f"top={word['top']:.2f} allowed={LEFT:.2f}..{frame_right:.2f}"
                    )
        if not failures:
            print("  No text outside the intended content frame.")
    return failures


def main():
    paths = [Path(arg) for arg in sys.argv[1:]]
    if not paths:
        raise SystemExit("Usage: check-project-guide-pdf-layout.py PDF [PDF ...]")
    total = sum(inspect(path.resolve()) for path in paths)
    print(f"PAGES_WITH_OVERFLOW {total}")


if __name__ == "__main__":
    main()
