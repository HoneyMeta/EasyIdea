#!/usr/bin/env python3
# Copyright (c) 2026 HoneyMeta (EasyIdea)
# SPDX-License-Identifier: AGPL-3.0-only
# Part of the EasyIdea built-in XLSX skill; see LICENSE.txt in the skill folder.
"""Recalculate every formula with LibreOffice (headless) and report formula errors with locations.

Usage
  python xlsx_recalc.py book.xlsx [--json] [--output calculated.xlsx | --in-place] [--timeout 240]

What it does
  1. copies the workbook to a temp folder and opens it in headless LibreOffice with a private
     profile that forces "recalculate on load", then saves it as .xlsx again;
  2. scans the recalculated copy for #REF!/#DIV/0!/#VALUE!/#NAME?/#N/A/#NUM!/#NULL! (and
     LibreOffice Err:xxx) cells and for formulas that still have no result;
  3. leaves the original untouched unless --output or --in-place is given. The LibreOffice copy
     stores calculated values (useful for viewers and pandas) but LibreOffice may drop or alter
     features it does not support (slicers, some chart/conditional-format details, macros in
     .xlsm), so keep the openpyxl original as the deliverable unless cached values are required.

Without LibreOffice it falls back to scanning the stored values and says so ("recalculated": false).
Exit codes: 0 no formula errors, 1 errors or formula problems found, 2 usage / IO error,
3 not recalculated and some formulas have no stored result (nothing could be verified).
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ooxml import find_soffice, soffice_convert  # noqa: E402
from xlsx_check import scan_workbook  # noqa: E402


def recalc(path: Path, timeout: int) -> tuple[Path | None, str | None, tempfile.TemporaryDirectory | None]:
    if not find_soffice():
        return None, "LibreOffice (soffice) not found - formulas were NOT recalculated", None
    tmp = tempfile.TemporaryDirectory(prefix="easyidea-recalc-")
    src_dir = Path(tmp.name) / "in"
    out_dir = Path(tmp.name) / "out"
    src_dir.mkdir()
    # LibreOffice picks the filter by extension; .xlsm keeps its own type.
    suffix = path.suffix.lower() if path.suffix.lower() in (".xlsx", ".xlsm") else ".xlsx"
    src = src_dir / ("workbook" + suffix)
    shutil.copyfile(path, src)
    target = "xlsx" if suffix == ".xlsx" else "xlsm:Calc MS Excel 2007 VBA XML"
    try:
        out = soffice_convert(src, out_dir, target, recalc=True, timeout=timeout)
    except Exception as exc:  # timeout, crash, missing output
        tmp.cleanup()
        return None, f"LibreOffice recalculation failed: {exc}", None
    return out, None, tmp


def main(argv=None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("file")
    parser.add_argument("--json", action="store_true")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--output", help="save the recalculated copy here")
    group.add_argument("--in-place", action="store_true", help="replace the file with the recalculated copy (keeps a .bak)")
    parser.add_argument("--timeout", type=int, default=240)
    parser.add_argument("--max", type=int, default=200, help="max error cells listed")
    args = parser.parse_args(argv)

    path = Path(args.file).resolve()
    if not path.is_file():
        print(f"error: {path} not found", file=sys.stderr)
        return 2
    out, problem, tmp = recalc(path, args.timeout)
    try:
        scanned = out or path
        try:
            scan = scan_workbook(scanned, limit=args.max)
        except Exception as exc:
            print(f"error: cannot scan workbook: {exc}", file=sys.stderr)
            return 2
        saved = None
        if out and (args.output or args.in_place):
            if args.in_place:
                shutil.copyfile(path, path.with_name(path.name + ".bak"))
                saved = path
            else:
                saved = Path(args.output).resolve()
                saved.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(out, saved)
        failed = bool(scan["errorCells"] or scan["formulaProblems"])
        unverified = out is None and scan["uncalculatedFormulas"] > 0
        status = "has_errors" if failed else ("unverified" if unverified else "clean")
        summary = {
            "file": str(path),
            "recalculated": out is not None,
            "note": problem,
            "savedCopy": str(saved) if saved else None,
            "status": status,
            "totalFormulas": scan["formulaCount"],
            "formulasWithoutResult": scan["uncalculatedFormulas"],
            "totalErrors": sum(scan["errorCounts"].values()),
            "errorCounts": scan["errorCounts"],
            "errorCells": scan["errorCells"],
            "formulaProblems": scan["formulaProblems"],
            "truncated": scan["truncated"],
        }
        if args.json:
            print(json.dumps(summary, ensure_ascii=False, indent=2))
        else:
            if problem:
                print(f"WARNING: {problem}; showing the values stored in the file instead.")
            head = "recalculated with LibreOffice" if out else "NOT recalculated"
            print(f"{path.name}: {head}; {summary['totalFormulas']} formulas, {summary['totalErrors']} error cell(s)")
            for code, count in sorted(scan["errorCounts"].items()):
                print(f"  {code}: {count}")
            for item in scan["errorCells"]:
                print(f"  {item['sheet']}!{item['cell']}: {item['error']}  {item['formula'] or '(typed value)'}")
            for item in scan["formulaProblems"]:
                where = f"{item['sheet']}!{item['cell']}" if "sheet" in item else f"name {item['definedName']}"
                print(f"  formula problem {where}: {item['problem']}")
            if scan["uncalculatedFormulas"]:
                print(f"  {scan['uncalculatedFormulas']} formula(s) still have no result")
            if saved:
                print(f"  saved recalculated copy: {saved}")
        return 1 if failed else (3 if unverified else 0)
    finally:
        if tmp is not None:
            tmp.cleanup()


if __name__ == "__main__":
    sys.exit(main())
