import type { ComponentType } from 'react'

import type {
  OpenCodeMessagePart,
  OpenCodeReasoningMessagePart,
  OpenCodeStatusMessagePart,
  OpenCodeTextMessagePart,
  OpenCodeToolMessagePart
} from '../../plan-mode/openCodeMessageParts'
import OpenCodeReasoningPart from './OpenCodeReasoningPart'
import OpenCodeStatusPart from './OpenCodeStatusPart'
import OpenCodeTextPart from './OpenCodeTextPart'
import OpenCodeToolPart from './OpenCodeToolPart'

export type OpenCodePartRendererProps<TPart extends OpenCodeMessagePart = OpenCodeMessagePart> = {
  part: TPart
}

type PartComponent<TPart extends OpenCodeMessagePart = OpenCodeMessagePart> = ComponentType<
  OpenCodePartRendererProps<TPart>
>

export const PART_MAPPING: {
  reasoning: PartComponent<OpenCodeReasoningMessagePart>
  status: PartComponent<OpenCodeStatusMessagePart>
  text: PartComponent<OpenCodeTextMessagePart>
  tool: PartComponent<OpenCodeToolMessagePart>
} = {
  reasoning: OpenCodeReasoningPart,
  status: OpenCodeStatusPart,
  text: OpenCodeTextPart,
  tool: OpenCodeToolPart
}
