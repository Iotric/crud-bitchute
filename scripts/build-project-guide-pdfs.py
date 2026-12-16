#!/usr/bin/env python3
"""Build polished Accountly technical-guide PDFs from controlled Markdown sources."""

from __future__ import annotations

import html
import os
import re
import sys
from pathlib import Path

import matplotlib
from reportlab.lib import colors
from reportlab.lib.colors import HexColor
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    BaseDocTemplate,
    Frame,
    HRFlowable,
    KeepTogether,
    PageBreak,
    PageTemplate,
    Paragraph,
    Preformatted,
    Spacer,
    Table,
    TableStyle,
)
from reportlab.platypus.tableofcontents import TableOfContents

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
PAGE_WIDTH, PAGE_HEIGHT = A4
LEFT = 22 * mm
RIGHT = 22 * mm
TOP = 22 * mm
BOTTOM = 20 * mm
CONTENT_WIDTH = PAGE_WIDTH - LEFT - RIGHT
NAVY = HexColor("#18324A")
BLUE = HexColor("#2D5C7F")
TEXT = HexColor("#2E3338")
MUTED = HexColor("#64707A")
RULE = HexColor("#9AA8B3")
PALE = HexColor("#F3F5F7")


def register_fonts(language: str) -> dict[str, str]:
    mono_path = Path(matplotlib.get_data_path()) / "fonts" / "ttf" / "DejaVuSansMono.ttf"
    pdfmetrics.registerFont(TTFont("GuideMono", str(mono_path)))

    if language == "zh":
        regular = os.environ.get("DAIMON_CJK_FONT_REGULAR")
        bold = os.environ.get("DAIMON_CJK_FONT_BOLD")
        if not regular or not bold:
            raise RuntimeError("Managed CJK fonts are unavailable")
        pdfmetrics.registerFont(TTFont("GuideCJK", regular))
        pdfmetrics.registerFont(TTFont("GuideCJK-Bold", bold))
        pdfmetrics.registerFontFamily(
            "GuideCJK",
            normal="GuideCJK",
            bold="GuideCJK-Bold",
            italic="GuideCJK",
            boldItalic="GuideCJK-Bold",
        )
        return {"body": "GuideCJK", "bold": "GuideCJK-Bold", "mono": "GuideMono"}

    return {"body": "Times-Roman", "bold": "Times-Bold", "mono": "GuideMono"}


def make_styles(language: str, fonts: dict[str, str]) -> dict[str, ParagraphStyle]:
    body = fonts["body"]
    bold = fonts["bold"]
    mono = fonts["mono"]
    cjk = language == "zh"
    return {
        "cover_title": ParagraphStyle(
            "CoverTitle", fontName=bold, fontSize=28 if not cjk else 27,
            leading=36, alignment=TA_CENTER, textColor=NAVY, spaceAfter=12,
        ),
        "cover_subtitle": ParagraphStyle(
            "CoverSubtitle", fontName=body, fontSize=15,
            leading=23, alignment=TA_CENTER, textColor=BLUE, spaceAfter=12,
        ),
        "cover_meta": ParagraphStyle(
            "CoverMeta", fontName=body, fontSize=10.5,
            leading=18, alignment=TA_CENTER, textColor=MUTED,
        ),
        "contents": ParagraphStyle(
            "Contents", fontName=bold, fontSize=21, leading=27,
            textColor=NAVY, spaceAfter=16,
        ),
        "h2": ParagraphStyle(
            "Heading2", fontName=bold, fontSize=17, leading=23,
            textColor=NAVY, spaceBefore=17, spaceAfter=8, keepWithNext=True,
        ),
        "h3": ParagraphStyle(
            "Heading3", fontName=bold, fontSize=12.5, leading=18,
            textColor=BLUE, spaceBefore=13, spaceAfter=6, keepWithNext=True,
        ),
        "h4": ParagraphStyle(
            "Heading4", fontName=bold, fontSize=10.5, leading=15,
            textColor=NAVY, spaceBefore=10, spaceAfter=5, keepWithNext=True,
        ),
        "body": ParagraphStyle(
            "Body", fontName=body, fontSize=10.2 if not cjk else 10,
            leading=16 if not cjk else 16.5, textColor=TEXT,
            spaceAfter=7, splitLongWords=True, allowWidows=False, allowOrphans=False,
        ),
        "list": ParagraphStyle(
            "List", fontName=body, fontSize=10.1 if not cjk else 9.9,
            leading=15.5 if not cjk else 16, textColor=TEXT,
            leftIndent=18, bulletIndent=2, spaceAfter=4,
            splitLongWords=True, allowWidows=False, allowOrphans=False,
        ),
        "quote": ParagraphStyle(
            "Quote", fontName=body, fontSize=10, leading=16,
            textColor=NAVY, splitLongWords=True,
        ),
        "table": ParagraphStyle(
            "TableCell", fontName=body, fontSize=7.7 if not cjk else 7.5,
            leading=10.8 if not cjk else 11, textColor=TEXT,
            splitLongWords=True, spaceAfter=0,
        ),
        "table_header": ParagraphStyle(
            "TableHeader", fontName=bold, fontSize=7.8 if not cjk else 7.6,
            leading=10.8 if not cjk else 11, textColor=NAVY,
            splitLongWords=True, spaceAfter=0,
        ),
        "code": ParagraphStyle(
            "Code", fontName=mono, fontSize=6.6, leading=8.7,
            textColor=TEXT, backColor=PALE, borderPadding=8,
            spaceBefore=5, spaceAfter=9,
        ),
        "toc0": ParagraphStyle(
            "TOC0", fontName=bold, fontSize=10.2, leading=15,
            leftIndent=0, firstLineIndent=0, textColor=NAVY, spaceBefore=5,
        ),
        "toc1": ParagraphStyle(
            "TOC1", fontName=body, fontSize=9.2, leading=13,
            leftIndent=15, firstLineIndent=0, textColor=TEXT, spaceBefore=2,
        ),
        "toc2": ParagraphStyle(
            "TOC2", fontName=body, fontSize=8.5, leading=12,
            leftIndent=30, firstLineIndent=0, textColor=MUTED, spaceBefore=1,
        ),
    }


class GuideDocTemplate(BaseDocTemplate):
    def afterFlowable(self, flowable):
        if not isinstance(flowable, Paragraph) or not hasattr(flowable, "_guide_level"):
            return
        level = flowable._guide_level
        text = flowable.getPlainText()
        key = flowable._guide_key
        self.canv.bookmarkPage(key)
        self.canv.addOutlineEntry(text, key, level=level, closed=level > 0)
        self.notify("TOCEntry", (level, text, self.page, key))


def inline_markup(text: str, mono_font: str) -> str:
    """Render the small inline-Markdown subset used by the guides."""
    token = re.compile(r"(`[^`]+`|\*\*[^*]+\*\*)")
    output: list[str] = []
    position = 0
    for match in token.finditer(text):
        output.append(html.escape(text[position:match.start()]))
        value = match.group(0)
        if value.startswith("`"):
            output.append(f'<font name="{mono_font}" color="#18324A">{html.escape(value[1:-1])}</font>')
        else:
            output.append(f"<b>{html.escape(value[2:-2])}</b>")
        position = match.end()
    output.append(html.escape(text[position:]))
    return "".join(output)


def is_special(lines: list[str], index: int) -> bool:
    line = lines[index]
    stripped = line.strip()
    if not stripped:
        return True
    if stripped.startswith("```") or stripped == "---" or stripped.startswith(">"):
        return True
    if re.match(r"^#{1,4}\s+", stripped):
        return True
    if re.match(r"^\s*(?:[-*]|\d+\.)\s+", line):
        return True
    if stripped.startswith("|") and index + 1 < len(lines):
        return bool(re.match(r"^\s*\|?\s*:?-{3,}", lines[index + 1]))
    return False


def table_widths(headers: list[str], columns: int) -> list[float]:
    first = re.sub(r"[*`]", "", headers[0]).strip().lower() if headers else ""
    if columns == 2:
        if first in {"capability", "能力"}:
            ratios = [0.39, 0.61]
        elif first in {"property", "属性"}:
            ratios = [0.36, 0.64]
        else:
            ratios = [0.32, 0.68]
    elif columns == 3:
        if first in {"method and path", "方法与路径"}:
            ratios = [0.42, 0.38, 0.20]
        elif first in {"component", "组件"}:
            ratios = [0.21, 0.32, 0.47]
        else:
            ratios = [0.25, 0.39, 0.36]
    else:
        ratios = [1 / columns] * columns
    return [CONTENT_WIDTH * ratio for ratio in ratios]


def make_table(rows: list[list[str]], styles: dict, mono_font: str) -> Table:
    headers = rows[0]
    rendered = []
    for row_index, row in enumerate(rows):
        style = styles["table_header"] if row_index == 0 else styles["table"]
        rendered.append([Paragraph(inline_markup(cell, mono_font), style) for cell in row])
    table = Table(
        rendered,
        colWidths=table_widths(headers, len(headers)),
        repeatRows=1,
        hAlign="LEFT",
        splitByRow=1,
    )
    table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LINEABOVE", (0, 0), (-1, 0), 1.15, NAVY),
        ("LINEBELOW", (0, 0), (-1, 0), 0.65, RULE),
        ("LINEBELOW", (0, -1), (-1, -1), 1.15, NAVY),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
    ]))
    return table


def parse_table(lines: list[str], start: int) -> tuple[list[list[str]], int]:
    raw_rows: list[list[str]] = []
    index = start
    while index < len(lines) and lines[index].strip().startswith("|"):
        cells = [cell.strip() for cell in lines[index].strip().strip("|").split("|")]
        raw_rows.append(cells)
        index += 1
    if len(raw_rows) < 2:
        raise ValueError("A Markdown table requires a header and separator")
    rows = [raw_rows[0]] + raw_rows[2:]
    width = len(rows[0])
    normalized = [(row + [""] * width)[:width] for row in rows]
    return normalized, index


def cover_story(language: str, title: str, subtitle: str, styles: dict) -> list:
    if language == "zh":
        label = "项目实施说明书"
        line = "架构  ·  工作流程  ·  技术组件"
        date = "实现基线：2026 年 12 月"
    else:
        label = "IMPLEMENTATION GUIDE"
        line = "Architecture  ·  Workflows  ·  Components"
        date = "Implementation snapshot: December 2026"
    return [
        Spacer(1, 46 * mm),
        Paragraph(label, styles["cover_meta"]),
        Spacer(1, 10 * mm),
        Paragraph(html.escape(title), styles["cover_title"]),
        HRFlowable(width="32%", thickness=1.3, color=BLUE, hAlign="CENTER", spaceBefore=5, spaceAfter=18),
        Paragraph(html.escape(subtitle), styles["cover_subtitle"]),
        Spacer(1, 16 * mm),
        Paragraph(line, styles["cover_meta"]),
        Spacer(1, 55 * mm),
        Paragraph(date, styles["cover_meta"]),
        PageBreak(),
    ]


def markdown_story(markdown: str, language: str, styles: dict, fonts: dict) -> tuple[list, str, str]:
    lines = markdown.splitlines()
    title = next(line[2:].strip() for line in lines if line.startswith("# "))
    subtitle = next(line[3:].strip() for line in lines if line.startswith("## "))
    first_rule = next(index for index, line in enumerate(lines) if line.strip() == "---")
    lines = lines[first_rule + 1:]

    story = cover_story(language, title, subtitle, styles)
    story.append(Paragraph("目录" if language == "zh" else "Contents", styles["contents"]))
    toc = TableOfContents()
    toc.levelStyles = [styles["toc0"], styles["toc1"], styles["toc2"]]
    toc.dotsMinLevel = 0
    story.append(toc)
    story.append(PageBreak())

    heading_count = 0
    paragraph_lines: list[str] = []

    def flush_paragraph():
        nonlocal paragraph_lines
        if paragraph_lines:
            text = " ".join(part.strip() for part in paragraph_lines)
            story.append(Paragraph(inline_markup(text, fonts["mono"]), styles["body"]))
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

        heading = re.match(r"^(#{2,4})\s+(.+)$", stripped)
        if heading:
            flush_paragraph()
            level = len(heading.group(1)) - 2
            text = heading.group(2).strip()
            style = styles[{0: "h2", 1: "h3", 2: "h4"}[level]]
            next_index = index + 1
            while next_index < len(lines) and not lines[next_index].strip():
                next_index += 1
            if level == 0 and next_index < len(lines) and lines[next_index].strip().startswith("```"):
                from reportlab.platypus import CondPageBreak
                story.append(CondPageBreak(560))
            paragraph = Paragraph(inline_markup(text, fonts["mono"]), style)
            paragraph._guide_level = level
            paragraph._guide_key = f"section-{heading_count}"
            heading_count += 1
            story.append(paragraph)
            if level == 0:
                rule = HRFlowable(width="100%", thickness=0.55, color=RULE, spaceAfter=7)
                rule.keepWithNext = True
                story.append(rule)
            index += 1
            continue

        if stripped == "---":
            flush_paragraph()
            story.append(Spacer(1, 3))
            index += 1
            continue

        if stripped.startswith("|") and index + 1 < len(lines) and re.match(r"^\s*\|?\s*:?-{3,}", lines[index + 1]):
            flush_paragraph()
            rows, index = parse_table(lines, index)
            story.append(make_table(rows, styles, fonts["mono"]))
            story.append(Spacer(1, 9))
            continue

        if stripped.startswith(">"):
            flush_paragraph()
            quote_lines = []
            while index < len(lines) and lines[index].strip().startswith(">"):
                quote_lines.append(lines[index].strip()[1:].strip())
                index += 1
            quote = Paragraph(inline_markup(" ".join(quote_lines), fonts["mono"]), styles["quote"])
            box = Table([[quote]], colWidths=[CONTENT_WIDTH])
            box.setStyle(TableStyle([
                ("LINEBEFORE", (0, 0), (0, -1), 3, BLUE),
                ("BACKGROUND", (0, 0), (-1, -1), PALE),
                ("TOPPADDING", (0, 0), (-1, -1), 9),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 9),
                ("LEFTPADDING", (0, 0), (-1, -1), 11),
                ("RIGHTPADDING", (0, 0), (-1, -1), 11),
            ]))
            story.extend([box, Spacer(1, 9)])
            continue

        list_item = re.match(r"^(\s*)([-*]|\d+\.)\s+(.+)$", line)
        if list_item:
            flush_paragraph()
            indent = len(list_item.group(1)) // 2
            marker = list_item.group(2)
            item_style = ParagraphStyle(
                f"List-{index}", parent=styles["list"],
                leftIndent=18 + indent * 15,
                bulletIndent=2 + indent * 15,
            )
            story.append(Paragraph(
                inline_markup(list_item.group(3), fonts["mono"]),
                item_style,
                bulletText="•" if marker in {"-", "*"} else marker,
            ))
            index += 1
            continue

        paragraph_lines.append(line)
        index += 1

    flush_paragraph()
    return story, title, subtitle


def build_pdf(source: Path, destination: Path, language: str):
    fonts = register_fonts(language)
    styles = make_styles(language, fonts)
    story, title, subtitle = markdown_story(source.read_text(encoding="utf-8"), language, styles, fonts)

    frame = Frame(LEFT, BOTTOM, CONTENT_WIDTH, PAGE_HEIGHT - TOP - BOTTOM, id="main")
    doc = GuideDocTemplate(
        str(destination), pagesize=A4,
        leftMargin=LEFT, rightMargin=RIGHT, topMargin=TOP, bottomMargin=BOTTOM,
        title=title, author="Accountly Project", subject=subtitle,
    )
    doc.addPageTemplates([PageTemplate(id="guide", frames=[frame], onPage=make_page_callback(title, language, fonts))])
    doc.multiBuild(story)


def make_page_callback(title: str, language: str, fonts: dict):
    def on_page(canvas, doc):
        canvas.saveState()
        canvas.setTitle(title)
        canvas.setAuthor("Accountly Project")
        if doc.page == 1:
            canvas.setStrokeColor(NAVY)
            canvas.setLineWidth(1.2)
            canvas.line(LEFT, PAGE_HEIGHT - 18 * mm, PAGE_WIDTH - RIGHT, PAGE_HEIGHT - 18 * mm)
            canvas.restoreState()
            return
        canvas.setFont(fonts["body"], 8)
        canvas.setFillColor(MUTED)
        header = "Accountly 技术说明书" if language == "zh" else "Accountly Technical Guide"
        canvas.drawString(LEFT, PAGE_HEIGHT - 13 * mm, header)
        canvas.setStrokeColor(RULE)
        canvas.setLineWidth(0.45)
        canvas.line(LEFT, PAGE_HEIGHT - 15 * mm, PAGE_WIDTH - RIGHT, PAGE_HEIGHT - 15 * mm)
        canvas.line(LEFT, 13 * mm, PAGE_WIDTH - RIGHT, 13 * mm)
        footer = f"第 {doc.page} 页" if language == "zh" else f"Page {doc.page}"
        canvas.drawRightString(PAGE_WIDTH - RIGHT, 8.5 * mm, footer)
        canvas.restoreState()
    return on_page


def main():
    jobs = [
        (DOCS / "accountly-project-guide-en.md", DOCS / "accountly-project-guide-en.pdf", "en"),
        (DOCS / "accountly-project-guide-zh.md", DOCS / "accountly-project-guide-zh.pdf", "zh"),
    ]
    for source, destination, language in jobs:
        print(f"Building {destination.name} from {source.name}")
        build_pdf(source, destination, language)
        print(f"Wrote {destination} ({destination.stat().st_size} bytes)")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"PDF build failed: {exc}", file=sys.stderr)
        raise
