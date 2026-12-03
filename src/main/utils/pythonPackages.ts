import fs from 'node:fs'
import path from 'node:path'

/**
 * The folder of Python packages EasyIdea puts next to its bundled Python (today only lxml, which the
 * offline DOCX validation imports).
 *
 * Packaged builds ship it as `<resources>/python-packages` (scripts/before-pack.js). In development the
 * resources folder is Electron's own, so the source folder those builds copy from is used instead:
 * `build/mineru-runtime/python-packages` (filled by scripts/ensure-lxml-windows.mjs). electron-vite
 * starts the dev app from the project root and runs it from out/main. Those source-tree folders are only
 * looked at when Electron runs the app from source (`process.defaultApp`): a packaged app's working
 * folder can be any folder, and whatever is found here goes onto the Python path.
 *
 * Only depends on fs/path so that opencode/childEnv can import it statically. Returns null when no such
 * folder exists.
 */
export function getBundledPythonPackagesDir(): string | null {
  const candidates: string[] = []
  if (typeof process.resourcesPath === 'string' && process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'python-packages'))
  }
  if (process.defaultApp) {
    const sourceDir = path.join('build', 'mineru-runtime', 'python-packages')
    candidates.push(path.join(process.cwd(), sourceDir))
    candidates.push(path.resolve(__dirname, '..', '..', sourceDir))
  }

  return (
    candidates.find((candidate) => {
      try {
        return fs.statSync(candidate).isDirectory()
      } catch {
        return false
      }
    }) ?? null
  )
}

/** The folder under userData that holds the bytecode cache of the Python processes EasyIdea starts. */
export const PYTHON_BYTECODE_CACHE_FOLDER = 'python-pycache'

/**
 * Moves the bytecode cache of a Python process to `<userDataDir>/python-pycache` (PYTHONPYCACHEPREFIX),
 * unless the environment already names a cache folder.
 *
 * Python writes `__pycache__/*.pyc` next to every module it imports, and the modules EasyIdea ships
 * (lxml in python-packages, the built-in scripts) sit inside the app. On macOS a new file in the signed
 * EasyIdea.app breaks its seal (`spctl`: "sealed resource is missing or invalid"); on Windows the files
 * land in the install folder. With the prefix Python reads and writes the cache in a mirror tree under
 * userData instead. The Windows embeddable Python honours the variable too, although its ._pth file
 * makes it ignore PYTHONPATH (checked with 3.13.12).
 */
export function applyPythonBytecodeCache(env: Record<string, string | undefined>, userDataDir: string): void {
  if (env.PYTHONPYCACHEPREFIX?.trim()) return
  env.PYTHONPYCACHEPREFIX = path.join(userDataDir, PYTHON_BYTECODE_CACHE_FOLDER)
}
