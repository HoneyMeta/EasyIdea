/**
 * useTour Hook - 用户引导 Hook
 * 提供页面级引导功能
 */
import { useRouteActivity } from '@renderer/context/RouteActivityContext'
import { getProjectIntroTourSteps } from '@renderer/services/tour'
import { PROJECT_INTRO_TOUR_ID, type TourId, tourService } from '@renderer/services/TourService'
import type { Config, DriveStep } from 'driver.js'
import { useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

export interface UseTourOptions {
  tourId: TourId
  steps: DriveStep[]
  config?: Partial<Config>
  autoStart?: boolean
  delay?: number
  skipIfCompleted?: boolean
  /** 项目模块页面：首次进入任一模块时，在本引导前插入共用的开场步骤（模块导航、AI 助手、存档） */
  projectIntro?: boolean
  deps?: unknown[]
}

export function useTour(options: UseTourOptions) {
  const {
    tourId,
    steps,
    config,
    autoStart = true,
    delay = 500,
    skipIfCompleted = true,
    projectIntro = false,
    deps = []
  } = options
  const { t } = useTranslation()
  const isRouteActive = useRouteActivity()
  const isRouteActiveRef = useRef(isRouteActive)
  const startedRef = useRef(false)

  useEffect(() => {
    isRouteActiveRef.current = isRouteActive
  }, [isRouteActive])

  const startTour = useCallback(async () => {
    if (startedRef.current) return
    startedRef.current = true

    const shown = await tourService.startTourWhenReady(tourId, steps, config, {
      skipIfCompleted,
      intro: projectIntro ? { tourId: PROJECT_INTRO_TOUR_ID, steps: getProjectIntroTourSteps(t) } : undefined,
      // keep-alive 页面切走后仍挂载着；排队中的引导轮到时若页面已不在前台就放弃
      isActive: () => isRouteActiveRef.current
    })
    // 没能展示（页面未就绪、排队期间切走等）时，下次回到该页面再试
    if (!shown) {
      startedRef.current = false
    }
  }, [tourId, steps, config, skipIfCompleted, projectIntro, t])

  const resetTour = useCallback(() => {
    tourService.resetTour(tourId)
    startedRef.current = false
  }, [tourId])

  const isCompleted = useCallback(() => {
    return tourService.isCompleted(tourId)
  }, [tourId])

  useEffect(() => {
    if (!autoStart || !isRouteActive) return

    const timer = setTimeout(() => {
      startTour()
    }, delay)

    return () => {
      clearTimeout(timer)
      // 排队中的引导由队列机制管理（轮到时会再检查页面是否仍在前台）；正在展示的见下面
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, delay, isRouteActive, ...deps])

  // The page left the foreground (keep-alive pages stay mounted) or went away while its tour was on screen:
  // take the tour down so it does not stay over the next page. It shows again when the page comes back.
  useEffect(() => {
    if (!isRouteActive) tourService.cancel(tourId)
  }, [isRouteActive, tourId])
  useEffect(() => () => void tourService.cancel(tourId), [tourId])

  return {
    startTour,
    resetTour,
    isCompleted,
    markCompleted: () => tourService.markCompleted(tourId),
    destroy: () => tourService.destroy()
  }
}

export default useTour
