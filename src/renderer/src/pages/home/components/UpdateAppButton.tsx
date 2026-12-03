/**
 * "Update available" in the tab bar, once an update has been downloaded in the background (automatic
 * update checks on, the update not skipped). It opens the update dialog with the release notes.
 */
import { ArrowsClockwise } from '@phosphor-icons/react'
import UpdateDialogPopup from '@renderer/components/Popups/UpdateDialogPopup'
import { useRuntime } from '@renderer/hooks/useRuntime'
import { useSettings } from '@renderer/hooks/useSettings'
import { Button } from 'antd'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

export default function UpdateAppButton() {
  const { t } = useTranslation()
  const update = useRuntime().update
  const checksAutomatically = useSettings().autoCheckUpdate
  if (!update?.downloaded || !checksAutomatically || update.ignore) return null

  return (
    <div>
      <RoundButton
        className="nodrag"
        icon={<ArrowsClockwise />}
        color="primary"
        variant="outlined"
        size="small"
        onClick={() => UpdateDialogPopup.show({ releaseInfo: update.info || null })}>
        {t('button.update_available')}
      </RoundButton>
    </div>
  )
}

const RoundButton = styled(Button)`
  border-radius: 24px; font-size: 12px;
`
