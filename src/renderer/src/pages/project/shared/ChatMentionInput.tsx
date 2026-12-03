/**
 * ChatMentionInput - 支持内联引用 chip 的聊天输入框（contenteditable）
 *
 * 设计要点（见与产品确认的需求）：
 * - 普通文字照常输入，正确处理中文输入法（composition 事件）。
 * - 引用 chip 是「原子节点」`<span contenteditable=false>#code1</span>`，只能通过
 *   imperative 的 insertReference() 程序化插入；用户手打的 `#code` 永远是纯文本，
 *   不会被渲染成 chip（chip 不通过正则识别，只来自显式插入的 DOM 节点）。
 * - chip 悬浮显示预览（title），退格整体删除。
 * - 「加入聊天」插入到上一次光标位置（失焦后仍有效）；从未操作过则落到末尾，不插入换行。
 * - 对外暴露「线性视图」{ text, caret, references }：chip 序列化成 `#code1` token，
 *   text/caret 提供给现有的 `/` 斜杠引用系统与发送逻辑，避免回归。
 *
 * 组件是 UNCONTROLLED 的：DOM 是事实来源，避免受控 contenteditable 的光标跳动 / IME 问题。
 * 外层 InputBox 提供边框与背景，本组件保持无边框透明，使输入框与下方工具栏成为一个整体。
 */
import { isMac } from '@renderer/config/constant'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from 'react'
import { forwardRef, useCallback, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import styled from 'styled-components'

export type ChatMentionReferenceKind = 'code' | 'file'

export interface ChatMentionReference {
  /** 稳定唯一 id（用于 DOM 与 ref map 关联） */
  id: string
  /** chip 的 token，例如 'code1' / 'file1'（不含 #） */
  token: string
  kind: ChatMentionReferenceKind
  /** 来源文件绝对/相对路径 */
  path: string
  /** 选区起始行（1-based，可选） */
  lineStart?: number
  /** 选区结束行（1-based，可选） */
  lineEnd?: number
  /** 选中的代码 / 文件内容片段，用于悬浮预览与发送给 AI 的附件上下文 */
  content?: string
  /** 悬浮提示文案（默认由 path + 行号 + content 拼出） */
  preview?: string
}

/** 插入引用时由调用方提供的数据（token 由组件自动分配） */
export type ChatMentionReferenceInput = Omit<ChatMentionReference, 'id' | 'token'>

export type ChatMentionSegment = { type: 'text'; text: string } | { type: 'chip'; reference: ChatMentionReference }

export interface ChatMentionValue {
  /** 线性文本：chip 序列化为 `#code1` token */
  text: string
  /** 光标在 text 中的线性偏移 */
  caret: number
  /** 当前输入框内的引用（按出现顺序） */
  references: ChatMentionReference[]
}

export interface ChatMentionInputHandle {
  focus: () => void
  blur: () => void
  getValue: () => ChatMentionValue
  undo: () => void
  redo: () => void
  canUndo: () => boolean
  canRedo: () => boolean
  /** 设置光标到线性偏移处 */
  setSelection: (caret: number) => void
  /** 在光标处插入文本 */
  insertText: (text: string) => void
  /** 在光标处插入一个引用 chip，返回分配的 token */
  insertReference: (reference: ChatMentionReferenceInput) => string
  /** 替换线性区间 [start, end) 为 replacement（用于斜杠引用等纯文本操作） */
  replaceLinearRange: (start: number, end: number, replacement: string, caret?: number) => void
  /** 以 segments 重建内容（用于草稿恢复） */
  setSegments: (segments: ChatMentionSegment[]) => void
  /** 读取 segments（用于草稿保存） */
  getSegments: () => ChatMentionSegment[]
  /** 用纯文本整体替换内容（chip 会丢失，用于一键优化等场景） */
  setPlainText: (text: string) => void
  clear: () => void
}

interface Props {
  placeholder?: string
  disabled?: boolean
  className?: string
  style?: CSSProperties
  onChange?: (value: ChatMentionValue) => void
  onKeyDown?: (event: ReactKeyboardEvent<HTMLDivElement>) => void
  onPaste?: (event: React.ClipboardEvent<HTMLDivElement>) => void
  onCompositionStart?: () => void
  onCompositionEnd?: () => void
  onFocus?: () => void
  onBlur?: () => void
}

const CHIP_ATTR = 'data-cmi-ref'
const CHIP_TOKEN_ATTR = 'data-cmi-token'
const SPACE = ' '
const MAX_HISTORY_DEPTH = 80

function isChipElement(node: Node | null): node is HTMLElement {
  return Boolean(node && node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).hasAttribute(CHIP_ATTR))
}

function defaultPreview(reference: ChatMentionReferenceInput | ChatMentionReference): string {
  const range =
    reference.lineStart != null
      ? reference.lineEnd != null && reference.lineEnd !== reference.lineStart
        ? `:L${reference.lineStart}-L${reference.lineEnd}`
        : `:L${reference.lineStart}`
      : ''
  const head = `${reference.path}${range}`
  const body = reference.content?.trim()
  return body ? `${head}\n\n${body.slice(0, 600)}` : head
}

let chipIdCounter = 0
function nextChipId(): string {
  chipIdCounter += 1
  return `cmi-${Date.now().toString(36)}-${chipIdCounter}`
}

// 是否需要在插入处前补一个空格：仅当紧邻的前一个字符是非空白（或前一个节点是 chip）时。
function needsLeadingSpace(range: Range): boolean {
  const { startContainer, startOffset } = range
  if (startContainer.nodeType === Node.TEXT_NODE) {
    if (startOffset === 0) {
      return isChipElement(startContainer.previousSibling)
    }
    const ch = (startContainer.textContent || '')[startOffset - 1]
    return ch != null && !/\s/.test(ch)
  }
  if (startContainer.nodeType === Node.ELEMENT_NODE) {
    if (startOffset === 0) return false
    const prev = startContainer.childNodes[startOffset - 1]
    if (!prev) return false
    if (isChipElement(prev)) return true
    const text = prev.textContent || ''
    return text.length > 0 && !/\s/.test(text[text.length - 1])
  }
  return false
}

function isUndoHistoryShortcut(event: ReactKeyboardEvent<HTMLDivElement>): boolean {
  const key = event.key.toLowerCase()
  if (key !== 'z' || event.altKey || event.shiftKey) {
    return false
  }

  return isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
}

function isRedoHistoryShortcut(event: ReactKeyboardEvent<HTMLDivElement>): boolean {
  const key = event.key.toLowerCase()
  if (event.altKey) {
    return false
  }

  if (isMac) {
    return key === 'z' && event.metaKey && event.shiftKey && !event.ctrlKey
  }

  return (
    (key === 'y' && event.ctrlKey && !event.shiftKey && !event.metaKey) ||
    (key === 'z' && event.ctrlKey && event.shiftKey && !event.metaKey)
  )
}

type ChatMentionHistorySnapshot = {
  caret: number
  segments: ChatMentionSegment[]
}

function cloneChatMentionReference(reference: ChatMentionReference): ChatMentionReference {
  return {
    ...reference
  }
}

function cloneChatMentionSegments(segments: ChatMentionSegment[]): ChatMentionSegment[] {
  return segments.map((segment) =>
    segment.type === 'text'
      ? { type: 'text', text: segment.text }
      : { type: 'chip', reference: cloneChatMentionReference(segment.reference) }
  )
}

function snapshotKey(snapshot: ChatMentionHistorySnapshot): string {
  return JSON.stringify({
    caret: snapshot.caret,
    segments: snapshot.segments.map((segment) =>
      segment.type === 'text'
        ? { type: 'text', text: segment.text }
        : {
            type: 'chip',
            reference: {
              ...segment.reference
            }
          }
    )
  })
}

/**
 * 内联引用 chip 输入框。
 */
export const ChatMentionInput = forwardRef<ChatMentionInputHandle, Props>(function ChatMentionInput(
  {
    placeholder,
    disabled,
    className,
    style,
    onChange,
    onKeyDown,
    onPaste,
    onCompositionStart,
    onCompositionEnd,
    onFocus,
    onBlur
  },
  ref
) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const composingRef = useRef(false)
  // id -> reference（chip 元数据的事实来源，DOM 只存 id/token）
  const refMapRef = useRef<Map<string, ChatMentionReference>>(new Map())
  // 记住最近一次在输入框内的光标位置，供「加入聊天」等失焦后的程序化插入使用
  const lastRangeRef = useRef<Range | null>(null)
  const lastCaretRef = useRef(0)
  const historyRef = useRef<ChatMentionHistorySnapshot[]>([])
  const historyIndexRef = useRef(-1)
  const lastCommittedSnapshotKeyRef = useRef('')

  const saveSelection = useCallback(() => {
    const root = rootRef.current
    if (!root) return
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0) return
    const range = selection.getRangeAt(0)
    if (root.contains(range.commonAncestorContainer)) {
      lastRangeRef.current = range.cloneRange()
    }
  }, [])

  // 程序化插入用的目标区间：优先用记住的光标（失焦后仍有效），否则落到末尾。
  const getProgrammaticInsertionRange = useCallback((): Range | null => {
    const root = rootRef.current
    if (!root) return null
    const saved = lastRangeRef.current
    if (saved && root.contains(saved.startContainer)) {
      return saved.cloneRange()
    }
    const range = document.createRange()
    range.selectNodeContents(root)
    range.collapse(false)
    return range
  }, [])

  // ---- 序列化：DOM -> 线性视图 ----
  const buildSegments = useCallback((): ChatMentionSegment[] => {
    const root = rootRef.current
    const segments: ChatMentionSegment[] = []
    if (!root) return segments
    root.childNodes.forEach((node) => {
      if (isChipElement(node)) {
        const id = node.getAttribute(CHIP_ATTR) || ''
        const reference = refMapRef.current.get(id)
        if (reference) segments.push({ type: 'chip', reference })
        return
      }
      if (node.nodeType === Node.TEXT_NODE) {
        segments.push({ type: 'text', text: node.textContent || '' })
        return
      }
      if (node.nodeName === 'BR') {
        segments.push({ type: 'text', text: '\n' })
        return
      }
      const text = (node as HTMLElement).innerText ?? node.textContent ?? ''
      if (text) segments.push({ type: 'text', text })
    })
    return segments
  }, [])

  const segmentsToText = useCallback((segments: ChatMentionSegment[]): string => {
    return segments.map((segment) => (segment.type === 'text' ? segment.text : `#${segment.reference.token}`)).join('')
  }, [])

  const measureNode = useCallback((node: Node): number => {
    if (isChipElement(node)) {
      const id = node.getAttribute(CHIP_ATTR) || ''
      const reference = refMapRef.current.get(id)
      return reference ? reference.token.length + 1 : (node.textContent || '').length
    }
    if (node.nodeType === Node.TEXT_NODE) return (node.textContent || '').length
    if (node.nodeName === 'BR') return 1
    let total = 0
    node.childNodes.forEach((child) => {
      total += measureNode(child)
    })
    return total
  }, [])

  // 计算光标线性偏移：遍历到 selection anchor 为止累加长度（chip 记为 token 长度）
  const computeCaret = useCallback((): number => {
    const root = rootRef.current
    if (!root) return 0
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0) return -1
    const range = selection.getRangeAt(0)
    if (!root.contains(range.endContainer)) return -1

    let offset = 0
    let done = false
    const visit = (node: Node): void => {
      if (done) return
      if (node === range.endContainer) {
        if (node.nodeType === Node.TEXT_NODE) {
          offset += range.endOffset
        } else {
          for (let i = 0; i < range.endOffset && i < node.childNodes.length; i++) {
            offset += measureNode(node.childNodes[i])
          }
        }
        done = true
        return
      }
      if (isChipElement(node) || node.nodeType === Node.TEXT_NODE || node.nodeName === 'BR') {
        offset += measureNode(node)
        return
      }
      node.childNodes.forEach(visit)
    }
    root.childNodes.forEach(visit)
    return done ? offset : -1
  }, [measureNode])

  const getCurrentCaret = useCallback((): number => {
    const caret = computeCaret()
    if (caret >= 0) {
      lastCaretRef.current = caret
      return caret
    }
    return lastCaretRef.current
  }, [computeCaret])

  const getValue = useCallback((): ChatMentionValue => {
    const segments = buildSegments()
    const references = segments
      .filter((segment): segment is { type: 'chip'; reference: ChatMentionReference } => segment.type === 'chip')
      .map((segment) => segment.reference)
    return {
      text: segmentsToText(segments),
      caret: computeCaret(),
      references
    }
  }, [buildSegments, computeCaret, segmentsToText])

  const emitChange = useCallback(() => {
    // 清理 ref map 中已不在 DOM 的引用
    const present = new Set<string>()
    rootRef.current?.querySelectorAll(`[${CHIP_ATTR}]`).forEach((el) => {
      const id = el.getAttribute(CHIP_ATTR)
      if (id) present.add(id)
    })
    for (const id of Array.from(refMapRef.current.keys())) {
      if (!present.has(id)) refMapRef.current.delete(id)
    }
    onChange?.(getValue())
  }, [getValue, onChange])

  // ---- 光标定位：线性偏移 -> DOM Range ----
  const placeCaretAtLinearOffset = useCallback(
    (target: number) => {
      const root = rootRef.current
      if (!root) return
      const selection = window.getSelection()
      if (!selection) return

      let remaining = Math.max(0, target)
      const range = document.createRange()
      const children = Array.from(root.childNodes)
      for (let i = 0; i < children.length; i++) {
        const node = children[i]
        const len = measureNode(node)
        if (node.nodeType === Node.TEXT_NODE) {
          if (remaining <= len) {
            range.setStart(node, remaining)
            range.collapse(true)
            selection.removeAllRanges()
            selection.addRange(range)
            lastRangeRef.current = range.cloneRange()
            lastCaretRef.current = remaining
            return
          }
          remaining -= len
        } else if (isChipElement(node) || node.nodeName === 'BR') {
          if (remaining <= 0) {
            range.setStartBefore(node)
            range.collapse(true)
            selection.removeAllRanges()
            selection.addRange(range)
            lastRangeRef.current = range.cloneRange()
            lastCaretRef.current = remaining
            return
          }
          if (remaining < len) {
            range.setStartAfter(node)
            range.collapse(true)
            selection.removeAllRanges()
            selection.addRange(range)
            lastRangeRef.current = range.cloneRange()
            lastCaretRef.current = remaining
            return
          }
          remaining -= len
        } else {
          if (remaining <= len) {
            range.selectNodeContents(node)
            range.collapse(false)
            selection.removeAllRanges()
            selection.addRange(range)
            lastRangeRef.current = range.cloneRange()
            lastCaretRef.current = remaining
            return
          }
          remaining -= len
        }
      }
      range.selectNodeContents(root)
      range.collapse(false)
      selection.removeAllRanges()
      selection.addRange(range)
      lastRangeRef.current = range.cloneRange()
      lastCaretRef.current = Math.max(0, target)
    },
    [measureNode]
  )

  const getCurrentRange = useCallback((): Range | null => {
    const root = rootRef.current
    if (!root) return null
    const selection = window.getSelection()
    if (selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0)
      if (root.contains(range.commonAncestorContainer)) return range
    }
    const range = document.createRange()
    range.selectNodeContents(root)
    range.collapse(false)
    return range
  }, [])

  const buildChipElement = useCallback((reference: ChatMentionReference): HTMLElement => {
    const span = document.createElement('span')
    span.className = 'cmi-chip'
    span.setAttribute('contenteditable', 'false')
    span.setAttribute(CHIP_ATTR, reference.id)
    span.setAttribute(CHIP_TOKEN_ATTR, reference.token)
    span.setAttribute('data-cmi-kind', reference.kind)
    span.setAttribute('title', reference.preview || defaultPreview(reference))
    span.textContent = `#${reference.token}`
    return span
  }, [])

  const assignToken = useCallback((kind: ChatMentionReferenceKind): string => {
    let max = 0
    refMapRef.current.forEach((reference) => {
      if (reference.kind !== kind) return
      const match = reference.token.match(/(\d+)$/)
      if (match) max = Math.max(max, Number(match[1]))
    })
    rootRef.current?.querySelectorAll(`[${CHIP_TOKEN_ATTR}]`).forEach((el) => {
      const token = el.getAttribute(CHIP_TOKEN_ATTR) || ''
      if (!token.startsWith(kind)) return
      const match = token.match(/(\d+)$/)
      if (match) max = Math.max(max, Number(match[1]))
    })
    return `${kind}${max + 1}`
  }, [])

  const focusRoot = useCallback(() => {
    rootRef.current?.focus()
  }, [])

  // 用 segments 重建 DOM（保留/重注册 chip）
  const applySegments = useCallback(
    (segments: ChatMentionSegment[]) => {
      const root = rootRef.current
      if (!root) return
      refMapRef.current.clear()
      root.innerHTML = ''
      for (const segment of segments) {
        if (segment.type === 'text') {
          if (segment.text) root.appendChild(document.createTextNode(segment.text))
        } else {
          const reference: ChatMentionReference = {
            ...segment.reference,
            preview: segment.reference.preview || defaultPreview(segment.reference)
          }
          refMapRef.current.set(reference.id, reference)
          root.appendChild(buildChipElement(reference))
        }
      }
    },
    [buildChipElement]
  )

  const buildSnapshot = useCallback(
    (caretOverride?: number): ChatMentionHistorySnapshot => ({
      caret: caretOverride ?? getCurrentCaret(),
      segments: cloneChatMentionSegments(buildSegments())
    }),
    [buildSegments, getCurrentCaret]
  )

  const pushHistorySnapshot = useCallback(
    (options?: { caretOverride?: number; force?: boolean }) => {
      const snapshot = buildSnapshot(options?.caretOverride)
      const key = snapshotKey(snapshot)
      if (!options?.force && key === lastCommittedSnapshotKeyRef.current) {
        return false
      }

      if (historyIndexRef.current < historyRef.current.length - 1) {
        historyRef.current = historyRef.current.slice(0, historyIndexRef.current + 1)
      }

      const currentHistory = [...historyRef.current, snapshot]
      historyRef.current = currentHistory.slice(-MAX_HISTORY_DEPTH)
      historyIndexRef.current = historyRef.current.length - 1
      lastCommittedSnapshotKeyRef.current = key
      return true
    },
    [buildSnapshot]
  )

  const restoreSnapshot = useCallback(
    (snapshot: ChatMentionHistorySnapshot) => {
      applySegments(cloneChatMentionSegments(snapshot.segments))
      focusRoot()
      placeCaretAtLinearOffset(snapshot.caret)
      lastCaretRef.current = snapshot.caret
      lastRangeRef.current = null
      emitChange()
      saveSelection()
      lastCommittedSnapshotKeyRef.current = snapshotKey(snapshot)
    },
    [applySegments, emitChange, focusRoot, placeCaretAtLinearOffset, saveSelection]
  )

  const undoHistory = useCallback(() => {
    if (historyIndexRef.current <= 0) {
      return false
    }

    historyIndexRef.current -= 1
    const snapshot = historyRef.current[historyIndexRef.current]
    if (!snapshot) {
      return false
    }

    restoreSnapshot(snapshot)
    return true
  }, [restoreSnapshot])

  const redoHistory = useCallback(() => {
    if (historyIndexRef.current >= historyRef.current.length - 1) {
      return false
    }

    historyIndexRef.current += 1
    const snapshot = historyRef.current[historyIndexRef.current]
    if (!snapshot) {
      return false
    }

    restoreSnapshot(snapshot)
    return true
  }, [restoreSnapshot])

  const resetHistory = useCallback(
    (segments?: ChatMentionSegment[]) => {
      const nextSegments = cloneChatMentionSegments(segments || buildSegments())
      const nextSnapshot: ChatMentionHistorySnapshot = {
        caret:
          segments == null
            ? lastCaretRef.current
            : nextSegments.reduce(
                (total, segment) =>
                  total + (segment.type === 'text' ? segment.text.length : segment.reference.token.length + 1),
                0
              ),
        segments: nextSegments
      }
      historyRef.current = [nextSnapshot]
      historyIndexRef.current = 0
      lastCommittedSnapshotKeyRef.current = snapshotKey(nextSnapshot)
    },
    [buildSegments]
  )

  useLayoutEffect(() => {
    resetHistory([])
  }, [resetHistory])

  useImperativeHandle(
    ref,
    (): ChatMentionInputHandle => ({
      focus: focusRoot,
      blur: () => rootRef.current?.blur(),
      getValue,
      undo: undoHistory,
      redo: redoHistory,
      canUndo: () => historyIndexRef.current > 0,
      canRedo: () => historyIndexRef.current < historyRef.current.length - 1,
      setSelection: (caret) => {
        focusRoot()
        placeCaretAtLinearOffset(caret)
      },
      insertText: (text) => {
        const root = rootRef.current
        if (!root || !text) return
        const range = getProgrammaticInsertionRange()
        if (!range) return
        focusRoot()
        const selection = window.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
        range.deleteContents()
        const textNode = document.createTextNode(text)
        range.insertNode(textNode)
        range.setStartAfter(textNode)
        range.collapse(true)
        selection?.removeAllRanges()
        selection?.addRange(range)
        lastRangeRef.current = range.cloneRange()
        emitChange()
        pushHistorySnapshot({ caretOverride: computeCaret() })
      },
      insertReference: (input) => {
        const root = rootRef.current
        if (!root) return ''
        const token = assignToken(input.kind)
        const reference: ChatMentionReference = {
          ...input,
          id: nextChipId(),
          token,
          preview: input.preview || defaultPreview(input)
        }
        refMapRef.current.set(reference.id, reference)
        // 插入到上次光标位置（失焦后仍有效）；用户未操作过则落到末尾。不插入换行。
        const range = getProgrammaticInsertionRange()
        if (!range) return token
        focusRoot()
        const selection = window.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
        range.deleteContents()
        const lead = needsLeadingSpace(range)
        const chip = buildChipElement(reference)
        const trailing = document.createTextNode(SPACE)
        range.insertNode(trailing)
        range.insertNode(chip)
        if (lead) range.insertNode(document.createTextNode(SPACE))
        range.setStartAfter(trailing)
        range.collapse(true)
        selection?.removeAllRanges()
        selection?.addRange(range)
        lastRangeRef.current = range.cloneRange()
        emitChange()
        pushHistorySnapshot({ caretOverride: computeCaret() })
        return token
      },
      replaceLinearRange: (start, end, replacement, caret) => {
        // 斜杠引用等：操作区间始终是纯文本。读出 segments -> 在文本层做替换 -> 重建，稳妥保留 chip。
        const segments = buildSegments()
        const pieces: { text: string; chip?: ChatMentionReference }[] = segments.map((segment) =>
          segment.type === 'text'
            ? { text: segment.text }
            : { text: `#${segment.reference.token}`, chip: segment.reference }
        )
        let cursor = 0
        const rebuilt: ChatMentionSegment[] = []
        const pushText = (text: string) => {
          if (!text) return
          const last = rebuilt[rebuilt.length - 1]
          if (last && last.type === 'text') last.text += text
          else rebuilt.push({ type: 'text', text })
        }
        for (const piece of pieces) {
          const pieceStart = cursor
          const pieceEnd = cursor + piece.text.length
          if (piece.chip) {
            const overlapped = start < pieceEnd && end > pieceStart
            if (!overlapped) rebuilt.push({ type: 'chip', reference: piece.chip })
          } else {
            const text = piece.text
            const localReplaceStart = Math.max(0, start - pieceStart)
            const localReplaceEnd = Math.min(text.length, end - pieceStart)
            if (end <= pieceStart || start >= pieceEnd) {
              pushText(text)
            } else {
              pushText(text.slice(0, localReplaceStart))
              if (start >= pieceStart && start <= pieceEnd) pushText(replacement)
              pushText(text.slice(localReplaceEnd))
            }
          }
          cursor = pieceEnd
        }
        if (start >= cursor) pushText(replacement)
        applySegments(rebuilt)
        focusRoot()
        placeCaretAtLinearOffset(caret == null ? start + replacement.length : caret)
        emitChange()
        pushHistorySnapshot({ caretOverride: caret == null ? start + replacement.length : caret })
      },
      setSegments: (segments) => {
        applySegments(segments)
        lastRangeRef.current = null
        emitChange()
        resetHistory(segments)
      },
      getSegments: buildSegments,
      setPlainText: (text) => {
        const root = rootRef.current
        if (!root) return
        refMapRef.current.clear()
        root.textContent = text
        lastRangeRef.current = null
        placeCaretAtLinearOffset(text.length)
        emitChange()
        resetHistory(text ? [{ type: 'text', text }] : [])
      },
      clear: () => {
        const root = rootRef.current
        if (!root) return
        refMapRef.current.clear()
        root.innerHTML = ''
        lastRangeRef.current = null
        emitChange()
        resetHistory([])
      }
    })
  )

  const handleInput = useCallback(() => {
    if (composingRef.current) return
    emitChange()
    saveSelection()
    pushHistorySnapshot()
  }, [emitChange, pushHistorySnapshot, saveSelection])

  const handleKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (composingRef.current) {
        onKeyDown?.(event)
        return
      }

      if (isUndoHistoryShortcut(event)) {
        event.preventDefault()
        event.stopPropagation()
        undoHistory()
        return
      }

      if (isRedoHistoryShortcut(event)) {
        event.preventDefault()
        event.stopPropagation()
        redoHistory()
        return
      }

      // 退格：若光标紧跟在 chip 之后，整体删除该 chip
      if (event.key === 'Backspace') {
        const selection = window.getSelection()
        if (selection && selection.isCollapsed && selection.rangeCount > 0) {
          const range = selection.getRangeAt(0)
          let chipToRemove: HTMLElement | null = null
          if (range.startContainer.nodeType === Node.TEXT_NODE && range.startOffset === 0) {
            const prev = range.startContainer.previousSibling
            if (isChipElement(prev)) chipToRemove = prev
          } else if (range.startContainer === rootRef.current) {
            const prev = rootRef.current?.childNodes[range.startOffset - 1] || null
            if (isChipElement(prev)) chipToRemove = prev as HTMLElement
          }
          if (chipToRemove) {
            event.preventDefault()
            chipToRemove.remove()
            emitChange()
            saveSelection()
            pushHistorySnapshot()
            return
          }
        }
      }
      onKeyDown?.(event)
    },
    [emitChange, onKeyDown, pushHistorySnapshot, redoHistory, saveSelection, undoHistory]
  )

  const handlePaste = useCallback(
    (event: React.ClipboardEvent<HTMLDivElement>) => {
      if (onPaste) {
        onPaste(event)
        if (event.defaultPrevented) return
      }
      // 默认仅粘贴纯文本，避免带入富文本/图片节点破坏结构
      const text = event.clipboardData.getData('text/plain')
      if (text) {
        event.preventDefault()
        const range = getCurrentRange()
        if (!range) return
        range.deleteContents()
        const node = document.createTextNode(text)
        range.insertNode(node)
        range.setStartAfter(node)
        range.collapse(true)
        const selection = window.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
        lastRangeRef.current = range.cloneRange()
        emitChange()
        pushHistorySnapshot({ caretOverride: computeCaret() })
      }
    },
    [computeCaret, emitChange, getCurrentRange, onPaste, pushHistorySnapshot]
  )

  return (
    <Root
      ref={rootRef}
      className={className}
      style={style}
      contentEditable={!disabled}
      suppressContentEditableWarning
      data-placeholder={placeholder}
      role="textbox"
      aria-multiline="true"
      spellCheck={false}
      onInput={handleInput}
      onKeyDown={handleKeyDown}
      onKeyUp={saveSelection}
      onMouseUp={saveSelection}
      onPaste={handlePaste}
      onFocus={onFocus}
      onBlur={() => {
        saveSelection()
        pushHistorySnapshot()
        onBlur?.()
      }}
      onCompositionStart={() => {
        composingRef.current = true
        onCompositionStart?.()
      }}
      onCompositionEnd={() => {
        composingRef.current = false
        onCompositionEnd?.()
        emitChange()
        saveSelection()
        pushHistorySnapshot()
      }}
    />
  )
})

const Root = styled.div`
  /* 与原 Antd TextArea 一致：无边框/透明，由外层 InputBox 提供边框与背景，
     这样输入框与下方工具栏成为一个整体，不再割裂。 */
  width: 100%;
  min-height: 44px;
  max-height: 160px;
  overflow-y: auto;
  padding: 10px 12px 4px;
  border: none;
  background: transparent;
  color: var(--color-text);
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
  outline: none;
  cursor: text;

  &:empty::before {
    content: attr(data-placeholder);
    color: var(--color-text-3);
    pointer-events: none;
  }

  .cmi-chip {
    display: inline-flex;
    align-items: center;
    padding: 0 6px;
    margin: 0 1px;
    border-radius: 5px;
    background: var(--color-primary-bg, rgba(34, 197, 94, 0.14));
    color: var(--color-primary, #16a34a);
    font-size: 12px;
    font-weight: 600;
    line-height: 1.5;
    white-space: nowrap;
    cursor: default;
    user-select: none;
    vertical-align: baseline;
  }

  .cmi-chip[data-cmi-kind='file'] {
    background: rgba(59, 130, 246, 0.14);
    color: #2563eb;
  }
`

export default ChatMentionInput
