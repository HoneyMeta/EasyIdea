#!/usr/bin/env python3
# Copyright (c) 2026 HoneyMeta (EasyIdea)
# SPDX-License-Identifier: AGPL-3.0-only
# Part of the EasyIdea built-in PDF skill; see LICENSE.txt in the skill folder.
"""Render PDF pages to PNG images (for reading scanned pages and checking placement).

Usage
  python pdf_render.py file.pdf [--out DIR] [--pages 1-3] [--dpi 110] [--grid 50] [--password PW]

Writes DIR/page-001.png ... (default DIR: <file stem>-pages next to the PDF) and prints JSON.
--grid N draws a light coordinate grid every N points, labelled in points with the origin at
the top-left - the same system pdf_overlay.py uses by default.
Pixel -> point: pt = px * 72 / dpi.

Renderer: pypdfium2 (python -m pip install pypdfium2), else poppler's pdftoppm on PATH, else an
already-installed PyMuPDF. Exit codes: 0 ok, 2 error, 3 no renderer available.
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_util import EXIT_MISSING_DEPENDENCY, EXIT_OK, EXIT_USAGE, dump, parse_pages, utf8_stdout  # noqa: E402


def page_count(pdf: str, password: str | None) -> int:
    try:
        from pypdf import PdfReader

        reader = PdfReader(pdf)
        if reader.is_encrypted:
            reader.decrypt(password or "")
        return len(reader.pages)
    except ImportError:
        pdfinfo = shutil.which("pdfinfo")
        if pdfinfo:
            out = subprocess.run([pdfinfo, pdf], capture_output=True, text=True).stdout
            for line in out.splitlines():
                if line.startswith("Pages:"):
                    return int(line.split()[1])
    return 0


def render(pdf: str, out_dir: Path, pages: str | None, dpi: int, password: str | None) -> tuple[list[Path], str]:
    out_dir.mkdir(parents=True, exist_ok=True)
    try:
        import pypdfium2 as pdfium  # type: ignore

        doc = pdfium.PdfDocument(pdf, password=password)
        try:
            doc.init_forms()  # draw filled form fields as viewers do
        except Exception:
            pass
        paths = []
        for i in parse_pages(pages, len(doc)):
            path = out_dir / f"page-{i + 1:03d}.png"
            doc[i].render(scale=dpi / 72).to_pil().save(path)
            paths.append(path)
        doc.close()
        return paths, "pypdfium2"
    except ImportError:
        pass
    pdftoppm = shutil.which("pdftoppm")
    if pdftoppm:
        paths = []
        with tempfile.TemporaryDirectory() as tmp:
            for i in parse_pages(pages, page_count(pdf, password)):
                stem = Path(tmp) / f"p{i + 1}"
                cmd = [pdftoppm, "-png", "-r", str(dpi), "-f", str(i + 1), "-l", str(i + 1), "-singlefile"]
                if password:
                    cmd += ["-upw", password]
                subprocess.run(cmd + [pdf, str(stem)], check=True, capture_output=True)
                path = out_dir / f"page-{i + 1:03d}.png"
                shutil.move(str(stem) + ".png", path)
                paths.append(path)
        return paths, "pdftoppm"
    try:
        import fitz  # type: ignore  # PyMuPDF, only when the user already has it

        doc = fitz.open(pdf)
        if doc.needs_pass:
            doc.authenticate(password or "")
        paths = []
        for i in parse_pages(pages, doc.page_count):
            path = out_dir / f"page-{i + 1:03d}.png"
            doc[i].get_pixmap(dpi=dpi).save(str(path))
            paths.append(path)
        return paths, "pymupdf"
    except ImportError:
        pass
    raise LookupError("no PDF renderer: run `python -m pip install pypdfium2` (or put poppler's pdftoppm on PATH)")


def draw_grid(path: Path, dpi: int, step_pt: int) -> None:
    from PIL import Image, ImageDraw  # pillow comes with pypdfium2

    image = Image.open(path).convert("RGB")
    draw = ImageDraw.Draw(image, "RGBA")
    scale = dpi / 72
    for pt in range(0, int(max(image.size) / scale) + 1, step_pt):
        px = round(pt * scale)
        strong = pt % (step_pt * 2) == 0
        color = (0, 120, 255, 110 if strong else 55)
        if px < image.width:
            draw.line([(px, 0), (px, image.height)], fill=color, width=1)
            if strong:
                draw.text((px + 2, 2), str(pt), fill=(0, 80, 200, 255))
        if px < image.height:
            draw.line([(0, px), (image.width, px)], fill=color, width=1)
            if strong and pt:
                draw.text((2, px + 2), str(pt), fill=(0, 80, 200, 255))
    image.save(path)


def main(argv=None) -> int:
    utf8_stdout()
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("file")
    parser.add_argument("--out")
    parser.add_argument("--pages")
    parser.add_argument("--dpi", type=int, default=110)
    parser.add_argument("--grid", type=int, default=0, help="grid step in points (0 = off)")
    parser.add_argument("--password")
    args = parser.parse_args(argv)
    src = Path(args.file).resolve()
    if not src.is_file():
        print(f"error: {src} not found", file=sys.stderr)
        return EXIT_USAGE
    out_dir = Path(args.out).resolve() if args.out else src.with_name(src.stem + "-pages")
    try:
        paths, engine = render(str(src), out_dir, args.pages, args.dpi, args.password)
        if args.grid:
            for path in paths:
                draw_grid(path, args.dpi, args.grid)
    except LookupError as exc:
        dump({"rendered": False, "reason": str(exc)})
        return EXIT_MISSING_DEPENDENCY
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return EXIT_USAGE
    dump({"rendered": True, "engine": engine, "dpi": args.dpi, "outDir": str(out_dir), "images": [str(p) for p in paths]})
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
