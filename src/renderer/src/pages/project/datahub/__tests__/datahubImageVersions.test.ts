import type { DatahubItem } from '@renderer/types/easyidea'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  captureDatahubImageVersionFields,
  isDatahubCanvasStale,
  parseDatahubImageVersions
} from '../datahubImageVersions'

function buildItem(overrides: Partial<DatahubItem> = {}): DatahubItem {
  return {
    id: 'item-1',
    projectId: 'project-1',
    type: 'chart',
    name: 'Chart',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  }
}

describe('datahubImageVersions', () => {
  beforeEach(() => {
    ;(window as any).api = {
      ...(window as any).api,
      file: { mkdir: vi.fn().mockResolvedValue(undefined) },
      copy: vi.fn().mockResolvedValue({ success: true })
    }
  })

  it('parses invalid or empty json as empty list', () => {
    expect(parseDatahubImageVersions(undefined)).toEqual([])
    expect(parseDatahubImageVersions('not-json')).toEqual([])
    expect(parseDatahubImageVersions('{"a":1}')).toEqual([])
  })

  it('appends a version for a new immutable image path and clears stale manual replacement', async () => {
    const item = buildItem({
      renderedImagePath: 'D:/proj/datahub/item-1/image-generations/v1/final.png',
      userReplacedImagePath: 'D:/proj/datahub/item-1/uploads/old.png',
      imageVersionsJson: JSON.stringify([
        {
          id: 'ver_a',
          source: 'ai_generate',
          imagePath: 'D:/proj/datahub/item-1/image-generations/v1/final.png',
          createdAt: '2026-01-01T00:00:00.000Z'
        }
      ]),
      currentVersionId: 'ver_a'
    })

    const fields = await captureDatahubImageVersionFields(
      item,
      { renderedImagePath: 'D:/proj/datahub/item-1/image-generations/v2/final.png' },
      { versionSource: 'ai_edit' }
    )

    expect(fields).not.toBeNull()
    const versions = parseDatahubImageVersions(fields!.imageVersionsJson)
    expect(versions).toHaveLength(2)
    expect(versions[1].source).toBe('ai_edit')
    expect(fields!.currentVersionId).toBe(versions[1].id)
    expect(fields!.userReplacedImagePath).toBe('')
  })

  it('moves the pointer instead of appending when re-committing a known immutable path (rollback)', async () => {
    const versionsJson = JSON.stringify([
      {
        id: 'ver_a',
        source: 'ai_generate',
        imagePath: 'D:/proj/datahub/item-1/image-generations/v1/final.png',
        createdAt: '2026-01-01T00:00:00.000Z'
      },
      {
        id: 'ver_b',
        source: 'ai_edit',
        imagePath: 'D:/proj/datahub/item-1/image-generations/v2/final.png',
        createdAt: '2026-01-02T00:00:00.000Z'
      }
    ])
    const item = buildItem({ imageVersionsJson: versionsJson, currentVersionId: 'ver_b' })

    const fields = await captureDatahubImageVersionFields(item, {
      userReplacedImagePath: 'D:\\proj\\datahub\\item-1\\image-generations\\v1\\final.png'
    })

    expect(fields).toEqual({ currentVersionId: 'ver_a' })
  })

  it('snapshots mutable shared paths (final.png) into the versions dir and records a baseline', async () => {
    const item = buildItem({ renderedImagePath: 'D:/proj/datahub/item-1/old-final.png' })

    const fields = await captureDatahubImageVersionFields(
      item,
      { renderedImagePath: 'D:/proj/datahub/item-1/final.png' },
      { versionSource: 'canvas_render' }
    )

    const versions = parseDatahubImageVersions(fields!.imageVersionsJson)
    expect(versions).toHaveLength(2)
    expect(versions[0].source).toBe('existing')
    expect(versions[0].imagePath).toMatch(/datahub\/item-1\/versions\/ver_/)
    expect(versions[1].source).toBe('canvas_render')
    expect(versions[1].imagePath).toMatch(/datahub\/item-1\/versions\/ver_/)
    expect(fields!.currentVersionId).toBe(versions[1].id)
    expect(fields!.canvasSyncedVersionId).toBe(versions[1].id)
    expect((window as any).api.copy).toHaveBeenCalledTimes(2)
  })

  it('captures a new version when a writer overwrites an existing immutable path with explicit source', async () => {
    // 回归：自动渲染沿用了指向 image-generations 的旧主图路径并覆写文件；
    // 显式 versionSource 时必须按新版本捕获并对齐画布同步版本，不能误判为回滚。
    const item = buildItem({
      renderedImagePath: 'D:/proj/datahub/item-1/image-generations/vE/final.png',
      imageVersionsJson: JSON.stringify([
        {
          id: 'ver_e',
          source: 'ai_edit',
          imagePath: 'D:/proj/datahub/item-1/image-generations/vE/final.png',
          createdAt: '2026-01-02T00:00:00.000Z'
        }
      ]),
      currentVersionId: 'ver_e'
    })

    const fields = await captureDatahubImageVersionFields(
      item,
      { renderedImagePath: 'D:/proj/datahub/item-1/image-generations/vE/final.png' },
      { versionSource: 'canvas_render' }
    )

    const versions = parseDatahubImageVersions(fields!.imageVersionsJson)
    expect(versions).toHaveLength(2)
    expect(versions[1].source).toBe('canvas_render')
    // 覆写过的文件必须快照到 versions 目录，不能与旧版本共享同一路径
    expect(versions[1].imagePath).toMatch(/datahub\/item-1\/versions\/ver_/)
    expect(fields!.currentVersionId).toBe(versions[1].id)
    expect(fields!.canvasSyncedVersionId).toBe(versions[1].id)
  })

  it('snapshots the canvas diagram alongside the image version when the item has one', async () => {
    const item = buildItem({ diagramXmlPath: 'D:/proj/datahub/item-1/diagram.drawio' })

    const fields = await captureDatahubImageVersionFields(
      item,
      { renderedImagePath: 'D:/proj/datahub/item-1/image-generations/v1/final.png' },
      { versionSource: 'ai_generate' }
    )

    const versions = parseDatahubImageVersions(fields!.imageVersionsJson)
    expect(versions).toHaveLength(1)
    expect(versions[0].diagramXmlPath).toMatch(/datahub\/item-1\/versions\/ver_.*\.drawio$/)
  })

  it('omits the canvas snapshot when the item has no diagram or the copy fails', async () => {
    const noCanvas = await captureDatahubImageVersionFields(buildItem(), {
      renderedImagePath: 'D:/proj/datahub/item-1/image-generations/v1/final.png'
    })
    expect(parseDatahubImageVersions(noCanvas!.imageVersionsJson)[0].diagramXmlPath).toBeUndefined()
    ;(window as any).api.copy = vi.fn().mockResolvedValue({ success: false, error: 'denied' })
    const copyFailed = await captureDatahubImageVersionFields(
      buildItem({ diagramXmlPath: 'D:/proj/datahub/item-1/diagram.drawio' }),
      { renderedImagePath: 'D:/proj/datahub/item-1/image-generations/v1/final.png' }
    )
    expect(parseDatahubImageVersions(copyFailed!.imageVersionsJson)[0].diagramXmlPath).toBeUndefined()
  })

  it('returns null when no image field changes', async () => {
    const fields = await captureDatahubImageVersionFields(buildItem(), { name: 'renamed' } as any)
    expect(fields).toBeNull()
  })

  it('keeps original path when snapshot copy fails', async () => {
    ;(window as any).api.copy = vi.fn().mockResolvedValue({ success: false, error: 'denied' })
    const item = buildItem()

    const fields = await captureDatahubImageVersionFields(item, {
      renderedImagePath: 'D:/proj/datahub/item-1/final.png'
    })

    const versions = parseDatahubImageVersions(fields!.imageVersionsJson)
    expect(versions).toHaveLength(1)
    expect(versions[0].imagePath).toBe('D:/proj/datahub/item-1/final.png')
  })

  it('reports canvas staleness only when a current version exists and differs from the synced one', () => {
    expect(isDatahubCanvasStale(buildItem())).toBe(false)
    expect(isDatahubCanvasStale(buildItem({ currentVersionId: 'ver_a' }))).toBe(true)
    expect(isDatahubCanvasStale(buildItem({ currentVersionId: 'ver_a', canvasSyncedVersionId: 'ver_a' }))).toBe(false)
    expect(isDatahubCanvasStale(buildItem({ currentVersionId: 'ver_b', canvasSyncedVersionId: 'ver_a' }))).toBe(true)
  })
})
