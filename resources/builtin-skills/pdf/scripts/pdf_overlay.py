#!/usr/bin/env python3
# Copyright (c) 2026 HoneyMeta (EasyIdea)
# SPDX-License-Identifier: AGPL-3.0-only
# Part of the EasyIdea built-in PDF skill; see LICENSE.txt in the skill folder.
"""Write text, check marks and images onto PDF pages (forms without fields, stamps, labels).

Usage
  python pdf_overlay.py in.pdf spec.json out.pdf [--password PW]

spec.json
  {
    "origin": "top-left",            # default; "bottom-left" = native PDF coordinates
    "font": "auto",                  # auto = CJK-capable system font; or a .ttf/.ttc path
    "size": 11, "color": "#000000",  # defaults for items
    "items": [
      {"page": 1, "x": 120, "y": 152, "text": "张三"},                        # x,y = start of the baseline
      {"page": 1, "box": [300, 140, 520, 160], "text": "长文本会自动换行并缩小",  # [x0, top, x1, bottom]
       "align": "left", "valign": "middle", "minSize": 6},
      {"page": 2, "box": [72, 300, 84, 312], "check": true},                 # ✓ centred in the box
      {"page": 2, "x": 400, "y": 700, "image": "sign.png", "width": 120, "height": 40}  # x,y = top-left corner
    ]
  }

All values are PDF points (1/72 in). With origin top-left, y grows downwards: use the "top"/
"bottom" numbers from `pdf_extract.py words` or pdf_form_fields.py "rectTopLeft", or pixel
positions on a pdf_render.py image divided by (dpi / 72). Pages with /Rotate are drawn in the
unrotated page space - check them visually. Prints JSON with warnings (text shrunk, clipped,
font fallback). Needs pypdf and reportlab. Exit codes: 0 ok, 1 some items failed, 2 error, 3 missing package.
"""

from __future__ import annotations

import argparse
import io
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_fonts import register_cjk_font  # noqa: E402
from pdf_util import EXIT_FAILED, EXIT_OK, EXIT_USAGE, dump, open_reader, require, utf8_stdout  # noqa: E402


def _color(value: str):
    from reportlab.lib.colors import HexColor

    value = value if value.startswith("#") else "#" + value
    return HexColor(value)


def wrap_text(text: str, font: str, size: float, width: float) -> list[str]:
    """Wrap by words for spaced text and by characters for CJK; honours explicit newlines."""
    from reportlab.pdfbase.pdfmetrics import stringWidth

    lines: list[str] = []
    for paragraph in str(text).split("\n"):
        line = ""
        token = ""
        tokens: list[str] = []
        for ch in paragraph:  # latin words stay together, every CJK char is its own token
            if ch == " " or ord(ch) > 0x2E7F:
                if token:
                    tokens.append(token)
                    token = ""
                tokens.append(ch)
            else:
                token += ch
        if token:
            tokens.append(token)
        for tok in tokens:
            candidate = line + tok
            if line and stringWidth(candidate, font, size) > width:
                lines.append(line.rstrip())
                line = tok.lstrip()
            else:
                line = candidate
        lines.append(line.rstrip())
    return lines


def draw_items(spec: dict, page_items: list[dict], width: float, height: float, llx: float, lly: float, font: str, warnings: list):
    canvas_mod = require("reportlab.pdfgen.canvas")
    from reportlab.pdfbase.pdfmetrics import stringWidth

    buf = io.BytesIO()
    c = canvas_mod.Canvas(buf, pagesize=(llx + width, lly + height))
    top_left = spec.get("origin", "top-left") != "bottom-left"

    def to_pdf_y(y: float) -> float:
        return lly + (height - y if top_left else y)

    for item in page_items:
        size = float(item.get("size", spec.get("size", 11)))
        c.setFillColor(_color(item.get("color", spec.get("color", "#000000"))))
        c.setStrokeColor(_color(item.get("color", spec.get("color", "#000000"))))
        label = item.get("text") or item.get("image") or "check"
        if item.get("image"):
            w, h = float(item["width"]), float(item["height"])
            x = llx + float(item["x"])
            y_top = to_pdf_y(float(item["y"]))
            y_bottom = y_top - h if top_left else y_top
            c.drawImage(str(item["image"]), x, y_bottom, w, h, mask="auto", preserveAspectRatio=True, anchor="c")
            continue
        if "box" in item:
            x0, a, x1, b = (float(v) for v in item["box"])
            y_top_pdf, y_bot_pdf = (to_pdf_y(a), to_pdf_y(b)) if top_left else (lly + b, lly + a)
            if y_top_pdf < y_bot_pdf:
                y_top_pdf, y_bot_pdf = y_bot_pdf, y_top_pdf
            x0, x1 = llx + min(x0, x1), llx + max(x0, x1)
        if item.get("check"):
            if "box" in item:
                cx, cy = (x0 + x1) / 2, (y_top_pdf + y_bot_pdf) / 2
                s = min(x1 - x0, y_top_pdf - y_bot_pdf) * 0.8
            else:
                cx, cy, s = llx + float(item["x"]), to_pdf_y(float(item["y"])), size
            c.setLineWidth(max(0.8, s / 8))
            c.setLineCap(1)
            c.setLineJoin(1)
            path = c.beginPath()
            path.moveTo(cx - s * 0.4, cy)
            path.lineTo(cx - s * 0.1, cy - s * 0.32)
            path.lineTo(cx + s * 0.42, cy + s * 0.38)
            c.drawPath(path, stroke=1, fill=0)
            continue
        text = str(item.get("text", ""))
        if "box" not in item:
            c.setFont(font, size)
            c.drawString(llx + float(item["x"]), to_pdf_y(float(item["y"])), text)
            continue
        box_w, box_h = x1 - x0 - 2, y_top_pdf - y_bot_pdf
        min_size = float(item.get("minSize", 6))
        lines = wrap_text(text, font, size, box_w)
        while size > min_size and (len(lines) * size * 1.2 > box_h or any(stringWidth(l, font, size) > box_w for l in lines)):
            size -= 0.5
            lines = wrap_text(text, font, size, box_w)
        if size < float(item.get("size", spec.get("size", 11))):
            warnings.append(f"page {item['page']}: {label[:20]!r} shrunk to {size}pt to fit its box")
        leading = size * 1.2
        if len(lines) * leading > box_h + 0.5:
            fit = max(1, int(box_h // leading))
            warnings.append(f"page {item['page']}: {label[:20]!r} does not fit; {len(lines) - fit} line(s) clipped")
            lines = lines[:fit]
        total = len(lines) * leading
        valign = item.get("valign", "middle")
        if valign == "top":
            first = y_top_pdf - size * 0.9
        elif valign == "bottom":
            first = y_bot_pdf + total - leading + size * 0.25
        else:
            first = (y_top_pdf + y_bot_pdf) / 2 + total / 2 - size * 0.9 - (leading - size) / 2
        c.setFont(font, size)
        align = item.get("align", "left")
        for k, line in enumerate(lines):
            y = first - k * leading
            if align == "center":
                c.drawCentredString((x0 + x1) / 2, y, line)
            elif align == "right":
                c.drawRightString(x1 - 1, y, line)
            else:
                c.drawString(x0 + 1, y, line)
    c.save()
    buf.seek(0)
    return buf


def main(argv=None) -> int:
    utf8_stdout()
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("input")
    parser.add_argument("spec")
    parser.add_argument("output")
    parser.add_argument("--password")
    args = parser.parse_args(argv)
    pypdf = require("pypdf")
    require("reportlab")
    try:
        if Path(args.input).resolve() == Path(args.output).resolve():
            raise ValueError("output path must differ from the input file")
        spec = json.loads(Path(args.spec).read_text(encoding="utf-8"))
        reader = open_reader(args.input, args.password)
    except (OSError, ValueError, PermissionError, json.JSONDecodeError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return EXIT_USAGE
    warnings: list[str] = []
    font_choice = spec.get("font", "auto")
    font = register_cjk_font(None if font_choice in (None, "", "auto") else font_choice)
    if font == "STSong-Light":
        warnings.append("no embeddable CJK TrueType font found; used non-embedded STSong-Light (set EASYIDEA_CJK_FONT)")
    by_page: dict[int, list[dict]] = {}
    errors = []
    for item in spec.get("items", []):
        page = int(item.get("page", 1))
        if not 1 <= page <= len(reader.pages):
            errors.append(f"item {item!r}: page {page} does not exist")
            continue
        if not any(k in item for k in ("text", "check", "image")):
            errors.append(f"item {item!r}: needs text, check or image")
            continue
        if not ("box" in item or ("x" in item and "y" in item)):
            errors.append(f"item {item!r}: needs x/y or box")
            continue
        by_page.setdefault(page, []).append(item)
    writer = pypdf.PdfWriter(clone_from=reader)
    for page_no, items in sorted(by_page.items()):
        page = writer.pages[page_no - 1]
        rotation = int(page.get("/Rotate", 0) or 0) % 360
        if rotation:
            warnings.append(f"page {page_no} has /Rotate {rotation}: coordinates are in the unrotated page; check the render")
        box = page.mediabox
        try:
            overlay_pdf = draw_items(spec, items, float(box.width), float(box.height), float(box.left), float(box.bottom), font, warnings)
        except Exception as exc:  # bad image path, bad colour, ...
            errors.append(f"page {page_no}: {exc}")
            continue
        page.merge_page(pypdf.PdfReader(overlay_pdf).pages[0])
    Path(args.output).parent.mkdir(parents=True, exist_ok=True)
    with open(args.output, "wb") as fh:
        writer.write(fh)
    dump(
        {
            "output": str(Path(args.output).resolve()),
            "font": font,
            "pages": sorted(by_page),
            "items": sum(len(v) for v in by_page.values()),
            "warnings": warnings,
            "errors": errors,
            "next": "render the changed pages with pdf_render.py and check every value sits in its place",
        }
    )
    return EXIT_FAILED if errors else EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
