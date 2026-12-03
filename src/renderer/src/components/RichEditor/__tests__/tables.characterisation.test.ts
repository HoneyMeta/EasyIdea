/**
 * The rich editor's tables: schema, HTML and JSON round trips of saved content, the table commands, and the
 * node view (wrapper, add-row/column buttons, row and column action triggers, selection edge classes).
 * Recorded against the old @easyidea/extension-table-plus package; now run against the official table extension with\n * the note additions (extensions/tables).
 */
import { Editor, type JSONContent } from '@tiptap/core'
import Image from '@tiptap/extension-image'
import { CellSelection } from '@tiptap/pm/tables'
import { StarterKit } from '@tiptap/starter-kit'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { NoteTables as TableKit } from '../extensions/tables/noteTables'

const editors: Editor[] = []

function makeEditor(
  content: string | JSONContent = '',
  options: { editable?: boolean; onRow?: (...args: any[]) => void; onColumn?: (...args: any[]) => void } = {}
) {
  const element = document.createElement('div')
  document.body.appendChild(element)
  const editor = new Editor({
    element,
    editable: options.editable ?? true,
    content,
    extensions: [
      StarterKit,
      Image,
      // the configuration of useRichEditor.ts
      TableKit.configure({
        table: {
          resizable: true,
          allowTableNodeSelection: true,
          onRowActionClick: options.onRow ?? (() => {}),
          onColumnActionClick: options.onColumn ?? (() => {})
        },
        tableRow: {},
        tableHeader: {},
        tableCell: { allowNestedNodes: false }
      })
    ]
  })
  editors.push(editor)
  return editor
}

afterEach(() => {
  while (editors.length) editors.pop()!.destroy()
  document.body.innerHTML = ''
  vi.useRealTimers()
})

const SAVED_TABLES: Record<string, string> = {
  'header row':
    '<table><tbody><tr><th><p>Name</p></th><th><p>Year</p></th></tr><tr><td><p>A</p></td><td><p>1</p></td></tr></tbody></table>',
  'header column':
    '<table><tbody><tr><th><p>Rows</p></th><td><p>x</p></td></tr><tr><th><p>Cols</p></th><td><p>y</p></td></tr></tbody></table>',
  'merged cells':
    '<table><tbody><tr><td colspan="2"><p>wide</p></td><td rowspan="2"><p>tall</p></td></tr><tr><td><p>a</p></td><td><p>b</p></td></tr></tbody></table>',
  'column widths':
    '<table style="width: 300px"><colgroup><col style="width: 120px"><col style="width: 80px"><col style="width: 100px"></colgroup><tbody>' +
    '<tr><td colspan="2" colwidth="120,80"><p>c</p></td><td colwidth="100"><p>d</p></td></tr></tbody></table>',
  'partial widths': '<table><tbody><tr><td colwidth="150"><p>a</p></td><td><p>b</p></td></tr></tbody></table>',
  'nested content':
    '<table><tbody><tr><td><p><strong>bold</strong> and <em>em</em></p><p>second</p></td>' +
    '<td><ul><li><p>item</p></li></ul></td><td><img src="https://example.com/a.png"></td>' +
    '<td><pre><code>code()</code></pre></td><td><blockquote><p>quote</p></blockquote></td></tr></tbody></table>',
  'header with a list and an image':
    '<table><tbody><tr><th><ul><li><p>h</p></li></ul></th><th><img src="https://example.com/b.png"></th></tr></tbody></table>',
  'empty cells': '<table><tbody><tr><td></td><th></th></tr><tr><td><p></p></td><td></td></tr></tbody></table>',
  'cell attributes we do not keep':
    '<table class="x" data-a="1"><tbody><tr class="r"><td style="background-color: red" data-background="red" align="right"><p>z</p></td></tr></tbody></table>',
  'table in a list': '<ul><li><p>before</p><table><tbody><tr><td><p>in list</p></td></tr></tbody></table></li></ul>',
  'two tables':
    '<table><tbody><tr><td><p>1</p></td></tr></tbody></table><p>between</p><table><tbody><tr><th><p>2</p></th></tr></tbody></table>',
  'rows without tbody': '<table><tr><td>bare text</td><td>more</td></tr></table>'
}

describe('schema', () => {
  it('defines the same nodes and attributes', () => {
    const { schema } = makeEditor()
    const describeNode = (name: string) => {
      const type = schema.nodes[name]
      return {
        content: type.spec.content,
        group: type.spec.group,
        isolating: type.spec.isolating,
        tableRole: (type.spec as any).tableRole,
        attrs: Object.fromEntries(Object.entries(type.spec.attrs ?? {}).map(([key, spec]) => [key, spec.default])),
        parseTags: type.spec.parseDOM?.map((rule) => rule.tag)
      }
    }
    expect(
      Object.fromEntries(['table', 'tableRow', 'tableCell', 'tableHeader'].map((n) => [n, describeNode(n)]))
    ).toMatchSnapshot()
  })
})

describe('saved content', () => {
  it.each(Object.entries(SAVED_TABLES))('%s: HTML loads and saves the same way', (_name, html) => {
    const editor = makeEditor(html)
    const savedHtml = editor.getHTML()
    const savedJson = editor.getJSON()
    expect({ html: savedHtml, json: savedJson }).toMatchSnapshot()

    // saving again changes nothing
    const reopened = makeEditor(savedHtml)
    expect(reopened.getHTML()).toBe(savedHtml)
    const fromJson = makeEditor(savedJson)
    expect(fromJson.getJSON()).toEqual(savedJson)
    expect(fromJson.getHTML()).toBe(savedHtml)
  })

  it('keeps colwidth arrays and spans from JSON', () => {
    const json: JSONContent = {
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableHeader',
                  attrs: { colspan: 2, rowspan: 1, colwidth: [90, null] },
                  content: [{ type: 'paragraph' }]
                },
                {
                  type: 'tableCell',
                  attrs: { colspan: 1, rowspan: 2, colwidth: [40] },
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'r' }] }]
                }
              ]
            },
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableCell',
                  attrs: { colspan: 1, rowspan: 1, colwidth: null },
                  content: [{ type: 'paragraph' }]
                },
                {
                  type: 'tableCell',
                  attrs: { colspan: 1, rowspan: 1, colwidth: null },
                  content: [{ type: 'paragraph' }]
                }
              ]
            }
          ]
        }
      ]
    }
    const editor = makeEditor(json)
    expect(editor.getJSON()).toEqual(json)
    expect(editor.getHTML()).toMatchSnapshot()
  })
})

/** Puts the text cursor into the n-th cell (in document order) of the first table. */
function cursorInCell(editor: Editor, n: number) {
  let found = -1
  let index = 0
  editor.state.doc.descendants((node, pos) => {
    if (found !== -1) return false
    if (node.type.name === 'tableCell' || node.type.name === 'tableHeader') {
      if (index++ === n) found = pos
    }
    return true
  })
  editor.commands.setTextSelection(found + 2)
}

function cellPositions(editor: Editor): number[] {
  const positions: number[] = []
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'tableCell' || node.type.name === 'tableHeader') positions.push(pos)
    return true
  })
  return positions
}

describe('commands', () => {
  it('inserts a table with a header row at the top level only', () => {
    const editor = makeEditor('<p>text</p>')
    expect(editor.can().insertTable({ rows: 3, cols: 3, withHeaderRow: true })).toBe(true)
    expect(editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()).toBe(true)
    expect(editor.getHTML()).toMatchSnapshot()

    const inList = makeEditor('<ul><li><p>item</p></li></ul>')
    inList.commands.setTextSelection(4)
    expect(inList.can().insertTable({ rows: 2, cols: 2 })).toBe(false)
    expect(inList.commands.insertTable({ rows: 2, cols: 2 })).toBe(false)

    const inTable = makeEditor(SAVED_TABLES['header row'])
    cursorInCell(inTable, 2)
    expect(inTable.commands.insertTable()).toBe(false)
  })

  it('inserts a table without header row', () => {
    const editor = makeEditor('<p></p>')
    editor.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: false })
    expect(editor.getHTML()).toMatchSnapshot()
  })

  it.each([
    ['addRowBefore', 3],
    ['addRowAfter', 3],
    ['addColumnBefore', 3],
    ['addColumnAfter', 3],
    ['deleteRow', 3],
    ['deleteColumn', 3],
    ['deleteTable', 3],
    ['toggleHeaderRow', 3],
    ['toggleHeaderColumn', 3],
    ['toggleHeaderCell', 3],
    ['splitCell', 0],
    ['goToNextCell', 3],
    ['goToPreviousCell', 3],
    ['fixTables', 3]
  ] as const)('%s', (command, cell) => {
    const editor = makeEditor(SAVED_TABLES['merged cells'])
    cursorInCell(editor, cell)
    const ran = (editor.commands as any)[command]()
    expect({ ran, html: editor.getHTML(), selection: editor.state.selection.from }).toMatchSnapshot()
  })

  it('merges a cell selection and splits it again', () => {
    const editor = makeEditor(SAVED_TABLES['header row'])
    const cells = cellPositions(editor)
    expect(editor.commands.setCellSelection({ anchorCell: cells[2], headCell: cells[3] })).toBe(true)
    expect(editor.state.selection).toBeInstanceOf(CellSelection)
    expect(editor.commands.mergeCells()).toBe(true)
    const merged = editor.getHTML()
    cursorInCell(editor, 2)
    expect(editor.commands.mergeOrSplit()).toBe(true)
    expect({ merged, split: editor.getHTML() }).toMatchSnapshot()
  })

  it('sets a cell attribute', () => {
    const editor = makeEditor(SAVED_TABLES['header row'])
    cursorInCell(editor, 2)
    expect(editor.commands.setCellAttribute('colwidth', [77])).toBe(true)
    expect(editor.getHTML()).toMatchSnapshot()
  })

  it('adds a row with Tab in the last cell', () => {
    const editor = makeEditor(SAVED_TABLES['header row'])
    cursorInCell(editor, 3)
    expect(editor.commands.keyboardShortcut('Tab')).toBe(true)
    expect(editor.getHTML()).toMatchSnapshot()
  })

  it('deletes the table with Backspace when every cell is selected', () => {
    const editor = makeEditor(SAVED_TABLES['header row'] + '<p>after</p>')
    const cells = cellPositions(editor)
    editor.commands.setCellSelection({ anchorCell: cells[0], headCell: cells[3] })
    expect(editor.commands.keyboardShortcut('Backspace')).toBe(true)
    expect(editor.getHTML()).toBe('<p>after</p>')

    const partly = makeEditor(SAVED_TABLES['header row'])
    const some = cellPositions(partly)
    partly.commands.setCellSelection({ anchorCell: some[0], headCell: some[1] })
    partly.commands.keyboardShortcut('Backspace')
    expect(partly.getHTML()).toContain('<table')
  })
})

describe('node view', () => {
  const structure = (element: Element): any => ({
    tag: element.tagName.toLowerCase(),
    class: element.getAttribute('class') ?? undefined,
    children: [...element.children]
      .filter((child) => !['TR'].includes(child.tagName))
      .map((child) => (['TBODY', 'COLGROUP'].includes(child.tagName) ? child.tagName.toLowerCase() : structure(child)))
  })

  it('wraps the table and adds the buttons', () => {
    const editor = makeEditor(SAVED_TABLES['column widths'])
    const wrapper = editor.view.dom.querySelector('.tableWrapper')!
    expect(structure(wrapper)).toMatchSnapshot()
    const buttons = [...wrapper.querySelectorAll('button')].map((b) => ({
      class: b.className,
      type: b.type,
      contenteditable: b.getAttribute('contenteditable'),
      disabled: b.hasAttribute('disabled'),
      display: b.style.display,
      tabIndex: b.tabIndex
    }))
    expect(buttons).toMatchSnapshot()
    const table = wrapper.querySelector('table')!
    expect({
      tableStyle: table.getAttribute('style'),
      cols: [...table.querySelectorAll('col')].map((col) => col.getAttribute('style'))
    }).toMatchSnapshot()
  })

  it('sizes columns without stored widths by the minimum width', () => {
    const editor = makeEditor(SAVED_TABLES['partial widths'])
    const table = editor.view.dom.querySelector('table')!
    expect({
      tableStyle: table.getAttribute('style'),
      cols: [...table.querySelectorAll('col')].map((col) => col.getAttribute('style'))
    }).toMatchSnapshot()
  })

  it('hides the add buttons when the editor is read-only', () => {
    const editor = makeEditor(SAVED_TABLES['header row'], { editable: false })
    const wrapper = editor.view.dom.querySelector('.tableWrapper')!
    expect(wrapper.classList.contains('is-readonly')).toBe(true)
    for (const button of wrapper.querySelectorAll('.add-row-button, .add-column-button')) {
      expect((button as HTMLButtonElement).disabled).toBe(true)
      expect((button as HTMLButtonElement).style.display).toBe('none')
    }
  })

  it.each([
    ['add-row-button', 'rows'],
    ['add-column-button', 'columns']
  ])('%s appends at the end and keeps the cursor in its cell', (button) => {
    vi.useFakeTimers()
    const editor = makeEditor(SAVED_TABLES['header row'])
    cursorInCell(editor, 2)
    editor.commands.insertContent('xy')
    const before = editor.state.selection.from
    const cellText = editor.state.doc.resolve(before).parent.textContent
    ;(editor.view.dom.querySelector(`.${button}`) as HTMLButtonElement).click()
    vi.advanceTimersByTime(25)
    expect(editor.getHTML()).toMatchSnapshot()
    expect(editor.state.doc.resolve(editor.state.selection.from).parent.textContent).toBe(cellText)
  })

  it('shows the row and column triggers for a cell selection and reports clicks', async () => {
    const onRow = vi.fn()
    const onColumn = vi.fn()
    const editor = makeEditor(SAVED_TABLES['merged cells'], { onRow, onColumn })
    const rowTrigger = editor.view.dom.querySelector('.row-action-trigger') as HTMLButtonElement
    const columnTrigger = editor.view.dom.querySelector('.column-action-trigger') as HTMLButtonElement
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect([rowTrigger.style.display, columnTrigger.style.display]).toEqual(['none', 'none'])

    const cells = cellPositions(editor)
    editor.commands.setCellSelection({ anchorCell: cells[2], headCell: cells[2] })
    await new Promise((resolve) => requestAnimationFrame(resolve))
    await new Promise((resolve) => requestAnimationFrame(resolve))
    expect([rowTrigger.style.display, columnTrigger.style.display]).toEqual(['flex', 'flex'])

    rowTrigger.click()
    expect(onRow).toHaveBeenCalledTimes(1)
    expect(onRow.mock.calls[0][0]).toMatchObject({ rowIndex: 1, view: editor.view, position: { x: 0, y: 0 } })
    const rowSelection = editor.state.selection as CellSelection
    expect(rowSelection).toBeInstanceOf(CellSelection)
    expect(rowSelection.isRowSelection()).toBe(true)

    columnTrigger.click()
    expect(onColumn).toHaveBeenCalledTimes(1)
    expect(onColumn.mock.calls[0][0]).toMatchObject({ colIndex: 2, view: editor.view })
    expect((editor.state.selection as CellSelection).isColSelection()).toBe(true)
  })

  it('marks the edges of a cell selection', () => {
    const editor = makeEditor(
      '<table><tbody><tr><td><p>a</p></td><td><p>b</p></td><td><p>c</p></td></tr><tr><td><p>d</p></td><td><p>e</p></td><td><p>f</p></td></tr></tbody></table>'
    )
    const cells = cellPositions(editor)
    editor.commands.setCellSelection({ anchorCell: cells[0], headCell: cells[4] })
    const classes = [...editor.view.dom.querySelectorAll('td')].map((cell) => cell.className)
    expect(classes).toMatchSnapshot()
  })

  it('removes its buttons when the table goes away', () => {
    const editor = makeEditor(SAVED_TABLES['header row'] + '<p>after</p>')
    cursorInCell(editor, 0)
    editor.commands.deleteTable()
    expect(editor.view.dom.querySelectorAll('button')).toHaveLength(0)
    expect(editor.view.dom.querySelector('.tableWrapper')).toBeNull()
  })
})
