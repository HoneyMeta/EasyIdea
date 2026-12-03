#!/usr/bin/env python3
# Copyright (c) 2026 HoneyMeta (EasyIdea)
# SPDX-License-Identifier: AGPL-3.0-only
# Part of the EasyIdea built-in PDF skill; see LICENSE.txt in the skill folder.
"""List the fillable (AcroForm) fields of a PDF.

Usage
  python pdf_form_fields.py form.pdf [--password PW] [--template values.json]

Prints JSON: {"fillable": bool, "xfa": bool, "fields": [...]} where each field has
  name        fully qualified name (use it as the key in the values file)
  type        text | checkbox | radio | combo | list | button | signature
  value       current value
  page, rect  first widget: page (1-based) and [x0, y0, x1, y1] in PDF points (origin bottom-left)
  rectTopLeft the same box as [x0, top, x1, bottom] with the origin at the top-left (like images)
  onValue     checkbox: the "checked" state name, e.g. "/Yes" or "/On"
  options     radio: state names; combo/list: [{"export", "display"}]
  maxLen, multiline, readOnly, required, widgets (all widget boxes)
--template writes {name: current value} as a starting point for pdf_form_fill.py
(checkbox -> true/false, radio -> state name or "", others -> text).

"fillable": false means there are no real fields: use pdf_overlay.py instead (see forms-guide.md).
"xfa": true means an XFA form; pypdf can only fill its AcroForm fallback, if there is one.
Needs pypdf. Exit codes: 0 ok, 2 error, 3 missing package.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_util import EXIT_OK, EXIT_USAGE, dump, open_reader, utf8_stdout  # noqa: E402

FF_READ_ONLY = 1
FF_REQUIRED = 1 << 1
FF_MULTILINE = 1 << 12
FF_RADIO = 1 << 15
FF_PUSHBUTTON = 1 << 16
FF_COMBO = 1 << 17
FF_EDIT = 1 << 18


def _obj(value):
    return value.get_object() if value is not None and hasattr(value, "get_object") else value


def inherited(node, key):
    node = _obj(node)
    while node is not None:
        if key in node:
            return _obj(node[key])
        node = _obj(node.get("/Parent"))
    return None


def full_name(node) -> str:
    parts = []
    node = _obj(node)
    while node is not None:
        if "/T" in node:
            parts.append(str(node["/T"]))
        node = _obj(node.get("/Parent"))
    return ".".join(reversed(parts))


def _kind(ft, ff: int) -> str:
    if ft == "/Tx":
        return "text"
    if ft == "/Btn":
        if ff & FF_PUSHBUTTON:
            return "button"
        return "radio" if ff & FF_RADIO else "checkbox"
    if ft == "/Ch":
        return "combo" if ff & FF_COMBO else "list"
    if ft == "/Sig":
        return "signature"
    return "unknown"


def _value(raw):
    if raw is None:
        return None
    if isinstance(raw, list):
        return [str(v) for v in raw]
    return str(raw)


def _on_state(widget):
    ap = _obj(widget.get("/AP"))
    normal = _obj(ap.get("/N")) if ap else None
    if normal is None or not hasattr(normal, "keys"):
        return None
    return next((str(k) for k in normal.keys() if str(k) != "/Off"), None)


def collect_fields(reader) -> list[dict]:
    fields: dict[str, dict] = {}
    for page_no, page in enumerate(reader.pages, start=1):
        box = page.mediabox
        llx, lly, height = float(box.left), float(box.bottom), float(box.height)
        for ref in page.get("/Annots") or []:
            widget = _obj(ref)
            if widget is None or widget.get("/Subtype") != "/Widget":
                continue
            field = widget if "/T" in widget else (_obj(widget.get("/Parent")) or widget)
            name = full_name(field)
            if not name:
                continue
            ff = int(inherited(widget, "/Ff") or 0)
            kind = _kind(inherited(widget, "/FT"), ff)
            x0, y0, x1, y1 = (float(v) for v in widget.get("/Rect", [0, 0, 0, 0]))
            x0, x1 = sorted((x0, x1))
            y0, y1 = sorted((y0, y1))
            rect = [round(x0, 1), round(y0, 1), round(x1, 1), round(y1, 1)]
            top_left = [round(x0 - llx, 1), round(lly + height - y1, 1), round(x1 - llx, 1), round(lly + height - y0, 1)]
            widget_info = {"page": page_no, "rect": rect, "rectTopLeft": top_left}
            on = _on_state(widget) if kind in ("checkbox", "radio") else None
            if on:
                widget_info["onValue"] = on
            entry = fields.get(name)
            if entry is None:
                entry = {
                    "name": name,
                    "type": kind,
                    "value": _value(inherited(widget, "/V")),
                    "page": page_no,
                    "rect": rect,
                    "rectTopLeft": top_left,
                    "readOnly": bool(ff & FF_READ_ONLY),
                    "required": bool(ff & FF_REQUIRED),
                    "widgets": [],
                }
                if kind == "text":
                    entry["multiline"] = bool(ff & FF_MULTILINE)
                    max_len = inherited(widget, "/MaxLen")
                    entry["maxLen"] = int(max_len) if max_len is not None else None
                if kind in ("combo", "list"):
                    entry["editable"] = bool(ff & FF_EDIT)
                    options = []
                    for opt in inherited(widget, "/Opt") or []:
                        opt = _obj(opt)
                        if isinstance(opt, list) and len(opt) >= 2:
                            options.append({"export": str(_obj(opt[0])), "display": str(_obj(opt[1]))})
                        else:
                            options.append({"export": str(opt), "display": str(opt)})
                    entry["options"] = options
                fields[name] = entry
            entry["widgets"].append(widget_info)
            if kind == "checkbox" and on and "onValue" not in entry:
                entry["onValue"] = on
            if kind == "radio" and on:
                entry.setdefault("options", [])
                if on not in entry["options"]:
                    entry["options"].append(on)
    try:  # fields that have no widget on any page
        for name, info in (reader.get_fields() or {}).items():
            if name not in fields and info.get("/FT"):
                fields[name] = {
                    "name": name,
                    "type": _kind(info.get("/FT"), int(info.get("/Ff", 0) or 0)),
                    "value": _value(info.get("/V")),
                    "page": None,
                    "widgets": [],
                }
    except Exception:
        pass
    return sorted(fields.values(), key=lambda f: (f["page"] or 10**6, f.get("rectTopLeft", [0, 0])[1], f.get("rect", [0])[0]))


def template_values(fields: list[dict]) -> dict:
    out = {}
    for f in fields:
        if f["type"] in ("button", "signature", "unknown"):
            continue
        if f["type"] == "checkbox":
            out[f["name"]] = bool(f.get("value")) and f.get("value") != "/Off"
        elif f["type"] == "radio":
            value = f.get("value")
            out[f["name"]] = value.lstrip("/") if value and value != "/Off" else ""
        else:
            out[f["name"]] = f.get("value") or ""
    return out


def main(argv=None) -> int:
    utf8_stdout()
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("file")
    parser.add_argument("--password")
    parser.add_argument("--template", help="write a values JSON skeleton here")
    args = parser.parse_args(argv)
    try:
        reader = open_reader(args.file, args.password)
    except Exception as exc:
        print(f"error: {exc}", file=sys.stderr)
        return EXIT_USAGE
    root = reader.trailer["/Root"]
    acro = _obj(root.get("/AcroForm"))
    fields = collect_fields(reader)
    result = {
        "file": args.file,
        "fillable": bool(fields),
        "xfa": bool(acro and acro.get("/XFA")),
        "fieldCount": len(fields),
        "fields": fields,
    }
    if args.template:
        Path(args.template).write_text(json.dumps(template_values(fields), ensure_ascii=False, indent=2), encoding="utf-8")
        result["template"] = args.template
    if not fields:
        result["hint"] = "no fillable fields: place text with pdf_overlay.py (see forms-guide.md)"
    dump(result)
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
