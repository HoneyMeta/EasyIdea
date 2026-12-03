import { ArrowLeft, SpinnerGap } from '@phosphor-icons/react'
import { Navbar, NavbarCenter } from '@renderer/components/app/Navbar'
import { useProject } from '@renderer/hooks/useProjects'
import { BUILTIN_JOURNALS_WORKFLOW_SKILL } from '@renderer/services/BuiltInSkillService'
import { loggerService } from '@renderer/services/LoggerService'
import { Alert, Button, Card, Descriptions, Empty, Space, Splitter, Tag } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams } from 'react-router-dom'
import styled, { css } from 'styled-components'

import ModuleChatPanel, { type ModuleChatPanelHandle } from '../shared/ModuleChatPanel'
import { useDeferredModuleChatSend } from '../shared/useDeferredModuleChatSend'
import { getJournalDetail, hasJournalAccessToken, type JournalRecord } from './journalDataService'
import { getCachedJournalRecord, mergeJournalRecommendationFields } from './journalViewState'

const logger = loggerService.withContext('JournalDetailPage')

interface JournalDetailPageContentProps {
  projectId?: string
  journalId?: string
}

function getJournalSubjectEntries(journal: JournalRecord | null): Array<{ category: string; quartile?: string }> {
  if (!journal) return []

  return [
    { category: journal.subject1, quartile: journal.subject1Quartile },
    { category: journal.subject2, quartile: journal.subject2Quartile },
    { category: journal.subject3, quartile: journal.subject3Quartile },
    { category: journal.subject4, quartile: journal.subject4Quartile },
    { category: journal.subject5, quartile: journal.subject5Quartile },
    { category: journal.subject6, quartile: journal.subject6Quartile }
  ]
    .map((entry) => ({ category: (entry.category || '').trim(), quartile: (entry.quartile || '').trim() || undefined }))
    .filter((entry) => Boolean(entry.category))
}

function isTruthyDisplay(value?: string | null): boolean {
  const normalized = (value || '').trim().toLowerCase()
  return ['yes', 'y', 'true', '1', '是', '有', 'oa', '开放获取', 'top', 'review'].some((item) =>
    normalized.includes(item)
  )
}

function formatCasQuartileLabel(value?: string | null, fallback = '-'): string {
  const normalized = (value || '').trim()
  if (!normalized || normalized === '-') return fallback

  let compact = normalized.startsWith('中科院') ? normalized.slice(3).trim() : normalized

  if (compact.startsWith('一区')) compact = `1${compact.slice(2)}`
  else if (compact.startsWith('二区')) compact = `2${compact.slice(2)}`
  else if (compact.startsWith('三区')) compact = `3${compact.slice(2)}`
  else if (compact.startsWith('四区')) compact = `4${compact.slice(2)}`

  const digitMatch = compact.match(/^([1-4])(区)?(.*)$/)
  if (digitMatch) {
    const [, quartile, , rawSuffix] = digitMatch
    const suffix = (rawSuffix || '').trim()
    return `中科院${quartile}区${suffix ? ` ${suffix}` : ''}`
  }

  if (compact.includes('区')) {
    return compact.startsWith('中科院') ? compact : `中科院${compact}`
  }

  return normalized.startsWith('中科院') ? normalized : `中科院${normalized}`
}

function formatSubjectQuartileLabel(value?: string | null, fallback = '-'): string {
  const normalized = (value || '').trim()
  if (!normalized || normalized === '-') return fallback

  if (/^[一二三四]区/.test(normalized)) return normalized

  const digitMatch = normalized.match(/^([1-4])(区)?(.*)$/)
  if (digitMatch) {
    const [, quartile, hasSuffix, rawSuffix] = digitMatch
    if (hasSuffix) return normalized
    return `${quartile}区${rawSuffix || ''}`.trim()
  }

  return normalized
}

function getQuartileBucket(value?: string | null): string | null {
  const normalized = (value || '').trim()
  if (!normalized) return null

  const digitMatch = normalized.match(/^Q?([1-4])(区)?/i)
  if (digitMatch) return digitMatch[1]

  const chineseMatch = normalized.match(/^([一二三四])区?/)
  if (!chineseMatch) return null

  return (
    {
      一: '1',
      二: '2',
      三: '3',
      四: '4'
    }[chineseMatch[1]] || null
  )
}

function getSubjectQuartileLabels(journal: JournalRecord | null): string[] {
  if (!journal) return []

  const values = [
    journal.subject1Quartile,
    journal.subject2Quartile,
    journal.subject3Quartile,
    journal.subject4Quartile,
    journal.subject5Quartile,
    journal.subject6Quartile
  ]
    .map((value) => getQuartileBucket(value))
    .filter((value): value is string => Boolean(value))

  return [...new Set(values)].sort((left, right) => Number(left) - Number(right)).map((value) => `${value}区`)
}

function formatSubjectQuartileSummary(journal: JournalRecord | null, fallback = '-'): string {
  const labels = getSubjectQuartileLabels(journal)
  return labels.length > 0 ? labels.join(' / ') : fallback
}

function splitWosLabels(value?: string | null): string[] {
  const source = (value || '').toUpperCase()
  return ['SCIE', 'SSCI', 'AHCI', 'ESCI'].filter((item) => source.includes(item))
}

function getJournalOfficialLinks(journal: JournalRecord | null): NonNullable<JournalRecord['officialLinks']> {
  return journal && Array.isArray(journal.officialLinks) ? journal.officialLinks.filter((link) => link.url?.trim()) : []
}

function buildOfficialWebsiteSearchPrompt(journal: JournalRecord): string {
  const issnLine = journal.issnCombined || [journal.issn, journal.eissn].filter(Boolean).join(' / ') || '-'

  return [
    '你现在在 journals 详情页为单本期刊搜索官网。',
    `目标期刊：${journal.journal}`,
    `Journal ID：${journal.journalId}`,
    `ISSN/EISSN：${issnLine}`,
    `JCR 学科：${journal.jcrCategory2024 || '-'}`,
    `中科院大类：${journal.majorCategory || '-'}`,
    '必须遵守 OpenCode Only：直接调用可用 MCP 工具，不要输出 legacy tool_calls JSON。',
    '请调用 journals_search_official_site，优先搜索官网、投稿入口、Author Guidelines 或 Instructions for Authors。',
    'MCP 工具只负责确定性搜索和回显，不会在工具内部做 AI 推理；可信性判断由当前 OpenCode 会话完成。',
    '最终请用 Markdown 链接回显可信官网，例如 [官网](https://...)；若结果不确定，明确标注“待核实”。',
    '不要启动投稿自动化，不要打开旧 AI 投递流程，不要尝试自动填写投稿表单。'
  ].join('\n\n')
}

export const JournalDetailPageContent: FC<JournalDetailPageContentProps> = ({
  projectId: providedProjectId,
  journalId: providedJournalId
}) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const routeParams = useParams<{ id: string; journalId: string }>()
  const id = providedProjectId ?? routeParams.id
  const journalId = providedJournalId ?? routeParams.journalId
  const { project } = useProject(id)
  const [authVersion, setAuthVersion] = useState(0)
  const [journal, setJournal] = useState<JournalRecord | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const chatPanelRef = useRef<ModuleChatPanelHandle>(null)
  const { queueInternalTask: queueInternalModuleTask } = useDeferredModuleChatSend({
    chatPanelRef,
    ready: true
  })

  useEffect(() => {
    const handleAuthUpdated = () => {
      setAuthVersion((value) => value + 1)
    }

    window.addEventListener('easyidea-auth-updated', handleAuthUpdated)
    return () => window.removeEventListener('easyidea-auth-updated', handleAuthUpdated)
  }, [])

  const isAuthenticated = hasJournalAccessToken()

  const loadJournal = useCallback(async () => {
    if (!journalId || !isAuthenticated) {
      setJournal(null)
      return
    }

    setLoading(true)
    setLoadError(null)
    try {
      const record = await getJournalDetail(journalId)
      const cachedRecord = id ? getCachedJournalRecord(id, journalId) : null
      setJournal(mergeJournalRecommendationFields(record, cachedRecord))
    } catch (error) {
      logger.error('Failed to load journal detail', error as Error)
      setLoadError(error instanceof Error ? error.message : t('journals.detail.load_failed'))
      setJournal(null)
    } finally {
      setLoading(false)
    }
  }, [id, journalId, isAuthenticated, t])

  useEffect(() => {
    void loadJournal()
  }, [authVersion, loadJournal])

  const subjectEntries = useMemo(() => getJournalSubjectEntries(journal), [journal])
  const subjectQuartileSummary = useMemo(() => formatSubjectQuartileSummary(journal), [journal])
  const officialLinks = useMemo(() => getJournalOfficialLinks(journal), [journal])

  const handleSearchOfficialWebsite = useCallback(() => {
    if (!id || !journal) {
      return
    }

    queueInternalModuleTask(
      t('journals.common.search_official_task', { journal: journal.journal }),
      buildOfficialWebsiteSearchPrompt(journal),
      {
        includeCurrentContext: true,
        selectedSkills: [BUILTIN_JOURNALS_WORKFLOW_SKILL]
      }
    )
  }, [id, journal, queueInternalModuleTask, t])

  return (
    <PageScope>
      <Navbar style={{ paddingTop: 8, paddingBottom: 8 }}>
        <NavbarCenter style={{ justifyContent: 'space-between', gap: 16 }}>
          <NavLeft>
            <Button icon={<ArrowLeft size={16} />} onClick={() => navigate(`/project/${id}/journals`)}>
              {t('journals.detail.back_to_search')}
            </Button>
            <TitleBlock>
              <Title>{journal?.journal || t('journals.detail.page_title')}</Title>
              <SubTitle>{project?.name || t('journals.common.current_project')}</SubTitle>
            </TitleBlock>
          </NavLeft>
          <Space>
            {journal?.databaseVerified && <Tag color="blue">{t('journals.detail.database_verified')}</Tag>}
            {journal?.verificationSource === 'database_fuzzy' && (
              <Tag color="gold">{t('journals.detail.fuzzy_matched')}</Tag>
            )}
          </Space>
        </NavbarCenter>
      </Navbar>

      <Container>
        <Splitter style={{ height: '100%', width: '100%' }}>
          <Splitter.Panel defaultSize="65%" min="45%" max="80%">
            <Pane>
              <PageNoticeWrap>
                <Alert type="warning" showIcon message={t('journals.detail.network_notice')} />
              </PageNoticeWrap>
              {!isAuthenticated ? (
                <Card size="small">
                  <Alert type="warning" showIcon message={t('journals.detail.login_required')} />
                </Card>
              ) : loading ? (
                <CenteredCard>
                  <SpinnerGap size={28} />
                </CenteredCard>
              ) : loadError ? (
                <Card size="small">
                  <Alert type="error" showIcon message={loadError} />
                </Card>
              ) : !journal ? (
                <Card size="small">
                  <Empty description={t('journals.detail.not_found')} />
                </Card>
              ) : (
                <GradientCard>
                  <CardInner>
                    <HeroRow>
                      <div>
                        <HeroTitle>{journal.journal}</HeroTitle>
                        <HeroDescription>{t('journals.detail.hero_description')}</HeroDescription>
                      </div>
                      <Space>
                        {journal.recommendationScore != null && (
                          <Tag color="purple">
                            {t('journals.common.match_score', { score: journal.recommendationScore })}
                          </Tag>
                        )}
                        {officialLinks.length === 0 && (
                          <Button
                            data-testid="journal-detail-ai-official-search-btn"
                            aria-label={t('journals.common.ai_search_official')}
                            onClick={() => handleSearchOfficialWebsite()}>
                            {t('journals.common.ai_search_official')}
                          </Button>
                        )}
                      </Space>
                    </HeroRow>

                    <Descriptions bordered size="small" column={2} style={{ marginTop: 16 }}>
                      <Descriptions.Item label={t('journals.common.cas_major_label')}>
                        {formatCasQuartileLabel(journal.majorQuartile)}
                      </Descriptions.Item>
                      <Descriptions.Item label={t('journals.common.cas_subject_label')}>
                        {subjectQuartileSummary}
                      </Descriptions.Item>
                      <Descriptions.Item label={t('journals.detail.is_top')}>
                        {isTruthyDisplay(journal.top) ? 'Top' : '-'}
                      </Descriptions.Item>
                      <Descriptions.Item label={t('journals.detail.wos_index_type')}>
                        {splitWosLabels(journal.webOfScience).join(' / ') || journal.webOfScience || '-'}
                      </Descriptions.Item>
                      <Descriptions.Item label={t('journals.common.jcr_quartile')}>
                        {journal.jcrQuartile2024 || '-'}
                      </Descriptions.Item>
                      <Descriptions.Item label={t('journals.common.jcr_category')}>
                        {journal.jcrCategory2024 || '-'}
                      </Descriptions.Item>
                      <Descriptions.Item label="IF">{journal.jif2024 ?? '-'}</Descriptions.Item>
                      <Descriptions.Item label={t('journals.common.year')}>{journal.year || '-'}</Descriptions.Item>
                      <Descriptions.Item label="ISSN/EISSN">{journal.issnCombined || '-'}</Descriptions.Item>
                      <Descriptions.Item label="Open Access">{journal.openAccess || '-'}</Descriptions.Item>
                      <Descriptions.Item label="OAJ">{journal.oaIndexed || '-'}</Descriptions.Item>
                      <Descriptions.Item label="Review">{journal.review || '-'}</Descriptions.Item>
                      <Descriptions.Item label={t('journals.common.cas_major_category')}>
                        {journal.majorCategory || '-'}
                      </Descriptions.Item>
                    </Descriptions>

                    {journal.metricHistory && journal.metricHistory.length > 0 && (
                      <Block>
                        <SectionTitle>{t('journals.detail.history_title')}</SectionTitle>
                        <HistoryGrid>
                          {journal.metricHistory.map((item) => (
                            <HistoryCard key={`${journal.journalId}-${item.year}-${item.jcrYear || 'jcr'}`}>
                              <HistoryTitle>{t('journals.detail.history_year', { year: item.year })}</HistoryTitle>
                              <HistoryLine>{formatCasQuartileLabel(item.majorQuartile)}</HistoryLine>
                              <HistoryLine>
                                {splitWosLabels(item.webOfScience).join(' / ') ||
                                  item.webOfScience ||
                                  t('journals.detail.wos_unknown')}
                              </HistoryLine>
                              <HistoryLine>{`JCR ${item.jcrQuartile || '-'} | IF ${item.jif ?? '-'}`}</HistoryLine>
                              <HistoryLine>
                                {isTruthyDisplay(item.top)
                                  ? t('journals.detail.top_journal')
                                  : t('journals.detail.non_top')}
                              </HistoryLine>
                            </HistoryCard>
                          ))}
                        </HistoryGrid>
                      </Block>
                    )}

                    {officialLinks.length > 0 && (
                      <Block>
                        <SectionTitle>{t('journals.common.official_entry')}</SectionTitle>
                        <LinkRow>
                          {officialLinks.map((link) => (
                            <ExternalLink
                              key={`${journal.journalId}-${link.url}`}
                              href={link.url}
                              target="_blank"
                              rel="noreferrer">
                              {link.label}
                            </ExternalLink>
                          ))}
                        </LinkRow>
                      </Block>
                    )}

                    {journal.recommendationReason && (
                      <Block>
                        <SectionTitle>{t('journals.common.recommendation_reason')}</SectionTitle>
                        <ReasonItem>{journal.recommendationReason}</ReasonItem>
                      </Block>
                    )}

                    {journal.recommendationEvidence && journal.recommendationEvidence.length > 0 && (
                      <Block>
                        <SectionTitle>{t('journals.common.recommendation_evidence')}</SectionTitle>
                        {journal.recommendationEvidence.map((item) => (
                          <ReasonItem key={item}>{item}</ReasonItem>
                        ))}
                      </Block>
                    )}

                    {subjectEntries.length > 0 && (
                      <Block>
                        <SectionTitle>{t('journals.common.cas_subject_label')}</SectionTitle>
                        <Space size={[8, 8]} wrap>
                          {subjectEntries.map((entry) => (
                            <Tag key={`${entry.category}-${entry.quartile || 'none'}`} color="purple">
                              {entry.quartile
                                ? `${entry.category} (${formatSubjectQuartileLabel(entry.quartile)})`
                                : entry.category}
                            </Tag>
                          ))}
                        </Space>
                      </Block>
                    )}
                  </CardInner>
                </GradientCard>
              )}
            </Pane>
          </Splitter.Panel>

          <Splitter.Panel defaultSize="35%" min="20%" max="55%">
            {isAuthenticated ? (
              <ModuleChatPanel
                ref={chatPanelRef}
                projectId={id || ''}
                moduleType="journals"
                quickPhrases={[
                  {
                    label: t('journals.detail.phrase_analyze_match'),
                    prompt: '请分析该期刊与当前项目方向的匹配度、优势与风险。'
                  },
                  {
                    label: t('journals.detail.phrase_worth_submit'),
                    prompt: '请判断该期刊是否值得优先投稿，并给出原因。'
                  },
                  {
                    label: t('journals.detail.phrase_improve_strategy'),
                    prompt: '请结合当前期刊特点，为我给出更稳妥的投稿策略。'
                  }
                ]}
                selectedContext={
                  journal
                    ? [
                        {
                          id: journal.journalId,
                          label: `${journal.journal} | IF ${journal.jif2024 ?? '-'} | ${journal.jcrQuartile2024 || t('journals.common.jcr_unknown')}`,
                          type: 'custom'
                        }
                      ]
                    : []
                }
                selectedContextTitle={t('journals.detail.current_journal')}
              />
            ) : (
              <Card size="small">
                <Alert type="warning" showIcon message={t('journals.detail.login_required')} />
              </Card>
            )}
          </Splitter.Panel>
        </Splitter>
      </Container>
    </PageScope>
  )
}

const JournalDetailPage: FC = () => <JournalDetailPageContent />

export default JournalDetailPage

const detailThemeScope = css`
  --journal-detail-shell-background:
    radial-gradient(circle at 8% 10%, rgba(255, 182, 193, 0.14), transparent 24%),
    radial-gradient(circle at 92% 12%, rgba(125, 211, 252, 0.16), transparent 26%),
    linear-gradient(180deg, rgba(255, 255, 255, 0.56), rgba(248, 250, 252, 0.78));
  --journal-detail-card-background:
    radial-gradient(circle at top left, rgba(125, 211, 252, 0.2), transparent 32%),
    radial-gradient(circle at top right, rgba(168, 85, 247, 0.16), transparent 35%),
    linear-gradient(135deg, rgba(255, 255, 255, 0.96), rgba(245, 247, 255, 0.88));
  --journal-detail-card-border: rgba(255, 255, 255, 0.6);
  --journal-detail-card-shadow: 0 18px 40px rgba(15, 23, 42, 0.08);
  --journal-detail-section-background: rgba(255, 255, 255, 0.42);
  --journal-detail-section-muted-background: rgba(248, 250, 252, 0.72);
  --journal-detail-section-border: rgba(203, 213, 225, 0.52);
  --journal-detail-history-background: rgba(104, 94, 255, 0.06);
  --journal-detail-history-border: rgba(104, 94, 255, 0.1);
  --journal-detail-reason-background: rgba(104, 94, 255, 0.08);
  --journal-detail-reason-border: rgba(104, 94, 255, 0.12);
  --journal-detail-link-background: rgba(59, 130, 246, 0.1);
  --journal-detail-link-border: rgba(59, 130, 246, 0.18);
  --journal-detail-link-hover-background: rgba(59, 130, 246, 0.16);
  --journal-detail-link-color: var(--color-primary);

  body[theme-mode='dark'] & {
    --journal-detail-shell-background:
      radial-gradient(circle at 8% 8%, rgba(236, 72, 153, 0.09), transparent 24%),
      radial-gradient(circle at 92% 10%, rgba(16, 185, 129, 0.1), transparent 26%),
      radial-gradient(circle at 50% 100%, rgba(59, 130, 246, 0.1), transparent 34%),
      linear-gradient(180deg, rgba(7, 16, 24, 0.98) 0%, rgba(11, 19, 32, 0.98) 44%, rgba(15, 24, 40, 0.98) 100%);
    --journal-detail-card-background:
      radial-gradient(circle at top left, rgba(59, 130, 246, 0.18), transparent 35%),
      radial-gradient(circle at top right, rgba(168, 85, 247, 0.14), transparent 38%),
      linear-gradient(135deg, rgba(12, 18, 28, 0.98), rgba(18, 26, 39, 0.96));
    --journal-detail-card-border: rgba(148, 163, 184, 0.18);
    --journal-detail-card-shadow: 0 24px 56px rgba(2, 6, 23, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.04);
    --journal-detail-section-background: rgba(15, 23, 42, 0.58);
    --journal-detail-section-muted-background: rgba(30, 41, 59, 0.76);
    --journal-detail-section-border: rgba(148, 163, 184, 0.18);
    --journal-detail-history-background: linear-gradient(135deg, rgba(30, 41, 59, 0.72), rgba(15, 23, 42, 0.62));
    --journal-detail-history-border: rgba(129, 140, 248, 0.18);
    --journal-detail-reason-background: linear-gradient(135deg, rgba(15, 23, 42, 0.76), rgba(16, 33, 52, 0.62));
    --journal-detail-reason-border: rgba(96, 165, 250, 0.18);
    --journal-detail-link-background: rgba(30, 41, 59, 0.78);
    --journal-detail-link-border: rgba(96, 165, 250, 0.24);
    --journal-detail-link-hover-background: rgba(37, 99, 235, 0.2);
    --journal-detail-link-color: #bfdbfe;
  }

  .ant-empty-description { color: var(--color-text-3); }

  .ant-descriptions.ant-descriptions-bordered > .ant-descriptions-view {
    border-color: var(--journal-detail-section-border); background: var(--journal-detail-section-background);
    overflow: hidden;
  }

  .ant-descriptions.ant-descriptions-bordered .ant-descriptions-item-label,
  .ant-descriptions.ant-descriptions-bordered .ant-descriptions-item-content {
    border-color: var(--journal-detail-section-border);
  }

  .ant-descriptions.ant-descriptions-bordered .ant-descriptions-item-label {
    background: var(--journal-detail-section-muted-background); color: var(--color-text-2);
  }

  .ant-descriptions.ant-descriptions-bordered .ant-descriptions-item-content {
    background: transparent; color: var(--color-text);
  }
`

const PageScope = styled.div`
  ${detailThemeScope}
  min-height: 0; flex: 1; display: flex; flex-direction: column;
  background: var(--journal-detail-shell-background);
`

const PageNoticeWrap = styled.div`
  padding: 10px 18px 0;
`

const Container = styled.div`
  width: 100%; min-width: 0; flex: 1; min-height: 0; padding: 18px; display: flex; flex-direction: column;
  overflow: hidden;
`

const Pane = styled.div`
  height: 100%; min-width: 0; overflow: hidden;
`

const CenteredCard = styled.div`
  min-height: 240px; display: flex; align-items: center; justify-content: center;
`

const GradientCard = styled.div`
  min-width: 0; border-radius: 24px; height: 100%; overflow: auto;
  background: var(--journal-detail-card-background); border: 1px solid var(--journal-detail-card-border);
  box-shadow: var(--journal-detail-card-shadow);
`

const CardInner = styled.div`
  min-width: 0; padding: 22px; color: var(--color-text); user-select: text;
`

const HeroRow = styled.div`
  display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap;
`

const HeroTitle = styled.div`
  font-size: 24px; font-weight: 700; color: var(--color-text); word-break: break-word; user-select: text;
`

const HeroDescription = styled.div`
  margin-top: 8px; color: var(--color-text-2); line-height: 1.8; user-select: text;
`

const Block = styled.div`
  margin-top: 18px;
`

const LinkRow = styled.div`
  display: flex; flex-wrap: wrap; gap: 10px;
`

const ExternalLink = styled.a`
  display: inline-flex; align-items: center; padding: 8px 12px; border-radius: 999px;
  background: var(--journal-detail-link-background); border: 1px solid var(--journal-detail-link-border);
  color: var(--journal-detail-link-color); font-weight: 600; text-decoration: none;

  &:hover { background: var(--journal-detail-link-hover-background); }
`

const HistoryGrid = styled.div`
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px;

  @media (max-width: 1200px) { grid-template-columns: repeat(2, minmax(0, 1fr)); }

  @media (max-width: 800px) { grid-template-columns: minmax(0, 1fr); }
`

const HistoryCard = styled.div`
  padding: 14px; border-radius: 16px; background: var(--journal-detail-history-background);
  border: 1px solid var(--journal-detail-history-border); user-select: text;
`

const HistoryTitle = styled.div`
  font-size: 14px; font-weight: 700; color: var(--color-text-1); margin-bottom: 8px; user-select: text;
`

const HistoryLine = styled.div`
  color: var(--color-text-2); line-height: 1.7; user-select: text;

  & + & { margin-top: 4px; }
`

const SectionTitle = styled.div`
  margin-bottom: 10px; font-size: 15px; font-weight: 700; color: var(--color-text);
`

const ReasonItem = styled.div`
  padding: 10px 12px; border-radius: 14px; background: var(--journal-detail-reason-background);
  border: 1px solid var(--journal-detail-reason-border); color: var(--color-text-2); line-height: 1.6;
  user-select: text;

  & + & { margin-top: 8px; }
`

const NavLeft = styled.div`
  display: flex; align-items: center; gap: 12px; min-width: 0;
`

const TitleBlock = styled.div`
  display: flex; flex-direction: column; min-width: 0;
`

const Title = styled.div`
  font-size: 16px; font-weight: 700; color: var(--color-text);
`

const SubTitle = styled.div`
  font-size: 13px; color: var(--color-text-2);
`
