import { ArrowDown, ArrowUp } from '@phosphor-icons/react'
import { diffLines } from 'diff'
import type { FC } from 'react'
import { useCallback, useMemo, useRef, useState } from 'react'
import styled from 'styled-components'

interface SideBySideDiffViewProps {
  leftTitle: string
  rightTitle: string
  leftContent: string
  rightContent: string
  maxHeight?: string
}

type RowTone = 'ctx' | 'add' | 'del' | 'change' | 'empty'

interface DiffRow {
  leftNo: number | null
  rightNo: number | null
  left: string | null
  right: string | null
  leftTone: RowTone
  rightTone: RowTone
}

function splitPartLines(value: string): string[] {
  const lines = value.split('\n')
  // diffLines 的块通常以 \n 结尾，去掉末尾空串
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  return lines
}

/** 按行对齐两侧内容（IntelliJ 式左右分栏）：删除靠左、新增靠右、修改成对排列 */
function buildRows(leftContent: string, rightContent: string): DiffRow[] {
  const parts = diffLines(leftContent ?? '', rightContent ?? '')
  const rows: DiffRow[] = []
  let leftNo = 1
  let rightNo = 1
  let index = 0

  while (index < parts.length) {
    const part = parts[index]
    if (!part.added && !part.removed) {
      for (const line of splitPartLines(part.value)) {
        rows.push({ leftNo: leftNo++, rightNo: rightNo++, left: line, right: line, leftTone: 'ctx', rightTone: 'ctx' })
      }
      index += 1
      continue
    }

    // removed（可能紧跟 added，成对视为“修改”）
    const removedLines = part.removed ? splitPartLines(part.value) : []
    let addedLines: string[] = []
    if (part.removed && parts[index + 1]?.added) {
      addedLines = splitPartLines(parts[index + 1].value)
      index += 2
    } else if (part.added) {
      addedLines = splitPartLines(part.value)
      index += 1
    } else {
      index += 1
    }

    const pairCount = Math.max(removedLines.length, addedLines.length)
    for (let i = 0; i < pairCount; i++) {
      const left = i < removedLines.length ? removedLines[i] : null
      const right = i < addedLines.length ? addedLines[i] : null
      rows.push({
        leftNo: left != null ? leftNo++ : null,
        rightNo: right != null ? rightNo++ : null,
        left,
        right,
        leftTone: left != null ? (right != null ? 'change' : 'del') : 'empty',
        rightTone: right != null ? (left != null ? 'change' : 'add') : 'empty'
      })
    }
  }

  return rows
}

const SideBySideDiffView: FC<SideBySideDiffViewProps> = ({
  leftTitle,
  rightTitle,
  leftContent,
  rightContent,
  maxHeight = 'calc(100vh - 260px)'
}) => {
  const leftPaneRef = useRef<HTMLDivElement | null>(null)
  const rightPaneRef = useRef<HTMLDivElement | null>(null)
  const syncingVerticalScrollRef = useRef(false)
  const [activeChangeIndex, setActiveChangeIndex] = useState(0)
  const rows = useMemo(() => buildRows(leftContent, rightContent), [leftContent, rightContent])
  const changedCount = rows.filter((row) => row.leftTone !== 'ctx' || row.rightTone !== 'ctx').length
  const changeBlocks = useMemo(() => {
    const blocks: number[] = []
    let previousWasChanged = false
    rows.forEach((row, index) => {
      const rowChanged = row.leftTone !== 'ctx' || row.rightTone !== 'ctx'
      if (rowChanged && !previousWasChanged) {
        blocks.push(index)
      }
      previousWasChanged = rowChanged
    })
    return blocks
  }, [rows])
  const changeBlockCount = changeBlocks.length
  const visibleChangeIndex = changeBlockCount > 0 ? Math.min(activeChangeIndex, changeBlockCount - 1) : 0
  const activeRowIndex = changeBlocks[visibleChangeIndex] ?? null
  const syncVerticalScroll = useCallback((source: 'left' | 'right') => {
    if (syncingVerticalScrollRef.current) {
      return
    }

    const sourcePane = source === 'left' ? leftPaneRef.current : rightPaneRef.current
    const targetPane = source === 'left' ? rightPaneRef.current : leftPaneRef.current
    if (!sourcePane || !targetPane || Math.abs(targetPane.scrollTop - sourcePane.scrollTop) < 1) {
      return
    }

    syncingVerticalScrollRef.current = true
    targetPane.scrollTop = sourcePane.scrollTop
    window.requestAnimationFrame(() => {
      syncingVerticalScrollRef.current = false
    })
  }, [])
  const revealChangeBlock = useCallback(
    (index: number) => {
      const count = changeBlocks.length
      if (count === 0) {
        return
      }

      const nextIndex = (index + count) % count
      const rowIndex = changeBlocks[nextIndex]
      setActiveChangeIndex(nextIndex)
      window.requestAnimationFrame(() => {
        for (const pane of [leftPaneRef.current, rightPaneRef.current]) {
          const row = pane?.querySelector<HTMLElement>(`[data-diff-row-index="${rowIndex}"]`)
          if (!pane || !row) {
            continue
          }
          pane.scrollTop = Math.max(0, row.offsetTop - pane.clientHeight / 2 + row.offsetHeight / 2)
        }
      })
    },
    [changeBlocks]
  )

  return (
    <Wrap>
      <HeaderRow>
        <PaneTitle>{leftTitle}</PaneTitle>
        <PaneTitle $accent>
          <PaneTitleText>{rightTitle}</PaneTitleText>
          <HeaderActions>
            <ChangeCount>{changedCount > 0 ? `${changedCount} 处差异行` : '无差异'}</ChangeCount>
            <DiffNavigator>
              <NavButton
                type="button"
                disabled={changeBlockCount === 0}
                title="上一处差异"
                onClick={() => revealChangeBlock(visibleChangeIndex - 1)}>
                <ArrowUp size={12} />
                <span>上一处</span>
              </NavButton>
              <DiffPosition>
                {changeBlockCount > 0 ? `${visibleChangeIndex + 1}/${changeBlockCount}` : '0/0'}
              </DiffPosition>
              <NavButton
                type="button"
                disabled={changeBlockCount === 0}
                title="下一处差异"
                onClick={() => revealChangeBlock(visibleChangeIndex + 1)}>
                <ArrowDown size={12} />
                <span>下一处</span>
              </NavButton>
            </DiffNavigator>
          </HeaderActions>
        </PaneTitle>
      </HeaderRow>
      <DiffBody>
        <PaneScroller
          ref={leftPaneRef}
          style={{ maxHeight }}
          onScroll={() => {
            syncVerticalScroll('left')
          }}>
          <PaneContent>
            {rows.map((row, index) => (
              <PaneRow key={index} data-diff-row-index={index} $active={index === activeRowIndex}>
                <LineNo>{row.leftNo ?? ''}</LineNo>
                <Cell $tone={row.leftTone}>{row.left ?? ''}</Cell>
              </PaneRow>
            ))}
          </PaneContent>
        </PaneScroller>
        <PaneScroller
          ref={rightPaneRef}
          $right
          style={{ maxHeight }}
          onScroll={() => {
            syncVerticalScroll('right')
          }}>
          <PaneContent>
            {rows.map((row, index) => (
              <PaneRow key={index} data-diff-row-index={index} $active={index === activeRowIndex}>
                <LineNo>{row.rightNo ?? ''}</LineNo>
                <Cell $tone={row.rightTone}>{row.right ?? ''}</Cell>
              </PaneRow>
            ))}
          </PaneContent>
        </PaneScroller>
      </DiffBody>
    </Wrap>
  )
}

const Wrap = styled.div`
  border: 1px solid var(--color-border); border-radius: 10px; overflow: hidden;
`

const HeaderRow = styled.div`
  display: grid; grid-template-columns: 1fr 1fr;
  border-bottom: 1px solid var(--color-border); background: var(--color-list-item);
`

const PaneTitle = styled.div<{ $accent?: boolean }>`
  display: flex; align-items: center; justify-content: space-between;
  gap: 8px; padding: 6px 12px; font-size: 12px; font-weight: 600;
  color: ${(props) => (props.$accent ? 'var(--color-primary)' : 'var(--color-text-2)')};

  &:first-child { border-right: 1px solid var(--color-border); }
`

const PaneTitleText = styled.span`
  min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
`

const HeaderActions = styled.div`
  display: inline-flex; align-items: center; gap: 8px; flex-shrink: 0;
`

const ChangeCount = styled.span`
  font-size: 11px; font-weight: 400; color: var(--color-text-3);
`

const DiffNavigator = styled.div`
  display: inline-flex; align-items: center; gap: 4px;
`

const NavButton = styled.button`
  display: inline-flex; align-items: center; gap: 3px; height: 22px; padding: 0 7px;
  border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-background);
  color: var(--color-text-2); font-size: 11px; cursor: pointer;

  &:hover:not(:disabled) {
    border-color: color-mix(in srgb, var(--color-primary) 60%, var(--color-border) 40%);
    color: var(--color-primary);
    background: color-mix(in srgb, var(--color-primary) 8%, var(--color-background) 92%);
  }

  &:disabled { cursor: not-allowed; opacity: 0.45; }
`

const DiffPosition = styled.span`
  min-width: 34px; text-align: center; color: var(--color-text-3);
  font-family: var(--code-font-family, monospace); font-size: 11px;
`

const DiffBody = styled.div`
  display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); min-height: 0;
`

const PaneScroller = styled.div<{ $right?: boolean }>`
  min-width: 0; min-height: 0; overflow: auto; font-family: var(--code-font-family, monospace);
  font-size: 12px; line-height: 1.55; overscroll-behavior: contain;
  ${(props) => (props.$right ? 'border-left: 1px solid var(--color-border);' : '')}
`

const PaneContent = styled.div`
  display: inline-block; min-width: 100%;
`

const PaneRow = styled.div<{ $active?: boolean }>`
  display: grid; grid-template-columns: 44px max-content; min-width: 100%;
  box-shadow: ${(props) =>
    props.$active ? 'inset 0 0 0 1px rgba(245, 158, 11, 0.9), inset 4px 0 0 rgba(245, 158, 11, 0.9)' : 'none'};
`

const LineNo = styled.span`
  position: sticky; left: 0; z-index: 1; padding: 0 8px; text-align: right;
  color: var(--color-text-4, #b0b7bf); user-select: none;
  background: var(--color-list-item); border-right: 1px solid var(--color-border);
`

const Cell = styled.span<{ $tone: RowTone }>`
  padding: 0 10px; white-space: pre; width: max-content; min-width: max-content;
  color: ${(props) => (props.$tone === 'del' ? '#b3261e' : props.$tone === 'add' ? '#1a7d4f' : 'var(--color-text-2)')};
  background: ${(props) =>
    props.$tone === 'add'
      ? 'rgba(26, 156, 107, 0.13)'
      : props.$tone === 'del'
        ? 'rgba(192, 57, 43, 0.11)'
        : props.$tone === 'change'
          ? 'rgba(47, 111, 237, 0.08)'
          : props.$tone === 'empty'
            ? 'repeating-linear-gradient(45deg, transparent, transparent 5px, rgba(0,0,0,0.025) 5px, rgba(0,0,0,0.025) 10px)'
            : 'transparent'};
`

export default SideBySideDiffView
