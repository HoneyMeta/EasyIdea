/**
 * How each secondary window boots: what its entry module does, in which order (log source, key-value
 * storage, React root, store sync, first render). Recorded on the code inherited from the fork; the
 * rewrite must give the same recordings.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const steps = vi.hoisted(() => [] as unknown[])

vi.mock('@renderer/assets/styles/index.css', () => (steps.push('css:index'), {}))
vi.mock('@renderer/assets/styles/tailwind.css', () => (steps.push('css:tailwind'), {}))
vi.mock('@ant-design/v5-patch-for-react-19', () => (steps.push('antd-react-19-patch'), {}))
vi.mock('@logger', () => ({
  loggerService: {
    initWindowSource: (source: string) => steps.push(['log source', source]),
    withContext: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() })
  }
}))
// the mini window's key-value memory (it replaced @kangfenmao/keyv-storage, whose init() step is gone)
vi.mock('@renderer/utils/windowMemory', () => ({
  WindowMemory: class {
    constructor() {
      steps.push('keyv created')
    }
  }
}))
vi.mock('react-dom/client', () => ({
  createRoot: (element: HTMLElement) => {
    steps.push(['root on', element.id])
    return { render: (node: { type: { name: string } }) => steps.push(['render', node.type.name]) }
  }
}))
vi.mock('@renderer/services/StoreSyncService', () => ({ default: { subscribe: () => steps.push('store sync') } }))
vi.mock('@renderer/windows/mini/MiniWindowApp', () => ({
  default: function MiniWindowApp() {
    return null
  }
}))
vi.mock('@renderer/windows/pdfPreview/PdfPreviewWindowApp', () => ({
  default: function PdfPreviewWindowApp() {
    return null
  }
}))
vi.mock('@renderer/windows/readingNote/ReadingNoteWindowApp', () => ({
  default: function ReadingNoteWindowApp() {
    return null
  }
}))
vi.mock('@renderer/windows/researchClawBubble/ResearchClawBubbleApp', () => ({
  default: function ResearchClawBubbleApp() {
    return null
  }
}))

/** Imports the entry module (which boots the window) and waits for its asynchronous part. */
async function boot(entry: () => Promise<unknown>) {
  await entry()
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0))
  return steps.filter((step) => !String(step).startsWith('css:') && step !== 'antd-react-19-patch')
}

beforeEach(() => {
  steps.length = 0
  document.body.innerHTML = '<div id="root"></div>'
  delete (window as any).keyv
})

afterEach(() => vi.resetModules())

describe('window entry points', () => {
  // the style imports are recorded once: later imports reuse the cached modules
  it('the mini window loads the styles, then logs, storage, root, store sync and render', async () => {
    const booted = await boot(() => import('../mini/entryPoint'))
    expect(steps.slice(0, 3)).toEqual(['css:index', 'css:tailwind', 'antd-react-19-patch'])
    expect(booted).toEqual([
      ['log source', 'MiniWindow'],
      'keyv created',
      ['root on', 'root'],
      'store sync',
      ['render', 'MiniWindowApp']
    ])
    expect((window as any).keyv).toBeTruthy()
  })

  it('the PDF preview window renders first and syncs the store after', async () => {
    const booted = await boot(() => import('../pdfPreview/entryPoint'))
    expect(booted).toEqual([
      ['log source', 'PdfPreviewWindow'],
      ['root on', 'root'],
      ['render', 'PdfPreviewWindowApp'],
      'store sync'
    ])
    expect((window as any).keyv).toBeUndefined()
  })

  it('the reading-note window renders first and syncs the store after', async () => {
    const booted = await boot(() => import('../readingNote/entryPoint'))
    expect(booted).toEqual([
      ['log source', 'ReadingNoteWindow'],
      ['root on', 'root'],
      ['render', 'ReadingNoteWindowApp'],
      'store sync'
    ])
  })

  it('the ResearchClaw bubble renders without store sync', async () => {
    const booted = await boot(() => import('../researchClawBubble/entryPoint'))
    expect(booted).toEqual([
      ['log source', 'ResearchClawBubble'],
      ['root on', 'root'],
      ['render', 'ResearchClawBubbleApp']
    ])
  })
})
