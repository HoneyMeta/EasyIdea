/**
 * A centred modal showing whatever content the caller gives, with any antd Modal props on top
 * (title, width, footer...). OK and Cancel close it unless the caller replaces them.
 */
import type { ModalProps } from 'antd'
import { Modal } from 'antd'
import type { ReactNode } from 'react'

import { POPUP_MODAL, topViewPopup, usePopupOpen } from './topViewPopup'

const ID = 'GeneralPopup'

type ShowParams = ModalProps & { content: ReactNode }

function ContentModal({ content, onClosed, ...modalProps }: ShowParams & { onClosed: () => void }) {
  const [open, close] = usePopupOpen(ID)
  return (
    <Modal open={open} onOk={close} onCancel={close} afterClose={onClosed} {...POPUP_MODAL} {...modalProps}>
      {content}
    </Modal>
  )
}

const GeneralPopup = topViewPopup(ID, (closed, params: ShowParams) => <ContentModal {...params} onClosed={closed} />)

export default GeneralPopup
