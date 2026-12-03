/**
 * One bordered collapsible panel (antd Collapse with a single item): a header with a label, extra
 * content at the right and a rotating arrow. The header's corners follow whether it is open.
 */
import { CaretRight } from '@phosphor-icons/react'
import type { CollapseProps } from 'antd'
import { Collapse } from 'antd'
import { merge } from 'lodash'
import type { CSSProperties, ReactNode } from 'react'
import { memo, useState } from 'react'

type Passed = Pick<CollapseProps, 'collapsible' | 'style'> & {
  /** Open panels at first: the panel's key is '1' (open by default). */
  defaultActiveKey?: string[]
  activeKey?: string[]
  onChange?(activeKeys: string | string[]): void
}

type Props = Passed & {
  label: ReactNode
  extra: ReactNode
  children: ReactNode
  /** Unmount the body while folded. */
  destroyInactivePanel?: boolean
  styles?: Partial<Record<'header' | 'body', CSSProperties>>
}

const PANEL = { width: '100%', background: 'transparent', border: '1px solid var(--color-border)' }
const HEADER = { padding: '3px 16px', background: 'var(--color-background)', alignItems: 'center' }
const SPREAD = { justifyContent: 'space-between' }

const arrow: CollapseProps['expandIcon'] = ({ isActive }) => (
  <CaretRight size={16} color="var(--color-text-3)" style={{ transform: `rotate(${isActive ? 90 : 0}deg)` }} />
)

function OnePanel({ label, extra, children, destroyInactivePanel = false, styles, ...passed }: Props) {
  const defaultKeys = passed.defaultActiveKey ?? ['1']
  const [open, setOpen] = useState<string | string[]>(passed.activeKey || defaultKeys)
  // an open panel keeps its lower corners square, so the body joins the header
  const corners =
    open.length > 0 ? { borderTopLeftRadius: '2px', borderTopRightRadius: '2px' } : { borderRadius: '2px' }
  const itemStyles = merge({}, { header: { ...HEADER, ...SPREAD, ...corners }, body: { borderTop: 'none' } }, styles)
  const collapse: CollapseProps = {
    ...passed,
    bordered: false,
    style: merge({}, PANEL, passed.style),
    defaultActiveKey: defaultKeys,
    destroyOnHidden: destroyInactivePanel,
    expandIcon: arrow,
    onChange: (keys) => {
      setOpen(keys)
      passed.onChange?.(keys)
    },
    items: [{ key: '1', label, extra, children, styles: itemStyles }]
  }
  return <Collapse {...collapse} />
}

export default memo(OnePanel)
