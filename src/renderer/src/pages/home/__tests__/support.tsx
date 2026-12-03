/**
 * Shared helpers of the chat-rendering characterisation suites (Markdown, message blocks, tool cards,
 * message items, input bar pieces).
 *
 * `outline()` turns rendered DOM into indented text: tag, the class names that CSS, search and export
 * code rely on, the attributes that carry meaning and the trimmed text. Class names made up by
 * styled-components and antd's css-in-js hash classes are dropped, so a recording does not depend on how
 * the styles are written. `echoT` is a translation function that prints the key and its options, so
 * recordings show which locale key is used with which values.
 */
import { act, fireEvent } from '@testing-library/react'
import type { ComponentProps, ReactNode } from 'react'
import { __PRIVATE__ } from 'styled-components'

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Clicks, then lets the promises and renders the click started finish. */
export function clickSettled(target: Element) {
  return act(async () => void fireEvent.click(target))
}

/** Hovers, then waits for delayed tooltips and popovers to open. */
export function hoverSettled(target: Element, ms = 200) {
  return act(async () => {
    fireEvent.mouseEnter(target)
    await pause(ms)
  })
}

/** Lets pending timers, promises and renders run for a while. */
export const settle = (ms = 0) => act(() => pause(ms))

const MEANINGFUL =
  /^(id|role|href|src|alt|title|type|target|rel|disabled|tabindex|colspan|rowspan|align|start|checked|open|value|width|height|viewbox|xmlns|d|encoding|display|mathvariant|data-.+|aria-.+)$/i

export interface OutlineOptions {
  /** Also print inline `style` attributes. */
  style?: boolean
}

/** Names styled-components made up for the components rendered so far. */
function madeUpClassNames(): Set<string> {
  const names = new Set<string>()
  const sheet = (__PRIVATE__ as any).mainSheet
  for (const [componentId, generated] of (sheet?.names ?? new Map()) as Map<string, Set<string>>) {
    names.add(componentId)
    for (const name of generated) names.add(name)
  }
  return names
}

function keptClasses(element: Element, madeUp: Set<string>): string[] {
  return (element.getAttribute('class') ?? '')
    .split(/\s+/)
    .filter((name) => name && !madeUp.has(name) && !/^(sc-|css-)/.test(name))
}

export function outline(root: Node | null | undefined, options: OutlineOptions = {}): string {
  if (!root) return '(nothing)'
  const madeUp = madeUpClassNames()
  const out: string[] = []
  const walk = (node: Node, depth: number) => {
    const indent = '  '.repeat(depth)
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (text) out.push(`${indent}"${text}"`)
      return
    }
    if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
      node.childNodes.forEach((child) => walk(child, depth))
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const element = node as Element
    const tag = element.tagName.toLowerCase()
    const attributes = Array.from(element.attributes)
      .filter((attribute) => MEANINGFUL.test(attribute.name) || (options.style && attribute.name === 'style'))
      .map((attribute) => `${attribute.name}="${attribute.value}"`)
      .sort()
    const classes = keptClasses(element, madeUp).map((name) => `.${name}`)
    out.push(`${indent}${tag}${classes.join('')}${attributes.length ? ` ${attributes.join(' ')}` : ''}`)
    if (tag === 'style' || tag === 'script') return
    element.childNodes.forEach((child) => walk(child, depth + 1))
  }
  walk(root, 0)
  return out.join('\n')
}

/** The outline of every child of `container` (what a component rendered at the top level). */
export const rendered = (container: Element, options?: OutlineOptions) =>
  Array.from(container.childNodes)
    .map((child) => outline(child, options))
    .filter((text) => text !== '')
    .join('\n')

/** A translation function that shows the key, plus the options when there are any. */
export function echoT(key: string | string[], options?: unknown): string {
  const name = Array.isArray(key) ? key[0] : key
  if (options === undefined || typeof options === 'string') return name
  const shown = Object.entries(options as Record<string, unknown>).filter(([option]) => option !== 'defaultValue')
  return shown.length ? `${name}${JSON.stringify(Object.fromEntries(shown))}` : name
}

/** What `useTranslation()` returns in the suites; `exists` answers from `knownKeys`. */
export function echoTranslation(knownKeys: Set<string> = new Set()) {
  return {
    t: echoT,
    i18n: { language: 'en-US', exists: (key: string) => knownKeys.has(key), t: echoT }
  }
}

/** A stand-in for an icon component that shows which icon it is and how it was sized and coloured. */
export function iconStandIn(name: string) {
  const Icon = (props: ComponentProps<'i'> & { size?: number | string; color?: string; weight?: string }) => (
    <i
      data-icon={name}
      className={props.className}
      data-size={props.size === undefined ? undefined : String(props.size)}
      data-color={props.color}
      data-weight={props.weight}
    />
  )
  Icon.displayName = `${name}StandIn`
  return Icon
}

/** Every export of an icon module replaced by a stand-in (components only; other exports kept). */
export function iconModule(actual: Record<string, unknown>) {
  const result: Record<string, unknown> = { ...actual }
  for (const [name, value] of Object.entries(actual)) {
    const isComponent =
      /^[A-Z]/.test(name) && !/(Context|Base)$/.test(name) && (typeof value === 'function' || typeof value === 'object')
    if (isComponent) result[name] = iconStandIn(name)
  }
  return result
}

/**
 * What `vi.mock('@renderer/store', ...)` hands the suites: a small real store with the slices the chat
 * rendering reads (message blocks, messages, OpenCode session requests, MCP servers) as the default
 * export, plus the typed hooks.
 */
export async function testStoreModule() {
  const { configureStore, combineReducers } = await import('@reduxjs/toolkit')
  const redux = await import('react-redux')
  const blocks = (await import('@renderer/store/messageBlock')).default
  const messages = (await import('@renderer/store/newMessage')).default
  const sessionRequests = (await import('@renderer/store/openCodeSessionRequests')).default
  const mcp = (await import('@renderer/store/mcp')).default
  const store = configureStore({
    reducer: combineReducers({ messageBlocks: blocks, messages, openCodeSessionRequests: sessionRequests, mcp }),
    middleware: (defaults) => defaults({ serializableCheck: false, immutableCheck: false })
  })
  return { default: store, useAppDispatch: redux.useDispatch, useAppSelector: redux.useSelector }
}

/** A stand-in that prints its name and the given props as data attributes, then its children. */
export function propsStandIn(name: string, show: string[] = []) {
  const StandIn = (props: Record<string, unknown> & { children?: ReactNode }) => {
    const data: Record<string, string> = {}
    for (const key of show) {
      const value = props[key]
      if (value === undefined) continue
      data[`data-${key.toLowerCase()}`] = typeof value === 'string' ? value : JSON.stringify(value)
    }
    return (
      <div data-stand-in={name} {...data}>
        {props.children}
      </div>
    )
  }
  StandIn.displayName = `${name}StandIn`
  return StandIn
}
