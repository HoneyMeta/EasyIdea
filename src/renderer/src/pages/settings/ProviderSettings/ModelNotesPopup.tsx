import MarkdownEditor from '@renderer/components/MarkdownEditor'
import { useProvider } from '@renderer/hooks/useProvider'
import type { Provider } from '@renderer/types'
import { Modal } from 'antd'
import type { FC } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { MODAL, popupOf, useOpen } from '../popup'

/** Free-form markdown notes kept on a provider. */
const NotesDialog: FC<{ providerId: string; onDone: () => void }> = ({ providerId, onDone }) => {
  const { t } = useTranslation()
  const { provider: stored, updateProvider: store } = useProvider(providerId)
  const [open, close] = useOpen()
  const [notes, setNotes] = useState(stored.notes || '')
  const keep = () => {
    store({ ...stored, notes })
    close()
  }
  const hint = t('settings.provider.notes.placeholder')
  const heading = t('settings.provider.notes.title')
  return (
    <Modal {...MODAL} width={800} title={heading} open={open} onOk={keep} onCancel={close} afterClose={onDone}>
      <div className="mt-4 h-[400px]">
        <MarkdownEditor value={notes} height="400px" placeholder={hint} onChange={setNotes} />
      </div>
    </Modal>
  )
}

export default popupOf<{ provider: Provider }>('ModelNotesPopup', ({ provider }, { finish }) => (
  <NotesDialog providerId={provider.id} onDone={() => finish({})} />
))
