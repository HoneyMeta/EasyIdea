/**
 * Helpers shared by the code-block and preview characterisation suites.
 *
 * `shape()` prints a DOM tree as indented text: tag, the class names other code and styles can rely on,
 * the attributes that carry behaviour (roles, aria-*, data-*, inline style, ...) and trimmed text. The class
 * names styled-components generates are left out, so the recordings do not depend on how the CSS is written.
 */
import type { ComponentProps } from 'react'
import { __PRIVATE__ } from 'styled-components'

const KEPT_ATTRIBUTE =
  /^(role|aria-.+|data-.+|tabindex|title|alt|src|srcdoc|sandbox|type|disabled|href|placeholder|style|width|height|viewbox|xmlns|contenteditable|spellcheck|autocomplete|main-field|transform|fill|stroke)$/i

function styledNames(): Set<string> {
  const names = new Set<string>()
  const sheet = (__PRIVATE__ as any).mainSheet
  for (const [componentId, generated] of (sheet?.names ?? new Map()) as Map<string, Set<string>>) {
    names.add(componentId)
    for (const name of generated) names.add(name)
  }
  return names
}

function classesOf(element: Element, generated: Set<string>): string[] {
  const raw = element.getAttribute('class') ?? ''
  return raw
    .split(/\s+/)
    .filter((name) => name && !generated.has(name) && !name.startsWith('sc-') && !name.startsWith('css-dev-only'))
}

export interface ShapeOptions {
  /** Print the text of <style> elements (off: only their attributes). */
  styleText?: boolean
  /** Print the content of shadow roots. */
  shadow?: boolean
}

export function shape(root: Node | null | undefined, options: ShapeOptions = {}): string {
  if (!root) return '(nothing)'
  const generated = styledNames()
  const lines: string[] = []

  const visit = (node: Node, depth: number) => {
    const pad = '  '.repeat(depth)
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (text) lines.push(`${pad}"${text}"`)
      return
    }
    if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
      for (const child of Array.from(node.childNodes)) visit(child, depth)
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const element = node as Element
    const tag = element.tagName.toLowerCase()
    const classes = classesOf(element, generated)
    const attributes = Array.from(element.attributes)
      .filter((attribute) => KEPT_ATTRIBUTE.test(attribute.name))
      .map((attribute) => `${attribute.name}="${attribute.value}"`)
      .sort()
    lines.push(
      `${pad}${tag}${classes.map((name) => `.${name}`).join('')}${attributes.length ? ` ${attributes.join(' ')}` : ''}`
    )
    if (tag === 'style' && !options.styleText) return
    if (options.shadow !== false && element.shadowRoot) {
      lines.push(`${pad}  #shadow-root`)
      for (const child of Array.from(element.shadowRoot.childNodes)) visit(child, depth + 2)
    }
    for (const child of Array.from(element.childNodes)) visit(child, depth + 1)
  }

  visit(root, 0)
  return lines.join('\n')
}

/** A stand-in for an icon component: shows which icon was chosen and the props it was given. */
export function iconStub(name: string) {
  const Icon = (props: ComponentProps<'i'> & { size?: number | string; color?: string; weight?: string }) => (
    <i
      data-icon={name}
      className={props.className}
      data-size={props.size === undefined ? undefined : String(props.size)}
      data-color={props.color}
    />
  )
  Icon.displayName = `${name}Stub`
  return Icon
}

/** Stubs for every phosphor icon the code block and the previews use. */
export const PHOSPHOR_ICONS = [
  'ArrowsIn',
  'ArrowsOut',
  'Camera',
  'CaretDoubleDown',
  'CaretDown',
  'CaretLeft',
  'CaretRight',
  'CaretUp',
  'CaretUpDown',
  'Check',
  'Code',
  'CodeBlock',
  'Columns',
  'DotsThreeVertical',
  'Download',
  'Eye',
  'FileCode',
  'FloppyDisk',
  'Globe',
  'Image',
  'Link',
  'MagnifyingGlassMinus',
  'MagnifyingGlassPlus',
  'PencilSimple',
  'PlayCircle',
  'Scan',
  'Sparkle',
  'Square',
  'TextAlignJustify',
  'TextAlignLeft',
  'X'
]

export const APP_ICONS = ['CopyIcon', 'FilePngIcon', 'FileSvgIcon', 'LoadingIcon', 'ResetIcon']

export function iconStubs(names: string[]): Record<string, ReturnType<typeof iconStub>> {
  return Object.fromEntries(names.map((name) => [name, iconStub(name)]))
}

/** `t` that returns the key, so the recordings name the locale keys. */
export const keyTranslation = {
  t: (key: string) => key,
  i18n: { language: 'en-US', changeLanguage: async () => undefined }
}
