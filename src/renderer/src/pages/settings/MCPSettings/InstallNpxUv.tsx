import { CheckCircle, Question, Warning } from '@phosphor-icons/react'
import { isWin } from '@renderer/config/constant'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import { setIsBunInstalled, setIsUvInstalled } from '@renderer/store/mcp'
import { Alert, Button } from 'antd'
import type { FC, ReactNode } from 'react'
import { Children, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'

import { SettingDescription as Detail, SettingSubtitle as Heading } from '..'

type PythonInfo = Awaited<ReturnType<typeof window.api.pythonRuntime.getInfo>>

const INSTALL_PAGE = '/settings/mcp/mcp-install'
const HELP_URL = 'https://officialsite.honeymeta.com/docs/advanced-basic/mcp/python-runtime-and-registry'

/** What the install page shows: where uv and bun live and which Python MCP servers will use. */
function useRuntimes() {
  const send = useAppDispatch()
  const [paths, setPaths] = useState<{ uv: string | null; bun: string | null; dir: string | null }>({
    uv: null,
    bun: null,
    dir: null
  })
  const [python, setPython] = useState<PythonInfo | null>(null)

  const refresh = useCallback(
    async function readRuntimes() {
      const uvFound = await window.api.isBinaryExist('uv')
      const bunFound = await window.api.isBinaryExist('bun')
      const info = await window.api.mcp.getInstallInfo()
      const runtime = await window.api.pythonRuntime.getInfo()
      send(setIsUvInstalled(uvFound))
      send(setIsBunInstalled(bunFound))
      setPaths({ uv: info.uvPath, bun: info.bunPath, dir: info.dir })
      setPython(runtime)
    },
    [send]
  )

  useEffect(() => {
    void refresh()
  }, [refresh])

  return { paths, python, setPython, refresh }
}

const detailStyle = { margin: 0, fontWeight: 'normal' } as const
const CARD_STYLE = { borderRadius: 'var(--list-item-border-radius)' }

interface RuntimeAlertProps {
  ok: boolean
  title: ReactNode
  actions?: ReactNode
  children: ReactNode
}

/** Every line of a runtime card is at least 30px high, like the other settings rows. */
const Line: FC<{ children: ReactNode }> = ({ children }) => (
  <div className="flex w-full items-center justify-between" style={{ minHeight: 30 }}>
    {children}
  </div>
)

const RuntimeAlert: FC<RuntimeAlertProps> = ({ ok, title, actions, children }) => (
  <Alert
    type={ok ? 'success' : 'warning'}
    style={CARD_STYLE}
    description={
      <div className="flex flex-col gap-0">
        <Line>
          <Heading style={detailStyle}>{title}</Heading>
          {actions}
        </Line>
        {Children.map(children, (child) => (
          <Line>{child}</Line>
        ))}
      </div>
    }
  />
)

/**
 * uv, bun and Python for MCP servers. With `mini` only a round status button is drawn (green when
 * uv and bun are both there) that leads to the full page.
 */
const InstallNpxUv: FC<{ mini?: boolean }> = ({ mini = false }) => {
  const { t } = useTranslation()
  const go = useNavigate()
  const send = useAppDispatch()
  const uvReady = useAppSelector((state) => state.mcp.isUvInstalled)
  const bunReady = useAppSelector((state) => state.mcp.isBunInstalled)
  const { paths, python, setPython, refresh } = useRuntimes()
  const [installing, setInstalling] = useState({ uv: false, bun: false })
  const [pythonBusy, setPythonBusy] = useState(false)
  const recheck = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(recheck.current), [])

  if (mini) {
    const ready = uvReady && bunReady
    return (
      <Button
        type="primary"
        variant="filled"
        shape="circle"
        className="nodrag"
        color={ready ? 'green' : 'danger'}
        icon={ready ? <CheckCircle /> : <Warning />}
        onClick={() => go(INSTALL_PAGE)}
      />
    )
  }

  const install = async (tool: 'uv' | 'bun') => {
    setInstalling((now) => ({ ...now, [tool]: true }))
    try {
      if (tool === 'uv') await window.api.installUVBinary()
      else await window.api.installBunBinary()
      send(tool === 'uv' ? setIsUvInstalled(true) : setIsBunInstalled(true))
    } catch (failure) {
      const reason = (failure as Error).message
      window.toast.error(`${t('settings.mcp.installError')}: ${reason}`)
    } finally {
      setInstalling((now) => ({ ...now, [tool]: false }))
    }
    // look again once the installer has had a moment to finish writing files
    clearTimeout(recheck.current)
    recheck.current = setTimeout(refresh, 1000)
  }

  const runPythonStep = async (step: () => Promise<PythonInfo>, success?: string, failure?: string) => {
    setPythonBusy(true)
    try {
      setPython(await step())
      if (success) window.toast.success(success)
    } catch (problem) {
      if (!failure) throw problem
      window.toast.error((problem as Error)?.message || failure)
    } finally {
      setPythonBusy(false)
    }
  }

  const pickInterpreter = async () => {
    const chosen = await window.api.select({
      properties: ['openFile' as const],
      title: t('settings.mcp.python.select_interpreter_title'),
      filters: isWin ? [{ name: 'Python', extensions: ['exe'] }] : undefined
    })
    if (!chosen) return
    await runPythonStep(
      () => window.api.pythonRuntime.selectInterpreter(chosen),
      t('settings.mcp.python.switched_custom'),
      t('settings.mcp.python.switch_failed')
    )
  }

  const pythonFolder = python?.runtimeRoot || python?.managedRoot || python?.executablePath
  const openPythonFolder = () => pythonFolder && window.api.openPath(pythonFolder)
  const openBinaries = () => paths.dir && window.api.openPath(paths.dir)
  const pythonReady = python?.health === 'ready'
  const helpLabel = t('settings.mcp.installHelp')

  const installButton = (tool: 'uv' | 'bun') => (
    <Button
      type="primary"
      size="small"
      onClick={() => install(tool)}
      loading={installing[tool]}
      disabled={installing[tool]}>
      {installing[tool] ? t('settings.mcp.dependenciesInstalling') : t('settings.mcp.install')}
    </Button>
  )

  const binaryPath = (path: string | null) => (
    <Detail onClick={openBinaries} style={{ ...detailStyle, cursor: 'pointer' }}>
      {path}
    </Detail>
  )

  return (
    <div className="mb-5 flex flex-col gap-3 pt-[50px]">
      <RuntimeAlert
        ok={uvReady}
        title={uvReady ? 'UV Installed' : `UV ${t('settings.mcp.missingDependencies')}`}
        actions={!uvReady && installButton('uv')}>
        {binaryPath(paths.uv)}
      </RuntimeAlert>
      <RuntimeAlert
        ok={bunReady}
        title={bunReady ? 'Bun Installed' : `Bun ${t('settings.mcp.missingDependencies')}`}
        actions={!bunReady && installButton('bun')}>
        {binaryPath(paths.bun)}
      </RuntimeAlert>
      <RuntimeAlert
        ok={pythonReady}
        title={pythonReady ? `Python ${python?.version || python?.bundledVersion || ''}` : 'Python Runtime Missing'}
        actions={
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="small" onClick={pickInterpreter} loading={pythonBusy}>
              {t('settings.mcp.python.select_interpreter')}
            </Button>
            <Button
              size="small"
              loading={pythonBusy}
              onClick={() =>
                runPythonStep(
                  () => window.api.pythonRuntime.restoreBundled(),
                  t('settings.mcp.python.restored_bundled'),
                  t('settings.mcp.python.restore_failed')
                )
              }>
              {t('settings.mcp.python.restore_bundled')}
            </Button>
            <Button
              size="small"
              loading={pythonBusy}
              onClick={() => void runPythonStep(() => window.api.pythonRuntime.getInfo())}>
              {t('settings.mcp.python.recheck')}
            </Button>
            <Button size="small" onClick={openPythonFolder} disabled={!python?.runtimeRoot && !python?.managedRoot}>
              {t('settings.mcp.python.open_dir')}
            </Button>
          </div>
        }>
        <Detail style={detailStyle}>
          {t('settings.mcp.python.current_source', { source: python?.source || 'missing' })}
          {python?.message ? ` · ${python.message}` : ''}
        </Detail>
        <Detail style={{ ...detailStyle, cursor: 'pointer' }} onClick={openPythonFolder}>
          {python?.executablePath || python?.managedRoot || t('settings.mcp.python.no_path')}
        </Detail>
      </RuntimeAlert>
      <div className="flex items-center justify-center">
        <Button type="link" icon={<Question />} onClick={() => window.open(HELP_URL, '_blank')}>
          {helpLabel}
        </Button>
      </div>
    </div>
  )
}

export default InstallNpxUv
