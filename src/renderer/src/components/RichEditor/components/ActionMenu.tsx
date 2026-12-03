/**
 * A small menu at a fixed screen position (the table row/column menu). Choosing an item runs it and
 * closes the menu; a mouse press outside it or Escape closes it too.
 */
import { Menu } from 'antd'
import type { CSSProperties, FC, ReactNode } from 'react'
import { useEffect, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'

export type ActionMenuItem = { key: string; label: ReactNode; icon?: ReactNode; danger?: boolean; onClick(): void }

type Props = { show: boolean; position: { x: number; y: number }; items: ActionMenuItem[] } & {
  onClose(): void
  minWidth?: number
}

const PANEL: CSSProperties = {
  position: 'fixed',
  zIndex: 2000,
  overflow: 'hidden',
  borderRadius: 6,
  border: '1px solid var(--color-border)',
  background: 'var(--color-bg-base)',
  boxShadow: '0 6px 16px rgba(0,0,0,0.12)'
}

export const ActionMenu: FC<Props> = ({ show, position, items, onClose, minWidth = 168 }) => {
  const panel = useRef<HTMLDivElement | null>(null)
  const entries = useMemo(() => items.map(({ key, label, icon, danger }) => ({ key, label, icon, danger })), [items])

  useEffect(() => {
    if (!show) return
    const pressedOutside = ({ target }: MouseEvent) => {
      if (panel.current && !panel.current.contains(target as Node)) onClose()
    }
    const escaped = ({ key }: KeyboardEvent) => key === 'Escape' && onClose()
    document.addEventListener('mousedown', pressedOutside)
    document.addEventListener('keydown', escaped)
    return () => {
      document.removeEventListener('mousedown', pressedOutside)
      document.removeEventListener('keydown', escaped)
    }
  }, [show, onClose])

  const choose = ({ key }: { key: string }) => {
    items.find((item) => item.key === key)?.onClick()
    onClose()
  }

  if (show !== true) return null
  const menu = (
    <div ref={panel} style={{ ...PANEL, left: position.x, top: position.y, minWidth }}>
      <Menu selectable={false} items={entries} style={{ border: 'none' }} onClick={choose} />
    </div>
  )
  return createPortal(menu, document.body)
}
