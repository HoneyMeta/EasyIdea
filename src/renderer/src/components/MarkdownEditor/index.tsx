/**
 * A markdown text area beside its live preview (GFM, math, raw HTML), used for model notes. An empty
 * text previews a short example.
 */
import 'katex/dist/katex.min.css'

import type { ChangeEvent, CSSProperties } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import rehypeRaw from 'rehype-raw'
import remarkCjkFriendly from 'remark-cjk-friendly'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import styled from 'styled-components'

type Props = {
  value: string
  onChange(value: string): void
  /** Shown in the empty text area (a default hint otherwise). */ placeholder?: string
  height?: CSSProperties['height']
  autoFocus?: boolean
}

const REMARK = [remarkGfm, remarkCjkFriendly, remarkMath]
const REHYPE = [rehypeRaw, rehypeKatex]

export default function MarkdownEditor({ value, onChange, placeholder, height = '300px', autoFocus = false }: Props) {
  const t = useTranslation().t
  const [draft, setDraft] = useState(value || '')
  useEffect(() => setDraft(value || ''), [value])

  const edit = (event: ChangeEvent<HTMLTextAreaElement>) => {
    setDraft(event.target.value)
    onChange(event.target.value)
  }

  return (
    <Split style={{ height }}>
      <Source
        value={draft}
        onChange={edit}
        placeholder={placeholder ?? t('markdownEditor.placeholder')}
        autoFocus={autoFocus}
      />
      <Preview className="markdown">
        <ReactMarkdown remarkPlugins={REMARK} rehypePlugins={REHYPE}>
          {draft || t('settings.provider.notes.markdown_editor_default_value')}
        </ReactMarkdown>
      </Preview>
    </Split>
  )
}

const Split = styled.div`
  display: flex; width: 100%; overflow: hidden; border: 1px solid var(--color-border); border-radius: 8px;
`

const Source = styled.textarea`
  flex: 1; padding: 12px; border: none; border-right: 1px solid var(--color-border); outline: none; resize: none;
  color: var(--color-text); background-color: var(--color-bg-1); font-family: var(--font-family); font-size: 14px; line-height: 1.5;
  &:focus { outline: none; }
  &::placeholder { color: var(--color-text-3); }
`

const Preview = styled.div`
  flex: 1; padding: 12px; overflow: auto; background-color: var(--color-bg-1);
`
