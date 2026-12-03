import { CaretRight, Minus, Plus } from '@phosphor-icons/react'
import ExpandableText from '@renderer/components/ExpandableText'
import FileItem from '@renderer/components/FileItem'
import ModelIdWithTags from '@renderer/components/ModelIdWithTags'
import CustomTag from '@renderer/components/Tags/CustomTag'
import { DynamicVirtualList as VirtualRows } from '@renderer/components/VirtualList'
import { getModelLogoById } from '@renderer/config/models'
import type { Model, Provider } from '@renderer/types'
import { isNewApiProvider } from '@renderer/utils/provider'
import { Avatar, Button, Tooltip } from 'antd'
import type { FC, MouseEvent } from 'react'
import { memo, useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { addInBatch } from './NewApiBatchAddModelPopup'
import { isModelInProvider, isValidNewApiModel } from './utils'

type Handler = (model: Model) => void
type Props = { modelGroups: Record<string, Model[]>; provider: Provider; onAddModel: Handler; onRemoveModel: Handler }

/** The list is flat for the virtual scroller: a header row per group, then (unless folded) its models. */
type Row = { kind: 'group'; name: string; models: Model[] } | { kind: 'model'; model: Model; closesGroup: boolean }

const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
const SCROLLER = { paddingRight: '10px', borderRadius: '2px' }
const ITEM_FRAME = { border: 'none', boxShadow: 'none' }
const GREEN = '#02B96B'
const MUTED = 'var(--color-text-3)'
const ROW_GUESS = 60

function rowsOf(groups: Record<string, Model[]>, folded: Set<string>): Row[] {
  const rows: Row[] = []
  for (const [name, models] of Object.entries(groups)) {
    if (models.length === 0) continue
    rows.push({ kind: 'group', name, models })
    if (folded.has(name)) continue
    models.forEach((model, index) => rows.push({ kind: 'model', model, closesGroup: index === models.length - 1 }))
  }
  return rows
}

type RowProps = { model: Model; added: boolean; closesGroup: boolean; onAdd: () => void; onRemove: () => void }

const ModelRow: FC<RowProps> = memo(({ model, added, closesGroup, onAdd, onRemove }) => {
  const { description, name } = model
  const shape = {
    borderRadius: closesGroup ? '0 0 2px 2px' : 0,
    borderBottomStyle: closesGroup ? ('solid' as const) : ('none' as const),
    marginBottom: closesGroup ? 6 : 0
  }
  const toggle = (
    <Button type="text" icon={added ? <Minus size={16} /> : <Plus size={16} />} onClick={added ? onRemove : onAdd} />
  )
  const info = {
    icon: <Avatar src={getModelLogoById(model.id)}>{name?.[0]?.toUpperCase()}</Avatar>,
    name: <ModelIdWithTags model={model} />,
    extra: description && <ExpandableText text={description} />,
    ext: '.model',
    actions: toggle
  }
  return (
    <div className="border border-[var(--color-border)] border-t-0 p-1" style={shape}>
      <FileItem style={{ ...ITEM_FRAME, backgroundColor: added ? 'rgba(0, 126, 0, 0.06)' : '' }} fileInfo={info} />
    </div>
  )
})

/** Fetched and known models of a provider by group, each with add / remove, groups foldable and addable at once. */
const ModelCatalogue: FC<Props> = ({ modelGroups, provider, onAddModel, onRemoveModel }) => {
  const { t } = useTranslation()
  const [folded, setFolded] = useState(new Set<string>())
  const rows = useMemo(() => rowsOf(modelGroups, folded), [modelGroups, folded])
  const has = useCallback((model: Model) => isModelInProvider(provider, model.id), [provider])
  const guess = useCallback(() => ROW_GUESS, [])
  const sticky = useCallback((index: number) => rows[index].kind === 'group', [rows])

  const toggleFold = (name: string) =>
    setFolded((now) => {
      const next = new Set(now)
      if (!next.delete(name)) next.add(name)
      return next
    })

  /** Removes the whole group when all of it is added, else adds what is missing. */
  const groupAction = (models: Model[]) => {
    if (models.every(has)) {
      models.filter(has).forEach(onRemoveModel)
      return
    }
    const missing = models.filter((model) => !has(model))
    if (isNewApiProvider(provider) && !missing.every(isValidNewApiModel)) void addInBatch(provider, missing)
    else missing.forEach(onAddModel)
  }

  const groupHeader = (row: Extract<Row, { kind: 'group' }>) => {
    const isFolded = folded.has(row.name)
    const complete = row.models.every(has)
    const run = (click: MouseEvent) => {
      click.stopPropagation()
      groupAction(row.models)
    }
    const hint = t(complete ? 'settings.models.manage.remove_whole_group' : 'settings.models.manage.add_whole_group')
    return (
      <div style={{ paddingBottom: isFolded ? 6 : 0 }}>
        <div
          onClick={() => toggleFold(row.name)}
          className="flex min-h-9 cursor-pointer items-center justify-between bg-[var(--color-background-mute)] px-[13px] text-[var(--color-text)]"
          style={{ borderRadius: isFolded ? 2 : '2px 2px 0 0', fontFamily: SANS }}>
          <div className="flex flex-1 items-center gap-2.5">
            <CaretRight
              size={16}
              strokeWidth={1.5}
              color={MUTED}
              style={{ transform: `rotate(${isFolded ? 0 : 90}deg)` }}
            />
            <span className="font-medium text-[13px]">{row.name}</span>
            <CustomTag size={10} color={GREEN}>
              {row.models.length}
            </CustomTag>
          </div>
          <Tooltip destroyOnHidden placement="top" mouseLeaveDelay={0} title={hint}>
            <Button type="text" icon={complete ? <Minus size={16} /> : <Plus size={16} />} onClick={run} />
          </Tooltip>
        </div>
      </div>
    )
  }

  return (
    <VirtualRows list={rows} overscan={5} scrollerStyle={SCROLLER} estimateSize={guess} isSticky={sticky}>
      {(row) =>
        row.kind === 'group' ? (
          groupHeader(row)
        ) : (
          <ModelRow
            model={row.model}
            added={has(row.model)}
            closesGroup={row.closesGroup}
            onAdd={() => onAddModel(row.model)}
            onRemove={() => onRemoveModel(row.model)}
          />
        )
      }
    </VirtualRows>
  )
}

export default memo(ModelCatalogue)
