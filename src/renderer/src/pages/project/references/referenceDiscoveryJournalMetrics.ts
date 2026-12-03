import { loggerService } from '@logger'
import type {
  ReferenceDiscoveryItem,
  ReferenceDiscoveryJournalMetrics,
  ReferenceDiscoveryJournalSubjectQuartile
} from '@renderer/services/ReferenceDiscoveryService'

import {
  type JournalRecommendationCandidate,
  type JournalRecord,
  resolveJournalRecommendations
} from '../journals/journalDataService'

const logger = loggerService.withContext('ReferenceDiscoveryJournalMetrics')

function normalizeText(value?: string | null): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeJournalKey(value?: string | null): string {
  return normalizeText(value)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function getSubjectQuartiles(record: JournalRecord): ReferenceDiscoveryJournalSubjectQuartile[] {
  return [
    { category: record.subject1, quartile: record.subject1Quartile },
    { category: record.subject2, quartile: record.subject2Quartile },
    { category: record.subject3, quartile: record.subject3Quartile },
    { category: record.subject4, quartile: record.subject4Quartile },
    { category: record.subject5, quartile: record.subject5Quartile },
    { category: record.subject6, quartile: record.subject6Quartile }
  ]
    .map((entry) => ({
      category: normalizeText(entry.category),
      quartile: normalizeText(entry.quartile) || undefined
    }))
    .filter((entry) => Boolean(entry.category))
}

function isLikelyDatabaseJournalNameMatch(candidateName: string, recordName: string): boolean {
  const candidateKey = normalizeJournalKey(candidateName)
  const recordKey = normalizeJournalKey(recordName)
  if (!candidateKey || !recordKey) {
    return false
  }

  return candidateKey === recordKey || candidateKey.includes(recordKey) || recordKey.includes(candidateKey)
}

function buildMetricsFromJournalRecord(record: JournalRecord, fallbackName: string): ReferenceDiscoveryJournalMetrics {
  return {
    journalName: normalizeText(record.journal) || fallbackName,
    impactFactor: typeof record.jif2024 === 'number' && Number.isFinite(record.jif2024) ? record.jif2024 : undefined,
    majorCategory: normalizeText(record.majorCategory) || undefined,
    majorQuartile: normalizeText(record.majorQuartile) || undefined,
    subjectQuartiles: getSubjectQuartiles(record),
    jcrQuartile: normalizeText(record.jcrQuartile2024) || undefined,
    webOfScience: normalizeText(record.webOfScience) || undefined,
    verifiedSource: record.verificationSource,
    verificationScore:
      typeof record.verificationScore === 'number' && Number.isFinite(record.verificationScore)
        ? record.verificationScore
        : undefined
  }
}

export function getReferenceDiscoveryJournalName(item: ReferenceDiscoveryItem): string {
  const journalName = normalizeText(item.journalMetrics?.journalName) || normalizeText(item.venue)
  if (!journalName || /^arxiv$/i.test(journalName)) {
    return ''
  }
  return journalName
}

export function hasDisplayableJournalMetrics(metrics?: ReferenceDiscoveryJournalMetrics): boolean {
  if (!metrics) {
    return false
  }

  return Boolean(
    metrics.impactFactor != null ||
      normalizeText(metrics.majorCategory) ||
      normalizeText(metrics.majorQuartile) ||
      normalizeText(metrics.jcrQuartile) ||
      normalizeText(metrics.webOfScience) ||
      metrics.subjectQuartiles?.some((entry) => normalizeText(entry.category) && normalizeText(entry.quartile))
  )
}

export async function enrichReferenceDiscoveryJournalMetrics(
  items: ReferenceDiscoveryItem[]
): Promise<ReferenceDiscoveryItem[]> {
  const journalNames = Array.from(new Set(items.map(getReferenceDiscoveryJournalName).filter(Boolean)))
  if (journalNames.length === 0) {
    return items
  }

  try {
    const candidates: JournalRecommendationCandidate[] = journalNames.map((journal) => ({ journal }))
    const resolved = await resolveJournalRecommendations(candidates)
    if (!resolved.matched.length) {
      return items
    }

    const metricsByJournalName = new Map<string, ReferenceDiscoveryJournalMetrics>()
    const usedJournalIds = new Set<string>()

    for (const journalName of journalNames) {
      const matchedRecord = resolved.matched.find((record) => {
        if (usedJournalIds.has(record.journalId)) {
          return false
        }
        return isLikelyDatabaseJournalNameMatch(journalName, record.journal)
      })

      if (matchedRecord) {
        usedJournalIds.add(matchedRecord.journalId)
        metricsByJournalName.set(
          normalizeJournalKey(journalName),
          buildMetricsFromJournalRecord(matchedRecord, journalName)
        )
      }
    }

    return items.map((item) => {
      const journalName = getReferenceDiscoveryJournalName(item)
      const metrics = journalName ? metricsByJournalName.get(normalizeJournalKey(journalName)) : undefined
      if (!metrics) {
        return item
      }

      return {
        ...item,
        journalMetrics: {
          ...metrics,
          ...item.journalMetrics,
          subjectQuartiles: item.journalMetrics?.subjectQuartiles?.length
            ? item.journalMetrics.subjectQuartiles
            : metrics.subjectQuartiles
        }
      }
    })
  } catch (error) {
    logger.warn('Failed to enrich reference discovery journal metrics', {
      journalCount: journalNames.length,
      error: error instanceof Error ? error.message : String(error)
    })
    return items
  }
}
