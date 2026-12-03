/**
 * Edits a sent user message in place: a text area that grows with its text (between `minRows` and
 * `maxRows`), focused with the caret at the end, plus cancel and send buttons. Escape cancels; the
 * send shortcut from the settings sends. `onSubmit` may throw to keep the editor open; it reports
 * its own errors.
 */
import { useSettings } from '@renderer/hooks/useSettings'
import { isSendMessageKeyPressed } from '@renderer/utils/input'
import type { KeyboardEvent } from 'react'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

type Variant = 'default' | 'research-claw'

type Props = {
  className?: string
  disabled?: boolean
  initialValue: string
  maxRows?: number
  minRows?: number
  onCancel: () => void
  onSubmit: (value: string) => void | Promise<void>
  placeholder?: string
  submitting?: boolean
  variant?: Variant
}

const px = (value: string) => Number.parseFloat(value) || 0

/** Fits the text area's height to its text, within the given rows; scrolls beyond the last row. */
function fitRows(area: HTMLTextAreaElement, rows: { min: number; max: number }, fontSize: number) {
  area.style.height = 'auto'
  const style = window.getComputedStyle(area)
  const line = px(style.lineHeight) || fontSize * 1.45
  const padding = px(style.paddingTop) + px(style.paddingBottom)
  const [lowest, highest] = [line * rows.min + padding, line * rows.max + padding]
  area.style.height = `${Math.max(lowest, Math.min(area.scrollHeight, highest))}px`
  area.style.overflowY = area.scrollHeight > highest ? 'auto' : 'hidden'
}

function InlineUserMessageEditor(props: Props) {
  const { className, disabled = false, initialValue, maxRows = 12, minRows = 2, onCancel, onSubmit } = props
  const { placeholder, submitting = false, variant = 'default' } = props
  const { t } = useTranslation()
  const { enableSpellCheck, fontSize, messageFont, sendMessageShortcut } = useSettings()
  const [text, setText] = useState(initialValue)
  // a new message to edit replaces the draft
  const [editing, setEditing] = useState(initialValue)
  if (editing !== initialValue) {
    setEditing(initialValue)
    setText(initialValue)
  }
  const area = useRef<HTMLTextAreaElement | null>(null)
  const cannotSend = disabled || submitting || text.trim() === ''

  const fit = useCallback(() => {
    if (area.current) fitRows(area.current, { min: minRows, max: maxRows }, fontSize)
  }, [minRows, maxRows, fontSize])

  useEffect(() => {
    fit()
  }, [fit, text])

  // once shown: focus with the caret after the last character
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const element = area.current
      if (!element) return
      element.focus()
      element.setSelectionRange(element.value.length, element.value.length)
      fit()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [fit])

  const send = useCallback(async () => {
    if (cannotSend) return
    try {
      await onSubmit(text)
    } catch {
      // the caller has shown the error and keeps the editor open
    }
  }, [cannotSend, onSubmit, text])

  const onKeys = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      onCancel()
    } else if (
      event.key === 'Enter' &&
      !event.nativeEvent.isComposing &&
      isSendMessageKeyPressed(event, sendMessageShortcut)
    ) {
      event.preventDefault()
      void send()
    }
  }

  const font = messageFont === 'serif' ? 'var(--font-family-serif)' : 'var(--font-family)'

  return (
    <Frame className={className} $variant={variant}>
      <TextArea
        ref={area}
        {...{ value: text, placeholder, spellCheck: enableSpellCheck, disabled: disabled || submitting }}
        aria-label={t('inlineMessageEditor.ariaLabel')}
        style={{ fontFamily: font, fontSize }}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeys}
      />
      <Buttons>
        <QuietButton type="button" disabled={submitting} onClick={onCancel}>
          {t('common.cancel')}
        </QuietButton>
        <SendButton type="button" disabled={cannotSend} onClick={() => void send()}>
          {t(submitting ? 'inlineMessageEditor.sending' : 'inlineMessageEditor.send')}
        </SendButton>
      </Buttons>
    </Frame>
  )
}

const claw = (variant: Variant, inClaw: string, elsewhere: string) => (variant === 'research-claw' ? inClaw : elsewhere)

const Frame = styled.div<{ $variant: Variant }>`
  display: flex; flex-direction: column; gap: 10px; align-self: flex-end; box-sizing: border-box;
  width: fit-content; min-width: min(360px, 100%);
  max-width: ${({ $variant }) => claw($variant, 'min(86%, 680px)', 'min(100%, 760px)')};
  margin-top: ${({ $variant }) => claw($variant, '12px', '8px')}; padding: 10px;
  border: 1px solid color-mix(in srgb, var(--color-border) 82%, var(--color-text-3) 18%);
  border-radius: ${({ $variant }) => claw($variant, '15px 15px 6px 15px', '12px')};
  background: color-mix(in srgb, var(--color-background-soft) 88%, var(--color-border) 12%);
  color: var(--color-text-1); box-shadow: 0 8px 22px rgba(15, 23, 42, 0.08); -webkit-app-region: no-drag;
  body[theme-mode='dark'] & {
    border-color: color-mix(in srgb, var(--color-border) 72%, var(--color-text-3) 28%);
    background: color-mix(in srgb, var(--color-background-soft) 78%, var(--color-border) 22%);
    box-shadow: 0 10px 24px rgba(0, 0, 0, 0.2);
  }
`

const TextArea = styled.textarea`
  display: block; box-sizing: border-box; width: 100%; min-width: 0; padding: 4px 4px 0;
  border: 0; outline: 0; resize: none; background: transparent; color: inherit; line-height: 1.5;
  white-space: pre-wrap; overflow-wrap: break-word; word-break: break-word;
  &::placeholder { color: var(--color-text-3); }
  &:disabled { opacity: 0.72; cursor: default; }
`

const Buttons = styled.div`
  display: flex; justify-content: flex-end; align-items: center; gap: 8px; width: 100%; min-width: 0;
`

const ButtonBase = styled.button`
  height: 30px; min-width: 58px; padding: 0 13px; border-radius: 8px; cursor: pointer;
  font-size: 13px; font-weight: 500; line-height: 28px; letter-spacing: 0;
  transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease, opacity 0.16s ease;
  &:disabled { opacity: 0.55; cursor: default; }
`

const QuietButton = styled(ButtonBase)`
  border: 1px solid transparent; background: transparent; color: var(--color-text-2);
  &:hover:not(:disabled) { color: var(--color-text-1); background: var(--color-background-mute); }
`

const SendButton = styled(ButtonBase)`
  border: 1px solid color-mix(in srgb, var(--color-text-1) 86%, var(--color-border) 14%);
  color: var(--color-background); background: var(--color-text-1);
  &:hover:not(:disabled) { color: #fff; background: var(--color-primary); border-color: var(--color-primary); }
`

export default memo(InlineUserMessageEditor)
