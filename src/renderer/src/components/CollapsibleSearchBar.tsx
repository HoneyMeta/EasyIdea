/**
 * The search of a list header: a search icon that slides open into a small input. Escape clears
 * the search (a second Escape closes it); clearing or leaving it empty closes it again.
 */
import { MagnifyingGlass } from '@phosphor-icons/react'
import i18n from '@renderer/i18n'
import type { InputProps, InputRef } from 'antd'
import { Input, Tooltip } from 'antd'
import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import { memo, useEffect, useRef, useState } from 'react'

type Props = Pick<InputProps, 'placeholder' | 'style'> & {
  onSearch(text: string): void
  tooltip?: string
  icon?: ReactNode
  /** Width of the open input (all the room by default). */
  maxWidth?: string | number
}

const ease = (duration: number, delay = 0) => ({ duration, delay, ease: 'easeInOut' }) as const
/** The icon fades out as the input slides open, and back in once it has closed. */
const ICON_STATES = {
  visible: { opacity: 1, transition: ease(0.1, 0.3) },
  hidden: { opacity: 0, transition: ease(0.1) }
}
const ROW = { display: 'flex', alignItems: 'center', position: 'relative' } as const
const SLIDE = { overflow: 'hidden', flex: 1 }

function SearchToggle({ onSearch, placeholder, tooltip, icon, maxWidth = '100%', style }: Props) {
  const [expanded, setExpanded] = useState(false)
  const [text, setText] = useState('')
  const input = useRef<InputRef>(null)
  const glyph = icon ?? <MagnifyingGlass size={14} color="var(--color-icon)" />
  const searchLabel = i18n.t('common.search')

  useEffect(() => {
    if (expanded) input.current?.focus()
  }, [expanded])

  const search = (next: string) => {
    setText(next)
    onSearch(next)
  }
  const closeIfEmpty = () => !text && setExpanded(false)
  const inputStates = {
    expanded: { maxWidth, opacity: 1, transition: ease(0.3) },
    collapsed: { maxWidth: 0, opacity: 0, transition: ease(0.3) }
  }

  return (
    <div style={ROW}>
      <motion.div
        initial="collapsed"
        animate={expanded ? 'expanded' : 'collapsed'}
        variants={inputStates}
        style={SLIDE}>
        <Input
          ref={input}
          type="text"
          size="small"
          placeholder={placeholder ?? searchLabel}
          suffix={glyph}
          value={text}
          autoFocus
          allowClear
          style={{ ...style, width: style?.width ?? '100%' }}
          onChange={(event) => search(event.target.value)}
          onBlur={closeIfEmpty}
          onClear={() => {
            search('')
            setExpanded(false)
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            // the list's own Escape handling (closing a panel, say) must not see it
            event.stopPropagation()
            search('')
            closeIfEmpty()
          }}
        />
      </motion.div>
      <motion.div
        initial="visible"
        animate={expanded ? 'hidden' : 'visible'}
        variants={ICON_STATES}
        style={{ display: 'flex', cursor: 'pointer' }}
        onClick={() => setExpanded(true)}>
        <Tooltip title={tooltip ?? searchLabel} mouseEnterDelay={0.5} mouseLeaveDelay={0}>
          {glyph}
        </Tooltip>
      </motion.div>
    </div>
  )
}

export default memo(SearchToggle)
