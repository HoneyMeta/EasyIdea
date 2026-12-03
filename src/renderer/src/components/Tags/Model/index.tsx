/**
 * Capability tags of a model (vision, web search, reasoning, tool calls, embedding, rerank, free).
 * The first four show an icon, with their name as label and tooltip on request; the others show
 * their name in place of the icon.
 */
import { Eye, Globe, Wrench } from '@phosphor-icons/react'
import { Lightbulb } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import type { CustomTagProps } from '../CustomTag'
import CustomTag from '../CustomTag'

type TagProps = Omit<CustomTagProps, 'tooltip' | 'icon' | 'color' | 'children'> & {
  showTooltip?: boolean
  showLabel?: boolean
}

interface Kind {
  color: string
  /** i18n key of the name. */
  name: string
  /** An icon (sized like the text); without one the name stands in its place. */
  icon?: (size?: number) => ReactNode
  /** Kinds with an icon can also show their name after it. */
  labelled?: boolean
  tooltip?: boolean
}

function tagOf({ color, name, icon, labelled = false, tooltip = labelled }: Kind) {
  return function ModelTag({ size, showTooltip, showLabel, ...rest }: TagProps) {
    const { t } = useTranslation()
    const text = t(name)
    return (
      <CustomTag
        size={size}
        color={color}
        icon={icon ? icon(size) : text}
        tooltip={tooltip && showTooltip ? text : undefined}
        {...rest}>
        {labelled ? (showLabel ? text : '') : undefined}
      </CustomTag>
    )
  }
}

const sized = (size?: number) => ({ style: { fontSize: size } })

export const VisionTag = tagOf({
  color: '#00b96b',
  name: 'models.type.vision',
  icon: (size) => <Eye {...sized(size)} />,
  labelled: true
})
export const WebSearchTag = tagOf({
  color: '#1677ff',
  name: 'models.type.websearch',
  icon: (size) => <Globe {...sized(size)} />,
  labelled: true
})
export const ReasoningTag = tagOf({
  color: '#6372bd',
  name: 'models.type.reasoning',
  // 1em of the tag's font size and the tag's colour, as the icon-font glyph it replaces
  icon: (size) => <Lightbulb size="1em" {...sized(size)} />,
  labelled: true
})
export const ToolsCallingTag = tagOf({
  color: '#f18737',
  name: 'models.type.function_calling',
  icon: (size) => <Wrench {...sized(size)} />,
  labelled: true
})
export const EmbeddingTag = tagOf({ color: '#FFA500', name: 'models.type.embedding' })
export const RerankerTag = tagOf({ color: '#6495ED', name: 'models.type.rerank' })
export const FreeTag = tagOf({ color: '#7cb305', name: 'models.type.free', tooltip: true })
