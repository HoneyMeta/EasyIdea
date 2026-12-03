import type { EndpointType } from '@renderer/types'

/** Endpoint types a model can be set to in the model editors, in menu order. */
const CHOOSABLE: EndpointType[] = [
  'openai',
  'openai-response',
  'anthropic',
  'gemini',
  'image-generation',
  'jina-rerank'
]

/** Menu entries; each label is the i18n key `endpoint_type.<type>`. */
export const endpointTypeOptions: { label: string; value: EndpointType }[] = CHOOSABLE.map((value) => ({
  value,
  label: `endpoint_type.${value}`
}))
