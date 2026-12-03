/**
 * Read-only preview of a text file's content: in the code editor (with highlighting) when the file
 * has an extension, as plain preformatted text otherwise.
 */
import { Modal } from 'antd'
import styled from 'styled-components'

import CodeEditor from '../CodeEditor'
import { POPUP_MODAL, topViewPopup, usePopupOpen } from './topViewPopup'

const ID = 'TextFilePreviewPopup'

const MODAL_STYLES = {
  content: { borderRadius: 20, padding: 0, overflow: 'hidden' },
  body: { height: '80vh', maxHeight: 'inherit', padding: 0 }
} as const

interface PreviewProps {
  text: string
  title: string
  extension?: string
  onClosed: () => void
}

function TextFilePreview({ text, title, extension, onClosed }: PreviewProps) {
  const [open, close] = usePopupOpen(ID)
  return (
    <Modal
      {...{ open, title, closable: true, footer: null, width: 700 }}
      {...POPUP_MODAL}
      styles={MODAL_STYLES}
      onOk={close}
      onCancel={close}
      afterClose={onClosed}>
      {extension === undefined ? (
        <PlainText>{text}</PlainText>
      ) : (
        <EditorFrame>
          <CodeEditor
            {...{ readOnly: true, expanded: false, value: text, language: extension }}
            {...{ height: '100%', style: { height: '100%' }, options: { keymap: true } }}
          />
        </EditorFrame>
      )}
    </Modal>
  )
}

const PlainText = styled.div`
  padding: 16px; white-space: pre; cursor: text;
`

const EditorFrame = styled.div`
  height: 100%;
  .cm-line { cursor: text; }
`

const TextFilePreviewPopup = topViewPopup(ID, (closed, text: string, title: string, extension?: string) => (
  <TextFilePreview text={text} title={title} extension={extension} onClosed={closed} />
))

export default TextFilePreviewPopup
