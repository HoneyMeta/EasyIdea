import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createClient, type InArgs } from '@libsql/client'
import { loggerService } from '@logger'
import type {
  ZoteroLocalImportAttachment,
  ZoteroLocalImportCreator,
  ZoteroLocalImportItem,
  ZoteroReadLocalLibraryResult
} from '@shared/zotero'

const logger = loggerService.withContext('ZoteroLocalService')

interface ZoteroApiItem {
  key?: string
  data?: Record<string, unknown>
}

interface ZoteroSqlRow {
  [key: string]: unknown
}

function normalizeString(value: unknown): string {
  return String(value ?? '').trim()
}

function getHomeDir(): string {
  return os.homedir()
}

function getDefaultZoteroDataDir(): string {
  return path.join(getHomeDir(), 'Zotero')
}

function getZoteroSqlitePath(): string {
  return path.join(getDefaultZoteroDataDir(), 'zotero.sqlite')
}

function parseZoteroDateYear(value: unknown): string {
  const match = normalizeString(value).match(
    /\b(15\d{2}|16\d{2}|17\d{2}|18\d{2}|19\d{2}|20\d{2}|21\d{2}|22\d{2}|23\d{2}|24\d{2}|25\d{2}|26\d{2})\b/
  )
  return match?.[1] || ''
}

function normalizeApiAttachmentPath(value: unknown, attachmentKey?: string): string {
  const text = normalizeString(value)
  if (!text) return ''
  if (text.startsWith('storage:') && attachmentKey) {
    const filename = text.slice('storage:'.length)
    return path.join(getDefaultZoteroDataDir(), 'storage', attachmentKey, filename)
  }
  if (/^file:\/\//i.test(text)) {
    try {
      return decodeURIComponent(new URL(text).pathname).replace(/^\/([a-z]:[\\/])/i, '$1')
    } catch {
      return text.replace(/^file:\/\//i, '').replace(/^\/([a-z]:[\\/])/i, '$1')
    }
  }
  return text
}

function normalizeCreators(value: unknown): ZoteroLocalImportCreator[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value
    .filter((creator) => creator && typeof creator === 'object')
    .map((creator) => {
      const record = creator as Record<string, unknown>
      return {
        firstName: normalizeString(record.firstName || record.given),
        lastName: normalizeString(record.lastName || record.family),
        name: normalizeString(record.name || record.literal),
        creatorType: normalizeString(record.creatorType)
      }
    })
    .filter((creator) => creator.firstName || creator.lastName || creator.name)
}

function apiDataToLocalItem(item: ZoteroApiItem): ZoteroLocalImportItem {
  const data = item.data || {}
  const attachments = Array.isArray(data.attachments)
    ? (data.attachments as unknown[])
        .filter((attachment) => attachment && typeof attachment === 'object')
        .map((attachment) => {
          const record = attachment as Record<string, unknown>
          return {
            key: normalizeString(record.key),
            title: normalizeString(record.title),
            path: normalizeApiAttachmentPath(record.path || record.localPath || record.url),
            url: normalizeString(record.url),
            contentType: normalizeString(record.contentType)
          }
        })
        .filter((attachment) => attachment.path || attachment.url)
    : []

  return {
    id: normalizeString(item.key || data.key),
    key: normalizeString(item.key || data.key),
    itemType: normalizeString(data.itemType),
    title: normalizeString(data.title),
    abstractNote: normalizeString(data.abstractNote || data.abstract),
    date: normalizeString(data.date || data.year || parseZoteroDateYear(data.date)),
    DOI: normalizeString(data.DOI || data.doi),
    url: normalizeString(data.url || data.URL),
    publicationTitle: normalizeString(data.publicationTitle || data.journal || data['container-title']),
    creators: normalizeCreators(data.creators),
    attachments
  }
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: {
      'Zotero-API-Version': '3'
    },
    signal: AbortSignal.timeout(2500)
  })

  if (!response.ok) {
    throw new Error(`${response.status} ${await response.text().catch(() => response.statusText)}`)
  }

  return (await response.json()) as T
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: {
      'Zotero-API-Version': '3'
    },
    signal: AbortSignal.timeout(2500)
  })

  if (!response.ok) {
    throw new Error(`${response.status} ${await response.text().catch(() => response.statusText)}`)
  }

  return await response.text()
}

async function tryReadViaLocalApi(): Promise<ZoteroReadLocalLibraryResult | null> {
  const topItems = await fetchJson<ZoteroApiItem[]>(
    'http://127.0.0.1:23119/api/users/0/items/top?format=json&include=data&limit=100'
  )
  const regularItems = topItems.filter((item) => {
    const type = normalizeString(item.data?.itemType)
    return type && type !== 'attachment' && type !== 'note' && type !== 'annotation'
  })

  const items: ZoteroLocalImportItem[] = []
  for (const item of regularItems) {
    const key = normalizeString(item.key || item.data?.key)
    let attachments: ZoteroLocalImportAttachment[] = []
    if (key) {
      try {
        const children = await fetchJson<ZoteroApiItem[]>(
          `http://127.0.0.1:23119/api/users/0/items/${encodeURIComponent(key)}/children?format=json&include=data&limit=100`
        )
        for (const child of children.filter((child) => normalizeString(child.data?.itemType) === 'attachment')) {
          const data = child.data || {}
          const childKey = normalizeString(child.key || data.key)
          let fileUrl = normalizeString(data.path || data.localPath)
          if (!fileUrl && childKey) {
            fileUrl = await fetchText(
              `http://127.0.0.1:23119/api/users/0/items/${encodeURIComponent(childKey)}/file/view/url`
            ).catch(() => '')
          }
          attachments.push({
            key: childKey,
            title: normalizeString(data.title),
            path: normalizeApiAttachmentPath(fileUrl, childKey),
            url: normalizeString(data.url),
            contentType: normalizeString(data.contentType)
          })
        }
        attachments = attachments.filter((attachment) => attachment.path || attachment.url)
      } catch (error) {
        logger.warn('Failed to read Zotero item children through local API', {
          key,
          error: error instanceof Error ? error.message : String(error)
        })
      }
    }
    const localItem = { ...apiDataToLocalItem(item), attachments }
    if (localItem.title) {
      items.push(localItem)
    }
  }

  return {
    success: true,
    items,
    source: 'local_api',
    dataDir: getDefaultZoteroDataDir()
  }
}

async function queryRows(client: ReturnType<typeof createClient>, sql: string, args?: InArgs): Promise<ZoteroSqlRow[]> {
  const result = await client.execute(args ? { sql, args } : sql)
  return result.rows as ZoteroSqlRow[]
}

function rowNumber(row: ZoteroSqlRow, key: string): number {
  const value = Number(row[key])
  return Number.isFinite(value) ? value : 0
}

function rowString(row: ZoteroSqlRow, key: string): string {
  return normalizeString(row[key])
}

function resolveZoteroAttachmentPath(zoteroDataDir: string, itemKey: string, attachmentPath: string): string {
  const value = normalizeString(attachmentPath)
  if (!value) return ''

  if (value.startsWith('storage:')) {
    const filename = value.slice('storage:'.length)
    return path.join(zoteroDataDir, 'storage', itemKey, filename)
  }

  if (/^file:\/\//i.test(value)) {
    try {
      return decodeURIComponent(new URL(value).pathname).replace(/^\/([a-z]:[\\/])/i, '$1')
    } catch {
      return value.replace(/^file:\/\//i, '').replace(/^\/([a-z]:[\\/])/i, '$1')
    }
  }

  if (path.isAbsolute(value)) {
    return value
  }

  return path.join(zoteroDataDir, value)
}

async function copyZoteroDatabaseSnapshot(sourcePath: string): Promise<{ dir: string; dbPath: string }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'easyidea-zotero-'))
  const dbPath = path.join(dir, 'zotero.sqlite')
  fs.copyFileSync(sourcePath, dbPath)
  for (const suffix of ['-wal', '-shm']) {
    const sidecarSource = `${sourcePath}${suffix}`
    if (fs.existsSync(sidecarSource)) {
      fs.copyFileSync(sidecarSource, `${dbPath}${suffix}`)
    }
  }
  return { dir, dbPath }
}

function cleanupZoteroDatabaseSnapshot(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  } catch (error) {
    logger.warn('Failed to remove Zotero database snapshot temp directory', {
      dir,
      error: error instanceof Error ? error.message : String(error)
    })
  }
}

async function tryReadViaSqliteSnapshot(): Promise<ZoteroReadLocalLibraryResult | null> {
  const zoteroDataDir = getDefaultZoteroDataDir()
  const sqlitePath = getZoteroSqlitePath()
  if (!fs.existsSync(sqlitePath)) {
    throw new Error('未找到 Zotero 数据库。')
  }

  const snapshot = await copyZoteroDatabaseSnapshot(sqlitePath)
  const client = createClient({
    url: `file:${snapshot.dbPath.replace(/\\/g, '/')}`,
    intMode: 'number'
  })

  try {
    const itemRows = await queryRows(
      client,
      `
        SELECT i.itemID, i.key, it.typeName
        FROM items i
        JOIN itemTypes it ON it.itemTypeID = i.itemTypeID
        LEFT JOIN deletedItems di ON di.itemID = i.itemID
        WHERE i.libraryID = 1
          AND di.itemID IS NULL
          AND it.typeName NOT IN ('attachment', 'note', 'annotation')
        ORDER BY i.dateAdded DESC, i.itemID DESC
        LIMIT 300
      `
    )

    const itemIds = itemRows.map((row) => rowNumber(row, 'itemID')).filter(Boolean)
    if (itemIds.length === 0) {
      return {
        success: true,
        items: [],
        source: 'sqlite_snapshot',
        dataDir: zoteroDataDir,
        sourcePath: sqlitePath
      }
    }

    const fieldRows = await queryRows(client, 'SELECT fieldID, fieldName FROM fieldsCombined')
    const fieldNames = new Map<number, string>()
    for (const row of fieldRows) {
      fieldNames.set(rowNumber(row, 'fieldID'), rowString(row, 'fieldName'))
    }

    const dataRows = await queryRows(
      client,
      `
        SELECT itemData.itemID, itemData.fieldID, itemDataValues.value
        FROM itemData
        JOIN itemDataValues ON itemDataValues.valueID = itemData.valueID
        WHERE itemData.itemID IN (${itemIds.map(() => '?').join(',')})
      `,
      itemIds
    )
    const fieldsByItem = new Map<number, Record<string, string>>()
    for (const row of dataRows) {
      const itemID = rowNumber(row, 'itemID')
      const fieldName = fieldNames.get(rowNumber(row, 'fieldID')) || ''
      if (!itemID || !fieldName) continue
      const fields = fieldsByItem.get(itemID) || {}
      fields[fieldName] = rowString(row, 'value')
      fieldsByItem.set(itemID, fields)
    }

    const creatorRows = await queryRows(
      client,
      `
        SELECT itemCreators.itemID, creators.firstName, creators.lastName, creators.fieldMode, creatorTypes.creatorType
        FROM itemCreators
        JOIN creators ON creators.creatorID = itemCreators.creatorID
        JOIN creatorTypes ON creatorTypes.creatorTypeID = itemCreators.creatorTypeID
        WHERE itemCreators.itemID IN (${itemIds.map(() => '?').join(',')})
        ORDER BY itemCreators.itemID, itemCreators.orderIndex
      `,
      itemIds
    )
    const creatorsByItem = new Map<number, ZoteroLocalImportCreator[]>()
    for (const row of creatorRows) {
      const itemID = rowNumber(row, 'itemID')
      if (!itemID) continue
      const creator = {
        firstName: rowString(row, 'firstName'),
        lastName: rowString(row, 'lastName'),
        name: rowNumber(row, 'fieldMode') === 1 ? rowString(row, 'lastName') : '',
        creatorType: rowString(row, 'creatorType')
      }
      creatorsByItem.set(itemID, [...(creatorsByItem.get(itemID) || []), creator])
    }

    const attachmentRows = await queryRows(
      client,
      `
        SELECT
          parent.itemID AS parentItemID,
          attachmentItems.key AS attachmentKey,
          attachments.path AS attachmentPath,
          attachments.contentType AS contentType,
          titleValues.value AS title,
          urlValues.value AS url
        FROM itemAttachments attachments
        JOIN items attachmentItems ON attachmentItems.itemID = attachments.itemID
        JOIN items parent ON parent.itemID = attachments.parentItemID
        LEFT JOIN fieldsCombined titleFields ON titleFields.fieldName = 'title'
        LEFT JOIN itemData titleData ON titleData.itemID = attachments.itemID AND titleData.fieldID = titleFields.fieldID
        LEFT JOIN itemDataValues titleValues ON titleValues.valueID = titleData.valueID
        LEFT JOIN fieldsCombined urlFields ON urlFields.fieldName = 'url'
        LEFT JOIN itemData urlData ON urlData.itemID = attachments.itemID AND urlData.fieldID = urlFields.fieldID
        LEFT JOIN itemDataValues urlValues ON urlValues.valueID = urlData.valueID
        WHERE attachments.parentItemID IN (${itemIds.map(() => '?').join(',')})
          AND (attachments.contentType = 'application/pdf' OR attachments.path LIKE '%.pdf%' OR titleValues.value LIKE '%.pdf%')
      `,
      itemIds
    )
    const attachmentsByItem = new Map<number, ZoteroLocalImportAttachment[]>()
    for (const row of attachmentRows) {
      const parentItemID = rowNumber(row, 'parentItemID')
      const key = rowString(row, 'attachmentKey')
      if (!parentItemID || !key) continue
      const attachmentPath = resolveZoteroAttachmentPath(zoteroDataDir, key, rowString(row, 'attachmentPath'))
      const attachment: ZoteroLocalImportAttachment = {
        key,
        title: rowString(row, 'title'),
        path: attachmentPath,
        url: rowString(row, 'url'),
        contentType: rowString(row, 'contentType')
      }
      attachmentsByItem.set(parentItemID, [...(attachmentsByItem.get(parentItemID) || []), attachment])
    }

    const items: ZoteroLocalImportItem[] = itemRows
      .map((row) => {
        const itemID = rowNumber(row, 'itemID')
        const fields = fieldsByItem.get(itemID) || {}
        return {
          id: rowString(row, 'key'),
          key: rowString(row, 'key'),
          itemType: rowString(row, 'typeName'),
          title: fields.title || '',
          abstractNote: fields.abstractNote || '',
          date: fields.date || parseZoteroDateYear(fields.date),
          DOI: fields.DOI || '',
          url: fields.url || '',
          publicationTitle: fields.publicationTitle || fields.proceedingsTitle || fields.bookTitle || '',
          journal: fields.journal || '',
          creators: creatorsByItem.get(itemID) || [],
          attachments: attachmentsByItem.get(itemID) || []
        }
      })
      .filter((item) => item.title)

    return {
      success: true,
      items,
      source: 'sqlite_snapshot',
      dataDir: zoteroDataDir,
      sourcePath: sqlitePath
    }
  } finally {
    client.close()
    cleanupZoteroDatabaseSnapshot(snapshot.dir)
  }
}

class ZoteroLocalService {
  async readLocalLibrary(): Promise<ZoteroReadLocalLibraryResult> {
    const warnings: string[] = []

    try {
      const result = await tryReadViaLocalApi()
      if (result) {
        return result
      }
    } catch (error) {
      warnings.push(`Zotero Local API 不可用：${error instanceof Error ? error.message : String(error)}`)
    }

    try {
      const result = await tryReadViaSqliteSnapshot()
      if (result) {
        return {
          ...result,
          warnings
        }
      }
    } catch (error) {
      warnings.push(`Zotero 数据库快照读取失败：${error instanceof Error ? error.message : String(error)}`)
    }

    return {
      success: false,
      items: [],
      source: '',
      dataDir: getDefaultZoteroDataDir(),
      warnings,
      error: warnings[warnings.length - 1] || '未能读取 Zotero 本地文库。'
    }
  }
}

export const zoteroLocalService = new ZoteroLocalService()
