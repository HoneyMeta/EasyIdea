import { loggerService } from '@logger'
import { ArrowsClockwise, ListDashes, ListPlus, MagnifyingGlass } from '@phosphor-icons/react'
import { LoadingIcon } from '@renderer/components/Icons'
import { groupQwenModels, SYSTEM_MODELS } from '@renderer/config/models'
import { useProvider } from '@renderer/hooks/useProvider'
import { fetchModels } from '@renderer/services/ApiService'
import type { Model, Provider } from '@renderer/types'
import { filterModelsByKeywords, getFancyProviderName } from '@renderer/utils'
import { isNewApiProvider } from '@renderer/utils/provider'
import type { InputRef } from 'antd'
import { Button, Empty, Input, Modal, Spin, Tooltip } from 'antd'
import { debounce, groupBy, uniqBy } from 'lodash'
import type { FC, MouseEvent } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { useTranslation } from 'react-i18next'

import { notice } from '../../notify'
import { MODAL, popupOf, useOpen } from '../../popup'
import ManageModelsList from './ManageModelsList'
import NewApiAddModelPopup from './NewApiAddModelPopup'
import { addInBatch } from './NewApiBatchAddModelPopup'
import { isModelInProvider, isValidNewApiModel, prepareModelForProviderAdd, prepareNewApiModelForAdd } from './utils'

const log = loggerService.withContext('ManageModelsPopup')

/** How long typing pauses before the list is filtered. */
const FILTER_DELAY = 300
const SYSTEM_SANS = { fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }
const SQUARE = { borderRadius: '2px' }
const BODY = { body: { overflowY: 'hidden' as const } }
const LIST_HEIGHT = { height: 'calc(90vh - 300px)' }
const CENTRED = { margin: '0', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }

/** DashScope's Qwen models are split by family; every other provider groups by the model's own group. */
function groupsOf(provider: Provider, models: Model[]): Record<string, Model[]> {
  if (provider.id !== 'dashscope') return groupBy(models, 'group')
  const isQwen = (model: Model) => model.id.startsWith('qwen')
  const others = models.filter((model) => !isQwen(model))
  return { ...groupBy(others, 'group'), ...groupQwenModels(models.filter(isQwen)) }
}

const hasName = (model: Model) => (model.name ?? '') !== ''

/**
 * All models a provider offers (built-in list, fetched from its API, already added), searchable,
 * added and removed one by one, per group or all listed at once.
 */
const ManageModelsDialog: FC<{ providerId: string; onDone: () => void }> = ({ providerId, onDone }) => {
  const { t, i18n } = useTranslation()
  const { provider, models: added, addModel: store, removeModel: drop } = useProvider(providerId)
  const [open, close] = useOpen()
  const [fetched, setFetched] = useState<Model[]>([])
  const [fetching, setFetching] = useState(false)
  const [typed, setTyped] = useState('')
  const [filter, setFilter] = useState('')
  const [filtering, startFiltering] = useTransition()
  const search = useRef<InputRef>(null)

  const applyFilter = useMemo(() => debounce((text: string) => startFiltering(() => setFilter(text)), FILTER_DELAY), [])
  useEffect(() => () => applyFilter.cancel(), [applyFilter])

  const everything = uniqBy([...(SYSTEM_MODELS[provider.id] || []), ...fetched, ...added], 'id')
  const listed = useMemo(() => filterModelsByKeywords(filter, everything), [filter, everything])
  const groups = useMemo(() => groupsOf(provider, listed), [listed, provider])
  const inProvider = (model: Model) => isModelInProvider(provider, model.id)
  const allListedAdded = listed.length > 0 && listed.every(inProvider)

  const add = useCallback(
    (model: Model) => {
      if (!hasName(model)) return
      if (!isNewApiProvider(provider)) {
        store(prepareModelForProviderAdd(model))
        return
      }
      const ready = prepareNewApiModelForAdd(model)
      if (ready) store(ready)
      else NewApiAddModelPopup.show({ title: t('settings.models.add.add_model'), provider, model })
    },
    [store, provider, t]
  )

  const addListed = () => {
    const missing = listed.filter((model) => !inProvider(model))
    const addAll = () => {
      if (isNewApiProvider(provider) && !missing.every(isValidNewApiModel)) void addInBatch(provider, missing)
      else missing.forEach(add)
    }
    const ask = {
      title: 'settings.models.manage.add_listed.label',
      content: 'settings.models.manage.add_listed.confirm'
    }
    window.modal.confirm({ centered: true, title: t(ask.title), content: t(ask.content), onOk: addAll })
  }

  const load = useCallback(async (from: Provider) => {
    setFetching(true)
    try {
      setFetched((await fetchModels(from)).filter(hasName))
    } catch (failure) {
      log.error(`Failed to load models for provider ${getFancyProviderName(from)}`, failure as Error)
      if (failure instanceof Error) window.toast.error(failure.message)
      else notice.failed('settings.models.req_error_model')
    } finally {
      setFetching(false)
    }
  }, [])

  useEffect(() => {
    void load(provider)
    // only when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const focusLater = open ? setTimeout(() => search.current?.focus(), 350) : undefined
    return () => clearTimeout(focusLater)
  }, [open])

  const listAction = (click: MouseEvent) => {
    click.stopPropagation()
    if (allListedAdded) listed.filter(inProvider).forEach(drop)
    else addListed()
  }

  const between = i18n.language.startsWith('zh') ? '' : ' '
  const heading = (
    <div className="flex">
      <div className="mr-2.5 font-medium text-[16px] text-[var(--color-text)]" style={SYSTEM_SANS}>
        {`${getFancyProviderName(provider)}${between}${t('common.models')}`}
      </div>
    </div>
  )
  const listHint = t(
    allListedAdded ? 'settings.models.manage.remove_listed' : 'settings.models.manage.add_listed.label'
  )
  const empty = fetching || listed.length === 0
  const big = { size: 'large', type: 'default' } as const
  const searchHint = t('settings.provider.search_placeholder')
  const nothingYet = { image: Empty.PRESENTED_IMAGE_SIMPLE, description: t('settings.models.empty') }

  return (
    <Modal
      {...MODAL}
      footer={null}
      width="800px"
      title={heading}
      open={open}
      onOk={close}
      onCancel={close}
      afterClose={onDone}
      styles={BODY}>
      <div className="flex flex-col gap-[5px] [&_.ant-radio-group]:flex [&_.ant-radio-group]:flex-wrap">
        <div className="mt-2.5 mb-0 flex items-center gap-2">
          <Input
            ref={search}
            allowClear
            size="large"
            value={typed}
            disabled={fetching}
            style={SQUARE}
            prefix={<MagnifyingGlass size={16} style={{ marginRight: 4 }} />}
            placeholder={searchHint}
            onChange={({ target }) => {
              setTyped(target.value)
              applyFilter(target.value)
            }}
          />
          <div className="flex flex-row items-center gap-2">
            <Tooltip mouseLeaveDelay={0} title={listHint}>
              <Button
                {...big}
                disabled={empty}
                icon={allListedAdded ? <ListDashes size={18} /> : <ListPlus size={18} />}
                onClick={listAction}
              />
            </Tooltip>
            <Tooltip mouseLeaveDelay={0} title={t('settings.models.manage.refetch_list')}>
              <Button
                {...big}
                disabled={fetching}
                icon={<ArrowsClockwise size={16} />}
                onClick={() => load(provider)}
              />
            </Tooltip>
          </div>
        </div>
      </div>
      <Spin
        spinning={fetching || filtering}
        indicator={<LoadingIcon color="var(--color-text-2)" style={{ opacity: fetching ? 1 : 0 }} />}>
        <div style={LIST_HEIGHT}>
          {empty ? (
            <Empty {...nothingYet} style={{ ...CENTRED, visibility: fetching ? 'hidden' : 'visible' }} />
          ) : (
            <ManageModelsList modelGroups={groups} provider={provider} onAddModel={add} onRemoveModel={drop} />
          )}
        </div>
      </Spin>
    </Modal>
  )
}

export default popupOf<{ providerId: string }>('ManageModelsPopup', ({ providerId }, { finish }) => (
  <ManageModelsDialog providerId={providerId} onDone={() => finish({})} />
))
