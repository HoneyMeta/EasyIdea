# @easyidea/ai-core

The layer between EasyIdea's renderer and the [Vercel AI SDK](https://ai-sdk.dev/): it creates the providers
EasyIdea supports and makes `streamText`, `generateText` and `generateImage` calls with their models.

## Entry points

| Import | What it gives |
|---|---|
| `@easyidea/ai-core` | `createExecutor` |
| `@easyidea/ai-core/provider` | provider ids, `registerMultipleProviderConfigs`, `createProvider`, `ProviderConfigFactory`, `formatPrivateKey` |

## Making a call

```ts
import { createExecutor } from '@easyidea/ai-core'
import { createProvider } from '@easyidea/ai-core/provider'

const provider = await createProvider('openai', { apiKey })
const executor = createExecutor('openai', { apiKey })
const result = await executor.streamText({ model: provider.languageModel('gpt-4.1'), prompt: 'Hello' })
```

The call needs a model object; a model given only by its name is rejected.

## Providers

The base ids (`openai`, `openai-chat`, `openai-compatible`, `anthropic`, `google`, `xai`, `azure`,
`azure-responses`, `deepseek`, `openrouter`, `easyidea`, `easyidea-chat`) can be created directly. Other
providers are registered first, with a creator function or a lazy `import` plus `creatorFunctionName`, and can
have aliases.

## Tests

`pnpm vitest run --project aiCore` from the repository root.
