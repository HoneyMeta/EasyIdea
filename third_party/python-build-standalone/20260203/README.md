# python-build-standalone 20260203: licence files

The macOS installers ship CPython 3.13.12 from python-build-standalone release `20260203`
(https://github.com/astral-sh/python-build-standalone/releases/tag/20260203), as the
`cpython-3.13.12+20260203-<arch>-apple-darwin-install_only.tar.gz` archive that
`scripts/prepare-python-runtime.js` stages. That archive carries only CPython's own `LICENSE.txt`;
the licences of the libraries python-build-standalone links into the runtime (OpenSSL, libffi,
SQLite, mpdecimal, Tcl/Tk, bzip2, xz, expat, zlib, ncurses, libedit, libuuid ...) are only in the
release's `full` distributions.

`licenses/` is the unmodified `python/licenses/` folder of
`cpython-3.13.12+20260203-aarch64-apple-darwin-pgo+lto-full.tar.zst`; the x86_64 archive has the
same files (identical SHA-256). `python/PYTHON.json` in those archives names, per extension module,
which of these files apply. `scripts/prepare-python-runtime.js` copies the folder next to the
runtime archive, so it ships as `<resources>/python/licenses/`.

The Windows installers ship python.org's embeddable package (`python-3.13.12-embed-<arch>.zip`)
instead. Its `LICENSE.txt` covers the PSF licence, the Microsoft redistributable conditions, bzip2,
libffi, OpenSSL and Tcl/Tk, but not expat or mpdecimal, which that build also contains (`pyexpat`,
`_decimal`). The same folder ships with it so that those notices are present too.

When `PYTHON_STANDALONE_RELEASE` changes, replace this folder with the one from the new release.
