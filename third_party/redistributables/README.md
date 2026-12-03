# Licence files for redistributables inside npm packages

Some npm packages EasyIdea ships contain binaries from other vendors but no licence files for
them. Each folder here holds the licence files published with one such binary, plus a
`component.json` (name, version, licence, source). `scripts/generate-third-party-licenses.mjs`
adds every folder to `THIRD_PARTY_LICENSES.txt`, which the installers carry.

- `directml-1.15.4/`: `DirectML.dll` in `onnxruntime-node/bin/napi-v6/win32/{x64,arm64}/`. The DLL
  reports "DirectML Redistributable Library 1.15.4+241025-1615.1.dml-1.15.fac7597" and is signed by
  Microsoft. `LICENSE.txt` and `ThirdPartyNotices.txt` are unmodified from the NuGet package
  Microsoft.AI.DirectML 1.15.4 (line endings normalised by git).
- `dxcompiler-1.8.2502/`: `dxcompiler.dll` in the same folders. The DLL reports "DirectX Compiler -
  Out Of Band 1.8.2502.8 (b4711839e)" and is signed by Microsoft; it is the compiler of the
  DirectX Shader Compiler release v1.8.2502 (February 2025). `LICENSE-LLVM.txt`, `LICENSE-MIT.txt`
  and `LICENSE-MS.txt` are the licence files of that release's `dxc_2025_02_20.zip`.

When onnxruntime-node is updated, check the DLL versions (file properties) and replace the folders.
