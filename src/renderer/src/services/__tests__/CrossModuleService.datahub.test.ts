import { db } from '@renderer/databases'
import { type DataHubItemChangedEvent, EVENT_NAMES, EventEmitter } from '@renderer/services/EventService'
import type { DatahubItem, Reference, ReportItem } from '@renderer/types/easyidea'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('plotly.js-dist-min', () => ({
  default: {}
}))

import { CrossModuleService } from '../CrossModuleService'

describe('CrossModuleService datahub fields', () => {
  let items = new Map<string, DatahubItem>()
  let references = new Map<string, Reference>()
  let reports = new Map<string, ReportItem>()

  beforeEach(async () => {
    items = new Map<string, DatahubItem>()
    references = new Map<string, Reference>()
    reports = new Map<string, ReportItem>()
    vi.restoreAllMocks()
    vi.spyOn(db.datahub_items, 'add').mockImplementation((async (item) => {
      items.set(item.id, item as DatahubItem)
      return item.id as string
    }) as any)
    vi.spyOn(db.datahub_items, 'get').mockImplementation((async (id) => items.get(id as string)) as any)
    vi.spyOn(db.datahub_items, 'update').mockImplementation((async (id, changes) => {
      const current = items.get(id as string)
      if (!current) return 0
      items.set(id as string, { ...current, ...(changes as Partial<DatahubItem>) })
      return 1
    }) as any)
    vi.spyOn(db.references, 'get').mockImplementation((async (id) => references.get(id as string)) as any)
    vi.spyOn(db.report_items, 'get').mockImplementation((async (id) => reports.get(id as string)) as any)
    vi.spyOn(db.report_items, 'update').mockImplementation((async (id, changes) => {
      const current = reports.get(id as string)
      if (!current) return 0
      reports.set(id as string, { ...current, ...(changes as Partial<ReportItem>) })
      return 1
    }) as any)

    ;(window as any).api = {
      ...(window as any).api,
      fs: {
        readText: vi.fn().mockResolvedValue('<html>legacy</html>')
      },
      file: {
        getDirectoryStructureAll: vi.fn().mockResolvedValue([])
      }
    }
  })

  it('adds drawio item with new fields and returns them from getItem', async () => {
    const itemId = await CrossModuleService.datahubAddItem('project-1', {
      type: 'chart',
      name: 'Chart A',
      description: 'desc',
      editorType: 'drawio',
      diagramXmlPath: '/tmp/diagram.drawio',
      previewSvgPath: '/tmp/preview.svg',
      renderedImagePath: '/tmp/final.png',
      dataFilePathsJson: JSON.stringify(['/tmp/data.csv']),
      citationsJson: '[]'
    })

    const item = await CrossModuleService.datahubGetItem(itemId)
    expect(item).not.toBeNull()
    expect(item?.editorType).toBe('drawio')
    expect(item?.diagramXmlPath).toBe('/tmp/diagram.drawio')
    expect(item?.previewSvgPath).toBe('/tmp/preview.svg')
    expect(item?.renderedImagePath).toBe('/tmp/final.png')
    expect(item?.dataFilePaths).toEqual(['/tmp/data.csv'])
    expect(item?.resourcePaths).toMatchObject({
      renderedImagePath: '/tmp/final.png',
      preferredImagePath: '/tmp/final.png',
      previewSvgPath: '/tmp/preview.svg',
      editableSourcePath: '/tmp/diagram.drawio',
      diagramXmlPath: '/tmp/diagram.drawio',
      dataFilePaths: ['/tmp/data.csv']
    })
    expect(item?.renderedAsset).toMatchObject({
      sourceType: 'datahub',
      sourceId: itemId,
      datahubId: itemId,
      variant: 'rendered',
      absolutePath: '/tmp/final.png'
    })
    expect(item?.previewAsset).toMatchObject({
      sourceType: 'datahub',
      sourceId: itemId,
      datahubId: itemId,
      variant: 'preview',
      absolutePath: '/tmp/preview.svg'
    })
    expect(item?.editableAsset).toMatchObject({
      sourceType: 'datahub',
      sourceId: itemId,
      datahubId: itemId,
      variant: 'editable',
      absolutePath: '/tmp/diagram.drawio'
    })
    expect(item?.preferredReportAsset).toMatchObject({
      sourceType: 'datahub',
      sourceId: itemId,
      datahubId: itemId,
      variant: 'rendered',
      absolutePath: '/tmp/final.png'
    })
  })

  it('preserves legacy html compatibility and supports updating new fields', async () => {
    const itemId = await CrossModuleService.datahubAddItem('project-2', {
      type: 'figure',
      name: 'Legacy Figure',
      sourceHtmlPath: '/tmp/source.html',
      citationsJson: '[]'
    })

    await CrossModuleService.datahubUpdateItem(itemId, {
      editorType: 'drawio',
      diagramXmlPath: '/tmp/converted.drawio',
      previewSvgPath: '/tmp/converted.svg',
      renderedImagePath: '/tmp/converted.png'
    })

    const item = await CrossModuleService.datahubGetItem(itemId)
    expect(item?.sourceHtmlPath).toBe('/tmp/source.html')
    expect(item?.sourceHtml).toContain('legacy')
    expect(item?.editorType).toBe('drawio')
    expect(item?.diagramXmlPath).toBe('/tmp/converted.drawio')
    expect(item?.previewSvgPath).toBe('/tmp/converted.svg')
    expect(item?.renderedImagePath).toBe('/tmp/converted.png')
  })

  it('emits a DataHub item changed event after updates', async () => {
    const events: DataHubItemChangedEvent[] = []
    const unsubscribe = EventEmitter.on(EVENT_NAMES.DATAHUB_ITEM_CHANGED, (event) => {
      events.push(event as DataHubItemChangedEvent)
    })

    try {
      const itemId = await CrossModuleService.datahubAddItem('project-events', {
        type: 'figure',
        name: 'Event Figure',
        citationsJson: '[]'
      })

      await CrossModuleService.datahubUpdateItem(itemId, {
        renderedImagePath: '/tmp/event-final.png'
      })

      expect(events).toContainEqual(
        expect.objectContaining({
          action: 'update',
          itemId,
          projectId: 'project-events',
          updates: expect.objectContaining({
            renderedImagePath: '/tmp/event-final.png'
          })
        })
      )
    } finally {
      unsubscribe()
    }
  })

  it('returns first-class reference image assets instead of a raw directory path', async () => {
    references.set('ref-1', {
      id: 'ref-1',
      projectId: 'project-3',
      title: '含图文献',
      importance: 3,
      imagePathsJson: JSON.stringify(['C:/项目/图片/图1.png']),
      createdAt: new Date().toISOString()
    })

    const images = await CrossModuleService.referencesGetImages('ref-1')

    expect(images).toHaveLength(1)
    expect(images[0]).toMatchObject({
      name: '图1.png',
      path: 'C:/项目/图片/图1.png',
      absolutePath: 'C:/项目/图片/图1.png',
      referenceId: 'ref-1'
    })
    expect(images[0]?.renderUri).toContain('file:///C:/')
    expect(images[0]?.asset).toMatchObject({
      sourceType: 'reference',
      sourceId: 'ref-1',
      referenceId: 'ref-1',
      variant: 'original',
      absolutePath: 'C:/项目/图片/图1.png'
    })
  })

  it('returns selective report slot hints instead of treating every text box as an image slot', async () => {
    reports.set('report-1', {
      id: 'report-1',
      projectId: 'project-4',
      itemType: 'main',
      title: '测试报告',
      slidesJson: JSON.stringify({
        slides: [
          {
            id: 'slide-1',
            elements: [
              {
                id: 'title-1',
                type: 'text',
                textType: 'title',
                content: '<p>研究背景</p>',
                left: 40,
                top: 32,
                width: 480,
                height: 48
              },
              {
                id: 'figure-text-1',
                type: 'text',
                content: '<p>插入方法总流程图</p>',
                left: 120,
                top: 120,
                width: 520,
                height: 260
              },
              {
                id: 'shape-slot-1',
                type: 'shape',
                text: { content: '替换图片' },
                left: 680,
                top: 120,
                width: 220,
                height: 180
              },
              {
                id: 'image-1',
                type: 'image',
                src: '',
                left: 120,
                top: 420,
                width: 320,
                height: 180
              }
            ]
          }
        ]
      }),
      createdAt: new Date().toISOString()
    })

    const details = await CrossModuleService.reportGetSlideDetails('report-1', { pageNumbers: [1] })

    expect(details.success).toBe(true)
    expect(details.mode).toBe('slide_editor')
    const elements = details.pages?.[0]?.elements || []
    const title = elements.find((el: any) => el.id === 'title-1')
    const figureText = elements.find((el: any) => el.id === 'figure-text-1')
    const shapeSlot = elements.find((el: any) => el.id === 'shape-slot-1')
    const imageSlot = elements.find((el: any) => el.id === 'image-1')

    expect(title).toMatchObject({
      canBindAsset: false,
      recommendedAction: 'update_element',
      slotRole: 'title_slot'
    })
    expect(figureText).toMatchObject({
      canBindAsset: true,
      recommendedAction: 'bind_asset',
      slotRole: 'figure_slot'
    })
    expect(shapeSlot).toMatchObject({
      canBindAsset: true,
      recommendedAction: 'bind_asset',
      slotRole: 'figure_slot'
    })
    expect(imageSlot).toMatchObject({
      canBindAsset: true,
      recommendedAction: 'bind_asset',
      slotRole: 'figure_slot'
    })
  })

  it('parses legacy report slidesHtml into slide-editor details for tool decisions', async () => {
    reports.set('report-legacy', {
      id: 'report-legacy',
      projectId: 'project-5',
      itemType: 'main',
      title: '旧报告',
      slidesHtml: `
        <section class="slide" data-slide-id="legacy-1">
          <h1>方法总览</h1>
          <p>插入方法总流程图</p>
        </section>
      `,
      createdAt: new Date().toISOString()
    })

    const details = await CrossModuleService.reportGetSlideDetails('report-legacy', { pageNumbers: [1] })

    expect(details.success).toBe(true)
    expect(details.mode).toBe('slide_editor')
    expect(details.pages?.[0]?.elements?.length || 0).toBeGreaterThan(0)
    expect(JSON.stringify(details.pages?.[0]?.elements || [])).toContain('方法总览')
  })
})
