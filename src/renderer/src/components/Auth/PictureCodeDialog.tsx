import { antdLocale, themeConfig } from '@renderer/context/AntdProvider'
import type { PictureCode, SendCodeReply } from '@renderer/services/AuthService'
import store from '@renderer/store'
import { Button, ConfigProvider, Input, type InputRef, Modal, Typography } from 'antd'
import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

const LENGTH = 4
/** Above the privacy lock, which asks for codes too and has the highest z-index there is; the later element wins. */
const ON_TOP = 2147483647

interface Props {
  first: PictureCode
  /** Asks the server again: with an answer, or without one for another picture. */
  request: (answer?: { id: string; answer: string }) => Promise<SendCodeReply>
  onDone: (reply: SendCodeReply) => void
  afterClose: () => void
}

function PictureCodeDialog({ first, request, onDone, afterClose }: Props) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(true)
  const [picture, setPicture] = useState(first)
  const [answer, setAnswer] = useState('')
  const [wrong, setWrong] = useState(false)
  const [busy, setBusy] = useState(false)
  const input = useRef<InputRef>(null)

  const finish = (reply: SendCodeReply) => {
    onDone(reply)
    setOpen(false)
  }

  const ask = async (text?: string) => {
    if (busy) return
    setBusy(true)
    try {
      const reply = await request(text === undefined ? undefined : { id: picture.id, answer: text })
      if (!reply.pictureCode) return finish(reply)
      setPicture(reply.pictureCode)
      setWrong(reply.wrong ?? false)
      setAnswer('')
      input.current?.focus()
    } catch {
      finish({ success: false, message: 'Network error' })
    } finally {
      setBusy(false)
    }
  }

  const complete = answer.trim().length === LENGTH
  const send = () => complete && ask(answer.trim())

  return (
    <Modal
      open={open}
      width={360}
      centered
      zIndex={ON_TOP}
      maskClosable={false}
      title={t('auth.picture_code_title')}
      okText={t('auth.send_code')}
      cancelText={t('common.cancel')}
      okButtonProps={{ disabled: !complete, loading: busy }}
      onOk={send}
      onCancel={() => finish({ success: false, message: t('auth.picture_code_cancelled') })}
      afterOpenChange={(shown) => shown && input.current?.focus()}
      afterClose={afterClose}>
      <Typography.Paragraph type="secondary">{t('auth.picture_code_hint')}</Typography.Paragraph>
      <PictureRow>
        <Picture src={picture.image} alt={t('auth.picture_code_alt')} />
        <Button type="link" size="small" disabled={busy} onClick={() => ask()}>
          {t('auth.picture_code_another')}
        </Button>
      </PictureRow>
      <Input
        ref={input}
        size="large"
        value={answer}
        maxLength={LENGTH}
        autoComplete="off"
        spellCheck={false}
        status={wrong ? 'error' : undefined}
        placeholder={t('auth.picture_code_placeholder')}
        onChange={(event) => {
          setAnswer(event.target.value)
          setWrong(false)
        }}
        onPressEnter={send}
      />
      <Problem role="alert">{wrong ? t('auth.picture_code_wrong') : ''}</Problem>
    </Modal>
  )
}

/**
 * Shows the picture until a code was sent, refused for another reason, or the person gave up. It has a React root of
 * its own: codes are also requested where no popup layer exists (the privacy lock and the mini window).
 */
export function askPictureCode(first: PictureCode, request: Props['request']): Promise<SendCodeReply> {
  const { language, userTheme } = store.getState().settings
  const dark = document.body.getAttribute('theme-mode') === 'dark'
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  return new Promise((resolve) => {
    root.render(
      <ConfigProvider locale={antdLocale(language)} theme={themeConfig(dark, userTheme.colorPrimary)}>
        <PictureCodeDialog
          first={first}
          request={request}
          onDone={resolve}
          afterClose={() =>
            // not while React is still rendering this root
            setTimeout(() => {
              root.unmount()
              host.remove()
            })
          }
        />
      </ConfigProvider>
    )
  })
}

const PictureRow = styled.div`
  display: flex; align-items: center; gap: 8px; margin-bottom: 12px;
`

const Picture = styled.img`
  width: 168px; height: 60px; border-radius: 6px;
`

const Problem = styled.div`
  min-height: 22px; margin-top: 4px; color: var(--color-error);
`
