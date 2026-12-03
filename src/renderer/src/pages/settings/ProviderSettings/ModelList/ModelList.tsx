import { LoadingIcon } from '@renderer/components/Icons'
import CustomTag from '@renderer/components/Tags/CustomTag'
import { PROVIDER_URLS } from '@renderer/config/providers'
import { useProvider } from '@renderer/hooks/useProvider'
import { getProviderLabel } from '@renderer/i18n/label'
import type { Model } from '@renderer/types'
import { filterModelsByKeywords } from '@renderer/utils'
import { isNewApiProvider } from '@renderer/utils/provider'
import { Button, Spin } from 'antd'
import { groupBy } from 'lodash'
import { Boxes, CirclePlus, Download } from 'lucide-react'
import type { FC } from 'react'
import { memo, startTransition, useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { SettingHelpLink as Link, SettingHelpText as Help, SettingHelpTextRow as HelpRow, SettingSubtitle } from '../..'
import EditModelPopup from '../EditModelPopup/EditModelPopup'
import AddModelPopup from './AddModelPopup'
import DownloadOVMSModelPopup from './DownloadOVMSModelPopup'
import ManageModelsPopup from './ManageModelsPopup'
import ModelListGroup from './ModelListGroup'
import NewApiAddModelPopup from './NewApiAddModelPopup'

type Groups = [name: string, models: Model[]][]

/** Above this many models the grouping is done in a transition, with a spinner meanwhile. */
const LARGE = 10
/** Groups after the sixth start folded. */
const OPEN_GROUPS = 6
const GREY = '#8c8c8c'
const ICONS = { manage: <Boxes size={16} />, add: <CirclePlus size={16} />, download: <Download size={16} /> }
const SPACE = { heading: { marginBottom: 5 }, title: { marginTop: 0 }, none: { height: 5 } }

/** The models by group, groups sorted by name; with a query only the models it matches. */
function grouped(models: Model[], query = ''): Groups {
  const shown = query ? filterModelsByKeywords(query, models) : models
  return Object.entries(groupBy(shown, 'group')).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
}

/** The models of a provider by group, with the documentation links and the manage / add buttons. */
const ProviderModels: FC<{ providerId: string }> = ({ providerId }) => {
  const { t } = useTranslation()
  const { provider, models, removeModel: drop } = useProvider(providerId)
  const [groups, setGroups] = useState<Groups | null>(() => (models.length > LARGE ? null : grouped(models)))

  useEffect(() => {
    const regroup = () => setGroups(grouped(models))
    if (models.length > LARGE) startTransition(regroup)
    else regroup()
  }, [models])

  const edit = useCallback((model: Model) => EditModelPopup.show({ provider, model }), [provider])
  const count = useMemo(() => (groups ?? []).reduce((sum, [, list]) => sum + list.length, 0), [groups])
  const sites = PROVIDER_URLS[provider.id]?.websites
  const docs = sites?.docs
  const catalogue = sites?.models
  const modelsWord = t('common.models')
  const addTitle = t('settings.models.add.add_model')

  const addModel = () =>
    (isNewApiProvider(provider) ? NewApiAddModelPopup : AddModelPopup).show({ title: addTitle, provider })
  const download = () => DownloadOVMSModelPopup.show({ title: t('ovms.download.title'), provider })
  const manage = () => ManageModelsPopup.show({ providerId: provider.id })

  let help = <div style={SPACE.none} />
  if (provider.id === 'nvidia') {
    help = (
      <HelpRow>
        <Help>{t('settings.provider.nvidia.add_model_tip')}</Help>
      </HelpRow>
    )
  } else if (docs || catalogue) {
    help = (
      <HelpRow>
        <Help>{t('settings.provider.docs_check')} </Help>
        {docs ? (
          <Link target="_blank" href={docs}>
            {`${getProviderLabel(provider.id)} `}
            {t('common.docs')}
          </Link>
        ) : null}
        {docs && catalogue ? <Help>{t('common.and')}</Help> : null}
        {catalogue ? (
          <Link target="_blank" href={catalogue}>
            {modelsWord}
          </Link>
        ) : null}
        <Help>{t('settings.provider.docs_more_details')}</Help>
      </HelpRow>
    )
  }

  return (
    <>
      <SettingSubtitle style={SPACE.heading}>
        <div className="flex w-full items-center justify-between">
          <div className="flex flex-row items-center gap-2">
            <SettingSubtitle style={SPACE.title}>{modelsWord}</SettingSubtitle>
            {count > 0 ? (
              <CustomTag size={10} color={GREY}>
                {count}
              </CustomTag>
            ) : null}
          </div>
        </div>
      </SettingSubtitle>
      <Spin spinning={groups === null} indicator={<LoadingIcon color="var(--color-text-2)" />}>
        {groups && groups.length > 0 ? (
          <div className="flex flex-col gap-2.5">
            {groups.map(([name, list], index) => (
              <ModelListGroup
                key={name}
                groupName={name}
                models={list}
                defaultOpen={index < OPEN_GROUPS}
                onEditModel={edit}
                onRemoveModel={drop}
                onRemoveGroup={() => list.forEach((model) => drop(model))}
              />
            ))}
          </div>
        ) : null}
      </Spin>
      <div className="flex items-center justify-between">{help}</div>
      <div className="mt-2.5 flex gap-2">
        <ActionButton icon={ICONS.manage} onClick={manage}>
          {t('settings.models.actions.manage_all')}
        </ActionButton>
        {provider.id === 'ovms' ? (
          <ActionButton type="primary" icon={ICONS.download} onClick={download}>
            {t('settings.models.actions.download_model')}
          </ActionButton>
        ) : (
          <ActionButton type="primary" icon={ICONS.add} onClick={addModel}>
            {t('settings.models.actions.add_new')}
          </ActionButton>
        )}
      </div>
    </>
  )
}

/** The flat buttons under the model list. */
const ActionButton = styled(Button)`
  height: 34px;
  padding: 0 14px;
  border-radius: 6px;
  font-weight: 500;
  box-shadow: none;
  svg { stroke-width: 2; }
  &.ant-btn-default {
    color: var(--color-text); border-color: var(--color-border);
    background: color-mix(in srgb, var(--color-background) 90%, var(--color-primary));
  }
  &.ant-btn-primary { border-color: var(--color-primary); background: var(--color-primary); }
`

export default memo(ProviderModels)
