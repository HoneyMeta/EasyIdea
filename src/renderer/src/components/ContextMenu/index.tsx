/**
 * Right-click menu over its children (the citations list) with "copy" and "quote" for the selected
 * text. The menu is empty when nothing is selected.
 */
import { Dropdown } from 'antd'
import type { ReactNode } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

const HEADINGS = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6'])

/**
 * The selected text. In code viewers the line numbers are left out and each code line (and
 * heading) ends with a newline, so the copied code keeps its lines and indentation.
 */
function selectedText(selection: Selection): string {
  if (selection.rangeCount === 0 || selection.isCollapsed) return ''
  const copy = selection.getRangeAt(0).cloneContents()
  const numbers = copy.querySelectorAll('.line-number')
  if (numbers.length === 0) return selection.toString()
  numbers.forEach((number) => number.remove())

  const pieces: string[] = []
  const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) pieces.push(node.textContent ?? '')
    else if (HEADINGS.has((node as Element).tagName) || (node as Element).classList.contains('line')) pieces.push('\n')
  }
  return pieces.join('').trim()
}

export default function ContextMenu({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const [text, setText] = useState<string>()

  const copy = () => {
    navigator.clipboard.writeText(text!).then(
      () => window.toast.success(t('message.copied')),
      () => window.toast.error(t('message.copy.failed'))
    )
  }
  const items = text
    ? [
        { key: 'copy', label: t('common.copy'), onClick: copy },
        { key: 'quote', label: t('chat.message.quote'), onClick: () => window.api?.quoteToMainWindow(text) }
      ]
    : []

  // the selection is read when the menu opens
  const onOpenChange = (opening: boolean) => {
    if (!opening) return
    const selection = window.getSelection()
    setText((selection && selectedText(selection)) || undefined)
  }

  return (
    <Dropdown menu={{ items }} trigger={['contextMenu']} onOpenChange={onOpenChange}>
      {children}
    </Dropdown>
  )
}
