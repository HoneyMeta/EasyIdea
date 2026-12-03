#!/usr/bin/env python3
# Copyright (c) 2026 HoneyMeta (EasyIdea)
# SPDX-License-Identifier: AGPL-3.0-only
# Part of the EasyIdea built-in PDF skill; see LICENSE.txt in the skill folder.
"""Extract text, tables or positioned words from a PDF.

Usage
  python pdf_extract.py text   file.pdf [--pages 1-3] [--engine auto|pypdf|pdfplumber] [--layout] [--out text.md]
  python pdf_extract.py tables file.pdf [--pages 2] [--format md|csv|json] [--strategy lines|text] [--out DIR_or_FILE]
  python pdf_extract.py words  file.pdf [--pages 1] [--match "姓名|Name"] [--out words.json]

text    one "## Page N" section per page. auto = pdfplumber when installed (better spacing and
        reading order), else pypdf. --layout keeps the visual column layout.
tables  pdfplumber table finder. "lines" uses ruling lines (bordered tables), "text" uses word
        alignment (borderless tables). csv writes one file per table into --out DIR.
words   words with boxes in points, origin top-left (x0, top, x1, bottom) plus pdfY = baseline
        position in PDF space (origin bottom-left). Use them to place overlay text next to labels.

Needs pypdf and/or pdfplumber (python -m pip install pdfplumber). Exit codes: 0 ok, 2 error, 3 missing package.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_util import EXIT_OK, EXIT_USAGE, open_reader, parse_pages, require, utf8_stdout  # noqa: E402


def _has(module: str) -> bool:
    try:
        __import__(module)
        return True
    except ImportError:
        return False


def _emit(text: str, out: str | None) -> None:
    if out:
        Path(out).parent.mkdir(parents=True, exist_ok=True)
        Path(out).write_text(text, encoding="utf-8")
        print(json.dumps({"written": out, "chars": len(text)}, ensure_ascii=False))
    else:
        print(text)


def cmd_text(args) -> int:
    engine = args.engine
    if engine == "auto":
        engine = "pdfplumber" if _has("pdfplumber") else "pypdf"
    chunks = []
    if engine == "pdfplumber":
        pdfplumber = require("pdfplumber")
        with pdfplumber.open(args.file, password=args.password or None) as pdf:
            for i in parse_pages(args.pages, len(pdf.pages)):
                text = pdf.pages[i].extract_text(layout=args.layout) or ""
                chunks.append(f"## Page {i + 1}\n\n{text.rstrip()}\n")
    else:
        reader = open_reader(args.file, args.password)
        for i in parse_pages(args.pages, len(reader.pages)):
            page = reader.pages[i]
            text = page.extract_text(extraction_mode="layout") if args.layout else page.extract_text()
            chunks.append(f"## Page {i + 1}\n\n{(text or '').rstrip()}\n")
    body = "\n".join(chunks)
    if not body.replace("## Page", "").strip(" \n0123456789"):
        print("warning: no extractable text - the pages are probably scanned images (see pdf_render.py)", file=sys.stderr)
    _emit(body, args.out)
    return EXIT_OK


def _clean(cell) -> str:
    return re.sub(r"\s*\n\s*", " ", str(cell)).strip() if cell is not None else ""


def cmd_tables(args) -> int:
    pdfplumber = require("pdfplumber")
    settings = {"vertical_strategy": args.strategy, "horizontal_strategy": args.strategy}
    tables = []
    with pdfplumber.open(args.file, password=args.password or None) as pdf:
        for i in parse_pages(args.pages, len(pdf.pages)):
            for k, table in enumerate(pdf.pages[i].extract_tables(table_settings=settings), start=1):
                rows = [[_clean(c) for c in row] for row in table if any(c not in (None, "") for c in row)]
                if rows:
                    tables.append({"page": i + 1, "index": k, "rows": rows})
    if not tables:
        hint = "text" if args.strategy == "lines" else "lines"
        print(f"warning: no tables found; try --strategy {hint}", file=sys.stderr)
    if args.format == "json":
        _emit(json.dumps(tables, ensure_ascii=False, indent=2), args.out)
    elif args.format == "csv":
        out_dir = Path(args.out or "tables")
        out_dir.mkdir(parents=True, exist_ok=True)
        written = []
        for t in tables:
            path = out_dir / f"page{t['page']:03d}_table{t['index']}.csv"
            with path.open("w", newline="", encoding="utf-8-sig") as fh:  # BOM so Excel reads UTF-8
                csv.writer(fh).writerows(t["rows"])
            written.append(str(path))
        print(json.dumps({"tables": len(tables), "files": written}, ensure_ascii=False, indent=2))
    else:
        parts = []
        for t in tables:
            width = max(len(r) for r in t["rows"])
            rows = [r + [""] * (width - len(r)) for r in t["rows"]]
            lines = [f"### Page {t['page']} - table {t['index']}", "", "| " + " | ".join(rows[0]) + " |", "|" + "---|" * width]
            lines += ["| " + " | ".join(c.replace("|", "\\|") for c in r) + " |" for r in rows[1:]]
            parts.append("\n".join(lines) + "\n")
        _emit("\n".join(parts), args.out)
    return EXIT_OK


def cmd_words(args) -> int:
    pdfplumber = require("pdfplumber")
    pattern = re.compile(args.match) if args.match else None
    pages = []
    with pdfplumber.open(args.file, password=args.password or None) as pdf:
        for i in parse_pages(args.pages, len(pdf.pages)):
            page = pdf.pages[i]
            words = []
            for w in page.extract_words(keep_blank_chars=False, use_text_flow=True, extra_attrs=["size"]):
                if pattern and not pattern.search(w["text"]):
                    continue
                words.append(
                    {
                        "text": w["text"],
                        "x0": round(w["x0"], 1),
                        "top": round(w["top"], 1),
                        "x1": round(w["x1"], 1),
                        "bottom": round(w["bottom"], 1),
                        "size": round(w.get("size", 0), 1),
                        "pdfY": round(float(page.height) - w["bottom"] + 0.2 * w.get("size", 0), 1),
                    }
                )
            pages.append({"page": i + 1, "width": float(page.width), "height": float(page.height), "words": words})
    blocks = []
    for page in pages:  # one word per line keeps the output short and greppable
        words = ",\n".join("    " + json.dumps(w, ensure_ascii=False) for w in page["words"])
        head = json.dumps({k: v for k, v in page.items() if k != "words"}, ensure_ascii=False)[:-1]
        blocks.append(f'  {head}, "words": [\n{words}\n  ]}}')
    _emit("[\n" + ",\n".join(blocks) + "\n]", args.out)
    return EXIT_OK


def main(argv=None) -> int:
    utf8_stdout()
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="cmd", required=True)
    for name in ("text", "tables", "words"):
        p = sub.add_parser(name)
        p.add_argument("file")
        p.add_argument("--pages", help="1-based pages, e.g. 1-3,5,8- (default all)")
        p.add_argument("--password")
        p.add_argument("--out")
        if name == "text":
            p.add_argument("--engine", choices=["auto", "pypdf", "pdfplumber"], default="auto")
            p.add_argument("--layout", action="store_true")
        if name == "tables":
            p.add_argument("--format", choices=["md", "csv", "json"], default="md")
            p.add_argument("--strategy", choices=["lines", "text"], default="lines")
        if name == "words":
            p.add_argument("--match", help="regular expression; keep only matching words")
    args = parser.parse_args(argv)
    try:
        return {"text": cmd_text, "tables": cmd_tables, "words": cmd_words}[args.cmd](args)
    except (OSError, ValueError, PermissionError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return EXIT_USAGE


if __name__ == "__main__":
    sys.exit(main())
