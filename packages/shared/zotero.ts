export interface ZoteroLocalImportAttachment {
  key?: string
  title?: string
  path?: string
  url?: string
  contentType?: string
}

export interface ZoteroLocalImportCreator {
  firstName?: string
  lastName?: string
  name?: string
  creatorType?: string
}

export interface ZoteroLocalImportItem {
  id?: string
  key?: string
  itemType?: string
  title?: string
  abstractNote?: string
  date?: string
  DOI?: string
  url?: string
  publicationTitle?: string
  journal?: string
  creators?: ZoteroLocalImportCreator[]
  author?: string[]
  attachments?: ZoteroLocalImportAttachment[]
}

export interface ZoteroReadLocalLibraryResult {
  success: boolean
  items: ZoteroLocalImportItem[]
  source: 'local_api' | 'sqlite_snapshot' | ''
  dataDir?: string
  sourcePath?: string
  error?: string
  warnings?: string[]
}
