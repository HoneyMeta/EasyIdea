/**
 * ESLint runs after oxlint in `pnpm lint` and only checks what oxlint does not: import order, unused
 * imports, zod imports, the React and hooks rules, the logger rule and the i18n rule below. The oxlint
 * presets near the end switch off every rule oxlint already covers (see .oxlintrc.json).
 */
import electronToolkitTs from '@electron-toolkit/eslint-config-ts'
import js from '@eslint/js'
import eslintReact from '@eslint-react/eslint-plugin'
import { defineConfig } from 'eslint/config'
import importZod from 'eslint-plugin-import-zod'
import oxlint from 'eslint-plugin-oxlint'
import reactHooks from 'eslint-plugin-react-hooks'
import simpleImportSort from 'eslint-plugin-simple-import-sort'
import unusedImports from 'eslint-plugin-unused-imports'

/** Rules this project sets on top of the presets. */
const projectRules = {
  plugins: { 'simple-import-sort': simpleImportSort, 'unused-imports': unusedImports, 'import-zod': importZod },
  rules: {
    'simple-import-sort/imports': 'error',
    'simple-import-sort/exports': 'error',
    'unused-imports/no-unused-imports': 'error',
    'import-zod/prefer-zod-namespace': 'error',
    '@eslint-react/no-prop-types': 'error',
    '@typescript-eslint/no-unused-vars': ['error', { caughtErrors: 'none' }],
    // Switched off: either too noisy for this code base or not wanted.
    ...Object.fromEntries(
      [
        '@typescript-eslint/explicit-function-return-type',
        '@typescript-eslint/no-explicit-any',
        '@typescript-eslint/no-non-null-asserted-optional-chain',
        '@typescript-eslint/no-require-imports',
        '@typescript-eslint/no-unused-expressions',
        '@typescript-eslint/no-empty-object-type',
        '@eslint-react/hooks-extra/no-direct-set-state-in-use-effect',
        '@eslint-react/hooks-extra/prefer-use-state-lazy-initialization',
        '@eslint-react/hooks-extra/no-unnecessary-use-prefix',
        '@eslint-react/web-api/no-leaked-event-listener',
        '@eslint-react/web-api/no-leaked-timeout',
        '@eslint-react/dom/no-dangerously-set-innerhtml',
        '@eslint-react/no-unknown-property',
        '@eslint-react/no-nested-component-definitions',
        '@eslint-react/no-array-index-key',
        '@eslint-react/no-unstable-default-props',
        '@eslint-react/no-unstable-context-value',
        '@eslint-react/no-children-to-array'
      ].map((rule) => [rule, 'off'])
    ),
    // Also off: their autofixes migrate code to React 19 APIs (useContext -> use, <Context.Provider> ->
    // <Context>, forwardRef -> a ref prop), which `pnpm lint --fix` must not do as a side effect; the
    // useContext one also drops the `use` import when the unused-imports fix runs in the same pass.
    ...Object.fromEntries(
      ['@eslint-react/no-use-context', '@eslint-react/no-context-provider', '@eslint-react/no-forward-ref'].map(
        (rule) => [rule, 'off']
      )
    )
  }
}

/**
 * Never linted: build output, vendored code and the test setup. third_party/ is vendored unmodified (its
 * licences are in the folder), and resources/builtin-skills/ holds the skills' own scripts and templates
 * (algorithmic-art's generator template, for one, uses p5.js globals).
 */
const notLinted = {
  ignores: [
    'node_modules/**',
    'build/**',
    'dist/**',
    'out/**',
    'local/**',
    'tests/**',
    '.yarn/**',
    '.gitignore',
    '.conductor/**',
    'src/main/integration/easyidea/index.js',
    'src/renderer/src/ui/**',
    'src/renderer/public/drawio/**',
    'packages/**/dist',
    'third_party/**',
    'resources/builtin-skills/**'
  ]
}

/** App code logs through LoggerService, not console (a warning locally, an error in CI). */
const useTheLogger = {
  files: ['src/**/*.{ts,tsx,js,jsx}'],
  ignores: ['src/**/__tests__/**', 'src/**/__mocks__/**', 'src/**/*.test.*', 'src/preload/**'],
  rules: {
    'no-restricted-syntax': [
      process.env.CI ? 'error' : 'warn',
      {
        selector: 'CallExpression[callee.object.name="console"]',
        message:
          '❗EasyIdea uses unified LoggerService: 📖 docs/en/guides/logging.md\n❗EasyIdea 使用统一的日志服务：📖 docs/zh/guides/logging.md\n\n'
      }
    ]
  }
}

const TEMPLATE_IN_T = '⚠️不建议在 t() 函数中使用模板字符串，这样会导致渲染结果不可预料'

/** `t(`...`)` cannot be extracted or checked against the locale files: translation keys must be plain strings. */
const noTemplateInT = {
  meta: {
    type: 'problem',
    docs: { description: TEMPLATE_IN_T, recommended: true },
    messages: { noTemplateInT: TEMPLATE_IN_T }
  },
  create(context) {
    const isT = (callee) =>
      (callee.type === 'Identifier' && callee.name === 't') ||
      (callee.type === 'MemberExpression' && callee.property.type === 'Identifier' && callee.property.name === 't')
    return {
      CallExpression(node) {
        const [key] = node.arguments
        if (isT(node.callee) && key?.type === 'TemplateLiteral') context.report({ node: key, messageId: 'noTemplateInT' })
      }
    }
  }
}

const i18nRules = {
  files: ['**/*.{ts,tsx,js,jsx}'],
  languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
  plugins: { i18n: { rules: { 'no-template-in-t': noTemplateInT } } },
  rules: { 'i18n/no-template-in-t': 'warn' }
}

export default defineConfig([
  js.configs.recommended,
  electronToolkitTs.configs.recommended,
  eslintReact.configs['recommended-typescript'],
  reactHooks.configs['recommended-latest'],
  projectRules,
  notLinted,
  ...oxlint.configs['flat/eslint'],
  ...oxlint.configs['flat/typescript'],
  ...oxlint.configs['flat/unicorn'],
  useTheLogger,
  i18nRules
])
