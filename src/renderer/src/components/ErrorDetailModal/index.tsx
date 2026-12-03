/**
 * "Error details" dialog of failed messages and connection checks: a diagnostic header (name and
 * status as a badge, the message), then every detail the error carries, with request and response
 * bodies in code viewers and the AI SDK cause highlighted as JSON. The details can be copied.
 */
import CodeViewer from '@renderer/components/CodeViewer'
import { useCodeStyle } from '@renderer/context/CodeStyleProvider'
import type { SerializedAiSdkError, SerializedError } from '@renderer/types/error'
import { isSerializedAiSdkError, isSerializedAiSdkErrorUnion, isSerializedError } from '@renderer/types/error'
import { formatAiSdkError, formatError, safeToString } from '@renderer/utils/error'
import { parseDataUrl } from '@shared/utils'
import { Button, Modal } from 'antd'
import type { TFunction } from 'i18next'
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { AI_SDK_FIELDS, type ErrorField, LARGE_VALUE_LIMIT } from './fields'
import * as S from './styles'

interface ErrorDetailModalProps {
  open: boolean
  onClose: () => void
  error?: SerializedError
}

/** A value fit for display: base64 data URLs are replaced, other very long text is cut. */
function shortened(value: string, t: TFunction) {
  const base64 = parseDataUrl(value)?.isBase64 ?? false
  if (!value || value.length <= LARGE_VALUE_LIMIT) return { shown: value, cut: false, base64 }
  if (base64) return { shown: `[${t('error.base64DataTruncated')}]`, cut: true, base64 }
  return { shown: `${value.slice(0, LARGE_VALUE_LIMIT)}\n\n... [${t('error.truncated')}]`, cut: true, base64 }
}

/** One labelled detail; `cut` adds the "truncated" badge to the label. */
function Detail({ label, cut, children }: { label: string; cut?: boolean; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <S.Detail>
      <S.Label>
        {label}:{cut && <S.CutBadge>{t('error.truncatedBadge')}</S.CutBadge>}
      </S.Label>
      {children}
    </S.Detail>
  )
}

const viewer = (value: string) => <CodeViewer value={value} className="source-view" language="json" expanded />

function FieldDetail({ field, value }: { field: ErrorField; value: string | number }) {
  const { t } = useTranslation()
  const label = t(field.label)
  if (field.kind === 'text') return <Detail label={label}>{<S.Value>{value}</S.Value>}</Detail>
  if (field.kind === 'code') return <Detail label={label}>{viewer(String(value))}</Detail>
  const { shown, cut, base64 } = shortened(String(value), t)
  return (
    <Detail label={label} cut={cut}>
      {base64 ? <S.Value>{shown}</S.Value> : viewer(shown)}
    </Detail>
  )
}

/** Name, message and stack: what every error has. */
function BasicDetails({ error }: { error: SerializedError }) {
  const { t } = useTranslation()
  return (
    <>
      {error.name && (
        <Detail label={t('error.name')}>
          <S.Value>{error.name}</S.Value>
        </Detail>
      )}
      {error.message && (
        <Detail label={t('error.message')}>
          <S.Value>{error.message}</S.Value>
        </Detail>
      )}
      {error.stack && (
        <Detail label={t('error.stack')}>
          <S.Stack>
            <pre>{error.stack}</pre>
          </S.Stack>
        </Detail>
      )}
    </>
  )
}

/** The AI SDK cause, pretty-printed and highlighted when it is JSON (rendered after a tick). */
function Cause({ cause }: { cause: string }) {
  const { t } = useTranslation()
  const { highlightCode } = useCodeStyle()
  const [html, setHtml] = useState('')
  const [cut, setCut] = useState(false)

  useEffect(() => {
    let current = true
    const show = (markup: string) => current && setHtml(markup)
    const timer = setTimeout(async () => {
      const { shown, cut, base64 } = shortened(cause, t)
      setCut(cut)
      if (base64) return show(shown)
      let pretty: string
      try {
        pretty = JSON.stringify(JSON.parse(shown || '{}'), null, 2)
      } catch {
        return show(shown)
      }
      try {
        show(await highlightCode(pretty, 'json'))
      } catch {
        show(shown)
      }
    }, 0)
    return () => {
      current = false
      clearTimeout(timer)
    }
    // the translations only matter for the truncation notes
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [cause, highlightCode])

  return (
    <Detail label={t('error.cause')} cut={cut}>
      <S.Value>
        <div
          className="markdown [&_pre]:!bg-transparent [&_pre_span]:whitespace-pre-wrap"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </S.Value>
    </Detail>
  )
}

function Details({ error }: { error?: SerializedError }) {
  const { t } = useTranslation()
  if (!error) return <div>{t('error.unknown')}</div>
  if (!isSerializedAiSdkErrorUnion(error)) {
    return (
      <S.List>
        <BasicDetails error={error} />
      </S.List>
    )
  }
  const none = t('common.none')
  const cause = (error as SerializedAiSdkError).cause
  return (
    <S.List>
      {AI_SDK_FIELDS.map((field, order) => {
        const value = field.read(error, none)
        return value === undefined ? null : <FieldDetail key={order} field={field} value={value} />
      })}
      <BasicDetails error={error} />
      {cause && <Cause cause={cause} />}
    </S.List>
  )
}

/** Badge (name and HTTP status) and message for the header. */
function summary(error: SerializedError | undefined, t: TFunction) {
  if (!error) return { badge: t('error.unknown'), message: t('error.diagnosticEmpty') }
  const status = String(error.statusCode || '') || String(error.status || '')
  return {
    badge: [error.name, status].filter(Boolean).join(' / ') || t('error.diagnosticBadge'),
    message: error.message || t('error.unknown')
  }
}

function ErrorDetailModal({ open, onClose, error }: ErrorDetailModalProps) {
  const { t } = useTranslation()
  const { badge, message } = summary(error, t)

  const copyDetails = () => {
    if (!error) return
    const asText = isSerializedAiSdkError(error)
      ? formatAiSdkError(error)
      : isSerializedError(error)
        ? formatError(error)
        : safeToString(error)
    void navigator.clipboard.writeText(asText)
    window.toast.info({ title: t('message.copied') })
  }

  return (
    <Modal
      centered
      title={null}
      open={open}
      onCancel={onClose}
      width="80%"
      style={{ maxWidth: '1200px', minWidth: '600px' }}
      footer={[
        <Button key="copy" variant="outlined" color="default" onClick={copyDetails}>
          {t('error.copyDiagnostic')}
        </Button>,
        <Button key="close" type="primary" onClick={onClose}>
          {t('common.close')}
        </Button>
      ]}>
      <S.Shell>
        <S.Intro>
          <S.TitleRow>
            <S.Title>{t('error.diagnosticTitle')}</S.Title>
            <S.Badge>{badge}</S.Badge>
          </S.TitleRow>
          <S.Subtitle>{message}</S.Subtitle>
        </S.Intro>
        <S.Scroll>
          <Details error={error} />
        </S.Scroll>
      </S.Shell>
    </Modal>
  )
}

export { ErrorDetailModal }
export type { ErrorDetailModalProps }
export default ErrorDetailModal
