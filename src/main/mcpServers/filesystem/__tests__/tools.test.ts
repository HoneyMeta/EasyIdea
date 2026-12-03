import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The tools run against a real temporary folder; ripgrep is reported missing so grep uses its own search.
vi.unmock('node:fs')
vi.unmock('node:path')
vi.unmock('node:os')
vi.mock('@main/utils/ripgrep', () => ({ getRipgrepPath: () => null }))

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { handleDelete, handleEdit, handleRead, handleWrite } from '../fileTools'
import { handleGrep, handleLs } from '../searchTools'

let root: string
const text = (reply: { content: Array<{ text: string }> }) => reply.content[0].text

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ei-fs-')))
  await fs.mkdir(path.join(root, 'src'))
  await fs.mkdir(path.join(root, 'node_modules'))
  await fs.writeFile(path.join(root, 'src', 'app.ts'), 'export const port = 8080\nexport const host = "localhost"\n')
  await fs.writeFile(path.join(root, 'node_modules', 'dep.ts'), 'export const port = 1\n')
  await fs.writeFile(path.join(root, 'notes.md'), '# Notes\n')
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

describe('filesystem tools', () => {
  it('read numbers lines and pages with offset/limit', async () => {
    const all = text(await handleRead({ file_path: 'src/app.ts' }, root))
    expect(all).toContain(`File: ${path.join('src', 'app.ts')}`)
    expect(all).toContain('     1\texport const port = 8080')

    const page = text(await handleRead({ file_path: path.join(root, 'src', 'app.ts'), offset: 2, limit: 1 }, root))
    expect(page).toContain('Lines 2 to 2 of 3')
    expect(page).toContain('     2\texport const host')
    expect(page).toContain('(1 more lines not shown)')

    await expect(handleRead({ file_path: 'missing.txt' }, root)).rejects.toThrow('File not found: missing.txt')
    await expect(handleRead({ file_path: 'src/app.ts', offset: 99 }, root)).rejects.toThrow('Invalid offset: 99')
  })

  it('read refuses binary files and points at the document skill by the id the skill tool takes', async () => {
    await fs.writeFile(path.join(root, 'report.docx'), Buffer.from([0x50, 0x4b, 0, 0, 1, 2, 0, 0, 0, 0, 3, 4, 0, 0]))
    await expect(handleRead({ file_path: 'report.docx' }, root)).rejects.toThrow(
      'use the "builtin-office-docx" skill to read or edit it (invoke the skill tool with id "builtin-office-docx"'
    )
    await fs.writeFile(
      path.join(root, 'paper.pdf'),
      Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 1, 2, 0, 0, 0, 3, 4, 0, 0])
    )
    await expect(handleRead({ file_path: 'paper.pdf' }, root)).rejects.toThrow('with id "builtin-office-pdf"')
  })

  it('edit creates, replaces and reports line changes', async () => {
    expect(text(await handleEdit({ file_path: 'new/file.txt', old_string: '', new_string: 'a\nb' }, root))).toBe(
      `Created new file: ${path.join('new', 'file.txt')}\nLines: 2`
    )
    const reply = text(
      await handleEdit(
        {
          file_path: 'src/app.ts',
          old_string: 'export const port = 8080',
          new_string: 'export const port = 9090\n// changed'
        },
        root
      )
    )
    expect(reply).toBe(`Edited: ${path.join('src', 'app.ts')}\n+1 lines`)
    expect(await fs.readFile(path.join(root, 'src', 'app.ts'), 'utf-8')).toContain('9090')
    await expect(
      handleEdit({ file_path: 'src/app.ts', old_string: 'this text is nowhere in the file', new_string: 'x' }, root)
    ).rejects.toThrow('File has 4 lines. First 10 lines:')
  })

  it('write reports created versus updated', async () => {
    expect(text(await handleWrite({ file_path: 'out/a.txt', content: 'one\ntwo' }, root))).toBe(
      `Created file: ${path.join('out', 'a.txt')}\nSize: 7 bytes\nLines: 2`
    )
    expect(text(await handleWrite({ file_path: 'out/a.txt', content: 'x' }, root))).toMatch(/^Updated file:/)
  })

  it('delete needs recursive for a folder with contents', async () => {
    await expect(handleDelete({ path: 'src' }, root)).rejects.toThrow('Use recursive=true')
    expect(text(await handleDelete({ path: 'src', recursive: true }, root))).toBe('Directory deleted (recursive): src')
    expect(text(await handleDelete({ path: 'notes.md' }, root))).toBe('File deleted: notes.md')
    await expect(handleDelete({ path: 'notes.md' }, root)).rejects.toThrow('Path not found: notes.md')
  })

  it('ls draws a tree with folders first and skips node_modules', async () => {
    const tree = text(await handleLs({ recursive: true }, root))
    expect(tree.split('\n')).toEqual([`Directory: ${root}`, '', '├── 📁 src', '│   └── 📄 app.ts', '└── 📄 notes.md'])
  })

  it('grep finds matches case-insensitively without ripgrep, honouring include', async () => {
    const found = text(await handleGrep({ pattern: 'PORT', include: '*.ts' }, root))
    expect(found).toContain(`${path.join(root, 'src', 'app.ts')}:`)
    expect(found).toContain('  1: export const port = 8080')
    expect(found).not.toContain('node_modules')
    expect(text(await handleGrep({ pattern: 'port', include: '*.md' }, root))).toBe('No matches found')
    await expect(handleGrep({ pattern: '(' }, root)).rejects.toThrow('Invalid regex pattern: (')
  })
})
