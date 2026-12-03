import { PushPin, PushPinSlash, Sparkle, Translate, X } from '@phosphor-icons/react'
import type { ModernAiProviderConfig } from '@renderer/aiCore/index_new'
import AiProviderNew from '@renderer/aiCore/index_new'
import { isValidModel } from '@renderer/config/models'
import { supportsIncrementalTextDelta } from '@renderer/config/models/utils'
import { renderMarkdownWithKatex } from '@renderer/pages/project/shared/renderMarkdownWithKatex'
import {
  getDefaultAssistant,
  getDefaultModel,
  getProviderByModel,
  getQuickModel
} from '@renderer/services/AssistantService'
import { translateReferenceReaderSelection } from '@renderer/services/ReferenceReaderService'
import type { StreamTextParams } from '@renderer/types/aiCoreTypes'
import type { Chunk } from '@renderer/types/chunk'
import { ChunkType } from '@renderer/types/chunk'
import type { TFunction } from 'i18next'
import MarkdownIt from 'markdown-it'
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import styled, { keyframes } from 'styled-components'

type SelectionAction = 'explain' | 'translate'
type CardStatus = 'error' | 'loading' | 'success'

type SelectionSnapshot = {
  context: string
  selectedText: string
  x: number
  y: number
}

type ResultCardState = SelectionSnapshot & {
  action: SelectionAction
  content: string
  id: string
  pinned: boolean
  status: CardStatus
}

type ActiveRequest = {
  abort: () => void
}

type DragState = {
  cardId: string
  originClientX: number
  originClientY: number
  originX: number
  originY: number
}

type Props = {
  children: ReactNode
}

const MENU_WIDTH = 132
const CARD_WIDTH = 360
const CARD_HEIGHT = 260
const EDGE_PADDING = 12
const MAX_SELECTED_TEXT_CHARS = 16_000
const MAX_CONTEXT_CHARS = 3_200
const TEXT_BLOCK_SELECTOR = 'p, li, blockquote, pre, td, th, h1, h2, h3, h4, h5, h6'
const resultMarkdown = new MarkdownIt({ html: true, breaks: true, linkify: true })
let floatingCardPaintRequested = false

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

function normalizeInlineText(text: string) {
  return text.replace(/\s+/g, ' ').trim()
}

function normalizeSelectedText(text: string) {
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/\s+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function getElementFromNode(node: Node | null) {
  if (!node) {
    return null
  }
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
}

function containsNode(root: HTMLElement, node: Node | null) {
  const element = getElementFromNode(node)
  return !!element && root.contains(element)
}

function isEditableTarget(target: EventTarget | null) {
  const element = target instanceof Element ? target : null
  if (!element) {
    return false
  }
  return !!element.closest('input, textarea, select, [contenteditable="true"], .easyidea-message-selection-floating')
}

function getSelectionRect(range: Range) {
  const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0)
  if (rects.length === 0) {
    const rect = range.getBoundingClientRect()
    return rect.width > 0 || rect.height > 0 ? rect : null
  }

  const left = Math.min(...rects.map((rect) => rect.left))
  const right = Math.max(...rects.map((rect) => rect.right))
  const top = Math.min(...rects.map((rect) => rect.top))
  const bottom = Math.max(...rects.map((rect) => rect.bottom))
  return {
    bottom,
    height: bottom - top,
    left,
    right,
    top,
    width: right - left
  } as DOMRect
}

function getMenuPosition(rect: DOMRect) {
  const centeredX = rect.left + rect.width / 2 - MENU_WIDTH / 2
  const left = clamp(centeredX, EDGE_PADDING, window.innerWidth - MENU_WIDTH - EDGE_PADDING)
  const preferredTop = rect.top - 46
  const top =
    preferredTop < EDGE_PADDING
      ? clamp(rect.bottom + 8, EDGE_PADDING, window.innerHeight - 44 - EDGE_PADDING)
      : preferredTop

  return { x: left, y: top }
}

function getCardPosition(snapshot: SelectionSnapshot, offsetIndex: number) {
  const cardWidth = Math.min(CARD_WIDTH, window.innerWidth - EDGE_PADDING * 2)
  const offset = Math.min(offsetIndex, 3) * 18
  const preferredX = snapshot.x + MENU_WIDTH / 2 - cardWidth / 2 + offset
  const belowY = snapshot.y + 50 + offset
  const aboveY = snapshot.y - CARD_HEIGHT - 10 - offset
  const preferredY = belowY + CARD_HEIGHT > window.innerHeight - EDGE_PADDING ? aboveY : belowY

  return {
    x: clamp(preferredX, EDGE_PADDING, window.innerWidth - cardWidth - EDGE_PADDING),
    y: clamp(preferredY, EDGE_PADDING, window.innerHeight - 96)
  }
}

function getTextBlocks(root: HTMLElement) {
  const blocks = Array.from(root.querySelectorAll<HTMLElement>(TEXT_BLOCK_SELECTOR))
    .map((element) => normalizeInlineText(element.innerText || element.textContent || ''))
    .filter(Boolean)

  if (blocks.length > 0) {
    return blocks
  }

  return (root.innerText || root.textContent || '')
    .split(/\n{2,}|\r?\n/)
    .map(normalizeInlineText)
    .filter(Boolean)
}

function buildFallbackContext(root: HTMLElement, selectedText: string) {
  const fullText = normalizeInlineText(root.innerText || root.textContent || '')
  const normalizedSelected = normalizeInlineText(selectedText)
  if (!fullText || !normalizedSelected) {
    return normalizedSelected
  }

  const index = fullText.indexOf(normalizedSelected)
  if (index === -1) {
    return fullText.slice(0, MAX_CONTEXT_CHARS)
  }

  const sideLength = Math.max(600, Math.floor((MAX_CONTEXT_CHARS - normalizedSelected.length) / 2))
  const before = fullText.slice(Math.max(0, index - sideLength), index).trim()
  const after = fullText.slice(index + normalizedSelected.length, index + normalizedSelected.length + sideLength).trim()

  return [before, `【选中文本】${normalizedSelected}`, after].filter(Boolean).join('\n\n')
}

function buildSelectionContext(root: HTMLElement, selectedText: string) {
  const normalizedSelected = normalizeInlineText(selectedText)
  const blocks = getTextBlocks(root)
  const selectedIndex = blocks.findIndex((block) => block.includes(normalizedSelected))

  if (selectedIndex !== -1) {
    return blocks
      .slice(Math.max(0, selectedIndex - 1), Math.min(blocks.length, selectedIndex + 2))
      .join('\n\n')
      .slice(0, MAX_CONTEXT_CHARS)
  }

  return buildFallbackContext(root, selectedText)
}

function buildExplainPrompt(selectedText: string, context: string) {
  return [
    '请解释用户选中的文本。',
    '只输出最终给用户看的简短解释，可以使用 Markdown/LaTeX。',
    '如果选中文本只是短词或短语，请结合上下文解释它在这里的含义、作用和可能的术语含义。',
    '不要复述本提示词，不要输出工具调用 JSON，也不要添加“以下是解释”这类前缀。',
    '',
    '【上下文】',
    context || selectedText,
    '',
    '【选中文本】',
    selectedText
  ].join('\n')
}

function stripMarkdownFence(text: string) {
  const trimmed = text.trim()
  const match = trimmed.match(/^```(?:json|markdown|md|text)?\s*([\s\S]*?)\s*```$/i)
  return match?.[1]?.trim() || trimmed
}

function extractStructuredContent(rawText: string) {
  const text = stripMarkdownFence(rawText)
  if (!text) {
    return ''
  }

  const tagged = text.match(/<easyidea_selection_result>([\s\S]*?)<\/easyidea_selection_result>/i)
  if (tagged?.[1]?.trim()) {
    return tagged[1].trim()
  }

  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    const content = parsed.content || parsed.explanation || parsed.result || parsed.final
    return typeof content === 'string' ? content.trim() : ''
  } catch {
    return ''
  }
}

function extractFallbackDisplayText(rawText: string) {
  const structured = extractStructuredContent(rawText)
  if (structured) {
    return structured
  }

  const text = rawText.trim()
  if (!text) {
    return ''
  }

  if (text.includes('【上下文】') || text.includes('【选中文本】')) {
    return ''
  }

  return text
}

function getActionTitle(action: SelectionAction, t: TFunction) {
  return action === 'translate' ? t('opencode.selection.translate') : t('opencode.selection.explain')
}

function getLoadingText(action: SelectionAction, t: TFunction) {
  return action === 'translate' ? t('opencode.selection.translatingLoading') : t('opencode.selection.explainingLoading')
}

function createCardId(action: SelectionAction) {
  return `${action}-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function requestFloatingCardPaint() {
  if (floatingCardPaintRequested) {
    return
  }

  floatingCardPaintRequested = true
  window.requestAnimationFrame(() => {
    floatingCardPaintRequested = false
    void document.documentElement.offsetHeight
    window.dispatchEvent(new Event('resize'))
  })
}

async function generateSelectionExplanation(input: {
  abortSignal: AbortSignal
  context: string
  onText: (text: string) => void
  selectedText: string
  t: TFunction
}) {
  const model = getQuickModel() || getDefaultModel()
  if (!isValidModel(model)) {
    throw new Error(input.t('opencode.selection.noModel'))
  }

  const provider = getProviderByModel(model)
  const baseAssistant = getDefaultAssistant()
  const assistant = {
    ...baseAssistant,
    enableWebSearch: false,
    knowledge_bases: undefined,
    mcpServers: undefined,
    model,
    prompt: '你是 EasyIdea 的消息选中文本解释助手，只做简短、准确、上下文相关的解释。',
    settings: {
      ...baseAssistant.settings,
      streamOutput: true
    }
  }
  const ai = new AiProviderNew(model, provider)
  const shouldAccumulateText = supportsIncrementalTextDelta(model)
  let streamedText = ''
  let streamError: Error | null = null

  const params: StreamTextParams = {
    system: assistant.prompt,
    prompt: buildExplainPrompt(input.selectedText, input.context)
  }
  const config: ModernAiProviderConfig = {
    abortSignal: input.abortSignal,
    assistant,
    callType: 'selection-explain',
    enableGenerateImage: false,
    enableReasoning: false,
    enableUrlContext: false,
    enableWebSearch: false,
    isImageGenerationEndpoint: false,
    isPromptToolUse: false,
    isSupportedToolUse: false,
    moduleKey: 'research',
    onChunk: (chunk: Chunk) => {
      if (chunk.type === ChunkType.TEXT_DELTA) {
        const nextText = chunk.text || ''
        streamedText = shouldAccumulateText ? nextText : streamedText + nextText
        const displayText = extractFallbackDisplayText(streamedText)
        if (displayText) {
          input.onText(displayText)
        }
        return
      }

      if (chunk.type === ChunkType.TEXT_COMPLETE) {
        streamedText = chunk.text || streamedText
        const displayText = extractFallbackDisplayText(streamedText)
        if (displayText) {
          input.onText(displayText)
        }
        return
      }

      if (chunk.type === ChunkType.ERROR) {
        streamError = chunk.error instanceof Error ? chunk.error : new Error(String(chunk.error))
      }
    },
    streamOutput: true,
    surface: 'research-claw'
  }

  const result = await ai.completions(model.id, params, config)
  if (streamError) {
    throw streamError
  }

  const finalText = extractFallbackDisplayText(result.getText?.() || streamedText)
  return finalText
}

type SelectionResultCardProps = {
  card: ResultCardState
  onClose: (cardId: string) => void
  onStartDrag: (event: ReactMouseEvent<HTMLDivElement>, card: ResultCardState) => void
  onTogglePinned: (cardId: string) => void
}

function SelectionResultCard({ card, onClose, onStartDrag, onTogglePinned }: SelectionResultCardProps) {
  const { t } = useTranslation()
  const renderedContent = useMemo(() => renderMarkdownWithKatex(resultMarkdown, card.content || ''), [card.content])

  return (
    <ResultCard id={card.id} className="easyidea-message-selection-floating" style={{ left: card.x, top: card.y }}>
      <ResultCardHeader onMouseDown={(event) => onStartDrag(event, card)}>
        <ResultCardTitle>
          {card.action === 'translate' ? <Translate size={15} /> : <Sparkle size={15} weight="fill" />}
          <span>{getActionTitle(card.action, t)}</span>
        </ResultCardTitle>
        <ResultCardActions>
          <ResultIconButton
            type="button"
            title={card.pinned ? t('opencode.selection.unpin') : t('opencode.selection.pin')}
            aria-label={card.pinned ? t('opencode.selection.unpin') : t('opencode.selection.pin')}
            $active={card.pinned}
            onClick={() => onTogglePinned(card.id)}>
            {card.pinned ? <PushPinSlash size={14} /> : <PushPin size={14} />}
          </ResultIconButton>
          <ResultIconButton
            type="button"
            title={t('opencode.selection.close')}
            aria-label={t('opencode.selection.close')}
            onClick={() => onClose(card.id)}>
            <X size={14} />
          </ResultIconButton>
        </ResultCardActions>
      </ResultCardHeader>
      <SelectedPreview title={card.selectedText}>{card.selectedText}</SelectedPreview>
      <ResultCardBody $status={card.status}>
        {card.status === 'loading' && !card.content.trim() ? (
          <LoadingState>
            <LoadingDots aria-hidden="true">
              <span />
              <span />
              <span />
            </LoadingDots>
            <span>{getLoadingText(card.action, t)}</span>
          </LoadingState>
        ) : (
          <ResultMarkdown
            className="markdown"
            dangerouslySetInnerHTML={{
              __html: renderedContent
            }}
          />
        )}
      </ResultCardBody>
    </ResultCard>
  )
}

export default function MessageSelectionAssistant({ children }: Props) {
  const { t } = useTranslation()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const cardsRef = useRef<ResultCardState[]>([])
  const activeRequestsRef = useRef(new Map<string, ActiveRequest>())
  const dragStateRef = useRef<DragState | null>(null)
  const [menu, setMenu] = useState<SelectionSnapshot | null>(null)
  const [cards, setCards] = useState<ResultCardState[]>([])

  useEffect(() => {
    cardsRef.current = cards
  }, [cards])

  const updateCard = useCallback((cardId: string, patch: Partial<ResultCardState>) => {
    setCards((current) => current.map((card) => (card.id === cardId ? { ...card, ...patch } : card)))
  }, [])

  const updateCardAndPaint = useCallback(
    (cardId: string, patch: Partial<ResultCardState>) => {
      updateCard(cardId, patch)
      requestFloatingCardPaint()
    },
    [updateCard]
  )

  const abortCardRequest = useCallback((cardId: string) => {
    const request = activeRequestsRef.current.get(cardId)
    if (!request) {
      return
    }
    request.abort()
    activeRequestsRef.current.delete(cardId)
  }, [])

  const closeCard = useCallback(
    (cardId: string) => {
      abortCardRequest(cardId)
      setCards((current) => current.filter((card) => card.id !== cardId))
    },
    [abortCardRequest]
  )

  const readSelection = useCallback((): SelectionSnapshot | null => {
    const root = rootRef.current
    const selection = window.getSelection()
    if (!root || !selection || selection.isCollapsed || selection.rangeCount === 0) {
      return null
    }

    if (!containsNode(root, selection.anchorNode) && !containsNode(root, selection.focusNode)) {
      return null
    }

    const selectedText = normalizeSelectedText(selection.toString())
    if (!selectedText || selectedText.length > MAX_SELECTED_TEXT_CHARS) {
      return null
    }

    const range = selection.getRangeAt(0)
    const rect = getSelectionRect(range)
    if (!rect) {
      return null
    }

    const position = getMenuPosition(rect)
    return {
      context: buildSelectionContext(root, selectedText),
      selectedText,
      x: position.x,
      y: position.y
    }
  }, [])

  const refreshMenuFromSelection = useCallback(() => {
    const snapshot = readSelection()
    setMenu(snapshot)
  }, [readSelection])

  const scheduleSelectionRefresh = useCallback(
    (event?: ReactMouseEvent<HTMLDivElement>) => {
      if (isEditableTarget(event?.target || null)) {
        return
      }
      window.setTimeout(refreshMenuFromSelection, 0)
    },
    [refreshMenuFromSelection]
  )

  useEffect(() => {
    if (!menu) {
      return undefined
    }

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target instanceof Node ? event.target : null
      if (
        target &&
        (menuRef.current?.contains(target) ||
          cardsRef.current.some((card) => document.getElementById(card.id)?.contains(target)))
      ) {
        return
      }
      setMenu(null)
    }

    document.addEventListener('mousedown', handlePointerDown, true)
    return () => document.removeEventListener('mousedown', handlePointerDown, true)
  }, [menu])

  useEffect(() => {
    const activeRequests = activeRequestsRef.current
    return () => {
      activeRequests.forEach((request) => request.abort())
      activeRequests.clear()
    }
  }, [])

  const startTranslate = useCallback(
    async (cardId: string, selectedText: string) => {
      const controller = new AbortController()
      const abortState = { aborted: false, controller }
      activeRequestsRef.current.set(cardId, {
        abort: () => {
          abortState.aborted = true
          controller.abort()
        }
      })

      try {
        const translated = await translateReferenceReaderSelection(selectedText, abortState)
        activeRequestsRef.current.delete(cardId)
        updateCardAndPaint(cardId, {
          content: translated || t('opencode.selection.translateEmpty'),
          status: translated ? 'success' : 'error'
        })
      } catch (error) {
        if (abortState.aborted) {
          return
        }
        activeRequestsRef.current.delete(cardId)
        updateCardAndPaint(cardId, {
          content: error instanceof Error ? error.message : String(error),
          status: 'error'
        })
      }
    },
    [t, updateCardAndPaint]
  )

  const startExplain = useCallback(
    async (cardId: string, selectedText: string, context: string) => {
      const controller = new AbortController()

      activeRequestsRef.current.set(cardId, {
        abort: () => {
          controller.abort()
        }
      })

      let latestText = ''
      try {
        const finalText = await generateSelectionExplanation({
          abortSignal: controller.signal,
          context,
          onText: (text) => {
            latestText = text
            if (!controller.signal.aborted) {
              updateCardAndPaint(cardId, {
                content: text,
                status: 'loading'
              })
            }
          },
          selectedText,
          t
        })

        activeRequestsRef.current.delete(cardId)
        updateCardAndPaint(cardId, {
          content: finalText || latestText || t('opencode.selection.explainEmpty'),
          status: finalText || latestText ? 'success' : 'error'
        })
      } catch (error) {
        if (controller.signal.aborted) {
          return
        }
        activeRequestsRef.current.delete(cardId)
        updateCardAndPaint(cardId, {
          content: error instanceof Error ? error.message : String(error),
          status: 'error'
        })
      }
    },
    [t, updateCardAndPaint]
  )

  const startAction = useCallback(
    (action: SelectionAction) => {
      if (!menu) {
        return
      }

      const pinnedCount = cardsRef.current.filter((card) => card.pinned).length
      const position = getCardPosition(menu, pinnedCount)
      const cardId = createCardId(action)
      const nextCard: ResultCardState = {
        ...menu,
        ...position,
        action,
        content: '',
        id: cardId,
        pinned: false,
        status: 'loading'
      }

      cardsRef.current.filter((card) => !card.pinned).forEach((card) => abortCardRequest(card.id))
      setCards((current) => [...current.filter((card) => card.pinned), nextCard])
      setMenu(null)

      if (action === 'translate') {
        void startTranslate(cardId, menu.selectedText)
      } else {
        void startExplain(cardId, menu.selectedText, menu.context)
      }
    },
    [abortCardRequest, menu, startExplain, startTranslate]
  )

  const togglePinned = useCallback((cardId: string) => {
    setCards((current) => current.map((card) => (card.id === cardId ? { ...card, pinned: !card.pinned } : card)))
  }, [])

  const startDrag = useCallback((event: ReactMouseEvent<HTMLDivElement>, card: ResultCardState) => {
    if ((event.target as Element | null)?.closest('button')) {
      return
    }
    event.preventDefault()
    dragStateRef.current = {
      cardId: card.id,
      originClientX: event.clientX,
      originClientY: event.clientY,
      originX: card.x,
      originY: card.y
    }
  }, [])

  useEffect(() => {
    const handleMouseMove = (event: MouseEvent) => {
      const drag = dragStateRef.current
      if (!drag) {
        return
      }
      const nextX = drag.originX + event.clientX - drag.originClientX
      const nextY = drag.originY + event.clientY - drag.originClientY
      const cardWidth = Math.min(CARD_WIDTH, window.innerWidth - EDGE_PADDING * 2)
      setCards((current) =>
        current.map((card) =>
          card.id === drag.cardId
            ? {
                ...card,
                x: clamp(nextX, EDGE_PADDING, window.innerWidth - cardWidth - EDGE_PADDING),
                y: clamp(nextY, EDGE_PADDING, window.innerHeight - 64)
              }
            : card
        )
      )
    }

    const handleMouseUp = () => {
      dragStateRef.current = null
    }

    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
    }
  }, [])

  const menuPortal = useMemo(() => {
    if (!menu) {
      return null
    }

    return createPortal(
      <SelectionMenu
        ref={menuRef}
        className="easyidea-message-selection-floating"
        style={{ left: menu.x, top: menu.y }}
        onMouseDown={(event) => event.preventDefault()}>
        <SelectionMenuButton type="button" onClick={() => startAction('translate')}>
          <Translate size={14} />
          <span>{t('opencode.selection.translate')}</span>
        </SelectionMenuButton>
        <SelectionMenuButton type="button" onClick={() => startAction('explain')}>
          <Sparkle size={14} weight="fill" />
          <span>{t('opencode.selection.explain')}</span>
        </SelectionMenuButton>
      </SelectionMenu>,
      document.body
    )
  }, [menu, startAction, t])

  const cardsPortal = useMemo(() => {
    if (cards.length === 0) {
      return null
    }

    return createPortal(
      <>
        {cards.map((card) => (
          <SelectionResultCard
            key={card.id}
            card={card}
            onClose={closeCard}
            onStartDrag={startDrag}
            onTogglePinned={togglePinned}
          />
        ))}
      </>,
      document.body
    )
  }, [cards, closeCard, startDrag, togglePinned])

  return (
    <SelectionScope
      ref={rootRef}
      className="easyidea-message-selection-scope"
      onKeyUp={refreshMenuFromSelection}
      onMouseUp={scheduleSelectionRefresh}>
      {children}
      {menuPortal}
      {cardsPortal}
    </SelectionScope>
  )
}

const pulse = keyframes`
  0%, 80%, 100% { opacity: 0.42; transform: translateY(0); }
  40% { opacity: 1; transform: translateY(-3px); }
`

const SelectionScope = styled.div`
  width: 100%; max-width: 100%; min-width: 0; user-select: text;
  -webkit-user-select: text; -webkit-app-region: no-drag; cursor: text;

  * { user-select: text; -webkit-user-select: text; }

  button,
  [role='button'],
  input,
  textarea,
  select,
  a { -webkit-app-region: no-drag; }

  button,
  [role='button'],
  a { cursor: pointer; user-select: none; -webkit-user-select: none; }

  input,
  textarea,
  select,
  [contenteditable='true'] { cursor: text; }
`

const SelectionMenu = styled.div`
  position: fixed; z-index: 12000; display: inline-flex; align-items: center; gap: 4px;
  width: ${MENU_WIDTH}px; padding: 5px;
  border: 1px solid color-mix(in srgb, var(--color-border) 82%, var(--color-primary) 18%);
  border-radius: 8px; background: color-mix(in srgb, var(--color-background) 96%, white 4%);
  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.18); -webkit-app-region: no-drag;

  body[theme-mode='dark'] & {
    background: color-mix(in srgb, var(--color-background-soft) 92%, white 8%);
    box-shadow: 0 14px 32px rgba(0, 0, 0, 0.34);
  }
`

const SelectionMenuButton = styled.button`
  display: inline-flex; align-items: center; justify-content: center; gap: 4px;
  flex: 1; height: 28px; border: none; border-radius: 6px; background: transparent;
  color: var(--color-text); font-size: 12px; font-weight: 600; cursor: pointer;

  &:hover {
    background: color-mix(in srgb, var(--color-primary) 12%, transparent); color: var(--color-primary);
  }
`

const ResultCard = styled.div`
  position: fixed; z-index: 11990; display: flex; flex-direction: column;
  width: min(${CARD_WIDTH}px, calc(100vw - ${EDGE_PADDING * 2}px));
  max-height: min(420px, calc(100vh - ${EDGE_PADDING * 2}px));
  border: 1px solid color-mix(in srgb, var(--color-border) 84%, var(--color-primary) 16%);
  border-radius: 8px; background: var(--color-background); color: var(--color-text);
  box-shadow: 0 18px 42px rgba(15, 23, 42, 0.2); overflow: hidden;
  -webkit-app-region: no-drag; user-select: text; -webkit-user-select: text;

  body[theme-mode='dark'] & {
    background: color-mix(in srgb, var(--color-background-soft) 88%, black 12%);
    box-shadow: 0 20px 46px rgba(0, 0, 0, 0.42);
  }
`

const ResultCardHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 8px 8px 8px 10px; border-bottom: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-background-soft) 78%, var(--color-background) 22%);
  cursor: move; user-select: none; -webkit-user-select: none;
`

const ResultCardTitle = styled.div`
  display: inline-flex; align-items: center; gap: 6px; min-width: 0;
  color: var(--color-text); font-size: 13px; font-weight: 700;
`

const ResultCardActions = styled.div`
  display: inline-flex; align-items: center; gap: 4px; flex: 0 0 auto;
`

const ResultIconButton = styled.button<{ $active?: boolean }>`
  display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px;
  border: none; border-radius: 6px;
  background: ${({ $active }) => ($active ? 'color-mix(in srgb, var(--color-primary) 14%, transparent)' : 'transparent')};
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text-2)')}; cursor: pointer;

  &:hover {
    background: color-mix(in srgb, var(--color-primary) 12%, transparent); color: var(--color-primary);
  }
`

const SelectedPreview = styled.div`
  flex: 0 0 auto; margin: 8px 10px 0; padding: 7px 8px; border-radius: 6px;
  background: color-mix(in srgb, var(--color-background-soft) 82%, var(--color-primary) 6%);
  color: var(--color-text-2); font-size: 12px; line-height: 1.45; max-height: 54px;
  overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical;
  -webkit-line-clamp: 2; user-select: text; -webkit-user-select: text;
`

const ResultCardBody = styled.div<{ $status: CardStatus }>`
  flex: 1 1 auto; min-height: 96px; overflow: auto; padding: 10px;
  color: ${({ $status }) => ($status === 'error' ? 'var(--color-error)' : 'var(--color-text)')};
  user-select: text; -webkit-user-select: text;
`

const LoadingState = styled.div`
  display: flex; align-items: center; gap: 10px; min-height: 78px;
  color: var(--color-text-2); font-size: 13px; line-height: 1.6;
`

const LoadingDots = styled.div`
  display: inline-flex; align-items: center; gap: 4px; flex: 0 0 auto;

  span {
    width: 6px; height: 6px; border-radius: 999px; background: var(--color-primary);
    animation: ${pulse} 1.2s ease-in-out infinite;
  }

  span:nth-child(2) { animation-delay: 0.14s; }

  span:nth-child(3) { animation-delay: 0.28s; }
`

const ResultMarkdown = styled.div`
  overflow-wrap: break-word; word-break: break-word; font-size: 13px;
  line-height: 1.65; user-select: text; -webkit-user-select: text;

  * { user-select: text; -webkit-user-select: text; }

  > *:first-child { margin-top: 0; }

  > *:last-child { margin-bottom: 0; }

  p { margin: 0 0 8px; }

  ul,
  ol { margin: 6px 0; padding-left: 20px; }

  li { margin: 3px 0; }

  code {
    padding: 1px 4px; border-radius: 4px;
    background: color-mix(in srgb, var(--color-text) 8%, transparent); font-size: 12px;
  }

  pre {
    max-width: 100%; margin: 8px 0; padding: 8px; overflow-x: auto; border-radius: 6px;
    background: color-mix(in srgb, var(--color-text) 7%, transparent);
  }

  pre code { padding: 0; background: transparent; }

  blockquote {
    margin: 8px 0; padding-left: 12px;
    border-left: 3px solid var(--color-border); color: var(--color-text-2);
  }

  table {
    display: block; width: max-content; min-width: 100%; max-width: 100%;
    margin: 8px 0; overflow-x: auto; border-collapse: collapse;
  }

  th,
  td { border: 1px solid var(--color-border); padding: 4px 8px; vertical-align: top; }

  a { color: var(--color-primary); }

  .katex-display { max-width: 100%; margin: 8px 0; overflow-x: auto; overflow-y: hidden; }

  .katex { font-size: 1em; white-space: normal; }
`
