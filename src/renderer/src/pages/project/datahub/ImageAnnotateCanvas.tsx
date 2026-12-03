/**
 * ImageAnnotateCanvas - 图片模式主视图：像画图软件一样直接在当前图片上圈选批注。
 * 右上角常驻操作条：圈选工具（矩形/椭圆）在左、「发送给 AI 修改」在右（无圈选时禁用）；
 * 每个圈选框挂气泡填写修改要求，圈选框可拖动、八向拉伸。
 */
import { Circle, CursorClick, PaperPlaneTilt, Rectangle, Trash } from '@phosphor-icons/react'
import { Button, Input, message, Popover, Tooltip } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

export interface DatahubAnnotationRegion {
  id: string
  shape: 'rect' | 'ellipse'
  /** 相对原图的归一化坐标（0-1） */
  x: number
  y: number
  width: number
  height: number
  note: string
}

export interface ImageAnnotateResult {
  /** 合成了圈选与编号标记的图片 */
  annotatedDataUrl: string
  regions: DatahubAnnotationRegion[]
}

interface ImageAnnotateCanvasProps {
  imageUrl: string
  altText?: string
  disabled?: boolean
  submitting?: boolean
  onSubmit: (result: ImageAnnotateResult) => void
}

interface RenderedImageRect {
  left: number
  top: number
  width: number
  height: number
}

/** dx/dy: -1=拖左/上边，1=拖右/下边，0=该方向不变 */
interface ResizeHandleSpec {
  dx: -1 | 0 | 1
  dy: -1 | 0 | 1
  cursor: string
}

type StageInteraction =
  | { type: 'draw'; startX: number; startY: number; x: number; y: number }
  | { type: 'move'; regionId: string; startX: number; startY: number; origin: DatahubAnnotationRegion }
  | {
      type: 'resize'
      regionId: string
      handle: ResizeHandleSpec
      startX: number
      startY: number
      origin: DatahubAnnotationRegion
    }

const ANNOTATION_COLOR = '#f5222d'
const MIN_REGION_SIZE = 0.012

const RESIZE_HANDLES: ResizeHandleSpec[] = [
  { dx: -1, dy: -1, cursor: 'nwse-resize' },
  { dx: 0, dy: -1, cursor: 'ns-resize' },
  { dx: 1, dy: -1, cursor: 'nesw-resize' },
  { dx: 1, dy: 0, cursor: 'ew-resize' },
  { dx: 1, dy: 1, cursor: 'nwse-resize' },
  { dx: 0, dy: 1, cursor: 'ns-resize' },
  { dx: -1, dy: 1, cursor: 'nesw-resize' },
  { dx: -1, dy: 0, cursor: 'ew-resize' }
]

function newRegionId() {
  return `region_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max)
}

/** object-fit: contain 下图片实际渲染区域（相对容器） */
function computeRenderedImageRect(image: HTMLImageElement | null): RenderedImageRect | null {
  if (!image || !image.naturalWidth || !image.naturalHeight) return null
  const { clientWidth, clientHeight, naturalWidth, naturalHeight } = image
  if (!clientWidth || !clientHeight) return null

  const scale = Math.min(clientWidth / naturalWidth, clientHeight / naturalHeight)
  const width = naturalWidth * scale
  const height = naturalHeight * scale
  return {
    left: (clientWidth - width) / 2,
    top: (clientHeight - height) / 2,
    width,
    height
  }
}

function applyMove(origin: DatahubAnnotationRegion, deltaX: number, deltaY: number): DatahubAnnotationRegion {
  return {
    ...origin,
    x: clamp(origin.x + deltaX, 0, 1 - origin.width),
    y: clamp(origin.y + deltaY, 0, 1 - origin.height)
  }
}

function applyResize(
  origin: DatahubAnnotationRegion,
  handle: ResizeHandleSpec,
  deltaX: number,
  deltaY: number
): DatahubAnnotationRegion {
  let { x, y, width, height } = origin

  if (handle.dx === 1) {
    width = clamp(origin.width + deltaX, MIN_REGION_SIZE, 1 - origin.x)
  } else if (handle.dx === -1) {
    const nextX = clamp(origin.x + deltaX, 0, origin.x + origin.width - MIN_REGION_SIZE)
    width = origin.x + origin.width - nextX
    x = nextX
  }

  if (handle.dy === 1) {
    height = clamp(origin.height + deltaY, MIN_REGION_SIZE, 1 - origin.y)
  } else if (handle.dy === -1) {
    const nextY = clamp(origin.y + deltaY, 0, origin.y + origin.height - MIN_REGION_SIZE)
    height = origin.y + origin.height - nextY
    y = nextY
  }

  return { ...origin, x, y, width, height }
}

async function composeAnnotatedImage(imageUrl: string, regions: DatahubAnnotationRegion[]): Promise<string> {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image()
    element.onload = () => resolve(element)
    element.onerror = () => reject(new Error('Failed to load image for annotation'))
    element.src = imageUrl
  })

  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas 2d context unavailable')

  context.drawImage(image, 0, 0)
  const strokeWidth = Math.max(3, Math.round(canvas.width / 320))
  const fontSize = Math.max(18, Math.round(canvas.width / 42))
  context.lineWidth = strokeWidth
  context.strokeStyle = ANNOTATION_COLOR
  context.font = `bold ${fontSize}px sans-serif`

  regions.forEach((region, index) => {
    const x = region.x * canvas.width
    const y = region.y * canvas.height
    const width = region.width * canvas.width
    const height = region.height * canvas.height

    context.beginPath()
    if (region.shape === 'ellipse') {
      context.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2)
    } else {
      context.rect(x, y, width, height)
    }
    context.stroke()

    const label = String(index + 1)
    const badgeRadius = Math.max(fontSize * 0.72, 14)
    const badgeX = x + badgeRadius * 0.6
    const badgeY = Math.max(y - badgeRadius * 0.4, badgeRadius)
    context.beginPath()
    context.fillStyle = ANNOTATION_COLOR
    context.arc(badgeX, badgeY, badgeRadius, 0, Math.PI * 2)
    context.fill()
    context.fillStyle = '#fff'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(label, badgeX, badgeY)
  })

  return canvas.toDataURL('image/png')
}

const ImageAnnotateCanvas: FC<ImageAnnotateCanvasProps> = ({ imageUrl, altText, disabled, submitting, onSubmit }) => {
  const { t } = useTranslation()
  const [activeTool, setActiveTool] = useState<'rect' | 'ellipse' | null>(null)
  const [regions, setRegions] = useState<DatahubAnnotationRegion[]>([])
  const [interaction, setInteraction] = useState<StageInteraction | null>(null)
  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null)
  const [composing, setComposing] = useState(false)
  const imageRef = useRef<HTMLImageElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const [imageRect, setImageRect] = useState<RenderedImageRect | null>(null)

  // 换图（AI 出新版本/回滚/上传）后清空未发送的圈选，避免批注错位到新图上
  useEffect(() => {
    setRegions([])
    setInteraction(null)
    setSelectedRegionId(null)
    setActiveTool(null)
  }, [imageUrl])

  const refreshImageRect = useCallback(() => {
    setImageRect(computeRenderedImageRect(imageRef.current))
  }, [])

  useEffect(() => {
    const handleResize = () => refreshImageRect()
    window.addEventListener('resize', handleResize)
    const observer = new ResizeObserver(handleResize)
    if (stageRef.current) observer.observe(stageRef.current)
    return () => {
      window.removeEventListener('resize', handleResize)
      observer.disconnect()
    }
  }, [refreshImageRect])

  const toNormalizedPoint = useCallback(
    (clientX: number, clientY: number) => {
      const stage = stageRef.current
      const rect = imageRect
      if (!stage || !rect) return null
      const bounds = stage.getBoundingClientRect()
      const x = (clientX - bounds.left - rect.left) / rect.width
      const y = (clientY - bounds.top - rect.top) / rect.height
      return {
        x: clamp(x, 0, 1),
        y: clamp(y, 0, 1)
      }
    },
    [imageRect]
  )

  const capturePointer = useCallback((pointerId: number) => {
    try {
      stageRef.current?.setPointerCapture(pointerId)
    } catch {
      /* ignore */
    }
  }, [])

  const handleStagePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || disabled) return
      setSelectedRegionId(null)
      if (!activeTool) return
      const point = toNormalizedPoint(event.clientX, event.clientY)
      if (!point) return
      capturePointer(event.pointerId)
      setInteraction({ type: 'draw', startX: point.x, startY: point.y, x: point.x, y: point.y })
    },
    [activeTool, capturePointer, disabled, toNormalizedPoint]
  )

  const handleRegionPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>, region: DatahubAnnotationRegion) => {
      if (event.button !== 0 || disabled) return
      event.stopPropagation()
      const point = toNormalizedPoint(event.clientX, event.clientY)
      if (!point) return
      capturePointer(event.pointerId)
      setSelectedRegionId(region.id)
      setInteraction({ type: 'move', regionId: region.id, startX: point.x, startY: point.y, origin: region })
    },
    [capturePointer, disabled, toNormalizedPoint]
  )

  const handleResizePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>, region: DatahubAnnotationRegion, handle: ResizeHandleSpec) => {
      if (event.button !== 0 || disabled) return
      event.stopPropagation()
      const point = toNormalizedPoint(event.clientX, event.clientY)
      if (!point) return
      capturePointer(event.pointerId)
      setSelectedRegionId(region.id)
      setInteraction({ type: 'resize', regionId: region.id, handle, startX: point.x, startY: point.y, origin: region })
    },
    [capturePointer, disabled, toNormalizedPoint]
  )

  const handleStagePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!interaction) return
      const point = toNormalizedPoint(event.clientX, event.clientY)
      if (!point) return

      if (interaction.type === 'draw') {
        setInteraction({ ...interaction, x: point.x, y: point.y })
        return
      }

      const deltaX = point.x - interaction.startX
      const deltaY = point.y - interaction.startY
      setRegions((prev) =>
        prev.map((region) => {
          if (region.id !== interaction.regionId) return region
          return interaction.type === 'move'
            ? applyMove(interaction.origin, deltaX, deltaY)
            : applyResize(interaction.origin, interaction.handle, deltaX, deltaY)
        })
      )
    },
    [interaction, toNormalizedPoint]
  )

  const handleStagePointerUp = useCallback(() => {
    if (!interaction) return
    if (interaction.type === 'draw') {
      const x = Math.min(interaction.startX, interaction.x)
      const y = Math.min(interaction.startY, interaction.y)
      const width = Math.abs(interaction.x - interaction.startX)
      const height = Math.abs(interaction.y - interaction.startY)
      if (width >= MIN_REGION_SIZE && height >= MIN_REGION_SIZE) {
        const region: DatahubAnnotationRegion = {
          id: newRegionId(),
          shape: activeTool || 'rect',
          x,
          y,
          width,
          height,
          note: ''
        }
        setRegions((prev) => [...prev, region])
        setSelectedRegionId(region.id)
      }
    }
    setInteraction(null)
  }, [activeTool, interaction])

  const updateRegionNote = useCallback((regionId: string, note: string) => {
    setRegions((prev) => prev.map((region) => (region.id === regionId ? { ...region, note } : region)))
  }, [])

  const removeRegion = useCallback((regionId: string) => {
    setRegions((prev) => prev.filter((region) => region.id !== regionId))
    setSelectedRegionId((prev) => (prev === regionId ? null : prev))
  }, [])

  const clearRegions = useCallback(() => {
    setRegions([])
    setSelectedRegionId(null)
  }, [])

  const handleSubmit = useCallback(async () => {
    if (regions.length === 0 || !imageUrl) return
    // 没写修改要求的圈选会让 AI 自行猜测怎么改，仍然扣费；发送前要求每处都写清楚
    const missing = regions.find((region) => !region.note.trim())
    if (missing) {
      setActiveTool(null)
      setSelectedRegionId(missing.id)
      message.warning(t('datahub.annotate.noteRequired', { index: regions.indexOf(missing) + 1 }))
      return
    }
    setComposing(true)
    try {
      const annotatedDataUrl = await composeAnnotatedImage(imageUrl, regions)
      onSubmit({ annotatedDataUrl, regions })
      clearRegions()
      setActiveTool(null)
    } finally {
      setComposing(false)
    }
  }, [clearRegions, imageUrl, onSubmit, regions, t])

  const draftStyle = useMemo(() => {
    if (interaction?.type !== 'draw' || !imageRect) return null
    const x = Math.min(interaction.startX, interaction.x)
    const y = Math.min(interaction.startY, interaction.y)
    const width = Math.abs(interaction.x - interaction.startX)
    const height = Math.abs(interaction.y - interaction.startY)
    return {
      left: imageRect.left + x * imageRect.width,
      top: imageRect.top + y * imageRect.height,
      width: width * imageRect.width,
      height: height * imageRect.height
    }
  }, [imageRect, interaction])

  const renderNoteEditor = (region: DatahubAnnotationRegion, index: number) => (
    // Popover 内容是 Stage 的 React 子节点：pointerdown 会沿 React 树冒泡到 Stage 触发取消选中，
    // 气泡随之关闭、按钮先被卸载，click 就永远派发不到删除按钮上——必须在这里截断。
    <NoteEditor onPointerDown={(event) => event.stopPropagation()}>
      <NoteEditorHeader>
        <NoteBadge>{index + 1}</NoteBadge>
        <Button size="small" type="text" danger icon={<Trash size={13} />} onClick={() => removeRegion(region.id)} />
      </NoteEditorHeader>
      <Input.TextArea
        value={region.note}
        onChange={(event) => updateRegionNote(region.id, event.target.value)}
        placeholder={t('datahub.annotate.notePlaceholder')}
        autoSize={{ minRows: 2, maxRows: 4 }}
        autoFocus
      />
    </NoteEditor>
  )

  return (
    <Stage
      ref={stageRef}
      $drawing={Boolean(activeTool) && !disabled}
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}>
      <StageImage
        ref={imageRef}
        src={imageUrl}
        draggable={false}
        alt={altText || 'preview'}
        onLoad={refreshImageRect}
      />

      {/* 右上角操作条：批注工具在左、发送按钮在右，常驻显示让用户一眼看懂用法；无圈选时发送禁用 */}
      <SendCorner data-tour="datahub-annotate-bar" onPointerDown={(event) => event.stopPropagation()}>
        <ToolBar>
          <Tooltip title={t('datahub.annotate.selectTool')}>
            <ToolButton $active={activeTool === null} onClick={() => setActiveTool(null)} disabled={disabled}>
              <CursorClick size={16} />
            </ToolButton>
          </Tooltip>
          <Tooltip title={t('datahub.annotate.rectTool')}>
            <ToolButton
              $active={activeTool === 'rect'}
              onClick={() => setActiveTool(activeTool === 'rect' ? null : 'rect')}
              disabled={disabled}>
              <Rectangle size={16} />
            </ToolButton>
          </Tooltip>
          <Tooltip title={t('datahub.annotate.ellipseTool')}>
            <ToolButton
              $active={activeTool === 'ellipse'}
              onClick={() => setActiveTool(activeTool === 'ellipse' ? null : 'ellipse')}
              disabled={disabled}>
              <Circle size={16} />
            </ToolButton>
          </Tooltip>
          {regions.length > 0 ? (
            <Tooltip title={t('datahub.annotate.clearAll')}>
              <ToolButton onClick={clearRegions} disabled={disabled}>
                <Trash size={16} />
              </ToolButton>
            </Tooltip>
          ) : null}
        </ToolBar>
        <Tooltip title={t('datahub.annotate.sendTooltip')}>
          {/* 禁用态的 Button 不触发鼠标事件，需要外层 span 让 Tooltip 始终可悬停 */}
          <SendButtonWrap>
            <Button
              type="primary"
              icon={<PaperPlaneTilt size={14} weight="fill" />}
              loading={composing || submitting}
              disabled={disabled || regions.length === 0}
              onClick={() => void handleSubmit()}>
              {regions.length > 0
                ? t('datahub.annotate.sendButton', { count: regions.length })
                : t('datahub.annotate.sendButtonEmpty')}
            </Button>
          </SendButtonWrap>
        </Tooltip>
      </SendCorner>

      {activeTool && regions.length === 0 && !interaction ? (
        <DrawHint>{t('datahub.annotate.inlineHint')}</DrawHint>
      ) : null}

      {imageRect
        ? regions.map((region, index) => {
            const selected = region.id === selectedRegionId
            return (
              <Popover
                key={region.id}
                open={selected && !interaction}
                content={renderNoteEditor(region, index)}
                placement="rightTop"
                trigger={[]}>
                <RegionMark
                  $ellipse={region.shape === 'ellipse'}
                  $selected={selected}
                  style={{
                    left: imageRect.left + region.x * imageRect.width,
                    top: imageRect.top + region.y * imageRect.height,
                    width: region.width * imageRect.width,
                    height: region.height * imageRect.height
                  }}
                  onPointerDown={(event) => handleRegionPointerDown(event, region)}>
                  <RegionBadge>{index + 1}</RegionBadge>
                  {region.note.trim() ? <RegionNotePreview>{region.note}</RegionNotePreview> : null}
                  {selected
                    ? RESIZE_HANDLES.map((handle) => (
                        <ResizeHandle
                          key={`${handle.dx}:${handle.dy}`}
                          style={{
                            left: `${((handle.dx + 1) / 2) * 100}%`,
                            top: `${((handle.dy + 1) / 2) * 100}%`,
                            cursor: handle.cursor
                          }}
                          onPointerDown={(event) => handleResizePointerDown(event, region, handle)}
                        />
                      ))
                    : null}
                </RegionMark>
              </Popover>
            )
          })
        : null}
      {draftStyle ? <RegionMark $ellipse={activeTool === 'ellipse'} $draft style={draftStyle} /> : null}
    </Stage>
  )
}

const Stage = styled.div<{ $drawing?: boolean }>`
  position: relative; width: 100%; height: 100%; min-height: 0; overflow: hidden;
  cursor: ${({ $drawing }) => ($drawing ? 'crosshair' : 'default')};
  touch-action: none; user-select: none;
`

const StageImage = styled.img`
  width: 100%; height: 100%; object-fit: contain; display: block; pointer-events: none;
`

const ToolBar = styled.div`
  display: flex; gap: 4px; padding: 4px; border-radius: 10px; border: 1px solid var(--color-border);
  background: color-mix(in srgb, var(--color-background) 92%, transparent);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.08); backdrop-filter: blur(6px);
`

const ToolButton = styled.button<{ $active?: boolean }>`
  display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px;
  border-radius: 8px;
  border: 1px solid ${({ $active }) => ($active ? 'var(--color-primary)' : 'transparent')};
  background: ${({ $active }) => ($active ? 'var(--color-primary-bg)' : 'transparent')};
  color: ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-text-2)')};
  cursor: pointer;

  &:hover:not(:disabled) { background: var(--color-primary-bg); color: var(--color-primary); }

  &:disabled { opacity: 0.5; cursor: not-allowed; }
`

const SendCorner = styled.div`
  position: absolute; top: 12px; right: 12px; z-index: 5; display: flex; align-items: center; gap: 8px;
`

const SendButtonWrap = styled.span`
  display: inline-flex;
`

const DrawHint = styled.div`
  position: absolute; top: 14px; left: 50%; transform: translateX(-50%); z-index: 4; padding: 6px 14px;
  border-radius: 999px; background: rgba(0, 0, 0, 0.62); color: #fff; font-size: 12px; pointer-events: none;
  white-space: nowrap;
`

const RegionMark = styled.div<{ $ellipse?: boolean; $draft?: boolean; $selected?: boolean }>`
  position: absolute;
  border: 2px solid ${ANNOTATION_COLOR};
  border-radius: ${({ $ellipse }) => ($ellipse ? '50%' : '4px')};
  background: ${({ $draft }) => ($draft ? 'rgba(245, 34, 45, 0.08)' : 'transparent')};
  pointer-events: ${({ $draft }) => ($draft ? 'none' : 'auto')};
  cursor: move;
  box-shadow: ${({ $selected }) => ($selected ? '0 0 0 2px rgba(245, 34, 45, 0.25)' : 'none')};
`

const RegionBadge = styled.span`
  position: absolute; top: -10px; left: -10px; display: inline-flex; align-items: center;
  justify-content: center; min-width: 20px; height: 20px; border-radius: 999px;
  background: ${ANNOTATION_COLOR};
  color: #fff; font-size: 12px; font-weight: 700; pointer-events: none;
`

const RegionNotePreview = styled.span`
  position: absolute; left: 12px; bottom: -22px; max-width: 220px; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; font-size: 11px; color: #fff; background: rgba(0, 0, 0, 0.6); border-radius: 6px;
  padding: 1px 8px; pointer-events: none;
`

const ResizeHandle = styled.div`
  position: absolute; width: 10px; height: 10px; transform: translate(-50%, -50%); border-radius: 3px;
  background: #fff;
  border: 2px solid ${ANNOTATION_COLOR};
  z-index: 2;
`

const NoteEditor = styled.div`
  display: flex; flex-direction: column; gap: 8px; width: 240px;
`

const NoteEditorHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between;
`

const NoteBadge = styled.span`
  display: inline-flex; align-items: center; justify-content: center; min-width: 22px; height: 22px;
  border-radius: 999px;
  background: ${ANNOTATION_COLOR};
  color: #fff; font-size: 12px; font-weight: 700;
`

export default ImageAnnotateCanvas
