# Copyright (c) 2026 HoneyMeta (EasyIdea)
# SPDX-License-Identifier: AGPL-3.0-only
# Part of the EasyIdea built-in PDF skill; see LICENSE.txt in the skill folder.
"""CJK-capable font registration for reportlab (imported by pdf_overlay.py and your own scripts).

    from pdf_fonts import register_cjk_font
    font = register_cjk_font()          # e.g. "EasyIdeaCJK" (embedded TrueType) or "STSong-Light"
    canvas.setFont(font, 11)

reportlab embeds subsets of TrueType fonts (glyf outlines, .ttf/.ttc). It cannot embed
CFF/PostScript-outline fonts (most .otf files and Noto Sans CJK .ttc), so those are skipped.
The last resort is the built-in CID font STSong-Light, which is NOT embedded: readers without
Asian font support may substitute or fail to show it.
"""

from __future__ import annotations

import os
import sys

FONT_NAME = "EasyIdeaCJK"

_CANDIDATES = {
    "win": [
        ("msyh.ttc", 0),  # Microsoft YaHei
        ("msyh.ttf", None),
        ("simhei.ttf", None),
        ("simsun.ttc", 0),
        ("Deng.ttf", None),
        ("simkai.ttf", None),
    ],
    "darwin": [
        ("/System/Library/Fonts/STHeiti Medium.ttc", 0),
        ("/System/Library/Fonts/STHeiti Light.ttc", 0),
        ("/Library/Fonts/Arial Unicode.ttf", None),
        ("/System/Library/Fonts/Supplemental/Arial Unicode.ttf", None),
        ("/System/Library/Fonts/Hiragino Sans GB.ttc", 0),
    ],
    "linux": [
        ("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc", 0),
        ("/usr/share/fonts/wqy-zenhei/wqy-zenhei.ttc", 0),
        ("/usr/share/fonts/truetype/wqy/wqy-microhei.ttc", 0),
        ("/usr/share/fonts/truetype/arphic/uming.ttc", 0),
        ("/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf", None),
    ],
}


def _platform_key() -> str:
    if sys.platform.startswith("win"):
        return "win"
    if sys.platform == "darwin":
        return "darwin"
    return "linux"


def _resolve(path: str) -> str:
    if os.path.isabs(path):
        return path
    windir = os.environ.get("WINDIR", r"C:\Windows")
    return os.path.join(windir, "Fonts", path)


def candidate_fonts() -> list[tuple[str, int | None]]:
    env = os.environ.get("EASYIDEA_CJK_FONT")
    items = [(env, None)] if env else []
    return items + [(_resolve(p), idx) for p, idx in _CANDIDATES[_platform_key()]]


def register_cjk_font(path: str | None = None, name: str = FONT_NAME, subfont_index: int | None = None) -> str:
    """Register a CJK TrueType font with reportlab and return the font name to use.

    path: an explicit .ttf/.ttc file (otherwise EASYIDEA_CJK_FONT, then system fonts are tried).
    """
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont
    from reportlab.pdfbase.ttfonts import TTFont

    if name in pdfmetrics.getRegisteredFontNames():
        return name
    tried = [(path, subfont_index)] if path else candidate_fonts()
    for font_path, index in tried:
        if not font_path or not os.path.isfile(font_path):
            continue
        try:
            if font_path.lower().endswith(".ttc"):
                font = TTFont(name, font_path, subfontIndex=index or 0)
            else:
                font = TTFont(name, font_path)
            pdfmetrics.registerFont(font)
            return name
        except Exception:
            continue  # CFF outlines or unreadable file: try the next one
    if path:
        raise ValueError(f"cannot use {path} with reportlab (needs a TrueType .ttf/.ttc font)")
    pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
    return "STSong-Light"


def has_cjk(text: str) -> bool:
    return any(
        "\u2e80" <= ch <= "\u9fff" or "\uac00" <= ch <= "\ud7af" or "\uff00" <= ch <= "\uffef" for ch in text
    )
