import { loggerService } from '@logger'
import { net } from 'electron'

const logger = loggerService.withContext('IpService')

// ipinfo's keyless endpoint (rate-limited per IP, which is plenty for one desktop user).
const COUNTRY_LOOKUP_URL = 'https://ipinfo.io/json'
const LOOKUP_TIMEOUT_MS = 5000
// When the lookup fails we assume mainland China, which picks the mirrors that also work elsewhere.
const ASSUMED_COUNTRY = 'CN'

/** ISO country code of the user's public IP (ipinfo), or 'CN' when it cannot be determined. */
export async function getIpCountry(): Promise<string> {
  try {
    const response = await net.fetch(COUNTRY_LOOKUP_URL, { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) })
    const body = (await response.json()) as { country?: string; country_code?: string }
    const country = body.country || body.country_code || ASSUMED_COUNTRY
    logger.info(`Public IP is in country ${country}`)
    return country
  } catch (error) {
    logger.error(`IP country lookup failed, assuming ${ASSUMED_COUNTRY}:`, error as Error)
    return ASSUMED_COUNTRY
  }
}

export async function isUserInChina(): Promise<boolean> {
  return (await getIpCountry()).toLowerCase() === 'cn'
}
