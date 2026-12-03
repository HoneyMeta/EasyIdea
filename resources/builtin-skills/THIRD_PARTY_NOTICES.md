# Third-party notices for EasyIdea built-in skills

EasyIdea ships built-in AI skills. Some skill text, scripts or methods are copied
from or adapted from the third-party projects listed below. This file records
where each one came from, its license, and what EasyIdea changed. Full license
texts are in `LICENSES/` next to this file (or inside the vendored skill folder).

## Copied verbatim (skill folders in this directory)

| Skill folder | Source | Version | License |
|---|---|---|---|
| `algorithmic-art`, `canvas-design`, `mcp-builder`, `theme-factory`, `web-artifacts-builder`, `webapp-testing` | https://github.com/anthropics/skills | `fa0fa64` (2026-07-16) | Apache-2.0 (`LICENSE.txt` in each folder) |
| `claude-api`, `frontend-design` | https://github.com/anthropics/skills | `683bc88` (2026-10-05) | Apache-2.0 (`LICENSE.txt` in each folder) |
| `skill-creator` | https://github.com/anthropics/skills | `fa0fa64` | Apache-2.0 (`LICENSE.txt`) |
| `geng-integrity` (scripts/geng_check.py, references/*.md, requirements.txt) | https://github.com/HoneyMeta/geng-skills | `fd90388` (2026-11) | MIT (`LICENSE.txt`) — its SKILL.md is replaced by EasyIdea's own `builtin-presubmission-check` text |

The other skill folders that came from that repository carry their own `LICENSE.txt`.

The nine anthropics/skills folders above are unmodified: on 2026-11-27 every file in them was
compared with the upstream commit named in the table and all files are byte-identical (git blob
hashes match). The only additions are the two OFL files listed below. EasyIdea's commit
`c5d763254` (2026-10) replaced `claude-api` and `frontend-design` with the newer upstream
`683bc88` versions; it did not edit them. EasyIdea installs each SKILL.md as shipped and shows
its own Chinese display name for the skill only in the app's skill list. Upstream
`skill-creator/SKILL.md` has no `license:` field, so none was added; its `LICENSE.txt` is the
Apache License 2.0.

### Third-party material inside those folders

| Location | What | Source | License |
|---|---|---|---|
| `canvas-design/canvas-fonts/*.ttf` | 54 font files in 29 families | Each family's upstream project (named in its OFL file) | SIL Open Font License 1.1; the license text and copyright line of each family are in `<Family>-OFL.txt` next to the fonts |
| `canvas-design/canvas-fonts/IBMPlexSerif-OFL.txt`, `InstrumentSerif-OFL.txt` | License files EasyIdea added in 2026-11 (upstream shipped these two families without one) | Copied unchanged (line endings normalised) from https://github.com/IBM/plex `LICENSE.txt` and https://github.com/Instrument/instrument-serif `OFL.txt`; identical to the Google Fonts `ofl/ibmplexserif` and `ofl/instrumentserif` license files | SIL OFL 1.1 |
| `web-artifacts-builder/scripts/shadcn-components.tar.gz` | 45 shadcn/ui source files (`components/ui/*.tsx`, `lib/utils.ts`, `hooks/use-toast.ts`) | https://github.com/shadcn-ui/ui | MIT, Copyright (c) 2023 shadcn — `LICENSES/shadcn-ui-MIT.txt` |
| `theme-factory/theme-showcase.pdf` | Embedded font subsets (FreeSans, FreeSerif, DejaVu) | GNU FreeFont, DejaVu Fonts | GPL-3.0 with font embedding exception; Bitstream Vera / DejaVu license — embedding in a document is allowed |

Libraries that these skills load from a CDN or install at run time (p5.js, SheetJS, Google Fonts,
React/Radix/Tailwind packages, Playwright, the MCP SDKs) are not bundled with EasyIdea.

## Removed (no longer distributed)

- **ONLYOFFICE Desktop Editors** (AGPL-3.0): the Word-only runtime formerly shipped in
  `resources/desktop-editors-runtime/` and its source tree in `third_party/DesktopEditors/` were
  removed. EasyIdea no longer bundles or distributes any ONLYOFFICE code; the DOCX editor is now
  EasyIdea's own implementation.
- **Anthropic `docx` skill** (formerly `resources/builtin-skills/docx/`): removed and no longer
  bundled or distributed.
- **Anthropic `doc-coauthoring` skill** (formerly vendored in `resources/builtin-skills/doc-coauthoring/`;
  upstream gives it no license file and the upstream repository has no root license, so there was no
  clear grant): removed in 2026-11. The folder with the same name now holds EasyIdea's own
  document co-authoring skill (next section); its install overwrites the old SKILL.md.
- **Anthropic `pdf`, `pptx` and `xlsx` skills** (formerly vendored in `resources/builtin-skills/pdf/`,
  `pptx/` and `xlsx/` under their "© 2025 Anthropic, PBC. All rights reserved." licence): removed in
  2026-11 and no longer bundled or distributed. The folders with the same names now hold
  EasyIdea's own skills (next section). The app deletes an installed copy of the old skills
  (detected by its old SKILL.md text) before installing the new ones.

## EasyIdea-authored skill folders (no third-party content)

| Skill folder | Contents | License |
|---|---|---|
| `pdf` | SKILL.md, `guide.md`, `forms-guide.md`, `scripts/pdf_*.py` | AGPL-3.0-only, © 2026 HoneyMeta (`LICENSE.txt` in the folder) |
| `pptx` | SKILL.md, `create-pptxgenjs.md`, `edit-existing.md`, `templates/deck_starter.mjs`, `scripts/ooxml.py`, `scripts/pptx_*.py` | AGPL-3.0-only, © 2026 HoneyMeta (`LICENSE.txt` in the folder) |
| `xlsx` | SKILL.md, `guide.md`, `scripts/ooxml.py`, `scripts/xlsx_*.py` | AGPL-3.0-only, © 2026 HoneyMeta (`LICENSE.txt` in the folder) |
| `doc-coauthoring` | SKILL.md, `templates.md` | AGPL-3.0-only, © 2026 HoneyMeta (`LICENSE.txt` in the folder) |
| `docx-workbench-live` | SKILL.md | AGPL-3.0-only, © 2026 HoneyMeta (`LICENSE.txt` in the folder) |

These five folders are licensed under the GNU Affero General Public License, version 3 only, like
EasyIdea itself; each script starts with an `SPDX-License-Identifier: AGPL-3.0-only` line. Earlier releases shipped them under an
EasyIdea-only licence, which no longer applies.

The `pdf`, `pptx` and `xlsx` folders were written in 2026-11 without consulting the removed
Anthropic files. Their sources were the public documentation of the libraries below, the
ECMA-376 / ISO/IEC 29500 (Office Open XML) and ISO 32000 (PDF) specifications, and the
LibreOffice command-line documentation. No text, scripts or schemas were copied from other
skill packages.

The scripts use these libraries and programs at run time. EasyIdea does not distribute them:
the AI session installs them on the user's computer on demand (`python -m pip install …`,
`bun add …`), or uses a copy the user already has. Their license texts are therefore not
included in `LICENSES/`.

| Package | Used by | License |
|---|---|---|
| pypdf | pdf | BSD-3-Clause |
| pdfplumber (with pdfminer.six) | pdf | MIT |
| reportlab | pdf | BSD-3-Clause |
| pypdfium2 (PDFium) | pdf, pptx | Apache-2.0 or BSD-3-Clause |
| Pillow | pdf, pptx | MIT-CMU (HPND) |
| python-pptx | pptx | MIT |
| pptxgenjs | pptx | MIT |
| openpyxl | xlsx | MIT |
| pandas | xlsx | BSD-3-Clause |
| defusedxml (optional) | pptx, xlsx | PSF-2.0 |
| LibreOffice (external program) | pptx, xlsx | MPL-2.0 |
| poppler `pdftoppm` (external program, optional fallback) | pdf, pptx | GPL-2.0-or-later |
| PyMuPDF (optional, used only if the user already installed it) | pdf, pptx | AGPL-3.0 |

## Adapted into EasyIdea's in-code skills (`src/renderer/src/services/BuiltInSkillService.ts`)

### Yuan1z0825/nature-skills — Apache License 2.0

- Source: https://github.com/Yuan1z0825/nature-skills, commit `7d5f160` (2026-10-07).
- License text: `LICENSES/nature-skills-Apache-2.0.txt`. Upstream ships no NOTICE file.
- What was adapted: rules were translated into Chinese, shortened, reworded and merged
  with EasyIdea's own rules. No scripts or assets were copied. The third-party
  `skills/nature-figure/assets/figures4papers/**` material, which has no license, was
  **not** used.
  - `builtin-figure-formula-depth`: the figure contract and data-integrity gate,
    multi-panel evidence roles, the necessity test for panels, rendered QA, panel
    alignment, Nature figure dimensions and legend rules
    (`nature-figure/static/core/contract.md`,
    `nature-figure/references/{multipanel-evidence-architecture,qa-contract,nature-article-requirements,figure-legend-conventions}.md`);
    statistics reporting review
    (`nature-statistics/SKILL.md`, `nature-statistics/references/{common-failure-modes,figure-statistics}.md`).
  - `builtin-writing-section-recipes`: abstract, introduction, Results and Discussion rules
    (`nature-shared/core/{nature-abstract,nature-introduction,nature-results-discussion,discussion-argument-language,main-text-discipline}.md`).
  - `builtin-academic-writing-quality`: the claim-strength ladder and the cross-section consistency sweep
    (`nature-shared/core/{discussion-argument-language,consistency-sweep}.md`).
  - `builtin-citation-quality-gate`: DOI-first, field-level metadata verification
    (`nature-ref-verifier/SKILL.md`).
  - `builtin-revision-review`: revision package consistency
    (`nature-response/references/package-consistency-audit.md`).
  - `builtin-submission-compliance`: reporting guidelines, image integrity, AI-use boundaries,
    submission package and readiness verdict
    (`nature-shared/core/{research-compliance,ethics}.md`, `nature-writing/references/submission-package.md`).
  - `builtin-datahub-image-workflow`: the provenance and eligibility note for AI-generated figures
    (`nature-figure/references/ai-graphical-abstract-workflow.md`).
  - `builtin-origin-plotting`: Nature figure size and type-size rules.

### icebird1998/drawio-scientific-illustrator — MIT

- Source: https://github.com/icebird1998/drawio-scientific-illustrator, commit `e6bc28d`
  (vendored unmodified at `third_party/drawio-scientific-illustrator`).
- License text: `LICENSES/drawio-scientific-illustrator-MIT.txt`.
- What was adapted: the shape and connector style mapping and the paced-drawing tool
  surface, re-implemented as the `datahub_canvas_*` tools
  (`src/renderer/src/pages/project/datahub/datahubCanvasModel.ts`). The workflow in
  `builtin-datahub-figure-recreate` is also based on it.
- The upstream repository is frozen. Development continues in the successor below.

### icebird1998/scientific-illustrator — MIT

- Source: https://github.com/icebird1998/scientific-illustrator, v1.5.4 (commit `3a44435`, 2026-08-08).
- License text: `LICENSES/scientific-illustrator-MIT.txt`.
- What was adapted (re-implemented, not copied):
  - the review loop and hard-failure list in `builtin-datahub-figure-recreate`;
  - the extra shapes (trapezoid, document, note);
  - rejecting unknown shape names;
  - serializing canvas operations;
  - the check categories of `datahub_canvas_audit`.

## Ideas only (no text copied)

- **Imbad0202/academic-research-skills** (CC BY-NC 4.0, https://github.com/Imbad0202/academic-research-skills).
  EasyIdea's writing, citation and review skills were benchmarked against it for
  methodology. Under the NonCommercial license, **no text, tables or checklists were
  copied**. All EasyIdea wording is original.
- **liushunqi8-hash/editaplot2026** (Apache-2.0) and **Gerry2024-hub/Gerry2024-hub-python-origin-plotting-skill** (MIT).
  Their Origin automation troubleshooting experience informed the robustness rules in
  `builtin-origin-plotting`: instance isolation, readiness wait, ASCII temporary export
  path and export verification. Those rules are written in EasyIdea's own words.
