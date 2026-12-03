import { WarningCircle } from '@phosphor-icons/react'
import { CodingWorkspaceGateway } from '@renderer/services/CodingWorkspaceGateway'
import { type CodingRemoteFileWrittenEvent, EVENT_NAMES, EventEmitter } from '@renderer/services/EventService'
import type { ActiveCodingWorkspace } from '@renderer/types/easyidea'
import { Button, Spin } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

interface RemoteIdePaneProps {
  projectId: string
  projectDataPath: string
  workspace: ActiveCodingWorkspace
  refreshToken?: number
  onStartError?: (errorText: string) => void
}

type RemoteIdePaneStatus = 'idle' | 'starting' | 'ready' | 'error'

const RemoteIdePane: FC<RemoteIdePaneProps> = ({
  projectId,
  projectDataPath,
  workspace,
  refreshToken = 0,
  onStartError
}) => {
  const { t } = useTranslation()
  const webviewRef = useRef<Electron.WebviewTag | null>(null)
  const requestSeqRef = useRef(0)
  const [status, setStatus] = useState<RemoteIdePaneStatus>('idle')
  const [localUrl, setLocalUrl] = useState('')
  const [errorText, setErrorText] = useState('')
  const [attempt, setAttempt] = useState(0)
  const refreshTimerRef = useRef<number | null>(null)

  const isRemoteWorkspace = workspace.kind === 'remote'
  const workspaceKey = useMemo(
    () => `${workspace.profileId || 'local'}:${refreshToken}:${attempt}`,
    [workspace.profileId, refreshToken, attempt]
  )

  const nudgeWebviewRefresh = useCallback(async () => {
    const current = webviewRef.current
    if (!current || !localUrl || status !== 'ready') {
      return
    }

    try {
      current.focus()
    } catch {
      // ignore focus timing issues
    }

    try {
      await current.executeJavaScript(
        `(() => {
          const dispatch = (target, type) => {
            if (!target || typeof target.dispatchEvent !== 'function') {
              return
            }
            try {
              target.dispatchEvent(new FocusEvent(type))
            } catch {
              target.dispatchEvent(new Event(type))
            }
          }

          dispatch(window, 'blur')
          dispatch(window, 'focus')
          dispatch(window, 'pageshow')
          dispatch(document, 'visibilitychange')

          const activeElement = document.activeElement instanceof HTMLElement ? document.activeElement : document.body
          dispatch(activeElement, 'blur')
          dispatch(activeElement, 'focus')

          return true
        })()`,
        true
      )
    } catch {
      // ignore code-server reconnect timing issues
    }
  }, [localUrl, status])

  useEffect(() => {
    if (!isRemoteWorkspace) {
      setStatus('idle')
      setLocalUrl('')
      setErrorText('')
      return
    }

    const requestSeq = requestSeqRef.current + 1
    requestSeqRef.current = requestSeq
    let disposed = false
    setStatus('starting')
    setLocalUrl('')
    setErrorText('')

    void (async () => {
      try {
        const result = await CodingWorkspaceGateway.startIdeSession(projectId, projectDataPath)
        if (disposed || requestSeq !== requestSeqRef.current) {
          return
        }
        if (!result.success || !result.localUrl) {
          throw new Error(result.error || t('coding.remoteIde.startFailed'))
        }
        setLocalUrl(result.localUrl)
        setStatus('ready')
      } catch (error) {
        if (disposed || requestSeq !== requestSeqRef.current) {
          return
        }
        const nextErrorText = error instanceof Error ? error.message : String(error)
        setStatus('error')
        setLocalUrl('')
        setErrorText(nextErrorText)
        onStartError?.(nextErrorText)
      }
    })()

    return () => {
      disposed = true
    }
  }, [isRemoteWorkspace, onStartError, projectDataPath, projectId, workspaceKey])

  useEffect(() => {
    return () => {
      if (isRemoteWorkspace) {
        void CodingWorkspaceGateway.stopIdeSession(projectId, projectDataPath)
      }
    }
  }, [isRemoteWorkspace, projectDataPath, projectId, workspace.profileId])

  useEffect(() => {
    if (!webviewRef.current) {
      return
    }

    const handleDomReady = () => {
      try {
        const webviewId = webviewRef.current?.getWebContentsId()
        if (webviewId) {
          window.api.webview.setSpellCheckEnabled(webviewId, false)
        }
      } catch {
        // ignore webview timing issues
      }
    }

    const current = webviewRef.current
    current.addEventListener('dom-ready', handleDomReady)
    return () => {
      current.removeEventListener('dom-ready', handleDomReady)
    }
  }, [localUrl])

  useEffect(() => {
    if (!localUrl || !webviewRef.current) {
      return
    }

    const unsubscribe = window.api.webview.onFindShortcut(async (payload) => {
      const current = webviewRef.current
      if (!current) {
        return
      }

      let webviewId: number | undefined
      try {
        webviewId = current.getWebContentsId()
      } catch {
        return
      }

      if (!webviewId || payload.webviewId !== webviewId) {
        return
      }

      if (!(payload.control || payload.meta) || payload.key !== 'f') {
        return
      }

      try {
        await current.executeJavaScript(
          `(() => {
            const activeElement = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
            const eventInit = {
              key: 'f',
              code: 'KeyF',
              bubbles: true,
              cancelable: true,
              composed: true,
              ctrlKey: ${payload.control ? 'true' : 'false'},
              metaKey: ${payload.meta ? 'true' : 'false'},
              shiftKey: ${payload.shift ? 'true' : 'false'},
              altKey: ${payload.alt ? 'true' : 'false'}
            };
            activeElement.dispatchEvent(new KeyboardEvent('keydown', eventInit));
            activeElement.dispatchEvent(new KeyboardEvent('keypress', eventInit));
            activeElement.dispatchEvent(new KeyboardEvent('keyup', eventInit));
          })()`,
          true
        )
      } catch {
        // ignore timing issues while code-server is reconnecting
      }
    })

    return () => {
      unsubscribe?.()
    }
  }, [localUrl])

  useEffect(() => {
    if (!isRemoteWorkspace || !workspace.profileId) {
      return
    }

    const unsubscribe = EventEmitter.on(
      EVENT_NAMES.CODING_REMOTE_FILE_WRITTEN,
      (payload: CodingRemoteFileWrittenEvent) => {
        if (
          payload.projectId !== projectId ||
          payload.projectDataPath !== projectDataPath ||
          payload.profileId !== workspace.profileId
        ) {
          return
        }

        if (refreshTimerRef.current) {
          window.clearTimeout(refreshTimerRef.current)
        }
        refreshTimerRef.current = window.setTimeout(() => {
          refreshTimerRef.current = null
          void nudgeWebviewRefresh()
        }, 220)
      }
    )

    return () => {
      unsubscribe()
      if (refreshTimerRef.current) {
        window.clearTimeout(refreshTimerRef.current)
        refreshTimerRef.current = null
      }
    }
  }, [isRemoteWorkspace, nudgeWebviewRefresh, projectDataPath, projectId, workspace.profileId])

  if (!isRemoteWorkspace) {
    return (
      <CenteredState>
        <StateCard>
          <StateTitle>{t('coding.remoteIde.notRemoteTitle')}</StateTitle>
          <StateDescription>{t('coding.remoteIde.notRemoteDesc')}</StateDescription>
        </StateCard>
      </CenteredState>
    )
  }

  return (
    <Container>
      {status !== 'ready' && (
        <Overlay>
          {status === 'starting' ? (
            <StateCard>
              <Spin />
              <div>{t('coding.remoteIde.starting')}</div>
            </StateCard>
          ) : (
            <StateCard>
              <WarningCircle size={32} />
              <div>{errorText || t('coding.remoteIde.startFailed')}</div>
              <Button type="primary" onClick={() => setAttempt((value) => value + 1)}>
                {t('coding.remoteIde.reconnect')}
              </Button>
            </StateCard>
          )}
        </Overlay>
      )}
      {localUrl ? (
        <WebviewElement
          key={workspaceKey}
          ref={(node) => {
            webviewRef.current = node
          }}
          src={localUrl}
          partition="persist:webview"
          allowpopups={'true' as any}
        />
      ) : null}
    </Container>
  )
}

const Container = styled.div`
  position: relative; width: 100%; height: 100%; background: var(--color-background);
`

const CenteredState = styled.div`
  display: flex; align-items: center; justify-content: center; width: 100%; height: 100%;
`

const Overlay = styled.div`
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  background: rgba(0, 0, 0, 0.04); z-index: 2;
`

const StateCard = styled.div`
  display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 24px; border-radius: 12px;
  background: var(--color-background); border: 1px solid var(--color-border); box-shadow: var(--box-shadow);
  max-width: 420px; text-align: center;
`

const StateTitle = styled.div`
  font-size: 14px; font-weight: 600; color: var(--color-text);
`

const StateDescription = styled.div`
  font-size: 13px; color: var(--color-text-3);
`

const WebviewElement = styled('webview' as any)`
  width: 100%; height: 100%; display: inline-flex; background: var(--color-background);
`

export default RemoteIdePane
