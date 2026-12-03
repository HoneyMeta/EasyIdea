/**
 * The PowerShell command that finds MiKTeX through the uninstall entries in the registry (per machine,
 * 32-bit view and per user). It prints, one per line, each entry's install folder, icon and uninstall
 * command; LaTeXInstallerService looks for xelatex next to those.
 *
 * The command is handed to `powershell -Command` as a single line, so statements inside a script block
 * need semicolons between them: written with spaces only, PowerShell refused the whole command.
 */
const UNINSTALL_KEYS = [
  'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
]

/** The entry fields printed for each MiKTeX entry, in this order. */
export const MIKTEX_HINT_FIELDS = ['InstallLocation', 'DisplayIcon', 'UninstallString'] as const

export function buildMiKTeXRegistryQuery(): string {
  const roots = UNINSTALL_KEYS.map((key) => `'${key}'`).join(', ')
  const fields = MIKTEX_HINT_FIELDS.map((field) => `$_.${field}`).join('; ')
  return [
    `$roots = @(${roots});`,
    'Get-ChildItem $roots -ErrorAction SilentlyContinue |',
    'Get-ItemProperty -ErrorAction SilentlyContinue |',
    "Where-Object { $_.DisplayName -like '*MiKTeX*' } |",
    `ForEach-Object { ${fields} }`
  ].join(' ')
}
