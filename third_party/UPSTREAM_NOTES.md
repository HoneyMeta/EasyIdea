# Upstream notes for vendored third-party code

EasyIdea maintains this file. Keep the vendored folders byte-identical to their upstream
commits, and record upstream status here instead of editing them.

## drawio-scientific-illustrator

- Vendored copy: `third_party/drawio-scientific-illustrator/`. It is identical to upstream
  https://github.com/icebird1998/drawio-scientific-illustrator at commit `e6bc28d` (2026-07-21),
  except that the upstream `.agents/` and `.github/` folders were not vendored. License: MIT
  (`LICENSE` inside the folder).
- Status: the upstream repository is **frozen**. Commit `9bbeca9` (2026-07-30) only adds a README
  migration notice. Upstream says it no longer receives feature or compatibility updates.
- Successor: https://github.com/icebird1998/scientific-illustrator (MIT). The latest release checked
  is v1.5.4 (commit `3a44435`, 2026-08-08). It adds Designer–Drawer–Reviewer–Corrector quality gates,
  a read-only `audit_figure` tool, free lines with end clearance, align/distribute, z-order, tables,
  charts, and PowerPoint/WPS backends.
- How EasyIdea uses it: since `d67e6735f` the runtime no longer launches anything from the vendored
  folder. Its tool surface was re-implemented as the in-app `datahub_canvas_*` tools
  (`src/renderer/src/pages/project/datahub/datahubCanvasModel.ts`). The following ideas from the
  successor were re-implemented, not copied:
  - rejecting unknown shape names;
  - serializing canvas operations;
  - `datahub_canvas_audit` (off-page, text overflow, arrowhead intrusion, connector crossing);
  - the review-loop and hard-failure prompt rules.

  See `resources/builtin-skills/THIRD_PARTY_NOTICES.md` for attribution and license texts.
- Not yet ported: free lines with end clearance, align/distribute, z-order, group/duplicate, and
  table/chart composites.

## python-build-standalone licence files

- `third_party/python-build-standalone/20260203/licenses/`: the `python/licenses/` folder of
  python-build-standalone release `20260203` (the `cpython-3.13.12+20260203-*-apple-darwin-pgo+lto-full`
  archives; arm64 and x86_64 are identical), unmodified apart from git's line-ending normalisation.
  `scripts/prepare-python-runtime.js` ships it next to the bundled Python runtime. Replace it whenever
  `PYTHON_STANDALONE_RELEASE` changes; the README in the folder says why it exists.

## Licence files of redistributables inside npm packages

- `third_party/redistributables/`: the licence files of `DirectML.dll` 1.15.4 and `dxcompiler.dll`
  1.8.2502.8, which onnxruntime-node 1.31.1 ships without them. `scripts/generate-third-party-licenses.mjs`
  prints them in `THIRD_PARTY_LICENSES.txt`. When onnxruntime-node changes, compare the DLL versions (file
  properties) with the folder names and replace the folders if they differ.
