/**
 * A code block in the editor: a header with the language picker (every language Shiki bundles or has
 * loaded, plus "text") and a copy button, then the editable code.
 */
import { Copy } from '@phosphor-icons/react'
import { DEFAULT_LANGUAGES, getHighlighter, getShiki } from '@renderer/utils/shiki'
import { NodeViewContent, NodeViewWrapper, type ReactNodeViewProps, ReactNodeViewRenderer } from '@tiptap/react'
import { Button, Select, Tooltip } from 'antd'
import { type FC, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

/** Every language the picker can offer, "text" first; the default list when Shiki cannot be loaded. */
async function availableLanguages(): Promise<string[]> {
  try {
    const [shiki, highlighter] = await Promise.all([getShiki(), getHighlighter()])
    return [...new Set(['text', ...Object.keys(shiki.bundledLanguages), ...highlighter.getLoadedLanguages()])]
  } catch {
    return DEFAULT_LANGUAGES
  }
}

const PICKER_STYLE = { minWidth: 90 }

const CodeBlock: FC<ReactNodeViewProps> = ({ node, updateAttributes }) => {
  const copyLabel = useTranslation().t('common.copy')
  const [languages, setLanguages] = useState<string[]>(DEFAULT_LANGUAGES)
  const lang = (node.attrs.language as string | null) || 'text'
  const options = useMemo(() => languages.map((value) => ({ value, label: value })), [languages])

  useEffect(() => {
    let current = true
    void availableLanguages().then((list) => current && setLanguages(list))
    return () => {
      current = false
    }
  }, [])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(node.textContent || '')
    } catch {
      // the clipboard is not available everywhere (insecure contexts)
    }
  }

  return (
    <NodeViewWrapper className="code-block-wrapper">
      <div className="code-block-header">
        <Select
          className="code-block-language-select"
          size="small"
          style={PICKER_STYLE}
          value={lang}
          options={options}
          onChange={(value: string) => updateAttributes({ language: value })}
        />
        <Tooltip title={copyLabel}>
          <Button className="code-block-copy-btn" size="small" type="text" icon={<Copy />} onClick={copy} />
        </Tooltip>
      </div>
      <pre className={'language-' + lang}>
        <NodeViewContent<'code'> as="code" />
      </pre>
    </NodeViewWrapper>
  )
}

export const codeBlockView = ReactNodeViewRenderer(CodeBlock)
