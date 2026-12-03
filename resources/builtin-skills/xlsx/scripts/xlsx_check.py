#!/usr/bin/env python3
# Copyright (c) 2026 HoneyMeta (EasyIdea)
# SPDX-License-Identifier: AGPL-3.0-only
# Part of the EasyIdea built-in XLSX skill; see LICENSE.txt in the skill folder.
"""Validate an .xlsx/.xlsm workbook without opening Excel (standard library only).

Usage
  python xlsx_check.py book.xlsx [--json] [--hardcode-hints] [--max 200]

Checks
  package   ZIP/XML/content-type/relationship checks plus sheet names, cell order, shared-string
            and style indexes, overlapping merges (via ooxml.py validate)
  errors    cells whose stored value is an Excel error (#REF!, #DIV/0!, #VALUE!, #NAME?, #N/A,
            #NUM!, #NULL!, #SPILL!, #CALC!, #GETTING_DATA) - with sheet, cell and formula
  formulas  #REF! inside formula text, references to sheets that do not exist, defined names
            that point at #REF! or missing sheets, formulas with no stored result yet
  hints     (--hardcode-hints) numbers typed into rows/columns that are otherwise formulas

Stored values are only as fresh as the last calculation. Files written by openpyxl have no
results at all - run xlsx_recalc.py (LibreOffice) to calculate and scan them.
Exit codes: 0 no errors, 1 errors found, 2 usage / IO error.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ooxml import REL_NS, S_NS, parse_xml, read_rels, validate  # noqa: E402

S = f"{{{S_NS}}}"
ERROR_CODES = ("#NULL!", "#DIV/0!", "#VALUE!", "#REF!", "#NAME?", "#NUM!", "#N/A", "#SPILL!", "#CALC!", "#GETTING_DATA")
_STRING_LIT = re.compile(r'"(?:[^"]|"")*"')
_QUOTED_SHEET = re.compile(r"'((?:[^']|'')+)'!")
_PLAIN_SHEET = re.compile(r"(?<![\w.'\]])([A-Za-z_À-￿][\w.À-￿]*)!")
_EXTERNAL = re.compile(r"\[\d+\]")
_REF = re.compile(r"^([A-Z]+)(\d+)$")


def _col_num(col: str) -> int:
    n = 0
    for ch in col:
        n = n * 26 + ord(ch) - 64
    return n


def referenced_sheets(formula: str) -> set[str]:
    body = _STRING_LIT.sub('""', formula)
    names = {m.group(1).replace("''", "'") for m in _QUOTED_SHEET.finditer(body)}
    names |= {m.group(1) for m in _PLAIN_SHEET.finditer(body)}
    return {n for n in names if not _EXTERNAL.search(n)}


def workbook_sheets(zf: zipfile.ZipFile) -> list[dict]:
    names = set(zf.namelist())
    wb = parse_xml(zf.read("xl/workbook.xml"), "xl/workbook.xml")
    rels = read_rels(zf, "xl/workbook.xml", names)
    out = []
    for el in wb.iter(f"{S}sheet"):
        rel = rels.get(el.get(f"{{{REL_NS}}}id", ""), {})
        out.append({"name": el.get("name", ""), "part": rel.get("part"), "state": el.get("state", "visible")})
    defined = []
    for el in wb.iter(f"{S}definedName"):
        defined.append({"name": el.get("name", ""), "ref": el.text or "", "localSheetId": el.get("localSheetId")})
    return out, defined


def scan_workbook(path: Path, hardcode_hints: bool = False, limit: int = 200) -> dict:
    """Scan stored values and formula text. Returns a JSON-ready dict."""
    result = {
        "file": str(path),
        "sheets": [],
        "formulaCount": 0,
        "uncalculatedFormulas": 0,
        "errorCells": [],
        "errorCounts": {},
        "formulaProblems": [],
        "hardcodeHints": [],
        "truncated": False,
    }
    with zipfile.ZipFile(path) as zf:
        sheets, defined = workbook_sheets(zf)
        known = {s["name"].lower() for s in sheets}
        result["sheets"] = [s["name"] for s in sheets]
        for d in defined:
            if "#REF!" in d["ref"]:
                result["formulaProblems"].append({"definedName": d["name"], "problem": "points to #REF!", "ref": d["ref"]})
            missing = [n for n in referenced_sheets(d["ref"]) if n.lower() not in known]
            if missing:
                result["formulaProblems"].append(
                    {"definedName": d["name"], "problem": f"refers to missing sheet(s) {missing}", "ref": d["ref"]}
                )
        names = set(zf.namelist())
        for sheet in sheets:
            part = sheet["part"]
            if not part or part not in names:
                continue
            root = parse_xml(zf.read(part), part)
            if not root.tag.endswith("}worksheet"):
                continue
            shared: dict[str, str] = {}
            formula_cells: dict[str, tuple[int, int]] = {}
            constant_cells: dict[str, tuple[int, int]] = {}
            for cell in root.iter(f"{S}c"):
                ref = cell.get("r", "?")
                ctype = cell.get("t")
                f = cell.find(f"{S}f")
                v = cell.find(f"{S}v")
                value = v.text if v is not None else None
                if ctype == "inlineStr":
                    value = "".join(t.text or "" for t in cell.iter(f"{S}t"))
                formula = None
                if f is not None:
                    result["formulaCount"] += 1
                    formula = f.text
                    if f.get("t") == "shared" and f.get("si") is not None:
                        if formula:
                            shared[f.get("si")] = formula
                        else:
                            formula = shared.get(f.get("si"))
                            formula = f"(shared #{f.get('si')}) {formula}" if formula else f"(shared #{f.get('si')})"
                    if value is None:
                        result["uncalculatedFormulas"] += 1
                    if f.text:
                        if "#REF!" in f.text:
                            _add(result, "formulaProblems", limit, {"sheet": sheet["name"], "cell": ref, "problem": "formula contains #REF!", "formula": "=" + f.text})
                        missing = [n for n in referenced_sheets(f.text) if n.lower() not in known]
                        if missing:
                            _add(result, "formulaProblems", limit, {"sheet": sheet["name"], "cell": ref, "problem": f"refers to missing sheet(s) {missing}", "formula": "=" + f.text})
                is_error = ctype == "e" or (
                    ctype == "str" and value is not None and (value in ERROR_CODES or value.startswith("Err:"))
                )
                if is_error:
                    code = value or "#ERROR"
                    result["errorCounts"][code] = result["errorCounts"].get(code, 0) + 1
                    _add(result, "errorCells", limit, {"sheet": sheet["name"], "cell": ref, "error": code, "formula": ("=" + formula) if formula else None})
                if hardcode_hints:
                    m = _REF.match(ref)
                    if m:
                        pos = (int(m.group(2)), _col_num(m.group(1)))
                        if f is not None:
                            formula_cells[ref] = pos
                        elif ctype in (None, "n") and value is not None:
                            constant_cells[ref] = pos
            if hardcode_hints:
                _hardcode_hints(result, sheet["name"], formula_cells, constant_cells, limit)
    return result


def _add(result: dict, key: str, limit: int, item: dict) -> None:
    if len(result[key]) < limit:
        result[key].append(item)
    else:
        result["truncated"] = True


def _hardcode_hints(result: dict, sheet: str, formulas: dict, constants: dict, limit: int) -> None:
    """Flag a typed number sitting between formulas in the same row or column."""
    rows: dict[int, list[int]] = {}
    cols: dict[int, list[int]] = {}
    for r, c in formulas.values():
        rows.setdefault(r, []).append(c)
        cols.setdefault(c, []).append(r)
    for ref, (r, c) in constants.items():
        row_f = rows.get(r, [])
        col_f = cols.get(c, [])
        between_row = any(x < c for x in row_f) and any(x > c for x in row_f)
        between_col = any(x < r for x in col_f) and any(x > r for x in col_f)
        if between_row or between_col:
            _add(result, "hardcodeHints", limit, {"sheet": sheet, "cell": ref, "hint": "typed number between formulas - should it be a formula or an input cell?"})


def main(argv=None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("file")
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--hardcode-hints", action="store_true")
    parser.add_argument("--max", type=int, default=200, help="max items listed per category")
    args = parser.parse_args(argv)
    path = Path(args.file)
    if not path.is_file():
        print(f"error: {path} not found", file=sys.stderr)
        return 2
    package = validate(path)
    if package.errors and any("not a readable ZIP" in e for e in package.errors):
        print(json.dumps(package.as_dict(), ensure_ascii=False, indent=2) if args.json else package.errors[0])
        return 1
    try:
        scan = scan_workbook(path, args.hardcode_hints, args.max)
    except (KeyError, ValueError, zipfile.BadZipFile) as exc:
        print(f"error: cannot read workbook: {exc}", file=sys.stderr)
        return 2
    failed = bool(package.errors or scan["errorCells"] or scan["formulaProblems"])
    if args.json:
        print(json.dumps({"ok": not failed, "package": package.as_dict(), **scan}, ensure_ascii=False, indent=2))
    else:
        print(f"{path}: {'OK' if not failed else 'PROBLEMS FOUND'}")
        print(f"  sheets: {', '.join(scan['sheets'])}")
        print(f"  formulas: {scan['formulaCount']} (without a stored result: {scan['uncalculatedFormulas']})")
        for msg in package.errors:
            print(f"  PACKAGE ERROR   {msg}")
        for msg in package.warnings:
            print(f"  PACKAGE WARNING {msg}")
        for item in scan["errorCells"]:
            print(f"  ERROR VALUE {item['sheet']}!{item['cell']}: {item['error']}  {item['formula'] or '(typed value)'}")
        for item in scan["formulaProblems"]:
            where = f"{item['sheet']}!{item['cell']}" if "sheet" in item else f"name {item['definedName']}"
            print(f"  FORMULA {where}: {item['problem']}  {item.get('formula') or item.get('ref', '')}")
        for item in scan["hardcodeHints"]:
            print(f"  HINT {item['sheet']}!{item['cell']}: {item['hint']}")
        if scan["uncalculatedFormulas"]:
            print("  note: some formulas have no stored result; run xlsx_recalc.py to calculate and re-check them")
        if scan["truncated"]:
            print(f"  (lists truncated at {args.max} items; use --max)")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
