import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  CLOUD_PDF_PARSE_CONSENT_KEY,
  CloudPdfParseDeclinedError,
  ensureCloudPdfParseConsent,
  resetCloudPdfParseConsentForTests
} from '../CloudPdfParseConsent'

type ConfirmConfig = { onOk?: () => void; onCancel?: () => void }

describe('ensureCloudPdfParseConsent', () => {
  let confirm: ReturnType<typeof vi.fn>

  beforeEach(() => {
    localStorage.clear()
    resetCloudPdfParseConsentForTests()
    confirm = vi.fn()
    ;(window as any).modal = { confirm }
  })

  afterEach(() => {
    delete (window as any).modal
  })

  it('asks once, shares one dialog between concurrent parses, and remembers the answer for the session', async () => {
    const first = ensureCloudPdfParseConsent()
    const second = ensureCloudPdfParseConsent()
    expect(confirm).toHaveBeenCalledTimes(1)
    ;(confirm.mock.calls[0][0] as ConfirmConfig).onOk?.()
    await expect(first).resolves.toBeUndefined()
    await expect(second).resolves.toBeUndefined()

    await ensureCloudPdfParseConsent()
    expect(confirm).toHaveBeenCalledTimes(1)
    // 没勾“不再询问”：下次启动还会问
    expect(localStorage.getItem(CLOUD_PDF_PARSE_CONSENT_KEY)).toBeNull()
  })

  it('does not upload when the user cancels', async () => {
    const pending = ensureCloudPdfParseConsent()
    ;(confirm.mock.calls[0][0] as ConfirmConfig).onCancel?.()
    await expect(pending).rejects.toBeInstanceOf(CloudPdfParseDeclinedError)
  })

  it('skips the dialog after "don\'t ask again"', async () => {
    localStorage.setItem(CLOUD_PDF_PARSE_CONSENT_KEY, 'always')
    await ensureCloudPdfParseConsent()
    expect(confirm).not.toHaveBeenCalled()
  })
})
