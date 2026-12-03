#!/usr/bin/env python3
# Copyright (c) 2026 HoneyMeta (EasyIdea)
# SPDX-License-Identifier: AGPL-3.0-only
# Part of the EasyIdea built-in PDF skill; see LICENSE.txt in the skill folder.
"""Page operations with pypdf. Pages are 1-based: "1-3,5,8-", "last", "5-1" (reverse).

Usage
  python pdf_pages.py merge   out.pdf a.pdf b.pdf:1-3 c.pdf:last      (FILE:PAGES selects pages)
  python pdf_pages.py extract in.pdf out.pdf --pages 3,1,2            (also reorders / duplicates)
  python pdf_pages.py delete  in.pdf out.pdf --pages 2,4
  python pdf_pages.py split   in.pdf OUT_DIR [--every 1 | --ranges "1-3,4-9"] [--prefix part]
  python pdf_pages.py rotate  in.pdf out.pdf --degrees 90 [--pages 2-3]   (clockwise, multiple of 90)

Always writes new files; the input is never modified (refuses out == in).
Prints JSON with the output path(s) and page counts. Needs pypdf. Exit codes: 0 ok, 2 error, 3 missing package.
"""

from __future__ import annotations

import argparse
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_util import EXIT_OK, EXIT_USAGE, dump, open_reader, parse_pages, require, utf8_stdout  # noqa: E402


def _writer():
    return require("pypdf").PdfWriter()


def _save(writer, out: str, inputs: list[str]) -> dict:
    out_path = Path(out).resolve()
    for src in inputs:
        if Path(src).resolve() == out_path:
            raise ValueError("output path must differ from the input file")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "wb") as fh:
        writer.write(fh)
    return {"output": str(out_path), "pages": len(writer.pages)}


def _split_spec(item: str) -> tuple[str, str | None]:
    """'file.pdf:1-3' -> ('file.pdf', '1-3'); keeps Windows drive letters intact."""
    match = re.match(r"^(.*\.pdf):([0-9,\-last ]+)$", item, re.IGNORECASE)
    if match and os.path.exists(match.group(1)):
        return match.group(1), match.group(2)
    return item, None


def cmd_merge(args) -> int:
    writer = _writer()
    sources = []
    for item in args.inputs:
        path, spec = _split_spec(item)
        reader = open_reader(path, args.password)
        indices = parse_pages(spec, len(reader.pages))
        if spec is None:
            writer.append(reader)  # keeps bookmarks of whole files
        else:
            for i in indices:
                writer.add_page(reader.pages[i])
        sources.append({"file": path, "pages": len(indices)})
    result = _save(writer, args.output, [_split_spec(i)[0] for i in args.inputs])
    result["sources"] = sources
    dump(result)
    return EXIT_OK


def cmd_extract(args, delete: bool = False) -> int:
    reader = open_reader(args.input, args.password)
    picked = parse_pages(args.pages, len(reader.pages))
    if delete:
        drop = set(picked)
        picked = [i for i in range(len(reader.pages)) if i not in drop]
        if not picked:
            raise ValueError("deleting these pages would leave an empty PDF")
    writer = _writer()
    for i in picked:
        writer.add_page(reader.pages[i])
    result = _save(writer, args.output, [args.input])
    result["sourcePages"] = [i + 1 for i in picked]
    dump(result)
    return EXIT_OK


def cmd_split(args) -> int:
    reader = open_reader(args.input, args.password)
    count = len(reader.pages)
    groups: list[list[int]] = []
    if args.ranges:
        for chunk in args.ranges.split(","):
            groups.append(parse_pages(chunk, count))
    else:
        step = max(1, args.every)
        groups = [list(range(i, min(i + step, count))) for i in range(0, count, step)]
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    prefix = args.prefix or Path(args.input).stem
    outputs = []
    for group in groups:
        writer = _writer()
        for i in group:
            writer.add_page(reader.pages[i])
        label = f"{group[0] + 1}" if len(group) == 1 else f"{group[0] + 1}-{group[-1] + 1}"
        outputs.append(_save(writer, str(out_dir / f"{prefix}_p{label}.pdf"), [args.input]))
    dump({"outputs": outputs, "files": len(outputs)})
    return EXIT_OK


def cmd_rotate(args) -> int:
    if args.degrees % 90:
        raise ValueError("--degrees must be a multiple of 90")
    reader = open_reader(args.input, args.password)
    targets = set(parse_pages(args.pages, len(reader.pages)))
    writer = _writer()
    for i, page in enumerate(reader.pages):
        added = writer.add_page(page)
        if i in targets:
            added.rotate(args.degrees)
    result = _save(writer, args.output, [args.input])
    result["rotatedPages"] = sorted(i + 1 for i in targets)
    dump(result)
    return EXIT_OK


def main(argv=None) -> int:
    utf8_stdout()
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--password", help="password for encrypted inputs")
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("merge", parents=[common])
    p.add_argument("output")
    p.add_argument("inputs", nargs="+")
    for name in ("extract", "delete"):
        p = sub.add_parser(name, parents=[common])
        p.add_argument("input")
        p.add_argument("output")
        p.add_argument("--pages", required=True)
    p = sub.add_parser("split", parents=[common])
    p.add_argument("input")
    p.add_argument("out_dir")
    p.add_argument("--every", type=int, default=1)
    p.add_argument("--ranges")
    p.add_argument("--prefix")
    p = sub.add_parser("rotate", parents=[common])
    p.add_argument("input")
    p.add_argument("output")
    p.add_argument("--degrees", type=int, default=90)
    p.add_argument("--pages")
    args = parser.parse_args(argv)
    try:
        if args.cmd == "merge":
            return cmd_merge(args)
        if args.cmd in ("extract", "delete"):
            return cmd_extract(args, delete=args.cmd == "delete")
        if args.cmd == "split":
            return cmd_split(args)
        return cmd_rotate(args)
    except (OSError, ValueError, PermissionError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return EXIT_USAGE


if __name__ == "__main__":
    sys.exit(main())
