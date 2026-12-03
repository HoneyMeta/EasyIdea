/**
 * The setup wizard's model dialog for one provider.
 *
 * "Manage" lists what the provider offers: its built-in models, the ones its API reports (fetched quietly
 * whenever the tab shows and the provider can be asked) and the ones already added; the first copy of an
 * id wins. The list can be searched, and models added or removed one by one or all listed at once.
 * "Custom" adds model ids typed by hand, several at once when separated by commas.
 */
import { ArrowsClockwise, ListDashes, ListPlus, MagnifyingGlass } from '@phosphor-icons/react'
import { LoadingIcon } from '@renderer/components/Icons'
import { HStack } from '@renderer/components/Layout'
import { ProviderAvatar } from '@renderer/components/ProviderAvatar'
import { groupQwenModels, SYSTEM_MODELS } from '@renderer/config/models'
import { useProvider } from '@renderer/hooks/useProvider'
import ManageModelsList from '@renderer/pages/settings/ProviderSettings/ModelList/ManageModelsList'
import NewApiAddModelPopup from '@renderer/pages/settings/ProviderSettings/ModelList/NewApiAddModelPopup'
import NewApiBatchAddModelPopup from '@renderer/pages/settings/ProviderSettings/ModelList/NewApiBatchAddModelPopup'
import {
  isModelInProvider,
  isValidNewApiModel,
  prepareModelForProviderAdd,
  prepareNewApiModelForAdd
} from '@renderer/pages/settings/ProviderSettings/ModelList/utils'
import { fetchModels } from '@renderer/services/ApiService'
import type { Model, Provider } from '@renderer/types'
import { filterModelsByKeywords, getDefaultGroupName, getFancyProviderName } from '@renderer/utils'
import { isNewApiProvider } from '@renderer/utils/provider'
import type { FormInstance, InputRef } from 'antd'
import { Button, Empty, Flex, Form, Input, Modal, Spin, Tabs, Tooltip } from 'antd'
import { debounce, groupBy, uniqBy } from 'lodash'
import type { FC, MouseEvent } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { needsApiKey } from './providerAccess'

type Tab = 'manage' | 'custom'
type CustomFields = { id: string; name?: string; group?: string }

/** Pause after typing before the list is filtered, and before the search box takes the focus. */
const SEARCH_DELAY_MS = 250
const FOCUS_DELAY_MS = 250

/** Texts this dialog has in two languages only. */
const WORDS = {
  zh: {
    manage: '管理模型',
    custom: '自定义模型',
    cannotFetch: '请先配置 API Key 和 API 地址，再拉取模型列表',
    customHint: '手动补充模型 ID、显示名称和分组，适合第三方兼容接口或私有部署服务。'
  },
  en: {
    manage: 'Manage Models',
    custom: 'Custom Model',
    cannotFetch: 'Configure API Key and API Host before fetching models.',
    customHint:
      'Manually add model IDs, display names, and groups for third-party compatible endpoints or private deployments.'
  }
}

const EMPTY_LIST_STYLE = {
  display: 'flex',
  justifyContent: 'center',
  alignItems: 'center',
  height: '100%',
  margin: 0
}

const named = (model: Model) => (model.name ?? '') !== ''

/** DashScope's Qwen models are grouped by family; everything else by the model's own group. */
function grouped(provider: Provider, models: Model[]): Record<string, Model[]> {
  if (provider.id !== 'dashscope') return groupBy(models, 'group')
  const qwen = models.filter((model) => model.id.startsWith('qwen'))
  const rest = models.filter((model) => !model.id.startsWith('qwen'))
  return { ...groupBy(rest, 'group'), ...groupQwenModels(qwen) }
}

/** The provider can be asked for its models: it has a host and, when it needs one, a key. */
const canAskForModels = (provider: Provider) =>
  Boolean(provider.apiHost?.trim()) && (!needsApiKey(provider) || provider.apiKey.trim().length > 0)

/** Ids typed in the custom tab: comma separated (ASCII or full-width), blanks dropped. */
const typedIds = (text: string) =>
  text
    .trim()
    .replaceAll('，', ',')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)

interface Props {
  open: boolean
  providerId: string
  onClose: () => void
}

const WizardModelManagerModal: FC<Props> = ({ open, providerId, onClose }) => {
  const { t, i18n } = useTranslation()
  const words = i18n.language.startsWith('zh') ? WORDS.zh : WORDS.en
  const { provider, models: added, addModel, removeModel } = useProvider(providerId)
  const [tab, setTab] = useState<Tab>('manage')
  const [form] = Form.useForm<CustomFields>()

  // the search text shows at once; the list follows it after a pause, as a transition
  const [typed, setTyped] = useState('')
  const [filter, setFilter] = useState('')
  const [filtering, startFiltering] = useTransition()
  const filterLater = useMemo(
    () => debounce((text: string) => startFiltering(() => setFilter(text)), SEARCH_DELAY_MS),
    []
  )
  useEffect(() => () => filterLater.cancel(), [filterLater])

  const searchRef = useRef<InputRef>(null)
  const [fetched, setFetched] = useState<Model[]>([])
  const [fetching, setFetching] = useState(false)

  // every opening starts on the manage tab with an empty search and an empty form
  useEffect(() => {
    if (!open) return
    setTab('manage')
    setTyped('')
    setFilter('')
    form.resetFields()
  }, [form, open, providerId])

  useEffect(() => {
    if (!open || tab !== 'manage' || !searchRef.current) return
    const focusing = setTimeout(() => searchRef.current?.focus(), FOCUS_DELAY_MS)
    return () => clearTimeout(focusing)
  }, [tab, open])

  const askable = canAskForModels(provider)
  /** Fetches the provider's model list; a quiet fetch says nothing when it cannot or fails. */
  const refetch = useCallback(
    async (quiet = false) => {
      if (!askable) {
        if (!quiet) window.toast.error({ title: words.cannotFetch })
        return
      }
      setFetching(true)
      try {
        setFetched((await fetchModels(provider)).filter(named))
      } catch (failure) {
        if (!quiet) {
          const title = failure instanceof Error ? failure.message : t('settings.models.req_error_model')
          window.toast.error({ title })
        }
      } finally {
        setFetching(false)
      }
    },
    [askable, provider, t, words.cannotFetch]
  )

  // runs again whenever the provider changes (a model added, a key typed), as long as the tab shows
  useEffect(() => {
    if (open && tab === 'manage') void refetch(true)
  }, [tab, refetch, open, providerId])

  const everything = useMemo(
    () => uniqBy([...(SYSTEM_MODELS[provider.id] || []), ...fetched, ...added], 'id'),
    [added, fetched, provider.id]
  )
  const listed = useMemo(() => filterModelsByKeywords(filter, everything), [everything, filter])
  const groups = useMemo(() => grouped(provider, listed), [listed, provider])
  const inProvider = useCallback((model: Model) => isModelInProvider(provider, model.id), [provider])
  const allListedAdded = listed.length > 0 && listed.every(inProvider)
  const remove = useCallback((model: Model) => removeModel(model), [removeModel])

  const add = useCallback(
    (model: Model) => {
      if (!named(model)) return
      if (!isNewApiProvider(provider)) {
        addModel(prepareModelForProviderAdd(model))
        return
      }
      const ready = prepareNewApiModelForAdd(model)
      if (ready) addModel(ready)
      else NewApiAddModelPopup.show({ title: t('settings.models.add.add_model'), provider, model })
    },
    [addModel, provider, t]
  )

  const addListed = () => {
    const missing = listed.filter((model) => !inProvider(model))
    const addThem = () => {
      if (isNewApiProvider(provider) && !missing.every(isValidNewApiModel)) {
        NewApiBatchAddModelPopup.show({
          title: t('settings.models.add.batch_add_models'),
          batchModels: missing,
          provider
        })
        return
      }
      missing.forEach(add)
    }
    window.modal.confirm({
      title: t('settings.models.manage.add_listed.label'),
      content: t('settings.models.manage.add_listed.confirm'),
      centered: true,
      onOk: addThem
    })
  }

  const onListButton = (event: MouseEvent) => {
    event.stopPropagation()
    if (allListedAdded) listed.filter(inProvider).forEach(remove)
    else addListed()
  }

  const addTyped = (values: CustomFields) => {
    const ids = typedIds(values.id)
    if (ids.some((id) => added.some((model) => model.id === id))) {
      window.toast.error(t('error.model.exists'))
      return
    }
    const single = ids.length === 1
    for (const id of ids) {
      const name = single ? values.name || id.toUpperCase() : id
      const group = values.group ?? getDefaultGroupName(ids[0], provider.id)
      addModel(prepareModelForProviderAdd({ id, provider: provider.id, name, group }))
    }
    form.resetFields()
    setTab('manage')
    window.toast.success({ title: t('settings.models.add.add_model') })
  }

  const listHint = allListedAdded ? 'settings.models.manage.remove_listed' : 'settings.models.manage.add_listed.label'
  const manageTab = (
    <Panel>
      <SearchRow>
        <Input
          ref={searchRef}
          size="large"
          allowClear
          value={typed}
          disabled={fetching}
          placeholder={t('settings.provider.search_placeholder')}
          prefix={<MagnifyingGlass size={16} style={{ marginRight: 4 }} />}
          onChange={({ target }) => {
            setTyped(target.value)
            filterLater(target.value)
          }}
        />
        <HStack gap={8}>
          <Tooltip title={t(listHint)} mouseLeaveDelay={0}>
            <Button
              type="default"
              size="large"
              disabled={fetching || listed.length === 0}
              icon={allListedAdded ? <ListDashes size={18} /> : <ListPlus size={18} />}
              onClick={onListButton}
            />
          </Tooltip>
          <Tooltip title={t('settings.models.manage.refetch_list')} mouseLeaveDelay={0}>
            <Button
              type="default"
              size="large"
              disabled={fetching}
              icon={<ArrowsClockwise size={16} />}
              onClick={() => void refetch()}
            />
          </Tooltip>
        </HStack>
      </SearchRow>
      <Spin spinning={fetching || filtering} indicator={<LoadingIcon color="var(--color-text-2)" />}>
        <ListArea>
          {listed.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t('settings.models.empty')}
              style={EMPTY_LIST_STYLE}
            />
          ) : (
            <ManageModelsList modelGroups={groups} provider={provider} onAddModel={add} onRemoveModel={remove} />
          )}
        </ListArea>
      </Spin>
    </Panel>
  )

  const customTab = (
    <Panel>
      <Hint>{words.customHint}</Hint>
      <CustomModelForm form={form} providerId={provider.id} onSubmit={addTyped} onClose={onClose} />
    </Panel>
  )

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={900}
      centered
      destroyOnHidden
      styles={{ body: { paddingTop: 8 } }}
      title={
        <TitleRow>
          <ProviderAvatar provider={provider} size={28} />
          <div>
            <TitleName>{getFancyProviderName(provider)}</TitleName>
            <TitleNote>{t('common.models', 'Models')}</TitleNote>
          </div>
        </TitleRow>
      }>
      <Tabs
        activeKey={tab}
        onChange={(key) => setTab(key as Tab)}
        items={[
          { key: 'manage', label: words.manage, children: manageTab },
          { key: 'custom', label: words.custom, children: customTab }
        ]}
      />
    </Modal>
  )
}

/** Id (required; typing it fills the name and the group), display name and group of hand-added models. */
const CustomModelForm: FC<{
  form: FormInstance<CustomFields>
  providerId: string
  onSubmit: (values: CustomFields) => void
  onClose: () => void
}> = ({ form, providerId, onSubmit, onClose }) => {
  const { t } = useTranslation()
  const field = (name: 'model_id' | 'model_name' | 'group_name') => ({
    label: t(`settings.models.add.${name}.label`),
    tooltip: t(`settings.models.add.${name}.tooltip`)
  })
  const placeholder = (name: 'model_id' | 'model_name' | 'group_name') => t(`settings.models.add.${name}.placeholder`)

  const followId = (id: string) => {
    form.setFieldValue('name', id)
    form.setFieldValue('group', getDefaultGroupName(id, providerId))
  }

  return (
    <Form form={form} layout="vertical" onFinish={onSubmit}>
      <Form.Item name="id" {...field('model_id')} rules={[{ required: true }]}>
        <Input
          placeholder={placeholder('model_id')}
          spellCheck={false}
          maxLength={200}
          onChange={({ target }) => followId(target.value)}
        />
      </Form.Item>
      <Form.Item name="name" {...field('model_name')}>
        <Input placeholder={placeholder('model_name')} spellCheck={false} />
      </Form.Item>
      <Form.Item name="group" {...field('group_name')}>
        <Input placeholder={placeholder('group_name')} spellCheck={false} />
      </Form.Item>
      <FormButtons>
        <Button onClick={onClose}>{t('common.close', 'Close')}</Button>
        <Button type="primary" htmlType="submit">
          {t('settings.models.add.add_model')}
        </Button>
      </FormButtons>
    </Form>
  )
}

const TitleRow = styled.div`
  display: flex; align-items: center; gap: 10px;
`
const TitleName = styled.div`
  font-size: 15px; font-weight: 700; color: var(--color-text);
`
const TitleNote = styled.div`
  font-size: 12px; color: var(--color-text-2);
`
const Panel = styled.div`
  min-height: 460px;
`
const SearchRow = styled.div`
  display: flex; align-items: center; gap: 10px; margin-bottom: 16px;
`
const ListArea = styled.div`
  height: 52vh;
`
const Hint = styled.p`
  margin: 0 0 18px; font-size: 13px; line-height: 1.7; color: var(--color-text-2);
`
const FormButtons = styled(Flex)`
  justify-content: flex-end; gap: 10px;
`

export default WizardModelManagerModal
