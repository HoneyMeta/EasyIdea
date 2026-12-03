#!/usr/bin/env python3
# Copyright (c) 2026 HoneyMeta (EasyIdea)
# SPDX-License-Identifier: AGPL-3.0-only
# Part of the EasyIdea built-in Office skills; see LICENSE.txt in the skill folder.
"""OOXML package helper for .pptx / .xlsx / .docx files (standard library only).

Subcommands
  unpack   FILE DIR [--no-pretty]          extract the package; XML parts are indented for editing
  pack     DIR FILE [--no-condense] [--no-validate]
                                           rebuild the package ([Content_Types].xml first) and validate it
  validate FILE [--json]                   structural checks; exit code 1 when errors are found
  soffice                                  print the LibreOffice executable that would be used

Exit codes: 0 ok, 1 validation errors, 2 usage / IO error.

XML is parsed with defusedxml when it is installed. Without it, any part that contains a
DOCTYPE or ENTITY declaration is rejected before the standard-library parser sees it, so
entity expansion and external entities cannot occur.
"""

from __future__ import annotations

import argparse
import json
import os
import posixpath
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from xml.dom import minidom

try:  # optional hardening when available
    from defusedxml import ElementTree as _DEFUSED_ET  # type: ignore
    from defusedxml import minidom as _DEFUSED_MINIDOM  # type: ignore
except Exception:  # pragma: no cover - optional dependency
    _DEFUSED_ET = None
    _DEFUSED_MINIDOM = None

REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
CT_NS = "http://schemas.openxmlformats.org/package/2006/content-types"
P_NS = "http://schemas.openxmlformats.org/presentationml/2006/main"
A_NS = "http://schemas.openxmlformats.org/drawingml/2006/main"
S_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
XML_NS = "http://www.w3.org/XML/1998/namespace"

MANIFEST_NAME = ".ooxml-manifest.json"
JUNK_NAMES = {"thumbs.db", ".ds_store", "desktop.ini"}
_DTD_RE = re.compile(rb"<!\s*(DOCTYPE|ENTITY)", re.IGNORECASE)
_DECL_RE = re.compile(rb"^\s*<\?xml[^>]*\?>")
_STANDALONE_RE = re.compile(rb"standalone\s*=\s*[\"'](yes|no)[\"']")
_SHEET_NAME_BAD = re.compile(r"[\[\]:*?/\\]")
_CELL_RE = re.compile(r"^\$?([A-Z]{1,3})\$?(\d+)$")


class XmlSecurityError(ValueError):
    pass


# --------------------------------------------------------------------------- XML helpers


def _check_no_dtd(data: bytes, name: str) -> None:
    if _DTD_RE.search(data):
        raise XmlSecurityError(f"{name}: DOCTYPE/ENTITY declarations are not allowed in OOXML parts")


def parse_xml(data: bytes, name: str = "<xml>") -> ET.Element:
    """Parse one XML part safely and return its root element."""
    _check_no_dtd(data, name)
    if _DEFUSED_ET is not None:
        return _DEFUSED_ET.fromstring(data)
    return ET.fromstring(data)


def _parse_dom(data: bytes, name: str) -> minidom.Document:
    _check_no_dtd(data, name)
    if _DEFUSED_MINIDOM is not None:
        return _DEFUSED_MINIDOM.parseString(data)
    return minidom.parseString(data)


def is_xml_part(name: str) -> bool:
    lower = name.lower()
    return lower.endswith(".xml") or lower.endswith(".rels")


def _esc_text(value: str) -> str:
    return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\r", "&#13;")


def _esc_attr(value: str) -> str:
    return (
        _esc_text(value).replace('"', "&quot;").replace("\n", "&#10;").replace("\t", "&#9;")
    )


def _preserves_space(element: minidom.Element) -> bool:
    node = element
    while node is not None and node.nodeType == node.ELEMENT_NODE:
        value = node.getAttribute("xml:space")
        if value:
            return value == "preserve"
        node = node.parentNode
    return False


def _strip_ignorable_whitespace(element: minidom.Element) -> bool:
    """Remove whitespace-only text between child elements. Returns False for mixed content."""
    children = list(element.childNodes)
    has_element = any(child.nodeType == child.ELEMENT_NODE for child in children)
    mixed = has_element and any(c.nodeType == c.TEXT_NODE and c.data.strip() for c in children)
    if has_element and not mixed and not _preserves_space(element):
        for child in children:
            if child.nodeType == child.TEXT_NODE:
                element.removeChild(child)
    for child in element.childNodes:
        if child.nodeType == child.ELEMENT_NODE and not _strip_ignorable_whitespace(child):
            mixed = True
    return not mixed


def _serialize(node, out: list[str], indent: str | None, level: int) -> None:
    kind = node.nodeType
    if kind == node.TEXT_NODE:
        out.append(_esc_text(node.data))
    elif kind == node.CDATA_SECTION_NODE:
        out.append(f"<![CDATA[{node.data}]]>")
    elif kind == node.COMMENT_NODE:
        out.append(f"<!--{node.data}-->")
    elif kind == node.PROCESSING_INSTRUCTION_NODE:
        out.append(f"<?{node.target} {node.data}?>")
    elif kind == node.ELEMENT_NODE:
        out.append("<" + node.tagName)
        for attr_name, attr_value in node.attributes.items():
            out.append(f' {attr_name}="{_esc_attr(attr_value)}"')
        children = node.childNodes
        if not children:
            out.append("/>")
            return
        out.append(">")
        element_only = all(child.nodeType != child.TEXT_NODE for child in children)
        if indent is not None and element_only:
            for child in children:
                out.append("\n" + indent * (level + 1))
                _serialize(child, out, indent, level + 1)
            out.append("\n" + indent * level)
        else:
            for child in children:
                _serialize(child, out, None, level + 1)
        out.append(f"</{node.tagName}>")


def _declaration(data: bytes) -> str:
    match = _DECL_RE.match(data)
    standalone = ""
    if match:
        found = _STANDALONE_RE.search(match.group(0))
        if found:
            standalone = f' standalone="{found.group(1).decode()}"'
    else:
        standalone = ' standalone="yes"'
    return f'<?xml version="1.0" encoding="UTF-8"{standalone}?>\r\n'


def reformat_xml(data: bytes, name: str, pretty: bool) -> bytes | None:
    """Indent (pretty=True) or condense one XML part. Returns None when the part is left as is."""
    doc = _parse_dom(data, name)
    root = doc.documentElement
    if not _strip_ignorable_whitespace(root) and pretty:
        return None  # mixed content: indenting could change meaning
    out: list[str] = []
    _serialize(root, out, "  " if pretty else None, 0)
    return (_declaration(data) + "".join(out)).encode("utf-8")


# --------------------------------------------------------------------------- unpack / pack


def _safe_member(name: str) -> bool:
    if not name or name.startswith(("/", "\\")) or re.match(r"^[A-Za-z]:", name):
        return False
    parts = name.replace("\\", "/").split("/")
    return ".." not in parts


def unpack(src: Path, dest: Path, pretty: bool = True) -> dict:
    dest.mkdir(parents=True, exist_ok=True)
    order: list[str] = []
    pretty_parts: list[str] = []
    skipped: list[str] = []
    with zipfile.ZipFile(src) as zf:
        for info in zf.infolist():
            name = info.filename
            if name.endswith("/"):
                continue
            if not _safe_member(name):
                raise ValueError(f"unsafe member path in package: {name!r}")
            data = zf.read(info)
            if pretty and is_xml_part(name):
                try:
                    formatted = reformat_xml(data, name, pretty=True)
                except Exception:
                    formatted = None
                if formatted is None:
                    skipped.append(name)
                else:
                    data = formatted
                    pretty_parts.append(name)
            target = dest.joinpath(*name.split("/"))
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            order.append(name)
    manifest = {"source": str(src), "order": order, "pretty": pretty_parts}
    (dest / MANIFEST_NAME).write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    return {"unpacked": str(dest), "parts": len(order), "indented": len(pretty_parts), "leftAsIs": skipped}


def _collect_files(src_dir: Path) -> list[str]:
    names = []
    for path in src_dir.rglob("*"):
        if not path.is_file():
            continue
        rel = path.relative_to(src_dir).as_posix()
        if rel == MANIFEST_NAME or path.name.lower() in JUNK_NAMES:
            continue
        names.append(rel)
    return names


def pack(src_dir: Path, dest: Path, condense: bool = True) -> dict:
    manifest_path = src_dir / MANIFEST_NAME
    manifest = {}
    if manifest_path.is_file():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    files = set(_collect_files(src_dir))
    if "[Content_Types].xml" not in files:
        raise ValueError(f"{src_dir} has no [Content_Types].xml - is this an unpacked OOXML package?")
    ordered: list[str] = []
    for name in ["[Content_Types].xml", "_rels/.rels", *manifest.get("order", []), *sorted(files)]:
        if name in files and name not in ordered:
            ordered.append(name)
    pretty_parts = set(manifest.get("pretty", []))
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".packing")
    stamp = time.localtime()[:6]
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zf:
        for name in ordered:
            data = src_dir.joinpath(*name.split("/")).read_bytes()
            if condense and name in pretty_parts:
                condensed = reformat_xml(data, name, pretty=False)
                if condensed is not None:
                    data = condensed
            info = zipfile.ZipInfo(name, date_time=stamp)
            info.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(info, data)
    os.replace(tmp, dest)
    return {"packed": str(dest), "parts": len(ordered)}


# --------------------------------------------------------------------------- validation


class Report:
    def __init__(self, path: str):
        self.path = path
        self.errors: list[str] = []
        self.warnings: list[str] = []
        self.info: dict = {}

    def error(self, msg: str) -> None:
        self.errors.append(msg)

    def warn(self, msg: str) -> None:
        self.warnings.append(msg)

    def as_dict(self) -> dict:
        return {
            "file": self.path,
            "ok": not self.errors,
            "errors": self.errors,
            "warnings": self.warnings,
            "info": self.info,
        }


def rels_path_for(part: str) -> str:
    folder, base = posixpath.split(part)
    return posixpath.join(folder, "_rels", base + ".rels")


def source_for_rels(rels_part: str) -> str:
    folder, base = posixpath.split(rels_part)
    parent = posixpath.dirname(folder)
    return posixpath.join(parent, base[: -len(".rels")]) if base != ".rels" else ""


def resolve_target(source_part: str, target: str) -> str:
    target = urllib.parse.unquote(target.split("#", 1)[0])
    if target.startswith("/"):
        return posixpath.normpath(target.lstrip("/"))
    base = posixpath.dirname(source_part)
    return posixpath.normpath(posixpath.join(base, target))


def read_rels(zf: zipfile.ZipFile, part: str, names: set[str] | None = None) -> dict:
    """Return {rId: {"type", "target", "part", "external"}} for a part ('' = package root)."""
    rels_name = rels_path_for(part) if part else "_rels/.rels"
    if rels_name not in (names or set(zf.namelist())):
        return {}
    root = parse_xml(zf.read(rels_name), rels_name)
    out = {}
    for rel in root.findall(f"{{{PKG_REL_NS}}}Relationship"):
        rid = rel.get("Id", "")
        external = rel.get("TargetMode") == "External"
        target = rel.get("Target", "")
        out[rid] = {
            "type": rel.get("Type", ""),
            "target": target,
            "external": external,
            "part": None if external else resolve_target(part, target),
        }
    return out


def _col_to_num(col: str) -> int:
    num = 0
    for ch in col:
        num = num * 26 + (ord(ch) - 64)
    return num


def _parse_ref(ref: str) -> tuple[int, int] | None:
    match = _CELL_RE.match(ref.upper())
    if not match:
        return None
    return _col_to_num(match.group(1)), int(match.group(2))


def validate(path: Path) -> Report:
    report = Report(str(path))
    try:
        zf = zipfile.ZipFile(path)
    except (zipfile.BadZipFile, OSError) as exc:
        report.error(f"not a readable ZIP/OOXML package: {exc}")
        return report
    with zf:
        try:
            bad = zf.testzip()
        except Exception as exc:  # corrupt central directory, unsupported compression, ...
            bad = f"? ({exc})"
        if bad:
            report.error(f"ZIP member failed its CRC check: {bad}")
        infos = [info for info in zf.infolist() if not info.filename.endswith("/")]
        names = [info.filename for info in infos]
        name_set = set(names)
        seen_lower: dict[str, str] = {}
        for name in names:
            if not _safe_member(name):
                report.error(f"unsafe member path: {name!r}")
            low = name.lower()
            if low in seen_lower:
                report.error(f"duplicate part name (case-insensitive): {seen_lower[low]!r} / {name!r}")
            seen_lower[low] = name
        report.info["parts"] = len(names)

        roots: dict[str, ET.Element] = {}
        for name in names:
            if not is_xml_part(name):
                continue
            try:
                roots[name] = parse_xml(zf.read(name), name)
            except XmlSecurityError as exc:
                report.error(str(exc))
            except ET.ParseError as exc:
                report.error(f"{name}: XML is not well-formed ({exc})")
            except Exception as exc:  # defusedxml raises its own errors
                report.error(f"{name}: XML could not be parsed ({type(exc).__name__}: {exc})")

        _check_content_types(report, roots, names, name_set)
        rels_by_part = _check_relationships(report, zf, roots, names, name_set)
        _check_rid_usage(report, roots, rels_by_part)

        kind = _detect_kind(name_set)
        report.info["kind"] = kind
        if kind == "pptx":
            _check_pptx(report, roots, rels_by_part, name_set)
        elif kind == "xlsx":
            _check_xlsx(report, roots, rels_by_part, name_set)
        elif kind == "docx":
            if "word/document.xml" not in name_set:
                report.warn("main document part is not at word/document.xml")
    return report


def _detect_kind(name_set: set[str]) -> str:
    if "ppt/presentation.xml" in name_set:
        return "pptx"
    if "xl/workbook.xml" in name_set:
        return "xlsx"
    if "word/document.xml" in name_set:
        return "docx"
    return "unknown"


def _check_content_types(report: Report, roots: dict, names: list[str], name_set: set[str]) -> None:
    ct_root = roots.get("[Content_Types].xml")
    if ct_root is None:
        if "[Content_Types].xml" not in name_set:
            report.error("[Content_Types].xml is missing")
        return
    defaults = {}
    for el in ct_root.findall(f"{{{CT_NS}}}Default"):
        defaults[el.get("Extension", "").lower()] = el.get("ContentType", "")
    overrides = {}
    for el in ct_root.findall(f"{{{CT_NS}}}Override"):
        part = el.get("PartName", "")
        overrides[part.lstrip("/").lower()] = el.get("ContentType", "")
    lower_names = {n.lower() for n in names}
    for part in overrides:
        if part not in lower_names:
            # Office tolerates this (pptxgenjs writes such entries), so it is only a warning.
            report.warn(f"[Content_Types].xml has an Override for a missing part: /{part}")
    for name in names:
        if name == "[Content_Types].xml":
            continue
        ext = name.rsplit(".", 1)[-1].lower() if "." in posixpath.basename(name) else ""
        if name.lower() not in overrides and ext not in defaults:
            report.error(f"no content type for part {name} (add a Default for .{ext} or an Override)")
    report.info["contentTypes"] = {"defaults": len(defaults), "overrides": len(overrides)}


def _check_relationships(report: Report, zf, roots: dict, names: list[str], name_set: set[str]) -> dict:
    rels_by_part: dict[str, dict] = {}
    if "_rels/.rels" not in name_set:
        report.error("_rels/.rels (package relationships) is missing")
    for name in names:
        if not name.endswith(".rels") or name not in roots:
            continue
        source = source_for_rels(name)
        if source and source not in name_set:
            report.warn(f"{name} belongs to a part that does not exist: {source}")
        ids: dict[str, dict] = {}
        for rel in roots[name].findall(f"{{{PKG_REL_NS}}}Relationship"):
            rid = rel.get("Id")
            target = rel.get("Target")
            if not rid:
                report.error(f"{name}: Relationship without Id")
                continue
            if rid in ids:
                report.error(f"{name}: duplicate relationship Id {rid}")
            if not target:
                report.error(f"{name}: {rid} has no Target")
                continue
            external = rel.get("TargetMode") == "External"
            part = None if external else resolve_target(source, target)
            if part is not None and part not in name_set:
                report.error(f"{name}: {rid} points to a missing part {part} (Target={target!r})")
            ids[rid] = {"type": rel.get("Type", ""), "target": target, "part": part, "external": external}
        rels_by_part[source] = ids
    root_rels = rels_by_part.get("", {})
    if "_rels/.rels" in name_set and not any(r["type"].endswith("/officeDocument") for r in root_rels.values()):
        report.error("_rels/.rels has no officeDocument relationship")
    return rels_by_part


def _check_rid_usage(report: Report, roots: dict, rels_by_part: dict) -> None:
    attr_prefix = f"{{{REL_NS}}}"
    dangling = 0
    for name, root in roots.items():
        if name.endswith(".rels"):
            continue
        rels = rels_by_part.get(name)
        for el in root.iter():
            for key, value in el.attrib.items():
                if not key.startswith(attr_prefix) or not value:
                    continue
                if rels is None:
                    report.error(f"{name}: uses r:{key[len(attr_prefix):]}={value!r} but has no relationships part")
                    dangling += 1
                elif value not in rels:
                    report.error(f"{name}: r:{key[len(attr_prefix):]}={value!r} is not defined in {rels_path_for(name)}")
                    dangling += 1
                if dangling > 200:
                    report.error("too many dangling relationship ids; stopping this check")
                    return


def _check_pptx(report: Report, roots: dict, rels_by_part: dict, name_set: set[str]) -> None:
    pres = roots.get("ppt/presentation.xml")
    if pres is None:
        return
    pres_rels = rels_by_part.get("ppt/presentation.xml", {})
    size = pres.find(f"{{{P_NS}}}sldSz")
    if size is not None:
        report.info["slideSizeInches"] = [
            round(int(size.get("cx", "0")) / 914400, 3),
            round(int(size.get("cy", "0")) / 914400, 3),
        ]
    slide_parts: list[str] = []
    ids: set[int] = set()
    for el in pres.iter(f"{{{P_NS}}}sldId"):
        sid = int(el.get("id", "0"))
        rid = el.get(f"{{{REL_NS}}}id", "")
        if sid in ids:
            report.error(f"presentation.xml: duplicate slide id {sid}")
        if not 256 <= sid < 2147483648:
            report.error(f"presentation.xml: slide id {sid} is outside 256..2147483647")
        ids.add(sid)
        rel = pres_rels.get(rid)
        if rel and not rel["type"].endswith("/slide"):
            report.error(f"presentation.xml: sldId {sid} ({rid}) does not point to a slide relationship")
        if rel and rel["part"]:
            slide_parts.append(rel["part"])
    report.info["slides"] = len(slide_parts)
    master_layout_ids: set[int] = set()
    for el in pres.iter(f"{{{P_NS}}}sldMasterId"):
        mid = int(el.get("id", "0"))
        if mid in master_layout_ids:
            report.error(f"presentation.xml: duplicate master id {mid}")
        if mid < 2147483648:
            report.error(f"presentation.xml: master id {mid} must be >= 2147483648")
        master_layout_ids.add(mid)
    for name, root in roots.items():
        if name.startswith("ppt/slideMasters/") and name.endswith(".xml"):
            for el in root.iter(f"{{{P_NS}}}sldLayoutId"):
                lid = int(el.get("id", "0"))
                if lid in master_layout_ids:
                    report.error(f"{name}: layout id {lid} collides with another master/layout id")
                master_layout_ids.add(lid)
    referenced = set(slide_parts)
    for name in sorted(name_set):
        if re.fullmatch(r"ppt/slides/slide\d+\.xml", name):
            if name not in referenced:
                report.warn(f"{name} is not listed in presentation.xml (orphan slide, it will not show)")
            rels = rels_by_part.get(name, {})
            if not any(r["type"].endswith("/slideLayout") for r in rels.values()):
                report.error(f"{name} has no slideLayout relationship")
            root = roots.get(name)
            if root is not None:
                shape_ids: dict[str, int] = {}
                for el in root.iter(f"{{{P_NS}}}cNvPr"):
                    sid = el.get("id", "")
                    shape_ids[sid] = shape_ids.get(sid, 0) + 1
                dupes = sorted(k for k, v in shape_ids.items() if v > 1)
                if dupes:
                    report.warn(f"{name}: duplicate shape ids {', '.join(dupes[:10])}")


def _check_xlsx(report: Report, roots: dict, rels_by_part: dict, name_set: set[str]) -> None:
    wb = roots.get("xl/workbook.xml")
    if wb is None:
        return
    wb_rels = rels_by_part.get("xl/workbook.xml", {})
    sheet_names: list[str] = []
    sheet_ids: set[str] = set()
    sheet_parts: list[tuple[str, str]] = []
    for el in wb.iter(f"{{{S_NS}}}sheet"):
        name = el.get("name", "")
        sid = el.get("sheetId", "")
        rid = el.get(f"{{{REL_NS}}}id", "")
        if not name or len(name) > 31 or _SHEET_NAME_BAD.search(name) or name.startswith("'") or name.endswith("'"):
            report.error(f"workbook.xml: invalid sheet name {name!r} (1-31 chars, none of []:*?/\\, no edge quotes)")
        if name.lower() in (n.lower() for n in sheet_names):
            report.error(f"workbook.xml: duplicate sheet name {name!r}")
        if sid in sheet_ids:
            report.error(f"workbook.xml: duplicate sheetId {sid}")
        sheet_names.append(name)
        sheet_ids.add(sid)
        rel = wb_rels.get(rid)
        if rel is None:
            continue
        if not re.search(r"/(worksheet|chartsheet|dialogsheet|xlMacrosheet)$", rel["type"]):
            report.error(f"workbook.xml: sheet {name!r} ({rid}) does not point to a sheet relationship")
        elif rel["part"]:
            sheet_parts.append((name, rel["part"]))
    report.info["sheets"] = sheet_names
    for el in wb.iter(f"{{{S_NS}}}definedName"):
        if "#REF!" in (el.text or ""):
            report.warn(f"workbook.xml: defined name {el.get('name')!r} refers to #REF!")

    shared_count = None
    sst = roots.get("xl/sharedStrings.xml")
    if sst is not None:
        shared_count = len(sst.findall(f"{{{S_NS}}}si"))
    xf_count = None
    styles = roots.get("xl/styles.xml")
    if styles is not None:
        cell_xfs = styles.find(f"{{{S_NS}}}cellXfs")
        if cell_xfs is not None:
            xf_count = len(cell_xfs.findall(f"{{{S_NS}}}xf"))

    for sheet_name, part in sheet_parts:
        root = roots.get(part)
        if root is None or not root.tag.endswith("}worksheet"):
            continue
        _check_worksheet(report, sheet_name, root, shared_count, xf_count)


def _check_worksheet(report: Report, sheet: str, root: ET.Element, shared_count, xf_count) -> None:
    prefix = f"sheet {sheet!r}"
    last_row = 0
    problems = 0
    for row in root.iter(f"{{{S_NS}}}row"):
        r = int(row.get("r", "0") or 0)
        if r and r <= last_row:
            report.error(f"{prefix}: row {r} is out of order or duplicated (Excel will repair the file)")
            problems += 1
        last_row = r or last_row
        last_col = 0
        for cell in row.findall(f"{{{S_NS}}}c"):
            ref = cell.get("r")
            if ref:
                parsed = _parse_ref(ref)
                if parsed is None:
                    report.error(f"{prefix}: bad cell reference {ref!r}")
                    problems += 1
                    continue
                col, crow = parsed
                if r and crow != r:
                    report.error(f"{prefix}: cell {ref} is stored in row {r}")
                    problems += 1
                if col <= last_col:
                    report.error(f"{prefix}: cell {ref} is out of column order or duplicated")
                    problems += 1
                last_col = col
            style = cell.get("s")
            if style and xf_count is not None and int(style) >= xf_count:
                report.error(f"{prefix}: cell {ref} uses style index {style} but styles.xml has {xf_count} cellXfs")
                problems += 1
            if cell.get("t") == "s":
                v = cell.find(f"{{{S_NS}}}v")
                if v is not None and v.text is not None:
                    try:
                        index = int(v.text)
                    except ValueError:
                        index = -1
                    if shared_count is None or not 0 <= index < shared_count:
                        report.error(f"{prefix}: cell {ref} points to shared string {v.text} (table has {shared_count})")
                        problems += 1
            f = cell.find(f"{{{S_NS}}}f")
            if f is not None and f.text and "#REF!" in f.text:
                report.warn(f"{prefix}: cell {ref} formula contains #REF!: ={f.text}")
            if problems > 100:
                report.error(f"{prefix}: too many cell problems; stopping this sheet")
                return
    merges = []
    for mc in root.iter(f"{{{S_NS}}}mergeCell"):
        ref = mc.get("ref", "")
        if ":" not in ref:
            continue
        a, b = (_parse_ref(x) for x in ref.split(":", 1))
        if a and b:
            merges.append((ref, min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1])))
    if len(merges) <= 3000:
        for i, m1 in enumerate(merges):
            for m2 in merges[i + 1 :]:
                if m1[1] <= m2[3] and m2[1] <= m1[3] and m1[2] <= m2[4] and m2[2] <= m1[4]:
                    report.error(f"{prefix}: merged ranges overlap: {m1[0]} and {m2[0]}")


# --------------------------------------------------------------------------- LibreOffice


def find_soffice() -> str | None:
    """Locate LibreOffice: LIBREOFFICE_PATH / SOFFICE_PATH, PATH, then common install folders."""
    candidates = [os.environ.get("LIBREOFFICE_PATH"), os.environ.get("SOFFICE_PATH")]
    for exe in ("soffice", "libreoffice"):
        candidates.append(shutil.which(exe))
    if sys.platform.startswith("win"):
        for base in (os.environ.get("ProgramFiles"), os.environ.get("ProgramFiles(x86)"), r"C:\Program Files"):
            if base:
                candidates.append(os.path.join(base, "LibreOffice", "program", "soffice.exe"))
    elif sys.platform == "darwin":
        candidates.append("/Applications/LibreOffice.app/Contents/MacOS/soffice")
    else:
        candidates += ["/usr/bin/soffice", "/usr/lib/libreoffice/program/soffice", "/snap/bin/libreoffice"]
        candidates += sorted(str(p) for p in Path("/opt").glob("libreoffice*/program/soffice"))
    for candidate in candidates:
        if candidate and os.path.isfile(candidate):
            return candidate
    return None


_RECALC_XCU = """<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="OOXMLRecalcMode" oor:op="fuse"><value>0</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="ODFRecalcMode" oor:op="fuse"><value>0</value></prop></item>
</oor:items>
"""


def soffice_convert(src: Path, outdir: Path, target: str, *, recalc: bool = False, timeout: int = 240) -> Path:
    """Convert with a throw-away LibreOffice profile (safe next to a running LibreOffice).

    target: a --convert-to value such as "pdf" or "xlsx". With recalc=True every formula is
    recalculated on load. Returns the output path; raises RuntimeError on failure.
    """
    soffice = find_soffice()
    if not soffice:
        raise RuntimeError("LibreOffice (soffice) was not found; set LIBREOFFICE_PATH or install LibreOffice")
    outdir.mkdir(parents=True, exist_ok=True)
    if outdir.resolve() == src.resolve().parent:
        raise RuntimeError("output directory must differ from the input folder")
    profile = Path(tempfile.mkdtemp(prefix="easyidea-lo-profile-"))
    try:
        if recalc:
            (profile / "user").mkdir(parents=True, exist_ok=True)
            (profile / "user" / "registrymodifications.xcu").write_text(_RECALC_XCU, encoding="utf-8")
        cmd = [
            soffice,
            f"-env:UserInstallation={profile.as_uri()}",
            "--headless",
            "--norestore",
            "--nolockcheck",
            "--convert-to",
            target,
            "--outdir",
            str(outdir),
            str(src),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        ext = target.split(":", 1)[0]
        out = outdir / f"{src.stem}.{ext}"
        if not out.is_file():
            raise RuntimeError(
                f"LibreOffice produced no {ext} file (exit {proc.returncode}): {proc.stderr.strip() or proc.stdout.strip()}"
            )
        return out
    finally:
        shutil.rmtree(profile, ignore_errors=True)


# --------------------------------------------------------------------------- CLI


def _print_report(report: Report, as_json: bool) -> None:
    if as_json:
        print(json.dumps(report.as_dict(), ensure_ascii=False, indent=2))
        return
    status = "OK" if not report.errors else f"FAILED ({len(report.errors)} error(s))"
    print(f"{report.path}: {status}, {len(report.warnings)} warning(s)")
    for msg in report.errors:
        print(f"  ERROR   {msg}")
    for msg in report.warnings:
        print(f"  WARNING {msg}")
    if report.info:
        print("  info: " + json.dumps(report.info, ensure_ascii=False))


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="cmd", required=True)
    p_unpack = sub.add_parser("unpack", help="extract a package into a folder")
    p_unpack.add_argument("file")
    p_unpack.add_argument("dir")
    p_unpack.add_argument("--no-pretty", action="store_true", help="keep XML bytes exactly as stored")
    p_pack = sub.add_parser("pack", help="zip a folder back into a package")
    p_pack.add_argument("dir")
    p_pack.add_argument("file")
    p_pack.add_argument("--no-condense", action="store_true", help="keep indentation added by unpack")
    p_pack.add_argument("--no-validate", action="store_true")
    p_val = sub.add_parser("validate", help="check package structure")
    p_val.add_argument("file")
    p_val.add_argument("--json", action="store_true")
    sub.add_parser("soffice", help="print the LibreOffice executable path")
    args = parser.parse_args(argv)

    try:
        if args.cmd == "unpack":
            result = unpack(Path(args.file), Path(args.dir), pretty=not args.no_pretty)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            return 0
        if args.cmd == "pack":
            result = pack(Path(args.dir), Path(args.file), condense=not args.no_condense)
            print(json.dumps(result, ensure_ascii=False, indent=2))
            if args.no_validate:
                return 0
            report = validate(Path(args.file))
            _print_report(report, as_json=False)
            return 0 if not report.errors else 1
        if args.cmd == "validate":
            report = validate(Path(args.file))
            _print_report(report, args.json)
            return 0 if not report.errors else 1
        if args.cmd == "soffice":
            found = find_soffice()
            print(found or "LibreOffice not found")
            return 0 if found else 1
    except (OSError, ValueError, zipfile.BadZipFile, RuntimeError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2
    return 2


if __name__ == "__main__":
    sys.exit(main())
