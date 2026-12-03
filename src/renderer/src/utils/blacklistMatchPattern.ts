/**
 * Domain exclusion lists for the providers' own web search. Entries are plain domains,
 * WebExtension match patterns (`*://*.example.com/*`) or `/regex/` rules.
 */

const isRegexRule = (rule: string) => rule.startsWith('/') && rule.endsWith('/')
const DOMAIN = /[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g

/** Lower-cased domains mentioned in `text`, without any http(s):// prefix. */
const domainsIn = (text: string) =>
  (text.match(DOMAIN) ?? []).map((domain) => domain.replace(/http(s)?:\/\//g, '').toLowerCase())

/**
 * Turns blacklist entries into plain domains for providers that accept a
 * domain exclusion list: domains are pulled out of `/regex/` entries (after
 * unescaping `\.` and `\/`) and out of URLs; other entries are kept as they
 * are (lower-cased). Duplicates are removed, first occurrence wins.
 */
export const mapRegexToPatterns = (entries: string[]): string[] => {
  const domains = new Set<string>()
  for (const entry of entries) {
    if (!entry) continue
    if (isRegexRule(entry)) {
      domainsIn(entry.slice(1, -1).replace(/\\\./g, '.').replace(/\\\//g, '/')).forEach((d) => domains.add(d))
    } else if (entry.includes('://')) {
      domainsIn(entry).forEach((d) => domains.add(d))
    } else {
      domains.add(entry.toLowerCase())
    }
  }
  return [...domains]
}
