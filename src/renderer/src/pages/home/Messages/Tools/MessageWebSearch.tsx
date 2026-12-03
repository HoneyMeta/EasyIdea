/**
 * The line shown for a call of the removed `builtin_web_search` tool in older saved messages: a pulsing
 * "searching" with the query context while it ran, then how many results came back.
 */
import { MagnifyingGlass } from '@phosphor-icons/react'
import Spinner from '@renderer/components/Spinner'
import type { NormalToolResponse, WebSearchProviderResponse } from '@renderer/types'
import { Typography } from 'antd'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

export function MessageWebSearchToolTitle({ toolResponse }: { toolResponse: NormalToolResponse }) {
  const { t } = useTranslation()
  const context = (toolResponse.arguments as { additionalContext?: string } | undefined)?.additionalContext

  if (toolResponse.status !== 'done') {
    return (
      <Spinner
        text={
          <SearchingLine>
            {t('message.searching')}
            <span>{context ?? ''}</span>
          </SearchingLine>
        }
      />
    )
  }

  const results = (toolResponse.response as WebSearchProviderResponse | undefined)?.results
  return (
    <FoundLine type="secondary">
      <MagnifyingGlass size={16} style={{ color: 'unset' }} />
      {t('message.websearch.fetch_complete', { count: results?.length ?? 0 })}
    </FoundLine>
  )
}

const SearchingLine = styled.span`
  display: flex; align-items: center; gap: 4px; padding: 5px 5px 5px 0; font-size: 14px;
`

const FoundLine = styled(Typography.Text)`
  display: flex; align-items: center; gap: 4px; padding: 5px;
`
