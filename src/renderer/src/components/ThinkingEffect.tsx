/**
 * The header of a reasoning block: a pulsing light bulb, the title (e.g. "Thought for 3s") and an
 * arrow showing whether the block is open. While the model is thinking and the block is closed, the
 * last finished lines of the reasoning scroll up under the title.
 */
import { CaretRight, Lightbulb } from '@phosphor-icons/react'
import { lightbulbVariants } from '@renderer/utils/motionVariants'
import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import { useMemo } from 'react'
import styled from 'styled-components'

interface Props {
  isThinking: boolean
  thinkingTimeText: ReactNode
  content: string
  expanded: boolean
}

/** Height of one scrolling line, in px. */
const LINE = 14
/** How many of the finished lines are kept on screen. */
const VISIBLE_LINES = 5

const BULB_PULSE = { variants: lightbulbVariants, initial: 'idle' } as const

/** The non-blank lines of the reasoning; while thinking, the last line is still being written. */
function finishedLines(content: string, thinking: boolean): string[] {
  const lines = (content || '').split('\n')
  if (thinking) lines.pop()
  return lines.filter((line) => line.trim() !== '')
}

/** The header grows with the scrolling lines, up to 75px; it is 38px with the title alone. */
const headerHeight = (lineCount: number) =>
  lineCount === 0 ? 38 : Math.min(75, Math.max(lineCount + 1, 2) * LINE + 25)

export default function ThinkingEffect({ isThinking, thinkingTimeText, content, expanded }: Props) {
  const lines = useMemo(() => finishedLines(content, isThinking), [content, isThinking])
  const scrolling = isThinking && !expanded
  const shownCount = scrolling ? lines.length : 0
  const openClass = expanded ? 'expanded' : ''
  const firstShown = Math.max(0, lines.length - VISIBLE_LINES)

  return (
    <HeaderBar style={{ height: headerHeight(shownCount) }} className={openClass}>
      <BulbSlot>
        <motion.div {...BULB_PULSE} animate={isThinking ? 'active' : 'idle'}>
          <Lightbulb size={shownCount < 2 ? 20 : 30} style={{ transition: 'width,height, 150ms' }} />
        </motion.div>
      </BulbSlot>
      <Middle>
        <TitleLine className={shownCount === 0 ? 'showThinking' : ''}>{thinkingTimeText}</TitleLine>
        {scrolling && (
          <FadingWindow>
            <Lines
              style={{ height: lines.length * LINE }}
              initial={{ y: -2 }}
              animate={{ y: -lines.length * LINE - 2 }}
              transition={{ duration: 0.15, ease: 'linear' }}>
              {lines.slice(firstShown).map((line, offset) => (
                <Line key={firstShown + offset}>{line}</Line>
              ))}
            </Lines>
          </FadingWindow>
        )}
      </Middle>
      <Arrow className={openClass}>
        <CaretRight size={20} color="var(--color-text-3)" />
      </Arrow>
    </HeaderBar>
  )
}

const HeaderBar = styled.div`
  position: relative; display: flex; align-items: center;
  width: 100%; min-width: 0; box-sizing: border-box; overflow: hidden;
  border: none; border-radius: inherit; background: transparent;
  transition: height 150ms ease, border-radius 150ms ease;
  pointer-events: auto; user-select: text; -webkit-user-select: text;
  &.expanded { border-radius: inherit; }
`

const centred = 'display: flex; align-items: center; justify-content: center;'

const BulbSlot = styled.div`
  position: relative; ${centred}
  width: 50px; height: 100%; flex-shrink: 0; padding-left: 5px; transition: width 150ms;
  > div { ${centred} }
`

const Middle = styled.div`
  position: relative; flex: 1; height: 100%; padding: 5px 0; overflow: hidden;
`

const TitleLine = styled.div`
  position: absolute; inset: 0 0 auto 0; z-index: 99; padding: 10px 0;
  font-size: 14px; line-height: 14px; font-weight: 500; transition: padding-top 150ms;
  color: var(--researchclaw-thinking-text-color, var(--color-text));
  &.showThinking { padding-top: 12px; }
`

const FadingWindow = styled.div`
  position: relative; width: 100%; height: 100%;
  mask: linear-gradient(to bottom, rgb(0 0 0 / 0%) 0%, rgb(0 0 0 / 0%) 35%, rgb(0 0 0 / 25%) 40%, rgb(0 0 0 / 100%) 90%, rgb(0 0 0 / 100%) 100%);
`

const Lines = styled(motion.div)`
  position: absolute; top: 100%; width: 100%;
  display: flex; flex-direction: column; justify-content: flex-end;
`

const Line = styled.div`
  width: 100%; font-size: 11px; line-height: 14px;
  color: var(--researchclaw-thinking-muted-text-color, var(--color-text-2));
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
`

const Arrow = styled.div`
  position: relative; ${centred}
  width: 40px; height: 100%; flex-shrink: 0; transition: transform 150ms;
  color: var(--researchclaw-thinking-muted-text-color, var(--color-text-2));
  &.expanded { transform: rotate(90deg); }
`
