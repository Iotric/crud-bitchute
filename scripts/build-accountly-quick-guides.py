#!/usr/bin/env python3
"""Build concise bilingual Accountly guides, with a hard maximum of six pages."""

from __future__ import annotations

import html
import importlib.util
import re
from pathlib import Path

from pypdf import PdfReader
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.platypus import (
    Frame,
    HRFlowable,
    KeepTogether,
    PageTemplate,
    Paragraph,
    Preformatted,
    Spacer,
)

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
MODULE_PATH = Path(__file__).with_name("build-project-guide-pdfs.py")
SPEC = importlib.util.spec_from_file_location("accountly_full_guide", MODULE_PATH)
full = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
SPEC.loader.exec_module(full)

PAGE_WIDTH, PAGE_HEIGHT = A4
TOP = 18 * mm
BOTTOM = 17 * mm
FRAME_HEIGHT = PAGE_HEIGHT - TOP - BOTTOM


def compact_styles(language: str, fonts: dict[str, str]):
    styles = full.make_styles(language, fonts)
    cjk = language == "zh"
    styles["h2"].fontSize = 14.5
    styles["h2"].leading = 19
    styles["h2"].spaceBefore = 11
    styles["h2"].spaceAfter = 5
    styles["h3"].fontSize = 11.2
    styles["h3"].leading = 15
    styles["h3"].spaceBefore = 8
    styles["h3"].spaceAfter = 4
    styles["h4"].fontSize = 10
    styles["h4"].leading = 14
    styles["h4"].spaceBefore = 7
    styles["h4"].spaceAfter = 3
    styles["body"].fontSize = 9.5 if not cjk else 9.4
    styles["body"].leading = 13.8 if not cjk else 14
    styles["body"].spaceAfter = 5
    styles["list"].fontSize = 9.3 if not cjk else 9.2
    styles["list"].leading = 13.4 if not cjk else 13.7
    styles["list"].spaceAfter = 2.5
    styles["table"].fontSize = 7.5
    styles["table"].leading = 10.2
    styles["table_header"].fontSize = 7.6
    styles["table_header"].leading = 10.2
    styles["code"].fontSize = 7
    styles["code"].leading = 9.2
    styles["code"].spaceBefore = 3
    styles["code"].spaceAfter = 6
    styles["quick_title"] = full.ParagraphStyle(
        "QuickTitle", fontName=fonts["bold"], fontSize=21, leading=27,
        textColor=full.NAVY, spaceAfter=8,
    )
    return styles


def parse_compact(markdown: str, language: str, styles: dict, fonts: dict) -> list:
    lines = markdown.splitlines()
    story: list = []
    paragraph_lines: list[str] = []
    heading_count = 0

    def flush_paragraph():
        nonlocal paragraph_lines
        if paragraph_lines:
            text = " ".join(part.strip() for part in paragraph_lines)
            story.append(Paragraph(full.inline_markup(text, fonts["mono"]), styles["body"]))
            paragraph_lines = []

    index = 0
    while index < len(lines):
        line = lines[index]
        stripped = line.strip()
        if not stripped:
            flush_paragraph()
            index += 1
            continue

        if stripped.startswith("```"):
            flush_paragraph()
            index += 1
            code_lines = []
            while index < len(lines) and not lines[index].strip().startswith("```"):
                code_lines.append(lines[index])
                index += 1
            index += 1
            code = Preformatted("\n".join(code_lines), styles["code"], maxLineLength=110)
            story.append(KeepTogether([code]))
            continue

        heading = re.match(r"^(#{1,4})\s+(.+)$", stripped)
        if heading:
            flush_paragraph()
            raw_level = len(heading.group(1))
            text = heading.group(2).strip()
            if raw_level == 1:
                story.append(Paragraph(full.inline_markup(text, fonts["mono"]), styles["quick_title"]))
                story.append(HRFlowable(width="100%", thickness=1.1, color=full.BLUE, spaceAfter=10))
            else:
                level = raw_level - 2
                style = styles[{0: "h2", 1: "h3", 2: "h4"}[level]]
                paragraph = Paragraph(full.inline_markup(text, fonts["mono"]), style)
                paragraph._guide_level = level
                paragraph._guide_key = f"quick-{language}-{heading_count}"
                heading_count += 1
                story.append(paragraph)
                if level == 0:
                    rule = HRFlowable(width="100%", thickness=0.5, color=full.RULE, spaceAfter=5)
                    rule.keepWithNext = True
                    story.append(rule)
            index += 1
            continue

        if stripped == "---":
            flush_paragraph()
            story.append(HRFlowable(width="100%", thickness=0.5, color=full.RULE, spaceAfter=6))
            index += 1
            continue

        if stripped.startswith("|") and index + 1 < len(lines) and re.match(r"^\s*\|?\s*:?-{3,}", lines[index + 1]):
            flush_paragraph()
            rows, index = full.parse_table(lines, index)
            story.append(full.make_table(rows, styles, fonts["mono"]))
            story.append(Spacer(1, 6))
            continue

        list_item = re.match(r"^(\s*)([-*]|\d+\.)\s+(.+)$", line)
        if list_item:
            flush_paragraph()
            indent = len(list_item.group(1)) // 2
            marker = list_item.group(2)
            item_style = full.ParagraphStyle(
                f"QuickList-{language}-{index}", parent=styles["list"],
                leftIndent=17 + indent * 14, bulletIndent=2 + indent * 14,
            )
            story.append(Paragraph(
                full.inline_markup(list_item.group(3), fonts["mono"]),
                item_style,
                bulletText="•" if marker in {"-", "*"} else marker,
            ))
            index += 1
            continue

        paragraph_lines.append(line)
        index += 1

    flush_paragraph()
    from reportlab.platypus import CondPageBreak
    for item_index, flowable in enumerate(list(story)):
        if not isinstance(flowable, KeepTogether) or item_index == 0:
            continue
        previous = story[item_index - 1]
        if isinstance(previous, Paragraph) and previous.getPlainText().rstrip().endswith((":", "：")):
            story.insert(item_index - 1, CondPageBreak(78))
            break
    return story


def page_callback(language: str, fonts: dict):
    def on_page(canvas, doc):
        canvas.saveState()
        canvas.setFont(fonts["body"], 7.8)
        canvas.setFillColor(full.MUTED)
        if doc.page > 1:
            header = "Accountly 简明技术说明书" if language == "zh" else "Accountly Concise Technical Guide"
            canvas.drawString(full.LEFT, PAGE_HEIGHT - 10.5 * mm, header)
            canvas.setStrokeColor(full.RULE)
            canvas.setLineWidth(0.4)
            canvas.line(full.LEFT, PAGE_HEIGHT - 12.5 * mm, PAGE_WIDTH - full.RIGHT, PAGE_HEIGHT - 12.5 * mm)
        canvas.setStrokeColor(full.RULE)
        canvas.line(full.LEFT, 11.5 * mm, PAGE_WIDTH - full.RIGHT, 11.5 * mm)
        footer = f"第 {doc.page} 页" if language == "zh" else f"Page {doc.page}"
        canvas.drawRightString(PAGE_WIDTH - full.RIGHT, 7.5 * mm, footer)
        canvas.restoreState()
    return on_page


def build(source: Path, destination: Path, language: str):
    fonts = full.register_fonts(language)
    styles = compact_styles(language, fonts)
    story = parse_compact(source.read_text(encoding="utf-8"), language, styles, fonts)
    frame = Frame(full.LEFT, BOTTOM, full.CONTENT_WIDTH, FRAME_HEIGHT, id="compact")
    title = "Accountly 简明技术说明书" if language == "zh" else "Accountly Concise Technical Guide"
    doc = full.GuideDocTemplate(
        str(destination), pagesize=A4,
        leftMargin=full.LEFT, rightMargin=full.RIGHT, topMargin=TOP, bottomMargin=BOTTOM,
        title=title, author="Accountly Project", subject="Wallet authentication and address encryption",
    )
    doc.addPageTemplates([PageTemplate(id="compact", frames=[frame], onPage=page_callback(language, fonts))])
    doc.build(story)
    pages = len(PdfReader(str(destination)).pages)
    if pages > 6:
        raise RuntimeError(f"{destination.name} has {pages} pages; maximum is 6")
    print(f"{destination.name}: {pages} pages, {destination.stat().st_size} bytes")


def main():
    jobs = [
        (DOCS / "accountly-quick-guide-en.md", DOCS / "accountly-quick-guide-en.pdf", "en"),
        (DOCS / "accountly-quick-guide-zh.md", DOCS / "accountly-quick-guide-zh.pdf", "zh"),
    ]
    for source, destination, language in jobs:
        build(source, destination, language)


if __name__ == "__main__":
    main()
