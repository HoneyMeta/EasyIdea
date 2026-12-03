import { Button, Modal } from 'antd'
import { useCallback, useRef, useState } from 'react'

export type ClipboardExternalEntry = {
  path: string
  name: string
  isDirectory: boolean
}

export type PasteConflictStrategy = 'overwrite' | 'autoRename'

type PasteOutcome = { status: 'pasted'; count: number; paths: string[] } | { status: 'empty' | 'cancelled' }

const isWindowsPlatform = () => typeof navigator !== 'undefined' && /win/i.test(navigator.platform)

const normalizeName = (name: string) => (isWindowsPlatform() ? name.toLowerCase() : name)

export async function resolvePasteTargetDirectory(selectedPath: string | null, fallbackDir: string): Promise<string> {
  if (!selectedPath) {
    return fallbackDir
  }

  const isDirectory = await window.api.file.isDirectory(selectedPath)
  if (isDirectory) {
    return selectedPath
  }

  return selectedPath.replace(/[\\/][^\\/]+$/, '') || fallbackDir
}

async function getConflictNames(targetDir: string, sourceEntries: ClipboardExternalEntry[]): Promise<string[]> {
  const existingPaths = await window.api.file.listDirectory(targetDir, {
    recursive: false,
    maxDepth: 1,
    includeHidden: true,
    includeFiles: true,
    includeDirectories: true,
    maxEntries: 10000,
    searchPattern: '.'
  })

  const existingNames = new Set(
    existingPaths.map((itemPath) => normalizeName(itemPath.split(/[\\/]/).pop() || itemPath))
  )
  const sourceNameCounts = new Map<string, number>()

  for (const entry of sourceEntries) {
    const normalized = normalizeName(entry.name)
    sourceNameCounts.set(normalized, (sourceNameCounts.get(normalized) || 0) + 1)
  }

  return sourceEntries
    .map((entry) => entry.name)
    .filter((name, index, allNames) => {
      const normalized = normalizeName(name)
      const conflictsExisting = existingNames.has(normalized)
      const conflictsClipboard = (sourceNameCounts.get(normalized) || 0) > 1
      return (
        (conflictsExisting || conflictsClipboard) &&
        allNames.findIndex((item) => normalizeName(item) === normalized) === index
      )
    })
}

export async function pasteClipboardEntriesIntoDirectory(options: {
  selectedPath: string | null
  fallbackDir: string
  chooseConflictStrategy: (conflictNames: string[]) => Promise<PasteConflictStrategy | null>
}): Promise<PasteOutcome> {
  const targetDir = await resolvePasteTargetDirectory(options.selectedPath, options.fallbackDir)
  const clipboardEntries = await window.api.file.getClipboardEntries()

  if (!clipboardEntries.length) {
    return { status: 'empty' }
  }

  const conflictNames = await getConflictNames(targetDir, clipboardEntries)
  const strategy = conflictNames.length ? await options.chooseConflictStrategy(conflictNames) : 'autoRename'

  if (!strategy) {
    return { status: 'cancelled' }
  }

  const sourcePaths = clipboardEntries.map((entry) => entry.path)
  const copiedPaths = await window.api.file.copyExternalEntries(sourcePaths, targetDir, strategy)

  return { status: 'pasted', count: copiedPaths.length, paths: copiedPaths }
}

export function usePasteConflictDialog(t: (...args: any[]) => any) {
  const [open, setOpen] = useState(false)
  const [conflictNames, setConflictNames] = useState<string[]>([])
  const resolverRef = useRef<((value: PasteConflictStrategy | null) => void) | null>(null)

  const closeDialog = useCallback((value: PasteConflictStrategy | null) => {
    resolverRef.current?.(value)
    resolverRef.current = null
    setOpen(false)
    setConflictNames([])
  }, [])

  const chooseConflictStrategy = useCallback((names: string[]) => {
    return new Promise<PasteConflictStrategy | null>((resolve) => {
      resolverRef.current = resolve
      setConflictNames(names)
      setOpen(true)
    })
  }, [])

  const dialogNode = (
    <Modal
      open={open}
      title={t('coding.pasteConflictTitle', '发现重名文件')}
      onCancel={() => closeDialog(null)}
      footer={[
        <Button key="cancel" onClick={() => closeDialog(null)}>
          {t('common.cancel', '取消')}
        </Button>,
        <Button key="rename" onClick={() => closeDialog('autoRename')}>
          {t('coding.autoRename', '自动重命名')}
        </Button>,
        <Button key="overwrite" type="primary" danger onClick={() => closeDialog('overwrite')}>
          {t('coding.overwrite', '覆盖')}
        </Button>
      ]}>
      <div>{t('coding.pasteConflictMessage', '检测到以下同名文件，请选择处理方式：')}</div>
      <div style={{ marginTop: 12, maxHeight: 220, overflow: 'auto' }}>
        {conflictNames.map((name) => (
          <div key={name} style={{ lineHeight: 1.8 }}>
            {name}
          </div>
        ))}
      </div>
    </Modal>
  )

  return {
    dialogNode,
    chooseConflictStrategy
  }
}
