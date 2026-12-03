#!/usr/bin/env python3
# Copyright (c) 2026 HoneyMeta (EasyIdea)
# SPDX-License-Identifier: AGPL-3.0-only
# Part of the EasyIdea built-in PDF skill; see LICENSE.txt in the skill folder.
"""Summarise a PDF as JSON: pages, page sizes, rotation, metadata, encryption, forms, text per page.

Usage
  python pdf_info.py file.pdf [--password PW] [--no-text]

Per page: size in points and millimetres, /Rotate, characters of extractable text and the
number of embedded images. "likelyScanned" marks pages with images but (almost) no text:
those need OCR or a visual read of the rendered page (pdf_render.py).
Needs pypdf (python -m pip install pypdf). Exit codes: 0 ok, 2 error, 3 missing package.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_util import EXIT_OK, EXIT_USAGE, dump, open_reader, utf8_stdout  # noqa: E402

TEXT_SAMPLE_PAGES = 300


def _image_count(page) -> int:
    try:
        resources = page.get("/Resources") or {}
        xobjects = resources.get("/XObject") or {}
        count = 0
        for ref in xobjects.values():
            obj = ref.get_object()
            if obj.get("/Subtype") == "/Image":
                count += 1
        return count
    except Exception:
        return 0


def main(argv=None) -> int:
    utf8_stdout()
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("file")
    parser.add_argument("--password")
    parser.add_argument("--no-text", action="store_true", help="skip text extraction (faster on big files)")
    args = parser.parse_args(argv)
    try:
        reader = open_reader(args.file, args.password)
    except (OSError, PermissionError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return EXIT_USAGE
    except Exception as exc:  # pypdf raises PdfReadError subclasses for damaged files
        print(f"error: cannot read PDF: {exc}", file=sys.stderr)
        return EXIT_USAGE

    root = reader.trailer["/Root"]
    acroform = root.get("/AcroForm")
    fields = {}
    try:
        fields = reader.get_fields() or {}
    except Exception:
        pass
    has_xfa = bool(acroform and acroform.get_object().get("/XFA"))
    metadata = {}
    try:
        metadata = {k.lstrip("/"): str(v) for k, v in (reader.metadata or {}).items()}
    except Exception:
        pass

    pages = []
    for index, page in enumerate(reader.pages):
        box = page.mediabox
        width, height = float(box.width), float(box.height)
        info = {
            "page": index + 1,
            "widthPt": round(width, 1),
            "heightPt": round(height, 1),
            "widthMm": round(width / 72 * 25.4, 1),
            "heightMm": round(height / 72 * 25.4, 1),
            "rotation": int(page.get("/Rotate", 0) or 0) % 360,
            "images": _image_count(page),
        }
        if not args.no_text and index < TEXT_SAMPLE_PAGES:
            try:
                text = page.extract_text() or ""
            except Exception:
                text = ""
            info["textChars"] = len(text.strip())
            info["likelyScanned"] = info["images"] > 0 and info["textChars"] < 20
        pages.append(info)

    scanned = [p["page"] for p in pages if p.get("likelyScanned")]
    try:
        outline_count = len(reader.outline)
    except Exception:
        outline_count = 0
    dump(
        {
            "file": args.file,
            "pages": len(reader.pages),
            "pdfVersion": reader.pdf_header,
            "encrypted": reader.is_encrypted,
            "metadata": metadata,
            "hasAcroForm": acroform is not None,
            "formFields": len(fields),
            "hasXFA": has_xfa,
            "topLevelBookmarks": outline_count,
            "likelyScannedPages": scanned,
            "textSampledPages": min(len(reader.pages), TEXT_SAMPLE_PAGES) if not args.no_text else 0,
            "pageInfo": pages,
        }
    )
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
