import { Lightning, Minus } from '@phosphor-icons/react'
import { FreeTrialModelTag } from '@renderer/components/FreeTrialModelTag'
import ModelIdWithTags from '@renderer/components/ModelIdWithTags'
import { getModelLogo } from '@renderer/config/models'
import type { Model } from '@renderer/types'
import { Avatar, Button, Tooltip } from 'antd'
import type { ReactNode, Ref } from 'react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'

type Handler = (model: Model) => void
type Props = { ref?: Ref<HTMLDivElement>; model: Model; disabled?: boolean; onEdit: Handler; onRemove: Handler }

const ID_STYLE = { flex: 1, width: 0, overflow: 'hidden' } as const
const SYSTEM_SANS = { fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' }
const EDIT_ICON = <Lightning size={14} />
const REMOVE_ICON = <Minus size={14} />

/** One model of a provider: logo, id with capability tags, and the edit / remove buttons. */
function ModelRow({ ref, model, disabled, onEdit, onRemove }: Props) {
  const { t } = useTranslation()
  const initial = model.name?.[0]?.toUpperCase()
  const action = (hint: string, icon: ReactNode, run: () => void) => (
    <Tooltip title={hint} mouseLeaveDelay={0}>
      <Button type="text" disabled={disabled} icon={icon} onClick={run} />
    </Tooltip>
  )
  return (
    <div
      ref={ref}
      className="flex flex-row items-center gap-2 py-0.5 text-[14px] text-[var(--color-text)] leading-[1.3]"
      style={SYSTEM_SANS}>
      <div className="flex flex-1 items-center gap-2.5">
        <Avatar size={24} src={getModelLogo(model)}>
          {initial}
        </Avatar>
        <ModelIdWithTags model={model} style={ID_STYLE} />
        <FreeTrialModelTag model={model} />
      </div>
      <div className="inline-flex items-center">
        {action(t('models.edit'), EDIT_ICON, () => onEdit(model))}
        {action(t('settings.models.manage.remove_model'), REMOVE_ICON, () => onRemove(model))}
      </div>
    </div>
  )
}

export default memo(ModelRow)
