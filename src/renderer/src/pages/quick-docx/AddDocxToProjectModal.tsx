import { FolderOpen } from '@phosphor-icons/react'
import { db } from '@renderer/databases'
import { getDocxEditorSession } from '@renderer/pages/project/writing/writingDocxSessionStore'
import { resolveDefaultProjectBasePath } from '@renderer/pages/projects/projectPathDefaults'
import { getFileBaseName } from '@renderer/services/docxOpen/quickDocxRoute'
import { ProjectService } from '@renderer/services/ProjectService'
import { useAppSelector } from '@renderer/store'
import type { Project } from '@renderer/types/easyidea'
import { App as AntdApp, Button, Input, Modal, Radio, Select, Space } from 'antd'
import { useLiveQuery } from 'dexie-react-hooks'
import type { FC } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { addDocxToProject, AddDocxToProjectError, type AddDocxToProjectResult } from './addDocxToProject'

type TargetMode = 'existing' | 'new'

export type AddedToProject = AddDocxToProjectResult & { project: Project }

interface AddDocxToProjectModalProps {
  open: boolean
  filePath: string
  /** The editor has unsaved edits: they are saved before the file is copied. */
  dirty: boolean
  onCancel: () => void
  onAdded: (result: AddedToProject) => void
}

const AddDocxToProjectModal: FC<AddDocxToProjectModalProps> = ({ open, filePath, dirty, onCancel, onAdded }) => {
  const { t } = useTranslation()
  const { message } = AntdApp.useApp()
  const runtimeFilesPath = useAppSelector((state) => state.runtime.filesPath)
  const projects = useLiveQuery(() => db.projects.orderBy('updatedAt').reverse().toArray(), [])
  const [mode, setMode] = useState<TargetMode>('existing')
  const [projectId, setProjectId] = useState<string | undefined>()
  const [projectName, setProjectName] = useState('')
  const [location, setLocation] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!open) return
    setProjectName(getFileBaseName(filePath).replace(/\.docx$/i, ''))
    setSubmitting(false)
  }, [filePath, open])

  useEffect(() => {
    if (open && projects && projects.length === 0) setMode('new')
  }, [open, projects])

  useEffect(() => {
    if (!open || location) return
    let cancelled = false
    void (async () => {
      const filesPath = runtimeFilesPath || (await window.api.getAppInfo())?.filesPath || ''
      const basePath = await resolveDefaultProjectBasePath(filesPath, (probePath) =>
        window.api.hasWritePermission(probePath)
      )
      if (!cancelled && basePath) setLocation((current) => current || basePath)
    })().catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [location, open, runtimeFilesPath])

  const chooseLocation = async () => {
    const selected = await window.api
      .select({
        properties: ['openDirectory', 'createDirectory'],
        title: t('quickDocx.addToProject.chooseLocation'),
        defaultPath: location || undefined
      })
      .catch(() => null)
    if (typeof selected === 'string' && selected) setLocation(selected)
  }

  const describeError = (error: unknown): string => {
    if (error instanceof AddDocxToProjectError) {
      return error.reason === 'no-project-folder'
        ? t('quickDocx.addToProject.noProjectFolder')
        : t('quickDocx.addToProject.copyFailed')
    }
    return error instanceof Error && error.message ? error.message : t('quickDocx.addToProject.failed')
  }

  const handleSubmit = async () => {
    if (mode === 'existing' && !projectId) {
      message.warning(t('quickDocx.addToProject.projectRequired'))
      return
    }
    if (mode === 'new' && !projectName.trim()) {
      message.warning(t('quickDocx.addToProject.nameRequired'))
      return
    }
    if (mode === 'new' && !location.trim()) {
      message.warning(t('quickDocx.addToProject.locationRequired'))
      return
    }

    setSubmitting(true)
    try {
      if (dirty) {
        // the project gets the document as it is on screen
        const session = getDocxEditorSession(filePath)
        const saved = session ? await session.save() : false
        if (!saved) {
          message.error(session?.getLastSaveError?.() || t('quickDocx.addToProject.saveFailed'))
          return
        }
      }

      const project =
        mode === 'existing'
          ? await ProjectService.getById(projectId!)
          : await ProjectService.create({
              name: projectName.trim(),
              description: '',
              dataPath: location.trim(),
              template: 'custom',
              language: 'zh',
              targetJournal: ''
            })
      if (!project) {
        message.error(t('quickDocx.addToProject.projectRequired'))
        return
      }

      const result = await addDocxToProject(project, filePath)
      onAdded({ ...result, project })
    } catch (error) {
      message.error(describeError(error))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={open}
      title={t('quickDocx.addToProject.title')}
      okText={t('quickDocx.addToProject.confirm')}
      cancelText={t('common.cancel')}
      confirmLoading={submitting}
      maskClosable={!submitting}
      onOk={() => void handleSubmit()}
      onCancel={() => {
        if (!submitting) onCancel()
      }}
      destroyOnHidden>
      <Body>
        <Radio.Group value={mode} onChange={(event) => setMode(event.target.value as TargetMode)}>
          <Radio value="existing" disabled={!projects?.length}>
            {t('quickDocx.addToProject.existing')}
          </Radio>
          <Radio value="new">{t('quickDocx.addToProject.create')}</Radio>
        </Radio.Group>

        {mode === 'existing' ? (
          <Field>
            <Label>{t('quickDocx.addToProject.projectLabel')}</Label>
            <Select
              showSearch
              optionFilterProp="label"
              value={projectId}
              placeholder={t('quickDocx.addToProject.projectPlaceholder')}
              onChange={(value: string) => setProjectId(value)}
              options={(projects ?? []).map((project) => ({ value: project.id, label: project.name }))}
              notFoundContent={t('quickDocx.addToProject.noProjects')}
            />
          </Field>
        ) : (
          <>
            <Field>
              <Label>{t('quickDocx.addToProject.nameLabel')}</Label>
              <Input value={projectName} maxLength={80} onChange={(event) => setProjectName(event.target.value)} />
            </Field>
            <Field>
              <Label>{t('quickDocx.addToProject.locationLabel')}</Label>
              <Space.Compact style={{ width: '100%' }}>
                <Input value={location} onChange={(event) => setLocation(event.target.value)} />
                <Button icon={<FolderOpen size={14} />} onClick={() => void chooseLocation()}>
                  {t('quickDocx.addToProject.chooseLocation')}
                </Button>
              </Space.Compact>
            </Field>
          </>
        )}

        <Note>{t('quickDocx.addToProject.copyNote')}</Note>
        {dirty ? <Note>{t('quickDocx.addToProject.saveNote')}</Note> : null}
      </Body>
    </Modal>
  )
}

const Body = styled.div`
  display: flex; flex-direction: column; gap: 14px; padding-top: 4px;
`

const Field = styled.div`
  display: flex; flex-direction: column; gap: 6px;
`

const Label = styled.div`
  font-size: 13px; color: var(--color-text-2);
`

const Note = styled.div`
  font-size: 12px; line-height: 1.6; color: var(--color-text-3);
`

export default AddDocxToProjectModal
