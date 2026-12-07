/**
 * Build configuration of the three Electron bundles (electron-vite): main process, preload and renderer.
 * vitest.config.ts reuses the main and renderer plugins and aliases for the unit tests.
 */
import react from '@vitejs/plugin-react-swc'
import { CodeInspectorPlugin } from 'code-inspector-plugin'
import { defineConfig } from 'electron-vite'
import { mkdirSync, writeFileSync } from 'fs'
import { resolve } from 'path'
import { visualizer } from 'rollup-plugin-visualizer'

import pkg from './package.json'
import { windowEntryIsolationPlugin } from './scripts/windowEntryIsolation'

const mode = process.env.NODE_ENV
const isDev = mode === 'development'
const isProd = mode === 'production'

/** `pnpm analyze:main` / `pnpm analyze:renderer` set VISUALIZER_MAIN / VISUALIZER_RENDERER to open a bundle map. */
const bundleMap = (bundle: 'main' | 'renderer') =>
  process.env[`VISUALIZER_${bundle.toUpperCase()}`] ? [visualizer({ open: true })] : []

/** Source folder aliases, resolved against the project root (the order is the order Vite tries them in). */
const aliasesTo = (folders: Record<string, string>) =>
  Object.fromEntries(Object.entries(folders).map(([name, folder]) => [name, resolve(folder)]))

/** Rollup warns about CommonJS `exports`/`module` variables in mixed modules; the bundles handle them fine. */
const quietCommonjsWarnings = {
  onwarn(warning: { code?: string }, warn: (warning: any) => void) {
    if (warning.code !== 'COMMONJS_VARIABLE_IN_ESM') warn(warning)
  }
}

/** Production bundles drop licence comments; scripts/generate-third-party-licenses.mjs ships the notices. */
const esbuildOptions = () => (isProd ? { legalComments: 'none' as const } : {})

const CODE_MAP_CORE = 'src/renderer/src/pages/project/coding/code-map-dashboard/core'

/** Source aliases of the main process; the OpenCode host bundle needs the same ones. */
const mainAliases: Record<string, string> = aliasesTo({
  '@main': 'src/main',
  '@types': 'src/renderer/src/types',
  '@shared': 'packages/shared',
  '@easyidea/code-intelligence': 'packages/code-intelligence/src/index.ts',
  '@logger': 'src/main/services/LoggerService'
})

/**
 * Bundles the OpenCode utility-process entry (src/main/services/opencode/host/entry.ts) to
 * out/main/opencode-host.mjs next to the main bundle. It runs in its own process, so it is not part of
 * the main graph; every package stays external and is resolved from node_modules at runtime. Source
 * aliases must be bundled, though: nothing named @shared etc. exists in node_modules, so an alias left as
 * an import kills the engine at startup in packaged builds.
 */
const opencodeHostPlugin = () => {
  const hostDir = resolve(__dirname, 'src/main/services/opencode/host')
  return {
    name: 'easyidea-opencode-host',
    buildStart(this: { addWatchFile: (file: string) => void }) {
      for (const file of ['entry.ts', 'plugin.ts', 'protocol.ts', 'migration.ts', 'memory.ts']) {
        this.addWatchFile(resolve(hostDir, file))
      }
      this.addWatchFile(resolve(hostDir, '..', 'memoryPaths.ts'))
      for (const file of ['router.ts', 'convert.ts', 'events.ts', 'names.ts']) {
        this.addWatchFile(resolve(hostDir, 'v1compat', file))
      }
    },
    async writeBundle(options: { dir?: string }) {
      const { build } = await import('esbuild')
      const outfile = resolve(options.dir ?? resolve(__dirname, 'out/main'), 'opencode-host.mjs')
      await build({
        entryPoints: [resolve(hostDir, 'entry.ts')],
        outfile,
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'node22',
        packages: 'external',
        alias: mainAliases,
        sourcemap: process.env.NODE_ENV === 'development' ? 'inline' : false,
        legalComments: 'none',
        logLevel: 'warning'
      })
      const { readFileSync } = await import('fs')
      const names = Object.keys(mainAliases).map((name) => name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'))
      const leaked = readFileSync(outfile, 'utf8').match(
        new RegExp(`(?:from|import)\\s*\\(?\\s*["'](?:${names.join('|')})(?:/[^"']*)?["']`, 'g')
      )
      if (leaked) {
        throw new Error(`opencode-host.mjs still imports source aliases: ${[...new Set(leaked)].join(', ')}`)
      }
    }
  }
}

const bundledPackageDirs = new Map<string, Set<string>>()

/**
 * Production builds: records which node_modules packages end up compiled into each bundle, in
 * build/third-party-licenses/bundled/<name>.json. scripts/generate-third-party-licenses.mjs reads these
 * so the shipped notices cover bundled code too (the bundles drop licence comments).
 */
const bundledPackagesPlugin = (name: string) => ({
  name: 'easyidea-bundled-packages',
  apply: 'build' as const,
  generateBundle(_options: unknown, bundle: Record<string, { type: string; moduleIds?: string[]; modules?: object }>) {
    const dirs = bundledPackageDirs.get(name) ?? new Set<string>()
    bundledPackageDirs.set(name, dirs)
    for (const output of Object.values(bundle)) {
      if (output.type !== 'chunk') continue
      for (const id of output.moduleIds ?? Object.keys(output.modules ?? {})) {
        const file = (id.startsWith('\0') ? id.slice(1) : id).split('?')[0].replace(/\\/g, '/')
        const marker = file.lastIndexOf('/node_modules/')
        if (marker < 0) continue
        const rest = file.slice(marker + '/node_modules/'.length).split('/')
        const packageName = rest[0].startsWith('@') ? rest.slice(0, 2).join('/') : rest[0]
        if (packageName && packageName !== '.pnpm') {
          dirs.add(`${file.slice(0, marker)}/node_modules/${packageName}`)
        }
      }
    }
    const recordDir = resolve(__dirname, 'build', 'third-party-licenses', 'bundled')
    mkdirSync(recordDir, { recursive: true })
    writeFileSync(resolve(recordDir, `${name}.json`), JSON.stringify([...dirs].sort(), null, 2))
  }
})

const rendererHost = process.env.EASYIDEA_RENDERER_HOST || '127.0.0.1'
const rendererPort = Number(process.env.EASYIDEA_RENDERER_PORT || '5590')

export default defineConfig({
  main: {
    plugins: [...bundleMap('main'), opencodeHostPlugin(), bundledPackagesPlugin('main')],
    resolve: { alias: mainAliases },
    build: {
      sourcemap: isDev,
      rollupOptions: {
        // Runtime dependencies are loaded from node_modules; ws' optional native helpers may be missing.
        external: ['bufferutil', 'utf-8-validate', 'electron', ...Object.keys(pkg.dependencies)],
        // One main.js: no code splitting, dynamic imports inlined.
        output: { manualChunks: undefined, inlineDynamicImports: true },
        ...quietCommonjsWarnings
      }
    },
    esbuild: esbuildOptions(),
    optimizeDeps: { noDiscovery: isDev }
  },
  preload: {
    plugins: [
      react({
        tsDecorators: true
      }),
      bundledPackagesPlugin('preload')
    ],
    resolve: { alias: aliasesTo({ '@shared': 'packages/shared' }) },
    build: {
      sourcemap: isDev,
      rollupOptions: { external: ['electron'], input: { index: resolve(__dirname, 'src/preload/index.ts') } }
    }
  },
  renderer: {
    publicDir: resolve(__dirname, 'src/renderer/public'),
    define: {
      __VUE_OPTIONS_API__: 'true',
      __VUE_PROD_DEVTOOLS__: 'false',
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false'
    },
    server: {
      host: rendererHost,
      port: rendererPort,
      strictPort: true,
      warmup: {
        clientFiles: [
          resolve(__dirname, 'src/renderer/src/init.ts'),
          resolve(__dirname, 'src/renderer/src/entryPoint.tsx'),
          resolve(__dirname, 'src/renderer/src/App.tsx'),
          resolve(__dirname, 'src/renderer/src/Router.tsx'),
          resolve(__dirname, 'src/renderer/src/store/index.ts'),
          resolve(__dirname, 'src/renderer/src/components/TopView/index.tsx'),
          resolve(__dirname, 'src/renderer/src/components/Tab/TabContainer.tsx'),
          resolve(__dirname, 'src/renderer/src/pages/projects/ProjectsPage.tsx')
        ]
      }
    },
    plugins: [
      import('@tailwindcss/vite').then((tailwind) => tailwind.default()),
      react({ tsDecorators: true }),
      // click-to-source in the running dev app only
      ...(isDev ? [CodeInspectorPlugin({ bundler: 'vite' })] : []),
      ...bundleMap('renderer'),
      bundledPackagesPlugin('renderer'),
      windowEntryIsolationPlugin(__dirname)
    ],
    resolve: {
      dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'yjs', 'y-protocols'],
      alias: {
        react: resolve(__dirname, 'node_modules/react'),
        'react-dom': resolve(__dirname, 'node_modules/react-dom'),
        'react/jsx-runtime': resolve(__dirname, 'node_modules/react/jsx-runtime.js'),
        'react/jsx-dev-runtime': resolve(__dirname, 'node_modules/react/jsx-dev-runtime.js'),
        yjs: resolve(__dirname, 'node_modules/yjs'),
        'y-protocols': resolve(__dirname, 'node_modules/y-protocols'),
        ...aliasesTo({
          '@renderer': 'src/renderer/src',
          '@shared': 'packages/shared',
          '@types': 'src/renderer/src/types',
          '@logger': 'src/renderer/src/services/LoggerService',
          '@understand-anything/core/schema': `${CODE_MAP_CORE}/schema.ts`,
          '@understand-anything/core/search': `${CODE_MAP_CORE}/search.ts`,
          '@understand-anything/core/types': `${CODE_MAP_CORE}/types.ts`,
          // the more specific ai-core entries first
          '@easyidea/ai-core/provider': 'packages/aiCore/src/core/providers',
          '@easyidea/ai-core': 'packages/aiCore/src',
          '@easyidea/ai-sdk-provider': 'packages/ai-sdk-provider/src'
        })
      }
    },
    optimizeDeps: {
      // pyodide loads its own wasm and wheels at run time
      exclude: ['pyodide'],
      include: [
        'pdfjs-dist/legacy/build/pdf.mjs',
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime'
      ],
      esbuildOptions: {
        target: 'esnext',
        define: {
          __VUE_OPTIONS_API__: 'true',
          __VUE_PROD_DEVTOOLS__: 'false',
          __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false'
        }
      }
    },
    worker: {
      format: 'es',
      plugins: () => [bundledPackagesPlugin('renderer-workers')]
    },
    build: {
      target: 'esnext',
      rollupOptions: {
        // one HTML entry per window
        input: Object.fromEntries(
          [
            'index',
            'miniWindow',
            'pdfPreviewWindow',
            'readingNoteWindow',
            'researchClawBubble',
            'screenshotOverlay'
          ].map((page) => [page, resolve(__dirname, `src/renderer/${page}.html`)])
        ),
        // A window's entry chunk runs that window's start-up code (init.ts, render). With Vite's default
        // (false) the bundler may move modules shared with other windows into an entry chunk and export them
        // from there; another window importing one of them would then start this window's app (packaged
        // Research Claw showed the main window). "strict" keeps entry chunks free of extra exports, so shared
        // modules get chunks of their own. windowEntryIsolationPlugin checks the result on every build.
        preserveEntrySignatures: 'strict',
        ...quietCommonjsWarnings
      }
    },
    esbuild: esbuildOptions()
  }
})
