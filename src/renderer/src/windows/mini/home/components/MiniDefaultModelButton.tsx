import { Check } from '@phosphor-icons/react'
import ModelAvatar from '@renderer/components/Avatar/ModelAvatar'
import { ActionIconButton } from '@renderer/components/Buttons'
import { agentModelFilter } from '@renderer/config/models/utils'
import { useProviders } from '@renderer/hooks/useProvider'
import type { Model } from '@renderer/types'
import { getFancyProviderName } from '@renderer/utils/naming'
import type { TooltipProps } from 'antd'
import { Empty, Popover, Tooltip } from 'antd'
import { sortBy } from 'lodash'
import type { ReactNode } from 'react'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

interface MiniDefaultModelButtonProps {
  model: Model
  onSelectModel: (model: Model) => void
  placement?: TooltipProps['placement']
  size?: number
  className?: string
  /** Lists only the models it accepts. */
  modelFilter?: (model: Model) => boolean
  /** Shown when no model is listed. */
  emptyText?: string
  /** Opens the list instead of the model's avatar button. */
  children?: ReactNode
}

const getMiniModelUniqId = (model?: Model) => (model?.id ? `${model.provider || ''}::${model.id}` : '')

const MiniDefaultModelButton = ({
  model,
  onSelectModel,
  placement = 'top',
  size = 30,
  className,
  modelFilter,
  emptyText,
  children
}: MiniDefaultModelButtonProps) => {
  const { t } = useTranslation()
  const { providers } = useProviders()
  const [open, setOpen] = useState(false)

  const groupedModels = useMemo(
    () =>
      providers
        .map((provider) => ({
          providerId: provider.id,
          providerName: getFancyProviderName(provider),
          models: sortBy(
            provider.models.filter((item) => agentModelFilter(item) && (!modelFilter || modelFilter(item))),
            'name'
          )
        }))
        .filter((group) => group.models.length > 0),
    [modelFilter, providers]
  )

  const currentModelId = useMemo(() => getMiniModelUniqId(model), [model])

  const handleSelect = useCallback(
    (nextModel: Model) => {
      onSelectModel(nextModel)
      setOpen(false)
    },
    [onSelectModel]
  )

  const content = useMemo(() => {
    if (groupedModels.length === 0) {
      return (
        <EmptyWrapper>
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText ?? t('openclaw.model_button.no_models')} />
        </EmptyWrapper>
      )
    }

    return (
      <MenuPanel>
        {groupedModels.map((group) => (
          <MenuGroup key={group.providerId}>
            <MenuGroupTitle>{group.providerName}</MenuGroupTitle>
            {group.models.map((item) => {
              const itemId = getMiniModelUniqId(item)
              const selected = itemId === currentModelId

              return (
                <MenuItem key={itemId} type="button" $selected={selected} onClick={() => handleSelect(item)}>
                  <MenuItemLeft>
                    <ModelAvatar model={item} size={18} />
                    <MenuItemName title={item.name}>{item.name}</MenuItemName>
                  </MenuItemLeft>
                  <MenuItemCheck>{selected ? <Check size={14} weight="bold" /> : null}</MenuItemCheck>
                </MenuItem>
              )
            })}
          </MenuGroup>
        ))}
      </MenuPanel>
    )
  }, [currentModelId, emptyText, groupedModels, handleSelect, t])

  return (
    <Popover
      content={content}
      trigger="click"
      open={open}
      onOpenChange={setOpen}
      placement={placement}
      styles={{ body: { padding: 8 } }}>
      {children ?? (
        <Tooltip
          title={t('openclaw.model_button.default_model', { name: model.name })}
          placement={placement}
          mouseLeaveDelay={0}>
          <SwitchButton
            className={className}
            aria-label={t('openclaw.model_button.switch_default_model', { name: model.name })}
            $size={size}>
            <ModelAvatar model={model} size={Math.max(18, size - 10)} />
          </SwitchButton>
        </Tooltip>
      )}
    </Popover>
  )
}

const SwitchButton = styled(ActionIconButton)<{ $size: number }>`
  width: ${({ $size }) => `${$size}px`};
  min-width: ${({ $size }) => `${$size}px`};
  height: ${({ $size }) => `${$size}px`};
  border-radius: 10px; -webkit-app-region: no-drag;

  &:hover,
  &:focus-visible { background: var(--color-background-soft); }
`

const MenuPanel = styled.div`
  width: min(320px, calc(100vw - 48px)); max-height: min(360px, calc(100vh - 96px)); overflow-y: auto;
  display: flex; flex-direction: column; gap: 8px;
`

const MenuGroup = styled.div`
  display: flex; flex-direction: column; gap: 4px;
`

const MenuGroupTitle = styled.div`
  padding: 2px 8px; color: var(--color-text-3); font-size: 11px; font-weight: 600;
`

const MenuItem = styled.button<{ $selected: boolean }>`
  display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%;
  padding: 8px 10px; border: none; border-radius: 10px;
  background: ${({ $selected }) => ($selected ? 'var(--color-primary-bg)' : 'transparent')};
  color: ${({ $selected }) => ($selected ? 'var(--color-primary)' : 'var(--color-text-1)')};
  cursor: pointer; text-align: left;

  &:hover {
    background: ${({ $selected }) => ($selected ? 'var(--color-primary-bg)' : 'var(--color-background-soft)')};
  }
`

const MenuItemLeft = styled.div`
  display: inline-flex; align-items: center; gap: 8px; min-width: 0;
`

const MenuItemName = styled.span`
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px;
`

const MenuItemCheck = styled.span`
  display: inline-flex; align-items: center; justify-content: center; width: 16px; min-width: 16px;
`

const EmptyWrapper = styled.div`
  width: 220px; padding: 8px;
`

export default MiniDefaultModelButton
