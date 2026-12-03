import { DotsThreeVertical } from '@phosphor-icons/react'
import type { ActionTool } from '@renderer/components/ActionTools'
import { Tooltip } from 'antd'
import { memo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import ToolButton, { pressOnKey, ToolFace } from './ToolButton'

/**
 * The toolbar in the upper right corner of a code block, kept in view while the block scrolls by. Quick
 * tools come first: a single one is shown as it is, several hide behind a "more" button. Core tools follow
 * and are always shown. Renders nothing when no tool is visible.
 */
const CodeToolbar = memo(function CodeToolbar({ tools }: { tools: ActionTool[] }) {
  const { t } = useTranslation()
  const moreLabel = t('code_block.more')
  const [moreOpen, setMoreOpen] = useState(false)

  const shown = tools.filter((tool) => tool.visible?.() ?? true)
  if (shown.length === 0) return null

  const quick = shown.filter((tool) => tool.type === 'quick')
  const core = shown.filter((tool) => tool.type === 'core')
  const folds = quick.length > 1
  const toggleMore = () => setMoreOpen(!moreOpen)

  return (
    <Anchor>
      <Row className="code-toolbar">
        {(!folds || moreOpen) && quick.map((tool) => <ToolButton key={tool.id} tool={tool} />)}
        {folds && (
          <Tooltip title={moreLabel} mouseEnterDelay={0.5}>
            <ToolFace
              role="button"
              tabIndex={0}
              aria-label={moreLabel}
              aria-expanded={moreOpen}
              className={moreOpen ? 'active' : ''}
              onClick={toggleMore}
              onKeyDown={pressOnKey(toggleMore)}>
              <DotsThreeVertical className="tool-icon" />
            </ToolFace>
          </Tooltip>
        )}
        {core.map((tool) => (
          <ToolButton key={tool.id} tool={tool} />
        ))}
      </Row>
    </Anchor>
  )
})

// sticks below the block's header line; the row hangs from it into the header
const Anchor = styled.div`
  position: sticky; top: 28px; z-index: 10;
`

const Row = styled.div`
  position: absolute; right: 0.5rem; bottom: 0.3rem;
  display: flex; flex-direction: row; align-items: center; gap: 4px;
  height: 24px; box-sizing: border-box;
`

export default CodeToolbar
