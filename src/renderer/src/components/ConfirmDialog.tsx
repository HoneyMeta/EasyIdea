import { Check, X } from '@phosphor-icons/react'
import { Button } from 'antd'
import { createPortal } from 'react-dom'

type Props = { x: number; y: number; message: string; onConfirm: () => void; onCancel: () => void }

/** Tailwind classes of the bubble: centred above the point, a card with the question and two round buttons. */
const BUBBLE = {
  backdrop: 'fixed inset-0 z-[99998] bg-transparent',
  anchor: '-translate-x-1/2 -translate-y-full fixed z-[99999] mt-[-8px] transform',
  card: 'flex min-w-[160px] items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] p-3 shadow-[0_4px_12px_rgba(0,0,0,0.15)]',
  text: 'mr-2 text-sm leading-[1.4]',
  buttons: 'flex justify-center gap-2'
}
const ROUND = { width: 24, height: 24, minWidth: 24 }

/**
 * A yes/no bubble above a point of the page (the attachment preview asks with it). A click outside
 * counts as no.
 */
export default function ConfirmDialog({ x, y, message, onConfirm, onCancel }: Props) {
  if (typeof document === 'undefined') return null
  return createPortal(
    <>
      <div className={BUBBLE.backdrop} onClick={onCancel} />
      <div className={BUBBLE.anchor} style={{ left: `${x}px`, top: `${y}px` }}>
        <div className={BUBBLE.card}>
          <div className={BUBBLE.text}>{message}</div>
          <div className={BUBBLE.buttons}>
            <Button shape="circle" size="small" danger icon={<X />} style={ROUND} onClick={onCancel} />
            <Button
              shape="circle"
              size="small"
              type="primary"
              icon={<Check />}
              style={{ ...ROUND, backgroundColor: '#52c41a' }}
              onClick={onConfirm}
            />
          </div>
        </div>
      </div>
    </>,
    document.body
  )
}
