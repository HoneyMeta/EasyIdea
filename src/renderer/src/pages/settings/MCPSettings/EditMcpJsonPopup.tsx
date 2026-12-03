import CodeEditor from '@renderer/components/CodeEditor'
import { TopView } from '@renderer/components/TopView'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import { setMCPServers } from '@renderer/store/mcp'
import { formatErrorMessage } from '@renderer/utils/error'
import { Modal, Typography } from 'antd'
import type { FC } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { notice } from './feedback'
import { readServerList, writeServerList } from './serverJson'

const TOPVIEW_ID = 'EditMcpJsonPopup'
const EDITOR_OPTIONS = { lint: true, lineNumbers: true, foldGutter: true, highlightActiveLine: true, keymap: true }
const DIALOG = { width: 800, centered: true, maskClosable: false, transitionName: 'animation-move-down' } as const

/**
 * The user's own MCP servers as one JSON document. Saving replaces the whole list; empty text
 * clears it (and leaves the dialog open).
 */
const JsonEditorDialog: FC<{ onDone: () => void }> = ({ onDone }) => {
  const { t } = useTranslation()
  const send = useAppDispatch()
  const stored = useAppSelector((state) => state.mcp.servers)
  const [visible, setVisible] = useState(true)
  const [text, setText] = useState('')
  const [problem, setProblem] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    try {
      setText(writeServerList(stored))
      setProblem('')
    } catch {
      setProblem(t('settings.mcp.jsonFormatError'))
    }
  }, [stored, t])

  const save = () => {
    setSaving(true)
    try {
      const cleared = text.trim() === ''
      send(setMCPServers(cleared ? [] : readServerList(text, t('settings.mcp.addServer.importFrom.invalid'))))
      notice.done('settings.mcp.jsonSaveSuccess')
      setProblem('')
      if (!cleared) setVisible(false)
    } catch (failure) {
      setProblem(formatErrorMessage(failure) || t('settings.mcp.jsonSaveError'))
      notice.failed('settings.mcp.jsonSaveError')
    } finally {
      setSaving(false)
    }
  }

  EditMcpJsonPopup.hide = () => setVisible(false)
  const hint = t('settings.mcp.jsonModeHint')

  return (
    <Modal
      {...DIALOG}
      title={t('settings.mcp.editJson')}
      open={visible}
      loading={saving}
      onOk={save}
      onCancel={() => setVisible(false)}
      afterClose={onDone}>
      <div className="mb-4 flex justify-between">
        <Typography.Text type="danger" style={{ width: '100%' }}>
          {problem ? <pre>{problem}</pre> : ''}
        </Typography.Text>
      </div>
      <CodeEditor
        wrapped
        value={text}
        language="json"
        height="60vh"
        expanded={false}
        options={EDITOR_OPTIONS}
        onChange={setText}
      />
      <Typography.Text type="secondary">{hint}</Typography.Text>
    </Modal>
  )
}

export default class EditMcpJsonPopup {
  static topviewId = 0
  static hide() {
    TopView.hide(TOPVIEW_ID)
  }
  static show() {
    return new Promise<unknown>((resolve) => {
      const done = () => {
        resolve({})
        TopView.hide(TOPVIEW_ID)
      }
      TopView.show(<JsonEditorDialog onDone={done} />, TOPVIEW_ID)
    })
  }
}
