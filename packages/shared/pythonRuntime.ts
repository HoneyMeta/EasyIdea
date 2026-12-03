/** The Python that EasyIdea ships or that the user points it at, as main reports it to the renderer. */

/** The version of the Python build bundled with the app. */
export const BUNDLED_PYTHON_VERSION = '3.13.12'

/**
 * The manifest written next to the prepared bundled runtime: which archive it came from and where the
 * interpreter is inside it. Read back from disk, so the fields are a stored format.
 */
export interface BundledPythonManifest {
  version: string
  platform: NodeJS.Platform
  arch: NodeJS.Architecture
  archiveName: string
  archiveKind: 'zip' | 'tar.gz'
  archiveUrl: string
  entryPath: string
  runtimeRoot: string
  preparedAt: string
}

/** What checking an interpreter tells: its version and path, and a message for the user (null when fine). */
interface InterpreterCheck {
  version: string | null
  executablePath: string | null
  message: string | null
}

/** The interpreter in use: the bundled one, the user's own, or none. */
export interface PythonRuntimeInfo extends InterpreterCheck {
  source: 'bundled' | 'custom' | 'missing'
  health: 'ready' | 'missing' | 'invalid'
  runtimeRoot: string | null
  managedRoot: string | null
  bundledVersion: string | null
  configuredCustomPath: string | null
}

/** The answer to "can this path be used as Python?". */
export interface ValidatePythonRuntimeResult extends InterpreterCheck {
  valid: boolean
}
