/**
 * 云端 PDF 解析的上传确认。
 *
 * 云端解析会把 PDF 原文件上传到 EasyIdea 服务器（再交给 PaddleOCR），这和“项目文件留在本机”不一样，
 * 所以第一次用之前要让用户知道并同意。点“上传并解析”后本次运行内不再问（批量导入不会连弹）；
 * 勾选“不再询问”则以后都不问。取消时抛出错误，调用方（含 AI 工具）会如实告知“未上传”。
 */
import { loggerService } from '@logger'
import i18n from '@renderer/i18n'
import { Checkbox } from 'antd'

const logger = loggerService.withContext('CloudPdfParseConsent')

export const CLOUD_PDF_PARSE_CONSENT_KEY = 'easyidea_cloud_pdf_parse_consent'

let acceptedThisSession = false
let pendingConsent: Promise<boolean> | null = null

export class CloudPdfParseDeclinedError extends Error {
  constructor() {
    super(i18n.t('references.cloud_parse_consent.declined'))
    this.name = 'CloudPdfParseDeclinedError'
  }
}

function hasPersistentConsent(): boolean {
  try {
    return localStorage.getItem(CLOUD_PDF_PARSE_CONSENT_KEY) === 'always'
  } catch {
    return false
  }
}

function savePersistentConsent(): void {
  try {
    localStorage.setItem(CLOUD_PDF_PARSE_CONSENT_KEY, 'always')
  } catch {
    // 存不下就下次再问
  }
}

/** 仅测试用 */
export function resetCloudPdfParseConsentForTests(): void {
  acceptedThisSession = false
  pendingConsent = null
}

function askForConsent(): Promise<boolean> {
  const modal = window.modal
  if (!modal?.confirm) {
    logger.warn('Modal API unavailable; cannot ask for cloud PDF parse consent')
    return Promise.resolve(false)
  }

  let dontAskAgain = false
  return new Promise<boolean>((resolve) => {
    modal.confirm({
      title: i18n.t('references.cloud_parse_consent.title'),
      content: (
        <div>
          <p style={{ marginBottom: 12 }}>{i18n.t('references.cloud_parse_consent.description')}</p>
          <Checkbox
            onChange={(event) => {
              dontAskAgain = event.target.checked
            }}>
            {i18n.t('references.cloud_parse_consent.dont_ask_again')}
          </Checkbox>
        </div>
      ),
      okText: i18n.t('references.cloud_parse_consent.ok'),
      cancelText: i18n.t('common.cancel'),
      centered: true,
      onOk: () => {
        if (dontAskAgain) savePersistentConsent()
        resolve(true)
      },
      onCancel: () => resolve(false)
    })
  })
}

/** 云端解析前调用：用户同意则返回，不同意抛 CloudPdfParseDeclinedError */
export async function ensureCloudPdfParseConsent(): Promise<void> {
  if (acceptedThisSession || hasPersistentConsent()) {
    return
  }
  // 批量导入会并发调用：共用同一个确认框
  if (!pendingConsent) {
    pendingConsent = askForConsent().finally(() => {
      pendingConsent = null
    })
  }
  const accepted = await pendingConsent
  if (!accepted) {
    throw new CloudPdfParseDeclinedError()
  }
  acceptedThisSession = true
}
