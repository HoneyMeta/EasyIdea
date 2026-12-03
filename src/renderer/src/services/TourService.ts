/**
 * Tour Service - 用户引导服务
 * 基于 driver.js 实现分步引导功能
 */
import 'driver.js/dist/driver.css'
import '@renderer/styles/tour.css'

import i18n from '@renderer/i18n'
import { type Config, type Driver, driver, type DriveStep } from 'driver.js'

export type TourId =
  | 'home'
  | 'settings'
  | 'idea'
  | 'writing'
  | 'coding'
  | 'report'
  | 'datahub'
  | 'datahub-editor'
  | 'references'
  | 'authors'
  | 'archive'
  | 'journals'
  | 'skills'
  | 'researchclaw-mini'
  | 'project-intro'

/** 项目内各模块共用的开场引导（模块导航、AI 助手、存档），首次进入任一模块时并入该模块的引导一起展示 */
export const PROJECT_INTRO_TOUR_ID: TourId = 'project-intro'

// 这些模块的旧版引导都包含了导航/AI 助手等共用步骤，完成过任意一个的用户视为已看过开场引导
const LEGACY_PROJECT_MODULE_TOUR_IDS: readonly TourId[] = [
  'idea',
  'writing',
  'coding',
  'report',
  'datahub',
  'references',
  'journals',
  'authors',
  'skills'
]

export const TOUR_START_EVENT = 'easyidea-tour-start'
export const TOUR_END_EVENT = 'easyidea-tour-end'

export interface TourLifecycleDetail {
  tourId: TourId
}

const TOUR_STORAGE_KEY = 'easyidea_completed_tours'
const POST_DESTROY_REFRESH_DELAY_MS = 300

export interface TourStartOptions {
  timeout?: number
  skipIfCompleted?: boolean
  /** 共用的开场步骤：其 tourId 未完成时排在本引导自身步骤之前，随本引导一起标记完成 */
  intro?: { tourId: TourId; steps: DriveStep[] }
  /** 排队的引导真正开始前会再检查一次；返回 false（如用户已离开该页面）则丢弃，不标记完成 */
  isActive?: () => boolean
  /**
   * 引导期间用户一点进这个区域或开始打字，就关掉引导并把焦点还给输入框（引导仍记为已看过）。
   * 用于对话窗口：引导弹出时 driver.js 会把焦点抢到弹窗按钮上，用户打的字会丢、发不出去。
   */
  dismissOnInputIn?: string
}

interface TourPlan {
  steps: DriveStep[]
  completes: TourId[]
}

interface TourRequest {
  tourId: TourId
  steps: DriveStep[]
  config?: Partial<Config>
  options: TourStartOptions
}

// Tour 队列项
interface TourQueueItem extends TourRequest {
  resolve: (result: boolean) => void
}

class TourService {
  private driverInstance: Driver | null = null
  private completedTours: Set<TourId> = new Set()
  /** What this window changed in the list since it last saved it (see saveCompletedTours). */
  private unsavedChanges: { added: Set<TourId>; removed: Set<TourId>; cleared: boolean } = {
    added: new Set(),
    removed: new Set(),
    cleared: false
  }
  private tourQueue: TourQueueItem[] = []
  private isRunning = false
  private currentTourId: TourId | null = null
  private pendingTourIds: Set<TourId> = new Set()
  private persistTimer: number | null = null
  private postDestroyRefreshTimer: number | null = null
  private stopInputWatch: (() => void) | null = null
  /** set while cancel() takes down the running tour: it ends without counting as seen */
  private cancelling = false

  constructor() {
    this.loadCompletedTours()
    window.addEventListener('pagehide', this.flushCompletedTours)
  }

  private loadCompletedTours(): void {
    try {
      const stored = localStorage.getItem(TOUR_STORAGE_KEY)
      if (stored) {
        const tours = JSON.parse(stored) as TourId[]
        this.completedTours = new Set(tours)
        if (tours.some((tourId) => LEGACY_PROJECT_MODULE_TOUR_IDS.includes(tourId))) {
          this.completedTours.add(PROJECT_INTRO_TOUR_ID)
          // stored with this window's next save, as before
          if (!tours.includes(PROJECT_INTRO_TOUR_ID)) this.unsavedChanges.added.add(PROJECT_INTRO_TOUR_ID)
        }
      }
    } catch {
      this.completedTours = new Set()
    }
  }

  /**
   * Writes this window's changes since its last save onto the stored list. Every window that imports the
   * service (main window, ResearchClaw mini window) loads its own copy of the list when it opens; writing
   * that copy back whole put the mini window's early copy over the tours finished in the main window
   * since, so those tours showed again.
   */
  private saveCompletedTours(): void {
    const { added, removed, cleared } = this.unsavedChanges
    this.unsavedChanges = { added: new Set(), removed: new Set(), cleared: false }
    try {
      const stored = cleared ? [] : this.readStoredTours()
      const merged = new Set<TourId>(stored.filter((tourId) => !removed.has(tourId)))
      added.forEach((tourId) => merged.add(tourId))
      localStorage.setItem(TOUR_STORAGE_KEY, JSON.stringify([...merged]))
      // keep up with what the other windows finished as well
      merged.forEach((tourId) => this.completedTours.add(tourId))
    } catch {
      // Ignore storage errors
    }
  }

  private readStoredTours(): TourId[] {
    const stored = localStorage.getItem(TOUR_STORAGE_KEY)
    if (!stored) return []
    const parsed: unknown = JSON.parse(stored)
    return Array.isArray(parsed) ? (parsed as TourId[]) : []
  }

  private scheduleSaveCompletedTours(): void {
    if (this.persistTimer !== null) {
      window.clearTimeout(this.persistTimer)
    }

    this.persistTimer = window.setTimeout(() => {
      this.persistTimer = null
      this.saveCompletedTours()
    }, 0)
  }

  private flushCompletedTours = (): void => {
    // Only a save this window still owes goes out. Each window keeps the list it loaded at start (the
    // ResearchClaw mini window loads it once, before the user has finished anything), so writing it
    // unconditionally on close put that stale list back and every finished tour showed again after a restart.
    if (this.persistTimer === null) return
    window.clearTimeout(this.persistTimer)
    this.persistTimer = null

    this.saveCompletedTours()
  }

  private cleanupVisualState(): void {
    document.body.classList.remove('driver-active', 'driver-fade', 'driver-simple')

    document.getElementById('driver-dummy-element')?.remove()
    document.querySelectorAll('.driver-overlay').forEach((element) => element.remove())
    document.querySelectorAll('.driver-popover').forEach((element) => element.remove())
    document.querySelectorAll('.driver-active-element').forEach((element) => {
      element.classList.remove('driver-active-element', 'driver-no-interaction')
      element.removeAttribute('aria-haspopup')
      element.removeAttribute('aria-expanded')
      element.removeAttribute('aria-controls')
    })
  }

  private schedulePostDestroyRefresh(): void {
    if (this.postDestroyRefreshTimer !== null) {
      window.clearTimeout(this.postDestroyRefreshTimer)
    }

    this.postDestroyRefreshTimer = window.setTimeout(() => {
      this.postDestroyRefreshTimer = null

      const refreshTarget = (document.getElementById('root') as HTMLElement | null) ?? document.body
      const previousDisplay = refreshTarget.style.display

      refreshTarget.style.display = 'none'
      void refreshTarget.offsetHeight
      refreshTarget.style.display = previousDisplay

      document.body.getBoundingClientRect()
      window.dispatchEvent(new Event('resize'))
      window.requestAnimationFrame(() => {
        window.dispatchEvent(new Event('resize'))
      })
    }, POST_DESTROY_REFRESH_DELAY_MS)
  }

  private emitTourLifecycleEvent(eventName: string, tourId: TourId): void {
    window.dispatchEvent(
      new CustomEvent<TourLifecycleDetail>(eventName, {
        detail: { tourId }
      })
    )
  }

  private waitForLayoutStabilized(): Promise<void> {
    return new Promise((resolve) => {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => resolve())
      })
    })
  }

  private async prepareTourStart(tourId: TourId): Promise<void> {
    this.emitTourLifecycleEvent(TOUR_START_EVENT, tourId)
    await this.waitForLayoutStabilized()
  }

  /**
   * 检查是否已完成指定引导
   */
  isCompleted(tourId: TourId): boolean {
    return this.completedTours.has(tourId)
  }

  /**
   * 标记引导为已完成
   */
  markCompleted(tourId: TourId): void {
    this.completedTours.add(tourId)
    this.unsavedChanges.added.add(tourId)
    this.unsavedChanges.removed.delete(tourId)
    this.scheduleSaveCompletedTours()
  }

  /**
   * 重置指定引导（允许再次显示）
   */
  resetTour(tourId: TourId): void {
    this.completedTours.delete(tourId)
    this.unsavedChanges.removed.add(tourId)
    this.unsavedChanges.added.delete(tourId)
    this.scheduleSaveCompletedTours()
  }

  /**
   * 重置所有引导
   */
  resetAllTours(): void {
    this.completedTours.clear()
    this.unsavedChanges = { added: new Set(), removed: new Set(), cleared: true }
    this.scheduleSaveCompletedTours()
  }

  /**
   * 启动引导
   */
  startTour(steps: DriveStep[], config?: Partial<Config>): void {
    // 仅清理之前的实例，不触发队列处理
    this.cleanupInstance()

    const defaultConfig: Config = {
      showProgress: true,
      showButtons: ['next', 'previous', 'close'],
      nextBtnText: i18n.t('tour.buttons.next'),
      prevBtnText: i18n.t('tour.buttons.previous'),
      doneBtnText: i18n.t('tour.buttons.done'),
      progressText: '{{current}} / {{total}}',
      popoverClass: 'easyidea-tour-popover',
      animate: true,
      allowClose: false, // 禁止点击遮罩层关闭，只能通过按钮关闭
      disableActiveInteraction: true, // 禁止与高亮元素交互
      stagePadding: 12,
      stageRadius: 10,
      overlayColor: 'rgba(0, 0, 0, 0.25)',
      ...config,
      onCloseClick: (_element, _step, _opts) => {
        config?.onCloseClick?.(_element, _step, _opts)
        this.destroy()
      },
      onNextClick: (element, step, opts) => {
        config?.onNextClick?.(element, step, opts)
        if (!this.driverInstance?.hasNextStep()) {
          this.destroy()
        } else {
          this.driverInstance?.moveNext()
        }
      }
    }

    this.driverInstance = driver(defaultConfig)
    this.driverInstance.setSteps(steps)
    this.driverInstance.drive()
  }

  /**
   * 仅清理实例，不影响队列状态
   */
  private cleanupInstance(): void {
    if (this.driverInstance) {
      this.driverInstance.destroy()
      this.driverInstance = null
    }
  }

  /**
   * 销毁当前引导实例并处理队列
   */
  destroy(): void {
    const instance = this.driverInstance
    const finishedTourId = this.currentTourId
    const wasRunning = instance !== null || this.isRunning

    this.stopInputWatch?.()
    this.stopInputWatch = null

    if (instance) {
      this.driverInstance = null
      this.cleanupVisualState()
      instance.destroy()
    }

    // 只有在确实有实例被销毁时才重置状态和处理队列
    if (wasRunning) {
      this.isRunning = false
      this.currentTourId = null
      if (finishedTourId) {
        this.emitTourLifecycleEvent(TOUR_END_EVENT, finishedTourId)
      }
      this.schedulePostDestroyRefresh()
      // 延迟处理队列，确保上一个 tour 完全清理
      setTimeout(() => this.processQueue(), 100)
    }
  }

  /**
   * Takes down the tour `tourId` if it is the one on screen, because its page went away (a keep-alive page
   * left for another one stays mounted, so the tour would otherwise stay over the new page). Unlike closing
   * it, this does not count as seen: the tour shows again when its page comes back. Returns whether it ran.
   */
  cancel(tourId: TourId): boolean {
    if (this.currentTourId !== tourId || !this.driverInstance) return false
    this.cancelling = true
    try {
      this.destroy()
    } finally {
      this.cancelling = false
    }
    return true
  }

  /**
   * 检查元素是否存在
   */
  elementExists(selector: string): boolean {
    return this.findVisibleElement(selector) !== null
  }

  /**
   * 取第一个可见的匹配元素。
   * 必须要求元素可见：常驻但被 display:none 隐藏的容器（如图表编辑页双模式工作台、
   * keep-alive 的其他模块页面）里的锚点在 DOM 中始终存在，若不过滤会高亮到一个零尺寸的隐藏元素。
   */
  private findVisibleElement(selector: string): Element | null {
    for (const element of document.querySelectorAll(selector)) {
      if (element.getClientRects().length > 0) {
        return element
      }
    }
    return null
  }

  /**
   * 只保留当前可见的步骤，并让 driver.js 在展示每一步时再解析到可见的那个元素
   * （driver.js 自己用 querySelector，会命中隐藏页面里的同名锚点）。
   */
  private visibleSteps(steps: DriveStep[]): DriveStep[] {
    return steps
      .filter((step) => typeof step.element !== 'string' || this.elementExists(step.element))
      .map((step) => {
        const selector = step.element
        if (typeof selector !== 'string') return step
        // 找不到时返回 null，driver.js 会退化为居中弹窗
        return { ...step, element: () => this.findVisibleElement(selector) as Element }
      })
  }

  /**
   * 按当前完成状态和页面上可见的元素，算出这次实际要展示的步骤。
   * 本引导自身的步骤一个都不可见时说明页面还没就绪（或已离开），返回 null。
   */
  private planTour({ tourId, steps, options }: TourRequest): TourPlan | null {
    const { skipIfCompleted = true, intro } = options
    const includeOwn = !skipIfCompleted || !this.isCompleted(tourId)
    const includeIntro = intro !== undefined && !this.isCompleted(intro.tourId)

    const ownSteps = includeOwn ? this.visibleSteps(steps) : []
    if (includeOwn && ownSteps.length === 0) {
      return null
    }

    const introSteps = includeIntro ? this.visibleSteps(intro.steps) : []
    const plannedSteps = [...introSteps, ...ownSteps]
    if (plannedSteps.length === 0) {
      return null
    }

    const completes: TourId[] = []
    if (includeIntro) completes.push(intro.tourId)
    if (includeOwn) completes.push(tourId)
    return { steps: plannedSteps, completes }
  }

  private findEditableIn(selector: string): HTMLElement | null {
    const container = this.findVisibleElement(selector)
    if (!container) return null
    if (container.matches('textarea, input, [contenteditable="true"]')) return container as HTMLElement
    return container.querySelector<HTMLElement>('textarea, input:not([type="hidden"]), [contenteditable="true"]')
  }

  /** 引导期间监听输入区：点进去或打字就结束引导；返回解除监听的函数 */
  private watchUserInput(selector: string): () => void {
    const isInsideInputArea = (target: EventTarget | null) =>
      target instanceof Element && target.closest(selector) !== null

    const dismiss = () => {
      if (!this.driverInstance) return
      this.destroy()
      window.setTimeout(() => this.findEditableIn(selector)?.focus(), 0)
    }

    const onFocusIn = (event: FocusEvent) => {
      if (isInsideInputArea(event.target)) dismiss()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
      // 方向键、回车、空格、Tab、Esc 留给引导本身翻页/关闭；可见字符和退格视为“想打字”
      const typing =
        (event.key.length === 1 && event.key !== ' ') || event.key === 'Backspace' || event.key === 'Process'
      if (typing || isInsideInputArea(event.target)) dismiss()
    }

    document.addEventListener('focusin', onFocusIn, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('focusin', onFocusIn, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }

  private finishWithoutRunning(tourId: TourId): void {
    this.isRunning = false
    this.currentTourId = null
    this.emitTourLifecycleEvent(TOUR_END_EVENT, tourId)
    setTimeout(() => this.processQueue(), 100)
  }

  /**
   * 真正启动一个引导。开始前（等布局稳定后）重新规划一次：
   * 排队期间用户可能已切走页面，或开场引导已在别的模块看过。
   */
  private async runTour(request: TourRequest): Promise<boolean> {
    this.isRunning = true
    this.currentTourId = request.tourId
    await this.prepareTourStart(request.tourId)

    if (!this.isRunning || this.currentTourId !== request.tourId) {
      return false
    }

    const plan = request.options.isActive?.() === false ? null : this.planTour(request)
    if (!plan) {
      this.finishWithoutRunning(request.tourId)
      return false
    }

    return new Promise((resolve) => {
      this.stopInputWatch?.()
      this.stopInputWatch = request.options.dismissOnInputIn
        ? this.watchUserInput(request.options.dismissOnInputIn)
        : null
      const enhancedConfig: Partial<Config> = {
        ...request.config,
        onDestroyed: (_element, _step, _opts) => {
          const cancelled = this.cancelling
          if (!cancelled) plan.completes.forEach((tourId) => this.markCompleted(tourId))
          request.config?.onDestroyed?.(_element, _step, _opts)
          resolve(!cancelled)
        }
      }

      this.startTour(plan.steps, enhancedConfig)
    })
  }

  /**
   * 处理 tour 队列
   */
  private async processQueue(): Promise<void> {
    if (this.isRunning || this.tourQueue.length === 0) {
      return
    }

    const item = this.tourQueue.shift()
    if (!item) return

    item.resolve(await this.runTour(item))
  }

  /**
   * 等待页面就绪后启动引导（带队列机制）
   */
  async startTourWhenReady(
    tourId: TourId,
    steps: DriveStep[],
    config?: Partial<Config>,
    options: TourStartOptions = {}
  ): Promise<boolean> {
    const { timeout = 5000, skipIfCompleted = true, intro } = options

    // 如果已完成（连同开场引导）且设置跳过，则不显示
    if (skipIfCompleted && this.isCompleted(tourId) && (!intro || this.isCompleted(intro.tourId))) {
      return false
    }

    // 同一个 tourId 正在运行、正在等待页面就绪或已在队列中，跳过
    if (
      this.currentTourId === tourId ||
      this.pendingTourIds.has(tourId) ||
      this.tourQueue.some((item) => item.tourId === tourId)
    ) {
      return false
    }

    const request: TourRequest = { tourId, steps, config, options }

    // 等待本引导的元素出现
    this.pendingTourIds.add(tourId)
    let ready: boolean
    try {
      ready = await this.waitUntil(() => this.planTour(request) !== null, timeout)
    } finally {
      this.pendingTourIds.delete(tourId)
    }
    if (!ready || options.isActive?.() === false) {
      return false
    }

    // 如果没有正在运行的 tour，直接启动；否则加入队列
    if (!this.isRunning) {
      return this.runTour(request)
    }

    return new Promise((resolve) => {
      this.tourQueue.push({ ...request, resolve })
    })
  }

  /**
   * 等待条件成立
   */
  private waitUntil(condition: () => boolean, timeout: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (condition()) {
        resolve(true)
        return
      }

      const startTime = Date.now()
      const interval = setInterval(() => {
        if (condition()) {
          clearInterval(interval)
          resolve(true)
        } else if (Date.now() - startTime > timeout) {
          clearInterval(interval)
          resolve(false)
        }
      }, 100)
    })
  }
}

export const tourService = new TourService()
export default tourService
