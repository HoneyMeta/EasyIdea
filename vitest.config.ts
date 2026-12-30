/**
 * Vitest projects: `main` and `renderer` reuse the electron-vite plugins and aliases of their process;
 * `scripts`, `aiCore`, `ai-sdk-provider`, `shared` and `code-intelligence` cover the build scripts and packages.
 * Run one with `pnpm vitest run --project <name>`.
 */
import { defineConfig } from 'vitest/config'

import electronViteConfig from './electron.vite.config'

type ProcessConfig = { plugins: any[]; resolve: { alias: Record<string, string> } }

// The recordings hold local times. Workers take over the time zone set here; setting it inside a test does nothing.
process.env.TZ = 'Asia/Shanghai'
// Outside Electron, require('electron') gives the path of the binary and fails when none was downloaded. No test starts it.
process.env.ELECTRON_OVERRIDE_DIST_PATH ??= 'no-electron-in-tests'

const processes = electronViteConfig as unknown as { main: ProcessConfig; renderer: ProcessConfig }

/** `*.test.ts(x)` / `*.spec.ts(x)` files under a folder, including its __tests__ folders. */
const testsUnder = (dir: string) => [
  `${dir}/**/*.{test,spec}.{ts,tsx}`,
  `${dir}/**/__tests__/**/*.{test,spec}.{ts,tsx}`
]

export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        plugins: processes.main.plugins,
        resolve: { alias: processes.main.resolve.alias },
        test: {
          name: 'main',
          environment: 'node',
          setupFiles: ['tests/main.setup.ts'],
          // the preload bridge runs in Node too, so its tests live with the main process ones
          include: [...testsUnder('src/main'), ...testsUnder('src/preload')]
        }
      },
      {
        extends: true,
        // Tailwind's plugin only matters for CSS, which the tests do not load.
        plugins: processes.renderer.plugins.filter((plugin) => plugin.name !== 'tailwindcss'),
        resolve: { alias: processes.renderer.resolve.alias },
        test: {
          name: 'renderer',
          environment: 'jsdom',
          setupFiles: ['@vitest/web-worker', 'tests/renderer.setup.ts'],
          include: testsUnder('src/renderer')
        }
      },
      { extends: true, test: { name: 'scripts', environment: 'node', include: testsUnder('scripts') } },
      {
        extends: 'packages/aiCore/vitest.config.ts',
        test: { name: 'aiCore', environment: 'node', include: testsUnder('packages/aiCore') }
      },
      {
        extends: true,
        test: { name: 'ai-sdk-provider', environment: 'node', include: testsUnder('packages/ai-sdk-provider') }
      },
      { extends: true, test: { name: 'shared', environment: 'node', include: testsUnder('packages/shared') } },
      {
        extends: true,
        resolve: {
          alias: {
            '@shared': './packages/shared',
            '@easyidea/code-intelligence': './packages/code-intelligence/src/index.ts'
          }
        },
        test: { name: 'code-intelligence', environment: 'node', include: testsUnder('packages/code-intelligence') }
      }
    ],
    // shared by all projects
    globals: true,
    setupFiles: [],
    testTimeout: 20000,
    pool: 'threads',
    poolOptions: { threads: { singleThread: false } },
    exclude: ['**/node_modules/**', '**/dist/**', '**/out/**', '**/build/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'lcov', 'text-summary'],
      exclude: [
        ...['**/node_modules/**', '**/dist/**', '**/out/**', '**/build/**', '**/coverage/**', '**/tests/**'],
        ...['**/.yarn/**', '**/.cursor/**', '**/.vscode/**', '**/.github/**', '**/.husky/**'],
        ...['**/*.d.ts', '**/types/**', '**/__tests__/**', '**/*.{test,spec}.{ts,tsx}', '**/*.config.{js,ts}']
      ]
    }
  }
})
