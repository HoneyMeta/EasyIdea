/**
 * Characterisation of the model and provider widgets of the settings pages and the setup wizard:
 * CustomTag, the model capability tags, ModelTagsWithLabel, ModelIdWithTags, ModelSelector,
 * ModelAvatar, EmojiAvatar, ProviderAvatar and FreeTrialModelTag. Recorded on the code inherited
 * from the fork.
 */
import i18n from '@renderer/i18n'
import type { Model, Provider } from '@renderer/types'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { domShape, texts } from './helpers/domShape'

const navigateTo = vi.hoisted(() => vi.fn())
vi.mock('@renderer/services/NavigationService', () => ({ default: { navigate: navigateTo } }))

import EmojiAvatar from '../Avatar/EmojiAvatar'
import ModelAvatar from '../Avatar/ModelAvatar'
import { FreeTrialModelTag } from '../FreeTrialModelTag'
import ModelIdWithTags from '../ModelIdWithTags'
import ModelSelector from '../ModelSelector'
import ModelTagsWithLabel from '../ModelTagsWithLabel'
import { ProviderAvatar, ProviderAvatarPrimitive } from '../ProviderAvatar'
import CustomTag from '../Tags/CustomTag'
import {
  EmbeddingTag,
  FreeTag,
  ReasoningTag,
  RerankerTag,
  ToolsCallingTag,
  VisionTag,
  WebSearchTag
} from '../Tags/Model'

const model = (id: string, extra: Partial<Model> = {}): Model =>
  ({ id, name: id.toUpperCase(), provider: 'openai', group: 'chat', ...extra }) as Model

const provider = (id: string, name: string, models: Model[], extra: Partial<Provider> = {}): Provider =>
  ({ id, name, type: 'openai', apiKey: '', apiHost: '', models, ...extra }) as Provider

const colourOf = (element: Element) => window.getComputedStyle(element).color

/** Resize callbacks of the rows: jsdom has no ResizeObserver, the tests report widths themselves. */
const observers: Array<(entries: Array<{ contentRect: { width: number } }>) => void> = []

beforeAll(async () => {
  await i18n.changeLanguage('cimode')
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: (entries: Array<{ contentRect: { width: number } }>) => void) {
        observers.push(callback)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('CustomTag', () => {
  it('shows its icon and text in its colour', () => {
    const view = render(
      <CustomTag color="#1677ff" icon={<i data-icon />}>
        label
      </CustomTag>
    )
    const tag = view.container.firstElementChild!
    expect(domShape(tag)).toMatchSnapshot()
    expect(colourOf(tag)).toBe('rgb(22, 119, 255)')
  })

  it('is grey when inactive, and ignores clicks when disabled', () => {
    const onClick = vi.fn()
    const view = render(
      <CustomTag color="#1677ff" inactive onClick={onClick}>
        x
      </CustomTag>
    )
    expect(colourOf(view.container.firstElementChild!)).toBe('rgb(170, 170, 170)')
    fireEvent.click(view.container.firstElementChild!)
    expect(onClick).toHaveBeenCalledTimes(1)
    view.rerender(
      <CustomTag color="#1677ff" disabled onClick={onClick} onContextMenu={onClick}>
        x
      </CustomTag>
    )
    fireEvent.click(view.container.firstElementChild!)
    fireEvent.contextMenu(view.container.firstElementChild!)
    expect(onClick).toHaveBeenCalledTimes(1)
    expect((view.container.firstElementChild as HTMLElement).style.cursor).toBe('not-allowed')
  })

  it('closes from its cross without counting as a click', () => {
    const onClick = vi.fn()
    const onClose = vi.fn()
    const view = render(
      <CustomTag color="#1677ff" closable onClose={onClose} onClick={onClick}>
        x
      </CustomTag>
    )
    fireEvent.click(view.container.querySelector('svg')!)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('wraps itself in a tooltip when given one', async () => {
    const view = render(
      <CustomTag color="#1677ff" tooltip="More">
        x
      </CustomTag>
    )
    fireEvent.mouseEnter(view.container.firstElementChild!)
    expect((await screen.findByRole('tooltip')).textContent).toBe('More')
  })
})

describe('model capability tags', () => {
  it('render their kind, label and tooltip', async () => {
    const shapes: Record<string, string> = {}
    const tags = { VisionTag, WebSearchTag, ReasoningTag, ToolsCallingTag, EmbeddingTag, RerankerTag, FreeTag }
    for (const [name, Tag] of Object.entries(tags)) {
      const plain = render(<Tag size={11} />)
      const labelled = render(<Tag size={11} showLabel showTooltip />)
      shapes[name] = [domShape(plain.container.firstElementChild), domShape(labelled.container.firstElementChild)].join(
        '\n'
      )
      cleanup()
    }
    expect(shapes).toMatchSnapshot()
  })

  it('pass clicks and the inactive state through', () => {
    const onClick = vi.fn()
    const view = render(<VisionTag showLabel inactive onClick={onClick} />)
    expect(colourOf(view.container.firstElementChild!)).toBe('rgb(170, 170, 170)')
    fireEvent.click(view.container.firstElementChild!)
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})

describe('ModelTagsWithLabel', () => {
  it('shows a tag for each capability of the model', () => {
    const shown = (m: Model, props = {}) => {
      const view = render(<ModelTagsWithLabel model={m} {...props} />)
      const shape = domShape(view.container.firstElementChild)
      view.unmount()
      return shape
    }
    expect({
      vision: shown(model('gpt-4o')),
      reasoning: shown(model('o3-mini')),
      reasoningHidden: shown(model('o3-mini'), { showReasoning: false, showToolsCalling: false }),
      embedding: shown(model('text-embedding-3-small', { group: 'embedding' })),
      rerank: shown(model('bge-reranker-v2-m3', { group: 'rerank' })),
      free: shown(model('qwen/qwen3-8b:free')),
      freeHidden: shown(model('qwen/qwen3-8b:free'), { showFree: false })
    }).toMatchSnapshot()
  })

  it('adds the labels once the row is wide enough', () => {
    observers.length = 0
    const view = render(<ModelTagsWithLabel model={model('gpt-4o')} />)
    const narrow = view.container.textContent
    act(() => observers.at(-1)!([{ contentRect: { width: 400 } }]))
    const wide = view.container.textContent
    act(() => observers.at(-1)!([{ contentRect: { width: 100 } }]))
    expect({ narrow, wide, narrowAgain: view.container.textContent }).toMatchSnapshot()
    view.rerender(<ModelTagsWithLabel model={model('gpt-4o')} showLabel={false} />)
    expect(view.container.textContent).toBe(narrow)
  })
})

describe('ModelIdWithTags', () => {
  it('shows the name, the id in a tooltip and the tags', async () => {
    const view = render(<ModelIdWithTags model={model('gpt-4o')} fontSize={13} style={{ flex: 1 }} />)
    expect(domShape(view.container.firstElementChild)).toMatchSnapshot()
    fireEvent.mouseEnter(screen.getByText('GPT-4O'))
    expect((await screen.findByRole('tooltip')).textContent).toBe('gpt-4o')
  })
})

describe('ModelSelector', () => {
  const providers = [
    provider('openai', 'OpenAI', [
      model('gpt-4o'),
      model('text-embedding-3-small', { group: 'embedding' }),
      model('a-model')
    ]),
    provider('custom', 'My Proxy', [model('gpt-4o', { provider: 'custom' }), model('o3-mini', { provider: 'custom' })]),
    provider('empty', 'Empty', [])
  ]

  /** The option labels of the open dropdown, with group headers in brackets. */
  function openOptions(container: HTMLElement) {
    fireEvent.mouseDown(container.querySelector('.ant-select-selector')!)
    return Array.from(document.querySelectorAll('.ant-select-item')).map((item) =>
      item.classList.contains('ant-select-item-group') ? `[${item.textContent}]` : (item.textContent ?? '')
    )
  }

  it('groups the models by provider, sorted by name', () => {
    const view = render(<ModelSelector providers={providers} open listHeight={1000} virtual={false} />)
    expect(openOptions(view.container)).toMatchSnapshot()
  })

  it('lists them flat, filtered, without avatars or suffixes', () => {
    const view = render(
      <ModelSelector
        providers={providers}
        grouped={false}
        showAvatar={false}
        showSuffix={false}
        predicate={(m) => m.group !== 'embedding'}
        open
        virtual={false}
      />
    )
    expect(openOptions(view.container)).toMatchSnapshot()
    expect(document.querySelector('.ant-select-item-option .ant-avatar')).toBeNull()
  })

  it('selects by the provider-qualified id and searches by "name | provider"', () => {
    const onChange = vi.fn()
    const view = render(<ModelSelector providers={providers} onChange={onChange} virtual={false} />)
    const input = view.container.querySelector('input')!
    fireEvent.mouseDown(view.container.querySelector('.ant-select-selector')!)
    fireEvent.change(input, { target: { value: 'proxy' } })
    expect(texts(document.body, '.ant-select-item-option')).toEqual(['GPT-4O | My Proxy', 'O3-MINI | My Proxy'])
    fireEvent.click(screen.getByText('O3-MINI'))
    expect(onChange.mock.calls[0][0]).toBe(JSON.stringify({ id: 'o3-mini', provider: 'custom' }))
  })

  it('names an unknown value as an invalid model', () => {
    const view = render(<ModelSelector providers={providers} value="missing" />)
    expect(domShape(view.container.querySelector('.ant-select-selection-item'))).toMatchSnapshot()
  })

  it('shows nothing without providers', () => {
    const view = render(<ModelSelector open virtual={false} />)
    expect(openOptions(view.container)).toEqual([])
  })
})

describe('avatars', () => {
  it('ModelAvatar shows the model logo or its first letter', () => {
    const view = render(<ModelAvatar model={model('unknown-thing')} size={18} className="x" />)
    expect(domShape(view.container.firstElementChild)).toMatchSnapshot()
    expect((view.container.firstElementChild as HTMLElement).style.width).toBe('18px')
  })

  it('EmojiAvatar shows the emoji at half its size by default', () => {
    const onClick = vi.fn()
    const view = render(
      <EmojiAvatar size={40} onClick={onClick} className="me">
        🦊
      </EmojiAvatar>
    )
    const avatar = view.container.firstElementChild!
    expect(avatar.textContent).toBe('🦊')
    expect(avatar.className).toContain('me')
    expect(window.getComputedStyle(avatar).fontSize).toBe('20px')
    fireEvent.click(avatar)
    expect(onClick).toHaveBeenCalled()
  })

  it('ProviderAvatar uses the built-in logo, a custom logo, the Poe icon or the initial', () => {
    const shapes = [
      render(<ProviderAvatar provider={provider('openai', 'OpenAI', [])} size={24} />),
      render(
        <ProviderAvatar provider={provider('mine', 'Mine', [])} customLogos={{ mine: 'data:image/png;base64,AA' }} />
      ),
      render(<ProviderAvatar provider={provider('mine2', 'Mine 2', [])} customLogos={{ mine2: 'poe' }} />),
      render(<ProviderAvatar provider={provider('zeta', 'zeta lab', [])} style={{ width: 22 }} />),
      render(<ProviderAvatarPrimitive providerId="x" providerName="" />)
    ].map((view) => domShape(view.container.firstElementChild))
    expect(shapes).toMatchSnapshot()
  })
})

describe('FreeTrialModelTag', () => {
  it('shows nothing for other providers', () => {
    const view = render(<FreeTrialModelTag model={model('gpt-4o')} />)
    expect(view.container.innerHTML).toBe('')
  })

  it('says who powers the free model and links to its settings', () => {
    const free = model('Qwen/Qwen3-8B', { provider: 'easyidea' })
    const view = render(<FreeTrialModelTag model={free} />)
    expect(domShape(view.container.firstElementChild)).toMatchSnapshot('with label')
    fireEvent.click(view.container.querySelector('a')!)
    expect(navigateTo).toHaveBeenLastCalledWith('/settings/provider?id=easyidea')
    view.rerender(<FreeTrialModelTag model={free} showLabel={false} />)
    expect(domShape(view.container.firstElementChild)).toMatchSnapshot('compact')
    fireEvent.click(view.container.querySelector('svg')!.parentElement!)
    expect(navigateTo).toHaveBeenCalledTimes(2)
  })
})
