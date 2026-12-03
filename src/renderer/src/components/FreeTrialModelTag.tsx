/**
 * "Powered by EasyIdea" next to the free models EasyIdea hosts, linking to their provider settings;
 * compact, it is a link tag with an arrow. Shows nothing for models of other providers.
 */
import { ArrowUpRight } from '@phosphor-icons/react'
import { getProviderLabel } from '@renderer/i18n/label'
import NavigationService from '@renderer/services/NavigationService'
import type { Model } from '@renderer/types'
import type { MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import IndicatorLight from './IndicatorLight'
import CustomTag from './Tags/CustomTag'

/** The free models and the provider whose settings describe them. */
const HOSTED_BY: Record<string, string> = {
  'Qwen/Qwen3-8B': 'easyidea',
  'Qwen/Qwen3-Next-80B-A3B-Instruct': 'easyidea'
}

const LINK_TAG = { color: 'var(--color-link)', size: 11, style: { display: 'flex', alignItems: 'center', gap: 2 } }
const STILL_DOT = { size: 6, color: 'var(--color-primary)', animation: false, shadow: false }

export function FreeTrialModelTag({ model, showLabel = true }: { model: Model; showLabel?: boolean }) {
  const { t } = useTranslation()
  if (model.provider !== 'easyidea') return null

  const host = HOSTED_BY[model.id]
  const hostName = getProviderLabel(host)
  const openSettings = () => NavigationService.navigate!(`/settings/provider?id=${host}`)
  // inside a clickable model row, the tag's click must not also select the row
  const openFromTag = (event: MouseEvent) => {
    event.stopPropagation()
    openSettings()
  }

  return (
    <Row>
      {showLabel ? (
        <>
          <IndicatorLight {...STILL_DOT} />
          <Caption>{t('common.powered_by')}</Caption>
          <Link onClick={openSettings}>{hostName}</Link>
        </>
      ) : (
        <CustomTag {...LINK_TAG} onClick={openFromTag}>
          {hostName}
          <ArrowUpRight size={12} />
        </CustomTag>
      )}
    </Row>
  )
}

const Row = styled.div`
  display: flex; flex-direction: row; align-items: center; gap: 4px;
`

const Caption = styled.span`
  color: var(--color-text-2); font-size: 12px;
`

const Link = styled.a`
  color: var(--color-link); font-size: 12px;
`
