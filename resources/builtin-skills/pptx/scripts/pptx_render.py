#!/usr/bin/env python3
# Copyright (c) 2026 HoneyMeta (EasyIdea)
# SPDX-License-Identifier: AGPL-3.0-only
# Part of the EasyIdea built-in PPTX skill; see LICENSE.txt in the skill folder.
"""Render slides to PNG thumbnails for visual QA: LibreOffice -> PDF -> images.

Usage
  python pptx_render.py deck.pptx [--out DIR] [--dpi 60] [--slides 1-3,7] [--grid 4] [--keep-pdf]

Writes DIR/slide-01.png ... and, with --grid N (default 4, 0 = off), a contact sheet
DIR/contact-sheet.png with N columns and slide numbers. Prints a JSON summary.

Needs LibreOffice (soffice) for the PDF step. Page rendering uses the first available of:
pypdfium2 (python -m pip install pypdfium2), poppler's pdftoppm on PATH, or an already
installed PyMuPDF. Works for .docx/.xlsx/.odp too. Exit codes: 0 ok, 2 error, 3 a tool is missing.
LibreOffice substitutes fonts that are not installed, so check text fit with that in mind.
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ooxml import find_soffice, soffice_convert  # noqa: E402


def parse_pages(spec: str | None, count: int) -> list[int]:
    """'1-3,5,8-' -> 0-based indices in the given order; None/'all' -> every page."""
    if not spec or spec.strip().lower() == "all":
        return list(range(count))
    out: list[int] = []
    for chunk in spec.replace(" ", "").split(","):
        if not chunk:
            continue
        if chunk.lower() == "last":
            chunk = str(count)
        if "-" in chunk:
            a, b = chunk.split("-", 1)
            start = int(a) if a else 1
            end = int(b) if b else count
            step = 1 if end >= start else -1
            rng = range(start, end + step, step)
        else:
            rng = [int(chunk)]
        for n in rng:
            if not 1 <= n <= count:
                raise ValueError(f"page {n} is out of range 1..{count}")
            out.append(n - 1)
    return out


def render_pdf(pdf: Path, out_dir: Path, dpi: int, pages_spec: str | None, prefix: str) -> tuple[list[Path], str]:
    """Render PDF pages to PNG with pypdfium2, pdftoppm or PyMuPDF (first that works)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    try:
        import pypdfium2 as pdfium  # type: ignore

        doc = pdfium.PdfDocument(str(pdf))
        indices = parse_pages(pages_spec, len(doc))
        paths = []
        for i in indices:
            image = doc[i].render(scale=dpi / 72).to_pil()
            path = out_dir / f"{prefix}-{i + 1:02d}.png"
            image.save(path)
            paths.append(path)
        doc.close()
        return paths, "pypdfium2"
    except ImportError:
        pass
    pdftoppm = shutil.which("pdftoppm")
    if pdftoppm:
        count = _page_count(pdf)
        indices = parse_pages(pages_spec, count) if count else []
        paths = []
        with tempfile.TemporaryDirectory() as tmp:
            for i in indices:
                stem = Path(tmp) / f"p{i + 1}"
                subprocess.run(
                    [pdftoppm, "-png", "-r", str(dpi), "-f", str(i + 1), "-l", str(i + 1), "-singlefile", str(pdf), str(stem)],
                    check=True,
                    capture_output=True,
                )
                path = out_dir / f"{prefix}-{i + 1:02d}.png"
                shutil.move(str(stem) + ".png", path)
                paths.append(path)
        return paths, "pdftoppm"
    try:
        import fitz  # type: ignore  # PyMuPDF: used only when the user already has it

        doc = fitz.open(str(pdf))
        indices = parse_pages(pages_spec, doc.page_count)
        paths = []
        for i in indices:
            path = out_dir / f"{prefix}-{i + 1:02d}.png"
            doc[i].get_pixmap(dpi=dpi).save(str(path))
            paths.append(path)
        return paths, "pymupdf"
    except ImportError:
        pass
    raise LookupError("no PDF renderer: run `python -m pip install pypdfium2` (or put poppler's pdftoppm on PATH)")


def _page_count(pdf: Path) -> int:
    try:
        from pypdf import PdfReader  # type: ignore

        return len(PdfReader(str(pdf)).pages)
    except Exception:
        pdfinfo = shutil.which("pdfinfo")
        if not pdfinfo:
            return 0
        out = subprocess.run([pdfinfo, str(pdf)], capture_output=True, text=True).stdout
        for line in out.splitlines():
            if line.startswith("Pages:"):
                return int(line.split()[1])
    return 0


def contact_sheet(images: list[Path], dest: Path, columns: int) -> Path | None:
    try:
        from PIL import Image, ImageDraw  # type: ignore
    except ImportError:
        return None
    if not images:
        return None
    tiles = [Image.open(p).convert("RGB") for p in images]
    tw = max(t.width for t in tiles)
    th = max(t.height for t in tiles)
    label_h = 18
    gap = 8
    columns = max(1, min(columns, len(tiles)))
    rows = (len(tiles) + columns - 1) // columns
    sheet = Image.new("RGB", (columns * (tw + gap) + gap, rows * (th + label_h + gap) + gap), "#d9d9d9")
    draw = ImageDraw.Draw(sheet)
    for k, (tile, path) in enumerate(zip(tiles, images)):
        r, c = divmod(k, columns)
        x = gap + c * (tw + gap)
        y = gap + r * (th + label_h + gap)
        draw.text((x + 2, y + 2), path.stem.split("-")[-1].lstrip("0") or "0", fill="#000000")
        sheet.paste(tile, (x, y + label_h))
    sheet.save(dest)
    return dest


def main(argv=None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("file")
    parser.add_argument("--out", help="output folder (default: <file stem>-render next to the file)")
    parser.add_argument("--dpi", type=int, default=60, help="60 is enough to spot layout problems; use 110+ to read text")
    parser.add_argument("--slides", help="1-based slides such as 1-3,7 (default all)")
    parser.add_argument("--grid", type=int, default=4, help="contact sheet columns (0 = no contact sheet)")
    parser.add_argument("--keep-pdf", action="store_true")
    args = parser.parse_args(argv)

    src = Path(args.file).resolve()
    if not src.is_file():
        print(f"error: {src} not found", file=sys.stderr)
        return 2
    out_dir = Path(args.out).resolve() if args.out else src.with_name(src.stem + "-render")
    if src.suffix.lower() != ".pdf" and not find_soffice():
        print(
            json.dumps(
                {"rendered": False, "reason": "LibreOffice (soffice) not found; visual check not possible here"},
                ensure_ascii=False,
            )
        )
        return 3
    with tempfile.TemporaryDirectory(prefix="easyidea-render-") as tmp:
        try:
            pdf = src if src.suffix.lower() == ".pdf" else soffice_convert(src, Path(tmp), "pdf")
            images, engine = render_pdf(pdf, out_dir, args.dpi, args.slides, "slide")
        except LookupError as exc:
            print(json.dumps({"rendered": False, "reason": str(exc)}, ensure_ascii=False))
            return 3
        except (RuntimeError, ValueError, OSError, subprocess.SubprocessError) as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 2
        kept_pdf = None
        if args.keep_pdf and pdf != src:
            kept_pdf = out_dir / (src.stem + ".pdf")
            shutil.copyfile(pdf, kept_pdf)
    sheet = contact_sheet(images, out_dir / "contact-sheet.png", args.grid) if args.grid else None
    print(
        json.dumps(
            {
                "rendered": True,
                "engine": engine,
                "outDir": str(out_dir),
                "images": [str(p) for p in images],
                "contactSheet": str(sheet) if sheet else None,
                "pdf": str(kept_pdf) if kept_pdf else None,
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
