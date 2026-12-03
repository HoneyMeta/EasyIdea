/**
 * Files: the managed file store, external paths, provider file uploads, Office/Word tooling and
 * the document import/workbench services.
 */
import { IpcChannel } from '@shared/IpcChannel'
import type { FileMetadata, Provider } from '@types'

import { docxOpenRequestService } from '../services/DocxOpenRequestService'
import { docxWorkbenchService } from '../services/DocxWorkbenchService'
import { eipaperImportService } from '../services/EIPaperImportService'
import { ExportService } from '../services/ExportService'
import { fileStorage } from '../services/FileStorage'
import FileService from '../services/FileSystemService'
import { officeToolService } from '../services/OfficeToolService'
import { remoteFilesFor } from '../services/remotefile/FileServiceManager'
import { writingDocxMigrationService } from '../services/WritingDocxMigrationService'
import { handle, routeArgs, type Routes, routeWithEvent } from './registry'

/** FileStorage methods take the invoke event first; the table maps each channel to one of them. */
const FILE_STORAGE_ROUTES: Routes<typeof fileStorage> = {
  [IpcChannel.File_Open]: 'open',
  [IpcChannel.File_OpenPath]: 'openPath',
  [IpcChannel.File_Save]: 'save',
  [IpcChannel.File_SelectSavePath]: 'selectSavePath',
  [IpcChannel.File_Select]: 'selectFile',
  [IpcChannel.File_Upload]: 'uploadFile',
  [IpcChannel.File_Read]: 'readFile',
  [IpcChannel.File_ReadExternal]: 'readExternalFile',
  [IpcChannel.File_ReadExternalBinary]: 'readExternalBinary',
  [IpcChannel.File_Delete]: 'deleteFile',
  [IpcChannel.File_DeleteExternalFile]: 'deleteExternalFile',
  [IpcChannel.File_DeleteExternalDir]: 'deleteExternalDir',
  [IpcChannel.File_TrashExternalPath]: 'trashExternalPath',
  [IpcChannel.File_Move]: 'moveFile',
  [IpcChannel.File_MoveDir]: 'moveDir',
  [IpcChannel.File_Rename]: 'renameFile',
  [IpcChannel.File_RenameDir]: 'renameDir',
  [IpcChannel.File_Exists]: 'exists',
  [IpcChannel.File_StatExternal]: 'statExternal',
  [IpcChannel.File_Get]: 'getFile',
  [IpcChannel.File_SelectFolder]: 'selectFolder',
  [IpcChannel.File_CreateTempFile]: 'createTempFile',
  [IpcChannel.File_Mkdir]: 'mkdir',
  [IpcChannel.File_Write]: 'writeFile',
  [IpcChannel.File_AppendText]: 'appendText',
  [IpcChannel.File_SaveImage]: 'saveImage',
  [IpcChannel.File_Base64Image]: 'base64Image',
  [IpcChannel.File_Base64ExternalImage]: 'base64ExternalImage',
  [IpcChannel.File_Base64File]: 'base64File',
  [IpcChannel.File_Download]: 'downloadFile',
  [IpcChannel.File_GetClipboardEntries]: 'getClipboardEntries',
  [IpcChannel.File_SetClipboardEntries]: 'setClipboardEntries',
  [IpcChannel.File_CopyExternalEntries]: 'copyExternalEntries',
  [IpcChannel.File_MoveExternalEntries]: 'moveExternalEntries',
  [IpcChannel.File_BinaryImage]: 'binaryImage',
  [IpcChannel.File_IsTextFile]: 'isTextFile',
  [IpcChannel.File_IsDirectory]: 'isDirectory',
  [IpcChannel.File_ListDirectory]: 'listDirectory',
  [IpcChannel.File_GetDirectoryStructureAll]: 'getDirectoryStructureAll',
  [IpcChannel.File_StartWatcher]: 'startFileWatcher',
  [IpcChannel.File_StopWatcher]: 'stopFileWatcher',
  [IpcChannel.File_PauseWatcher]: 'pauseFileWatcher',
  [IpcChannel.File_ResumeWatcher]: 'resumeFileWatcher',
  [IpcChannel.File_ShowInFolder]: 'showInFolder'
}

function registerProviderFileChannels() {
  const serviceFor = remoteFilesFor
  handle(IpcChannel.FileService_Upload, (_e, provider: Provider, file: FileMetadata) =>
    serviceFor(provider).uploadFile(file)
  )
  handle(IpcChannel.FileService_List, (_e, provider: Provider) => serviceFor(provider).listFiles())
  handle(IpcChannel.FileService_Delete, (_e, provider: Provider, fileId: string) =>
    serviceFor(provider).deleteFile(fileId)
  )
  handle(IpcChannel.FileService_Retrieve, (_e, provider: Provider, fileId: string) =>
    serviceFor(provider).retrieveFile(fileId)
  )
}

function registerDocumentChannels() {
  const exporter = new ExportService()
  handle(IpcChannel.Export_Word, (event, markdown: string, fileName: string, outputPath?: string) =>
    exporter.exportToWord(event, markdown, fileName, outputPath)
  )

  routeArgs(officeToolService, {
    [IpcChannel.Office_DocxRead]: 'docxRead',
    [IpcChannel.Office_DocxCreate]: 'docxCreate',
    [IpcChannel.Office_DocxReplaceText]: 'docxReplaceText',
    [IpcChannel.Office_PdfRead]: 'pdfRead',
    [IpcChannel.Office_PdfTransform]: 'pdfTransform',
    [IpcChannel.Office_PptxRead]: 'pptxRead',
    [IpcChannel.Office_PptxCreate]: 'pptxCreate',
    [IpcChannel.Office_XlsxRead]: 'xlsxRead',
    [IpcChannel.Office_XlsxWrite]: 'xlsxWrite',
    [IpcChannel.Office_XlsxValidate]: 'xlsxValidate'
  })

  handle(IpcChannel.EIPaper_ImportDocx, (_e, request) => eipaperImportService.importDocx(request))
  handle(IpcChannel.EIPaper_ImportReport, (_e, request) => eipaperImportService.importReport(request))
  handle(IpcChannel.WritingDocx_MigrateEIPaper, (_e, request) => writingDocxMigrationService.migrateEIPaper(request))
  handle(IpcChannel.WritingDocx_ImportReport, (_e, request) => writingDocxMigrationService.importReport(request))

  routeArgs(docxWorkbenchService, {
    [IpcChannel.DocxWorkbench_Open]: 'open',
    [IpcChannel.DocxWorkbench_Save]: 'save',
    [IpcChannel.DocxWorkbench_Stat]: 'stat',
    [IpcChannel.DocxWorkbench_Execute]: 'execute',
    [IpcChannel.DocxWorkbench_Capabilities]: 'getCapabilities',
    [IpcChannel.DocxWorkbench_RegisterLiveTransaction]: 'registerLiveTransaction',
    [IpcChannel.DocxWorkbench_ReleaseLiveTransaction]: 'releaseLiveTransaction'
  })
  // A pending "open this .docx" request belongs to the window that asks for it.
  handle(IpcChannel.DocxOpen_ConsumePending, (event) => docxOpenRequestService.consume(event.sender))
  handle(IpcChannel.DocxOpen_Detach, (event) => docxOpenRequestService.detach(event.sender))
}

export function registerFileChannels(): void {
  routeWithEvent(fileStorage, FILE_STORAGE_ROUTES)
  registerProviderFileChannels()
  registerDocumentChannels()

  handle(IpcChannel.Fs_Read, (event, pathOrUrl: string, encoding?: BufferEncoding) =>
    FileService.readFile(event, pathOrUrl, encoding)
  )
  handle(IpcChannel.Fs_ReadText, (event, filePath: string) => FileService.readTextFileWithAutoEncoding(event, filePath))
}
