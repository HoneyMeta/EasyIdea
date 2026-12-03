/**
 * Characterisation of the HTML artifact card a chat answer shows for an ```html block (when fancy code
 * blocks are on) and of its full-screen popup: the card while the page streams in and when it is done, open
 * in the browser, download, and in the popup the three view modes, the preview frame with its fallback CSS,
 * the read-only page, the screenshot menu, full screen and closing. Recorded on the code inherited from
 * the fork; the rewrite must give the same recordings.
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { shape } from './support'

const probe = vi.hoisted(() => ({
  theme: 'light',
  captureDataUrl: vi.fn<(ref: unknown) => Promise<string | undefined>>(async () => 'data:image/png;base64,UE5H'),
  captureBlob: vi.fn(async (_ref: unknown, callback: (blob: Blob | null) => unknown) => {
    await callback(new Blob(['png'], { type: 'image/png' }))
  }),
  editorProps: [] as any[]
}))

vi.mock('react-i18next', async (importOriginal) => {
  const { keyTranslation } = await import('./support')
  return { ...(await importOriginal<object>()), useTranslation: () => keyTranslation }
})
vi.mock('@phosphor-icons/react', async (importOriginal) => {
  const { iconStubs, PHOSPHOR_ICONS } = await import('./support')
  return { ...(await importOriginal<object>()), ...iconStubs(PHOSPHOR_ICONS) }
})
vi.mock('@renderer/components/Icons', async (importOriginal) => {
  const { iconStubs, APP_ICONS } = await import('./support')
  return { ...(await importOriginal<object>()), ...iconStubs(APP_ICONS) }
})
vi.mock('@renderer/context/ThemeProvider', () => ({ useTheme: () => ({ theme: probe.theme }) }))
vi.mock('@renderer/utils/image', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  captureScrollableIframeAsDataURL: probe.captureDataUrl,
  captureScrollableIframeAsBlob: probe.captureBlob
}))
vi.mock('@renderer/components/CodeEditor', () => ({
  default: function CodeEditorStandIn(props: any) {
    probe.editorProps.push(props)
    return (
      <div
        data-stub="code-editor"
        data-language={props.language}
        data-editable={String(props.editable)}
        data-height={props.height}
        data-expanded={String(props.expanded)}
        data-wrapped={String(props.wrapped)}
        data-options={JSON.stringify(props.options)}
        data-style={JSON.stringify(props.style)}>
        {props.value}
      </div>
    )
  }
}))

import { HtmlArtifactsCard } from '@renderer/components/CodeBlockView'

const PAGE =
  '<!DOCTYPE html>\n<html>\n<head><title>Solar System</title></head>\n<body>\n<h1>Planets</h1>\n<p>Eight of them.</p>\n</body>\n</html>'

const api = {
  file: {
    createTempFile: vi.fn(async (name: string) => `/tmp/easyidea/${name}`),
    write: vi.fn(async () => undefined),
    save: vi.fn(async () => undefined),
    saveImage: vi.fn(async () => undefined)
  },
  shell: { openExternal: vi.fn() }
}
const toast = { success: vi.fn(), error: vi.fn() }
const clipboardWrite = vi.fn<(items: unknown[]) => Promise<void>>(async () => undefined)

class ClipboardItemStandIn {
  constructor(readonly items: Record<string, Blob>) {}
}

beforeEach(() => {
  probe.theme = 'light'
  probe.editorProps = []
  probe.captureDataUrl.mockClear()
  probe.captureBlob.mockClear()
  for (const fn of [...Object.values(api.file), api.shell.openExternal, toast.success, toast.error, clipboardWrite]) {
    ;(fn as any).mockClear()
  }
  ;(window as any).api = api
  ;(window as any).toast = toast
  vi.stubGlobal('ClipboardItem', ClipboardItemStandIn)
  Object.defineProperty(navigator, 'clipboard', { value: { write: clipboardWrite }, configurable: true })
  document.body.style.overflow = 'auto'
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
  document.body.removeAttribute('style')
})

const buttons = (root: ParentNode) =>
  Array.from(root.querySelectorAll('button')).map(
    (button) =>
      `${button.textContent || '(icon)'} | ${Array.from(button.querySelectorAll('[data-icon]'))
        .map((icon) => icon.getAttribute('data-icon'))
        .join(',')} | ${button.disabled ? 'disabled' : 'enabled'} | ${
        button.className.match(/ant-btn-(primary|text|default)\b/)?.[0] ?? ''
      }`
  )

function clickButton(root: ParentNode, text: string) {
  const button = Array.from(root.querySelectorAll('button')).find((element) => element.textContent === text)
  if (!button) throw new Error(`no button ${text} in ${JSON.stringify(buttons(root))}`)
  act(() => void fireEvent.click(button))
}

const modal = () => document.querySelector('.ant-modal-root')

describe('the card (recorded)', () => {
  it.each([
    ['streaming, nothing yet', '', true],
    ['streaming, whitespace only', '   \n  ', true],
    ['streaming with content', PAGE, true],
    ['done', PAGE, false],
    ['done without a title', '<p>no title</p>', false],
    ['done and empty', '', false],
    ['an unclosed title while streaming', '<html><head><title>Half a tit', true]
  ])('%s', (_name, html, isStreaming) => {
    const { container } = render(<HtmlArtifactsCard html={html} isStreaming={isStreaming} />)
    expect({ dom: shape(container), buttons: buttons(container), popup: Boolean(modal()) }).toMatchSnapshot()
  })

  it('the terminal preview follows the theme', () => {
    probe.theme = 'dark'
    const { container } = render(<HtmlArtifactsCard html={PAGE} isStreaming />)
    expect(shape(container)).toMatchSnapshot()
  })
})

describe('card actions', () => {
  it('opens the page in the browser from a temporary file', async () => {
    const { container } = render(<HtmlArtifactsCard html={PAGE} />)
    await act(async () => clickButton(container, 'chat.artifacts.button.openExternal'))
    expect({
      temp: api.file.createTempFile.mock.calls,
      written: api.file.write.mock.calls,
      opened: api.shell.openExternal.mock.calls
    }).toMatchSnapshot()
  })

  it.each([
    ['a title', PAGE],
    ['no title', '<p>x</p>'],
    ['a title with symbols', '<title>Q3 report: "final" (v2)</title>']
  ])('downloads the page under a name from %s', async (_name, html) => {
    const { container } = render(<HtmlArtifactsCard html={html} />)
    await act(async () => clickButton(container, 'code_block.download.label'))
    expect({ saved: api.file.save.mock.calls, toasts: toast.success.mock.calls }).toMatchSnapshot()
  })
})

describe('the popup', () => {
  function open(html = PAGE, isStreaming = false) {
    const view = render(<HtmlArtifactsCard html={html} isStreaming={isStreaming} />)
    clickButton(view.container, 'chat.artifacts.button.preview')
    return view
  }

  const header = () => modal()?.querySelector('.ant-modal-header') ?? null
  const body = () => modal()?.querySelector('.ant-modal-body') ?? null
  const modalBox = () => modal()?.querySelector('.ant-modal') as HTMLElement | null
  const titleBar = () => header()?.querySelector('.ant-modal-title > div') ?? null

  it('opens full screen in split view (recorded)', () => {
    open()
    expect({
      header: shape(header()),
      body: shape(body()),
      modal: modalBox()?.getAttribute('style'),
      mask: Boolean(modal()?.querySelector('.ant-modal-mask')),
      wrapClasses: modal()?.querySelector('.ant-modal-wrap')?.getAttribute('class'),
      bodyOverflow: document.body.style.overflow
    }).toMatchSnapshot()
  })

  it('the preview frame gets fallback CSS against overlapping text', () => {
    const recorded: unknown[] = []
    for (const html of [
      PAGE,
      '<body class="x"><p>no head</p></body>',
      '<p>bare</p>',
      '<html><head></head><body><head>twice</head></body></html>'
    ]) {
      const view = open(html)
      recorded.push(modal()?.querySelector('iframe')?.getAttribute('srcdoc'))
      view.unmount()
      document.body.innerHTML = ''
    }
    expect(recorded).toMatchSnapshot()
  })

  it('switches between split, code and preview', () => {
    open()
    const modes: Record<string, unknown> = {}
    for (const mode of ['html_artifacts.code', 'html_artifacts.preview', 'html_artifacts.split']) {
      clickButton(header()!, mode)
      modes[mode] = { buttons: buttons(header()!), body: shape(body()) }
    }
    expect(modes).toMatchSnapshot()
  })

  it('follows the page while it streams and shows a placeholder when it is emptied', () => {
    const view = open('<p>first</p>', true)
    const streaming = modal()?.querySelector('iframe')?.getAttribute('srcdoc')
    view.rerender(<HtmlArtifactsCard html="<p>first</p><p>second</p>" isStreaming />)
    const grown = modal()?.querySelector('iframe')?.getAttribute('srcdoc')
    view.rerender(<HtmlArtifactsCard html="   " />)
    expect({ streaming, grown, emptied: shape(body()), cardButtons: buttons(view.container) }).toMatchSnapshot()
  })

  it('the screenshot menu saves to a file or copies to the clipboard', async () => {
    open()
    const camera = header()!.querySelector('[data-icon="Camera"]')!.closest('button')!
    act(() => void fireEvent.click(camera))
    const items = Array.from(document.querySelectorAll('.ant-dropdown-menu-item')).map(
      (item) =>
        `${item.textContent} | ${item.querySelector('[data-icon]')?.getAttribute('data-icon')} | ${item
          .querySelector('[data-icon]')
          ?.getAttribute('class')}`
    )
    const item = (text: string) =>
      Array.from(document.querySelectorAll('.ant-dropdown-menu-item')).find((element) => element.textContent === text)!
    await act(async () => void fireEvent.click(item('html_artifacts.capture.to_file')))
    act(() => void fireEvent.click(camera))
    await act(async () => void fireEvent.click(item('html_artifacts.capture.to_clipboard')))
    const frameRef = probe.captureDataUrl.mock.calls[0]?.[0] as { current: unknown }
    expect({
      items,
      fileFromFrame: frameRef?.current === modal()?.querySelector('iframe'),
      savedImage: api.file.saveImage.mock.calls,
      clipboard: clipboardWrite.mock.calls.map(([list]) =>
        (list as ClipboardItemStandIn[]).map((i) => Object.keys(i.items))
      ),
      toasts: toast.success.mock.calls
    }).toMatchSnapshot()
  })

  it('a failed screenshot saves nothing', async () => {
    probe.captureDataUrl.mockResolvedValueOnce(undefined)
    probe.captureBlob.mockImplementationOnce(async (_ref, callback) => {
      await callback(null)
    })
    open('<p>untitled</p>')
    const camera = header()!.querySelector('[data-icon="Camera"]')!.closest('button')!
    const item = (text: string) =>
      Array.from(document.querySelectorAll('.ant-dropdown-menu-item')).find((element) => element.textContent === text)!
    act(() => void fireEvent.click(camera))
    await act(async () => void fireEvent.click(item('html_artifacts.capture.to_file')))
    act(() => void fireEvent.click(camera))
    await act(async () => void fireEvent.click(item('html_artifacts.capture.to_clipboard')))
    expect({ saved: api.file.saveImage.mock.calls.length, clipboard: clipboardWrite.mock.calls.length }).toEqual({
      saved: 0,
      clipboard: 0
    })
  })

  it('the screenshot is named after the page title', async () => {
    open('<p>untitled</p>')
    const camera = header()!.querySelector('[data-icon="Camera"]')!.closest('button')!
    act(() => void fireEvent.click(camera))
    const toFile = Array.from(document.querySelectorAll('.ant-dropdown-menu-item')).find(
      (element) => element.textContent === 'html_artifacts.capture.to_file'
    )!
    await act(async () => void fireEvent.click(toFile))
    expect(api.file.saveImage.mock.calls).toMatchSnapshot()
  })

  it('leaves and enters full screen from the button or a double click on the header', () => {
    open()
    const steps: unknown[] = []
    const record = (step: string) =>
      steps.push({
        step,
        modal: modalBox()?.getAttribute('style'),
        mask: Boolean(modal()?.querySelector('.ant-modal-mask')),
        headerDrag: titleBar()?.classList.contains('drag'),
        bodyOverflow: document.body.style.overflow,
        toggleIcon: header()?.querySelector('[data-icon="ArrowsIn"],[data-icon="ArrowsOut"]')?.getAttribute('data-icon')
      })
    record('open')
    const toggle = () => header()!.querySelector('[data-icon="ArrowsIn"],[data-icon="ArrowsOut"]')!.closest('button')!
    act(() => void fireEvent.click(toggle()))
    record('button')
    act(() => void fireEvent.doubleClick(titleBar()!))
    record('double click')
    // double clicks on the view buttons and on the right-hand buttons do not toggle
    act(() => void fireEvent.doubleClick(header()!.querySelector('.nodrag')!))
    act(() => void fireEvent.doubleClick(toggle().parentElement!))
    record('double click on the controls')
    expect(steps).toMatchSnapshot()
  })

  it('closes from the close button', () => {
    open()
    const close = header()!.querySelector('[data-icon="X"]')!.closest('button')!
    act(() => void fireEvent.click(close))
    expect({
      bodyOverflow: document.body.style.overflow,
      wrapHidden: (modal()?.querySelector('.ant-modal-wrap') as HTMLElement | null)?.style.display ?? null
    }).toMatchSnapshot()
  })

  // nothing would keep an edit of the page: no save button, a read-only editor
  it('shows the page read-only, without a save button', () => {
    open()
    const last = probe.editorProps.at(-1)
    expect({
      saveButtons: modal()!.querySelectorAll('.ant-modal-body button').length,
      readOnly: last.readOnly,
      onSave: last.onSave
    }).toEqual({ saveButtons: 0, readOnly: true, onSave: undefined })
  })

  it('the editor in the popup gets the page', () => {
    open()
    const last = probe.editorProps.at(-1)
    expect({
      value: last.value === PAGE,
      language: last.language,
      editable: last.editable,
      height: last.height,
      expanded: last.expanded,
      wrapped: last.wrapped,
      options: last.options,
      style: last.style,
      hasOnSave: typeof last.onSave
    }).toMatchSnapshot()
  })
})
