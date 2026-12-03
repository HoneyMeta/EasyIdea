/**
 * The formula box: a LaTeX text area with Cancel and Confirm (Mod+Enter confirms). Every change is
 * reported at once (onFormulaChange) so the formula in the note follows the typing. The box opens
 * below the formula, or above it when there is no room below, and keeps the editor from scrolling.
 */
import { useTheme } from '@renderer/context/ThemeProvider'
import { Button, Flex, Input } from 'antd'
import type { CSSProperties, FC, RefObject } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

/** x: horizontal centre; y: bottom of the formula; top: its top. */
type Anchor = { x: number; y: number; top?: number }

type MathInputDialogProps = { visible: boolean; defaultValue?: string; position?: Anchor } & {
  onSubmit(formula: string): void
  onCancel(): void
  onFormulaChange?(formula: string): void
  scrollContainer?: RefObject<HTMLDivElement | null>
}

const BOX_HEIGHT = 200
const MARGIN = 20

/** Fixed below the anchor, above it when the window has no room below; centred when there is none. */
function placement(anchor: Anchor | undefined): CSSProperties {
  if (!anchor) return { position: 'fixed', top: '50%', left: '50%', zIndex: 1000 }
  const above = window.innerHeight - anchor.y < BOX_HEIGHT + MARGIN && anchor.y > BOX_HEIGHT + MARGIN
  const vertical = above
    ? { top: 'auto', bottom: window.innerHeight - (anchor.top || anchor.y) + 10 }
    : { top: anchor.y + 10, bottom: 'auto' }
  return { position: 'fixed', ...vertical, left: anchor.x, transform: 'translate(-50%, 0)', zIndex: 1000 }
}

const MathInputDialog: FC<MathInputDialogProps> = (props) => {
  const { visible, defaultValue = '', position, scrollContainer } = props
  const t = useTranslation().t
  const dark = useTheme().theme === 'dark'
  const [formula, setFormula] = useState(defaultValue)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (visible) setFormula(defaultValue)
  }, [defaultValue, visible])

  // the editor does not scroll under the open box
  useEffect(() => {
    const scroller = scrollContainer?.current
    if (!visible || !scroller) return
    const before = { overflow: scroller.style.overflow, scrollbarGutter: scroller.style.scrollbarGutter }
    Object.assign(scroller.style, { overflow: 'hidden', scrollbarGutter: 'stable' })
    return () => void Object.assign(scroller.style, before)
  }, [scrollContainer, visible])

  // caret at the end of the formula
  useEffect(() => {
    const area = visible ? box.current?.querySelector('textarea') : null
    if (!area) return
    area.focus()
    area.setSelectionRange(area.value.length, area.value.length)
  }, [visible])

  if (visible !== true) return null

  const confirm = () => formula.trim() && props.onSubmit(formula.trim())
  const frame: CSSProperties = {
    ...placement(position),
    width: 360,
    maxWidth: '90vw',
    padding: 16,
    borderRadius: 8,
    background: dark ? 'var(--color-background-soft, #222222)' : 'white',
    border: `1px solid ${dark ? 'var(--color-border, #ffffff19)' : '#d9d9d9'}`,
    boxShadow: dark ? '0 4px 12px rgba(0, 0, 0, 0.3)' : '0 4px 12px rgba(0,0,0,0.15)'
  }

  return (
    <div ref={box} style={frame}>
      <Input.TextArea
        rows={4}
        value={formula}
        placeholder={t('richEditor.math.placeholder')}
        style={{ fontFamily: 'monospace', marginBottom: 12 }}
        onChange={({ target }) => {
          setFormula(target.value)
          props.onFormulaChange?.(target.value)
        }}
        onKeyDown={(event) => (event.metaKey || event.ctrlKey) && event.key === 'Enter' && confirm()}
      />
      <Flex gap={8} justify="flex-end">
        <Button onClick={props.onCancel} size="small">
          {t('common.cancel')}
        </Button>
        <Button onClick={confirm} size="small" type="primary">
          {t('common.confirm')}
        </Button>
      </Flex>
    </div>
  )
}

export default MathInputDialog
