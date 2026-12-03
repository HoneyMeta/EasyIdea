#!/usr/bin/env python3
# Copyright (c) 2026 HoneyMeta (EasyIdea)
# SPDX-License-Identifier: AGPL-3.0-only
# Part of the EasyIdea built-in PDF skill; see LICENSE.txt in the skill folder.
"""Fill AcroForm fields from a JSON file, then read the result back to verify it.

Usage
  python pdf_form_fill.py form.pdf values.json out.pdf [--flatten] [--force] [--password PW]

values.json: {"field.full.name": value, ...}   (names exactly as pdf_form_fields.py prints them)
  text       any string (numbers are converted); maxLen is enforced
  checkbox   true/false (also "yes"/"no", "on"/"off", or the field's own state name)
  radio      one of the field's "options" state names, with or without the leading "/"
  combo/list an option's export value or display text (editable combos accept free text)

All values are checked before anything is written; unknown names, invalid options and
read-only fields are reported (with close-match suggestions) and nothing is written unless
--force. Checkboxes and radio buttons are switched directly (/V + /AS); text and choice
values go through pypdf with NeedAppearances on, so viewers rebuild the field appearance.

--flatten draws every value onto the page itself with a CJK-capable TrueType font (plus the
field borders/backgrounds declared in the widget /MK) and then removes the fields: the result
looks the same in every viewer and printer but is no longer editable. Prefer it when the form
contains Chinese/Japanese/Korean text or must print reliably.
Needs pypdf (+ reportlab for --flatten). Exit codes: 0 ok, 1 problems / verification failed,
2 error, 3 missing package.
"""

from __future__ import annotations

import argparse
import difflib
import io
import json
import logging
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_fonts import has_cjk  # noqa: E402
from pdf_form_fields import _obj, collect_fields, full_name  # noqa: E402
from pdf_util import EXIT_FAILED, EXIT_OK, EXIT_USAGE, dump, open_reader, require, utf8_stdout  # noqa: E402

TRUTHY = {"true", "yes", "y", "on", "1", "x", "checked", "✓", "是", "√"}
FALSY = {"false", "no", "n", "off", "0", "", "unchecked", "否"}


def load_values(path: str) -> dict:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if isinstance(data, dict) and isinstance(data.get("fields"), list):
        return {item["name"]: item.get("value") for item in data["fields"] if "name" in item}
    if not isinstance(data, dict):
        raise ValueError("values file must be a JSON object {field name: value}")
    return data


def normalise(fields: list[dict], values: dict) -> tuple[dict, list[str], list[str]]:
    by_name = {f["name"]: f for f in fields}
    out, problems, warnings = {}, [], []
    for name, value in values.items():
        field = by_name.get(name)
        if field is None:
            close = difflib.get_close_matches(name, by_name.keys(), n=3, cutoff=0.5)
            problems.append(f"unknown field {name!r}" + (f" - did you mean {close}?" if close else ""))
            continue
        kind = field["type"]
        if field.get("readOnly"):
            problems.append(f"{name!r} is read-only")
            continue
        if kind == "checkbox":
            on = field.get("onValue") or "/Yes"
            text = str(value).strip().lower() if not isinstance(value, bool) else ""
            if value is True or text in TRUTHY or text.lstrip("/") == on.lstrip("/").lower():
                out[name] = on
            elif value is False or value is None or text in FALSY or text == "/off":
                out[name] = "/Off"
            else:
                problems.append(f"{name!r}: checkbox value {value!r} is not true/false")
        elif kind == "radio":
            options = [o.lstrip("/") for o in field.get("options", [])]
            choice = str(value or "").lstrip("/")
            if choice in ("", "Off"):
                out[name] = "/Off"
            elif choice in options:
                out[name] = "/" + choice
            else:
                problems.append(f"{name!r}: {value!r} is not one of {options}")
        elif kind in ("combo", "list"):
            options = field.get("options", [])
            text = str(value if value is not None else "")
            exports = [o["export"] for o in options]
            displays = {o["display"]: o["export"] for o in options}
            if text in exports or not options:
                out[name] = text
            elif text in displays:
                out[name] = displays[text]
            elif field.get("editable"):
                out[name] = text
                warnings.append(f"{name!r}: {text!r} is not a listed option (editable combo, kept)")
            else:
                problems.append(f"{name!r}: {text!r} is not one of {exports}")
        elif kind == "text":
            text = "" if value is None else str(value)
            max_len = field.get("maxLen")
            if max_len is not None and len(text) > max_len:
                problems.append(f"{name!r}: {len(text)} characters exceed maxLen {max_len}")
                continue
            out[name] = text
        else:
            problems.append(f"{name!r}: {kind} fields cannot be filled with this script")
    return out, problems, warnings


def set_buttons(writer, values: dict, kinds: dict) -> None:
    """Switch checkboxes / radio buttons: field /V plus each widget's /AS."""
    from pypdf.generic import NameObject

    for page in writer.pages:
        for ref in page.get("/Annots") or []:
            widget = _obj(ref)
            if widget is None or widget.get("/Subtype") != "/Widget":
                continue
            field = widget if "/T" in widget else (_obj(widget.get("/Parent")) or widget)
            name = full_name(field)
            if kinds.get(name) not in ("checkbox", "radio") or name not in values:
                continue
            value = values[name]
            ap = _obj(widget.get("/AP"))
            states = [str(k) for k in (_obj(ap.get("/N")) or {}).keys()] if ap else []
            widget[NameObject("/AS")] = NameObject(value if value in states else "/Off")
            field[NameObject("/V")] = NameObject(value)


def _rgb(array):
    if not array:
        return None
    vals = [float(v) for v in array]
    if len(vals) == 1:
        return (vals[0],) * 3
    if len(vals) == 4:  # CMYK -> RGB
        c, m, y, k = vals
        return ((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k))
    return tuple(vals[:3])


def flatten(writer, values: dict, kinds: dict, fields: list[dict], warnings: list) -> None:
    """Draw field borders, backgrounds and values with reportlab, then remove the form fields."""
    require("reportlab")
    from pdf_fonts import register_cjk_font
    from pdf_overlay import draw_items
    from pypdf import PdfReader
    from reportlab.pdfgen import canvas

    font = register_cjk_font()
    if font == "STSong-Light":
        warnings.append("no embeddable CJK TrueType font found; used non-embedded STSong-Light (set EASYIDEA_CJK_FONT)")
    current = {f["name"]: f.get("value") for f in fields}
    multiline = {f["name"] for f in fields if f.get("multiline")}
    for page_no, page in enumerate(writer.pages, start=1):
        widgets = [w for w in (_obj(r) for r in page.get("/Annots") or []) if w is not None and w.get("/Subtype") == "/Widget"]
        if not widgets:
            continue
        box = page.mediabox
        llx, lly, width, height = float(box.left), float(box.bottom), float(box.width), float(box.height)
        frames = io.BytesIO()
        c = canvas.Canvas(frames, pagesize=(llx + width, lly + height))
        items: list[dict] = []
        for widget in widgets:
            field = widget if "/T" in widget else (_obj(widget.get("/Parent")) or widget)
            name = full_name(field)
            kind = kinds.get(name)
            x0, y0, x1, y1 = (float(v) for v in widget.get("/Rect", [0, 0, 0, 0]))
            x0, x1 = sorted((x0, x1))
            y0, y1 = sorted((y0, y1))
            mk = _obj(widget.get("/MK")) or {}
            border, background = _rgb(mk.get("/BC")), _rgb(mk.get("/BG"))
            bs = _obj(widget.get("/BS")) or {}
            line_w = float(bs.get("/W", 1)) if border else 0.0
            if border or background:
                if background:
                    c.setFillColorRGB(*background)
                if border:
                    c.setStrokeColorRGB(*border)
                    c.setLineWidth(line_w)
                stroke, fill = (1 if border else 0), (1 if background else 0)
                if kind == "radio":
                    radius = min(x1 - x0, y1 - y0) / 2 - line_w / 2
                    c.circle((x0 + x1) / 2, (y0 + y1) / 2, radius, stroke=stroke, fill=fill)
                else:
                    half = line_w / 2
                    c.rect(x0 + half, y0 + half, x1 - x0 - line_w, y1 - y0 - line_w, stroke=stroke, fill=fill)
            value = values.get(name, current.get(name))
            box_tl = [x0 - llx, lly + height - y1, x1 - llx, lly + height - y0]  # top-left origin
            if kind == "checkbox" and value and value != "/Off":
                items.append({"page": page_no, "box": box_tl, "check": True})
            elif kind == "radio" and value and value != "/Off":
                ap = _obj(widget.get("/AP"))
                states = [str(k) for k in (_obj(ap.get("/N")) or {}).keys()] if ap else []
                if value in states:
                    c.setFillColorRGB(0, 0, 0)
                    c.circle((x0 + x1) / 2, (y0 + y1) / 2, min(x1 - x0, y1 - y0) * 0.22, stroke=0, fill=1)
            elif kind in ("text", "combo", "list") and value not in (None, ""):
                multi = name in multiline
                size = 10.0 if multi else max(6.0, min(11.0, (y1 - y0) * 0.62))
                items.append(
                    {
                        "page": page_no,
                        "box": box_tl,
                        "text": str(value),
                        "size": size,
                        "valign": "top" if multi else "middle",
                        "minSize": 5,
                    }
                )
        c.save()
        frames.seek(0)
        page.merge_page(PdfReader(frames).pages[0])
        if items:
            overlay = draw_items({"origin": "top-left"}, items, width, height, llx, lly, font, warnings)
            page.merge_page(PdfReader(overlay).pages[0])
    writer.remove_annotations(subtypes="/Widget")
    root = getattr(writer, "root_object", None) or writer._root_object
    if "/AcroForm" in root:
        del root["/AcroForm"]


def verify(path: str, expected: dict, flattened: bool) -> list[str]:
    reader = open_reader(path)
    actual = {f["name"]: f for f in collect_fields(reader)}
    if flattened:
        return [f"field {name!r} is still present after flattening" for name in actual]
    mismatches = []
    for name, value in expected.items():
        got = actual.get(name, {}).get("value")
        if (got or "") != (value or "") and not (value == "/Off" and got in (None, "/Off")):
            mismatches.append(f"{name!r}: expected {value!r}, file has {got!r}")
    return mismatches


def main(argv=None) -> int:
    utf8_stdout()
    logging.getLogger("pypdf").setLevel(logging.ERROR)  # font-encoding problems are reported below
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("input")
    parser.add_argument("values")
    parser.add_argument("output")
    parser.add_argument("--flatten", action="store_true")
    parser.add_argument("--force", action="store_true", help="write the valid values even if some are rejected")
    parser.add_argument("--password")
    args = parser.parse_args(argv)
    pypdf = require("pypdf")
    try:
        if Path(args.input).resolve() == Path(args.output).resolve():
            raise ValueError("output path must differ from the input file")
        reader = open_reader(args.input, args.password)
        fields = collect_fields(reader)
        if not fields:
            dump({"written": False, "problems": ["the PDF has no fillable fields - use pdf_overlay.py"]})
            return EXIT_FAILED
        values, problems, warnings = normalise(fields, load_values(args.values))
    except (OSError, ValueError, PermissionError, json.JSONDecodeError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return EXIT_USAGE
    if problems and not args.force:
        dump({"written": False, "problems": problems, "warnings": warnings})
        return EXIT_FAILED

    kinds = {f["name"]: f["type"] for f in fields}
    writer = pypdf.PdfWriter(clone_from=reader)
    set_buttons(writer, values, kinds)
    if args.flatten:
        flatten(writer, values, kinds, fields, warnings)
    else:
        text_values = {k: v for k, v in values.items() if kinds.get(k) not in ("checkbox", "radio")}
        for page in writer.pages:
            if "/Annots" in page and text_values:
                writer.update_page_form_field_values(page, text_values, auto_regenerate=True)
        writer.set_need_appearances_writer(True)
        if any(has_cjk(str(v)) for v in text_values.values()):
            warnings.append(
                "CJK values: viewers that do not rebuild field appearances may show them wrongly; use --flatten for a fixed result"
            )
    Path(args.output).parent.mkdir(parents=True, exist_ok=True)
    with open(args.output, "wb") as fh:
        writer.write(fh)
    mismatches = verify(args.output, values, args.flatten)
    dump(
        {
            "written": True,
            "output": str(Path(args.output).resolve()),
            "filled": len(values),
            "flattened": args.flatten,
            "problems": problems,
            "warnings": warnings,
            "verifyMismatches": mismatches,
            "next": "render the filled pages with pdf_render.py and look at them before reporting success",
        }
    )
    return EXIT_FAILED if mismatches or problems else EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
