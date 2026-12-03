/**
 * The model's reasoning as a card that opens to show it. While the model thinks the card stays open
 * and counts the seconds up; afterwards it shows the time the reasoning took and folds when "collapse
 * thoughts" is on (or the caller forces it, as the ResearchClaw window does). Finished reasoning can be
 * copied, cleaned of leaked tool-call protocol.
 */
import { loggerService } from '@logger'
import { Check } from '@phosphor-icons/react'
import ThinkingEffect from '@renderer/components/ThinkingEffect'
import { useSettings } from '@renderer/hooks/useSettings'
import { useTemporaryValue } from '@renderer/hooks/useTemporaryValue'
import { MessageBlockStatus, type ThinkingMessageBlock } from '@renderer/types/newMessage'
import { sanitizeAssistantVisibleText } from '@renderer/utils/assistantVisibleText'
import { Collapse, message as antdMessage, Tooltip } from 'antd'
import { Copy } from 'lucide-react'
import type { MouseEvent } from 'react'
import { memo, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import Markdown from '../../Markdown/Markdown'

const log = loggerService.withContext('ThinkingBlock')

const OPEN = 'thought'

/** Message keys and texts of the copy feedback (one toast of each kind at a time). */
const COPY_NOTICE = {
  copied: { key: 'copy-message', text: 'message.copied' },
  failed: { key: 'copy-message-error', text: 'message.copy.failed' }
}
const TICK_MS = 100

const validTime = (ms?: number) => (typeof ms === 'number' && Number.isFinite(ms) ? ms : 0)

/** "Thinking 3.2s" counting up while `running`, then "Thought for 4.1s" from the stored time (at least 0.1s). */
const ThinkingTime = memo(function ThinkingTime({ storedMs, running }: { storedMs: number; running: boolean }) {
  const { t } = useTranslation()
  const [shownMs, setShownMs] = useState(validTime(storedMs))

  useEffect(() => {
    if (!running) {
      setShownMs(validTime(storedMs))
      return
    }
    const timer = setInterval(() => setShownMs((ms) => ms + TICK_MS), TICK_MS)
    return () => clearInterval(timer)
  }, [running, storedMs])

  const ms = validTime(shownMs)
  const seconds = ((ms < 1000 ? 100 : ms) / 1000).toFixed(1)
  return <>{t(running ? 'chat.thinking' : 'chat.deeply_thought', { seconds })}</>
})

type Props = { block: ThinkingMessageBlock; forceAutoCollapse?: boolean }

function ThinkingBlock({ block, forceAutoCollapse = false }: Props) {
  const { t } = useTranslation()
  const settings = useSettings()
  const [copied, flashCopied] = useTemporaryValue(false, 2000)
  const folds = settings.thoughtAutoCollapse || forceAutoCollapse
  const thinking = block.status === MessageBlockStatus.STREAMING
  const [openKey, setOpenKey] = useState<typeof OPEN | ''>(folds ? '' : OPEN)

  useEffect(() => {
    setOpenKey(thinking || !folds ? OPEN : '')
  }, [folds, thinking])

  if (!block.content && !thinking) return null

  const copyThought = (event: MouseEvent) => {
    event.stopPropagation()
    const text = sanitizeAssistantVisibleText(block.content)
    if (!text) return
    navigator.clipboard
      .writeText(text)
      .then(() => {
        antdMessage.success({ key: COPY_NOTICE.copied.key, content: t(COPY_NOTICE.copied.text) })
        flashCopied(true)
      })
      .catch((error) => {
        log.error('Failed to copy text:', error)
        antdMessage.error({ key: COPY_NOTICE.failed.key, content: t(COPY_NOTICE.failed.text) })
      })
  }

  const font = {
    fontFamily: settings.messageFont === 'serif' ? 'var(--font-family-serif)' : 'var(--font-family)',
    fontSize: settings.fontSize
  }
  const reasoning = (
    <Reasoning style={font}>
      {!thinking && (
        <Tooltip mouseEnterDelay={0.8} title={t('common.copy')}>
          <CopyButton className="message-action-button" onClick={copyThought} aria-label={t('common.copy')}>
            {copied ? <Check style={{ color: 'var(--color-primary)' }} /> : <Copy size={14} />}
          </CopyButton>
        </Tooltip>
      )}
      <Markdown block={block} sanitizeProtocolText />
    </Reasoning>
  )

  return (
    <ThoughtCard
      activeKey={openKey}
      size="small"
      onChange={() => setOpenKey((key) => (key ? '' : OPEN))}
      className="message-thought-container"
      ghost
      items={[
        {
          key: OPEN,
          label: (
            <ThinkingEffect
              expanded={openKey === OPEN}
              isThinking={thinking}
              thinkingTimeText={<ThinkingTime storedMs={block.thinking_millsec} running={thinking} />}
              content={block.content}
            />
          ),
          children: reasoning,
          showArrow: false
        }
      ]}
    />
  )
}

const TEXT_COLOUR = 'var(--researchclaw-thinking-text-color, var(--color-text))'
const CARD_BORDER = '1px solid var(--researchclaw-thinking-card-border, var(--color-border))'

/** The ResearchClaw window themes the card through the --researchclaw-thinking-* variables. */
const ThoughtCard = styled(Collapse)`
  width: 100%; max-width: 100%; min-width: 0; box-sizing: border-box;
  margin-bottom: var(--researchclaw-thinking-spacing, 15px);
  border: none !important; background: transparent !important; box-shadow: none !important; color: ${TEXT_COLOUR};
  &&& { border: none !important; background: transparent !important; box-shadow: none !important; color: ${TEXT_COLOUR}; }
  > .ant-collapse-item { border: none !important; }
  > .ant-collapse-item > .ant-collapse-header {
    overflow: hidden; box-sizing: border-box; padding: 0 !important; color: ${TEXT_COLOUR};
    background: var(--researchclaw-thinking-card-bg, transparent);
    border: ${CARD_BORDER}; border-radius: 12px; box-shadow: 0 8px 24px rgba(15, 23, 42, 0.05);
  }
  > .ant-collapse-item.ant-collapse-item-active > .ant-collapse-header {
    border-radius: 12px 12px 0 0; border-bottom-color: transparent;
  }
  > .ant-collapse-item > .ant-collapse-content { border: none !important; background: transparent; }
  .ant-collapse-header { padding: 0 !important; user-select: text; -webkit-user-select: text; color: ${TEXT_COLOUR}; }
  .ant-collapse-header-text { flex: 1; min-width: 0; user-select: text; -webkit-user-select: text; color: inherit; }
  .ant-collapse-content-box { padding: 16px !important; user-select: text; -webkit-user-select: text; color: ${TEXT_COLOUR};
    background: var(--researchclaw-thinking-body-bg, transparent);
    border: ${CARD_BORDER}; border-top: none; border-radius: 0 0 12px 12px;
  }
`

const Reasoning = styled.div`
  position: relative; color: ${TEXT_COLOUR};
`

const CopyButton = styled.button`
  position: absolute; top: -12px; right: -12px; margin-left: auto; padding: 4px;
  display: flex; align-items: center; justify-content: center;
  border: none; background: none; cursor: pointer; opacity: 0.6; transition: all 0.3s;
  color: var(--researchclaw-thinking-muted-text-color, var(--color-text-2));
  &:hover { opacity: 1; color: ${TEXT_COLOUR}; }
  &:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
`

export default memo(ThinkingBlock)
