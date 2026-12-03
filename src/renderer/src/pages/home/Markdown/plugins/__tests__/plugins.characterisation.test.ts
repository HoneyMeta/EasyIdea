/**
 * Characterisation of the three markdown plugins on their own: the heading slugs (case, punctuation,
 * CJK, zero-width characters, repeats, the block prefix, ids that are already set), how SVG elements are
 * prepared for scaling (viewBox from unitless sizes, max-width from the width, the measurement flag for
 * sizes with units) and the micromark extension that turns constructs off. Recorded on the code
 * inherited from the fork.
 */
import type { Element, Root } from 'hast'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { describe, expect, it } from 'vitest'

import rehypeHeadingIds from '../rehypeHeadingIds'
import rehypeScalableSvg from '../rehypeScalableSvg'
import remarkDisableConstructs from '../remarkDisableConstructs'

const el = (tagName: string, properties: Record<string, unknown> = {}, children: any[] = []): Element => ({
  type: 'element',
  tagName,
  properties: properties as Element['properties'],
  children
})
const text = (value: string) => ({ type: 'text' as const, value })
const root = (...children: any[]): Root => ({ type: 'root', children })

describe('rehypeHeadingIds', () => {
  const ids = (headings: Element[], prefix?: string) => {
    const tree = root(...headings)
    ;(rehypeHeadingIds(prefix === undefined ? undefined : { prefix }) as (tree: Root) => void)(tree)
    return headings.map((heading) => heading.properties.id)
  }

  it('slugs heading text and numbers repeats', () => {
    const headings = [
      el('h1', {}, [text('Hello World')]),
      el('h2', {}, [text('Hello World')]),
      el('h3', {}, [text('  "Quoted" (parens) [x]: a; b! c? d. e, f  ')]),
      el('h4', {}, [text('中文 标题 Mixed_123')]),
      el('h5', {}, [text('​zero‍ width﻿')]),
      el('h6', {}, []),
      el('h2', {}, [text('---a---b---')]),
      el('h3', {}, [el('code', {}, [text('code')]), text(' and '), el('strong', {}, [text('Bold')])]),
      el('H2', {}, [text('Upper tag')])
    ]
    expect(ids(headings, 'heading-blk')).toMatchSnapshot()
  })

  it('works without a prefix and keeps ids that are already there', () => {
    const headings = [el('h1', { id: 'kept' }, [text('Kept')]), el('h1', {}, [text('Kept')]), el('p', {}, [text('x')])]
    expect(ids(headings)).toEqual(['kept', 'kept-1', undefined])
  })
})

describe('rehypeScalableSvg', () => {
  const run = (...elements: Element[]) => {
    const tree = root(...elements)
    ;(rehypeScalableSvg() as (tree: Root) => void)(tree)
    return elements.map((element) => element.properties)
  }

  it('prepares SVGs of every size kind', () => {
    expect(
      run(
        el('svg', { width: '100', height: '50' }),
        el('svg', { width: '12.5', height: '7.25' }),
        el('svg', { viewBox: '0 0 10 10', width: '100', height: '50' }),
        el('svg', { width: '20pt', height: '10pt' }),
        el('svg', { width: '2em', height: '3rem' }),
        el('svg', { width: '100', height: '5%' }),
        el('svg', { width: '100' }),
        el('svg', { height: '100' }),
        el('svg', {}),
        el('svg', { width: '   ', height: '  ' }),
        el('svg', { width: 'abc', height: 'def' }),
        el('svg', { width: ' 100 ', height: '50 ' }),
        el('svg', { width: '100', height: '50', style: 'color: red;' }),
        el('svg', { width: '100', height: '50', style: '   ' }),
        el('svg', { width: '100', height: '50', style: '' }),
        el('svg', { width: '10pt', height: '5pt', style: 'fill: blue; stroke: red' }),
        el('svg', { width: '01', height: '1e2' }),
        el('div', { width: '100', height: '50' })
      )
    ).toMatchSnapshot()
  })

  it('handles nested and repeated SVGs', () => {
    const inner = el('svg', { width: '5', height: '5' })
    const outer = el('svg', { width: '10', height: '10' }, [el('g', {}, [inner])])
    run(outer, el('svg', { width: '1', height: '2' }))
    expect([outer.properties, inner.properties]).toMatchSnapshot()
  })
})

describe('remarkDisableConstructs', () => {
  const extensionsAfter = (constructs?: string[], existing?: unknown[]) => {
    const processor = unified()
    if (existing) processor.data('micromarkExtensions', [...existing] as any)
    processor.use(remarkDisableConstructs(constructs))
    processor.freeze()
    return processor.data('micromarkExtensions')
  }

  it('adds one disable extension for the listed constructs', () => {
    expect(extensionsAfter(['codeIndented'])).toEqual([{ disable: { null: ['codeIndented'] } }])
    expect(extensionsAfter(['codeIndented', 'autolink', ''])).toEqual([
      { disable: { null: ['codeIndented', 'autolink', ''] } }
    ])
    expect(extensionsAfter(['htmlFlow'], ['existing'])).toEqual(['existing', { disable: { null: ['htmlFlow'] } }])
  })

  it('adds nothing for an empty or missing list', () => {
    expect(extensionsAfter([])).toBeUndefined()
    expect(extensionsAfter(undefined)).toBeUndefined()
  })

  it('turns indented code into a paragraph while fenced and inline code stay code', () => {
    const tree = unified()
      .use(remarkParse)
      .use(remarkGfm)
      .use(remarkDisableConstructs(['codeIndented']))
      .parse('    indented\n\n```\nfenced\n```\n\n- item\n\n      deep\n\n`inline`')
    const kinds = (node: any): string[] => [node.type, ...(node.children ?? []).flatMap(kinds)]
    expect(kinds(tree)).toMatchSnapshot()
  })
})
