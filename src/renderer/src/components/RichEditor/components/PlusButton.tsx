/** React side of the "+" handle: renders the handle and registers its plugin with the editor. */
import type { ComputePositionConfig } from '@floating-ui/dom'
import type { Editor } from '@tiptap/react'
import type { FC, ReactNode } from 'react'
import { useEffect, useState } from 'react'

import { createInsertHandle, INSERT_HANDLE_KEY } from '../plugins/plusButtonPlugin'

/** Left of the block, aligned with its top. */
const LEFT_OF_BLOCK: ComputePositionConfig = { placement: 'left-start', strategy: 'absolute' }

/** Hidden until the plugin places it beside a block. */
const INITIAL_STYLE = { visibility: 'hidden', position: 'absolute' } as const

type PlusButtonProps = { editor: Editor; onElementClick?: (event: MouseEvent) => void; children: ReactNode }

export const PlusButton: FC<PlusButtonProps> = ({ editor, onElementClick, children }) => {
  const [element, setElement] = useState<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!element || editor.isDestroyed) return
    const handle = createInsertHandle({ editor, element, computePositionConfig: LEFT_OF_BLOCK, onElementClick })
    editor.registerPlugin(handle.plugin)
    return () => {
      editor.unregisterPlugin(INSERT_HANDLE_KEY)
      handle.unbind()
    }
  }, [editor, element, onElementClick])

  return (
    <div ref={setElement} className="plus-button" style={INITIAL_STYLE}>
      {children}
    </div>
  )
}

export default PlusButton
