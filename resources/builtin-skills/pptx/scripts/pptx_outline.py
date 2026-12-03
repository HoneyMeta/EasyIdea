#!/usr/bin/env python3
# Copyright (c) 2026 HoneyMeta (EasyIdea)
# SPDX-License-Identifier: AGPL-3.0-only
# Part of the EasyIdea built-in PPTX skill; see LICENSE.txt in the skill folder.
"""Dump the outline of a .pptx and run layout QA checks (standard library only).

Usage
  python pptx_outline.py deck.pptx                 Markdown outline: titles, text, tables, charts, images, notes
  python pptx_outline.py deck.pptx --json          full structure incl. shape geometry (inches)
  python pptx_outline.py deck.pptx --check         outline + QA findings; exit code 1 when problems are found

QA findings (heuristic, verify with pptx_render.py): empty slides, missing titles, leftover
placeholder text, shapes outside the slide, overlapping text boxes, text that probably
overflows its box (needs explicit font sizes, which pptxgenjs always writes), text-only slides.
"""

from __future__ import annotations

import argparse
import json
import math
import posixpath
import re
import sys
import unicodedata
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ooxml import A_NS, P_NS, REL_NS, parse_xml, read_rels  # noqa: E402

C_NS = "http://schemas.openxmlformats.org/drawingml/2006/chart"
MC_NS = "http://schemas.openxmlformats.org/markup-compatibility/2006"
EMU_PER_INCH = 914400
P = f"{{{P_NS}}}"
A = f"{{{A_NS}}}"
C = f"{{{C_NS}}}"
R_ID = f"{{{REL_NS}}}id"
R_EMBED = f"{{{REL_NS}}}embed"
LEFTOVER_RE = re.compile(
    r"click to (add|edit)|lorem ipsum|单击此处|点击此处|在此处(输入|添加)|placeholder|\bTODO\b|\bTBD\b|xxxx",
    re.IGNORECASE,
)
DEFAULT_INSETS = (91440, 45720, 91440, 45720)  # l, t, r, b in EMU


class Deck:
    def __init__(self, path: Path):
        self.zf = zipfile.ZipFile(path)
        self.names = set(self.zf.namelist())
        self._xml_cache: dict[str, object] = {}

    def xml(self, part: str):
        if part not in self._xml_cache:
            self._xml_cache[part] = parse_xml(self.zf.read(part), part) if part in self.names else None
        return self._xml_cache[part]

    def rels(self, part: str) -> dict:
        return read_rels(self.zf, part, self.names)


def _text_of_paragraph(p) -> str:
    out = []
    for node in p:
        tag = node.tag
        if tag in (f"{A}r", f"{A}fld"):
            t = node.find(f"{A}t")
            out.append((t.text or "") if t is not None else "")
        elif tag == f"{A}br":
            out.append("\n")
    return "".join(out)


def _size_of(rpr) -> float | None:
    return int(rpr.get("sz")) / 100 if rpr is not None and rpr.get("sz") else None


def _paragraphs(tx_body) -> list[dict]:
    paras = []
    if tx_body is None:
        return paras
    for p in tx_body.findall(f"{A}p"):
        sizes = []
        for rpr in p.iter():
            if rpr.tag in (f"{A}rPr", f"{A}endParaRPr", f"{A}defRPr") and rpr.get("sz"):
                sizes.append(int(rpr.get("sz")) / 100)
        runs: list[tuple[str, float | None]] = []  # (text, explicit size) for width estimates
        for node in p:
            if node.tag in (f"{A}r", f"{A}fld"):
                t = node.find(f"{A}t")
                runs.append(((t.text or "") if t is not None else "", _size_of(node.find(f"{A}rPr"))))
            elif node.tag == f"{A}br":
                runs.append(("\n", None))
        ppr = p.find(f"{A}pPr")
        level = int(ppr.get("lvl", "0")) if ppr is not None else 0
        paras.append({"text": _text_of_paragraph(p), "level": level, "sizes": sizes, "_runs": runs})
    return paras


def _xfrm(el, tag_parent: str):
    sp_pr = el.find(tag_parent)
    if sp_pr is None:
        return None
    xfrm = sp_pr.find(f"{A}xfrm") if tag_parent != f"{P}xfrm" else sp_pr
    if xfrm is None:
        return None
    off, ext = xfrm.find(f"{A}off"), xfrm.find(f"{A}ext")
    if off is None or ext is None:
        return None
    return [int(off.get("x", 0)), int(off.get("y", 0)), int(ext.get("cx", 0)), int(ext.get("cy", 0))]


def _apply(transform, rect):
    if rect is None or transform is None:
        return rect
    (ox, oy, sx, sy) = transform
    return [ox + rect[0] * sx, oy + rect[1] * sy, rect[2] * sx, rect[3] * sy]


def _group_transform(grp, parent):
    gsp = grp.find(f"{P}grpSpPr")
    xfrm = gsp.find(f"{A}xfrm") if gsp is not None else None
    if xfrm is None:
        return parent
    off, ext, choff, chext = (xfrm.find(f"{A}{t}") for t in ("off", "ext", "chOff", "chExt"))
    if None in (off, ext, choff, chext):
        return parent
    cx, cy = int(chext.get("cx", 0)) or 1, int(chext.get("cy", 0)) or 1
    sx, sy = int(ext.get("cx", 0)) / cx, int(ext.get("cy", 0)) / cy
    ox = int(off.get("x", 0)) - int(choff.get("x", 0)) * sx
    oy = int(off.get("y", 0)) - int(choff.get("y", 0)) * sy
    local = (ox, oy, sx, sy)
    if parent is None:
        return local
    pox, poy, psx, psy = parent
    return (pox + ox * psx, poy + oy * psy, sx * psx, sy * psy)


def _placeholder(el):
    nv = el.find(f"{P}nvSpPr")
    if nv is None:
        return None
    nvpr = nv.find(f"{P}nvPr")
    ph = nvpr.find(f"{P}ph") if nvpr is not None else None
    if ph is None:
        return None
    return {"type": ph.get("type", "obj"), "idx": ph.get("idx")}


def _inherited_rect(deck: Deck, ph: dict, layout_part: str | None):
    """Placeholder geometry inherited from the layout, then the master."""
    if not layout_part:
        return None
    chain = [layout_part]
    master = next((r["part"] for r in deck.rels(layout_part).values() if r["type"].endswith("/slideMaster")), None)
    if master:
        chain.append(master)
    for part in chain:
        root = deck.xml(part)
        if root is None:
            continue
        for sp in root.iter(f"{P}sp"):
            other = _placeholder(sp)
            if other is None:
                continue
            same_idx = ph.get("idx") is not None and other.get("idx") == ph.get("idx")
            same_type = other["type"] == ph["type"] or (
                ph["type"] in ("title", "ctrTitle") and other["type"] in ("title", "ctrTitle")
            )
            if same_idx or (part != layout_part and same_type) or (ph.get("idx") is None and same_type):
                rect = _xfrm(sp, f"{P}spPr")
                if rect:
                    return rect
    return None


def _chart_summary(deck: Deck, chart_part: str) -> dict:
    root = deck.xml(chart_part)
    if root is None:
        return {"part": chart_part}
    plot = root.find(f".//{C}plotArea")
    kinds = []
    series = []
    if plot is not None:
        for child in plot:
            local = child.tag.split("}")[-1]
            if local.endswith("Chart"):
                kinds.append(local)
                for ser in child.findall(f"{C}ser"):
                    name = "".join(v.text or "" for v in ser.iterfind(f"{C}tx//{C}v"))
                    points = len(ser.findall(f".//{C}val//{C}pt")) or len(ser.findall(f".//{C}yVal//{C}pt"))
                    series.append({"name": name, "points": points})
    title = "".join(t.text or "" for t in root.iterfind(f".//{C}title//{A}t"))
    return {"part": chart_part, "types": kinds, "series": series, "title": title}


def _walk(deck: Deck, container, slide_part: str, rels: dict, layout_part, transform, shapes: list) -> None:
    for el in container:
        tag = el.tag
        if tag == f"{{{MC_NS}}}AlternateContent":
            branch = el.find(f"{{{MC_NS}}}Fallback")
            if branch is None:
                branch = el.find(f"{{{MC_NS}}}Choice")
            if branch is not None:
                _walk(deck, branch, slide_part, rels, layout_part, transform, shapes)
            continue
        if tag == f"{P}grpSp":
            _walk(deck, el, slide_part, rels, layout_part, _group_transform(el, transform), shapes)
            continue
        if tag not in (f"{P}sp", f"{P}pic", f"{P}graphicFrame", f"{P}cxnSp"):
            continue
        nv = next((c for c in el if c.tag.startswith(P) and c.tag.endswith("Pr") and c.tag.startswith(f"{P}nv")), None)
        cnv = nv.find(f"{P}cNvPr") if nv is not None else None
        shape = {
            "kind": tag.split("}")[-1],
            "name": cnv.get("name", "") if cnv is not None else "",
            "id": cnv.get("id", "") if cnv is not None else "",
        }
        if tag == f"{P}graphicFrame":
            rect = _xfrm(el, f"{P}xfrm")
        else:
            rect = _xfrm(el, f"{P}spPr")
        ph = _placeholder(el) if tag == f"{P}sp" else None
        if ph:
            shape["placeholder"] = ph
            if rect is None:
                rect = _inherited_rect(deck, ph, layout_part)
                shape["geometryInherited"] = rect is not None
        rect = _apply(transform, rect)
        if rect:
            shape["rect"] = [round(v / EMU_PER_INCH, 3) for v in rect]
            shape["_emu"] = rect
        if tag == f"{P}sp":
            tx = el.find(f"{P}txBody")
            shape["paragraphs"] = _paragraphs(tx)
            if tx is not None:
                body = tx.find(f"{A}bodyPr")
                if body is not None:
                    shape["_bodyPr"] = body
            geom = el.find(f"{P}spPr/{A}prstGeom")
            if geom is not None:
                shape["geometry"] = geom.get("prst")
        elif tag == f"{P}pic":
            blip = el.find(f".//{A}blip")
            rid = blip.get(R_EMBED) if blip is not None else None
            target = rels.get(rid or "", {})
            shape["image"] = target.get("part") or target.get("target")
        elif tag == f"{P}graphicFrame":
            data = el.find(f"{A}graphic/{A}graphicData")
            uri = data.get("uri", "") if data is not None else ""
            tbl = data.find(f"{A}tbl") if data is not None else None
            chart = data.find(f"{C}chart") if data is not None else None
            if tbl is not None:
                rows = []
                for tr in tbl.findall(f"{A}tr"):
                    rows.append(
                        [" ".join(_text_of_paragraph(p) for p in tc.iter(f"{A}p")).strip() for tc in tr.findall(f"{A}tc")]
                    )
                shape["table"] = rows
            elif chart is not None:
                target = rels.get(chart.get(R_ID, ""), {})
                shape["chart"] = _chart_summary(deck, target["part"]) if target.get("part") else {}
            elif "diagram" in uri:
                shape["diagram"] = True
            else:
                shape["object"] = uri
        shapes.append(shape)


def read_deck(path: Path) -> dict:
    deck = Deck(path)
    pres = deck.xml("ppt/presentation.xml")
    if pres is None:
        raise ValueError("ppt/presentation.xml not found - not a PowerPoint package")
    size = pres.find(f"{P}sldSz")
    slide_w = int(size.get("cx")) if size is not None else 12192000
    slide_h = int(size.get("cy")) if size is not None else 6858000
    pres_rels = deck.rels("ppt/presentation.xml")
    slides = []
    for number, sld in enumerate(pres.iter(f"{P}sldId"), start=1):
        part = pres_rels.get(sld.get(R_ID, ""), {}).get("part")
        root = deck.xml(part) if part else None
        if root is None:
            slides.append({"number": number, "part": part, "missing": True, "shapes": []})
            continue
        rels = deck.rels(part)
        layout_part = next((r["part"] for r in rels.values() if r["type"].endswith("/slideLayout")), None)
        layout_name = ""
        if layout_part and deck.xml(layout_part) is not None:
            csld = deck.xml(layout_part).find(f"{P}cSld")
            layout_name = csld.get("name", "") if csld is not None else ""
        shapes: list = []
        tree = root.find(f"{P}cSld/{P}spTree")
        if tree is not None:
            _walk(deck, tree, part, rels, layout_part, None, shapes)
        notes = ""
        notes_part = next((r["part"] for r in rels.values() if r["type"].endswith("/notesSlide")), None)
        if notes_part and deck.xml(notes_part) is not None:
            for sp in deck.xml(notes_part).iter(f"{P}sp"):
                ph = _placeholder(sp)
                if ph and ph["type"] == "body":
                    notes = "\n".join(p["text"] for p in _paragraphs(sp.find(f"{P}txBody"))).strip()
        hidden = root.get("show") == "0"
        title = ""
        for shape in shapes:
            ph = shape.get("placeholder")
            if ph and ph["type"] in ("title", "ctrTitle"):
                title = " ".join(p["text"] for p in shape.get("paragraphs", [])).strip()
                shape["_isTitle"] = True
                break
        if not title:  # decks built without placeholders: biggest text near the top
            best = None
            for shape in shapes:
                text = " ".join(p["text"] for p in shape.get("paragraphs", [])).strip()
                sizes = [s for p in shape.get("paragraphs", []) for s in p["sizes"]]
                rect = shape.get("_emu")
                if text and sizes and rect and rect[1] < slide_h * 0.3:
                    if best is None or max(sizes) > best[0]:
                        best = (max(sizes), shape, text)
            if best:
                title = best[2]
                best[1]["_isTitle"] = True
        slides.append(
            {
                "number": number,
                "part": part,
                "layout": layout_name,
                "hidden": hidden,
                "title": title,
                "shapes": shapes,
                "notes": notes,
            }
        )
    return {"file": str(path), "slideSize": [slide_w / EMU_PER_INCH, slide_h / EMU_PER_INCH], "_emu": (slide_w, slide_h), "slides": slides}


# --------------------------------------------------------------------------- QA checks


def _em_width(text: str) -> float:
    width = 0.0
    for ch in text:
        if unicodedata.east_asian_width(ch) in ("W", "F"):
            width += 1.0
        elif ch == " ":
            width += 0.28
        elif ch.isupper() or ch in "mwMW@%":
            width += 0.68
        else:
            width += 0.52
    return width


def _estimate_overflow(shape: dict) -> str | None:
    paras = shape.get("paragraphs") or []
    text = "".join(p["text"] for p in paras).strip()
    rect = shape.get("_emu")
    if not text or not rect:
        return None
    body = shape.get("_bodyPr")
    if body is not None and body.find(f"{A}spAutoFit") is not None:
        return None
    sizes = [s for p in paras for s in p["sizes"]]
    if not sizes:
        return None  # inherited sizes: cannot estimate reliably
    scale = 1.0
    autofit = body.find(f"{A}normAutofit") if body is not None else None
    if autofit is not None and autofit.get("fontScale"):
        scale = int(autofit.get("fontScale")) / 100000
    insets = DEFAULT_INSETS
    if body is not None:
        insets = tuple(int(body.get(k, d)) for k, d in zip(("lIns", "tIns", "rIns", "bIns"), DEFAULT_INSETS))
    avail_w = (rect[2] - insets[0] - insets[2]) / 12700  # points
    avail_h = (rect[3] - insets[1] - insets[3]) / 12700
    if avail_w <= 0 or avail_h <= 0:
        return "text box has no room inside its insets"
    no_wrap = body is not None and body.get("wrap") == "none"
    needed_h = 0.0
    widest = 0.0
    for para in paras:
        default = max(para["sizes"]) if para["sizes"] else max(sizes)
        # split the runs into hard lines; each run is measured at its own size
        hard_lines: list[list[tuple[str, float]]] = [[]]
        for text, size in para.get("_runs") or [(para["text"], None)]:
            for k, piece in enumerate(text.split("\n")):
                if k:
                    hard_lines.append([])
                if piece:
                    hard_lines[-1].append((piece, (size or default) * scale))
        for line in hard_lines:
            line_size = max((s for _, s in line), default=default * scale)
            width = sum(_em_width(t) * s for t, s in line) + para["level"] * 0.375 * 72
            widest = max(widest, width)
            wraps = 1 if no_wrap else max(1, math.ceil(width / avail_w))
            needed_h += wraps * line_size * 1.2
    if no_wrap and widest > avail_w * 1.05:
        return f"text is about {widest / avail_w:.1f}x wider than its box (wrap is off)"
    if needed_h > avail_h * 1.15:
        hint = " (autofit is on; PowerPoint may shrink it)" if autofit is not None else ""
        return f"text needs about {needed_h / avail_h:.1f}x the box height{hint}"
    return None


def _overlap(a, b) -> float:
    x = max(0, min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0]))
    y = max(0, min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1]))
    smaller = min(a[2] * a[3], b[2] * b[3]) or 1
    return x * y / smaller


def check_deck(data: dict) -> list[dict]:
    findings = []
    slide_w, slide_h = data["_emu"]
    tol = EMU_PER_INCH * 0.02
    for slide in data["slides"]:
        n = slide["number"]

        def add(level: str, msg: str, slide_no: int = n) -> None:
            findings.append({"slide": slide_no, "level": level, "message": msg})

        if slide.get("missing"):
            add("error", "slide part is missing")
            continue
        shapes = slide["shapes"]
        texts = [s for s in shapes if "".join(p["text"] for p in s.get("paragraphs", [])).strip()]
        visuals = [s for s in shapes if s["kind"] == "pic" or "chart" in s or "table" in s or s.get("diagram")]
        if not texts and not visuals:
            add("error", "slide is empty (no text, picture, chart or table)")
            continue
        if not slide["title"]:
            add("info", "no headline found (no title placeholder or large text near the top)")
        if not visuals and len([s for s in shapes if s["kind"] == "sp" and s not in texts]) <= 1 and n > 1:
            add("info", "text-only slide: consider a chart, table, image, diagram or stat callout")
        for s in shapes:
            label = s["name"] or s["kind"]
            text = " ".join(p["text"] for p in s.get("paragraphs", []))
            if LEFTOVER_RE.search(text):
                add("error", f"{label}: leftover placeholder/sample text: {text[:60]!r}")
            ph = s.get("placeholder")
            if ph and not text.strip() and ph["type"] not in ("sldNum", "dt", "ftr"):
                add("warning", f"{label}: empty placeholder (shows a prompt in edit mode; delete it or fill it)")
            rect = s.get("_emu")
            if rect:
                x, y, w, h = rect
                has_content = bool(text.strip()) or s["kind"] == "pic" or "chart" in s or "table" in s
                if x + w < 0 or y + h < 0 or x > slide_w or y > slide_h:
                    add("warning", f"{label}: completely outside the slide")
                elif has_content and (x < -tol or y < -tol or x + w > slide_w + tol or y + h > slide_h + tol):
                    # decorative shapes may bleed off the edge on purpose; content must not
                    add("warning", f"{label}: extends past the slide edge {s['rect']}")
            problem = _estimate_overflow(s) if s["kind"] == "sp" else None
            if problem:
                add("warning", f"{label}: possible text overflow - {problem}")
        # Text, charts and tables must not cover each other. Text over a picture or a plain
        # shape is a normal design device (captions, cards), so those pairs are not checked.
        data_objects = [s for s in shapes if "chart" in s or "table" in s]
        content = texts + data_objects
        for i, a in enumerate(content):
            for b in content[i + 1 :]:
                if a.get("_emu") and b.get("_emu") and _overlap(a["_emu"], b["_emu"]) > 0.15:
                    add("warning", f"objects overlap: {a['name'] or a['kind']} / {b['name'] or b['kind']}")
        for pic in (s for s in shapes if s["kind"] == "pic" and s.get("_emu")):
            for obj in data_objects:
                if obj.get("_emu") and _overlap(pic["_emu"], obj["_emu"]) > 0.15:
                    add("warning", f"picture covers a chart/table: {pic['name']} / {obj['name']}")
    return findings


# --------------------------------------------------------------------------- output


def _public(obj):
    if isinstance(obj, dict):
        return {k: _public(v) for k, v in obj.items() if not k.startswith("_")}
    if isinstance(obj, list):
        return [_public(v) for v in obj]
    return obj


def to_markdown(data: dict) -> str:
    w, h = data["slideSize"]
    lines = [f"# {Path(data['file']).name}  ({len(data['slides'])} slides, {w:.2f} x {h:.2f} in)", ""]
    for slide in data["slides"]:
        head = f"## Slide {slide['number']}"
        if slide.get("title"):
            head += f": {slide['title']}"
        if slide.get("hidden"):
            head += "  [hidden]"
        lines.append(head)
        if slide.get("layout"):
            lines.append(f"_layout: {slide['layout']}_")
        for s in slide["shapes"]:
            ph = s.get("placeholder")
            if s.get("_isTitle") or (ph and ph["type"] in ("sldNum", "dt")):
                continue
            for p in s.get("paragraphs", []):
                if p["text"].strip():
                    lines.append(f"{'  ' * p['level']}- {p['text'].strip()}")
            if "table" in s:
                rows = s["table"]
                if rows:
                    lines.append("| " + " | ".join(rows[0]) + " |")
                    lines.append("|" + "---|" * len(rows[0]))
                    for row in rows[1:]:
                        lines.append("| " + " | ".join(row) + " |")
            if "chart" in s:
                ch = s["chart"]
                series = ", ".join(f"{x['name'] or '?'}({x['points']})" for x in ch.get("series", []))
                lines.append(f"- [chart {'/'.join(ch.get('types', [])) or '?'}] {ch.get('title', '')} series: {series}")
            if s["kind"] == "pic":
                lines.append(f"- [image {posixpath.basename(s.get('image') or '?')}] {s['name']}")
            if s.get("diagram"):
                lines.append(f"- [SmartArt diagram] {s['name']}")
        if slide.get("notes"):
            lines.append(f"> notes: {slide['notes'][:500]}")
        lines.append("")
    return "\n".join(lines)


def main(argv=None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("file")
    parser.add_argument("--json", action="store_true", help="print the full structure as JSON")
    parser.add_argument("--check", action="store_true", help="add QA findings; exit 1 on errors or warnings")
    args = parser.parse_args(argv)
    try:
        data = read_deck(Path(args.file))
    except (OSError, ValueError, zipfile.BadZipFile) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    findings = check_deck(data) if args.check else []
    if args.json:
        out = _public(data)
        if args.check:
            out["findings"] = findings
        print(json.dumps(out, ensure_ascii=False, indent=2))
    else:
        print(to_markdown(data))
        if args.check:
            print("## QA findings")
            if not findings:
                print("- none")
            for f in findings:
                print(f"- slide {f['slide']} [{f['level']}] {f['message']}")
    if args.check and any(f["level"] in ("error", "warning") for f in findings):
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
