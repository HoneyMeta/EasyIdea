/**
 * Characterisation of the small TopView popups: text file preview, the general content popup, the
 * user (name and avatar) popup and the markdown preview with export.
 * Recorded on the code inherited from the fork: what each shows, how it closes (hide() or its own
 * buttons), what show() resolves with and which TopView id it uses.
 */
import i18n from '@renderer/i18n'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { message } from 'antd'
import type React from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const hoisted = vi.hoisted(() => ({
  shown: [] as Array<{ element: unknown; id: string }>,
  hidden: [] as string[],
  editorProps: [] as Array<Record<string, unknown>>,
  dispatched: [] as unknown[],
  state: { auth: { isLoggedIn: false, user: null as null | Record<string, string> } },
  settings: { userName: 'Ada' },
  avatar: '🐱',
  updateUsername: vi.fn<(name: string) => Promise<{ success: boolean; message: string }>>(async () => ({
    success: true,
    message: ''
  })),
  storeImage: vi.fn<(key: string, value: string) => Promise<undefined>>(async () => undefined)
}))

vi.mock('@renderer/components/TopView', () => ({
  TopView: {
    show: (element: unknown, id: string) => hoisted.shown.push({ element, id }),
    hide: (id: string) => hoisted.hidden.push(id)
  }
}))
vi.mock('@renderer/components/CodeEditor', () => ({
  default: (props: Record<string, unknown>) => {
    hoisted.editorProps.push(props)
    return <div data-testid="code-editor" />
  }
}))
vi.mock('@renderer/store', () => ({
  useAppDispatch: () => (action: unknown) => hoisted.dispatched.push(action),
  useAppSelector: (select: (state: unknown) => unknown) => select(hoisted.state)
}))
vi.mock('@renderer/hooks/useSettings', () => ({ useSettings: () => hoisted.settings }))
vi.mock('@renderer/hooks/useAvatar', () => ({ default: () => hoisted.avatar }))
vi.mock('@renderer/services/AuthService', () => ({
  default: { updateUsername: (name: string) => hoisted.updateUsername(name) }
}))
vi.mock('@renderer/services/ImageStorage', () => ({
  default: { set: (key: string, value: string) => hoisted.storeImage(key, value) }
}))
vi.mock('@renderer/components/EmojiPicker', () => ({
  default: ({ onEmojiClick }: { onEmojiClick: (emoji: string) => void }) => (
    <button type="button" onClick={() => onEmojiClick('🦊')}>
      pick-fox
    </button>
  )
}))

import GeneralPopup from '../GeneralPopup'
import MarkdownPreviewPopup from '../MarkdownPreviewPopup'
import TextFilePreviewPopup from '../TextFilePreview'
import UserPopup from '../UserPopup'

const toast = { success: vi.fn(), error: vi.fn() }
const save = vi.fn(async () => undefined)

/** Renders what the last show() handed to TopView, checking the id it used. */
function rendered(id: string) {
  const shown = hoisted.shown.at(-1)!
  expect(shown.id).toBe(id)
  render(shown.element as React.ReactElement)
}

const closedAs = (id: string) => waitFor(() => expect(hoisted.hidden).toEqual([id]), { timeout: 3000 })
const modal = () => document.querySelector('.ant-modal') as HTMLElement
const title = () => document.querySelector('.ant-modal-title')?.textContent
const footer = () => Array.from(document.querySelectorAll('.ant-modal-footer button')).map((b) => b.textContent)

beforeAll(async () => {
  await i18n.changeLanguage('cimode')
})

beforeEach(() => {
  hoisted.shown.length = 0
  hoisted.hidden.length = 0
  hoisted.editorProps.length = 0
  hoisted.dispatched.length = 0
  hoisted.state = { auth: { isLoggedIn: false, user: null } }
  hoisted.settings = { userName: 'Ada' }
  hoisted.avatar = '🐱'
  hoisted.updateUsername.mockReset().mockResolvedValue({ success: true, message: '' })
  hoisted.storeImage.mockReset().mockResolvedValue(undefined)
  toast.success.mockReset()
  toast.error.mockReset()
  save.mockReset().mockResolvedValue(undefined)
  ;(window as any).toast = toast
  ;(window as any).api = { file: { save } }
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('TextFilePreviewPopup', () => {
  it('shows plain text when no extension is given, and hide() closes it', async () => {
    const result = TextFilePreviewPopup.show('line one\n  line two', 'notes.txt')
    rendered('TextFilePreviewPopup')
    expect(title()).toBe('notes.txt')
    expect(modal().style.width).toBe('700px')
    expect(document.querySelector('.ant-modal-close')).not.toBeNull()
    expect(document.querySelector('.ant-modal-footer')).toBeNull()
    expect(document.querySelector('.ant-modal-body')!.textContent).toBe('line one\n  line two')
    expect(screen.queryByTestId('code-editor')).toBeNull()

    act(() => TextFilePreviewPopup.hide())
    await closedAs('TextFilePreviewPopup')
    await expect(result).resolves.toEqual({})
  })

  it('shows a read-only code editor for a file with an extension', async () => {
    void TextFilePreviewPopup.show('{"a":1}', 'data.json', 'json')
    rendered('TextFilePreviewPopup')
    expect(screen.getByTestId('code-editor')).not.toBeNull()
    expect(hoisted.editorProps.at(-1)).toEqual({
      readOnly: true,
      expanded: false,
      height: '100%',
      style: { height: '100%' },
      value: '{"a":1}',
      language: 'json',
      options: { keymap: true }
    })
    fireEvent.click(document.querySelector('.ant-modal-close')!)
    await closedAs('TextFilePreviewPopup')
  })
})

describe('GeneralPopup', () => {
  it('shows any content with the modal props given, and closes from its buttons', async () => {
    const result = GeneralPopup.show({ content: <p>hello there</p>, title: 'Server', width: 520, okText: 'Fine' })
    rendered('GeneralPopup')
    expect([title(), modal().style.width, footer()]).toEqual(['Server', '520px', ['Cancel', 'Fine']])
    expect(screen.getByText('hello there').tagName).toBe('P')
    fireEvent.click(screen.getByText('Fine'))
    await closedAs('GeneralPopup')
    await expect(result).resolves.toEqual({})
  })

  it('closes from hide() and from Cancel', async () => {
    void GeneralPopup.show({ content: 'x', footer: null })
    rendered('GeneralPopup')
    expect(document.querySelector('.ant-modal-footer')).toBeNull()
    act(() => GeneralPopup.hide())
    await closedAs('GeneralPopup')
    cleanup()
    hoisted.hidden.length = 0

    void GeneralPopup.show({ content: 'y' })
    rendered('GeneralPopup')
    fireEvent.click(screen.getByText('Cancel'))
    await closedAs('GeneralPopup')
  })
})

describe('UserPopup', () => {
  const input = () => document.querySelector('.ant-modal input') as HTMLInputElement
  const type = (value: string) => fireEvent.change(input(), { target: { value } })
  const saveButton = () => screen.getByText('common.save').closest('button') as HTMLButtonElement

  it('edits the local user name when signed out', async () => {
    const result = UserPopup.show()
    rendered('UserPopup')
    expect([title(), modal().style.width, footer()]).toEqual([
      'settings.general.user_name.label',
      '340px',
      ['common.cancel', 'common.save']
    ])
    expect([input().value, input().maxLength, input().placeholder]).toEqual([
      'Ada',
      30,
      'settings.general.user_name.placeholder'
    ])
    expect(screen.getByText('🐱')).not.toBeNull()
    expect(screen.getByText('userPopup.avatarHint')).not.toBeNull()
    expect(screen.queryByText('userPopup.usernameHelper')).toBeNull()

    type('  Grace  ')
    fireEvent.click(saveButton())
    expect(hoisted.dispatched).toEqual([{ type: 'settings/setUserName', payload: 'Grace' }])
    await closedAs('UserPopup')
    await expect(result).resolves.toEqual({})
  })

  it('shows an image avatar and changes the avatar from the emoji picker', async () => {
    hoisted.avatar = 'data:image/png;base64,AAAA'
    void UserPopup.show()
    rendered('UserPopup')
    const image = document.querySelector('.ant-modal .ant-avatar img') as HTMLImageElement
    expect(image.getAttribute('src')).toBe('data:image/png;base64,AAAA')
    fireEvent.click(document.querySelector('.ant-modal .ant-avatar')!)
    await act(async () => void fireEvent.click(await screen.findByText('pick-fox')))
    expect(hoisted.storeImage).toHaveBeenCalledWith('avatar', '🦊')
    expect(hoisted.dispatched).toEqual([{ type: 'runtime/setAvatar', payload: '🦊' }])
  })

  it('checks and saves the account user name when signed in', async () => {
    hoisted.state = { auth: { isLoggedIn: true, user: { username: 'ada_l', phone: '13800000000', email: 'a@b.c' } } }
    void UserPopup.show()
    rendered('UserPopup')
    expect(title()).toBe('userPopup.editUsername')
    expect([input().value, input().maxLength]).toEqual(['ada_l', 20])
    expect(screen.getByText('userPopup.usernameHelper')).not.toBeNull()
    expect(screen.getByText('13800000000')).not.toBeNull()

    const attempts: Array<[string, string]> = [
      ['   ', 'auth.username_required'],
      ['ab', 'auth.username_min'],
      ['a'.repeat(21), 'auth.username_max'],
      ['9lives', 'auth.username_pattern'],
      ['ada-l', 'auth.username_pattern']
    ]
    for (const [value, error] of attempts) {
      toast.error.mockReset()
      type(value)
      fireEvent.click(saveButton())
      expect(toast.error).toHaveBeenCalledWith(error)
    }
    expect(hoisted.updateUsername).not.toHaveBeenCalled()

    hoisted.updateUsername.mockResolvedValueOnce({ success: false, message: 'taken' })
    type('grace_h')
    await act(async () => void fireEvent.click(saveButton()))
    expect(hoisted.updateUsername).toHaveBeenCalledWith('grace_h')
    expect(toast.error).toHaveBeenCalledWith('taken')
    expect(hoisted.hidden).toEqual([])

    hoisted.updateUsername.mockResolvedValueOnce({ success: false, message: '' })
    await act(async () => void fireEvent.click(saveButton()))
    expect(toast.error).toHaveBeenLastCalledWith('userPopup.updateFailed')

    await act(async () => void fireEvent.keyDown(input(), { key: 'Enter', keyCode: 13 }))
    expect(hoisted.updateUsername).toHaveBeenCalledTimes(3)
    expect(toast.success).toHaveBeenCalledWith('userPopup.updateSuccess')
    await closedAs('UserPopup')
    expect(hoisted.dispatched).toEqual([])
  })

  it('closes without a request when the signed-in name is unchanged, and shows the email without a phone', async () => {
    hoisted.state = { auth: { isLoggedIn: true, user: { username: 'ada_l', email: 'a@b.c' } } }
    void UserPopup.show()
    rendered('UserPopup')
    expect(screen.getByText('a@b.c')).not.toBeNull()
    type(' ada_l ')
    fireEvent.click(saveButton())
    await closedAs('UserPopup')
    expect(hoisted.updateUsername).not.toHaveBeenCalled()
  })
})

describe('MarkdownPreviewPopup', () => {
  it('renders the markdown with an export button in the title', async () => {
    const result = MarkdownPreviewPopup.show('# Idea\n\nSome **bold** text', 'My idea')
    rendered('MarkdownPreviewPopup')
    expect(modal().style.width).toBe('820px')
    expect(document.querySelector('.ant-modal-title span')!.textContent).toBe('My idea')
    expect(document.querySelector('.ant-modal-title button')!.textContent).toBe('markdownPreview.export')
    const body = document.querySelector('.ant-modal-body > div')!
    expect(body.querySelector('h1')!.textContent).toBe('Idea')
    expect(body.querySelector('strong')!.textContent).toBe('bold')
    expect(document.querySelector('.ant-modal-footer')).toBeNull()
    fireEvent.click(document.querySelector('.ant-modal-close')!)
    await closedAs('MarkdownPreviewPopup')
    await expect(result).resolves.toEqual({})
  })

  it('exports under a safe .md file name and reports success', async () => {
    const success = vi.spyOn(message, 'success').mockImplementation(() => undefined as never)
    const names: Array<[string, string | undefined, string]> = [
      ['My idea', undefined, 'My idea.md'],
      ['ignored', 'a/b: c*?  d', 'a_b_ c__ d.md'],
      ['x', 'Notes.MD', 'Notes.MD'],
      ['', '  ', 'idea-node.md']
    ]
    for (const [heading, fileName, expected] of names) {
      void MarkdownPreviewPopup.show('text', heading, fileName)
      rendered('MarkdownPreviewPopup')
      await act(async () => void fireEvent.click(document.querySelector('.ant-modal-title button')!))
      expect(save).toHaveBeenLastCalledWith(expected, 'text', { filters: [{ name: 'Markdown', extensions: ['md'] }] })
      cleanup()
      document.body.innerHTML = ''
    }
    expect(success).toHaveBeenCalledTimes(4)
    expect(success).toHaveBeenCalledWith('markdownPreview.exported')

    success.mockClear()
    save.mockRejectedValueOnce(new Error('cancelled'))
    void MarkdownPreviewPopup.show('text', 'Again')
    rendered('MarkdownPreviewPopup')
    await act(async () => void fireEvent.click(document.querySelector('.ant-modal-title button')!))
    expect(success).not.toHaveBeenCalled()
    success.mockRestore()
  })
})
