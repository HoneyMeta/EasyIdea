import styled from 'styled-components'

import type { OpenCodeStatusMessagePart } from '../../plan-mode/openCodeMessageParts'
import OpenCodeCompactEventRow from './OpenCodeCompactEventRow'

function toCardState(status: OpenCodeStatusMessagePart['status']) {
  switch (status) {
    case 'done':
      return 'done' as const
    case 'error':
      return 'error' as const
    case 'running':
      return 'running' as const
    default:
      return 'waiting' as const
  }
}

export default function OpenCodeStatusPart({ part }: { part: OpenCodeStatusMessagePart }) {
  return (
    <OpenCodeCompactEventRow
      defaultCollapsed
      details={part.body ? <StatusBody>{part.body}</StatusBody> : undefined}
      status={toCardState(part.status)}
      title={part.title}
    />
  )
}

const StatusBody = styled.pre`
  margin: 0; white-space: pre-wrap; word-break: break-word; color: var(--color-text-2); font-size: 12px;
  line-height: 1.45;
`
