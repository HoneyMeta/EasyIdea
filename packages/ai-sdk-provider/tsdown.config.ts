import { defineConfig } from 'tsdown'

// The single "." export of package.json, as ESM, CommonJS and types.
export default defineConfig({
  entry: { index: 'src/index.ts' },
  format: ['esm', 'cjs'],
  dts: true,
  clean: true
})
