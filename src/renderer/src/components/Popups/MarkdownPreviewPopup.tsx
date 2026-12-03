/**
 * A markdown document (with KaTeX maths) rendered in a modal, with an export button in the title
 * that saves the markdown source as a .md file.
 */
import { Button, message, Modal } from 'antd'
import MarkdownIt from 'markdown-it'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { renderMarkdownWithKatex } from '../../pages/project/shared/renderMarkdownWithKatex'
import { POPUP_MODAL, topViewPopup, usePopupOpen } from './topViewPopup'

const ID = 'MarkdownPreviewPopup'

const markdownIt = new MarkdownIt({ html: true, breaks: true, linkify: true })

const MODAL_STYLES = {
  content: { borderRadius: 16, padding: 0, overflow: 'hidden' },
  body: { height: '78vh', maxHeight: 'inherit', padding: 0 }
} as const

/** A file name safe on every platform (no path or reserved characters), ending in .md. */
function markdownFileName(wanted: string): string {
  const cleaned = String(wanted || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
  const name = cleaned || 'idea-node'
  return /\.md$/i.test(name) ? name : `${name}.md`
}

interface PreviewProps {
  markdown: string
  title: string
  fileName?: string
  onClosed: () => void
}

function MarkdownPreview({ markdown, title, fileName, onClosed }: PreviewProps) {
  const { t } = useTranslation()
  const [open, close] = usePopupOpen(ID)
  const html = useMemo(() => renderMarkdownWithKatex(markdownIt, markdown), [markdown])

  const exportMarkdown = async () => {
    const filters = [{ name: 'Markdown', extensions: ['md'] }]
    try {
      await window.api.file.save(markdownFileName(fileName || title), markdown, { filters })
    } catch {
      return // the save dialog was cancelled
    }
    message.success(t('markdownPreview.exported'))
  }

  const heading = (
    <Heading>
      <HeadingText>{title}</HeadingText>
      <Button size="small" type="primary" onClick={exportMarkdown}>
        {t('markdownPreview.export')}
      </Button>
    </Heading>
  )

  return (
    <Modal
      {...{ open, title: heading, closable: true, footer: null, width: 820 }}
      {...POPUP_MODAL}
      styles={MODAL_STYLES}
      onCancel={close}
      afterClose={onClosed}>
      <Document dangerouslySetInnerHTML={{ __html: html }} />
    </Modal>
  )
}

const Document = styled.div`
  height: 100%; overflow: auto; padding: 22px 28px 30px;
  color: var(--color-text); background: var(--color-background);
  line-height: 1.72; user-select: text;

  h1, h2, h3, h4 { margin: 1em 0 0.5em; color: var(--color-text); line-height: 1.35; }
  h1 { margin-top: 0; font-size: 24px; }
  h2 { font-size: 19px; }
  h3 { font-size: 16px; }
  p, ul, ol, blockquote { margin: 0.5em 0; }
  table { width: 100%; margin: 12px 0; border-collapse: collapse; }
  th, td { padding: 6px 8px; border: 1px solid var(--color-border); }
  code { padding: 1px 4px; border-radius: 4px; background: var(--color-background-soft); }
`

const Heading = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding-right: 34px;
`

const HeadingText = styled.span`
  min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
`

const MarkdownPreviewPopup = topViewPopup(ID, (closed, markdown: string, title: string, fileName?: string) => (
  <MarkdownPreview markdown={markdown} title={title} fileName={fileName} onClosed={closed} />
))

export default MarkdownPreviewPopup
