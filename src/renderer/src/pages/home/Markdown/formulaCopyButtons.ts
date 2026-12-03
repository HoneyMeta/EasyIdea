/**
 * Copy buttons on rendered formulas. Each KaTeX formula (display, or inline outside a display) and
 * each MathJax container that still carries its TeX source gets a small "⎘" button appended; clicking
 * it copies the TeX and shows "✓" for a moment. The buttons live in the DOM that react-markdown owns,
 * so they are removed and added again after every render.
 */
const HOST_CLASS = 'easyidea-latex-copy-host'
const BUTTON_CLASS = 'easyidea-latex-copy-btn'
const COPY_MARK = '⎘'
const DONE_MARK = '✓'
const DONE_FOR_MS = 1200

/** Copies through a hidden textarea, for when the async clipboard is missing or refuses. */
function copyWithTextarea(text: string): boolean {
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', 'true')
  Object.assign(area.style, { position: 'fixed', opacity: '0', pointerEvents: 'none' })
  document.body.appendChild(area)
  area.select()
  const done = document.execCommand('copy')
  area.remove()
  return done
}

async function copyText(text: string): Promise<boolean> {
  if (!text.trim()) return false
  if (!navigator.clipboard?.writeText) return copyWithTextarea(text)
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return copyWithTextarea(text)
  }
}

function formulaHosts(root: HTMLElement): HTMLElement[] {
  const candidates = Array.from(root.querySelectorAll<HTMLElement>('.katex-display, .katex, mjx-container'))
  return candidates.filter((node) => !(node.classList.contains('katex') && node.closest('.katex-display')))
}

function copyButton(source: string, label: string): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = BUTTON_CLASS
  button.setAttribute('aria-label', label)
  button.setAttribute('title', label)
  button.textContent = COPY_MARK
  button.addEventListener('click', (event) => {
    event.preventDefault()
    event.stopPropagation()
    void copyText(source).then((copied) => {
      if (!copied) return
      button.textContent = DONE_MARK
      button.classList.add('copied')
      window.setTimeout(() => {
        button.textContent = COPY_MARK
        button.classList.remove('copied')
      }, DONE_FOR_MS)
    })
  })
  return button
}

/** Replaces the copy buttons under `root` with fresh ones for the formulas rendered now. */
export function decorateFormulas(root: HTMLElement, label: string) {
  root.querySelectorAll(`.${BUTTON_CLASS}`).forEach((button) => button.remove())
  root.querySelectorAll(`.${HOST_CLASS}`).forEach((host) => host.classList.remove(HOST_CLASS))
  for (const host of formulaHosts(root)) {
    const source = host.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim()
    if (!source) continue
    host.classList.add(HOST_CLASS)
    host.appendChild(copyButton(source, label))
  }
}
