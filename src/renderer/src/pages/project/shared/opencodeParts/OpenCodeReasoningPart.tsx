import type { OpenCodeReasoningMessagePart } from '../../plan-mode/openCodeMessageParts'
import type { OpenCodeTextMessagePart } from '../../plan-mode/openCodeMessageParts'
import OpenCodeCompactEventRow from './OpenCodeCompactEventRow'
import OpenCodeTextPart from './OpenCodeTextPart'

type Props = { part: OpenCodeReasoningMessagePart }

export default function OpenCodeReasoningPart({ part }: Props) {
  const details = part.text.trim()
    ? ({ id: `${part.id}-text`, text: part.text, type: 'text' } satisfies OpenCodeTextMessagePart)
    : null

  return (
    <OpenCodeCompactEventRow
      defaultCollapsed
      details={details ? <OpenCodeTextPart part={details} /> : undefined}
      status={part.status === 'running' ? 'running' : 'done'}
      tone="reasoning"
      title={part.status === 'running' ? '思考中' : '已深度思考'}
    />
  )
}
