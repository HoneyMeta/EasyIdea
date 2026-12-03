/**
 * A layout-independent description of what is on screen: the visible text in reading order, the
 * controls with their state, links, images and the data-testid / data-tour hooks. Wrapper
 * elements and styling are ignored, so a screen can be restructured without changing its outline.
 */

const IGNORED_TAGS = new Set(['svg', 'script', 'style', 'template', 'noscript'])

/** antd variant classes that change how a control looks. */
const VARIANT = /^ant-(btn-(color|variant)-[a-z]+|tag-[a-z]+|alert-(success|info|warning|error)|switch-small)$/

const squash = (text: string) => text.replace(/\s+/g, ' ').trim()

function variants(element: Element): string {
  const found = [...element.classList].filter(
    (name) => VARIANT.test(name) && !/^ant-tag-(borderless|hidden|has-color)$/.test(name)
  )
  return found.length ? ` .${found.map((name) => name.replace(/^ant-/, '')).join('.')}` : ''
}

function describeField(element: HTMLInputElement | HTMLTextAreaElement): string {
  const parts: string[] = []
  const type = element instanceof HTMLInputElement ? element.type : 'textarea'
  const role = element.getAttribute('role')
  if (role) parts.push(`role=${role}`)
  if (element instanceof HTMLInputElement && (type === 'checkbox' || type === 'radio')) {
    parts.push(element.checked ? 'checked' : 'unchecked')
  } else if (element.value) {
    parts.push(`value=${JSON.stringify(element.value)}`)
  }
  const placeholder = element.getAttribute('placeholder')
  if (placeholder) parts.push(`placeholder=${JSON.stringify(placeholder)}`)
  if (element.disabled) parts.push('disabled')
  if (element.readOnly && role !== 'combobox') parts.push('readonly')
  return `[${type === 'textarea' ? 'textarea' : `input:${type}`}${parts.length ? ` ${parts.join(' ')}` : ''}]`
}

export function outline(root: Element = document.body): string[] {
  const lines: string[] = []
  let pending: string[] = []

  const flush = () => {
    const text = squash(pending.join(' '))
    if (text) lines.push(text)
    pending = []
  }
  const token = (value: string) => {
    flush()
    lines.push(value)
  }

  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      pending.push(node.textContent ?? '')
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const element = node as HTMLElement
    const tag = element.tagName.toLowerCase()
    if (IGNORED_TAGS.has(tag)) return

    const hooks = ['data-testid', 'data-tour']
      .filter((name) => element.hasAttribute(name))
      .map((name) => `${name.slice(5)}=${element.getAttribute(name)}`)
    if (hooks.length) token(`@${hooks.join(' ')}`)

    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
      token(describeField(element))
      return
    }
    if (element instanceof HTMLSelectElement) {
      const options = [...element.options].map((option) => option.value).filter(Boolean)
      token(`[select value=${JSON.stringify(element.value)} options=${JSON.stringify(options)}]`)
      return
    }
    if (element.getAttribute('role') === 'switch') {
      const disabled = element.hasAttribute('disabled') || element.classList.contains('ant-switch-disabled')
      token(
        `[switch ${element.getAttribute('aria-checked') === 'true' ? 'on' : 'off'}${disabled ? ' disabled' : ''}${variants(element)}]`
      )
      return
    }
    if (tag === 'button') {
      const text = squash(element.textContent ?? '')
      const disabled = (element as HTMLButtonElement).disabled ? ' disabled' : ''
      token(`[button${text ? ` ${JSON.stringify(text)}` : ''}${disabled}${variants(element)}]`)
      return
    }
    if (tag === 'a') {
      const text = squash(element.textContent ?? '')
      token(`[link ${element.getAttribute('href') ?? ''}${text ? ` ${JSON.stringify(text)}` : ''}]`)
      return
    }
    if (tag === 'img') {
      token(
        `[img ${element.getAttribute('src') ?? ''}${element.getAttribute('alt') ? ` alt=${element.getAttribute('alt')}` : ''}]`
      )
      return
    }

    const mark = variants(element)
    if (mark) token(`<${mark.slice(2)}>`)
    if (element.title) token(`(title ${JSON.stringify(element.title)})`)
    element.childNodes.forEach(visit)
  }

  visit(root)
  flush()
  return lines
}
