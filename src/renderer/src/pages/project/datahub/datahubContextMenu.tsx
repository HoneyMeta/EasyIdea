/**
 * DataHub Context Menu Helpers
 * 提供右键菜单“添加到图表”/“更新图表”的共享逻辑
 */
import { db } from '@renderer/databases'
import i18n from '@renderer/i18n'
import tabsService from '@renderer/services/TabsService'
import { addTab } from '@renderer/store/tabs'
import type { DatahubCitation, DatahubItem } from '@renderer/types/easyidea'
import { message, Modal, Select } from 'antd'
import { v4 as uuid } from 'uuid'

import { buildDataHubItemPath, buildDataHubTabId } from './datahubTabs'

export interface AddToDataHubParams {
  projectId: string
  module: 'coding' | 'writing'
  filePath: string
  lineNumber?: number
  firstLineContent?: string
  selectedText?: string
  dispatch: (action: any) => void
  navigate: (path: string) => void
}

/**
 * 添加到图表 - 创建新条目并添加引用
 */
export async function addToDataHub(params: AddToDataHubParams): Promise<void> {
  const { projectId, module, filePath, lineNumber, firstLineContent, selectedText, dispatch, navigate } = params

  const citation: DatahubCitation = {
    module,
    filePath,
    lineNumber,
    firstLineContent: firstLineContent || '',
    description: selectedText ? selectedText.substring(0, 100) : ''
  }

  // Determine type based on file extension
  const ext = filePath.split('.').pop()?.toLowerCase()
  let itemType: 'chart' | 'table' | 'figure' = 'chart'
  if (ext === 'csv') {
    itemType = 'table'
  }

  // Generate name with module prefix
  const fileName = filePath.split('/').pop() || filePath.split('\\').pop() || 'unknown'
  const modulePrefix = module === 'coding' ? '编程' : '写作'
  const itemName = `${modulePrefix}-${fileName}`

  const now = new Date().toISOString()
  const newId = uuid()

  // Check for duplicate names
  const existing = await db.datahub_items.where('projectId').equals(projectId).toArray()
  let finalName = itemName
  let counter = 1
  while (existing.some((e) => e.name === finalName)) {
    finalName = `${itemName}_${counter}`
    counter++
  }

  const item: DatahubItem = {
    id: newId,
    projectId,
    type: itemType,
    name: finalName,
    description: selectedText ? selectedText.substring(0, 200) : '',
    editorType: 'drawio',
    citationsJson: JSON.stringify([citation]),
    dataFilePathsJson: ext === 'csv' ? JSON.stringify([filePath]) : '[]',
    createdAt: now,
    updatedAt: now
  }

  await db.datahub_items.add(item)

  Modal.confirm({
    title: i18n.t('datahub.contextMenu.added.title'),
    content: i18n.t('datahub.contextMenu.added.content', { name: finalName }),
    okText: i18n.t('datahub.contextMenu.goToEdit'),
    cancelText: i18n.t('datahub.contextMenu.later'),
    onOk: () => {
      const path = buildDataHubItemPath(projectId, newId, {
        editor: true,
        returnTabId: tabsService.getActiveTabId()
      })
      dispatch(addTab({ id: buildDataHubTabId(projectId, newId), path }))
      navigate(path)
    }
  })
}

/**
 * 更新图表 - 选择已有条目并更新引用
 */
export async function updateDataHub(params: AddToDataHubParams): Promise<void> {
  const { projectId, module, filePath, lineNumber, firstLineContent, selectedText, dispatch, navigate } = params

  const items = await db.datahub_items.where('projectId').equals(projectId).toArray()
  if (items.length === 0) {
    message.warning(i18n.t('datahub.contextMenu.noItemsWarning'))
    return
  }

  // Show selection modal
  let selectedItemId = ''

  return new Promise<void>((resolve) => {
    Modal.confirm({
      title: i18n.t('datahub.contextMenu.selectItemTitle'),
      content: (
        <Select
          style={{ width: '100%', marginTop: 8 }}
          placeholder={i18n.t('datahub.contextMenu.selectItemPlaceholder')}
          onChange={(val: string) => {
            selectedItemId = val
          }}
          options={items.map((i) => ({
            label: `${i.name} (${i.type})`,
            value: i.id
          }))}
        />
      ),
      okText: i18n.t('datahub.contextMenu.update'),
      cancelText: i18n.t('common.cancel'),
      onOk: async () => {
        if (!selectedItemId) {
          message.warning(i18n.t('datahub.contextMenu.selectItemWarning'))
          return
        }

        const item = await db.datahub_items.get(selectedItemId)
        if (!item) return

        const newCitation: DatahubCitation = {
          module,
          filePath,
          lineNumber,
          firstLineContent: firstLineContent || '',
          description: selectedText ? selectedText.substring(0, 100) : ''
        }

        // Merge citations
        let existingCitations: DatahubCitation[] = []
        try {
          existingCitations = JSON.parse(item.citationsJson || '[]')
        } catch {
          existingCitations = []
        }

        // Check if citation already exists (same file + module)
        const existingIdx = existingCitations.findIndex((c) => c.module === module && c.filePath === filePath)
        if (existingIdx >= 0) {
          existingCitations[existingIdx] = newCitation
        } else {
          existingCitations.push(newCitation)
        }

        // If CSV, also add to data file paths
        const ext = filePath.split('.').pop()?.toLowerCase()
        let dataFilePaths: string[] = []
        try {
          dataFilePaths = JSON.parse(item.dataFilePathsJson || '[]')
        } catch {
          dataFilePaths = []
        }
        if (ext === 'csv' && !dataFilePaths.includes(filePath)) {
          dataFilePaths.push(filePath)
        }

        await db.datahub_items.update(selectedItemId, {
          citationsJson: JSON.stringify(existingCitations),
          dataFilePathsJson: JSON.stringify(dataFilePaths),
          updatedAt: new Date().toISOString()
        })

        Modal.confirm({
          title: i18n.t('datahub.contextMenu.updated.title'),
          content: i18n.t('datahub.contextMenu.updated.content', { name: item.name }),
          okText: i18n.t('datahub.contextMenu.goToEdit'),
          cancelText: i18n.t('datahub.contextMenu.later'),
          onOk: () => {
            const path = buildDataHubItemPath(projectId, selectedItemId, {
              editor: true,
              returnTabId: tabsService.getActiveTabId()
            })
            dispatch(addTab({ id: buildDataHubTabId(projectId, selectedItemId), path }))
            navigate(path)
          }
        })

        resolve()
      },
      onCancel: () => resolve()
    })
  })
}

/**
 * Get the first line content of a file for citation reference
 */
export async function getFirstLineContent(filePath: string): Promise<string> {
  try {
    const content = await window.api.fs.readText(filePath)
    if (content) {
      const firstLine = content.split('\n')[0]?.trim()
      return firstLine?.substring(0, 100) || ''
    }
  } catch {
    // ignore
  }
  return ''
}
