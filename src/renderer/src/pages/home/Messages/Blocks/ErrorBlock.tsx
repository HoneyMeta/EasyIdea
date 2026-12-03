/**
 * An error block as an alert. HTTP errors (400, 401, 403, 404, 429, 5xx) show the server's message as
 * the title and the status explained below; other errors are named by their locale key (with a link
 * to the provider's settings when the error names a provider), else by their message.
 *
 * Clicking the alert or "inspect" opens the error details, except for paused replies outside developer
 * mode. Closing the alert removes the block from the message after its close animation.
 */
import { ErrorDetailModal } from '@renderer/components/ErrorDetailModal'
import { useSettings } from '@renderer/hooks/useSettings'
import { useTimer } from '@renderer/hooks/useTimer'
import { getHttpMessageLabel, getProviderLabel } from '@renderer/i18n/label'
import { getProviderById } from '@renderer/services/ProviderService'
import { useAppDispatch } from '@renderer/store'
import { removeBlocksThunk } from '@renderer/store/thunk/messageThunk'
import type { ErrorMessageBlock, Message } from '@renderer/types/newMessage'
import { MessageBlockStatus } from '@renderer/types/newMessage'
import { Alert, Button } from 'antd'
import type { MouseEvent } from 'react'
import { memo, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import styled from 'styled-components'

const LINK_STYLE = { color: 'var(--color-link)' }

const HTTP_STATUSES = new Set([400, 401, 403, 404, 429, 500, 502, 503, 504])

/** Time the alert takes to close before its block goes. */
const CLOSE_ANIMATION_MS = 350

type StoredError = Record<string, any> | undefined

/** The error's HTTP status when it is one the alert explains. */
function httpStatusOf(error: StoredError): number | undefined {
  if (!error || !('status' in error || 'statusCode' in error)) return undefined
  const status = error.status || error.statusCode
  return typeof status === 'number' && HTTP_STATUSES.has(status) ? status : undefined
}

/** What the error is, in words: its locale key with the provider linked, its message key, or its message. */
function ErrorWording({ error }: { error: StoredError }) {
  const { t, i18n } = useTranslation()
  const keyed = error && 'i18nKey' in error ? `error.${error.i18nKey}` : ''
  const providerId = error && 'providerId' in error ? error.providerId : undefined

  if (i18n.exists(keyed) && typeof providerId === 'string' && providerId) {
    const target = { to: '/settings/provider', state: { provider: getProviderById(providerId) } }
    const settingsLink = <Link style={LINK_STYLE} {...target} />
    return (
      <Trans
        i18nKey={keyed}
        values={{ provider: getProviderLabel(providerId) }}
        components={{ provider: settingsLink }}
      />
    )
  }

  const messageKey = `error.${error?.message}`
  return <>{i18n.exists(messageKey) ? t(messageKey) : error?.message || ''}</>
}

function ErrorBlock({ block, message }: { block: ErrorMessageBlock; message: Message }) {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const timers = useTimer()
  const developerMode = useSettings().enableDeveloperMode
  const [detailsOpen, setDetailsOpen] = useState(false)
  const error = block.error as StoredError
  const detailsHidden = block.status === MessageBlockStatus.PAUSED && !developerMode
  const httpStatus = httpStatusOf(error)
  const openDetails = () => setDetailsOpen(true)

  const removeBlock = (event: MouseEvent) => {
    event.stopPropagation()
    const remove = () => dispatch(removeBlocksThunk(message.topicId, message.id, [block.id]))
    timers.setTimeoutTimer('onRemoveBlock', remove, CLOSE_ANIMATION_MS)
  }

  return (
    <>
      <ErrorAlert
        message={httpStatus !== undefined ? error?.message : null}
        description={
          httpStatus !== undefined ? getHttpMessageLabel(String(httpStatus)) : <ErrorWording error={error} />
        }
        type="error"
        closable
        onClose={removeBlock}
        onClick={detailsHidden ? undefined : openDetails}
        style={{ cursor: detailsHidden ? 'default' : 'pointer' }}
        action={
          detailsHidden ? null : (
            <Button size="middle" color="default" variant="text" onClick={openDetails}>
              {t('error.inspectButton')}
            </Button>
          )
        }
      />
      {!detailsHidden && (
        <ErrorDetailModal open={detailsOpen} onClose={() => setDetailsOpen(false)} error={block.error} />
      )}
    </>
  )
}

const ErrorAlert = styled(Alert)`
  margin: 0.5rem 0 !important; padding: 10px; font-size: 12px; align-items: center;
  & .ant-alert-close-icon { margin: 5px; }
`

export default memo(ErrorBlock)
