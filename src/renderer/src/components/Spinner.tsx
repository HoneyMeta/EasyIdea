import { MagnifyingGlass } from '@phosphor-icons/react'
import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import styled from 'styled-components'

const Row = styled.div`
  display: flex; align-items: center; gap: 4px; padding: 0;
`
const PulsingRow = motion.create(Row)

/** Colours the row fades between while it is shown. */
const SHADES = { dark: { color: '#2a2a2a' }, light: { color: '#8C9296' } }
const FADE = { duration: 0.8, repeat: Infinity, repeatType: 'reverse', ease: 'easeInOut' } as const

/** "Searching…" line of web-search and citation blocks: a magnifier and the text, gently pulsing. */
export default function Spinner({ text }: { text: ReactNode }) {
  return (
    <PulsingRow variants={SHADES} initial="dark" animate={['dark', 'light']} transition={FADE}>
      <MagnifyingGlass size={16} style={{ color: 'unset' }} />
      <span>{text}</span>
    </PulsingRow>
  )
}
