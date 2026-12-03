/**
 * The list the slash menu shows: the matching commands with icon, title and description (translated
 * where a translation exists), arrow keys to move (wrapping around), Enter to run, hover to pick.
 */
import '@renderer/assets/styles/CommandListPopover.css'

import { DynamicVirtualList, type DynamicVirtualListRef } from '@renderer/components/VirtualList'
import { useTheme } from '@renderer/context/ThemeProvider'
import type { SuggestionProps } from '@tiptap/suggestion'
import { Typography } from 'antd'
import type { RefObject } from 'react'
import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import type { Command } from './slashCommands'

export type SlashMenuHandle = SuggestionProps<Command> & {
  updateSelectedIndex(index: number): void
  selectCurrent(): void
  onKeyDown(event: KeyboardEvent): boolean
}

type Colours = { background: string; border: string; selected: string; shadow: string }

const LIGHT: Colours = {
  background: 'white',
  border: '#e1e5e9',
  selected: '#f0f0f0',
  shadow: '0 4px 12px rgba(0, 0, 0, 0.1)'
}
const DARK: Colours = {
  background: 'var(--color-background-soft, #222222)',
  border: 'var(--color-border, #ffffff19)',
  selected: 'var(--color-hover, rgba(40, 40, 40, 1))',
  shadow: '0 4px 12px rgba(0, 0, 0, 0.3)'
}

const estimateRowHeight = () => 50

const Frame = styled.div<{ $colours: Colours }>`
  display: flex; flex-direction: column; max-height: 280px; overflow: hidden;
  border: 1px solid ${({ $colours }) => $colours.border}; border-radius: 6px;
  background: ${({ $colours }) => $colours.background}; box-shadow: ${({ $colours }) => $colours.shadow};
`

const Row = styled.div<{ $highlight: string }>`
  display: flex; align-items: center; min-height: 46px; margin: 2px; padding: 10px 16px;
  border: none; border-radius: 4px; background-color: ${({ $highlight }) => $highlight}; cursor: pointer;
`

const RowBody = styled.div`
  display: flex; align-items: center; gap: 12px; width: 100%;
`

const IconBox = styled.div`
  display: flex; flex-shrink: 0; align-items: center; justify-content: center; width: 20px; height: 20px;
`

const Empty = styled.div`
  padding: 12px; color: #999; font-size: 14px; text-align: center;
`

const SlashMenu = ({ ref, ...props }: SuggestionProps<Command> & { ref?: RefObject<SlashMenuHandle | null> }) => {
  const { items, command } = props
  const { t } = useTranslation()
  const colours = useTheme().theme === 'dark' ? DARK : LIGHT
  const [selected, setSelected] = useState(0)
  const list = useRef<DynamicVirtualListRef>(null)
  // only keyboard moves scroll the list; hovering does not
  const followSelection = useRef(true)

  /** The translation of `richEditor.commands.<id>.<field>`, or the command's own text. */
  const shown = useCallback(
    (item: Command, field: 'title' | 'description') => {
      const key = `richEditor.commands.${item.id}.${field}`
      const value = t(key)
      return value === key ? item[field] : value
    },
    [t]
  )

  useEffect(() => {
    followSelection.current = true
    setSelected(0)
  }, [items])

  useEffect(() => {
    if (list.current && items.length > 0 && followSelection.current)
      list.current.scrollToIndex(selected, { align: 'auto' })
  }, [selected, items.length])

  const run = useCallback(
    (index: number) => {
      const item = items[index]
      if (item) command({ id: item.id, label: item.title })
    },
    [items, command]
  )

  const moveTo = useCallback((index: number) => {
    followSelection.current = true
    setSelected(index)
  }, [])

  const onKeyDown = useCallback(
    (event: KeyboardEvent): boolean => {
      if (items.length === 0) return false
      const last = items.length - 1
      const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
      if (step !== 0) {
        event.preventDefault()
        followSelection.current = true
        setSelected((index) => (step < 0 ? (index === 0 ? last : index - 1) : index === last ? 0 : index + 1))
        return true
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault()
        run(selected)
        return true
      }
      if (event.key !== 'Escape') return false
      event.preventDefault()
      return true
    },
    [items, selected, run]
  )

  useImperativeHandle(
    ref,
    () => ({ ...props, updateSelectedIndex: moveTo, selectCurrent: () => run(selected), onKeyDown }),
    [props, selected, run, onKeyDown, moveTo]
  )

  const renderItem = useCallback(
    (item: Command, index: number) => (
      <Row
        key={item.id}
        data-index={index}
        $highlight={index === selected ? colours.selected : 'transparent'}
        onClick={() => run(index)}
        onMouseEnter={() => {
          followSelection.current = false
          setSelected(index)
        }}>
        <RowBody>
          <IconBox>
            <item.icon size={16} />
          </IconBox>
          <div style={{ flex: 1, minWidth: 0 }}>
            <Typography.Text strong style={{ fontSize: '14px', display: 'block', lineHeight: '20px' }}>
              {shown(item, 'title')}
            </Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: '12px', lineHeight: '16px' }}>
              {shown(item, 'description')}
            </Typography.Text>
          </div>
        </RowBody>
      </Row>
    ),
    [selected, colours.selected, run, shown]
  )

  return (
    <Frame $colours={colours} className="command-list-popover">
      {items.length > 0 ? (
        <DynamicVirtualList
          ref={list}
          list={items}
          estimateSize={estimateRowHeight}
          size="100%"
          children={renderItem}
          scrollerStyle={{ overflow: 'auto' }}
        />
      ) : (
        <Empty>{t('richEditor.commands.noCommandsFound')}</Empty>
      )}
    </Frame>
  )
}

export default SlashMenu
