import { loggerService } from '@logger'
import { useCallback, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { DrawIoEmbed, type DrawIoEmbedRef, type EventExport } from 'react-drawio'

import { decodeDataUrlToBytes, isValidPngBytes } from '../datahubImageExport'
import { resolveDrawioBaseUrl } from './drawioBaseUrl'
import { ensureMxFile, extractSvgFromExport } from './drawioUtils'

const logger = loggerService.withContext('DrawioAssetExport')

export interface DrawioAssetExportResult {
  svgContent: string
  pngBytes: Uint8Array
}

interface HiddenDrawioExporterProps {
  xml: string
  onSuccess: (result: DrawioAssetExportResult) => void
  onError: (error: Error) => void
}

function HiddenDrawioExporter({ xml, onSuccess, onError }: HiddenDrawioExporterProps) {
  const drawioRef = useRef<DrawIoEmbedRef | null>(null)
  const startedRef = useRef(false)
  const finishedRef = useRef(false)
  const exportedSvgRef = useRef('')
  const drawioBaseUrl = resolveDrawioBaseUrl()

  const fail = useCallback(
    (error: unknown) => {
      if (finishedRef.current) return
      finishedRef.current = true
      onError(error instanceof Error ? error : new Error(String(error)))
    },
    [onError]
  )

  const requestExport = useCallback(
    (format: 'svg' | 'png') => {
      if (!drawioRef.current) {
        fail(new Error('draw.io hidden exporter is not ready'))
        return
      }
      drawioRef.current.exportDiagram({
        format,
        requestId: `${format}:${Date.now()}:${Math.random().toString(36).slice(2)}`
      } as any)
    },
    [fail]
  )

  const handleLoad = useCallback(() => {
    if (startedRef.current) return
    startedRef.current = true
    window.setTimeout(() => requestExport('svg'), 80)
  }, [requestExport])

  const handleExport = useCallback(
    (event: EventExport) => {
      if (finishedRef.current) return

      try {
        if (event.format === 'svg') {
          exportedSvgRef.current = extractSvgFromExport(event.data)
          requestExport('png')
          return
        }

        if (event.format !== 'png') {
          return
        }

        const pngBytes = decodeDataUrlToBytes(event.data)
        if (!isValidPngBytes(pngBytes)) {
          throw new Error('draw.io returned an invalid PNG payload')
        }

        finishedRef.current = true
        onSuccess({
          svgContent: exportedSvgRef.current,
          pngBytes
        })
      } catch (error) {
        fail(error)
      }
    },
    [fail, onSuccess, requestExport]
  )

  return (
    <DrawIoEmbed
      ref={drawioRef}
      xml={ensureMxFile(xml)}
      baseUrl={drawioBaseUrl}
      exportFormat="svg"
      urlParameters={{
        ui: 'kennedy',
        spin: true,
        noSaveBtn: true,
        noExitBtn: true,
        libraries: false
      }}
      onLoad={handleLoad}
      onExport={handleExport}
    />
  )
}

// 冷启动 draw.io 加上嵌入图片较多的画布（如 AI 图转可编辑图后的局部贴图）导出 PNG 常超过 30 秒
const DRAWIO_EXPORT_TIMEOUT_MS = 90000

export function isDrawioExportTimeout(error: unknown): boolean {
  return error instanceof Error && error.message === 'draw.io auto export timed out'
}

export async function exportDrawioXmlAssets(
  xml: string,
  options?: { timeoutMs?: number }
): Promise<DrawioAssetExportResult> {
  const normalizedXml = ensureMxFile(xml)

  return await new Promise<DrawioAssetExportResult>((resolve, reject) => {
    const host = document.createElement('div')
    host.setAttribute('data-drawio-hidden-exporter', 'true')
    Object.assign(host.style, {
      position: 'fixed',
      left: '-10000px',
      top: '0',
      width: '1280px',
      height: '900px',
      opacity: '0',
      pointerEvents: 'none',
      overflow: 'hidden',
      zIndex: '-1'
    })
    document.body.appendChild(host)

    const root = createRoot(host)
    let settled = false

    const cleanup = () => {
      queueMicrotask(() => {
        try {
          root.unmount()
        } catch (error) {
          logger.warn('Unmount hidden draw.io exporter failed', error as Error)
        }
        host.remove()
      })
    }

    const finishResolve = (result: DrawioAssetExportResult) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      cleanup()
      resolve(result)
    }

    const finishReject = (error: Error) => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      cleanup()
      reject(error)
    }

    const timer = window.setTimeout(() => {
      finishReject(new Error('draw.io auto export timed out'))
    }, options?.timeoutMs ?? DRAWIO_EXPORT_TIMEOUT_MS)

    root.render(
      <div style={{ width: '100%', height: '100%' }}>
        <HiddenDrawioExporter xml={normalizedXml} onSuccess={finishResolve} onError={finishReject} />
      </div>
    )
  })
}
