import { loggerService } from '@logger'
import { MagnifyingGlass, Plus, UserGear } from '@phosphor-icons/react'
import { DeleteIcon, EditIcon } from '@renderer/components/Icons'
import { ProviderAvatar } from '@renderer/components/ProviderAvatar'
import { DynamicVirtualList as VirtualRows } from '@renderer/components/VirtualList'
import { useAllProviders, useProviders } from '@renderer/hooks/useProvider'
import { useTimer } from '@renderer/hooks/useTimer'
import ImageStorage from '@renderer/services/ImageStorage'
import type { Provider, ProviderType } from '@renderer/types'
import { isSystemProvider } from '@renderer/types'
import { getFancyProviderName, matchKeywordsInModel, matchKeywordsInProvider } from '@renderer/utils'
import { uuid } from '@renderer/utils/uuid'
import type { MenuProps } from 'antd'
import { Button, Dropdown, Input, Tag } from 'antd'
import type { FC, ReactNode } from 'react'
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import styled from 'styled-components'

import { notice } from '../notify'
import AddProviderPopup from './AddProviderPopup'
import ModelNotesPopup from './ModelNotesPopup'
import ProviderSetting from './ProviderSetting'
import UrlSchemaInfoPopup from './UrlSchemaInfoPopup'

const log = loggerService.withContext('ProviderList')

const ROUTE = '/settings/provider'
/** Height of the search and add rows above and below the list. */
const BAR = 50
const logoKey = (id: string) => `provider-${id}`
const SCROLLER = { flex: '1 1 auto', minHeight: 0, padding: 8, paddingRight: 5 }
const ITEM = { paddingBottom: 5 }
const AVATAR = { width: 22, height: 22 }
const SQUARE = { borderRadius: '2px' }
const ON_TAG = { marginLeft: 'auto', marginRight: 0, borderRadius: 2 }
const DANGER = { danger: true }

/** Enabled providers first, otherwise in the stored order. */
const enabledFirst = (providers: Provider[]) =>
  providers
    .map((provider, index) => ({ provider, index }))
    .sort((a, b) => Number(b.provider.enabled) - Number(a.provider.enabled) || a.index - b.index)
    .map(({ provider }) => provider)

async function ovmsSupported() {
  try {
    return await window.api.ovms.isSupported()
  } catch (failure) {
    log.warn('Fetching isOvmsSupported failed. Fallback to false.', failure as Error)
    return false
  }
}

/** What an easyidea://providers/api-keys link carries, as handed over in ?addProviderData=. */
type KeyLink = { id: string; apiKey: string; baseUrl: string; type?: ProviderType; name?: string }

const without = (logos: Record<string, string>, id: string) => {
  const next = { ...logos }
  delete next[id]
  return next
}

/** The providers page: the list (search, add, right-click actions) beside the selected provider's form. */
const ProviderCatalogue: FC = () => {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const all = useAllProviders()
  const { addProvider: insert, removeProvider: discard, updateProvider: change } = useProviders()
  const later = useTimer().setTimeoutTimer
  const [selected, select] = useState<Provider>(all[0])
  const [search, setSearch] = useState<string>('')
  const [logos, setLogos] = useState<Record<string, string>>({})
  const [withOvms, setWithOvms] = useState(false)
  const list = useRef<any>(null)
  const ordered = useMemo(() => enabledFirst(all), [all])
  const choose = useCallback((provider: Provider) => startTransition(() => select(provider)), [])

  useEffect(() => {
    void ovmsSupported().then(setWithOvms)
  }, [])

  useEffect(() => {
    const load = async () => {
      const found: Record<string, string> = {}
      for (const { id } of all) {
        if (!id) continue
        try {
          const stored = await ImageStorage.get(logoKey(id))
          if (stored) found[id] = stored
        } catch (failure) {
          log.error(`Failed to load logo for provider ${id}`, failure as Error)
        }
      }
      setLogos(found)
    }
    void load()
  }, [all])

  // ?id= selects a provider and scrolls it into view; the parameter is removed afterwards
  useEffect(() => {
    const wanted = params.get('id')
    if (!wanted) return
    const match = all.find((provider) => provider.id === wanted)
    choose(match ?? all[0])
    const row = ordered.findIndex((provider) => provider.id === wanted)
    const scroll = () => list.current?.scrollToIndex(row, { align: 'center' })
    if (match && row >= 0) later('scroll-to-selected-provider', scroll, 100)
    params.delete('id')
    setParams(params)
  }, [ordered, all, params, setParams, choose, later])

  // ?addProviderData= comes from a key link: confirm, then add the provider or its new key
  useEffect(() => {
    const raw = params.get('addProviderData')
    if (!raw) return
    const refuse = () => {
      notice.failed('settings.models.provider_key_add_failed_by_invalid_data')
      window.navigate(ROUTE)
    }
    let link: KeyLink
    try {
      link = JSON.parse(raw)
    } catch {
      refuse()
      return
    }
    if (!link.id || !link.apiKey || !link.baseUrl) {
      refuse()
      return
    }
    void (async () => {
      const { id, apiKey, baseUrl, type, name } = link
      const outcome = await UrlSchemaInfoPopup.show({ id, apiKey, baseUrl, type, name })
      window.navigate(`${ROUTE}?id=${id}`)
      const changed = outcome.updatedProvider
      if (!changed) return
      if (outcome.isNew) insert(changed)
      else change(changed)
      choose(changed)
      notice.done('settings.models.provider_key_added', { provider: outcome.displayName })
    })()
    // only a new parameter value starts it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])

  const storeLogo = async (id: string, logo: string, failedKey: string) => {
    try {
      await ImageStorage.set(logoKey(id), logo)
      setLogos((now) => (logo ? { ...now, [id]: logo } : without(now, id)))
    } catch (failure) {
      log.error('Failed to save logo', failure as Error)
      notice.failed(failedKey)
    }
  }

  const create = async () => {
    const answer = await AddProviderPopup.show()
    const name = answer.name.trim()
    if (!name) return
    const fresh = {
      id: uuid(),
      name,
      type: answer.type,
      apiKey: '',
      apiHost: '',
      models: [],
      enabled: true,
      isSystem: false
    }
    if (answer.logo) await storeLogo(fresh.id, answer.logo, 'message.error.save_provider_logo')
    insert(fresh as Provider)
    choose(fresh as Provider)
  }

  const edit = async (provider: Provider) => {
    const { name, type, logo } = await AddProviderPopup.show(provider)
    if (!name) return
    change({ ...provider, name, type })
    if (provider.id && logo !== undefined)
      await storeLogo(provider.id, logo || '', 'message.error.update_provider_logo')
  }

  const forget = async (provider: Provider) => {
    if (provider.id) {
      try {
        await ImageStorage.remove(logoKey(provider.id))
        setLogos((now) => without(now, provider.id))
      } catch (failure) {
        log.error('Failed to delete logo', failure as Error)
      }
    }
    choose(all.filter((candidate) => isSystemProvider(candidate))[0])
    discard(provider)
  }

  const remove = (provider: Provider) => {
    const question = { title: t('settings.provider.delete.title'), content: t('settings.provider.delete.content') }
    const button = { okText: t('common.delete'), okButtonProps: DANGER }
    window.modal.confirm({ ...question, ...button, centered: true, onOk: () => forget(provider) })
  }

  /** System providers only take notes; custom ones can also be edited and deleted. */
  const menuFor = (provider: Provider): MenuProps['items'] => {
    const entry = (key: string, label: string, icon: ReactNode, onClick: () => void) => ({ key, label, icon, onClick })
    const notes = entry('notes', t('settings.provider.notes.title'), <UserGear size={14} />, () =>
      ModelNotesPopup.show({ provider })
    )
    const editing = entry('edit', t('common.edit'), <EditIcon size={14} />, () => edit(provider))
    const deleting = {
      ...entry('delete', t('common.delete'), <DeleteIcon size={14} className="lucide-custom" />, () =>
        remove(provider)
      ),
      danger: true
    }
    const duplicated = all.filter((candidate) => candidate.id === provider.id).length > 1
    if (duplicated) return [editing, notes, deleting]
    if (isSystemProvider(provider)) return [notes]
    // a system provider that newer versions dropped can still be deleted
    if (provider.isSystem) return [notes, deleting]
    return [editing, notes, deleting]
  }

  const keywords = search.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = ordered.filter((provider) => {
    if (provider.id === 'ovms' && !withOvms) return false
    return (
      matchKeywordsInProvider(keywords, provider) ||
      provider.models.some((model) => matchKeywordsInModel(keywords, model))
    )
  })
  const guess = useCallback(() => 38, [])
  const searchHint = t('settings.provider.search')

  return (
    <div className="selectable flex w-full flex-row justify-between">
      <ProviderSetting key={selected.id} providerId={selected.id} />
      <div
        className="flex h-full min-h-0 flex-col border-[var(--color-border)] border-l-[0.5px] pb-1"
        style={{ minWidth: 'calc(var(--settings-width) + 10px)' }}>
        <Bar>
          <Input
            allowClear
            type="text"
            value={search}
            placeholder={searchHint}
            style={{ ...SQUARE, height: 34 }}
            suffix={<MagnifyingGlass size={14} />}
            onChange={({ target }) => setSearch(target.value)}
            onKeyDown={(press) => {
              if (press.key !== 'Escape') return
              press.stopPropagation()
              setSearch('')
            }}
          />
        </Bar>
        <VirtualRows
          ref={list}
          list={shown}
          overscan={3}
          data-tour="provider-list"
          estimateSize={guess}
          scrollerStyle={SCROLLER}
          itemContainerStyle={ITEM}>
          {(provider, index) => (
            <Dropdown trigger={['contextMenu']} menu={{ items: menuFor(provider) }}>
              <Row
                key={provider.id}
                className={provider.id === selected?.id ? 'active' : ''}
                data-tour={index === 0 ? 'provider-item' : undefined}
                onClick={() => choose(provider)}>
                <ProviderAvatar style={AVATAR} provider={provider} customLogos={logos} />
                <div className="ml-2 text-nowrap font-normal">{getFancyProviderName(provider)}</div>
                {provider.enabled ? (
                  <Tag color="green" style={ON_TAG}>
                    ON
                  </Tag>
                ) : null}
              </Row>
            </Dropdown>
          )}
        </VirtualRows>
        <Bar>
          <Button icon={<Plus size={16} />} style={{ ...SQUARE, width: '100%' }} onClick={create}>
            {t('button.add')}
          </Button>
        </Bar>
      </div>
    </div>
  )
}

const Bar = styled.div`
  flex: 0 0 ${BAR}px;
  height: ${BAR}px;
  padding: 8px 10px;
`

/** A provider in the list; the selected one is outlined. */
const Row = styled.div`
  display: flex; align-items: center; width: 100%; padding: 6px 12px; font-size: 14px;
  border: 1px solid transparent; border-radius: 2px; cursor: pointer; user-select: none; transition: all 0.2s ease-in-out;
  &:hover { background: var(--color-background-soft); }
  &.active { font-weight: 500 !important; border-color: var(--color-border); background: var(--color-background-soft); }
`

export default ProviderCatalogue
