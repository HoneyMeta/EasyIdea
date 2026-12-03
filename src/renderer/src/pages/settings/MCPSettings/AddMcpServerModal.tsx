import { loggerService } from '@logger'
import { UploadSimple } from '@phosphor-icons/react'
import { nanoid } from '@reduxjs/toolkit'
import CodeEditor from '@renderer/components/CodeEditor'
import { useTimer } from '@renderer/hooks/useTimer'
import { useAppDispatch } from '@renderer/store'
import { setMCPServerActive } from '@renderer/store/mcp'
import type { MCPServer } from '@renderer/types'
import type { UploadFile } from 'antd'
import { Button, Form, Modal, Upload } from 'antd'
import type { FC } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { notice } from './feedback'
import { type DxtManifest, dxtServer, readOneServer } from './serverJson'

const log = loggerService.withContext('AddMcpServerModal')

export type ImportMethod = 'json' | 'dxt'

/** Shown greyed out in the empty editor: one example per transport. */
const PLACEHOLDER = `// Example JSON (stdio):
// {
//   "mcpServers": {
//     "stdio-server-example": {
//       "command": "npx",
//       "args": ["-y", "mcp-server-example"]
//     }
//   }
// }

// Example JSON (sse):
// {
//   "mcpServers": {
//     "sse-server-example": {
//       "type": "sse",
//       "url": "http://localhost:3000"
//     }
//   }
// }

// Example JSON (streamableHttp):
// {
//   "mcpServers": {
//     "streamable-http-example": {
//       "type": "streamableHttp",
//       "url": "http://localhost:3001",
//       "headers": {
//         "Content-Type": "application/json",
//         "Authorization": "Bearer your-token"
//       }
//     }
//   }
// }
`

const DIALOG = { centered: true, destroyOnHidden: true, width: 600, transitionName: 'animation-move-down' }
const EDITOR_OPTIONS = { lint: true, lineNumbers: true, foldGutter: true, highlightActiveLine: true, keymap: true }

interface Props {
  open: boolean
  method?: ImportMethod
  /** Servers already there; an import may not reuse one of their names. */
  known: MCPServer[]
  onAdded: (server: MCPServer) => void
  onClose: () => void
}

/** Adds one server from pasted JSON or from a .dxt package; new servers are probed in the background. */
const AddMcpServerModal: FC<Props> = ({ open, method: initialMethod = 'json', known, onAdded, onClose }) => {
  const { t } = useTranslation()
  const send = useAppDispatch()
  const timers = useTimer()
  const [form] = Form.useForm<{ serverConfig: string }>()
  const [method, setMethod] = useState(initialMethod)
  const [dxt, setDxt] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => setMethod(initialMethod), [initialMethod])

  const taken = (name?: string) => known.some((server) => server.name === name)

  /** Starts the new server once; it becomes active if it answers. */
  const probe = (server: MCPServer, onFailure: (error: unknown) => void) =>
    window.api.mcp
      .checkMcpConnectivity(server)
      .then((answered) => {
        log.debug(`Connectivity check for ${server.name}: ${answered}`)
        send(setMCPServerActive({ id: server.id, isActive: answered }))
      })
      .catch(onFailure)

  function close() {
    form.resetFields()
    setDxt(null)
    onClose()
  }

  const fromJson = async () => {
    let text: string
    try {
      text = (await form.validateFields()).serverConfig
    } catch {
      return // the form already shows what is missing
    }
    const reject = (message: string) => form.setFields([{ name: 'serverConfig', errors: [message] }])
    const read = readOneServer(text, {
      invalid: t('settings.mcp.addServer.importFrom.invalid'),
      several: t('settings.mcp.addServer.importFrom.error.multipleServers')
    })
    const problem =
      'error' in read
        ? read.error
        : taken(read.server.name) && t('settings.mcp.addServer.importFrom.nameExists', { name: read.server.name })
    if (problem || 'error' in read) {
      reject(problem || '')
      return
    }
    const entry = read.server

    const at = Date.now()
    const added = {
      id: nanoid(),
      ...entry,
      name: entry.name || t('settings.mcp.newServer'),
      baseUrl: entry.baseUrl ?? entry.url ?? '',
      isActive: false,
      isTrusted: true,
      installSource: 'manual' as const,
      installedAt: at,
      trustedAt: at
    } as MCPServer
    onAdded(added)
    close()
    void probe(added, (error) => {
      log.error(`Connectivity check failed for ${added.name}:`, error as Error)
      window.toast.error(added.name + t('settings.mcp.addServer.importFrom.connectionFailed'))
    })
  }

  const fromPackage = async () => {
    if (!dxt) {
      notice.failed('settings.mcp.addServer.importFrom.noDxtFile')
      return
    }
    try {
      const at = Date.now()
      const unpacked = await window.api.mcp.uploadDxt(dxt)
      if (!unpacked.success) {
        window.toast.error(unpacked.error || t('settings.mcp.addServer.importFrom.dxtProcessFailed'))
        return
      }
      const manifest = unpacked.data.manifest as DxtManifest
      if (taken(manifest.name)) {
        notice.failed('settings.mcp.addServer.importFrom.nameExists', { name: manifest.name })
        return
      }
      const added = dxtServer(manifest, unpacked.data.extractDir, nanoid(), at)
      onAdded(added)
      close()
      // checked a moment later, once the store holds it; packages that still need setup may fail quietly
      const quietly = (error: unknown) => log.warn(`DXT server ${added.name} did not answer the check`, error as Error)
      timers.setTimeoutTimer('probe-dxt', () => void probe(added, quietly), 1000)
    } catch (error) {
      log.error('Could not install the DXT package', error as Error)
      notice.failed('settings.mcp.addServer.importFrom.dxtProcessFailed')
    }
  }

  const confirm = async () => {
    setBusy(true)
    try {
      await (method === 'dxt' ? fromPackage() : fromJson())
    } finally {
      setBusy(false)
    }
  }

  const cancel = () => {
    setMethod(initialMethod)
    close()
  }
  /** The package stays here; the main process unpacks it on OK. */
  const keepFile = (file: File) => {
    setDxt(file)
    return false
  }
  const dxtText = {
    label: t('settings.mcp.addServer.importFrom.dxtFile'),
    help: t('settings.mcp.addServer.importFrom.dxtHelp')
  }
  const chosen: UploadFile[] = dxt ? [{ uid: '-1', name: dxt.name, status: 'done' }] : []
  const title =
    method === 'dxt' ? t('settings.mcp.addServer.importFrom.dxt') : t('settings.mcp.addServer.importFrom.json')
  const required = [{ required: true, message: t('settings.mcp.addServer.importFrom.placeholder') }]

  return (
    <Modal {...DIALOG} title={title} open={open} confirmLoading={busy} onOk={confirm} onCancel={cancel}>
      <Form name="add_mcp_server_form" layout="vertical" form={form}>
        {method === 'json' ? (
          <Form.Item name="serverConfig" rules={required} label={t('settings.mcp.addServer.importFrom.tooltip')}>
            <CodeEditor
              wrapped
              language="json"
              height="60vh"
              expanded={false}
              placeholder={PLACEHOLDER}
              options={EDITOR_OPTIONS}
              // read only while open: the Form is not mounted when closed, and antd warns about the unused form
              value={open ? form.getFieldValue('serverConfig') : undefined}
              onChange={(text) => form.setFieldsValue({ serverConfig: text })}
            />
          </Form.Item>
        ) : (
          <Form.Item label={dxtText.label} help={dxtText.help}>
            <Upload accept=".dxt" maxCount={1} fileList={chosen} onRemove={() => setDxt(null)} beforeUpload={keepFile}>
              <Button icon={<UploadSimple />}>{t('settings.mcp.addServer.importFrom.selectDxtFile')}</Button>
            </Upload>
          </Form.Item>
        )}
      </Form>
    </Modal>
  )
}

export default AddMcpServerModal
