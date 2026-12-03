/**
 * Renders its children into a shadow root, so page styles do not leak in. The app's `.markdown`
 * style sheet is copied into the shadow root, and styled-components and antd inject their styles
 * there too.
 */
import { StyleProvider } from '@ant-design/cssinjs'
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { StyleSheetManager } from 'styled-components'

/** The text of the document's style sheet with `.markdown` rules, when there is one. */
function markdownStyles(): string | null {
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const rules = Array.from(sheet.cssRules).map((rule) => rule.cssText)
      if (rules.some((text) => text?.includes('.markdown'))) return rules.join('\n')
    } catch {
      // a sheet from another origin cannot be read
    }
  }
  return null
}

export default function ShadowDOMRenderer({ children }: { children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null)
  const [root, setRoot] = useState<ShadowRoot | null>(null)

  useEffect(() => {
    const element = host.current
    if (element === null) return
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: 'open' })
    const css = markdownStyles()
    if (css !== null) shadow.appendChild(Object.assign(document.createElement('style'), { textContent: css }))
    setRoot(shadow)
  }, [])

  if (!root) return <div ref={host} />
  return (
    <div ref={host} style={{ display: 'none' }}>
      {createPortal(
        <StyleSheetManager target={root}>
          <StyleProvider container={root} layer>
            {children}
          </StyleProvider>
        </StyleSheetManager>,
        root
      )}
    </div>
  )
}
