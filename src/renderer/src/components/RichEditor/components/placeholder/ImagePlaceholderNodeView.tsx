/**
 * The image placeholder block: clicking it opens the image uploader (through the toolbar, which listens
 * for `openImageUploader`). A chosen image replaces the block; cancelling removes it.
 */
import { Image } from '@phosphor-icons/react'
import { type NodeViewProps, NodeViewWrapper } from '@tiptap/react'
import { useTranslation } from 'react-i18next'

import PlaceholderBlock from './PlaceholderBlock'

export default function ImagePlaceholderNodeView({ deleteNode, editor }: Pick<NodeViewProps, 'deleteNode' | 'editor'>) {
  const hint = useTranslation().t('richEditor.image.placeholder')

  const openUploader = () => {
    const onImageSelect = (url: string) => {
      deleteNode()
      if (url.trim()) editor.chain().focus().setImage({ src: url }).run()
    }
    const detail = { onImageSelect, onCancel: () => deleteNode() }
    window.dispatchEvent(new CustomEvent('openImageUploader', { detail }))
  }

  return (
    <NodeViewWrapper className="image-placeholder-wrapper">
      <PlaceholderBlock icon={Image} message={hint} onClick={openUploader} />
    </NodeViewWrapper>
  )
}
