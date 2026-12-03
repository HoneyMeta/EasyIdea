/**
 * Checks of the Windows installer's helper scripts (build/*.ps1) and NSIS include. The PowerShell functions
 * are taken out of the scripts (their main part is not run) and called on made-up inputs, so nothing on the
 * machine is touched.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

const ROOT = path.resolve(__dirname, '..', '..')
const BUILD = path.join(ROOT, 'build')
const read = (file: string) => fs.readFileSync(path.join(BUILD, file), 'utf8')

const powershell = process.platform === 'win32' ? 'powershell.exe' : null
const canRunPowerShell =
  powershell !== null && spawnSync(powershell, ['-NoProfile', '-Command', '1'], { encoding: 'utf8' }).status === 0

const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ei-installer-ps-'))
afterAll(() => fs.rmSync(workDir, { recursive: true, force: true }))

/** Loads the named functions of a build/ script (without running the script) and runs `body`; returns stdout. */
function runFunctions(script: string, functions: string[], body: string): string {
  const harness = path.join(workDir, `harness-${Math.random().toString(36).slice(2)}.ps1`)
  fs.writeFileSync(
    harness,
    [
      "$ErrorActionPreference = 'Stop'",
      `$ast = [System.Management.Automation.Language.Parser]::ParseFile('${path.join(BUILD, script)}', [ref]$null, [ref]$null)`,
      `foreach ($name in @(${functions.map((name) => `'${name}'`).join(', ')})) {`,
      '  $fn = $ast.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name }, $true)',
      "  if (-not $fn) { throw ('missing function ' + $name) }",
      '  . ([scriptblock]::Create($fn.Extent.Text))',
      '}',
      body
    ].join('\n'),
    'utf8'
  )
  const result = spawnSync(powershell as string, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', harness], {
    encoding: 'utf8'
  })
  if (result.status !== 0) throw new Error(`PowerShell failed: ${result.stderr || result.stdout}`)
  return result.stdout.trim()
}

type FakeProcess = {
  ProcessId: number
  ParentProcessId: number
  Name: string
  ExecutablePath?: string
  CommandLine?: string
}

const proc = (
  ProcessId: number,
  ParentProcessId: number,
  ExecutablePath: string,
  CommandLine = `"${ExecutablePath}"`
): FakeProcess => ({
  ProcessId,
  ParentProcessId,
  Name: path.win32.basename(ExecutablePath),
  ExecutablePath,
  CommandLine
})

const INSTALL_ROOT = 'C:\\Apps\\EasyIdea'
const TEMP = 'C:\\Users\\me\\AppData\\Local\\Temp'

/** An in-app update: EasyIdea (100) started the installer (901), which runs prepare-install-dir.ps1 (902). */
const PROCESSES: FakeProcess[] = [
  { ProcessId: 4, ParentProcessId: 0, Name: 'System' },
  proc(50, 4, 'C:\\Windows\\explorer.exe'),
  proc(100, 50, `${INSTALL_ROOT}\\EasyIdea.exe`),
  proc(101, 100, `${INSTALL_ROOT}\\EasyIdea.exe`, `"${INSTALL_ROOT}\\EasyIdea.exe" --type=renderer`),
  // an MCP server EasyIdea left behind: system node running a script from the install folder, and its child
  proc(102, 1, 'C:\\Program Files\\nodejs\\node.exe', `node "${INSTALL_ROOT}\\resources\\app.asar.unpacked\\mcp.js"`),
  proc(103, 102, 'C:\\Windows\\System32\\conhost.exe'),
  // the old version's uninstaller copy, started with _?=<install folder>
  proc(104, 1, `${TEMP}\\~nsuA.tmp\\Un_A.exe`, `"${TEMP}\\~nsuA.tmp\\Un_A.exe" _?=${INSTALL_ROOT}`),
  // other programs' helpers with the names the installer used to kill on sight
  proc(200, 50, `${TEMP}\\BingWallpaperApp\\UnInstDaemon.exe`),
  proc(201, 200, `${TEMP}\\BingWallpaperApp\\helper.exe`),
  proc(210, 50, 'C:\\Tools\\Other\\elevate.exe'),
  proc(211, 50, `${INSTALL_ROOT}\\resources\\elevate.exe`),
  // other EasyIdea copies: a portable one, and a folder whose name only starts like the install folder
  proc(220, 50, 'D:\\Portable\\EasyIdea\\EasyIdea.exe'),
  proc(230, 50, 'C:\\Apps\\EasyIdea-old\\EasyIdea.exe'),
  proc(
    901,
    100,
    'C:\\Users\\me\\AppData\\Local\\easyidea-updater\\pending\\EasyIdea-setup.exe',
    `"C:\\Users\\me\\AppData\\Local\\easyidea-updater\\pending\\EasyIdea-setup.exe" --updated /S /D=${INSTALL_ROOT}`
  ),
  proc(
    902,
    901,
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    `powershell -File ${TEMP}\\nsA.tmp\\prepare-install-dir.ps1 -InstallRoot "${INSTALL_ROOT}"`
  )
]

describe.skipIf(!canRunPowerShell)('prepare-install-dir.ps1 process selection', () => {
  it("ends EasyIdea's own processes in the install folder and leaves everything else alone", () => {
    const fixture = path.join(workDir, 'processes.json')
    fs.writeFileSync(fixture, JSON.stringify(PROCESSES), 'utf8')

    const output = runFunctions(
      'prepare-install-dir.ps1',
      ['Test-PathUnderRoot', 'Test-CommandLineMentionsRoot', 'Select-EasyIdeaProcesses'],
      [
        `$processes = Get-Content -Raw -LiteralPath '${fixture}' | ConvertFrom-Json`,
        `$selection = Select-EasyIdeaProcesses -Processes $processes -Root '${INSTALL_ROOT}' -SelfPid 902`,
        "(@($selection.Targets | ForEach-Object { $_.ProcessId }) -join ',') + ' | ' + (@($selection.Excluded | Sort-Object) -join ',')"
      ].join('\n')
    )

    const [targets, excluded] = output.split(' | ')
    // the updating EasyIdea and its helpers go; the installer chain above this script stays
    expect(targets.split(',').map(Number)).toEqual([211, 104, 103, 102, 101, 100])
    expect(excluded.split(',').map(Number)).toEqual([4, 50, 901, 902])
  })
})

describe.skipIf(!canRunPowerShell)('remove-user-registrations.ps1', () => {
  it('recognises only commands that run the executable of this install', () => {
    const exe = `${INSTALL_ROOT}\\EasyIdea.exe`
    const cases: Array<[string, boolean]> = [
      [`"${exe}" "%1"`, true],
      [exe, true],
      [`${exe.toLowerCase()} --flag`, true],
      [`"C:\\Apps\\EasyIdea-old\\EasyIdea.exe" "%1"`, false],
      [`"${exe}.bak"`, false],
      [`"D:\\Portable\\EasyIdea\\EasyIdea.exe" "%1"`, false],
      ['', false]
    ]
    const output = runFunctions(
      'remove-user-registrations.ps1',
      ['Test-CommandRunsExe'],
      cases
        .map(([command]) => `[string](Test-CommandRunsExe -Command '${command.replace(/'/g, "''")}' -Exe '${exe}')`)
        .join('\n')
    )
    expect(output.split(/\r?\n/).map((line) => line.trim() === 'True')).toEqual(cases.map(([, expected]) => expected))
  })
})

describe('installer scripts', () => {
  const nsh = read('nsis-installer.nsh')

  it('never end a process for its name alone', () => {
    for (const file of ['nsis-installer.nsh', 'prepare-install-dir.ps1', 'release-locked-file.ps1']) {
      const text = read(file)
      expect(text, file).not.toMatch(/-in\s+@\(\s*'EasyIdea\.exe'/i)
      expect(text, file).not.toMatch(/-ieq\s+'UnInstDaemon\.exe'/i)
      expect(text, file).not.toContain('isTempDaemon')
    }
  })

  it('asks before closing a running EasyIdea in an interactive install that is not an update', () => {
    const check = nsh.slice(
      nsh.indexOf('!macro customCheckAppRunning'),
      nsh.indexOf('!macroend', nsh.indexOf('!macro customCheckAppRunning'))
    )
    const firstKill = check.indexOf('!insertmacro KILL_EASYIDEA_RESIDUAL_PROCESSES')
    const guard = check.indexOf('${If} ${isUpdated}\n    ${OrIf} ${Silent}')
    expect(guard).toBeGreaterThan(-1)
    expect(guard).toBeLessThan(firstKill)
    expect(check.indexOf('${EndIf}', guard)).toBeGreaterThan(firstKill)
    expect(check).toContain('MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)"')
  })

  it('removes the per-user easyidea:// handler and notification shortcut on a real uninstall only', () => {
    const start = nsh.search(/!macro customUnInstall\r?\n/)
    const uninstall = nsh.slice(start, nsh.indexOf('!macroend', start))
    expect(uninstall).toMatch(
      /\$\{ifNot\} \$\{isUpdated\}\s+!insertmacro EASYIDEA_REMOVE_USER_REGISTRATIONS\s+\$\{endIf\}/
    )
    expect(nsh).toContain(
      'File /oname=remove-user-registrations.ps1 "${BUILD_RESOURCES_DIR}\\remove-user-registrations.ps1"'
    )
  })
})
