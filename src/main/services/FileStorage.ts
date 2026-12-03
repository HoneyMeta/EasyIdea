/**
 * The file store behind `window.api.file`.
 *
 * Managed files live flat in `{userData}/Data/Files` as `<uuid><ext>`; the renderer keeps their
 * FileMetadata records (id = uuid, name = stored file name, origin_name = what the user picked).
 * The same service also handles dialogs, files elsewhere on disk (project trees), text extraction,
 * folder listing/search and the folder watcher. Every public method is an IPC handler and takes
 * the invoke event first.
 */
import fs from 'node:fs'
import path from 'node:path'

import { loggerService } from '@logger'
import { getFilesDir, getNotesDir, getTempDir, scanDir, type ScanDirOptions } from '@main/utils/file'
import { t } from '@main/utils/locales'
import { parseDataUrl } from '@shared/utils'
import type { FileMetadata, NotesTreeNode } from '@types'
import type { OpenDialogOptions, SaveDialogOptions } from 'electron'
import { dialog, net, shell } from 'electron'
import { PDFDocument } from 'pdf-lib'
import { v4 as uuidv4 } from 'uuid'

import { DirectoryWatcher, type WatchSettings } from './fileStorage/DirectoryWatcher'
import { type ConflictStrategy, copyEntriesInto, moveEntriesInto, toTrashablePath } from './fileStorage/externalEntries'
import { extractText, looksLikeText, md5OfFile, recordFor } from './fileStorage/fileFacts'
import { type DirectoryListOptions, listDirectoryEntries } from './fileStorage/fileSearch'
import { type ClipboardFileEntry, readClipboardFiles, writeClipboardFiles } from './fileStorage/windowsClipboard'

const log = loggerService.withContext('FileStorage')

type Invoke = Electron.IpcMainInvokeEvent

/** Files of 2 GB or more are opened without reading them into memory. */
const OPEN_CONTENT_LIMIT = 2 * 1024 * 1024 * 1024

/** Extension added to downloads whose name has none. */
const EXTENSION_BY_MIME = new Map<string, string>([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/gif', '.gif'],
  ['application/pdf', '.pdf'],
  ['text/plain', '.txt'],
  ['application/msword', '.doc'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.docx'],
  ['application/zip', '.zip'],
  ['application/x-zip-compressed', '.zip']
  // anything else, application/octet-stream included, becomes .bin
])

/** Image MIME subtype from an extension, `jpg` spelled `jpeg`. */
const imageSubtype = (ext: string) => (ext === 'jpg' ? 'jpeg' : ext)

const asDataUrl = (mime: string, base64: string) => ({ mime, base64, data: `data:${mime};base64,${base64}` })

async function removeIfPresent(target: string, remove: () => Promise<void>, done: string, failed: string) {
  try {
    if (!fs.existsSync(target)) return
    await remove()
    log.debug(`${done}: ${target}`)
  } catch (error) {
    log.error(`${failed}:`, error as Error)
    throw error
  }
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** Download name: Content-Disposition, overridden by a URL file name that has an extension. */
function downloadName(url: string, response: Response, preferContentType?: boolean): string {
  let name = 'download'
  const disposition = response.headers.get('Content-Disposition')
  // filename="a.pdf", filename=a.pdf or filename*=UTF-8''a.pdf
  const quoted = disposition?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i)
  if (quoted) name = decodeURIComponentSafe(quoted[1].trim())

  const fromUrl = url.split('/').pop()?.split('?')[0]
  if (fromUrl && fromUrl.includes('.')) name = fromUrl

  if (preferContentType || !name.includes('.')) {
    const mime = response.headers.get('Content-Type')
    name += (mime && EXTENSION_BY_MIME.get(mime)) || '.bin'
  }
  return name
}

/** Paths chosen in an open dialog; empty when cancelled. */
async function pickPaths(options: OpenDialogOptions): Promise<string[]> {
  const { canceled, filePaths } = await dialog.showOpenDialog(options)
  return canceled ? [] : filePaths
}

/** Run a dialog step; a failure is logged and answered with `fallback`. */
async function reportFailure<T>(what: string, fallback: T, step: () => Promise<T>): Promise<T> {
  try {
    return await step()
  } catch (error) {
    log.error(`[IPC - Error] ${what}:`, error as Error)
    return fallback
  }
}

/**
 * Save dialog titled "Save file", optionally writing to the chosen path. A failure rejects with a
 * plain message string (what the renderer has always received).
 */
async function askSaveLocation(
  fileName: string,
  options: SaveDialogOptions | undefined,
  what: string,
  write?: (target: string) => void
): Promise<Electron.SaveDialogReturnValue> {
  try {
    const choice = await dialog.showSaveDialog({ title: t('dialog.save_file'), defaultPath: fileName, ...options })
    if (write && !choice.canceled && choice.filePath) write(choice.filePath)
    return choice
  } catch (error) {
    log.error(`[IPC - Error] ${what}:`, error as Error)
    throw `${what}: ${(error as Error)?.message}`
  }
}

class ManagedFileStore {
  private readonly storageDir = getFilesDir()
  private readonly notesDir = getNotesDir()
  private readonly tempDir = getTempDir()
  private readonly watcher = new DirectoryWatcher()

  constructor() {
    this.createFolders()
  }

  private createFolders(): void {
    try {
      for (const dir of [this.storageDir, this.notesDir, this.tempDir]) {
        fs.mkdirSync(dir, { recursive: true })
      }
    } catch (error) {
      log.error('Failed to initialize storage directories:', error as Error)
      throw error
    }
  }

  private stored(id: string): string {
    return path.join(this.storageDir, id)
  }

  /** Path of a managed file from its metadata. */
  getFilePathById(file: FileMetadata): string {
    return this.stored(file.id + file.ext)
  }

  // ------------------------------------------------------------ managed store

  /**
   * Copy a file into the store. A file whose content is already stored (same size and MD5) is not
   * copied again; its existing record is returned with count 2 so the renderer bumps the counter.
   */
  async uploadFile(_: Invoke, file: FileMetadata): Promise<FileMetadata> {
    const existing = await this.findStoredCopy(file.path)
    if (existing) return existing

    const id = uuidv4()
    const originName = path.basename(file.path)
    const ext = path.extname(originName).toLowerCase()
    const destination = this.stored(id + ext)
    log.info(`[FileStorage] Uploading file: ${file.path}`)
    await fs.promises.copyFile(file.path, destination)

    return recordFor(destination, { id, origin_name: originName, name: id + ext, ext })
  }

  private async findStoredCopy(source: string): Promise<FileMetadata | null> {
    const { size } = await fs.promises.stat(source)
    let sourceHash: string | undefined

    for (const storedName of await fs.promises.readdir(this.storageDir)) {
      const storedPath = this.stored(storedName)
      if (fs.statSync(storedPath).size !== size) continue

      sourceHash ??= await md5OfFile(source)
      if ((await md5OfFile(storedPath)) !== sourceHash) continue

      const ext = path.extname(storedName)
      return recordFor(storedPath, {
        id: path.basename(storedName, ext),
        origin_name: path.basename(source),
        name: storedName,
        ext,
        typeFrom: source,
        count: 2
      })
    }
    return null
  }

  async downloadFile(_: Invoke, url: string, isUseContentType?: boolean): Promise<FileMetadata> {
    try {
      const response = await net.fetch(url)
      if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`)

      const originName = downloadName(url, response, isUseContentType)
      const id = uuidv4()
      const ext = path.extname(originName)
      const destination = this.stored(id + ext)
      await fs.promises.writeFile(destination, Buffer.from(await response.arrayBuffer()))
      return recordFor(destination, { id, origin_name: originName, name: id + ext, ext })
    } catch (error) {
      log.error('Download file error:', error as Error)
      throw error
    }
  }

  async readFile(_: Invoke, id: string, detectEncoding: boolean = false): Promise<string> {
    return extractText(this.stored(id), { detectEncoding, workDir: this.tempDir })
  }

  async deleteFile(_: Invoke, id: string): Promise<void> {
    const target = this.stored(id)
    if (fs.existsSync(target)) await fs.promises.unlink(target)
  }

  async base64Image(_: Invoke, id: string) {
    const target = this.stored(id)
    const base64 = (await fs.promises.readFile(target)).toString('base64')
    return asDataUrl(`image/${imageSubtype(path.extname(target).slice(1))}`, base64)
  }

  async base64File(_: Invoke, id: string): Promise<{ data: string; mime: string }> {
    const target = this.stored(id)
    const data = (await fs.promises.readFile(target)).toString('base64')
    return { data, mime: `application/${path.extname(target).slice(1)}` }
  }

  async binaryImage(_: Invoke, id: string): Promise<{ data: Buffer; mime: string }> {
    const target = this.stored(id)
    return { data: await fs.promises.readFile(target), mime: `image/${path.extname(target).slice(1)}` }
  }

  /** Page count; owner-password PDFs (copy/print restrictions) still open. */
  async pdfPageCount(_: Invoke, id: string): Promise<number> {
    const pdf = await PDFDocument.load(await fs.promises.readFile(this.stored(id)), { ignoreEncryption: true })
    return pdf.getPageCount()
  }

  async clearTemp(): Promise<void> {
    await fs.promises.rm(this.tempDir, { recursive: true })
    await fs.promises.mkdir(this.tempDir, { recursive: true })
  }

  /** A path in the temp folder for `fileName` (the file itself is not created). */
  async createTempFile(_: Invoke, fileName: string): Promise<string> {
    fs.mkdirSync(this.tempDir, { recursive: true })
    return path.join(this.tempDir, `temp_file_${uuidv4()}_${fileName}`)
  }

  // ----------------------------------------------------------------- dialogs

  /** Pick files (one by default) and describe them in place; null when cancelled. */
  async selectFile(_: Invoke, options?: OpenDialogOptions): Promise<FileMetadata[] | null> {
    const picked = await pickPaths({ properties: ['openFile'], ...options })
    return picked.length ? Promise.all(picked.map((p) => this.describeInPlace(p))) : null
  }

  /** Pick one file and return it with its bytes (unless it is 2 GB or larger). */
  async open(_: Invoke, options: OpenDialogOptions) {
    return reportFailure('An error occurred opening the file', null, async () => {
      const allFiles = { name: t('dialog.all_files'), extensions: ['*'] }
      const [filePath] = await pickPaths({
        title: t('dialog.open_file'),
        properties: ['openFile'],
        filters: [allFiles],
        ...options
      })
      if (!filePath) return null

      const fileName = path.basename(filePath)
      const { size } = await fs.promises.stat(filePath)
      if (size >= OPEN_CONTENT_LIMIT) return { fileName, filePath, size }
      return { fileName, filePath, content: await fs.promises.readFile(filePath), size }
    })
  }

  async selectFolder(_: Invoke, options: OpenDialogOptions): Promise<string | null> {
    return reportFailure('An error occurred selecting the folder', null, async () => {
      const [folder] = await pickPaths({ title: t('dialog.select_folder'), properties: ['openDirectory'], ...options })
      return folder ?? null
    })
  }

  /** Ask where to save and write `content` there as UTF-8. Cancelling rejects. */
  async save(_: Invoke, fileName: string, content: string, options?: SaveDialogOptions): Promise<string> {
    const choice = await askSaveLocation(fileName, options, 'An error occurred saving the file', (target) =>
      fs.writeFileSync(target, content, { encoding: 'utf-8' })
    )
    if (choice.canceled) throw new Error('User canceled the save dialog')
    return choice.filePath
  }

  async selectSavePath(_: Invoke, fileName: string, options?: SaveDialogOptions): Promise<string | null> {
    const choice = await askSaveLocation(fileName, options, 'An error occurred selecting the save path')
    return choice.canceled || !choice.filePath ? null : choice.filePath
  }

  /** Save a PNG (data URL or bare base64) wherever the user chooses. */
  async saveImage(_: Invoke, name: string, data: string): Promise<void> {
    await reportFailure('An error occurred saving the image', undefined, async () => {
      const pngOnly = { name: t('dialog.png_image'), extensions: ['png'] }
      const target = dialog.showSaveDialogSync({ defaultPath: `${name}.png`, filters: [pngOnly] })
      if (target) fs.writeFileSync(target, parseDataUrl(data)?.data ?? data, 'base64')
    })
  }

  // ------------------------------------------------------------- any path

  /** FileMetadata for a file where it is (fresh id, not copied); null if it does not exist. */
  async getFile(_: Invoke, filePath: string): Promise<FileMetadata | null> {
    return fs.existsSync(filePath) ? this.describeInPlace(filePath) : null
  }

  private describeInPlace(filePath: string): Promise<FileMetadata> {
    const name = path.basename(filePath)
    return recordFor(filePath, { id: uuidv4(), origin_name: name, name, ext: path.extname(filePath) })
  }

  async readExternalFile(_: Invoke, filePath: string, detectEncoding: boolean = false): Promise<string> {
    if (!fs.existsSync(filePath)) throw new Error(`File does not exist: ${filePath}`)
    return extractText(filePath, { detectEncoding, workDir: this.tempDir })
  }

  async readExternalBinary(_: Invoke, filePath: string) {
    const requested = String(filePath || '').trim()
    if (!requested || !path.isAbsolute(requested)) throw new Error('filePath must be an absolute path')

    const resolved = path.resolve(requested)
    const stat = await fs.promises.stat(resolved)
    if (!stat.isFile()) throw new Error(`Path is not a file: ${resolved}`)
    const bytes = await fs.promises.readFile(resolved)
    return { filePath: resolved, data: new Uint8Array(bytes), size: stat.size, mtimeMs: stat.mtimeMs }
  }

  async base64ExternalImage(_: Invoke, filePath: string) {
    const requested = String(filePath || '').trim()
    if (!requested) throw new Error('Image path is required')

    const base64 = (await fs.promises.readFile(requested)).toString('base64')
    const ext = path.extname(requested).slice(1).toLowerCase() || 'png'
    return asDataUrl(`image/${imageSubtype(ext)}`, base64)
  }

  async writeFile(_: Invoke, filePath: string, data: Uint8Array | string): Promise<void> {
    await fs.promises.writeFile(filePath, data)
  }

  async appendText(_: Invoke, filePath: string, content: string): Promise<void> {
    const dir = path.dirname(filePath)
    if (dir) await fs.promises.mkdir(dir, { recursive: true })
    await fs.promises.appendFile(filePath, content, 'utf8')
  }

  async mkdir(_: Invoke, dirPath: string): Promise<string> {
    try {
      log.debug(`Attempting to create directory: ${dirPath}`)
      await fs.promises.mkdir(dirPath, { recursive: true })
      return dirPath
    } catch (error) {
      log.error('Failed to create directory:', error as Error)
      throw new Error(`Failed to create directory: ${dirPath}. Error: ${(error as Error).message}`)
    }
  }

  async exists(_: Invoke, filePath: string): Promise<boolean> {
    try {
      return fs.existsSync(filePath)
    } catch {
      return false
    }
  }

  async isDirectory(_: Invoke, filePath: string): Promise<boolean> {
    return fs.promises.stat(filePath).then(
      (stat) => stat.isDirectory(),
      () => false
    )
  }

  async isTextFile(_: Invoke, filePath: string): Promise<boolean> {
    return looksLikeText(filePath)
  }

  async statExternal(_: Invoke, filePath: string) {
    try {
      const stat = await fs.promises.stat(filePath)
      return { exists: true, isDirectory: stat.isDirectory(), mtimeMs: stat.mtimeMs, size: stat.size }
    } catch {
      return { exists: false }
    }
  }

  async deleteExternalFile(_: Invoke, filePath: string): Promise<void> {
    await removeIfPresent(
      filePath,
      () => fs.promises.rm(filePath, { force: true }),
      'External file deleted successfully',
      'Failed to delete external file'
    )
  }

  async deleteExternalDir(_: Invoke, dirPath: string): Promise<void> {
    await removeIfPresent(
      dirPath,
      () => fs.promises.rm(dirPath, { recursive: true, force: true }),
      'External directory deleted successfully',
      'Failed to delete external directory'
    )
  }

  async trashExternalPath(_: Invoke, targetPath: string): Promise<void> {
    try {
      const target = toTrashablePath(targetPath)
      if (!fs.existsSync(target)) return
      await shell.trashItem(target)
      log.debug(`External path moved to trash successfully: ${target}`)
    } catch (error) {
      log.error('Failed to move external path to trash:', error as Error)
      throw error
    }
  }

  async moveFile(_: Invoke, from: string, to: string): Promise<void> {
    await this.relocate(from, to, 'file', 'Move file failed')
  }

  async moveDir(_: Invoke, from: string, to: string): Promise<void> {
    await this.relocate(from, to, 'directory', 'Move directory failed')
  }

  /** Rename within the same folder; refuses to replace an existing entry. */
  async renameFile(_: Invoke, filePath: string, newName: string): Promise<void> {
    await this.renameInPlace(filePath, newName, 'file')
  }

  async renameDir(_: Invoke, dirPath: string, newName: string): Promise<void> {
    await this.renameInPlace(dirPath, newName, 'directory')
  }

  private async relocate(from: string, to: string, kind: 'file' | 'directory', failure: string) {
    try {
      if (!fs.existsSync(from)) throw new Error(`Source ${kind} does not exist: ${from}`)
      await fs.promises.mkdir(path.dirname(to), { recursive: true })
      await fs.promises.rename(from, to)
      log.debug(`${kind} moved successfully: ${from} to ${to}`)
    } catch (error) {
      log.error(`${failure}:`, error as Error)
      throw error
    }
  }

  private async renameInPlace(current: string, newName: string, kind: 'file' | 'directory') {
    try {
      if (!fs.existsSync(current)) throw new Error(`Source ${kind} does not exist: ${current}`)
      const renamed = path.join(path.dirname(current), newName)
      if (fs.existsSync(renamed)) throw new Error(`Target ${kind} already exists: ${renamed}`)
      await fs.promises.rename(current, renamed)
      log.debug(`${kind} renamed successfully: ${current} to ${renamed}`)
    } catch (error) {
      log.error(`Rename ${kind} failed:`, error as Error)
      throw error
    }
  }

  async copyExternalEntries(_: Invoke, sources: string[], targetDir: string, strategy?: ConflictStrategy) {
    return copyEntriesInto(sources, targetDir, strategy)
  }

  async moveExternalEntries(_: Invoke, sources: string[], targetDir: string, strategy?: ConflictStrategy) {
    return moveEntriesInto(sources, targetDir, strategy)
  }

  async getClipboardEntries(): Promise<ClipboardFileEntry[]> {
    return readClipboardFiles()
  }

  async setClipboardEntries(_: Invoke, sourcePaths: string[]): Promise<boolean> {
    return writeClipboardFiles(sourcePaths)
  }

  async openPath(_: Invoke, target: string): Promise<void> {
    const problem = await shell.openPath(target)
    if (problem !== '') throw new Error(problem)
  }

  async showInFolder(_: Invoke, target: string): Promise<void> {
    if (!fs.existsSync(target)) {
      const message = `File or folder does not exist: ${target}`
      log.error(message)
      throw new Error(message)
    }
    try {
      shell.showItemInFolder(target)
    } catch (error) {
      log.error('Failed to show item in folder:', error as Error)
    }
  }

  // -------------------------------------------------------- folder browsing

  /** Tree of every file under `dirPath` (no extension filter unless options give one). */
  async getDirectoryStructureAll(_: Invoke, dirPath: string, options?: ScanDirOptions): Promise<NotesTreeNode[]> {
    try {
      return await scanDir(dirPath, 0, undefined, { fileExtensions: [], ...options })
    } catch (error) {
      log.error('Failed to get directory structure (all):', error as Error)
      throw error
    }
  }

  async listDirectory(_: Invoke, dirPath: string, options?: DirectoryListOptions): Promise<string[]> {
    return listDirectoryEntries(dirPath, options)
  }

  async startFileWatcher(event: Invoke, dirPath: string, config?: WatchSettings): Promise<void> {
    await this.watcher.watch(event.sender, dirPath, config)
  }

  async stopFileWatcher(): Promise<void> {
    await this.watcher.stop()
  }

  /** Hold events during batch operations. */
  async pauseFileWatcher(): Promise<void> {
    this.watcher.pause()
  }

  /** Release events and tell the renderer to reload the tree. */
  async resumeFileWatcher(): Promise<void> {
    this.watcher.resume()
  }
}

export const fileStorage = new ManagedFileStore()
