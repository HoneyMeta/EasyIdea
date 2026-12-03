/**
 * A compact pill that shows the label of the chosen option and opens a menu of the options (the
 * chosen one checked). Used for the language and proxy mode settings.
 */
import { CaretUpDown, Check } from '@phosphor-icons/react'
import type { MenuProps } from 'antd'
import { Dropdown } from 'antd'
import type { ReactNode } from 'react'
import { useState } from 'react'
import styled from 'styled-components'

type Option<V> = { label: ReactNode; value: V }

export type SelectorProps<V> = {
  options: Option<V>[]
  value?: V
  onChange(value: V): void
  /** Font size in px (13 by default). */
  size?: number
}

/** The menu opens on click under the pill's right end; `selector-dropdown` is styled globally. */
const MENU = { overlayClassName: 'selector-dropdown', trigger: ['click' as const], placement: 'bottomRight' as const }

export default function Selector<V extends string | number>({ options, value, onChange, size = 13 }: SelectorProps<V>) {
  const [menuOpen, setMenuOpen] = useState(false)
  // values may come as numbers or strings: compare loosely
  const isChosen = (option: Option<V>) => option.value == value
  const menu: MenuProps = {
    items: options.map(({ value: key, label }) => ({
      key,
      label,
      extra: <Mark>{key == value && <Check size={14} />}</Mark>
    })),
    onClick: ({ key }) => {
      onChange(key as V)
      setMenuOpen(false)
    }
  }

  return (
    <Dropdown
      {...MENU}
      menu={menu}
      open={menuOpen}
      onOpenChange={(next, { source }) => (next || source === 'trigger') && setMenuOpen(next)}>
      <Pill $size={size} $open={menuOpen}>
        {options.find(isChosen)?.label}
        <Caret size={size + 3} />
      </Pill>
    </Dropdown>
  )
}

const Caret = styled(CaretUpDown)`
  padding: 2px 0; border-radius: 4px; background-color: var(--color-background-soft); transition: background-color 0.2s;
`

const pressed = `background-color: var(--color-background-mute); ${Caret} { background-color: var(--color-background-mute); }`

const Pill = styled.div<{ $size: number; $open: boolean }>`
  display: flex; align-items: center; gap: 4px; padding: 3px 2px 3px 10px; border-radius: 99px;
  font-size: ${({ $size }) => $size}px; line-height: 1; cursor: pointer; transition: background-color 0.2s, opacity 0.2s;
  &:hover { ${pressed} }
  ${({ $open }) => ($open ? pressed : '')}
`

const Mark = styled.div`
  display: flex; justify-content: end; align-items: center; width: 20px;
`
