# @easyidea/ai-sdk-provider

A [Vercel AI SDK](https://ai-sdk.dev/) provider for the models EasyIdea hosts. One API key reaches all of them;
the EasyIdea server offers OpenAI-style, Anthropic-style and Gemini-style endpoints, and the provider builds
each model with the matching AI SDK model class.

```ts
import { createEasyIdea } from '@easyidea/ai-sdk-provider'
import { generateText } from 'ai'

const easyIdea = createEasyIdea({ apiKey: process.env.EASYIDEA_API_KEY })

const { text } = await generateText({ model: easyIdea('anthropic/claude-sonnet-4'), prompt: 'Hello' })
```

## Which API a language model uses

`languageModel(id)` (also `easyIdea(id)`) decides by the `endpointType` setting when it is given:
`anthropic` (Messages API), `gemini` (Gemini API), `openai` (Chat Completions), anything else the Responses
API. Without an endpoint type it decides by the model id: `anthropic/...` and `google/...` (any case) go to
Anthropic and Gemini, every other id to the Responses API.

Other models: `chat` (Chat Completions), `responses`, `completion`, `embedding` / `textEmbedding` /
`textEmbeddingModel`, `image` / `imageModel`, `transcription` / `transcriptionModel`, `speech` / `speechModel`.

## Settings

| Setting | Default |
|---|---|
| `apiKey` | the `EASYIDEA_API_KEY` environment variable, read for each request |
| `baseURL` | `https://officialsite.honeymeta.com/v1` |
| `anthropicBaseURL` | `https://officialsite.honeymeta.com/v1` |
| `geminiBaseURL` | `https://officialsite.honeymeta.com/v1beta/models` |
| `headers` | none; an object, or a function called for each request |
| `fetch` | the global `fetch` |
| `endpointType` | none (decide by model id) |

The key goes in `Authorization: Bearer <key>`, and also in `x-api-key` (Anthropic) and `x-goog-api-key`
(Gemini). `src/__tests__/requests.test.ts` records the exact requests for every model kind.
