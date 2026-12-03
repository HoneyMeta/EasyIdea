/**
 * The Markdown view of chat text: main text, thinking and translation blocks, the OpenCode text
 * parts of the project chat and the reference reader's notes.
 *
 * The block text is cleaned of leaked tool-protocol text when asked, run through the caller's
 * `postProcess` (citation tags) and revealed smoothly while the block streams. The safety plan
 * (renderSafety) then picks full rendering, reduced rendering (no raw HTML) or plain text with a
 * notice for text that could freeze or take over the window. Rendered elements are swapped for the
 * chat's own: links and citations, code blocks, tables with a toolbar, images in the image viewer,
 * SVGs with a preview menu, and formulas get copy buttons.
 */
import 'katex/dist/katex.min.css'
import 'katex/dist/contrib/copy-tex'
import 'katex/dist/contrib/mhchem'
import 'remark-github-blockquote-alert/alert.css'

import ImageViewer from '@renderer/components/ImageViewer'
import { useSettings } from '@renderer/hooks/useSettings'
import { useSmoothStream } from '@renderer/hooks/useSmoothStream'
import type { MathEngine } from '@renderer/types'
import type { MainTextMessageBlock, ThinkingMessageBlock, TranslationMessageBlock } from '@renderer/types/newMessage'
import { maybeSanitizeAssistantVisibleText } from '@renderer/utils/assistantVisibleText'
import { removeSvgEmptyLines } from '@renderer/utils/formats'
import { processLatexBrackets } from '@renderer/utils/markdown'
import { omit } from 'lodash'
import type { ComponentProps } from 'react'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown, { type Components } from 'react-markdown'
import styled from 'styled-components'

import CodeBlock from './CodeBlock'
import { decorateFormulas } from './formulaCopyButtons'
import Link from './Link'
import { BLOCKED_ELEMENTS, linkPolicy, rehypePlugins, remarkPlugins, usesKnownHtml } from './markdownPipeline'
import MarkdownSvgRenderer from './MarkdownSvgRenderer'
import { createMarkdownRenderPlan } from './renderSafety'
import Table from './Table'

type TextBlock = MainTextMessageBlock | TranslationMessageBlock | ThinkingMessageBlock

interface Props {
  block: TextBlock
  /** Applied to the visible text on every update, e.g. to turn citation marks into tags. */
  postProcess?(text: string): string
  /** Remove leaked tool-call protocol and hidden context from the text. */
  sanitizeProtocolText?: boolean
  forceCodeImageTools?: boolean
  /** Render math even when the math engine setting is "none". */
  forceMathRendering?: boolean
  forceMathEngine?: 'KaTeX' | 'MathJax'
  forceMathSingleDollar?: boolean
}

/**
 * The text to show for a block: its content prepared for display, fed to the smooth-stream hook as
 * it grows. A new block, or text that no longer continues what was shown, starts over.
 */
function useShownText(block: TextBlock, prepare: (raw: string) => string) {
  const [shown, setShown] = useState(() => prepare(block.content))
  const [streamFinished, setStreamFinished] = useState(block.status === 'success')
  const previous = useRef({ id: block.id, content: block.content })
  const firstText = block.content
  const stream = useSmoothStream({
    onUpdate: (raw) => setShown(prepare(raw)),
    streamDone: streamFinished,
    initialText: firstText
  })
  const { addChunk, reset: restart } = stream

  useEffect(() => {
    const next = block.content || ''
    const before = previous.current.content || ''
    const startsOver = block.id !== previous.current.id || (before && next && !next.startsWith(before))
    if (startsOver) restart(next)
    else if (next.length > before.length) addChunk(next.slice(before.length))
    previous.current = { id: block.id, content: next }
    setStreamFinished(block.status !== 'streaming')
  }, [addChunk, restart, block.id, block.content, block.status])

  return shown
}

/** Props react-markdown gives a replacement element: the element's own plus the hast `node`. */
type ElementProps<Tag extends 'img' | 'pre' | 'p'> = ComponentProps<Tag> & { node?: any }

/** The element's own props, without the hast node react-markdown adds. */
const ownProps = (props: { node?: unknown }): any => omit(props, 'node')

const IMAGE_BOX = { maxWidth: 500, maxHeight: 500 }
const UNCLIPPED = { overflow: 'visible' } as const

function ChatImage(props: ElementProps<'img'>) {
  const src = String(props.src || '').trim()
  if (!src) return null
  return <ImageViewer style={IMAGE_BOX} {...ownProps(props)} src={src} />
}

/** A paragraph holding an image becomes a div, since the image viewer renders block content. */
function ChatParagraph(props: ElementProps<'p'>) {
  const holdsImage = props.node?.children?.some((child: any) => child.tagName === 'img')
  return holdsImage ? <div {...ownProps(props)} /> : <p {...ownProps(props)} />
}

/** The element replacements; stable per block so react-markdown keeps the rendered components. */
function chatElements(blockId: string, forceCodeImageTools: boolean): Partial<Components> {
  return {
    a: Link as any,
    code: (props: any) => <CodeBlock {...props} blockId={blockId} forceCodeImageTools={forceCodeImageTools} />,
    table: (props: any) => <Table {...props} blockId={blockId} />,
    img: ChatImage,
    pre: (props: ElementProps<'pre'>) => <pre style={UNCLIPPED} {...ownProps(props)} />,
    p: ChatParagraph,
    svg: MarkdownSvgRenderer as any
  }
}

/** How footnotes render: an h4 heading and an empty back link. */
const FOOTNOTE_LAYOUT = { footnoteLabelTagName: 'h4', footnoteBackContent: ' ' } as const

function Markdown({
  block,
  postProcess,
  sanitizeProtocolText = false,
  forceCodeImageTools = false,
  forceMathRendering = false,
  forceMathEngine,
  forceMathSingleDollar
}: Props) {
  const { t } = useTranslation()
  const settings = useSettings()
  const rootRef = useRef<HTMLDivElement>(null)

  const prepare = (raw: string) => {
    const visible = maybeSanitizeAssistantVisibleText(raw, sanitizeProtocolText)
    return postProcess ? postProcess(visible) : visible
  }
  const shown = useShownText(block, prepare)
  const text = block.status === 'paused' && !block.content ? t('message.chat.completion.paused') : shown

  const plan = useMemo(() => createMarkdownRenderPlan(text), [text])
  const plain = plan.mode === 'plain'
  const engine: MathEngine = forceMathEngine || settings.mathEngine
  const mathOn = !plain && (forceMathRendering || engine !== 'none')
  const singleDollar = forceMathSingleDollar ?? settings.mathEnableSingleDollar
  const source = useMemo(
    () => (plan.mode === 'plain' ? plan.content : removeSvgEmptyLines(processLatexBrackets(plan.content))),
    [plan]
  )

  const parsing = useMemo(() => remarkPlugins({ on: mathOn, singleDollar }), [mathOn, singleDollar])
  const rendering = useMemo(
    () =>
      rehypePlugins({
        rawHtml: plan.mode === 'full' && usesKnownHtml(source),
        headingPrefix: `heading-${block.id}`,
        math: mathOn ? engine : null
      }),
    [block.id, engine, mathOn, plan.mode, source]
  )
  const elements = useMemo(() => chatElements(block.id, forceCodeImageTools), [block.id, forceCodeImageTools])

  useEffect(() => {
    if (mathOn && rootRef.current) decorateFormulas(rootRef.current, t('common.copy'))
  }, [mathOn, source, t])

  return (
    <div className="markdown" ref={rootRef}>
      {plan.notice && <SafetyNotice>{plan.notice}</SafetyNotice>}
      {plain ? (
        <PlainText>{source}</PlainText>
      ) : (
        <ReactMarkdown
          remarkPlugins={parsing}
          rehypePlugins={rendering}
          components={elements}
          disallowedElements={BLOCKED_ELEMENTS}
          urlTransform={linkPolicy}
          remarkRehypeOptions={{ ...FOOTNOTE_LAYOUT, footnoteLabel: t('common.footnotes') }}>
          {source}
        </ReactMarkdown>
      )}
    </div>
  )
}

const SafetyNotice = styled.div`
  margin-bottom: 10px; padding: 8px 10px; border-radius: 10px;
  background: rgba(255, 183, 77, 0.12); color: var(--color-text-2); font-size: 12px; line-height: 1.5;
`

const PlainText = styled.pre`
  margin: 0; white-space: pre-wrap; word-break: break-word; font: inherit; color: inherit;
`

const MemoMarkdown = memo(Markdown)
export default MemoMarkdown
