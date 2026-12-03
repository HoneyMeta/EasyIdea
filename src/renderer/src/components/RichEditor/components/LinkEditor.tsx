/**
 * The box for editing a hovered link: its text and address, Remove, Cancel and Save (Mod+Enter saves,
 * Escape cancels). It opens just below the link and closes on a mouse press anywhere but the box or a
 * link.
 */
import { useTheme } from '@renderer/context/ThemeProvider'
import { Button, Flex, Input, type InputRef } from 'antd'
import type { CSSProperties, FC, KeyboardEvent } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

export type LinkEditorProps = {
  visible: boolean
  position: { x: number; y: number } | null
  link: { href: string; text: string }
} & { onSave(href: string, text: string): void; onRemove(): void; onCancel(): void; showRemove?: boolean }

/** Waits this long before focusing the first field and before listening for outside presses. */
const SETTLE_MS = 100

const Field = styled.div`
  margin-bottom: 8px;
  label { display: block; margin-bottom: 4px; font-size: 12px; font-weight: 600; }
`

const LinkEditor: FC<LinkEditorProps> = ({
  visible,
  position,
  link,
  onSave,
  onRemove,
  onCancel,
  showRemove = true
}) => {
  const { t } = useTranslation()
  const dark = useTheme().theme === 'dark'
  const [draft, setDraft] = useState({ href: link.href || '', text: link.text || '' })
  const box = useRef<HTMLDivElement>(null)
  const firstField = useRef<InputRef>(null)

  // every opening starts from the hovered link
  useEffect(() => {
    if (visible) setDraft({ href: link.href || '', text: link.text || '' })
  }, [visible, link.href, link.text])

  useEffect(() => {
    if (visible && firstField.current) setTimeout(() => firstField.current?.focus(), SETTLE_MS)
  }, [visible])

  useEffect(() => {
    if (!visible) return
    const pressed = ({ target }: MouseEvent) => {
      const element = target as HTMLElement
      const inside =
        box.current?.contains(element) || element.closest('a[href]') || element.closest('[data-link-editor]')
      if (!inside) onCancel()
    }
    setTimeout(() => document.addEventListener('mousedown', pressed), SETTLE_MS)
    return () => document.removeEventListener('mousedown', pressed)
  }, [visible, onCancel])

  const href = draft.href.trim()
  const text = draft.text.trim()
  const complete = Boolean(href && text)
  const save = () => complete && onSave(href, text)

  const keys = (event: KeyboardEvent) => {
    const saving = event.key === 'Enter' && (event.metaKey || event.ctrlKey)
    if (!saving && event.key !== 'Escape') return
    event.preventDefault()
    if (saving) save()
    else onCancel()
  }

  if (!visible || !position) return null

  const frame: CSSProperties = {
    position: 'fixed',
    left: position.x,
    // a little below the link
    top: position.y + 25,
    zIndex: 1000,
    width: 320,
    maxWidth: '90vw',
    padding: 12,
    borderRadius: 8,
    background: dark ? 'var(--color-background-soft, #222222)' : 'white',
    border: `1px solid ${dark ? 'var(--color-border, #ffffff19)' : '#d9d9d9'}`,
    boxShadow: dark ? '0 4px 12px rgba(0, 0, 0, 0.3)' : '0 4px 12px rgba(0,0,0,0.15)'
  }
  const say = (key: string) => t(`richEditor.link.${key}`)

  return (
    <div style={frame} ref={box} data-link-editor onKeyDown={keys}>
      <Field>
        <label>{say('text')}</label>
        <Input
          ref={firstField}
          size="small"
          value={draft.text}
          placeholder={say('textPlaceholder')}
          onChange={(event) => setDraft((current) => ({ ...current, text: event.target.value }))}
        />
      </Field>
      <Field>
        <label>{say('url')}</label>
        <Input
          size="small"
          value={draft.href}
          placeholder="https://example.com"
          onChange={(event) => setDraft((current) => ({ ...current, href: event.target.value }))}
        />
      </Field>
      <Flex justify="space-between" align="center">
        <div>
          {showRemove ? (
            <Button size="small" type="text" danger style={{ padding: '0 8px' }} onClick={onRemove}>
              {say('remove')}
            </Button>
          ) : null}
        </div>
        <Flex gap={6}>
          <Button size="small" onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button size="small" type="primary" disabled={!complete} onClick={save}>
            {t('common.save')}
          </Button>
        </Flex>
      </Flex>
    </div>
  )
}

export default LinkEditor
