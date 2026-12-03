import {
  CaretDown,
  CaretLeft,
  CaretRight,
  CaretUp,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  Scan
} from '@phosphor-icons/react'
import { LoadingIcon, ResetIcon } from '@renderer/components/Icons'
import { Button, Flex, Spin, Tooltip } from 'antd'
import type { KeyboardEvent, ReactNode, RefObject } from 'react'
import { memo, useImperativeHandle } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import type { DiagramPreviewHandle } from './types'
import type { DiagramActions } from './useDiagramActions'
import { useDiagramActions } from './useDiagramActions'

/** Pixels per press of an arrow button. */
const STEP = 20
/** Scale change per press of a zoom button. */
const ZOOM_STEP = 0.1

const SPINNER = <LoadingIcon color="var(--color-text-2)" />

interface DiagramFrameProps {
  /** The host element the preview draws into. */
  children: ReactNode
  ref?: RefObject<DiagramPreviewHandle | null>
  host: RefObject<HTMLDivElement | null>
  /** Names the downloaded files: `<source>-<time>.svg`. */
  source: string
  loading?: boolean
  /** Shown instead of the pad when set. */
  error?: string | null
  /** Shows the pan/zoom pad. */
  enableToolbar?: boolean
  /** Click or Enter/Space opens the drawing large (once it is drawn). */
  clickToOpen?: boolean
}

/**
 * Frame of a diagram preview: the loading spinner, the error text, the drawing and, when enabled, the
 * pan/zoom pad in the lower right corner. Exposes copy and download to the code-block toolbar.
 */
const DiagramFrame = ({
  children,
  ref,
  host,
  source,
  loading,
  error,
  enableToolbar,
  clickToOpen
}: DiagramFrameProps) => {
  const actions = useDiagramActions(host, source ?? 'svg')
  const { copy, download, openLarge } = actions

  useImperativeHandle(ref, () => ({ copy, download }))

  const opens = Boolean(clickToOpen) && !loading && !error
  const openOnKey = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    void openLarge()
  }

  return (
    <Spin spinning={loading} indicator={SPINNER}>
      <Frame
        vertical
        role="alert"
        className="image-preview-layout"
        tabIndex={opens ? 0 : undefined}
        style={opens ? { cursor: 'zoom-in' } : undefined}
        onClick={opens ? openLarge : undefined}
        onKeyDown={opens ? openOnKey : undefined}>
        {error && <Failure>{error}</Failure>}
        {children}
        {enableToolbar && !error && <PanZoomPad actions={actions} />}
      </Frame>
    </Spin>
  )
}

interface PadButtonProps {
  label: string
  icon: ReactNode
  onPress: () => void
}

const PadButton = memo(({ label, icon, onPress }: PadButtonProps) => (
  <Tooltip title={label} mouseEnterDelay={0.5} mouseLeaveDelay={0}>
    <Button shape="circle" role="button" aria-label={label} icon={icon} onClick={onPress} />
  </Tooltip>
))

/**
 * Three rows of round buttons:      ↑ ⛶
 *                                 ← ⟲ →
 *                                 − ↓ +
 */
const PanZoomPad = memo(({ actions }: { actions: DiagramActions }) => {
  const { t: label } = useTranslation()
  const { pan, zoom, openLarge } = actions
  const size = '1rem'

  return (
    <Pad className="preview-toolbar" role="toolbar" aria-label={label('preview.label')}>
      <PadRow>
        <PadGap />
        <PadButton label={label('preview.pan_up')} icon={<CaretUp size={size} />} onPress={() => pan(0, -STEP)} />
        <PadButton label={label('preview.dialog')} icon={<Scan size={size} />} onPress={openLarge} />
      </PadRow>
      <PadRow>
        <PadButton label={label('preview.pan_left')} icon={<CaretLeft size={size} />} onPress={() => pan(-STEP, 0)} />
        <PadButton
          label={label('preview.reset')}
          icon={<ResetIcon size={size} />}
          onPress={() => {
            pan(0, 0, true)
            zoom(1, true)
          }}
        />
        <PadButton label={label('preview.pan_right')} icon={<CaretRight size={size} />} onPress={() => pan(STEP, 0)} />
      </PadRow>
      <PadRow>
        <PadButton
          label={label('preview.zoom_out')}
          icon={<MagnifyingGlassMinus size={size} />}
          onPress={() => zoom(-ZOOM_STEP)}
        />
        <PadButton label={label('preview.pan_down')} icon={<CaretDown size={size} />} onPress={() => pan(0, STEP)} />
        <PadButton
          label={label('preview.zoom_in')}
          icon={<MagnifyingGlassPlus size={size} />}
          onPress={() => zoom(ZOOM_STEP)}
        />
      </PadRow>
    </Pad>
  )
})

// room for the pad, which fades in while the pointer is over the preview
const Frame = styled(Flex)`
  position: relative;
  min-height: 8rem;
  .special-preview { min-height: 8rem; }
  .preview-toolbar { opacity: 0; transition: opacity 0.3s ease-in-out; transform: translateZ(0); will-change: opacity; }
  &:hover .preview-toolbar { opacity: 1; }
`

const Failure = styled.div`
  padding: 16px; overflow: auto;
  border: 1px solid #ff4d4f; border-radius: 4px; color: #ff4d4f;
  white-space: pre-wrap; word-wrap: break-word;
`

const Pad = styled.div`
  position: absolute; right: 1em; bottom: 1em; z-index: 5;
  display: flex; flex-direction: column; align-items: center; gap: 4px;
  .ant-btn { line-height: 0; }
`

const PadRow = styled.div`
  display: flex; justify-content: center; gap: 4px; width: 100%;
`

const PadGap = styled.div`
  flex: 1;
`

export default memo(DiagramFrame)
