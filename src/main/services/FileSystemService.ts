import { readTextFileWithAutoEncoding } from '@main/utils/file'
import fs from 'fs/promises'

/** `window.api.fs`: raw reads of any path or file:// URL. */
export default class FileService {
  /** Bytes, or a string when an encoding is given. */
  public static async readFile(_: Electron.IpcMainInvokeEvent, pathOrUrl: string, encoding?: BufferEncoding) {
    const target = pathOrUrl.startsWith('file://') ? new URL(pathOrUrl) : pathOrUrl
    return encoding ? fs.readFile(target, { encoding }) : fs.readFile(target)
  }

  /** Text with its encoding detected (GBK and other legacy encodings included); throws if the file is missing. */
  public static async readTextFileWithAutoEncoding(_: Electron.IpcMainInvokeEvent, filePath: string): Promise<string> {
    return readTextFileWithAutoEncoding(filePath)
  }
}
