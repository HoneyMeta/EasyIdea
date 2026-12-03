import { defineConfig } from 'tsdown'

// One bundle (ESM, CommonJS and types) per entry of package.json "exports".
export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'provider/index': 'src/core/providers/index.ts'
  },
  format: ['esm', 'cjs'],
  dts: true,
  clean: true
})
