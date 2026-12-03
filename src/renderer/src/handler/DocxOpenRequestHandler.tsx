import { openDocxFilesFromSystem } from '@renderer/services/docxOpen/DocxOpenRequestService'
import type { FC } from 'react'
import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'

/**
 * Receives `.docx` files the OS asked EasyIdea to open. Mounted only once the normal app shell is up
 * (not during the setup wizard): on mount it tells the main process it is ready and takes the files
 * queued before that, then gets new ones pushed. On unmount, requests queue in main again.
 */
const DocxOpenRequestHandler: FC = () => {
  const navigate = useNavigate()
  // useNavigate() changes identity on every route change; subscribe once and read the latest one
  const navigateRef = useRef(navigate)
  navigateRef.current = navigate

  useEffect(() => {
    const api = window.api?.docxOpen
    if (!api) return
    const getNavigate = () => navigateRef.current
    const removeListener = api.onRequest((paths) => {
      void openDocxFilesFromSystem(paths, getNavigate)
    })
    // files consumed here are opened even if this effect is torn down meanwhile (StrictMode remount):
    // main no longer holds them
    void api
      .consumePending()
      .then((paths) => openDocxFilesFromSystem(paths, getNavigate))
      .catch(() => undefined)

    return () => {
      removeListener()
      void api.detach().catch(() => undefined)
    }
  }, [])

  return null
}

export default DocxOpenRequestHandler
