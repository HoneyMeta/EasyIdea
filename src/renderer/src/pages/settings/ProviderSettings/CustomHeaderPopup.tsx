import CodeEditor from '@renderer/components/CodeEditor'
import { useCopilot } from '@renderer/hooks/useCopilot'
import { useProvider } from '@renderer/hooks/useProvider'
import type { Provider } from '@renderer/types'
import { Modal, Space } from 'antd'
import type { FC } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SettingHelpText as Help } from '..'
import { notice } from '../notify'
import { MODAL, popupOf, useOpen } from '../popup'

const EDITOR_OPTIONS = { lint: true, lineNumbers: true, foldGutter: true, highlightActiveLine: true, keymap: true }
const SAMPLE = '{\n  "Header-Name": "Header-Value"\n}'
const COLUMN = { width: '100%', marginTop: 5 }

/**
 * Extra HTTP headers sent with every request of a provider, edited as JSON. Copilot keeps its
 * headers in the copilot settings instead of on the provider.
 */
const HeadersDialog: FC<{ provider: Provider; onDone: () => void }> = ({ provider, onDone }) => {
  const { t } = useTranslation()
  const { updateProvider: store } = useProvider(provider.id)
  const copilot = useCopilot()
  const isCopilot = provider.id === 'copilot'
  const [open, close] = useOpen()
  const [text, setText] = useState(() =>
    JSON.stringify((isCopilot ? copilot.defaultHeaders : provider.extra_headers) || {}, null, 2)
  )

  const save = () => {
    try {
      const headers = text.trim() ? JSON.parse(text) : {}
      if (isCopilot) copilot.updateDefaultHeaders(headers)
      else store({ ...provider, extra_headers: headers })
      notice.done('message.save.success.title')
    } catch {
      notice.failed('settings.provider.copilot.invalid_json')
    }
    close()
  }

  CustomHeaderPopup.hide = close
  const frame = { title: t('settings.provider.copilot.custom_headers'), maskClosable: false }

  return (
    <Modal {...MODAL} {...frame} open={open} onOk={save} onCancel={close} afterClose={onDone}>
      <Space.Compact direction="vertical" style={COLUMN}>
        <Help>{t('settings.provider.copilot.headers_description')}</Help>
        <CodeEditor
          wrapped
          value={text}
          language="json"
          height="60vh"
          expanded={false}
          placeholder={SAMPLE}
          options={EDITOR_OPTIONS}
          onChange={setText}
        />
      </Space.Compact>
    </Modal>
  )
}

const CustomHeaderPopup = popupOf<{ provider: Provider }>('CustomHeaderPopup', ({ provider }, { finish }) => (
  <HeadersDialog provider={provider} onDone={() => finish({})} />
))

export default CustomHeaderPopup
