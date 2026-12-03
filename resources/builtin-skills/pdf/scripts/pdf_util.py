# Copyright (c) 2026 HoneyMeta (EasyIdea)
# SPDX-License-Identifier: AGPL-3.0-only
# Part of the EasyIdea built-in PDF skill; see LICENSE.txt in the skill folder.
"""Shared helpers for the PDF scripts (imported, not run directly)."""

from __future__ import annotations

import importlib
import json
import re
import sys

EXIT_OK = 0
EXIT_FAILED = 1
EXIT_USAGE = 2
EXIT_MISSING_DEPENDENCY = 3

PIP_NAMES = {"pypdf": "pypdf", "pdfplumber": "pdfplumber", "reportlab": "reportlab", "pypdfium2": "pypdfium2", "PIL": "pillow"}


def utf8_stdout() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")


def require(module: str):
    """Import a third-party module or exit with code 3 and the pip command to run."""
    try:
        return importlib.import_module(module)
    except ImportError:
        top = module.split(".")[0]
        pip_name = PIP_NAMES.get(top, top)
        print(
            f"Missing Python package '{pip_name}'. Install it, then run the command again:\n"
            f"  python -m pip install {pip_name}",
            file=sys.stderr,
        )
        sys.exit(EXIT_MISSING_DEPENDENCY)


def parse_pages(spec: str | None, count: int) -> list[int]:
    """'1-3,5,8-' / 'last' / 'all' -> 0-based page indices in the order given (1-based input)."""
    if spec is None or not str(spec).strip() or str(spec).strip().lower() == "all":
        return list(range(count))
    out: list[int] = []
    for chunk in str(spec).replace(" ", "").split(","):
        if not chunk:
            continue
        chunk = chunk.lower().replace("last", str(count))
        if "-" in chunk:
            a, b = chunk.split("-", 1)
            start = int(a) if a else 1
            end = int(b) if b else count
            step = 1 if end >= start else -1
            numbers = range(start, end + step, step)
        else:
            numbers = [int(chunk)]
        for n in numbers:
            if not 1 <= n <= count:
                raise ValueError(f"page {n} is out of range 1..{count}")
            out.append(n - 1)
    return out


def open_reader(path: str, password: str | None = None):
    pypdf = require("pypdf")
    reader = pypdf.PdfReader(path)
    if reader.is_encrypted:
        if reader.decrypt(password or "") == 0:
            raise PermissionError("the PDF is encrypted; pass --password")
    return reader


_NUM_LIST = re.compile(r"\[\s+((?:-?[\d.]+,\s+)*-?[\d.]+)\s+\]")


def dump(obj) -> None:
    """Print indented JSON, keeping short number lists (boxes, sizes) on one line."""
    text = json.dumps(obj, ensure_ascii=False, indent=2, default=str)
    print(_NUM_LIST.sub(lambda m: "[" + ", ".join(x.strip() for x in m.group(1).split(",")) + "]", text))
