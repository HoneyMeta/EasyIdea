import type { Model, SystemProviderId } from '@renderer/types'
import { EASYIDEA_PERSONAL_CONTEXT_LIMIT } from '@shared/config/modelContextLimits'

/** The model settings' value when no model is chosen. */
export const EMPTY_MODEL: Model = { id: '', name: '', provider: '', group: '' }

/** A model hosted by EasyIdea's own backend (personal or enterprise); they are grouped as "EasyIdea". */
const hosted = (provider: 'easyidea' | 'easyidea-enterprise', model: Omit<Model, 'provider' | 'group'>): Model => ({
  ...model,
  provider,
  group: 'EasyIdea'
})

const SEES_IMAGES: Model['capabilities'] = [{ type: 'vision', isUserSelected: true }]

export const easyideaExpertAgentModel = hosted('easyidea', {
  id: 'easyidea-expert-agent',
  name: '顶级模型组合 Agent',
  capabilities: SEES_IMAGES,
  maxContextTokens: EASYIDEA_PERSONAL_CONTEXT_LIMIT,
  supported_text_delta: true
})

const TOP_IMAGE_MODEL_ID = 'easyidea-top-image-model'

export const easyideaTopImageModel = hosted('easyidea', {
  id: TOP_IMAGE_MODEL_ID,
  name: '顶级生图模型',
  endpoint_type: 'image-generation',
  supported_endpoint_types: ['image-generation'],
  description: '用于 DataHub 科研图表生图与改图的 EasyIdea 托管模型。'
})

export function isEasyIdeaTopImageModel(model?: Pick<Model, 'id' | 'provider'> | null): boolean {
  return model?.provider === 'easyidea' && model.id === TOP_IMAGE_MODEL_ID
}

export const EASYIDEA_ENTERPRISE_EXPERT_AGENT_MODEL_ID = 'easyidea-enterprise-expert-agent'
export const EASYIDEA_ENTERPRISE_IMAGE_MODEL_ID = 'easyidea-enterprise-image-model'

export const easyideaEnterpriseExpertAgentModel = hosted('easyidea-enterprise', {
  id: EASYIDEA_ENTERPRISE_EXPERT_AGENT_MODEL_ID,
  name: 'EasyIdea 企业版顶级模型组合 Agent',
  capabilities: SEES_IMAGES,
  // 与个人版一致：受托管后端真实上下文窗口限制，超过会让上游返回空补全导致会话中断。
  maxContextTokens: EASYIDEA_PERSONAL_CONTEXT_LIMIT,
  contextWindow: EASYIDEA_PERSONAL_CONTEXT_LIMIT,
  supported_text_delta: true,
  description: '由 EasyIdea 企业版后端托管的顶级模型组合。'
})

export const easyideaEnterpriseImageModel = hosted('easyidea-enterprise', {
  id: EASYIDEA_ENTERPRISE_IMAGE_MODEL_ID,
  name: 'EasyIdea 企业版顶级生图模型',
  endpoint_type: 'image-generation',
  supported_endpoint_types: ['image-generation'],
  description: '由 EasyIdea 企业版后端托管的生图与改图模型。'
})

export function isEasyIdeaEnterpriseImageModel(model?: Pick<Model, 'id' | 'provider'> | null): boolean {
  return model?.provider === 'easyidea-enterprise' && model.id === EASYIDEA_ENTERPRISE_IMAGE_MODEL_ID
}

/** One model of a built-in list: its id (also its name), or [id, display name, other fields]. */
type Listed = string | [id: string, name: string, extra?: Partial<Model>]

/** A built-in model list from rows of [group, ...models], kept in the order the rows give. */
function catalog(provider: SystemProviderId, rows: [group: string, ...models: Listed[]][]): Model[] {
  return rows.flatMap(([group, ...models]) =>
    models.map((listed): Model => {
      const [id, name, extra] = typeof listed === 'string' ? [listed, listed, undefined] : listed
      return { id, name, provider, group, ...extra }
    })
  )
}

/**
 * The models a built-in provider starts with (users add and remove models afterwards). Providers
 * that list their models from the API, and local servers, start empty.
 */
export const SYSTEM_MODELS: Record<SystemProviderId | 'defaultModel', Model[]> = {
  defaultModel: [],
  easyidea: [easyideaExpertAgentModel],
  'easyidea-enterprise': [easyideaEnterpriseExpertAgentModel, easyideaEnterpriseImageModel],
  vertexai: [],
  sophnet: [],
  '302ai': catalog('302ai', [
    ['DeepSeek', 'deepseek-chat', 'deepseek-reasoner'],
    ['OpenAI', 'chatgpt-4o-latest', 'gpt-4.1', 'o3', 'o4-mini'],
    ['Qwen', 'qwen3-235b-a22b'],
    ['Gemini', 'gemini-2.5-flash-preview-05-20', 'gemini-2.5-pro-preview-06-05'],
    ['Anthropic', 'claude-sonnet-4-20250514', 'claude-opus-4-20250514'],
    ['Jina AI', 'jina-clip-v2', 'jina-reranker-m0']
  ]),
  ph8: catalog('ph8', [['DeepSeek', 'deepseek-v3-241226', 'deepseek-r1-250120']]),
  aihubmix: catalog('aihubmix', [
    [
      'OpenAI',
      'gpt-5',
      'gpt-5-mini',
      'gpt-5-nano',
      'gpt-5-chat-latest',
      'o3',
      'o4-mini',
      'gpt-4.1',
      'gpt-4o',
      'gpt-image-1'
    ],
    ['DeepSeek', 'DeepSeek-V3', 'DeepSeek-R1'],
    ['Claude', 'claude-sonnet-4-20250514'],
    ['Gemini', 'gemini-2.5-pro', 'gemini-2.5-flash-nothink', 'gemini-2.5-flash'],
    ['qwen', 'Qwen3-235B-A22B-Instruct-2507'],
    ['moonshot', 'kimi-k2-0711-preview'],
    ['llama', 'Llama-4-Scout-17B-16E-Instruct', 'Llama-4-Maverick-17B-128E-Instruct-FP8']
  ]),
  burncloud: catalog('burncloud', [
    [
      'Claude 4.5',
      ['claude-opus-4-5-20251101', 'Claude 4.5 Opus'],
      ['claude-sonnet-4-5-20250929', 'Claude 4.5 Sonnet'],
      ['claude-haiku-4-5-20251001', 'Claude 4.5 Haiku']
    ],
    ['GPT 5', ['gpt-5', 'GPT 5']],
    ['GPT 5.1', ['gpt-5.1', 'GPT 5.1']],
    [
      'Gemini 2.5',
      ['gemini-2.5-flash', 'Gemini 2.5 Flash'],
      ['gemini-2.5-flash-image', 'Gemini 2.5 Flash Image'],
      ['gemini-2.5-pro', 'Gemini 2.5 Pro']
    ],
    ['Gemini 3', ['gemini-3-pro-preview', 'Gemini 3 Pro Preview']],
    ['deepseek-ai', ['deepseek-reasoner', 'DeepSeek Reasoner'], ['deepseek-chat', 'DeepSeek Chat']]
  ]),
  ovms: [],
  ollama: [],
  lmstudio: [],
  silicon: catalog('silicon', [
    ['deepseek-ai', 'deepseek-ai/DeepSeek-V3.2'],
    ['Qwen', 'Qwen/Qwen3-8B'],
    ['BAAI', 'BAAI/bge-m3']
  ]),
  ppio: catalog('ppio', [
    ['deepseek', ['deepseek/deepseek-v3.2', 'DeepSeek V3.2']],
    ['minimaxai', ['minimax/minimax-m2', 'MiniMax M2']],
    [
      'qwen',
      ['qwen/qwen3-235b-a22b-instruct-2507', 'Qwen3-235b-a22b-instruct-2507'],
      ['qwen/qwen3-vl-235b-a22b-instruct', 'Qwen3-vl-235b-a22b-instruct'],
      ['qwen/qwen3-embedding-8b', 'Qwen3 Embedding 8B'],
      ['qwen/qwen3-reranker-8b', 'Qwen3 Reranker 8B']
    ]
  ]),
  alayanew: [],
  openai: catalog('openai', [
    ['GPT 5.1', ['gpt-5.1', ' GPT 5.1']],
    [
      'GPT 5',
      ['gpt-5', ' GPT 5'],
      ['gpt-5-mini', ' GPT 5 Mini'],
      ['gpt-5-nano', ' GPT 5 Nano'],
      ['gpt-5-pro', ' GPT 5 Pro'],
      ['gpt-5-chat', ' GPT 5 Chat']
    ],
    ['GPT Image', ['gpt-image-1', ' GPT Image 1']]
  ]),
  'azure-openai': catalog('azure-openai', [['GPT 4o', ['gpt-4o', ' GPT-4o'], ['gpt-4o-mini', ' GPT-4o-mini']]]),
  gemini: catalog('gemini', [
    [
      'Gemini 2.5',
      ['gemini-2.5-flash', 'Gemini 2.5 Flash'],
      ['gemini-2.5-pro', 'Gemini 2.5 Pro'],
      ['gemini-2.5-flash-image-preview', 'Gemini 2.5 Flash Image']
    ],
    [
      'Gemini 3',
      ['gemini-3-pro-image-preview', 'Gemini 3 Pro Image Preview'],
      ['gemini-3-pro-preview', 'Gemini 3 Pro Preview']
    ]
  ]),
  anthropic: catalog('anthropic', [
    ['Claude 4.6', ['claude-opus-4-6', 'Claude Opus 4.6']],
    [
      'Claude 4.5',
      ['claude-sonnet-4-5', 'Claude Sonnet 4.5'],
      ['claude-haiku-4-5', 'Claude Haiku 4.5'],
      ['claude-opus-4-5', 'Claude Opus 4.5']
    ]
  ]),
  deepseek: catalog('deepseek', [
    ['DeepSeek Chat', ['deepseek-chat', 'DeepSeek Chat']],
    ['DeepSeek Reasoner', ['deepseek-reasoner', 'DeepSeek Reasoner']]
  ]),
  together: catalog('together', [
    [
      'Llama-3.2',
      ['meta-llama/Llama-3.2-11B-Vision-Instruct-Turbo', 'Llama-3.2-11B-Vision'],
      ['meta-llama/Llama-3.2-90B-Vision-Instruct-Turbo', 'Llama-3.2-90B-Vision']
    ],
    ['Gemma', ['google/gemma-2-27b-it', 'gemma-2-27b-it'], ['google/gemma-2-9b-it', 'gemma-2-9b-it']]
  ]),
  ocoolai: catalog('ocoolai', [
    [
      'DeepSeek',
      'deepseek-chat',
      'deepseek-reasoner',
      'deepseek-ai/DeepSeek-R1',
      'HiSpeed/DeepSeek-R1',
      'ocoolAI/DeepSeek-R1',
      'Azure/DeepSeek-R1'
    ],
    ['OpenAI', 'gpt-4o', 'gpt-4o-all', 'gpt-4o-mini', 'gpt-4', 'o1-preview', 'o1-mini'],
    ['Anthropic', 'claude-3-5-sonnet-20240620', 'claude-3-5-haiku-20241022'],
    ['Gemini', 'gemini-pro', 'gemini-1.5-pro'],
    [
      'Llama-3.2',
      ['meta-llama/Llama-3.2-90B-Vision-Instruct-Turbo', 'Llama-3.2-90B-Vision-Instruct-Turbo'],
      ['meta-llama/Llama-3.2-11B-Vision-Instruct-Turbo', 'Llama-3.2-11B-Vision-Instruct-Turbo'],
      ['meta-llama/Llama-3.2-3B-Vision-Instruct-Turbo', 'Llama-3.2-3B-Vision-Instruct-Turbo']
    ],
    ['Gemma', ['google/gemma-2-27b-it', 'gemma-2-27b-it'], ['google/gemma-2-9b-it', 'gemma-2-9b-it']],
    ['Doubao', 'Doubao-embedding'],
    ['Embedding', 'text-embedding-3-large', 'text-embedding-3-small', 'text-embedding-v2']
  ]),
  github: catalog('github', [['OpenAI', ['gpt-4o', 'OpenAI GPT-4o']]]),
  copilot: catalog('copilot', [['OpenAI', ['gpt-4o-mini', 'OpenAI GPT-4o-mini']]]),
  yi: catalog('yi', [
    ['yi-lightning', ['yi-lightning', 'Yi Lightning', { owned_by: '01.ai' }]],
    ['yi-vision', ['yi-vision-v2', 'Yi Vision v2', { owned_by: '01.ai' }]]
  ]),
  zhipu: catalog('zhipu', [
    ['GLM-4.5', ['glm-4.5-flash', 'GLM-4.5-Flash']],
    ['GLM-4.6', ['glm-4.6', 'GLM-4.6']],
    [
      'GLM-4.6V',
      ['glm-4.6v', 'GLM-4.6V'],
      ['glm-4.6v-flash', 'GLM-4.6V-Flash'],
      ['glm-4.6v-flashx', 'GLM-4.6V-FlashX']
    ],
    ['GLM-4.7', ['glm-4.7', 'GLM-4.7']],
    ['GLM-4.5', ['glm-4.5', 'GLM-4.5'], ['glm-4.5-air', 'GLM-4.5-Air'], ['glm-4.5-airx', 'GLM-4.5-AirX']],
    ['GLM-4.5V', ['glm-4.5v', 'GLM-4.5V']],
    ['Embedding', ['embedding-3', 'Embedding-3']]
  ]),
  moonshot: catalog('moonshot', [
    [
      'moonshot-v1',
      [
        'moonshot-v1-auto',
        'moonshot-v1-auto',
        { owned_by: 'moonshot', capabilities: [{ type: 'text' }, { type: 'function_calling' }] }
      ]
    ],
    [
      'kimi-k2',
      [
        'kimi-k2-0711-preview',
        'kimi-k2-0711-preview',
        {
          owned_by: 'moonshot',
          capabilities: [{ type: 'text' }, { type: 'function_calling' }],
          pricing: { input_per_million_tokens: 0.6, output_per_million_tokens: 2.5, currencySymbol: 'USD' }
        }
      ]
    ]
  ]),
  baichuan: catalog('baichuan', [
    ['Baichuan4', 'Baichuan4'],
    ['Baichuan3', ['Baichuan3-Turbo', 'Baichuan3 Turbo'], ['Baichuan3-Turbo-128k', 'Baichuan3 Turbo 128k']],
    ['Baichuan4', ['Baichuan4-Turbo', 'Baichuan4 Turbo'], ['Baichuan4-Air', 'Baichuan4 Air']],
    ['Baichuan-M2', ['Baichuan-M2', 'Baichuan M2'], ['Baichuan-M2-Plus', 'Baichuan M2 Plus']],
    ['Baichuan-M3', ['Baichuan-M3', 'Baichuan M3'], ['Baichuan-M3-Plus', 'Baichuan M3 Plus']]
  ]),
  modelscope: catalog('modelscope', [
    ['Qwen', 'Qwen/Qwen2.5-72B-Instruct', 'Qwen/Qwen2.5-VL-72B-Instruct', 'Qwen/Qwen2.5-Coder-32B-Instruct'],
    ['deepseek-ai', 'deepseek-ai/DeepSeek-R1', 'deepseek-ai/DeepSeek-V3']
  ]),
  dashscope: catalog('dashscope', [
    ['qwen-vl', ['qwen-vl-plus', 'qwen-vl-plus', { owned_by: 'system' }]],
    ['qwen-coder', ['qwen-coder-plus', 'qwen-coder-plus', { owned_by: 'system' }]],
    ['qwen-flash', ['qwen-flash', 'qwen-flash', { owned_by: 'system' }]],
    ['qwen-plus', ['qwen-plus', 'qwen-plus', { owned_by: 'system' }]],
    ['qwen-max', ['qwen-max', 'qwen-max', { owned_by: 'system' }], ['qwen3-max', 'qwen3-max', { owned_by: 'system' }]],
    ['qwen-text-embedding', 'text-embedding-v4', 'text-embedding-v3', 'text-embedding-v2', 'text-embedding-v1'],
    ['qwen-rerank', 'qwen3-rerank']
  ]),
  stepfun: catalog('stepfun', [['Step 1', ['step-1-8k', 'Step 1 8K'], ['step-1-flash', 'Step 1 Flash']]]),
  doubao: catalog('doubao', [
    ['Doubao-Seed-1.8', ['doubao-seed-1-8-251228', 'Doubao-Seed-1.8']],
    ['Doubao-1.5-vision-pro', ['doubao-1-5-vision-pro-32k-250115', 'doubao-1.5-vision-pro']],
    [
      'Doubao-1.5-pro',
      ['doubao-1-5-pro-32k-250115', 'doubao-1.5-pro-32k'],
      ['doubao-1-5-pro-32k-character-250228', 'doubao-1.5-pro-32k-character'],
      ['doubao-1-5-pro-256k-250115', 'Doubao-1.5-pro-256k']
    ],
    [
      'DeepSeek',
      ['deepseek-r1-250120', 'DeepSeek-R1'],
      ['deepseek-r1-distill-qwen-32b-250120', 'DeepSeek-R1-Distill-Qwen-32B'],
      ['deepseek-r1-distill-qwen-7b-250120', 'DeepSeek-R1-Distill-Qwen-7B'],
      ['deepseek-v3-250324', 'DeepSeek-V3']
    ],
    [
      'Doubao-pro',
      ['doubao-pro-32k-241215', 'Doubao-pro-32k'],
      ['doubao-pro-32k-functioncall-241028', 'Doubao-pro-32k-functioncall-241028'],
      ['doubao-pro-32k-character-241215', 'Doubao-pro-32k-character-241215'],
      ['doubao-pro-256k-241115', 'Doubao-pro-256k']
    ],
    [
      'Doubao-lite',
      ['doubao-lite-4k-character-240828', 'Doubao-lite-4k-character-240828'],
      ['doubao-lite-32k-240828', 'Doubao-lite-32k'],
      ['doubao-lite-32k-character-241015', 'Doubao-lite-32k-character-241015'],
      ['doubao-lite-128k-240828', 'Doubao-lite-128k'],
      ['doubao-1-5-lite-32k-250115', 'Doubao-1.5-lite-32k']
    ],
    [
      'Doubao-embedding',
      ['doubao-embedding-large-text-240915', 'Doubao-embedding-large'],
      ['doubao-embedding-text-240715', 'Doubao-embedding'],
      ['doubao-embedding-vision-241215', 'Doubao-embedding-vision']
    ],
    ['Doubao-vision-lite-32k', ['doubao-vision-lite-32k-241015', 'Doubao-vision-lite-32k']]
  ]),
  minimax: catalog('minimax', [
    ['abab6', ['abab6.5s-chat', 'abab6.5s'], ['abab6.5g-chat', 'abab6.5g'], ['abab6.5t-chat', 'abab6.5t']],
    ['abab5', ['abab5.5s-chat', 'abab5.5s']],
    ['minimax-01', ['minimax-text-01', 'minimax-01']],
    [
      'minimax-m2',
      ['MiniMax-M2', 'MiniMax M2'],
      ['MiniMax-M2-Stable', 'MiniMax M2 Stable'],
      ['MiniMax-M2.1', 'MiniMax M2.1']
    ]
  ]),
  hyperbolic: catalog('hyperbolic', [
    [
      'Qwen2-VL',
      ['Qwen/Qwen2-VL-72B-Instruct', 'Qwen2-VL-72B-Instruct'],
      ['Qwen/Qwen2-VL-7B-Instruct', 'Qwen2-VL-7B-Instruct']
    ],
    ['Pixtral', ['mistralai/Pixtral-12B-2409', 'Pixtral-12B-2409']],
    ['Meta-Llama-3.1', ['meta-llama/Meta-Llama-3.1-405B', 'Meta-Llama-3.1-405B']]
  ]),
  grok: catalog('grok', [
    [
      'Grok',
      ['grok-4', 'Grok 4'],
      ['grok-3', 'Grok 3'],
      ['grok-3-fast', 'Grok 3 Fast'],
      ['grok-3-mini', 'Grok 3 Mini'],
      ['grok-3-mini-fast', 'Grok 3 Mini Fast']
    ]
  ]),
  mistral: catalog('mistral', [
    ['Pixtral', ['pixtral-12b-2409', 'Pixtral 12B [Free]'], ['pixtral-large-latest', 'Pixtral Large']],
    ['Mistral Mini', ['ministral-3b-latest', 'Mistral 3B [Free]'], ['ministral-8b-latest', 'Mistral 8B [Free]']],
    ['Mistral Code', ['codestral-latest', 'Mistral Codestral']],
    [
      'Mistral Chat',
      ['mistral-large-latest', 'Mistral Large'],
      ['mistral-small-latest', 'Mistral Small'],
      ['open-mistral-nemo', 'Mistral Nemo']
    ],
    ['Mistral Embed', ['mistral-embed', 'Mistral Embedding']]
  ]),
  jina: catalog('jina', [
    ['Jina Clip', 'jina-clip-v1', 'jina-clip-v2'],
    [
      'Jina Embeddings V2',
      'jina-embeddings-v2-base-en',
      'jina-embeddings-v2-base-es',
      'jina-embeddings-v2-base-de',
      'jina-embeddings-v2-base-zh',
      'jina-embeddings-v2-base-code'
    ],
    ['Jina Embeddings V3', 'jina-embeddings-v3']
  ]),
  fireworks: catalog('fireworks', [
    ['Gryphe', ['accounts/fireworks/models/mythomax-l2-13b', 'mythomax-l2-13b']],
    ['Llama3', ['accounts/fireworks/models/llama-v3-70b-instruct', 'Llama-3-70B-Instruct']]
  ]),
  hunyuan: catalog('hunyuan', [
    [
      'Hunyuan',
      'hunyuan-pro',
      'hunyuan-standard',
      'hunyuan-lite',
      'hunyuan-standard-256k',
      'hunyuan-vision',
      'hunyuan-code',
      'hunyuan-role',
      'hunyuan-turbo',
      'hunyuan-turbos-latest'
    ],
    ['Embedding', 'hunyuan-embedding']
  ]),
  nvidia: catalog('nvidia', [
    ['GLM', ['z-ai/glm5', 'GLM-5']],
    ['Qwen', ['qwen/qwen3.5-397b-a17b', 'Qwen3.5-397B-A17B']],
    ['Moonshot', ['moonshotai/kimi-k2.5', 'Kimi K2.5']],
    ['DeepSeek', ['deepseek-ai/deepseek-v3.2', 'DeepSeek V3.2']],
    ['StepFun', ['stepfun-ai/step-3.5-flash', 'Step 3.5 Flash']],
    ['GLM', ['z-ai/glm4.7', 'GLM-4.7']],
    ['MiniMax', ['minimaxai/minimax-m2.1', 'MiniMax M2.1'], ['minimaxai/minimax-m2.5', 'MiniMax M2.5']]
  ]),
  openrouter: catalog('openrouter', [
    [
      'google',
      ['google/gemini-2.5-flash-image-preview', 'Google: Gemini 2.5 Flash Image'],
      ['google/gemini-2.5-flash-preview', 'Google: Gemini 2.5 Flash Preview']
    ],
    ['qwen', ['qwen/qwen-2.5-7b-instruct:free', 'Qwen: Qwen-2.5-7B Instruct']],
    ['deepseek', ['deepseek/deepseek-chat', 'DeepSeek: V3']],
    ['mistralai', ['mistralai/mistral-7b-instruct:free', 'Mistral: Mistral 7B Instruct']]
  ]),
  groq: catalog('groq', [
    ['Llama3', ['llama3-8b-8192', 'LLaMA3 8B'], ['llama3-70b-8192', 'LLaMA3 70B']],
    ['Mistral', ['mistral-saba-24b', 'Mistral Saba 24B']],
    ['Gemma', ['gemma-9b-it', 'Gemma 9B']]
  ]),
  'baidu-cloud': catalog('baidu-cloud', [
    ['DeepSeek', ['deepseek-r1', 'DeepSeek R1'], ['deepseek-v3', 'DeepSeek V3']],
    [
      'ERNIE',
      ['ernie-4.0-8k-latest', 'ERNIE-4.0'],
      ['ernie-4.0-turbo-8k-latest', 'ERNIE 4.0 Trubo'],
      ['ernie-speed-8k', 'ERNIE Speed'],
      ['ernie-lite-8k', 'ERNIE Lite']
    ],
    ['Embedding', ['bge-large-zh', 'BGE Large ZH'], ['bge-large-en', 'BGE Large EN']]
  ]),
  dmxapi: catalog('dmxapi', [
    ['免费模型', 'Qwen/Qwen2.5-7B-Instruct', 'ERNIE-Speed-128K'],
    ['OpenAI', 'gpt-4o', 'gpt-4o-mini'],
    ['DeepSeek', 'DMXAPI-DeepSeek-R1', 'DMXAPI-DeepSeek-V3'],
    ['Claude', 'claude-3-5-sonnet-20241022'],
    ['Gemini', 'gemini-2.0-flash']
  ]),
  perplexity: catalog('perplexity', [
    ['Sonar', 'sonar-reasoning-pro', 'sonar-reasoning', 'sonar-pro', 'sonar', 'sonar-deep-research']
  ]),
  infini: catalog('infini', [
    ['DeepSeek', 'deepseek-r1', 'deepseek-r1-distill-qwen-32b', 'deepseek-v3'],
    [
      'Qwen',
      'qwen2.5-72b-instruct',
      'qwen2.5-32b-instruct',
      'qwen2.5-14b-instruct',
      'qwen2.5-7b-instruct',
      'qwen2-72b-instruct',
      'qwq-32b-preview',
      'qwen2.5-coder-32b-instruct'
    ],
    ['Llama', 'llama-3.3-70b-instruct'],
    ['BAAI', 'bge-m3'],
    ['Gemma', 'gemma-2-27b-it'],
    ['Jina', 'jina-embeddings-v2-base-zh', 'jina-embeddings-v2-base-code']
  ]),
  xirang: [],
  'tencent-cloud-ti': catalog('tencent-cloud-ti', [
    ['DeepSeek', ['deepseek-r1', 'DeepSeek R1'], ['deepseek-v3', 'DeepSeek V3']]
  ]),
  gpustack: [],
  voyageai: catalog('voyageai', [
    ['Voyage Embeddings V3', 'voyage-3-large', 'voyage-3', 'voyage-3-lite', 'voyage-code-3'],
    ['Voyage Embeddings V2', 'voyage-finance-3', 'voyage-law-2', 'voyage-code-2'],
    ['Voyage Rerank V2', 'rerank-2', 'rerank-2-lite']
  ]),
  qiniu: catalog('qiniu', [
    [
      'DeepSeek',
      ['deepseek-r1', 'DeepSeek R1'],
      ['deepseek-r1-search', 'DeepSeek R1 Search'],
      ['deepseek-r1-32b', 'DeepSeek R1 32B'],
      ['deepseek-v3', 'DeepSeek V3'],
      ['deepseek-v3-search', 'DeepSeek V3 Search'],
      ['deepseek-v3-tool', 'DeepSeek V3 Tool']
    ],
    ['Qwen', ['qwq-32b', 'QWQ 32B'], ['qwen2.5-72b-instruct', 'Qwen2.5 72B Instruct']]
  ]),
  tokenflux: catalog('tokenflux', [
    ['GPT-4.1', ['gpt-4.1', 'GPT-4.1'], ['gpt-4.1-mini', 'GPT-4.1 Mini']],
    ['Claude', ['claude-sonnet-4', 'Claude Sonnet 4'], ['claude-3-7-sonnet', 'Claude 3.7 Sonnet']],
    ['Gemini', ['gemini-2.5-pro', 'Gemini 2.5 Pro'], ['gemini-2.5-flash', 'Gemini 2.5 Flash']],
    ['DeepSeek', ['deepseek-r1', 'DeepSeek R1'], ['deepseek-v3', 'DeepSeek V3']],
    ['Qwen', ['qwen-max', 'Qwen Max'], ['qwen-plus', 'Qwen Plus']]
  ]),
  cephalon: catalog('cephalon', [
    ['DeepSeek', ['DeepSeek-R1', 'DeepSeek-R1满血版', { capabilities: [{ type: 'reasoning' }] }]]
  ]),
  lanyun: catalog('lanyun', [
    [
      'deepseek-ai',
      ['/maas/deepseek-ai/DeepSeek-R1-0528', 'deepseek-ai/DeepSeek-R1'],
      ['/maas/deepseek-ai/DeepSeek-V3-0324', 'deepseek-ai/DeepSeek-V3']
    ],
    [
      'Qwen',
      ['/maas/qwen/Qwen2.5-72B-Instruct', 'Qwen2.5-72B-Instruct'],
      ['/maas/qwen/Qwen3-235B-A22B', 'Qwen/Qwen3-235B']
    ],
    ['MiniMax', ['/maas/minimax/MiniMax-M1-80k', 'MiniMax-M1-80k']],
    ['google', ['/maas/google/Gemma3-27B', 'Gemma3-27B']]
  ]),
  'new-api': [],
  'aws-bedrock': [],
  poe: catalog('poe', [['poe', ['gpt-4o', 'GPT-4o']]]),
  aionly: catalog('aionly', [
    [
      'Anthropic',
      ['claude-opus-4-5-20251101', 'Claude Opus 4.5'],
      ['claude-haiku-4-5-20251001', 'Claude Haiku 4.5'],
      ['claude-sonnet-4-5-20250929', 'Claude Sonnet 4.5']
    ],
    ['OpenAI', ['gpt-5.1', 'GPT-5.1'], ['gpt-5.1-chat', 'GPT-5.1 Chat'], ['gpt-5-pro', 'GPT 5 Pro']],
    [
      'Google',
      ['gemini-3-pro-preview', 'Gemini 3 Pro Preview'],
      ['gemini-2.5-pro', 'Gemini 2.5 Pro'],
      ['gemini-2.5-flash', 'Gemini 2.5 Flash']
    ]
  ]),
  longcat: catalog('longcat', [
    ['LongCat', ['LongCat-Flash-Chat', 'LongCat Flash Chat'], ['LongCat-Flash-Thinking', 'LongCat Flash Thinking']]
  ]),
  huggingface: [],
  gateway: [],
  cerebras: catalog('cerebras', [
    ['openai', ['gpt-oss-120b', 'GPT oss 120B']],
    ['zai', ['zai-glm-4.6', 'GLM 4.6']],
    ['qwen', ['qwen-3-235b-a22b-instruct-2507', 'Qwen 3 235B A22B Instruct']]
  ]),
  mimo: catalog('mimo', [['Mimo', ['mimo-v2-flash', 'Mimo V2 Flash']]])
}
