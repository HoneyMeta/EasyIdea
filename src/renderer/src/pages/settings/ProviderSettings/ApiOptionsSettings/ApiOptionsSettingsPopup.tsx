import { Modal } from 'antd'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'

import { MODAL, popupOf, useOpen } from '../../popup'
import RequestOptions from './ApiOptionsSettings'

const BODY = { body: { padding: '20px 16px' } }

/** The API options of a provider in a dialog without buttons; changes apply as they are made. */
const OptionsDialog: FC<{ providerId: string; onDone: () => void }> = ({ providerId, onDone }) => {
  const { t } = useTranslation()
  const [open, close] = useOpen()
  ApiOptionsSettingsPopup.hide = close
  const title = t('settings.provider.api.options.label')
  return (
    <Modal
      {...MODAL}
      footer={null}
      title={title}
      open={open}
      onOk={close}
      onCancel={close}
      afterClose={onDone}
      styles={BODY}>
      <RequestOptions providerId={providerId} />
    </Modal>
  )
}

const ApiOptionsSettingsPopup = popupOf<{ providerId: string }>('ApiOptionsSettingsPopup', (props, { finish }) => (
  <OptionsDialog providerId={props.providerId} onDone={() => finish({})} />
))

export default ApiOptionsSettingsPopup
