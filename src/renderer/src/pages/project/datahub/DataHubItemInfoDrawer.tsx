import { Database, UploadSimple } from '@phosphor-icons/react'
import type { DatahubCitation, DatahubItem } from '@renderer/types/easyidea'
import { Button, Drawer, Input, Select, Space, Tag } from 'antd'
import type { FC } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import type { PlotlyChartManifestEntry } from './plotly/plotlyUtils'

interface DataHubItemInfoDrawerProps {
  open: boolean
  item: DatahubItem
  name: string
  itemType: DatahubItem['type']
  description: string
  citations: DatahubCitation[]
  dataFilePaths: string[]
  plotlyCharts: PlotlyChartManifestEntry[]
  previewSvgPath: string
  renderedImagePath: string
  legacySourceHtmlPath: string
  plotlyManifestPath: string
  defaultDiagramXmlPath: string
  saving?: boolean
  onClose: () => void
  onNameChange: (value: string) => void
  onTypeChange: (value: DatahubItem['type']) => void
  onDescriptionChange: (value: string) => void
  onUploadCsv: () => void
  onRemoveDataFile: (path: string) => void
  onSave: () => void
}

const DataHubItemInfoDrawer: FC<DataHubItemInfoDrawerProps> = ({
  open,
  item,
  name,
  itemType,
  description,
  citations,
  dataFilePaths,
  plotlyCharts,
  previewSvgPath,
  renderedImagePath,
  legacySourceHtmlPath,
  plotlyManifestPath,
  defaultDiagramXmlPath,
  saving,
  onClose,
  onNameChange,
  onTypeChange,
  onDescriptionChange,
  onUploadCsv,
  onRemoveDataFile,
  onSave
}) => {
  const { t } = useTranslation()

  return (
    <Drawer
      title={t('datahub.info.title')}
      open={open}
      onClose={onClose}
      width={420}
      extra={
        <Button type="primary" size="small" loading={saving} onClick={onSave}>
          {t('datahub.info.save')}
        </Button>
      }>
      <DrawerBody>
        <FieldBlock>
          <FieldLabel>{t('datahub.info.nameLabel')}</FieldLabel>
          <Input
            value={name}
            onChange={(event) => onNameChange(event.target.value)}
            placeholder={t('datahub.editor.namePlaceholder')}
          />
        </FieldBlock>

        <FieldBlock>
          <FieldLabel>{t('datahub.info.typeLabel')}</FieldLabel>
          <Select
            value={itemType}
            onChange={onTypeChange}
            style={{ width: '100%' }}
            options={[
              { label: t('datahub.typeLabel.chart'), value: 'chart' },
              { label: t('datahub.typeLabel.table'), value: 'table' },
              { label: t('datahub.typeLabel.figure'), value: 'figure' }
            ]}
          />
        </FieldBlock>

        <FieldBlock>
          <FieldLabel>{t('datahub.info.descriptionLabel')}</FieldLabel>
          <Input.TextArea
            value={description}
            onChange={(event) => onDescriptionChange(event.target.value)}
            placeholder={t('datahub.editor.descriptionPlaceholder')}
            autoSize={{ minRows: 3, maxRows: 6 }}
          />
        </FieldBlock>

        <FieldBlock>
          <FieldHeader>
            <FieldLabel>
              <Database size={14} /> {t('datahub.editor.dataAndCitations')}
            </FieldLabel>
            <Button size="small" icon={<UploadSimple size={13} />} onClick={onUploadCsv}>
              {t('datahub.editor.uploadCsv')}
            </Button>
          </FieldHeader>
          <ChipWrap>
            {dataFilePaths.length > 0 ? (
              dataFilePaths.map((path) => (
                <PathChip key={path}>
                  <code>{path}</code>
                  <Button size="small" type="text" onClick={() => onRemoveDataFile(path)}>
                    {t('datahub.editor.removeFile')}
                  </Button>
                </PathChip>
              ))
            ) : (
              <MiniInfo>{t('datahub.editor.noDataFile')}</MiniInfo>
            )}
          </ChipWrap>
          <Space size={6} wrap>
            <Tag>{t('datahub.editor.citationCount', { count: citations.length })}</Tag>
            <Tag>{t('datahub.editor.plotlyChartCount', { count: plotlyCharts.length })}</Tag>
          </Space>
        </FieldBlock>

        <FieldBlock>
          <FieldLabel>{t('datahub.info.assetPaths')}</FieldLabel>
          <MiniInfo>{t('datahub.editor.sourceXml', { path: item.diagramXmlPath || defaultDiagramXmlPath })}</MiniInfo>
          <MiniInfo>{t('datahub.editor.previewSvg', { path: previewSvgPath })}</MiniInfo>
          <MiniInfo>{t('datahub.editor.finalPng', { path: renderedImagePath })}</MiniInfo>
          {plotlyCharts.length > 0 ? (
            <MiniInfo>{t('datahub.editor.plotlyManifest', { path: plotlyManifestPath })}</MiniInfo>
          ) : null}
          {legacySourceHtmlPath ? (
            <MiniInfo>{t('datahub.editor.legacyHtml', { path: legacySourceHtmlPath })}</MiniInfo>
          ) : null}
        </FieldBlock>

        <FieldBlock>
          <FieldLabel>{t('datahub.info.timestamps')}</FieldLabel>
          <MiniInfo>{t('datahub.info.createdAt', { time: item.createdAt })}</MiniInfo>
          <MiniInfo>{t('datahub.info.updatedAt', { time: item.updatedAt })}</MiniInfo>
        </FieldBlock>
      </DrawerBody>
    </Drawer>
  )
}

const DrawerBody = styled.div`
  display: flex; flex-direction: column; gap: 18px;
`

const FieldBlock = styled.div`
  display: flex; flex-direction: column; gap: 8px;
`

const FieldHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
`

const FieldLabel = styled.div`
  display: inline-flex; align-items: center; gap: 6px; font-weight: 600; font-size: 13px;
`

const MiniInfo = styled.div`
  color: var(--color-text-3); font-size: 12px; word-break: break-word;
`

const ChipWrap = styled.div`
  display: flex; flex-direction: column; gap: 8px; max-height: 180px; overflow: auto;
`

const PathChip = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px;
  border-radius: 10px; background: var(--color-background-soft, var(--color-background));
  border: 1px solid var(--color-border);

  code { white-space: break-spaces; word-break: break-word; flex: 1; }
`

export default DataHubItemInfoDrawer
