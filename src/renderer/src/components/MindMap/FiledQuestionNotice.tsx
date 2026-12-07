/**
 * The short line under an AI answer saying where the question was filed in the daily mind map,
 * with a link that opens the map at that node on the notes page (from the Research Claw window it
 * brings the main window forward). It is UI only: nothing of it goes into the conversation.
 */
import { TreeStructure } from '@phosphor-icons/react'
import { mindMapRoute, openMainWindowRoute } from '@renderer/services/mindMap/navigation'
import type { FiledNotice } from '@renderer/services/mindMap/notices'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

export { useFiledQuestionNotices } from './useFiledQuestionNotices'

const FiledQuestionNotice = memo(function FiledQuestionNotice({ notice }: { notice: FiledNotice }) {
  const { t } = useTranslation()
  return (
    <Line data-testid="mindmap-filed-notice">
      <TreeStructure size={13} aria-hidden="true" />
      <span>{t('mindMap.notice.filed', { where: notice.path.join(' › ') })}</span>
      <Dot aria-hidden="true">·</Dot>
      <Link type="button" onClick={() => openMainWindowRoute(mindMapRoute(notice.mapId, notice.nodeId))}>
        {t('mindMap.notice.view')}
      </Link>
    </Line>
  )
})

const Line = styled.div`
  display: flex; align-items: center; gap: 5px; margin: -2px 0 10px 4px; min-width: 0;
  color: var(--color-text-3); font-size: 12px; line-height: 1.5;
  > span:first-of-type { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  svg { flex: 0 0 auto; }
`

const Dot = styled.span`
  flex: 0 0 auto;
`

const Link = styled.button`
  flex: 0 0 auto; padding: 0; border: 0; background: none;
  color: var(--color-primary); font: inherit; cursor: pointer;
  &:hover { text-decoration: underline; }
`

export default FiledQuestionNotice
