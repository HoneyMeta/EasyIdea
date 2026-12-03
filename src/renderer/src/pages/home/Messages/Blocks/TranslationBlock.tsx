/**
 * A translation added under a message (by the translate action of older versions): a divider with
 * the translate icon, then the translation as Markdown, or a spinner while it is still empty or only
 * says "translating".
 */
import { Translate } from '@phosphor-icons/react'
import { LoadingIcon } from '@renderer/components/Icons'
import type { TranslationMessageBlock } from '@renderer/types/newMessage'
import { Divider } from 'antd'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'

import Markdown from '../../Markdown/Markdown'

const DIVIDER_STYLE = { margin: 0, marginBottom: 10 }
const SPINNER_STYLE = { marginBottom: 15 }

function TranslationBlock({ block }: { block: TranslationMessageBlock }) {
  const { t } = useTranslation()
  const waiting = !block.content || block.content === t('translate.processing')
  return (
    <>
      <Divider style={DIVIDER_STYLE}>
        <Translate />
      </Divider>
      {waiting ? (
        <LoadingIcon color="var(--color-text-2)" style={SPINNER_STYLE} />
      ) : (
        <Markdown block={block} sanitizeProtocolText />
      )}
    </>
  )
}

export default memo(TranslationBlock)
