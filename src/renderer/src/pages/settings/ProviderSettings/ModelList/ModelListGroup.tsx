import { Minus } from '@phosphor-icons/react'
import CustomCollapse from '@renderer/components/CustomCollapse'
import { DynamicVirtualList as VirtualRows, type DynamicVirtualListRef } from '@renderer/components/VirtualList'
import type { Model } from '@renderer/types'
import { Button, Tooltip } from 'antd'
import type { MouseEvent } from 'react'
import { memo, useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import ModelListItem from './ModelListItem'

type Handler = (model: Model) => void
type Props = { groupName: string; models: Model[]; defaultOpen: boolean; disabled?: boolean } & {
  onEditModel: Handler
  onRemoveModel: Handler
  onRemoveGroup(): void
}

/** Rows are about 48px (40 + padding); the list scrolls beyond 390px. */
const ROW_HEIGHT = 48
const SCROLLER = { maxHeight: '390px', padding: '4px 6px 4px 12px', scrollbarGutter: 'stable' } as const
const ROW = { padding: '4px 0' }
const HEADER = { header: { padding: '3px calc(6px + var(--scrollbar-width)) 3px 16px' } }
const OPENED = ['1']
const SHUT: string[] = []
const REMOVE_ICON = <Minus size={14} />

/** One group of a provider's models, folded open or shut, with a button that removes the whole group. */
function ModelGroup({ groupName, models, defaultOpen, disabled, onEditModel, onRemoveModel, onRemoveGroup }: Props) {
  const { t } = useTranslation()
  const list = useRef<DynamicVirtualListRef>(null)
  const estimate = useCallback(() => ROW_HEIGHT, [])

  // rows can only be measured once the panel is visible
  const onFold = useCallback((keys: string[] | string) => {
    const opened = Array.isArray(keys) ? keys.length > 0 : Boolean(keys)
    if (opened) requestAnimationFrame(() => list.current?.measure())
  }, [])

  const dropGroup = (click: MouseEvent) => {
    click.stopPropagation()
    onRemoveGroup()
  }

  const removeAll = t('settings.models.manage.remove_whole_group')
  const remover = (
    <Tooltip title={removeAll} mouseLeaveDelay={0}>
      <Button type="text" className="fold-action" disabled={disabled} icon={REMOVE_ICON} onClick={dropGroup} />
    </Tooltip>
  )

  return (
    <Hover>
      <CustomCollapse
        defaultActiveKey={defaultOpen ? OPENED : SHUT}
        onChange={onFold}
        styles={HEADER}
        label={<div className="flex items-center gap-2 font-semibold text-[13px]">{groupName}</div>}
        extra={remover}>
        <VirtualRows
          ref={list}
          list={models}
          overscan={5}
          estimateSize={estimate}
          scrollerStyle={SCROLLER}
          itemContainerStyle={ROW}>
          {(model) => <ModelListItem model={model} disabled={disabled} onEdit={onEditModel} onRemove={onRemoveModel} />}
        </VirtualRows>
      </CustomCollapse>
    </Hover>
  )
}

/** The remove-group button shows only while the pointer is over the group; the panel body has no padding. */
const Hover = styled.div`
  .fold-action { opacity: 0; transition: opacity 0.2s; will-change: opacity; transform: translateZ(0); }
  &:hover .fold-action { opacity: 1; }
  .ant-collapse-content-box { padding: 0 !important; }
`

export default memo(ModelGroup)
