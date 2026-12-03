/**
 * The formula placeholder block: clicking it opens the formula box below it (through the toolbar, which
 * listens for `openMathDialog`). The first non-empty formula typed replaces the block with a block or
 * inline formula, later changes update that formula; confirming an empty box removes the block.
 */
import { Calculator } from '@phosphor-icons/react'
import { type NodeViewProps, NodeViewWrapper } from '@tiptap/react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'

import PlaceholderBlock from './PlaceholderBlock'

export default function MathPlaceholderNodeView({ node, deleteNode, editor }: NodeViewProps) {
  const hint = useTranslation().t('richEditor.math.placeholder')
  const wrapper = useRef<HTMLDivElement>(null)

  const openFormulaBox = () => {
    const block = (node.attrs.mathType || 'block') === 'block'
    const rect = wrapper.current?.getBoundingClientRect()
    const position = rect && { x: rect.left + rect.width / 2, y: rect.bottom, top: rect.top }
    let inserted = false

    const onFormulaChange = (formula: string) => {
      if (!formula.trim()) return
      const latex = { latex: formula }
      if (inserted) {
        if (block) editor.chain().updateBlockMath(latex).run()
        else editor.chain().updateInlineMath(latex).run()
        return
      }
      inserted = true
      deleteNode()
      if (block) editor.chain().insertBlockMath(latex).run()
      else editor.chain().insertInlineMath(latex).run()
    }

    // the formula is already in place through onFormulaChange; an empty one removes the block
    const confirmed = (typed: string) => void (typed.trim() || deleteNode())
    const detail = { defaultValue: '', position, onSubmit: confirmed, onCancel: () => deleteNode(), onFormulaChange }
    window.dispatchEvent(new CustomEvent('openMathDialog', { detail }))
  }

  return (
    <NodeViewWrapper className="math-placeholder-wrapper" ref={wrapper}>
      <PlaceholderBlock icon={Calculator} message={hint} onClick={openFormulaBox} />
    </NodeViewWrapper>
  )
}
