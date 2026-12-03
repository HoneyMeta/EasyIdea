/**
 * Pagination of tables that span pages, on a simple fake layout (jsdom has none): paragraphs are
 * 20 px, cells stack their paragraphs, rows are as tall as their tallest cell.
 *  - a one-cell table taller than a page is split inside the cell, page by page (it used to run
 *    past the page and add hundreds of empty pages)
 *  - rows split at the page bottom carry the w:tblHeader rows at the top of their continuation
 */
import './nodeTextCodec'

import { p, r, SECT } from '@shared/docx-engine/__tests__/helpers'
import type { EditorView } from '@tiptap/pm/view'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { paginationKey } from '../pagination'
import { buildPackage, destroyMounted, mountEditor } from './mounted'

const LINE = 20

interface Box {
  top: number
  height: number
}

let root: HTMLElement | null = null
let boxes = new Map<Element, Box>()

/** Lay out the editor DOM (no page gaps are present while pagination measures). */
function layout(): void {
  boxes = new Map()
  if (!root) return
  const block = (el: Element, top: number): number => {
    if (el.classList.contains('docx-page-gap')) {
      const height = Number.parseFloat((el as HTMLElement).style.height) || 0
      boxes.set(el, { top, height })
      return height
    }
    if (el.tagName === 'P') {
      boxes.set(el, { top, height: LINE })
      return LINE
    }
    if (el.tagName === 'TABLE') {
      let y = top
      for (const tr of Array.from(el.querySelectorAll(':scope > tbody > tr'))) {
        let rowHeight = 0
        const cells = Array.from(tr.children)
        for (const td of cells) {
          let cellBottom = top
          let cy = y
          for (const child of Array.from(td.children)) cy += block(child, cy)
          cellBottom = cy
          rowHeight = Math.max(rowHeight, cellBottom - y)
        }
        for (const td of cells) boxes.set(td, { top: y, height: rowHeight })
        boxes.set(tr, { top: y, height: rowHeight })
        y += rowHeight
      }
      boxes.set(el, { top, height: y - top })
      return y - top
    }
    let y = top
    for (const child of Array.from(el.children)) y += block(child, y)
    boxes.set(el, { top, height: y - top })
    return y - top
  }
  let y = 0
  for (const child of Array.from(root.children)) y += block(child, y)
  boxes.set(root, { top: 0, height: y })
}

const box = (el: Element): Box => {
  layout()
  return boxes.get(el) ?? { top: 0, height: 0 }
}

const saved: Array<[string, PropertyDescriptor | undefined]> = []
beforeAll(() => {
  const proto = HTMLElement.prototype
  for (const name of ['offsetTop', 'offsetHeight', 'getBoundingClientRect']) {
    saved.push([name, Object.getOwnPropertyDescriptor(proto, name)])
  }
  Object.defineProperty(proto, 'offsetTop', {
    configurable: true,
    get(this: HTMLElement) {
      return box(this).top
    }
  })
  Object.defineProperty(proto, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return box(this).height
    }
  })
  Object.defineProperty(proto, 'getBoundingClientRect', {
    configurable: true,
    writable: true,
    value(this: HTMLElement) {
      const { top, height } = box(this)
      return { top, bottom: top + height, left: 0, right: 600, width: 600, height, x: 0, y: top, toJSON: () => ({}) }
    }
  })
})
afterAll(() => {
  const proto = HTMLElement.prototype
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(proto, name, descriptor)
    else delete (proto as unknown as Record<string, unknown>)[name]
  }
})
afterEach(() => {
  root = null
  destroyMounted()
})

const cell = (content: string) => `<w:tc><w:tcPr><w:tcW w:w="4000" w:type="dxa"/></w:tcPr>${content}</w:tc>`
const paragraphs = (count: number, prefix: string) =>
  Array.from({ length: count }, (_, index) => p(r(`${prefix}${index}`))).join('')
const table = (rows: string) =>
  `<w:tbl><w:tblPr><w:tblW w:w="8000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="4000"/><w:gridCol w:w="4000"/></w:tblGrid>${rows}</w:tbl>`

let currentView: EditorView | null = null

function paginationState() {
  const state = currentView ? paginationKey.getState(currentView.state) : undefined
  if (!state) throw new Error('no pagination state')
  return state
}

function paginate(body: string) {
  const { controller, view } = mountEditor(buildPackage(body))
  currentView = view
  root = view.dom as HTMLElement
  controller.layout()
  const pagination = controller.pagination
  if (!pagination) throw new Error('no pagination')
  return pagination
}

describe('tables across pages', () => {
  it('splits a one-cell table taller than a page inside the cell', () => {
    // A4 with 1440-twip margins: 931 px of content = 46 lines a page
    const body =
      p(r('标题'), '00000001') +
      `<w:tbl><w:tblPr><w:tblW w:w="8000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="8000"/></w:tblGrid><w:tr>${cell(paragraphs(150, '段'))}</w:tr></w:tbl>` +
      p(r('结尾')) +
      SECT
    const pagination = paginate(body)
    // 152 lines of 46 per page: 4 pages, not hundreds and not one endless page
    expect(pagination.pages).toHaveLength(4)
    expect(pagination.breaks.length).toBe(3)
    expect(pagination.breaks.every((item) => item.kind === 'cell' && item.height > 0)).toBe(true)
    for (const page of pagination.pages) expect(page.height).toBeLessThan(1200)
  })

  it('repeats header rows above rows continued on the next page', () => {
    const header = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${cell(p(r('表头一')))}${cell(p(r('表头二')))}</w:tr>`
    const rows = Array.from(
      { length: 30 },
      (_, index) => `<w:tr>${cell(paragraphs(3, `左${index}-`))}${cell(paragraphs(2, `右${index}-`))}</w:tr>`
    ).join('')
    const pagination = paginate(table(header + rows) + p(r('结尾')) + SECT)
    // 1 + 30×3 lines + the repeated header on the following page(s)
    expect(pagination.pages.length).toBeGreaterThanOrEqual(3)
    const cellBreaks = pagination.breaks.filter((item) => item.kind === 'cell')
    expect(cellBreaks.length).toBeGreaterThan(0)
    for (const item of cellBreaks) {
      expect(item.headerHeight).toBe(LINE)
      expect(item.header).toContain('docx-header-repeat-cell')
    }
    // both columns continue on the same page
    const pages = new Set(cellBreaks.map((item) => item.pageIndex))
    for (const pageIndex of pages) expect(cellBreaks.filter((item) => item.pageIndex === pageIndex)).toHaveLength(2)
  })

  it('keeps a "cantSplit" row together', () => {
    const rows = Array.from(
      { length: 20 },
      (_, index) =>
        `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cell(paragraphs(5, `左${index}-`))}${cell(paragraphs(1, `右${index}-`))}</w:tr>`
    ).join('')
    const pagination = paginate(table(rows) + SECT)
    const cellBreaks = pagination.breaks.filter((item) => item.kind === 'cell')
    expect(cellBreaks.length).toBeGreaterThan(0)
    // each break moves a whole row: it sits before the first paragraph of each cell
    const rowsBroken = new Set(cellBreaks.map((item) => item.pageIndex))
    for (const pageIndex of rowsBroken) {
      const heights = cellBreaks.filter((item) => item.pageIndex === pageIndex).map((item) => item.height)
      expect(new Set(heights.map((value) => value.toFixed(2))).size).toBe(1)
    }
  })
})

const sectPr = (inner: string) =>
  `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="851" w:footer="992" w:gutter="0"/>${inner}</w:sectPr>`
const endsSection = (text: string, inner: string) => `<w:p><w:pPr>${sectPr(inner)}</w:pPr>${r(text)}</w:p>`

describe('multi-column sections', () => {
  it('flows a two-column section column 1 → column 2 → next page', () => {
    // 150 lines, 46 a column, 2 columns a page: 2 pages
    const body = paragraphs(150, '段') + sectPr('<w:cols w:num="2" w:space="720"/>')
    const pagination = paginate(body)
    expect(pagination.pages).toHaveLength(2)
    const state = paginationState()
    const moved = state.placements.filter((item) => item.left !== undefined)
    // the second column of each page sits to the right; its first block is pulled up
    expect(moved.length).toBeGreaterThan(40)
    expect(new Set(moved.map((item) => item.left?.toFixed(1))).size).toBe(1)
    expect(state.placements.filter((item) => (item.marginTop ?? 0) < 0)).toHaveLength(2)
    // blocks of the section are narrowed to the column width
    expect(state.sectionPadding.get(0)).toBeGreaterThan(250)
  })

  it('balances the columns of a section ended by a continuous break', () => {
    const body =
      endsSection('标题', '<w:cols w:space="720"/>') +
      paragraphs(9, '左') +
      endsSection('末段', '<w:type w:val="continuous"/><w:cols w:num="2" w:space="720"/>') +
      paragraphs(3, '后') +
      sectPr('<w:type w:val="continuous"/><w:cols w:space="720"/>')
    const pagination = paginate(body)
    expect(pagination.pages).toHaveLength(1)
    const state = paginationState()
    // 10 paragraphs → 5 per column
    expect(state.placements.filter((item) => item.left !== undefined)).toHaveLength(5)
    expect(state.placements.filter((item) => (item.marginTop ?? 0) < 0)).toEqual([
      expect.objectContaining({ marginTop: -5 * LINE })
    ])
  })
})
