import { afterEach, describe, expect, it } from 'vitest'

import { mountSvg } from '../shadowSvg'

const SQUARE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'

function newHost() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  return host
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('mountSvg', () => {
  it('draws into a new open shadow root, after the host style', () => {
    const host = newHost()
    mountSvg(SQUARE, host)
    const root = host.shadowRoot!
    expect(root.mode).toBe('open')
    expect(Array.from(root.children).map((child) => child.tagName.toLowerCase())).toEqual(['style', 'svg'])
    expect(root.querySelector('style')!.textContent).toContain(':host')
    expect(root.querySelector('rect')).not.toBeNull()
  })

  it('reuses the shadow root and replaces what was drawn before', () => {
    const host = newHost()
    mountSvg(SQUARE, host)
    const root = host.shadowRoot
    mountSvg('<svg xmlns="http://www.w3.org/2000/svg"><circle r="2"/></svg>', host)
    expect(host.shadowRoot).toBe(root)
    expect(root!.querySelectorAll('svg')).toHaveLength(1)
    expect(root!.querySelector('rect')).toBeNull()
    expect(root!.querySelector('circle')).not.toBeNull()
  })

  it('makes the drawing scale with the preview', () => {
    const host = newHost()
    mountSvg('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20" viewBox="0 0 40 20"/>', host)
    const svg = host.shadowRoot!.querySelector('svg')!
    expect(svg.getAttribute('width')).toBe('100%')
    expect(svg.hasAttribute('height')).toBe(false)
  })

  it('accepts an svg without namespace through the HTML parser and adds the namespace', () => {
    const host = newHost()
    expect(() => mountSvg('<svg width="4"><rect></svg>', host)).not.toThrow()
    expect(host.shadowRoot!.querySelector('svg')!.getAttribute('xmlns')).toBe('http://www.w3.org/2000/svg')
  })

  it('removes scripts and event handlers', () => {
    const host = newHost()
    mountSvg('<svg xmlns="http://www.w3.org/2000/svg" onload="x()"><script>x()</script><rect/></svg>', host)
    const svg = host.shadowRoot!.querySelector('svg')!
    expect(svg.querySelector('script')).toBeNull()
    expect(svg.hasAttribute('onload')).toBe(false)
  })

  it('leaves only the host style for blank markup', () => {
    const host = newHost()
    mountSvg(SQUARE, host)
    mountSvg('  \n ', host)
    expect(Array.from(host.shadowRoot!.children).map((child) => child.tagName.toLowerCase())).toEqual(['style'])
  })

  it('throws when the markup holds no svg', () => {
    expect(() => mountSvg('<div>hello</div>', newHost())).toThrow(
      'Invalid SVG content: The provided string does not contain a valid SVG element.'
    )
  })

  it('reports the XML parser error when the sanitised markup cannot be read', () => {
    // the sanitiser drops the unknown tags and leaves bare text, which is not XML
    expect(() => mountSvg('<note><to>x</to></note>', newHost())).toThrow(/^SVG parsing error: /)
  })

  it('needs a host', () => {
    expect(() => mountSvg(SQUARE, null as unknown as HTMLElement)).toThrow(
      'Host element for SVG rendering is not available.'
    )
  })
})
