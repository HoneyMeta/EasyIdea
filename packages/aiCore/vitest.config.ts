import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'

// The workspace never builds packages/ai-sdk-provider, so its package.json entry (dist/) does not exist.
// Tests load the provider from source instead.
const easyIdeaProviderSource = fileURLToPath(new URL('../ai-sdk-provider/src/index.ts', import.meta.url))

export default defineConfig({
  resolve: {
    alias: { '@easyidea/ai-sdk-provider': easyIdeaProviderSource }
  },
  test: {
    globals: true
  }
})
