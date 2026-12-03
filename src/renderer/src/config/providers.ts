import appLogoImage from '@renderer/assets/images/logo.png'
import model360Image from '@renderer/assets/images/models/360.png'
import modelHunyuanImage from '@renderer/assets/images/models/hunyuan.png'
import modelMicrosoftImage from '@renderer/assets/images/models/microsoft.png'
import provider302aiImage from '@renderer/assets/images/providers/302ai.webp'
import providerAihubmixImage from '@renderer/assets/images/providers/aihubmix.webp'
import providerAiOnlyImage from '@renderer/assets/images/providers/aiOnly.webp'
import providerAlayanewImage from '@renderer/assets/images/providers/alayanew.webp'
import providerAnthropicImage from '@renderer/assets/images/providers/anthropic.png'
import providerAwsBedrockImage from '@renderer/assets/images/providers/aws-bedrock.webp'
import providerBaichuanImage from '@renderer/assets/images/providers/baichuan.png'
import providerBaiduCloudImage from '@renderer/assets/images/providers/baidu-cloud.svg'
import providerBailianImage from '@renderer/assets/images/providers/bailian.png'
import providerBurncloudImage from '@renderer/assets/images/providers/burncloud.png'
import providerCephalonImage from '@renderer/assets/images/providers/cephalon.jpeg'
import providerCerebrasImage from '@renderer/assets/images/providers/cerebras.webp'
import providerDeepseekImage from '@renderer/assets/images/providers/deepseek.png'
import providerDMXAPIImage from '@renderer/assets/images/providers/DMXAPI.png'
import providerFireworksImage from '@renderer/assets/images/providers/fireworks.png'
import providerGiteeAiImage from '@renderer/assets/images/providers/gitee-ai.png'
import providerGithubImage from '@renderer/assets/images/providers/github.png'
import providerGoogleImage from '@renderer/assets/images/providers/google.png'
import providerGpustackImage from '@renderer/assets/images/providers/gpustack.svg'
import providerGrokImage from '@renderer/assets/images/providers/grok.png'
import providerGroqImage from '@renderer/assets/images/providers/groq.png'
import providerHuggingfaceImage from '@renderer/assets/images/providers/huggingface.webp'
import providerHyperbolicImage from '@renderer/assets/images/providers/hyperbolic.png'
import providerInfiniImage from '@renderer/assets/images/providers/infini.png'
import providerIntelImage from '@renderer/assets/images/providers/intel.png'
import providerJinaImage from '@renderer/assets/images/providers/jina.png'
import providerLanyunImage from '@renderer/assets/images/providers/lanyun.png'
import providerLmstudioImage from '@renderer/assets/images/providers/lmstudio.png'
import providerLongcatImage from '@renderer/assets/images/providers/longcat.png'
import providerMimoImage from '@renderer/assets/images/providers/mimo.svg'
import providerMinimaxImage from '@renderer/assets/images/providers/minimax.png'
import providerMistralImage from '@renderer/assets/images/providers/mistral.png'
import providerModelscopeImage from '@renderer/assets/images/providers/modelscope.png'
import providerMoonshotImage from '@renderer/assets/images/providers/moonshot.webp'
import providerNewapiImage from '@renderer/assets/images/providers/newapi.png'
import providerNvidiaImage from '@renderer/assets/images/providers/nvidia.png'
import providerO3Image from '@renderer/assets/images/providers/o3.png'
import providerOcoolaiImage from '@renderer/assets/images/providers/ocoolai.png'
import providerOllamaImage from '@renderer/assets/images/providers/ollama.png'
import providerOpenaiImage from '@renderer/assets/images/providers/openai.png'
import providerOpenrouterImage from '@renderer/assets/images/providers/openrouter.png'
import providerPerplexityImage from '@renderer/assets/images/providers/perplexity.png'
import providerPh8Image from '@renderer/assets/images/providers/ph8.png'
import providerPpioImage from '@renderer/assets/images/providers/ppio.png'
import providerQiniuImage from '@renderer/assets/images/providers/qiniu.webp'
import providerSiliconImage from '@renderer/assets/images/providers/silicon.png'
import providerSophnetImage from '@renderer/assets/images/providers/sophnet.svg'
import providerStepImage from '@renderer/assets/images/providers/step.png'
import providerTencentCloudTiImage from '@renderer/assets/images/providers/tencent-cloud-ti.png'
import providerTogetherImage from '@renderer/assets/images/providers/together.png'
import providerTokenfluxImage from '@renderer/assets/images/providers/tokenflux.png'
import providerVercelImage from '@renderer/assets/images/providers/vercel.svg'
import providerVertexaiImage from '@renderer/assets/images/providers/vertexai.svg'
import providerVolcengineImage from '@renderer/assets/images/providers/volcengine.png'
import providerVoyageaiImage from '@renderer/assets/images/providers/voyageai.png'
import providerXirangImage from '@renderer/assets/images/providers/xirang.png'
import providerZeroOneImage from '@renderer/assets/images/providers/zero-one.png'
import providerZhipuImage from '@renderer/assets/images/providers/zhipu.png'
import type { ProviderType, SystemProvider, SystemProviderId } from '@renderer/types'
import { OpenAIServiceTiers } from '@renderer/types'

import { API_BASE_URL } from './api'
import { TOKENFLUX_HOST } from './constant'
import { SYSTEM_MODELS } from './models'

/** EasyIdea's own provider (personal accounts); signed-in users reach their models through it. */
export const EASYIDEA_PROVIDER: SystemProvider = {
  id: 'easyidea',
  name: 'EasyIdea',
  easyideaMode: 'personal',
  type: 'openai',
  apiKey: '',
  apiHost: `${API_BASE_URL}/api/easyidea`,
  anthropicApiHost: `${API_BASE_URL}/api/easyidea`,
  models: SYSTEM_MODELS.easyidea,
  isSystem: true,
  enabled: true
}

/** The enterprise backend's provider; it is switched on and filled when an enterprise account signs in. */
export const EASYIDEA_ENTERPRISE_PROVIDER: SystemProvider = {
  id: 'easyidea-enterprise',
  name: 'EasyIdea Enterprise',
  easyideaMode: 'enterprise',
  type: 'openai',
  apiKey: '',
  apiHost: `${API_BASE_URL}/api/enterprise`,
  models: [],
  isSystem: true,
  enabled: false
}

/** [id, display name, API type, default API host, host of its Anthropic-compatible API] */
type BuiltIn = [id: SystemProviderId, name: string, type: ProviderType, apiHost: string, anthropicApiHost?: string]

/**
 * The built-in providers in the order the provider settings show them: services with a free tier
 * first, then providers based in China, then the rest. All start switched off except EasyIdea.
 */
const BUILT_IN: BuiltIn[] = [
  ['nvidia', 'nvidia', 'openai', 'https://integrate.api.nvidia.com'],
  ['groq', 'Groq', 'openai', 'https://api.groq.com/openai'],
  ['gemini', 'Gemini', 'gemini', 'https://generativelanguage.googleapis.com'],
  ['github', 'Github Models', 'openai', 'https://models.github.ai/inference'],
  ['cerebras', 'Cerebras AI', 'openai', 'https://api.cerebras.ai/v1'],
  ['silicon', 'Silicon', 'openai', 'https://api.siliconflow.cn', 'https://api.siliconflow.cn'],
  ['openrouter', 'OpenRouter', 'openai', 'https://openrouter.ai/api/v1/'],
  ['fireworks', 'Fireworks', 'openai', 'https://api.fireworks.ai/inference'],
  ['together', 'Together', 'openai', 'https://api.together.xyz'],
  ['hyperbolic', 'Hyperbolic', 'openai', 'https://api.hyperbolic.xyz'],
  ['deepseek', 'deepseek', 'openai', 'https://api.deepseek.com', 'https://api.deepseek.com/anthropic'],
  ['zhipu', 'ZhiPu', 'openai', 'https://open.bigmodel.cn/api/paas/v4/', 'https://open.bigmodel.cn/api/anthropic'],
  [
    'dashscope',
    'Bailian',
    'openai',
    'https://dashscope.aliyuncs.com/compatible-mode/v1/',
    'https://dashscope.aliyuncs.com/apps/anthropic'
  ],
  ['doubao', 'doubao', 'openai', 'https://ark.cn-beijing.volces.com/api/v3/'],
  ['moonshot', 'Kimi', 'openai', 'https://api.moonshot.cn', 'https://api.moonshot.cn/anthropic'],
  ['baichuan', 'BAICHUAN AI', 'openai', 'https://api.baichuan-ai.com'],
  ['stepfun', 'StepFun', 'openai', 'https://api.stepfun.com'],
  ['minimax', 'MiniMax', 'openai', 'https://api.minimaxi.com/v1', 'https://api.minimaxi.com/anthropic'],
  ['yi', 'Yi', 'openai', 'https://api.lingyiwanwu.com'],
  ['hunyuan', 'hunyuan', 'openai', 'https://api.hunyuan.cloud.tencent.com'],
  ['infini', 'Infini', 'openai', 'https://cloud.infini-ai.com/maas'],
  [
    'modelscope',
    'ModelScope',
    'openai',
    'https://api-inference.modelscope.cn/v1/',
    'https://api-inference.modelscope.cn'
  ],
  ['xirang', 'Xirang', 'openai', 'https://wishub-x1.ctyun.cn'],
  ['baidu-cloud', 'Baidu Cloud', 'openai', 'https://qianfan.baidubce.com/v2/'],
  ['tencent-cloud-ti', 'Tencent Cloud TI', 'openai', 'https://api.lkeap.cloud.tencent.com'],
  ['qiniu', 'Qiniu', 'openai', 'https://api.qnaigc.com', 'https://api.qnaigc.com'],
  ['mimo', 'Xiaomi MiMo', 'openai', 'https://api.xiaomimimo.com', 'https://api.xiaomimimo.com/anthropic'],
  ['easyidea', 'EasyIdea', 'openai', `${API_BASE_URL}/api/easyidea`, `${API_BASE_URL}/api/easyidea`],
  [
    'easyidea-enterprise',
    'EasyIdea Enterprise',
    'openai',
    `${API_BASE_URL}/api/enterprise`,
    `${API_BASE_URL}/api/enterprise`
  ],
  ['aihubmix', 'AiHubMix', 'openai', 'https://aihubmix.com', 'https://aihubmix.com'],
  ['ovms', 'OpenVINO Model Server', 'openai', 'http://localhost:8000/v3/'],
  ['ocoolai', 'ocoolAI', 'openai', 'https://api.ocoolai.com'],
  ['alayanew', 'AlayaNew', 'openai', 'https://deepseek.alayanew.com'],
  ['dmxapi', 'DMXAPI', 'openai', 'https://www.dmxapi.cn', 'https://www.dmxapi.cn'],
  ['aionly', 'AIOnly', 'openai', 'https://api.aiionly.com'],
  ['burncloud', 'BurnCloud', 'openai', 'https://ai.burncloud.com'],
  ['tokenflux', 'TokenFlux', 'openai', 'https://api.tokenflux.ai/openai/v1', 'https://api.tokenflux.ai/anthropic'],
  ['302ai', '302.AI', 'openai', 'https://api.302.ai', 'https://api.302.ai'],
  ['cephalon', 'Cephalon', 'openai', 'https://cephalon.cloud/user-center/v1/model'],
  ['lanyun', 'LANYUN', 'openai', 'https://maas-api.lanyun.net'],
  ['ph8', 'PH8', 'openai', 'https://ph8.co'],
  ['sophnet', 'SophNet', 'openai', 'https://www.sophnet.com/api/open-apis/v1'],
  ['ppio', 'PPIO', 'openai', 'https://api.ppinfra.com/v3/openai/'],
  ['ollama', 'Ollama', 'ollama', 'http://localhost:11434'],
  ['new-api', 'New API', 'new-api', 'http://localhost:3000', 'http://localhost:3000'],
  ['lmstudio', 'LM Studio', 'openai', 'http://localhost:1234'],
  ['anthropic', 'Claude', 'anthropic', 'https://api.anthropic.com'],
  ['openai', 'OpenAI', 'openai-response', 'https://api.openai.com'],
  ['azure-openai', 'Azure OpenAI', 'azure-openai', ''],
  ['vertexai', 'VertexAI', 'vertexai', ''],
  ['copilot', 'Github Copilot', 'openai', 'https://api.githubcopilot.com/'],
  ['grok', 'Grok', 'openai', 'https://api.x.ai'],
  ['mistral', 'Mistral', 'openai', 'https://api.mistral.ai'],
  ['jina', 'Jina', 'openai', 'https://api.jina.ai'],
  ['perplexity', 'Perplexity', 'openai', 'https://api.perplexity.ai/'],
  ['gpustack', 'GPUStack', 'openai', ''],
  ['voyageai', 'VoyageAI', 'openai', 'https://api.voyageai.com'],
  ['aws-bedrock', 'AWS Bedrock', 'aws-bedrock', ''],
  ['poe', 'Poe', 'openai', 'https://api.poe.com/v1/'],
  ['longcat', 'LongCat', 'openai', 'https://api.longcat.chat/openai', 'https://api.longcat.chat/anthropic'],
  ['huggingface', 'Hugging Face', 'openai-response', 'https://router.huggingface.co/v1/'],
  ['gateway', 'Vercel AI Gateway', 'gateway', 'https://ai-gateway.vercel.sh/v1/ai']
]

/** Fields some built-in providers have on top of the common ones. */
const BUILT_IN_EXTRAS: Partial<Record<SystemProviderId, Partial<SystemProvider>>> = {
  gemini: { isVertex: false },
  easyidea: { enabled: true, easyideaMode: 'personal' },
  'easyidea-enterprise': { easyideaMode: 'enterprise' },
  openai: { serviceTier: OpenAIServiceTiers.auto },
  'azure-openai': { apiVersion: '' },
  vertexai: { isVertex: true },
  copilot: { isAuthed: false }
}

export const SYSTEM_PROVIDERS: SystemProvider[] = BUILT_IN.map(([id, name, type, apiHost, anthropicApiHost]) => ({
  id,
  name,
  type,
  apiKey: '',
  apiHost,
  ...(anthropicApiHost === undefined ? {} : { anthropicApiHost }),
  models: SYSTEM_MODELS[id],
  isSystem: true,
  enabled: false,
  ...BUILT_IN_EXTRAS[id]
}))

/** Logo of each built-in provider ('poe' is drawn by an icon component instead of an image). */
const PROVIDER_LOGOS: Record<string, string> = {
  easyidea: appLogoImage,
  'easyidea-enterprise': appLogoImage,
  ph8: providerPh8Image,
  '302ai': provider302aiImage,
  openai: providerOpenaiImage,
  silicon: providerSiliconImage,
  deepseek: providerDeepseekImage,
  'gitee-ai': providerGiteeAiImage,
  yi: providerZeroOneImage,
  groq: providerGroqImage,
  zhipu: providerZhipuImage,
  ovms: providerIntelImage,
  ollama: providerOllamaImage,
  lmstudio: providerLmstudioImage,
  moonshot: providerMoonshotImage,
  openrouter: providerOpenrouterImage,
  baichuan: providerBaichuanImage,
  dashscope: providerBailianImage,
  modelscope: providerModelscopeImage,
  xirang: providerXirangImage,
  anthropic: providerAnthropicImage,
  aihubmix: providerAihubmixImage,
  burncloud: providerBurncloudImage,
  gemini: providerGoogleImage,
  stepfun: providerStepImage,
  doubao: providerVolcengineImage,
  minimax: providerMinimaxImage,
  github: providerGithubImage,
  copilot: providerGithubImage,
  ocoolai: providerOcoolaiImage,
  together: providerTogetherImage,
  fireworks: providerFireworksImage,
  zhinao: model360Image,
  nvidia: providerNvidiaImage,
  'azure-openai': modelMicrosoftImage,
  hunyuan: modelHunyuanImage,
  grok: providerGrokImage,
  hyperbolic: providerHyperbolicImage,
  mistral: providerMistralImage,
  jina: providerJinaImage,
  ppio: providerPpioImage,
  'baidu-cloud': providerBaiduCloudImage,
  dmxapi: providerDMXAPIImage,
  perplexity: providerPerplexityImage,
  infini: providerInfiniImage,
  o3: providerO3Image,
  'tencent-cloud-ti': providerTencentCloudTiImage,
  gpustack: providerGpustackImage,
  alayanew: providerAlayanewImage,
  voyageai: providerVoyageaiImage,
  qiniu: providerQiniuImage,
  tokenflux: providerTokenfluxImage,
  cephalon: providerCephalonImage,
  lanyun: providerLanyunImage,
  vertexai: providerVertexaiImage,
  'new-api': providerNewapiImage,
  'aws-bedrock': providerAwsBedrockImage,
  poe: 'poe',
  aionly: providerAiOnlyImage,
  longcat: providerLongcatImage,
  huggingface: providerHuggingfaceImage,
  sophnet: providerSophnetImage,
  gateway: providerVercelImage,
  cerebras: providerCerebrasImage,
  mimo: providerMimoImage
}

export function getProviderLogo(providerId: string): string | undefined {
  return Object.hasOwn(PROVIDER_LOGOS, providerId) ? PROVIDER_LOGOS[providerId] : undefined
}

type ProviderUrls = {
  api: { url: string }
  websites?: { official: string; apiKey?: string; docs: string; models?: string }
}

/** [id, API base shown in the settings, official site, where to get a key, docs, model list] */
type Links = [id: SystemProviderId, api: string, official?: string, apiKey?: string, docs?: string, models?: string]

const LINKS: Links[] = [
  [
    'easyidea',
    'https://officialsite.honeymeta.com/api',
    'https://easyidea.honeymeta.com',
    undefined,
    'https://easyidea.honeymeta.com/docs'
  ],
  [
    'easyidea-enterprise',
    `${API_BASE_URL}/api/enterprise`,
    'https://easyidea.honeymeta.com',
    undefined,
    'https://easyidea.honeymeta.com/docs'
  ],
  [
    'ph8',
    'https://ph8.co',
    'https://ph8.co',
    'https://ph8.co/apiKey',
    'https://m1r239or5aw.feishu.cn/wiki/SegzwS4x1i2P4OksFY2cMvujn9f',
    'https://ph8.co/v1/models'
  ],
  [
    '302ai',
    'https://api.302.ai',
    'https://302.ai',
    'https://dash.302.ai/apis/list',
    'https://302ai.apifox.cn/api-147522039',
    'https://302.ai/pricing/'
  ],
  [
    'openai',
    'https://api.openai.com',
    'https://openai.com/',
    'https://platform.openai.com/api-keys',
    'https://platform.openai.com/docs',
    'https://platform.openai.com/docs/models'
  ],
  [
    'burncloud',
    'https://ai.burncloud.com',
    'https://ai.burncloud.com/',
    'https://ai.burncloud.com/token',
    'https://ai.burncloud.com/docs',
    'https://ai.burncloud.com/pricing'
  ],
  [
    'sophnet',
    'https://www.sophnet.com/api/open-apis/v1',
    'https://sophnet.com',
    'https://sophnet.com/#/project/key',
    'https://sophnet.com/docs/component/introduce.html',
    'https://sophnet.com/#/model/list'
  ],
  [
    'ppio',
    'https://api.ppinfra.com/v3/openai',
    'https://ppio.com/user/register?utm_source=easyidea&redirect=/',
    'https://ppio.com/user/register?utm_source=easyidea&redirect=/settings/key-management',
    'https://officialsite.honeymeta.com/docs/providers/ppio',
    'https://ppio.com/model-api/product/llm-api?utm_source=easyidea'
  ],
  [
    'gemini',
    'https://generativelanguage.googleapis.com',
    'https://gemini.google.com/',
    'https://aistudio.google.com/app/apikey',
    'https://ai.google.dev/gemini-api/docs',
    'https://ai.google.dev/gemini-api/docs/models/gemini'
  ],
  [
    'silicon',
    'https://api.siliconflow.cn',
    'https://www.siliconflow.cn',
    'https://cloud.siliconflow.cn/account/ak',
    'https://docs.siliconflow.cn/',
    'https://cloud.siliconflow.cn/models'
  ],
  [
    'deepseek',
    'https://api.deepseek.com',
    'https://deepseek.com/',
    'https://platform.deepseek.com/api_keys',
    'https://platform.deepseek.com/api-docs/',
    'https://platform.deepseek.com/api-docs/'
  ],
  [
    'ocoolai',
    'https://api.ocoolai.com',
    'https://one.ocoolai.com/',
    'https://one.ocoolai.com/token',
    'https://docs.ocoolai.com/',
    'https://api.ocoolai.com/info/models/'
  ],
  [
    'together',
    'https://api.together.xyz',
    'https://www.together.ai/',
    'https://api.together.ai/settings/api-keys',
    'https://docs.together.ai/docs/introduction',
    'https://docs.together.ai/docs/serverless-models'
  ],
  [
    'dmxapi',
    'https://www.dmxapi.cn',
    'https://www.dmxapi.cn/register',
    'https://www.dmxapi.cn/register',
    'https://doc.dmxapi.cn/',
    'https://www.dmxapi.cn/pricing'
  ],
  [
    'perplexity',
    'https://api.perplexity.ai/',
    'https://perplexity.ai/',
    'https://www.perplexity.ai/settings/api',
    'https://docs.perplexity.ai/home',
    'https://docs.perplexity.ai/guides/model-cards'
  ],
  [
    'infini',
    'https://cloud.infini-ai.com/maas',
    'https://cloud.infini-ai.com/',
    'https://cloud.infini-ai.com/iam/secret/key',
    'https://docs.infini-ai.com/gen-studio/api/maas.html#/operations/chatCompletions',
    'https://cloud.infini-ai.com/genstudio/model'
  ],
  [
    'github',
    'https://models.github.ai/inference/',
    'https://github.com/marketplace/models',
    'https://github.com/settings/tokens',
    'https://docs.github.com/en/github-models',
    'https://github.com/marketplace/models'
  ],
  ['copilot', 'https://api.githubcopilot.com/'],
  [
    'yi',
    'https://api.lingyiwanwu.com',
    'https://platform.lingyiwanwu.com/',
    'https://platform.lingyiwanwu.com/apikeys',
    'https://platform.lingyiwanwu.com/docs',
    'https://platform.lingyiwanwu.com/docs#%E6%A8%A1%E5%9E%8B'
  ],
  [
    'zhipu',
    'https://open.bigmodel.cn/api/paas/v4/',
    'https://open.bigmodel.cn/',
    'https://open.bigmodel.cn/usercenter/apikeys',
    'https://docs.bigmodel.cn/',
    'https://open.bigmodel.cn/modelcenter/square'
  ],
  [
    'moonshot',
    'https://api.moonshot.cn',
    'https://www.moonshot.cn/',
    'https://platform.moonshot.cn/console/api-keys',
    'https://platform.moonshot.cn/docs/',
    'https://platform.moonshot.cn/docs/intro#%E6%A8%A1%E5%9E%8B%E5%88%97%E8%A1%A8'
  ],
  [
    'baichuan',
    'https://api.baichuan-ai.com',
    'https://www.baichuan-ai.com/',
    'https://platform.baichuan-ai.com/console/apikey',
    'https://platform.baichuan-ai.com/docs',
    'https://platform.baichuan-ai.com/prices'
  ],
  [
    'modelscope',
    'https://api-inference.modelscope.cn/v1/',
    'https://modelscope.cn',
    'https://modelscope.cn/my/myaccesstoken',
    'https://modelscope.cn/docs/model-service/API-Inference/intro',
    'https://modelscope.cn/models'
  ],
  [
    'xirang',
    'https://wishub-x1.ctyun.cn',
    'https://www.ctyun.cn',
    'https://huiju.ctyun.cn/service/serviceGroup',
    'https://www.ctyun.cn/products/ctxirang',
    'https://huiju.ctyun.cn/modelSquare/'
  ],
  [
    'dashscope',
    'https://dashscope.aliyuncs.com/compatible-mode/v1/',
    'https://www.aliyun.com/product/bailian',
    'https://bailian.console.aliyun.com/?tab=model#/api-key',
    'https://help.aliyun.com/zh/model-studio/getting-started/',
    'https://bailian.console.aliyun.com/?tab=model#/model-market'
  ],
  [
    'stepfun',
    'https://api.stepfun.com',
    'https://platform.stepfun.com/',
    'https://platform.stepfun.com/interface-key',
    'https://platform.stepfun.com/docs/overview/concept',
    'https://platform.stepfun.com/docs/llm/text'
  ],
  [
    'doubao',
    'https://ark.cn-beijing.volces.com/api/v3/',
    'https://console.volcengine.com/ark/',
    'https://www.volcengine.com/experience/ark',
    'https://www.volcengine.com/docs/82379/1182403',
    'https://console.volcengine.com/ark/region:ark+cn-beijing/endpoint'
  ],
  [
    'minimax',
    'https://api.minimaxi.com/v1/',
    'https://platform.minimaxi.com/',
    'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    'https://platform.minimaxi.com/docs/api-reference/text-openai-api',
    'https://platform.minimaxi.com/document/Models'
  ],
  [
    'alayanew',
    'https://deepseek.alayanew.com',
    'https://www.alayanew.com/',
    'https://www.alayanew.com/backend/register',
    'https://docs.alayanew.com/docs/modelService/interview?utm_source=easyidea',
    'https://www.alayanew.com/product/deepseek'
  ],
  [
    'openrouter',
    'https://openrouter.ai/api/v1/',
    'https://openrouter.ai/',
    'https://openrouter.ai/settings/keys',
    'https://openrouter.ai/docs/quick-start',
    'https://openrouter.ai/models'
  ],
  [
    'groq',
    'https://api.groq.com/openai',
    'https://groq.com/',
    'https://console.groq.com/keys',
    'https://console.groq.com/docs/quickstart',
    'https://console.groq.com/docs/models'
  ],
  [
    'ovms',
    'http://localhost:8000/v3/',
    'https://www.intel.com/content/www/us/en/developer/tools/openvino-toolkit/overview.html',
    undefined,
    'https://docs.openvino.ai/2025/model-server/ovms_what_is_openvino_model_server.html',
    'https://www.modelscope.cn/organization/OpenVINO'
  ],
  [
    'ollama',
    'http://localhost:11434',
    'https://ollama.com/',
    undefined,
    'https://github.com/ollama/ollama/tree/main/docs',
    'https://ollama.com/library'
  ],
  [
    'lmstudio',
    'http://localhost:1234',
    'https://lmstudio.ai/',
    undefined,
    'https://lmstudio.ai/docs',
    'https://lmstudio.ai/models'
  ],
  [
    'anthropic',
    'https://api.anthropic.com',
    'https://anthropic.com/',
    'https://console.anthropic.com/settings/keys',
    'https://docs.anthropic.com/en/docs',
    'https://docs.anthropic.com/en/docs/about-claude/models'
  ],
  ['grok', 'https://api.x.ai', 'https://x.ai/', undefined, 'https://docs.x.ai/', 'https://docs.x.ai/docs/models'],
  [
    'hyperbolic',
    'https://api.hyperbolic.xyz',
    'https://app.hyperbolic.xyz',
    'https://app.hyperbolic.xyz/settings',
    'https://docs.hyperbolic.xyz',
    'https://app.hyperbolic.xyz/models'
  ],
  [
    'mistral',
    'https://api.mistral.ai',
    'https://mistral.ai',
    'https://console.mistral.ai/api-keys/',
    'https://docs.mistral.ai',
    'https://docs.mistral.ai/getting-started/models/models_overview'
  ],
  ['jina', 'https://api.jina.ai', 'https://jina.ai', 'https://jina.ai/', 'https://jina.ai', 'https://jina.ai'],
  [
    'aihubmix',
    'https://aihubmix.com',
    'https://aihubmix.com',
    'https://aihubmix.com',
    'https://doc.aihubmix.com/',
    'https://aihubmix.com/models'
  ],
  [
    'fireworks',
    'https://api.fireworks.ai/inference',
    'https://fireworks.ai/',
    'https://fireworks.ai/account/api-keys',
    'https://docs.fireworks.ai/getting-started/introduction',
    'https://fireworks.ai/dashboard/models'
  ],
  [
    'hunyuan',
    'https://api.hunyuan.cloud.tencent.com',
    'https://cloud.tencent.com/product/hunyuan',
    'https://console.cloud.tencent.com/hunyuan/api-key',
    'https://cloud.tencent.com/document/product/1729/111007',
    'https://cloud.tencent.com/document/product/1729/104753'
  ],
  [
    'nvidia',
    'https://integrate.api.nvidia.com',
    'https://build.nvidia.com/explore/discover',
    'https://build.nvidia.com/meta/llama-3_1-405b-instruct',
    'https://docs.api.nvidia.com/nim/reference/llm-apis',
    'https://build.nvidia.com/nim'
  ],
  [
    'azure-openai',
    '',
    'https://azure.microsoft.com/en-us/products/ai-services/openai-service',
    'https://portal.azure.com/#view/Microsoft_Azure_ProjectOxford/CognitiveServicesHub/~/OpenAI',
    'https://learn.microsoft.com/en-us/azure/ai-services/openai/',
    'https://learn.microsoft.com/en-us/azure/ai-services/openai/concepts/models'
  ],
  [
    'baidu-cloud',
    'https://qianfan.baidubce.com/v2/',
    'https://cloud.baidu.com/',
    'https://console.bce.baidu.com/iam/#/iam/apikey/list',
    'https://cloud.baidu.com/doc/index.html',
    'https://cloud.baidu.com/doc/WENXINWORKSHOP/s/Fm2vrveyu'
  ],
  [
    'tencent-cloud-ti',
    'https://api.lkeap.cloud.tencent.com',
    'https://cloud.tencent.com/product/ti',
    'https://console.cloud.tencent.com/lkeap/api',
    'https://cloud.tencent.com/document/product/1772',
    'https://console.cloud.tencent.com/tione/v2/aimarket'
  ],
  [
    'gpustack',
    '',
    'https://gpustack.ai/',
    undefined,
    'https://docs.gpustack.ai/latest/',
    'https://docs.gpustack.ai/latest/overview/#supported-models'
  ],
  [
    'voyageai',
    'https://api.voyageai.com',
    'https://www.voyageai.com/',
    'https://dashboard.voyageai.com/organization/api-keys',
    'https://docs.voyageai.com/docs',
    'https://docs.voyageai.com/docs'
  ],
  [
    'qiniu',
    'https://api.qnaigc.com',
    'https://qiniu.com',
    'https://portal.qiniu.com/ai-inference/api-key',
    'https://developer.qiniu.com/aitokenapi',
    'https://developer.qiniu.com/aitokenapi/12883/model-list'
  ],
  [
    'tokenflux',
    TOKENFLUX_HOST,
    TOKENFLUX_HOST,
    `${TOKENFLUX_HOST}/dashboard/api-keys`,
    `${TOKENFLUX_HOST}/docs`,
    `${TOKENFLUX_HOST}/models`
  ],
  [
    'cephalon',
    'https://cephalon.cloud/user-center/v1/model',
    'https://cephalon.cloud',
    'https://cephalon.cloud/api',
    'https://cephalon.cloud/apitoken/1864244127731589124',
    'https://cephalon.cloud/model'
  ],
  [
    'lanyun',
    'https://maas-api.lanyun.net',
    'https://maas.lanyun.net',
    'https://maas.lanyun.net/#/system/apiKey',
    'https://archive.lanyun.net/#/maas/',
    'https://maas.lanyun.net/#/model/modelSquare'
  ],
  [
    'vertexai',
    '',
    'https://cloud.google.com/vertex-ai',
    'https://console.cloud.google.com/apis/credentials',
    'https://cloud.google.com/vertex-ai/generative-ai/docs',
    'https://cloud.google.com/vertex-ai/generative-ai/docs/learn/models'
  ],
  ['new-api', 'http://localhost:3000', 'https://docs.newapi.pro/', undefined, 'https://docs.newapi.pro'],
  [
    'aws-bedrock',
    '',
    'https://aws.amazon.com/bedrock/',
    'https://docs.aws.amazon.com/bedrock/latest/userguide/security-iam.html',
    'https://docs.aws.amazon.com/bedrock/',
    'https://docs.aws.amazon.com/bedrock/latest/userguide/models-supported.html'
  ],
  [
    'poe',
    'https://api.poe.com/v1/',
    'https://poe.com/',
    'https://poe.com/api_key',
    'https://creator.poe.com/docs/external-applications/openai-compatible-api',
    'https://poe.com/'
  ],
  [
    'aionly',
    'https://api.aiionly.com',
    'https://www.aiionly.com',
    'https://www.aiionly.com/keyApi',
    'https://www.aiionly.com/document',
    'https://www.aiionly.com'
  ],
  [
    'longcat',
    'https://api.longcat.chat/openai',
    'https://longcat.chat',
    'https://longcat.chat/platform/api_keys',
    'https://longcat.chat/platform/docs/zh/',
    'https://longcat.chat/platform/docs/zh/APIDocs.html'
  ],
  [
    'huggingface',
    'https://router.huggingface.co/v1/',
    'https://huggingface.co/',
    'https://huggingface.co/settings/tokens',
    'https://huggingface.co/docs',
    'https://huggingface.co/models'
  ],
  [
    'gateway',
    'https://ai-gateway.vercel.sh/v1/ai',
    'https://vercel.com/ai-gateway',
    'https://vercel.com/',
    'https://vercel.com/docs/ai-gateway',
    'https://vercel.com/ai-gateway/models'
  ],
  [
    'cerebras',
    'https://api.cerebras.ai/v1',
    'https://www.cerebras.ai',
    'https://cloud.cerebras.ai',
    'https://inference-docs.cerebras.ai/introduction',
    'https://inference-docs.cerebras.ai/models/overview'
  ],
  [
    'mimo',
    'https://api.xiaomimimo.com',
    'https://platform.xiaomimimo.com/',
    'https://platform.xiaomimimo.com/#/console/usage',
    'https://platform.xiaomimimo.com/#/docs/welcome',
    'https://platform.xiaomimimo.com/'
  ]
]

/** Drops the fields that are not set. */
const present = <T extends object>(fields: T): T =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T

/** Where each built-in provider's API, website, key page, docs and model list are. */
export const PROVIDER_URLS: Record<SystemProviderId, ProviderUrls> = Object.fromEntries(
  LINKS.map(([id, url, official, apiKey, docs, models]) => {
    const urls: ProviderUrls = { api: { url } }
    if (official !== undefined) urls.websites = present({ official, apiKey, docs: docs as string, models })
    return [id, urls]
  })
) as Record<SystemProviderId, ProviderUrls>
