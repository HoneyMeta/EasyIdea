import { loggerService } from '@logger'
import { useTimer } from '@renderer/hooks/useTimer'
import type { Provider } from '@renderer/types'
import { AutoComplete, Button, Form, Input, Modal, Progress, Select } from 'antd'
import type { FC, ReactNode } from 'react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { popupOf, useOpen } from '../../popup'
import { DIALOG, SUBMIT_ROW } from './modelDialogs'

const log = loggerService.withContext('OVMSClient')

const MODELSCOPE = 'https://www.modelscope.cn/models'

type DownloadFields = Record<'modelId' | 'modelName' | 'modelSource' | 'task', string>
type Task = 'text_generation' | 'embeddings' | 'rerank' | 'image_generation'

const TASK_LABEL: Record<Task, string> = {
  text_generation: 'Text Generation',
  embeddings: 'Embeddings',
  rerank: 'Rerank',
  image_generation: 'Image Generation'
}
const FIRST_TASK: Task = 'text_generation'

/** OpenVINO models offered in the id field: [name, task]; each is under OpenVINO/ on ModelScope. */
const PRESETS: [string, Task][] = [
  ['Qwen3-4B-int4-ov', 'text_generation'],
  ['Qwen3-8B-int4-ov', 'text_generation'],
  ['bge-base-en-v1.5-fp16-ov', 'embeddings'],
  ['bge-reranker-base-fp16-ov', 'rerank'],
  ['DeepSeek-R1-Distill-Qwen-7B-int4-ov', 'text_generation'],
  ['stable-diffusion-v1-5-int8-ov', 'image_generation'],
  ['FLUX.1-schnell-int4-ov', 'image_generation']
]
const presetOptions = PRESETS.map(([name, task]) => ({
  value: `OpenVINO/${name}`,
  label: `${name} (${TASK_LABEL[task]})`
}))

const MIRRORS = [
  ['', 'HuggingFace'],
  ['https://hf-mirror.com', 'HF-Mirror'],
  [MODELSCOPE, 'ModelScope']
] as const
const SOURCES = MIRRORS.map(([value, label]) => ({ value, label }))
const TASKS = (Object.keys(TASK_LABEL) as Task[]).map((value) => ({ value, label: TASK_LABEL[value] }))
const LAYOUT = { colon: false, labelAlign: 'left', labelCol: { flex: '110px' }, style: { marginTop: 25 } } as const
const PROGRESS_ROW = { marginBottom: 16 }
const GRADIENT = { '0%': '#108ee9', '100%': '#87d068' }

/**
 * A pretend progress for the download, which reports nothing until it ends: quick at first, slower
 * later, never past 95% before the real end.
 */
const nextProgress = (now: number) => {
  if (now >= 95) return now
  const step = now < 30 ? Math.random() + 0.25 : now < 60 ? Math.random() * 0.5 + 0.125 : Math.random() * 0.25 + 0.03125
  return Math.min(now + step, 95)
}

/** Downloads an OpenVINO model into the local OVMS (model id, name, source and task). */
const DownloadDialog: FC<{ title: string; onDone: () => void }> = ({ title, onDone }) => {
  const { t } = useTranslation()
  const say = (key: string, values?: Record<string, string>) => t(`ovms.download.${key}`, values)
  const [form] = Form.useForm<DownloadFields>()
  const timers = useTimer()
  const [open, shut] = useOpen()
  const [busy, setBusy] = useState(false)
  const [percent, setPercent] = useState(0)
  const stopped = useRef(false)
  const { ovms } = window.api

  const startProgress = () => {
    setPercent(0)
    timers.setIntervalTimer('progress', () => setPercent(nextProgress), 500)
  }
  const endProgress = (finished: boolean) => {
    timers.clearIntervalTimer('progress')
    setPercent(finished ? 100 : 0)
    if (finished) timers.setTimeoutTimer('progress-reset', () => setPercent(0), 1500)
  }

  const pickPreset = (modelId: string) => {
    const preset = PRESETS.find(([name]) => `OpenVINO/${name}` === modelId)
    if (preset) form.setFieldsValue({ modelId, modelName: preset[0], modelSource: MODELSCOPE, task: preset[1] })
  }

  // the name follows the part of the id after the last slash
  const typeId = (modelId: string) => {
    const slash = modelId?.lastIndexOf('/') ?? -1
    if (slash !== -1 && slash < modelId.length - 1) form.setFieldValue('modelName', modelId.substring(slash + 1))
  }

  /** Closes the dialog, or while downloading stops the download and stays open. */
  const close = async () => {
    if (!busy) {
      shut()
      return
    }
    try {
      stopped.current = true
      log.info('Stopping download...')
      await ovms.stopAddModel()
      endProgress(false)
      setBusy(false)
    } catch (failure) {
      log.error(`Failed to stop download: ${failure}`)
    }
  }

  // a download the user stopped ends in an error, which is not worth a dialog
  const showFailure = (content: ReactNode) => {
    if (!stopped.current) Modal.error({ title: say('error'), content, onOk: () => undefined })
  }

  const download = async ({ modelName, modelId, modelSource, task }: DownloadFields) => {
    setBusy(true)
    stopped.current = false
    startProgress()
    try {
      log.info(`Downloading model ${modelName} (${modelId}) from ${modelSource} for ${task}`)
      const outcome = await ovms.addModel(modelName, modelId, modelSource, task)
      if (outcome.success) {
        endProgress(true)
        Modal.success({ title: say('success'), content: say('success_desc', { modelName, modelId }), onOk: shut })
      } else {
        endProgress(false)
        log.error(`Download failed, is it cancelled? ${stopped.current}`)
        showFailure(<div dangerouslySetInnerHTML={{ __html: outcome.message }} />)
      }
    } catch (failure) {
      endProgress(false)
      log.error(`Download crashed, is it cancelled? ${stopped.current}`)
      showFailure((failure as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const idRules = [
    { required: true, message: say('model_id.required') },
    { pattern: /^OpenVINO\/.+/, message: say('model_id.model_id_pattern') }
  ]
  const nameRules = [{ required: true, message: say('model_name.required') }]
  const shownPercent = Math.round(percent)

  return (
    <Modal {...DIALOG} title={title} open={open} closeIcon={!busy} onCancel={close} afterClose={onDone}>
      <Form {...LAYOUT} form={form} onFinish={download}>
        <Form.Item name="modelId" label={say('model_id.label')} rules={idRules}>
          <AutoComplete
            allowClear
            disabled={busy}
            options={presetOptions}
            onSelect={pickPreset}
            onChange={typeId}
            placeholder={say('model_id.placeholder')}
          />
        </Form.Item>
        <Form.Item name="modelName" label={say('model_name.label')} rules={nameRules}>
          <Input maxLength={200} spellCheck={false} disabled={busy} placeholder={say('model_name.placeholder')} />
        </Form.Item>
        <Form.Item name="modelSource" initialValue={MODELSCOPE} label={say('model_source')}>
          <Select disabled={busy} options={SOURCES} />
        </Form.Item>
        <Form.Item name="task" initialValue={FIRST_TASK} label={say('model_task')}>
          <Select disabled={busy} options={TASKS} />
        </Form.Item>
        {busy ? (
          <Form.Item style={PROGRESS_ROW}>
            <Progress
              showInfo
              percent={shownPercent}
              status={shownPercent === 100 ? 'success' : 'active'}
              format={(value) => `${value}%`}
              strokeColor={GRADIENT}
            />
            <div className="mt-2 text-center text-[#666] text-[14px]">{say('tip')}</div>
          </Form.Item>
        ) : null}
        <Form.Item style={SUBMIT_ROW}>
          <div className="relative flex items-center justify-end">
            <Button type="primary" htmlType={busy ? 'button' : 'submit'} onClick={busy ? close : undefined}>
              {busy ? t('common.cancel') : say('button')}
            </Button>
          </div>
        </Form.Item>
      </Form>
    </Modal>
  )
}

export default popupOf<{ title: string; provider: Provider }>('DownloadOVMSModelPopup', ({ title }, { finish }) => (
  <DownloadDialog title={title} onDone={() => finish({})} />
))
