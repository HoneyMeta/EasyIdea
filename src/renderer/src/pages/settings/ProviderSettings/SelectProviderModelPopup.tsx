import ModelSelector from '@renderer/components/ModelSelector'
import { TopView } from '@renderer/components/TopView'
import { isRerankModel } from '@renderer/config/models'
import { useTimer } from '@renderer/hooks/useTimer'
import i18n from '@renderer/i18n'
import { getModelUniqId } from '@renderer/services/ModelService'
import type { Model, Provider } from '@renderer/types'
import { Modal } from 'antd'
import type { FC } from 'react'
import { useMemo, useState } from 'react'

import { notice } from '../notify'
import { MODAL, popupOf, useOpen } from '../popup'

const KEY = 'SelectProviderModelPopup'
const FULL = { width: '100%' }

const usable = (model: Model) => !isRerankModel(model)

interface Props {
  provider: Provider
  onChosen: (model: Model) => void
  onDeclined: () => void
}

/** Picks the model a key check (or the setup wizard) uses: any of the provider's models but rerankers. */
const ModelChooser: FC<Props> = ({ provider, onChosen, onDeclined }) => {
  const timers = useTimer()
  const [open, close] = useOpen()
  const models = useMemo(() => provider.models.filter(usable), [provider])
  const [model, setModel] = useState<Model | undefined>(models[0])
  const only = useMemo(() => [provider], [provider])
  const nothing = i18n.t('settings.models.empty')

  const confirm = () => {
    if (!model) {
      notice.failed('message.error.enter.model')
      return
    }
    close()
    onChosen(model)
  }

  const cancel = () => {
    close()
    timers.setTimeoutTimer('onCancel', onDeclined, 300)
  }

  SelectProviderModelPopup.hide = cancel

  return (
    <Modal
      {...MODAL}
      width={400}
      title={i18n.t('message.api.check.model.title', { model })}
      open={open}
      onOk={confirm}
      onCancel={cancel}
      afterClose={() => TopView.hide(KEY)}>
      <ModelSelector
        grouped={false}
        providers={only}
        predicate={usable}
        style={FULL}
        placeholder={nothing}
        defaultValue={model ? getModelUniqId(model) : undefined}
        onChange={(value) => setModel(models.find((candidate) => getModelUniqId(candidate) === value)!)}
      />
    </Modal>
  )
}

/** Resolves to the chosen model; rejects when the dialog is cancelled. */
const SelectProviderModelPopup = popupOf<{ provider: Provider }>(KEY, ({ provider }, { finish, fail }) => (
  <ModelChooser provider={provider} onChosen={finish} onDeclined={fail} />
))

export default SelectProviderModelPopup
