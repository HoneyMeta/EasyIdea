/**
 * The "思维导图" group at the top of the notes sidebar: the daily map (always there, cannot be
 * deleted), then the user's own maps with rename and delete on right-click, and "新建思维导图".
 */
import { CaretDown, CaretRight, Plus, TreeStructure } from '@phosphor-icons/react'
import { createMindMap, deleteMindMap, renameMindMap } from '@renderer/services/mindMap/store'
import type { MindMapRecord } from '@renderer/types/mindMap'
import type { InputRef, MenuProps } from 'antd'
import { Dropdown, Input, message, Modal, Tooltip } from 'antd'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import * as N from '../styles'
import * as S from './styles'

interface Props {
  maps: readonly MindMapRecord[]
  activeMapId: string | null
  open: boolean
  onToggle: () => void
  onOpen: (mapId: string) => void
  onDeleted: (mapId: string) => void
}

type NameDialog = { mode: 'create' } | { mode: 'rename'; map: MindMapRecord }

export const mapTitle = (map: MindMapRecord, dailyTitle: string, untitled: string) =>
  map.kind === 'daily' ? dailyTitle : map.title || untitled

export default function MindMapTreeGroup({ maps, activeMapId, open, onToggle, onOpen, onDeleted }: Props) {
  const { t } = useTranslation()
  const [dialog, setDialog] = useState<NameDialog | null>(null)
  const [name, setName] = useState('')
  const nameInput = useRef<InputRef>(null)
  const titleOf = (map: MindMapRecord) => mapTitle(map, t('mindMap.daily.title'), t('mindMap.sidebar.untitled'))

  const openDialog = (next: NameDialog) => {
    setName(next.mode === 'rename' ? next.map.title : t('mindMap.sidebar.defaultName'))
    setDialog(next)
  }

  const submit = async () => {
    const title = name.trim()
    if (!dialog || !title) return
    if (dialog.mode === 'rename') await renameMindMap(dialog.map.id, title)
    else onOpen((await createMindMap(title)).id)
    setDialog(null)
  }

  const askToDelete = (map: MindMapRecord) =>
    Modal.confirm({
      title: t('mindMap.sidebar.deleteTitle', { title: titleOf(map) }),
      content: t('mindMap.sidebar.deleteContent'),
      okText: t('common.delete'),
      cancelText: t('common.cancel'),
      okButtonProps: { danger: true },
      onOk: async () => {
        if (await deleteMindMap(map.id)) {
          onDeleted(map.id)
          message.success(t('mindMap.sidebar.deleted'))
        }
      }
    })

  const menuOf = (map: MindMapRecord): MenuProps => ({
    items: [
      { key: 'rename', label: t('common.rename') },
      { type: 'divider' },
      { key: 'delete', label: t('common.delete'), danger: true }
    ],
    onClick: ({ key, domEvent }) => {
      domEvent.stopPropagation()
      if (key === 'rename') openDialog({ mode: 'rename', map })
      else if (key === 'delete') askToDelete(map)
    }
  })

  const row = (map: MindMapRecord) => {
    const button = (
      <S.MapRow
        key={map.id}
        type="button"
        $depth={1}
        $active={activeMapId === map.id}
        $selected={false}
        data-testid={`mindmap-row-${map.id}`}
        onClick={() => onOpen(map.id)}>
        <TreeStructure size={14} weight={map.kind === 'daily' ? 'fill' : 'regular'} />
        <span title={titleOf(map)}>{titleOf(map)}</span>
      </S.MapRow>
    )
    return map.kind === 'daily' ? (
      button
    ) : (
      <Dropdown key={map.id} trigger={['contextMenu']} menu={menuOf(map)}>
        {button}
      </Dropdown>
    )
  }

  return (
    <N.TreeSection data-testid="mindmap-group">
      <N.SectionHead>
        <N.GroupToggle type="button" onClick={onToggle}>
          {open ? <CaretDown size={13} /> : <CaretRight size={13} />}
          <span>{t('mindMap.sidebar.group')}</span>
          <N.Count>{maps.length}</N.Count>
        </N.GroupToggle>
        <Tooltip title={t('mindMap.sidebar.create')}>
          <S.SectionAddButton
            type="button"
            aria-label={t('mindMap.sidebar.create')}
            onClick={() => openDialog({ mode: 'create' })}>
            <Plus size={13} />
          </S.SectionAddButton>
        </Tooltip>
      </N.SectionHead>
      {open && maps.map(row)}
      <Modal
        open={dialog !== null}
        title={dialog?.mode === 'rename' ? t('mindMap.sidebar.renameTitle') : t('mindMap.sidebar.create')}
        okText={dialog?.mode === 'rename' ? t('common.save') : t('mindMap.sidebar.createOk')}
        cancelText={t('common.cancel')}
        okButtonProps={{ disabled: !name.trim() }}
        onOk={() => void submit()}
        onCancel={() => setDialog(null)}
        afterOpenChange={(opened) => opened && nameInput.current?.focus({ cursor: 'all' })}
        destroyOnHidden>
        <Input
          ref={nameInput}
          value={name}
          maxLength={60}
          onChange={(event) => setName(event.target.value)}
          onPressEnter={() => void submit()}
          aria-label={t('mindMap.sidebar.nameLabel')}
        />
      </Modal>
    </N.TreeSection>
  )
}
