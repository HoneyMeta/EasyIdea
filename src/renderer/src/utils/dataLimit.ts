/**
 * Periodic low-storage check. A persistent warning is shown while the
 * browser storage quota is nearly used up or the disk holding the app data
 * has less than 1 GB free; checks run every 10 minutes, every minute while
 * the warning is up.
 */
import { loggerService } from '@logger'
import type { AppInfo } from '@renderer/types'
import { GB, MB } from '@shared/config/constant'
import { notification } from 'antd'
import { t } from 'i18next'

const log = loggerService.withContext('useDataLimit')

const EVERY_TEN_MINUTES = 10 * 60 * 1000
const EVERY_MINUTE = 60 * 1000

let timer: NodeJS.Timeout | null = null
let warningKey: string | null = null

/** Browser storage at 95% of its quota or more. */
async function isStorageQuotaLow(): Promise<boolean> {
  try {
    const { usage, quota } = await navigator.storage.estimate()
    if (!usage || !quota) return false
    const percent = (usage / quota) * 100
    log.info(
      `App storage quota: Used ${(usage / MB).toFixed(2)} MB / Total ${(quota / MB).toFixed(2)} MB (${percent.toFixed(2)}%)`
    )
    return percent >= 95
  } catch (error) {
    log.error('Failed to get storage quota:', error as Error)
    return false
  }
}

/** Less than 1 GB free on the disk holding `appDataPath`. */
async function isAppDataDiskLow(appDataPath: string): Promise<boolean> {
  try {
    const disk = await window.api.getDiskInfo(appDataPath)
    if (!disk) return false
    log.info(`App data disk quota: Free ${(disk.free / GB).toFixed(2)} GB`)
    return disk.free < GB
  } catch (error) {
    log.error('Failed to get app data disk quota:', error as Error)
    return false
  }
}

function reschedule(check: () => void, every: number): void {
  if (timer) clearInterval(timer)
  timer = setInterval(check, every)
}

/** Runs a check now and keeps checking in the background (one schedule per app). */
export async function checkDataLimit() {
  const check = async () => {
    const storageLow = await isStorageQuotaLow()
    const appInfo: AppInfo = await window.api.getAppInfo()
    const diskLow = appInfo?.appDataPath ? await isAppDataDiskLow(appInfo.appDataPath) : false
    const low = storageLow || diskLow

    if (low && !warningKey) {
      warningKey = `disk-warning-${Date.now()}`
      notification.warning({
        message: t('settings.data.limit.appDataDiskQuota'),
        description: t('settings.data.limit.appDataDiskQuotaDescription'),
        duration: 0,
        key: warningKey
      })
      log.info('Disk space low, switching to 1-minute check interval')
      reschedule(check, EVERY_MINUTE)
    } else if (!low && warningKey) {
      notification.destroy(warningKey)
      warningKey = null
      log.info('Disk space recovered, switching back to 10-minute check interval')
      reschedule(check, EVERY_TEN_MINUTES)
    }
  }

  void check()
  if (!timer) timer = setInterval(check, EVERY_TEN_MINUTES)
}
