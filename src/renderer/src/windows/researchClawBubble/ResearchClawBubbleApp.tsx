/**
 * 科研Claw 悬浮窗：桌面宠物（Codex 桌宠格式皮肤）/ 经典悬浮球 双形态。
 * - 左键点击打开科研Claw 小窗，右键菜单（换肤/大小/设置/隐藏），按住拖拽移动
 * - 宠物形态会根据全局 OpenCode 会话活动切换动画：
 *   干活中 running / 写回复 review / 等你确认 waiting / 出错 failed / 完成庆祝 jumping
 * - 气泡字幕（照 Codex 桌宠）：显示宠物"说的话"——当前在做什么、等待授权、完成/出错；
 *   等待类字幕常驻，其余 5 秒淡出
 * - 窗口比宠物本体大（字幕区+留白），空白区域开启鼠标穿透，只有宠物本体可交互
 */
import {
  PET_FRAME_HEIGHT,
  PET_FRAME_WIDTH,
  type PetAnimationSpecs,
  type PetPose
} from '@renderer/components/DesktopPet/petSkins'
import PetSprite from '@renderer/components/DesktopPet/PetSprite'
import ResearchClawLogo from '@renderer/components/ResearchClaw/ResearchClawLogo'
import i18n from '@renderer/i18n'
import store from '@renderer/store'
import type { FC, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import styled from 'styled-components'

import { bubbleTitle, type PetActivityState } from './bubbleTitle'

const DRAG_THRESHOLD = 6
const CAPTION_HIDE_DELAY_MS = 5_000

type BubbleDragState = {
  active: boolean
  pointerId: number | null
  startScreenX: number
  startScreenY: number
  lastScreenX: number
  lastScreenY: number
  pointerOffsetX: number
  pointerOffsetY: number
  moved: boolean
}

const createIdleDragState = (): BubbleDragState => ({
  active: false,
  pointerId: null,
  startScreenX: 0,
  startScreenY: 0,
  lastScreenX: 0,
  lastScreenY: 0,
  pointerOffsetX: 0,
  pointerOffsetY: 0,
  moved: false
})

type PetCaption = { kind: string; text?: string }

type PetConfig = { skin: string; size: number }

/** 气泡字幕多语言：主进程只发语义 kind，这里按用户语言渲染（todo 为模型内容直接透传） */
function resolveCaptionText(caption: PetCaption): string {
  switch (caption.kind) {
    case 'task-started':
      return i18n.t('desktopPet.caption.taskStarted', '收到新任务，开工！')
    case 'tool':
      return i18n.t('desktopPet.caption.tool', { defaultValue: '正在使用 {{name}}…', name: caption.text || 'tool' })
    case 'todo':
      return caption.text || ''
    case 'composing':
      return i18n.t('desktopPet.caption.composing', '正在组织回复…')
    case 'awaiting-approval':
      return i18n.t('desktopPet.caption.awaitingApproval', '等你授权中…')
    case 'awaiting-question':
      return i18n.t('desktopPet.caption.awaitingQuestion', '有个问题需要你回答')
    case 'done':
      return i18n.t('desktopPet.caption.done', '任务完成！')
    case 'error':
      return i18n.t('desktopPet.caption.error', '呜…任务出错了')
    default:
      return caption.text || ''
  }
}

const STATE_CAPTION_ICONS: Partial<Record<PetActivityState, string>> = {
  waiting: '⏰',
  jumping: '✅',
  failed: '❌',
  running: '⚙️',
  review: '✍️'
}

const ResearchClawBubbleApp: FC = () => {
  const [isDragging, setIsDragging] = useState(false)
  const [dragDirection, setDragDirection] = useState<'left' | 'right'>('right')
  const [isHovering, setIsHovering] = useState(false)
  const dragStateRef = useRef<BubbleDragState>(createIdleDragState())
  const [currentStayLabel, setCurrentStayLabel] = useState(() => store.getState().workspaceContext.label)
  const [petConfig, setPetConfig] = useState<PetConfig | null>(null)
  const [petSkins, setPetSkins] = useState<
    Array<{ slug: string; spritesheetUrl?: string; animations?: PetAnimationSpecs }>
  >([])
  const [activityState, setActivityState] = useState<PetActivityState>('idle')
  const [caption, setCaption] = useState<string | null>(null)
  const captionTimerRef = useRef<number | null>(null)
  const activityStateRef = useRef<PetActivityState>('idle')
  activityStateRef.current = activityState

  useEffect(() => {
    const unsubscribe = store.subscribe(() => {
      const nextLabel = store.getState().workspaceContext.label
      setCurrentStayLabel((prevLabel) => (prevLabel === nextLabel ? prevLabel : nextLabel))
    })

    return unsubscribe
  }, [])

  const scheduleCaptionHide = useCallback(() => {
    if (captionTimerRef.current !== null) {
      window.clearTimeout(captionTimerRef.current)
      captionTimerRef.current = null
    }
    // 等待用户操作的字幕常驻，其余定时淡出
    if (activityStateRef.current === 'waiting') {
      return
    }
    captionTimerRef.current = window.setTimeout(() => {
      captionTimerRef.current = null
      setCaption(null)
    }, CAPTION_HIDE_DELAY_MS)
  }, [])

  const applyActivity = useCallback(
    (activity: { state: string; caption: PetCaption | null }) => {
      const nextState = (activity.state as PetActivityState) || 'idle'
      setActivityState(nextState)
      activityStateRef.current = nextState
      const captionText = activity.caption ? resolveCaptionText(activity.caption) : ''
      if (captionText) {
        setCaption(captionText)
        scheduleCaptionHide()
      } else if (nextState === 'idle') {
        setCaption(null)
      } else if (captionTimerRef.current === null && nextState !== 'waiting') {
        // 状态变了但没有新字幕：让旧字幕按时消失
        scheduleCaptionHide()
      }
    },
    [scheduleCaptionHide]
  )

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const [config, skins, activity] = await Promise.all([
          window.api.desktopPet.getConfig(),
          window.api.desktopPet.listSkins(),
          window.api.desktopPet.getActivity()
        ])
        if (cancelled) return
        setPetConfig(config)
        setPetSkins(skins)
        applyActivity(activity)
      } catch {
        // 桌宠配置不可用时维持经典悬浮球
        if (!cancelled) {
          setPetConfig({ skin: 'classic', size: 128 })
        }
      }
    }
    void load()

    const removeActivity = window.api.desktopPet.onActivityChanged(applyActivity)
    const removeConfig = window.api.desktopPet.onConfigChanged((config) => {
      setPetConfig(config)
      // 皮肤可能新导入，重新拉取列表
      void window.api.desktopPet
        .listSkins()
        .then(setPetSkins)
        .catch(() => undefined)
    })
    return () => {
      cancelled = true
      removeActivity()
      removeConfig()
    }
  }, [applyActivity])

  const finishDrag = useCallback((target?: HTMLButtonElement | null) => {
    const { pointerId } = dragStateRef.current

    if (target && pointerId !== null && target.hasPointerCapture(pointerId)) {
      target.releasePointerCapture(pointerId)
    }

    dragStateRef.current = {
      ...createIdleDragState(),
      moved: dragStateRef.current.moved
    }
    setIsDragging(false)
  }, [])

  useEffect(() => {
    const handleBlur = () => {
      dragStateRef.current = createIdleDragState()
      setIsDragging(false)
    }

    window.addEventListener('blur', handleBlur)

    return () => {
      window.removeEventListener('blur', handleBlur)
    }
  }, [])

  const handleOpenDialog = useCallback(() => {
    if (dragStateRef.current.moved) {
      dragStateRef.current.moved = false
      return
    }

    // 点开小窗视为已查看：解除完成(Ready)/出错(Blocked)驻留态
    try {
      window.api.desktopPet.ackActivity()
    } catch {
      // 旧版 preload 无此桥接时忽略
    }
    void window.api.researchClaw.showDialogWindow()
  }, [])

  const handleContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLButtonElement>) => {
      event.preventDefault()
      event.stopPropagation()
      dragStateRef.current.moved = false
      finishDrag(event.currentTarget)
      void window.api.researchClaw.showBubbleContextMenu()
    },
    [finishDrag]
  )

  const handlePointerDown = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) {
      return
    }

    event.currentTarget.setPointerCapture(event.pointerId)
    dragStateRef.current = {
      active: true,
      pointerId: event.pointerId,
      startScreenX: event.screenX,
      startScreenY: event.screenY,
      lastScreenX: event.screenX,
      lastScreenY: event.screenY,
      pointerOffsetX: event.clientX,
      pointerOffsetY: event.clientY,
      moved: false
    }
  }, [])

  const handlePointerMove = useCallback((event: ReactPointerEvent<HTMLButtonElement>) => {
    const dragState = dragStateRef.current
    if (!dragState.active || dragState.pointerId !== event.pointerId) {
      return
    }

    const deltaX = event.screenX - dragState.lastScreenX
    const deltaY = event.screenY - dragState.lastScreenY
    const totalDeltaX = event.screenX - dragState.startScreenX
    const totalDeltaY = event.screenY - dragState.startScreenY

    if (!dragState.moved && Math.hypot(totalDeltaX, totalDeltaY) >= DRAG_THRESHOLD) {
      dragState.moved = true
      setIsDragging(true)
    }

    if (dragState.moved && (deltaX !== 0 || deltaY !== 0)) {
      dragState.lastScreenX = event.screenX
      dragState.lastScreenY = event.screenY
      if (deltaX !== 0) {
        setDragDirection(deltaX > 0 ? 'right' : 'left')
      }
      const nextX = Math.round(event.screenX - dragState.pointerOffsetX)
      const nextY = Math.round(event.screenY - dragState.pointerOffsetY)
      void window.api.researchClaw.moveBubbleWindow(nextX, nextY)
    }
  }, [])

  const handlePointerEnd = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (dragStateRef.current.pointerId !== event.pointerId) {
        return
      }

      finishDrag(event.currentTarget)
    },
    [finishDrag]
  )

  const activeSkin = petConfig ? petSkins.find((skin) => skin.slug === petConfig.skin) : undefined
  // a skin that is not installed (any more) leaves the classic floating ball
  const spritesheetUrl = petConfig && petConfig.skin !== 'classic' ? activeSkin?.spritesheetUrl : undefined
  const isPetMode = !!spritesheetUrl && !!petConfig

  // 宠物形态：窗口比本体大（字幕区+留白），空白区域鼠标穿透，仅宠物本体可交互
  useEffect(() => {
    try {
      window.api.desktopPet.setMouseIgnore(isPetMode)
    } catch {
      // 旧版 preload 无此桥接时忽略
    }
  }, [isPetMode])

  const handlePetPointerEnter = useCallback(() => {
    setIsHovering(true)
    if (isPetMode) {
      window.api.desktopPet.setMouseIgnore(false)
    }
  }, [isPetMode])

  const handlePetPointerLeave = useCallback(() => {
    setIsHovering(false)
    if (isPetMode && !dragStateRef.current.active) {
      window.api.desktopPet.setMouseIgnore(true)
    }
  }, [isPetMode])

  // 显示姿态优先级：拖拽 > 等待确认 > 出错/庆祝/干活 > 悬停挥手 > 待机
  const resolvePose = (): PetPose => {
    if (isDragging) {
      return dragDirection === 'left' ? 'run-left' : 'run-right'
    }
    if (activityState === 'waiting') return 'waiting'
    if (activityState === 'failed') return 'failed'
    if (activityState === 'jumping') return 'jumping'
    if (activityState === 'running') return 'running'
    if (activityState === 'review') return 'review'
    if (isHovering) return 'waving'
    return 'idle'
  }

  const title = bubbleTitle(activityState, currentStayLabel)

  if (!isPetMode) {
    return (
      <ClassicRoot>
        <ClassicBubbleButton
          $dragging={isDragging}
          title={title}
          onClick={handleOpenDialog}
          onContextMenu={handleContextMenu}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onDragStart={(event) => event.preventDefault()}>
          <LogoShell>
            <ResearchClawLogo size={54} />
          </LogoShell>
        </ClassicBubbleButton>
      </ClassicRoot>
    )
  }

  const petSize = petConfig.size
  const petHeight = Math.round((petSize * PET_FRAME_HEIGHT) / PET_FRAME_WIDTH)
  const captionIcon = STATE_CAPTION_ICONS[activityState]
  const showCaption = !!caption

  return (
    <PetRoot>
      <CaptionZone>
        <SpeechBubble $visible={showCaption} $waiting={activityState === 'waiting'}>
          {captionIcon && <CaptionIcon>{captionIcon}</CaptionIcon>}
          <CaptionText>{caption}</CaptionText>
          <BubbleTail $waiting={activityState === 'waiting'} />
        </SpeechBubble>
      </CaptionZone>
      <PetButton
        style={{ width: petSize, height: petHeight }}
        $dragging={isDragging}
        title={title}
        onClick={handleOpenDialog}
        onContextMenu={handleContextMenu}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onPointerEnter={handlePetPointerEnter}
        onPointerLeave={handlePetPointerLeave}
        onDragStart={(event) => event.preventDefault()}>
        <PetSprite
          spritesheetUrl={spritesheetUrl}
          pose={resolvePose()}
          size={petSize}
          animationSpecs={activeSkin?.animations}
        />
        {activityState === 'waiting' && <AttentionDot aria-hidden />}
      </PetButton>
    </PetRoot>
  )
}

const ClassicRoot = styled.div`
  display: flex; align-items: center; justify-content: center; width: 100vw; height: 100vh;
  background: transparent; user-select: none;
`

const ClassicBubbleButton = styled.button<{ $dragging: boolean }>`
  position: relative; display: flex; align-items: center; justify-content: center; width: 74px; height: 74px;
  padding: 0; border: none; border-radius: 24px; background: transparent;
  cursor: ${({ $dragging }) => ($dragging ? 'grabbing' : 'grab')};
  touch-action: none; transition: transform 0.18s ease, filter 0.18s ease;

  &:hover {
    transform: ${({ $dragging }) => ($dragging ? 'none' : 'translateY(-1px) scale(1.04)')};
    filter: brightness(1.02);
  }
`

const PetRoot = styled.div`
  display: flex; flex-direction: column; align-items: center; justify-content: flex-end; width: 100vw;
  height: 100vh; background: transparent; user-select: none; overflow: hidden;
`

const CaptionZone = styled.div`
  display: flex; flex: 0 0 auto; align-items: flex-end; justify-content: center; width: 100%; height: 64px;
  padding-bottom: 6px; pointer-events: none;
`

const SpeechBubble = styled.div<{ $visible: boolean; $waiting: boolean }>`
  position: relative; display: inline-flex; align-items: center; gap: 5px; max-width: calc(100% - 16px);
  padding: 6px 10px;
  border: 1.5px solid ${({ $waiting }) => ($waiting ? 'rgba(245, 158, 11, 0.85)' : 'rgba(15, 23, 42, 0.55)')};
  border-radius: 11px; background: rgba(255, 255, 255, 0.96); box-shadow: 0 4px 14px rgba(15, 23, 42, 0.18);
  opacity: ${({ $visible }) => ($visible ? 1 : 0)};
  transform: translateY(${({ $visible }) => ($visible ? '0' : '5px')}) scale(${({ $visible }) => ($visible ? 1 : 0.92)});
  transition: opacity 0.22s ease, transform 0.22s ease; pointer-events: none;
`

const CaptionIcon = styled.span`
  flex: 0 0 auto; font-size: 13px; line-height: 1;
`

const CaptionText = styled.span`
  overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; color: #1e293b;
  font-size: 12px; font-weight: 600; line-height: 1.35; word-break: break-all;
`

const BubbleTail = styled.span<{ $waiting: boolean }>`
  position: absolute; bottom: -6px; left: 50%; width: 10px; height: 10px;
  border-right: 1.5px solid ${({ $waiting }) => ($waiting ? 'rgba(245, 158, 11, 0.85)' : 'rgba(15, 23, 42, 0.55)')};
  border-bottom: 1.5px solid ${({ $waiting }) => ($waiting ? 'rgba(245, 158, 11, 0.85)' : 'rgba(15, 23, 42, 0.55)')};
  background: rgba(255, 255, 255, 0.96); transform: translateX(-50%) rotate(45deg);
`

const PetButton = styled.button<{ $dragging: boolean }>`
  position: relative; display: flex; flex: 0 0 auto; align-items: flex-end; justify-content: center;
  padding: 0; border: none; background: transparent;
  cursor: ${({ $dragging }) => ($dragging ? 'grabbing' : 'grab')};
  touch-action: none;
`

const LogoShell = styled.span`
  position: relative; display: flex; align-items: center; justify-content: center;
`

const AttentionDot = styled.span`
  position: absolute; top: 4%; right: 10%; width: 12px; height: 12px; border-radius: 999px;
  background: #f59e0b; box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.28);
  animation: easyidea-pet-attention 1.2s ease-in-out infinite;

  @keyframes easyidea-pet-attention {
    0%,
    100% { transform: scale(1); opacity: 1; }
    50% { transform: scale(1.35); opacity: 0.7; }
  }
`

export default ResearchClawBubbleApp
