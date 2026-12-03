/// <reference lib="webworker" />

/*
 * Runs Python with Pyodide, for code blocks and the built-in Python MCP server (both through
 * PyodideService). Pyodide is fetched from the CDN when the worker starts.
 *
 * Messages to PyodideService:
 *   { type: 'initialized' } | { type: 'init-error', error }   once, after start-up
 *   { id, output }                                              one per run
 *   { type: 'system-error', id, error }                         before `output`, when the run
 *                                                               could not start at all
 */

export {}

declare const self: DedicatedWorkerGlobalScope

interface RunOutput {
  result: any
  /** Everything the script printed to stdout, one `\n` after each line. */
  text: string | null
  /** stderr, followed by the failure if the run failed. */
  error: string | null
  /** A matplotlib figure shown by the script, as a PNG data URL. */
  image?: string
}

const PYODIDE_BASE = 'https://cdn.jsdelivr.net/pyodide/v0.28.0/full/'

/** Global the matplotlib patch below writes the shown figure to. */
const FIGURE_GLOBAL = 'pyodide_matplotlib_image'

/**
 * Run before a script that mentions matplotlib: selects the AGG backend and replaces
 * `plt.show()` with a version that stores the current figure as a PNG data URL in
 * FIGURE_GLOBAL and then closes the figure.
 */
const MATPLOTLIB_PATCH = `
def _easyidea_patch_matplotlib():
    import os
    os.environ["MPLBACKEND"] = "AGG"
    import base64
    import io
    from matplotlib import pyplot

    def show_as_png(*_args, **_kwargs):
        global ${FIGURE_GLOBAL}
        figure = pyplot.gcf()
        if not figure.canvas.get_renderer()._renderer:
            return
        png = io.BytesIO()
        figure.savefig(png, format="png")
        ${FIGURE_GLOBAL} = "data:image/png;base64," + base64.b64encode(png.getvalue()).decode("utf-8")
        pyplot.clf()
        pyplot.close(figure)

    pyplot.show = show_as_png

_easyidea_patch_matplotlib()
del _easyidea_patch_matplotlib
`

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** The output of the run in progress; Pyodide's stdout/stderr hooks append to it. */
let current: RunOutput = { result: null, text: null, error: null }

const appendLine = (field: 'text' | 'error') => (line: string) => {
  current[field] = (current[field] ?? '') + `${line}\n`
}

/** Appends a labelled failure to the run's error text. */
function recordFailure(label: string, error: unknown) {
  const entry = `${label}:\n${messageOf(error)}`
  current.error = current.error ? `${current.error}\n${entry}` : entry
}

const pyodideReady: Promise<any> = (async () => {
  const { loadPyodide } = await import(/* @vite-ignore */ `${PYODIDE_BASE}pyodide.mjs`)
  return loadPyodide({ indexURL: PYODIDE_BASE, stdout: appendLine('text'), stderr: appendLine('error') })
})()

pyodideReady.then(
  () => self.postMessage({ type: 'initialized' }),
  (error: unknown) => self.postMessage({ type: 'init-error', error: messageOf(error) })
)

/** Converts Pyodide proxies (recursively) into plain data that can be posted. */
function toPlain(value: any): any {
  try {
    if (value && typeof value.toJs === 'function') return toPlain(value.toJs())
    if (Array.isArray(value)) return value.map(toPlain)
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toPlain(item)]))
    }
    return value
  } catch (error) {
    return { __error__: 'Result processing failed', details: messageOf(error) }
  }
}

async function execute(pyodide: any, python: string, scope: any) {
  try {
    await pyodide.loadPackagesFromImports(python)
  } catch (error) {
    throw new Error(`Failed to load required packages: ${messageOf(error)}`)
  }

  // a failing script is an ordinary result: the error text goes back with whatever it printed
  try {
    if (python.includes('matplotlib')) await pyodide.runPythonAsync(MATPLOTLIB_PATCH, { globals: scope })
    current.result = toPlain(await pyodide.runPythonAsync(python, { globals: scope }))
    const figure = scope.get(FIGURE_GLOBAL)
    if (figure) current.image = figure
  } catch (error) {
    recordFailure('Execution error', error)
  }
}

self.onmessage = async (event: MessageEvent<{ id: string; python: string }>) => {
  const { id, python } = event.data
  current = { result: null, text: null, error: null }
  let scope: any

  try {
    const pyodide = await pyodideReady
    // every run gets its own globals so scripts do not see each other's variables
    scope = pyodide.globals.get('dict')()
    await execute(pyodide, python, scope)
  } catch (error) {
    recordFailure('System error', error)
    self.postMessage({ type: 'system-error', id, error: messageOf(error) })
  } finally {
    scope?.destroy()
    self.postMessage({ id, output: current })
  }
}
