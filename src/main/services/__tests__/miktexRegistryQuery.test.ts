import { describe, expect, it } from 'vitest'

import { buildMiKTeXRegistryQuery, MIKTEX_HINT_FIELDS } from '../miktexRegistryQuery'

describe('buildMiKTeXRegistryQuery', () => {
  const script = buildMiKTeXRegistryQuery()

  it('is one line, as powershell -Command receives it', () => {
    expect(script).not.toMatch(/[\r\n]/)
  })

  it('reads the machine, 32-bit and per-user uninstall keys', () => {
    expect(script).toContain("'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'")
    expect(script).toContain("'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall'")
    expect(script).toContain("'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'")
    expect(script).toContain("$_.DisplayName -like '*MiKTeX*'")
  })

  // PowerShell rejected the old command ("Unexpected token '$_'"): the three fields ran together
  it('separates the statements inside the ForEach-Object block', () => {
    const block = script.match(/ForEach-Object \{(.*)\}\s*$/)?.[1] ?? ''
    const statements = block.split(';').map((statement) => statement.trim())
    expect(statements).toEqual(MIKTEX_HINT_FIELDS.map((field) => `$_.${field}`))
  })

  it('ends the roots assignment before the pipeline starts', () => {
    expect(script).toMatch(/^\$roots = @\([^)]*\); Get-ChildItem \$roots /)
  })
})
