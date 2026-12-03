/**
 * Characterisation of the rich editor as the note editor uses it (AffineNoteEditor's props): what it
 * makes of saved markdown, HTML and JSON, what it saves back, the toolbar, markdown shortcuts, the
 * slash menu and the table, paste and code-block keys. Recorded on the code inherited from the fork;
 * the rewrite must give the same recordings.
 *
 * Heading ids of the old table of contents are left out of the recordings (see `withoutTocIds`).
 */
// the app loads its translations at start-up; the toolbar labels are recorded translated
import '@renderer/i18n'

import { act, cleanup, fireEvent, render } from '@testing-library/react'
import type { Editor, JSONContent } from '@tiptap/core'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/context/CodeStyleProvider', () => ({ useCodeStyle: () => ({ activeShikiTheme: 'one-light' }) }))
vi.mock('@renderer/context/ThemeProvider', () => ({ useTheme: () => ({ theme: 'light' }) }))
vi.mock('@renderer/services/NoteAssetStorageService', () => ({
  saveImageFileToNoteAssets: vi.fn(async () => ({
    renderUri: 'file:///assets/pasted.png',
    filePath: '/assets/pasted.png'
  }))
}))
vi.mock('@renderer/utils/shiki', () => ({
  DEFAULT_LANGUAGES: ['text', 'javascript', 'python'],
  // the highlighter never becomes ready in these tests: no colour decorations
  getHighlighter: () => new Promise(() => undefined),
  getShiki: () => new Promise(() => undefined),
  loadLanguageIfNeeded: async () => 'text',
  loadThemeIfNeeded: async () => 'one-light'
}))

import RichEditor from '@renderer/components/RichEditor'
import { htmlToMarkdown } from '@renderer/utils/markdownConverter'

beforeAll(() => {
  // jsdom lacks these layout APIs; ProseMirror and the floating UI ask for them
  const rect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) })
  Range.prototype.getBoundingClientRect = rect as any
  Range.prototype.getClientRects = (() => ({
    length: 0,
    item: () => null,
    [Symbol.iterator]: [][Symbol.iterator]
  })) as any
  document.elementFromPoint = () => null
  ;(document as any).elementsFromPoint = () => []
})

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

/** The note editor's setup, returning the TipTap editor behind it. */
function open(markdown: string, options: { editable?: boolean } = {}) {
  const changes: string[] = []
  const editable = options.editable ?? true
  const view = render(
    <RichEditor
      initialContent={markdown}
      placeholder="Write a note"
      editable={editable}
      showToolbar={editable}
      isMarkdown
      isFullWidth
      imageAssetDirectory="/notes/assets"
      imageAssetNoteId="note-1"
      onMarkdownChange={(next) => changes.push(next)}
    />
  )
  const dom = view.container.querySelector('.ProseMirror') as HTMLElement & { editor: Editor }
  return { editor: dom.editor, container: view.container, changes }
}

/** The table of contents gave headings random ids; they are not part of the saved content. */
function withoutTocIds(html: string): string {
  return html.replace(/ (data-toc-id|id)="[^"]*"/g, '')
}

function jsonWithoutTocIds(json: JSONContent): JSONContent {
  const copy: JSONContent = { ...json }
  if (copy.attrs && copy.type === 'heading') {
    const attrs = { ...(copy.attrs as Record<string, unknown>) }
    delete attrs.id
    delete attrs['data-toc-id']
    copy.attrs = attrs
  }
  if (copy.content) copy.content = copy.content.map(jsonWithoutTocIds)
  return copy
}

const saved = (editor: Editor) => htmlToMarkdown(editor.getHTML())

const MARKDOWN: Record<string, string> = {
  'headings and marks':
    '# Title\n\n## Sub **bold** *em* ~~gone~~ `code` <u>under</u>\n\n### Three\n\nPlain line<br>after a break\n\n---\n\n> quoted\n> lines',
  lists: '- one\n- two\n  - nested\n\n1. first\n2. second\n\n- [ ] open task\n- [x] done task',
  'code blocks': '```javascript\nconst a = 1\n  indented()\n```\n\n```\nno language\n```\n\n~~~python\nprint(1)\n~~~',
  math: 'Inline $E=mc^2$ here.\n\n$$\n\\int_0^1 x\\,dx\n$$\n\n$$a+b$$',
  'images and links':
    '![cat](https://example.com/cat.png "A cat")\n\n[EasyIdea](https://easyidea.test) and <https://auto.test> and [mail](mailto:a@b.test)',
  'CJK text':
    '# 研究笔记\n\n这是一段**中文**文本，包含`代码`和[链接](https://例子.测试)。\n\n- 第一项\n- 第二项：混合 English 与 日本語テキスト',
  tables:
    '| Name | Year |\n| --- | --- |\n| A | 1 |\n| **B** | $x^2$ |\n\n| a | b | c |\n| --- | --- | --- |\n|  |  | x |\n| 中文 | 表格 |  |',
  'front matter': '---\ntitle: Note\ntags:\n  - a\n  - b\n---\n\n# Body',
  'custom tags and brackets': 'Keep <custom-tag>text</custom-tag> and [[wiki link]] and [plain] here.',
  empty: ''
}

const HTML: Record<string, string> = {
  'merged cells and widths':
    '<table><tbody><tr><th colspan="2" colwidth="120,80"><p>wide head</p></th><th><p>c</p></th></tr>' +
    '<tr><td rowspan="2"><p>tall</p></td><td><p>b</p></td><td colwidth="90"><p></p></td></tr>' +
    '<tr><td><p>中文</p></td><td></td></tr></tbody></table>',
  'header column':
    '<table><tbody><tr><th><p>Rows</p></th><td><p>x</p></td></tr><tr><th><p>Cols</p></th><td><p>y</p></td></tr></tbody></table>',
  'nested cell content':
    '<table><tbody><tr><td><p><strong>bold</strong></p><ul><li><p>in list</p></li></ul></td>' +
    '<td><img src="https://example.com/a.png"></td><td><pre><code>x()</code></pre></td></tr></tbody></table>',
  'task list and math':
    '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked><span></span></label><div><p>done</p></div></li></ul>' +
    '<div data-type="block-math" data-latex="a^2"></div><p>x <span data-type="inline-math" data-latex="b"></span></p>',
  'code block with theme':
    '<pre class="code-block-shiki" data-theme="github-dark"><code class="language-ts">let x = 1</code></pre>',
  'image attributes': '<p><img src="data:image/png;base64,QUJD" alt="tiny" title="t" width="20" height="10"></p>',
  'links with titles': '<p><a href="https://a.test" title="A" target="_self">a</a> <a>no href</a></p>',
  placeholders:
    '<div data-type="math-placeholder" data-math-type="inline"></div><div data-type="image-placeholder"></div>',
  'yaml div': '<div data-type="yaml-front-matter" data-content="k: v&#10;---">k: v</div><p>after</p>',
  'source lines': '<p data-source-line="3">line</p><h2 data-source-line="5">head</h2><hr data-source-line="7">'
}

describe('saved content (recorded)', () => {
  it.each(Object.entries(MARKDOWN))('markdown: %s', (_name, markdown) => {
    const { editor } = open(markdown)
    const html = editor.getHTML()
    // what is saved, opened and saved again
    const again = open(saved(editor))
    expect({
      html: withoutTocIds(html),
      json: jsonWithoutTocIds(editor.getJSON()),
      markdown: saved(editor),
      savedTwice: saved(again.editor)
    }).toMatchSnapshot()
  })

  it.each(Object.entries(HTML))('HTML: %s', (_name, input) => {
    const { editor } = open('')
    act(() => {
      editor.commands.setContent(input)
    })
    const html = editor.getHTML()
    const json = editor.getJSON()
    expect({ html: withoutTocIds(html), json: jsonWithoutTocIds(json), markdown: saved(editor) }).toMatchSnapshot()
    act(() => {
      editor.commands.setContent(json)
    })
    expect(jsonWithoutTocIds(editor.getJSON())).toEqual(jsonWithoutTocIds(json))
    act(() => {
      editor.commands.setContent(html)
    })
    expect(withoutTocIds(editor.getHTML())).toBe(withoutTocIds(html))
  })

  it('JSON documents load and save unchanged', () => {
    const doc: JSONContent = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '标题' }] },
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'link',
              marks: [{ type: 'enhancedLink', attrs: { href: 'https://x.test', title: null } }]
            },
            { type: 'inlineMath', attrs: { latex: 'x' } }
          ]
        },
        {
          type: 'codeBlock',
          attrs: { language: 'python', theme: 'one-light' },
          content: [{ type: 'text', text: 'pass' }]
        },
        { type: 'blockMath', attrs: { latex: 'y' } },
        { type: 'image', attrs: { src: 'https://img.test/a.png', alt: null, title: null, width: null, height: null } },
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: true },
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 't' }] }]
            }
          ]
        },
        { type: 'yamlFrontMatter', attrs: { content: 'a: 1\n---' } }
      ]
    }
    const { editor } = open('')
    act(() => {
      editor.commands.setContent(doc)
    })
    const json = jsonWithoutTocIds(editor.getJSON())
    expect(json).toMatchSnapshot()
    expect(withoutTocIds(editor.getHTML())).toMatchSnapshot()
  })

  it('reports the markdown after each change', () => {
    const { editor, changes } = open('start')
    act(() => {
      editor.chain().focus('end').insertContent(' more').run()
    })
    expect(changes).toMatchSnapshot()
  })
})

describe('schema (recorded)', () => {
  it('has the same nodes, marks and attributes', () => {
    const { editor } = open('')
    const { schema } = editor
    const nodes = Object.fromEntries(
      Object.entries(schema.nodes).map(([name, type]) => [
        name,
        {
          group: type.spec.group ?? null,
          content: type.spec.content ?? null,
          inline: Boolean(type.spec.inline),
          atom: Boolean(type.spec.atom),
          attrs: Object.keys(type.spec.attrs ?? {})
            .filter((key) => key !== 'id' && key !== 'data-toc-id')
            .sort()
        }
      ])
    )
    const marks = Object.fromEntries(
      Object.entries(schema.marks).map(([name, type]) => [name, Object.keys(type.spec.attrs ?? {}).sort()])
    )
    expect({ nodes, marks }).toMatchSnapshot()
  })
})

describe('toolbar (recorded)', () => {
  it('shows the same buttons in the same order', () => {
    const { container } = open('text')
    const buttons = [...container.querySelectorAll('[data-testid="rich-editor-toolbar"] > *')].map((element) =>
      element.tagName === 'BUTTON'
        ? { button: element.getAttribute('data-testid'), label: element.getAttribute('aria-label') }
        : { divider: true }
    )
    expect(buttons).toMatchSnapshot()
  })

  it('is hidden when the note is read-only', () => {
    const { container, editor } = open('text', { editable: false })
    expect(container.querySelector('[data-testid="rich-editor-toolbar"]')).toBeNull()
    expect(editor.isEditable).toBe(false)
    expect(editor.view.dom.getAttribute('style')).toMatchSnapshot()
  })

  const formatting = [
    'bold',
    'italic',
    'underline',
    'strike',
    'code',
    'paragraph',
    'heading1',
    'heading2',
    'heading3',
    'bulletList',
    'orderedList',
    'codeBlock',
    'blockquote',
    'taskList',
    'link',
    'table',
    'image',
    'blockMath',
    'inlineMath'
  ]
  it.each(formatting)('button %s on a selected word', (command) => {
    const { editor, container } = open('hello world')
    act(() => {
      editor.commands.setTextSelection({ from: 1, to: 6 })
    })
    const button = container.querySelector(`[data-testid="toolbar-${command}"]`) as HTMLButtonElement
    expect(button).not.toBeNull()
    act(() => {
      fireEvent.click(button)
    })
    expect({
      html: withoutTocIds(editor.getHTML()),
      markdown: saved(editor),
      pressed: button.getAttribute('aria-pressed')
    }).toMatchSnapshot()
  })

  it('undo and redo buttons', () => {
    const { editor, container } = open('one')
    act(() => {
      editor.chain().focus('end').insertContent(' two').run()
    })
    const undo = container.querySelector('[data-testid="toolbar-undo"]') as HTMLButtonElement
    const redo = container.querySelector('[data-testid="toolbar-redo"]') as HTMLButtonElement
    const states = [{ undo: undo.disabled, redo: redo.disabled }]
    act(() => {
      fireEvent.click(undo)
    })
    states.push({ undo: undo.disabled, redo: redo.disabled })
    const afterUndo = editor.getHTML()
    act(() => {
      fireEvent.click(redo)
    })
    expect({ states, afterUndo, afterRedo: editor.getHTML() }).toMatchSnapshot()
  })

  it('the table button deletes the table the cursor is in', () => {
    const { editor, container } = open('| a | b |\n| --- | --- |\n| 1 | 2 |\n\nafter')
    act(() => {
      editor.commands.setTextSelection(4)
    })
    const button = container.querySelector('[data-testid="toolbar-table"]') as HTMLButtonElement
    const label = button.getAttribute('aria-label')
    act(() => {
      fireEvent.click(button)
    })
    expect({ label, html: editor.getHTML() }).toMatchSnapshot()
  })
})

describe('typing shortcuts (recorded)', () => {
  const rules: Record<string, string> = {
    heading: '## ',
    bullet: '- ',
    ordered: '1. ',
    task: '[ ] ',
    quote: '> ',
    code: '```js ',
    tilde: '~~~py ',
    plainCode: '``` ',
    rule: '---',
    blockMath: '$$a+b$$',
    inlineMath: 'x $y$',
    bold: '**b**',
    italic: '*i*',
    strike: '~~s~~',
    inlineCode: '`c`',
    typography: '-- "quoted" ... (c)'
  }
  it.each(Object.entries(rules))('%s', (_name, typed) => {
    const { editor } = open('')
    act(() => {
      editor.chain().focus().insertContent(typed, { applyInputRules: true }).run()
    })
    expect(withoutTocIds(editor.getHTML())).toMatchSnapshot()
  })
})

describe('keys (recorded)', () => {
  const press = (editor: Editor, key: string, init: Partial<KeyboardEventInit> = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    act(() => {
      editor.view.dom.dispatchEvent(event)
    })
  }

  it('Backspace removes an empty table, Mod-Backspace any table', () => {
    const empty = open('| |  |\n| --- | --- |\n|  |  |\n\nafter')
    act(() => {
      empty.editor.commands.setTextSelection(3)
    })
    press(empty.editor, 'Backspace')
    const filled = open('| a | b |\n| --- | --- |\n| 1 | 2 |\n\nafter')
    act(() => {
      filled.editor.commands.setTextSelection(4)
    })
    press(filled.editor, 'Backspace')
    const afterBackspace = filled.editor.getHTML()
    press(filled.editor, 'Backspace', { ctrlKey: true })
    expect({
      empty: empty.editor.getHTML(),
      afterBackspace,
      afterModBackspace: filled.editor.getHTML()
    }).toMatchSnapshot()
  })

  it('Tab, Shift-Tab and Enter inside a code block', () => {
    const { editor } = open('```js\n  first\n```')
    act(() => {
      editor.commands.setTextSelection(9)
    })
    press(editor, 'Enter')
    press(editor, 'Tab')
    const afterTab = editor.getText()
    press(editor, 'Tab', { shiftKey: true })
    expect({ afterTab, end: editor.getText(), html: editor.getHTML() }).toMatchSnapshot()
  })

  it('Tab moves between table cells and adds a row at the end', () => {
    const { editor } = open('| a | b |\n| --- | --- |\n| 1 | 2 |')
    act(() => {
      editor.commands.setTextSelection(4)
    })
    press(editor, 'Tab')
    const first = editor.state.selection.from
    press(editor, 'Tab')
    press(editor, 'Tab')
    press(editor, 'Tab')
    expect({ first, html: editor.getHTML() }).toMatchSnapshot()
  })
})

describe('paste (recorded)', () => {
  const paste = (editor: Editor, data: Record<string, string>) => {
    const event = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown }
    event.clipboardData = { getData: (type: string) => data[type] ?? '', items: [], types: Object.keys(data) }
    act(() => {
      editor.view.dom.dispatchEvent(event)
    })
  }

  it('pastes text as markdown, inline in a line and as blocks on an empty line', () => {
    const inLine = open('abc')
    act(() => {
      inLine.editor.commands.setTextSelection(3)
    })
    paste(inLine.editor, { 'text/plain': '**bold** text' })
    const onEmpty = open('')
    paste(onEmpty.editor, { 'text/plain': '# Heading\n\n- item\n\n| a |\n| --- |\n| 1 |' })
    expect({ inLine: inLine.editor.getHTML(), onEmpty: withoutTocIds(onEmpty.editor.getHTML()) }).toMatchSnapshot()
  })

  it('pastes plain text inside a code block', () => {
    const { editor } = open('```\nx\n```')
    act(() => {
      editor.commands.setTextSelection(3)
    })
    paste(editor, { 'text/plain': '# not a heading\n<b>tag</b>' })
    expect(editor.getHTML()).toMatchSnapshot()
  })
})

describe('slash menu (recorded)', () => {
  it('lists and filters the commands', async () => {
    const { commandSuggestion } = await import('../slashCommands')
    const ids = (query: string) =>
      (commandSuggestion.items!({ query, editor: undefined as any }) as any[]).map((item) => item.id)
    expect({
      all: ids(''),
      head: ids('head'),
      list: ids('list'),
      math: ids('math'),
      code: ids('code'),
      none: ids('zzz')
    }).toMatchSnapshot()
  })

  it('runs a command after removing the typed text', async () => {
    const { commandSuggestion } = await import('../slashCommands')
    const results: Record<string, string> = {}
    for (const id of [
      'heading1',
      'bulletList',
      'table',
      'divider',
      'hardBreak',
      'blockMath',
      'inlineMath',
      'image',
      'taskList',
      'codeBlock',
      'blockquote'
    ]) {
      const { editor } = open('')
      act(() => {
        editor.chain().focus().insertContent('ab').run()
      })
      act(() => {
        commandSuggestion.command!({ editor, range: { from: 1, to: 3 }, props: { id } as any })
      })
      results[id] = withoutTocIds(editor.getHTML())
      cleanup()
    }
    expect(results).toMatchSnapshot()
  })
})
