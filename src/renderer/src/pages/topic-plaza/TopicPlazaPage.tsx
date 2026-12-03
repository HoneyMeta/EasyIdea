import {
  ArrowLeftOutlined,
  CloseOutlined,
  DownloadOutlined,
  LikeFilled,
  LikeOutlined,
  ReloadOutlined,
  StarFilled,
  StarOutlined
} from '@ant-design/icons'
import { loggerService } from '@logger'
import TopicPlazaService, { type DownloadQuota, type PlazaTopic } from '@renderer/services/TopicPlazaService'
import { App, Button, Input, Modal, Pagination, Segmented, Select, Space, Spin, Tag, Tooltip } from 'antd'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import styled from 'styled-components'

import { CompassMark, IdeaConstellation, PlazaEmptyArt } from './plazaArt'

const logger = loggerService.withContext('TopicPlazaPage')

const PAGE_SIZE = 12

type SortKey = 'createdAt' | 'downloads' | 'likeCount'

type PlazaView = 'all' | 'favorites'

function formatDate(value?: string | null): string {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const TopicPlazaPage = () => {
  const navigate = useNavigate()
  const { t } = useTranslation()
  const { message, modal } = App.useApp()
  const sortOptions = useMemo(
    () => [
      { label: t('topicPlaza.sortNewest'), value: 'createdAt' as SortKey },
      { label: t('topicPlaza.sortHottest'), value: 'downloads' as SortKey },
      { label: t('topicPlaza.sortMostLiked'), value: 'likeCount' as SortKey }
    ],
    [t]
  )

  const [topics, setTopics] = useState<PlazaTopic[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [view, setView] = useState<PlazaView>('all')
  const [search, setSearch] = useState('')
  const [sortBy, setSortBy] = useState<SortKey>('createdAt')
  const [activeTags, setActiveTags] = useState<string[]>([])
  const [allTags, setAllTags] = useState<string[]>([])
  const [quota, setQuota] = useState<DownloadQuota | null>(null)
  const [detail, setDetail] = useState<PlazaTopic | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const loggedIn = TopicPlazaService.isLoggedIn()

  const loadTopics = useCallback(async () => {
    setLoading(true)
    try {
      const result =
        view === 'favorites'
          ? await TopicPlazaService.listFavorites({ page, pageSize: PAGE_SIZE })
          : await TopicPlazaService.list({
              page,
              pageSize: PAGE_SIZE,
              search: search || undefined,
              sortBy,
              sortOrder: 'desc',
              tags: activeTags.length ? activeTags : undefined
            })
      setTopics(result.data)
      setTotal(result.pagination.total)
    } catch (error) {
      logger.warn('Failed to load topics', error as Error)
      message.error(t(view === 'favorites' ? 'topicPlaza.msgLoadFavFailed' : 'topicPlaza.msgLoadFailed'))
    } finally {
      setLoading(false)
    }
  }, [view, page, search, sortBy, activeTags, message, t])

  const handleViewChange = useCallback(
    (next: PlazaView) => {
      if (next === 'favorites' && !TopicPlazaService.isLoggedIn()) {
        message.warning(t('topicPlaza.msgLoginForFavorites'))
        return
      }
      setPage(1)
      setView(next)
    },
    [message, t]
  )

  useEffect(() => {
    void loadTopics()
  }, [loadTopics])

  useEffect(() => {
    void TopicPlazaService.getTags()
      .then(setAllTags)
      .catch(() => undefined)
    if (loggedIn) {
      void TopicPlazaService.getQuota()
        .then(setQuota)
        .catch(() => undefined)
    }
  }, [loggedIn])

  const requireLogin = useCallback((): boolean => {
    if (!TopicPlazaService.isLoggedIn()) {
      message.warning(t('topicPlaza.msgLoginRequired'))
      return false
    }
    return true
  }, [message, t])

  const patchTopic = useCallback((id: string, patch: Partial<PlazaTopic>) => {
    setTopics((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)))
    setDetail((prev) => (prev && prev.id === id ? { ...prev, ...patch } : prev))
  }, [])

  const handleLike = useCallback(
    async (topic: PlazaTopic) => {
      if (!requireLogin()) return
      try {
        const { liked, likes } = await TopicPlazaService.toggleLike(topic.id)
        patchTopic(topic.id, { liked, likes })
      } catch (error) {
        message.error((error as Error).message || t('topicPlaza.msgActionFailed'))
      }
    },
    [requireLogin, patchTopic, message, t]
  )

  const handleFavorite = useCallback(
    async (topic: PlazaTopic) => {
      if (!requireLogin()) return
      try {
        const { favored, favorites } = await TopicPlazaService.toggleFavorite(topic.id)
        patchTopic(topic.id, { favored, favorites })
        // 收藏列表里取消收藏 → 该卡片移出列表
        if (!favored && view === 'favorites') {
          setTopics((prev) => prev.filter((item) => item.id !== topic.id))
          setTotal((prev) => Math.max(0, prev - 1))
        }
      } catch (error) {
        message.error((error as Error).message || t('topicPlaza.msgActionFailed'))
      }
    },
    [requireLogin, patchTopic, message, view, t]
  )

  const handleDownload = useCallback(
    async (topic: PlazaTopic) => {
      if (!requireLogin()) return
      setBusyId(topic.id)
      const hide = message.loading(t('topicPlaza.msgDownloading'), 0)
      try {
        const { project, remaining } = await TopicPlazaService.downloadAndImport(topic.id)
        patchTopic(topic.id, { downloads: topic.downloads + 1 })
        setQuota((prev) => (prev ? { ...prev, used: prev.used + 1, remaining } : prev))
        hide()
        setDetail(null) // 关闭详情弹窗，避免「打开项目」后它仍残留
        modal.confirm({
          title: t('topicPlaza.msgDownloadDoneTitle'),
          content: t('topicPlaza.msgDownloadDoneContent', { name: topic.name, remaining }),
          okText: t('topicPlaza.msgOpenProject'),
          cancelText: t('topicPlaza.msgLater'),
          onOk: () => navigate(`/project/${project.id}`)
        })
      } catch (error) {
        hide()
        const err = error as { code?: string; message?: string }
        if (err.code === 'DAILY_LIMIT_REACHED') {
          message.warning(err.message || t('topicPlaza.msgLimitReached'))
        } else {
          message.error(err.message || t('topicPlaza.msgDownloadFailed'))
        }
      } finally {
        setBusyId(null)
      }
    },
    [requireLogin, patchTopic, message, modal, navigate, t]
  )

  const DEFAULT_LIMIT = 6
  const quotaText = useMemo(() => {
    if (!loggedIn) return t('topicPlaza.quotaLoginFirst', { limit: DEFAULT_LIMIT })
    if (!quota) return t('topicPlaza.quotaPerDay', { limit: DEFAULT_LIMIT })
    return t('topicPlaza.quotaRemaining', { remaining: quota.remaining, limit: quota.limit })
  }, [loggedIn, quota, t])

  return (
    <Page>
      <Hero>
        <HeroDeco>
          <IdeaConstellation width={260} height={150} stroke="rgba(16,185,129,0.26)" dot="rgba(16,185,129,0.42)" />
        </HeroDeco>
        <BackBtn type="button" onClick={() => navigate('/projects')} aria-label={t('topicPlaza.back')}>
          <ArrowLeftOutlined />
        </BackBtn>
        <HeroBadge>
          <CompassMark size={32} stroke="rgba(255,255,255,0.8)" />
        </HeroBadge>
        <HeroText>
          <HeroEyebrow>{t('topicPlaza.eyebrow')}</HeroEyebrow>
          <Title>{t('topicPlaza.title')}</Title>
          <Subtitle>{t('topicPlaza.subtitle')}</Subtitle>
        </HeroText>
        <HeroRight>
          <QuotaPill>{quotaText}</QuotaPill>
          <Button shape="round" icon={<ReloadOutlined />} onClick={() => void loadTopics()} loading={loading}>
            {t('topicPlaza.refresh')}
          </Button>
        </HeroRight>
      </Hero>

      <Toolbar>
        <Segmented
          value={view}
          onChange={(value) => handleViewChange(value as PlazaView)}
          options={[
            { label: t('topicPlaza.viewAll'), value: 'all' },
            { label: t('topicPlaza.viewFavorites'), value: 'favorites', icon: <StarOutlined /> }
          ]}
        />
        {view === 'all' && (
          <>
            <Input.Search
              allowClear
              placeholder={t('topicPlaza.searchPlaceholder')}
              style={{ maxWidth: 340 }}
              onSearch={(value) => {
                setPage(1)
                setSearch(value.trim())
              }}
            />
            <Segmented
              options={sortOptions}
              value={sortBy}
              onChange={(value) => {
                setPage(1)
                setSortBy(value as SortKey)
              }}
            />
            {allTags.length > 0 && (
              <Select
                mode="multiple"
                allowClear
                placeholder={t('topicPlaza.tagFilter')}
                style={{ minWidth: 200 }}
                value={activeTags}
                onChange={(values) => {
                  setPage(1)
                  setActiveTags(values)
                }}
                options={allTags.map((tag) => ({ label: tag, value: tag }))}
              />
            )}
          </>
        )}
      </Toolbar>

      <Spin spinning={loading}>
        {topics.length === 0 && !loading ? (
          <EmptyWrap>
            <PlazaEmptyArt />
            <EmptyTitle>
              {view === 'favorites'
                ? t('topicPlaza.emptyFavTitle')
                : search || activeTags.length
                  ? t('topicPlaza.emptySearchTitle')
                  : t('topicPlaza.emptyOfficialTitle')}
            </EmptyTitle>
            <EmptyText>
              {view === 'favorites'
                ? t('topicPlaza.emptyFavText')
                : search || activeTags.length
                  ? t('topicPlaza.emptySearchText')
                  : t('topicPlaza.emptyOfficialText')}
            </EmptyText>
          </EmptyWrap>
        ) : (
          <Grid>
            {topics.map((topic) => (
              <Card key={topic.id} onClick={() => setDetail(topic)}>
                <Cover style={{ backgroundImage: topic.cover ? `url(${topic.cover})` : undefined }}>
                  {!topic.cover && <CoverFallback>{topic.name.slice(0, 2)}</CoverFallback>}
                  {topic.source === 'OFFICIAL' && <OfficialBadge>{t('topicPlaza.official')}</OfficialBadge>}
                </Cover>
                <CardBody>
                  <CardName title={topic.name}>{topic.name}</CardName>
                  <Tooltip title={topic.summary} placement="top" mouseEnterDelay={0.4}>
                    <CardSummary>{topic.summary}</CardSummary>
                  </Tooltip>
                  {topic.tags.length > 0 && (
                    <DirRow>
                      {topic.tags.slice(0, 4).map((tag) => (
                        <DirTag
                          key={tag}
                          title={tag}
                          onClick={(e) => {
                            e.stopPropagation()
                            setView('all')
                            setPage(1)
                            setActiveTags((prev) => (prev.includes(tag) ? prev : [...prev, tag]))
                          }}>
                          {tag}
                        </DirTag>
                      ))}
                      {topic.tags.length > 4 && <DirTag $muted>+{topic.tags.length - 4}</DirTag>}
                    </DirRow>
                  )}
                  {formatDate(topic.publishedAt ?? topic.createdAt) && (
                    <CardDate>
                      {t('topicPlaza.publishedAt', { date: formatDate(topic.publishedAt ?? topic.createdAt) })}
                    </CardDate>
                  )}
                  <CardFooter onClick={(e) => e.stopPropagation()}>
                    <Space size={4}>
                      <Tooltip title={t('topicPlaza.like')}>
                        <IconBtn $active={topic.liked} onClick={() => void handleLike(topic)}>
                          {topic.liked ? <LikeFilled /> : <LikeOutlined />}
                          <span>{topic.likes}</span>
                        </IconBtn>
                      </Tooltip>
                      <Tooltip title={topic.favored ? t('topicPlaza.unfavorite') : t('topicPlaza.favorite')}>
                        <IconBtn $active={topic.favored} onClick={() => void handleFavorite(topic)}>
                          {topic.favored ? <StarFilled /> : <StarOutlined />}
                          <span>{topic.favorites}</span>
                        </IconBtn>
                      </Tooltip>
                      <DownloadCount>
                        <DownloadOutlined /> {topic.downloads}
                      </DownloadCount>
                    </Space>
                    <Button
                      type="primary"
                      size="small"
                      icon={<DownloadOutlined />}
                      loading={busyId === topic.id}
                      onClick={() => void handleDownload(topic)}>
                      {t('topicPlaza.download')}
                    </Button>
                  </CardFooter>
                </CardBody>
              </Card>
            ))}
          </Grid>
        )}
      </Spin>

      {total > PAGE_SIZE && (
        <PaginationRow>
          <Pagination current={page} pageSize={PAGE_SIZE} total={total} onChange={setPage} showSizeChanger={false} />
        </PaginationRow>
      )}

      <Modal
        open={!!detail}
        onCancel={() => setDetail(null)}
        footer={null}
        centered
        width={788}
        destroyOnHidden
        closeIcon={
          <CloseBtn>
            <CloseOutlined />
          </CloseBtn>
        }
        styles={{ content: { padding: 0, overflow: 'hidden', borderRadius: 18 }, body: { padding: 0 } }}>
        {detail && (
          <DetailModal>
            <DetailCover style={{ backgroundImage: detail.cover ? `url(${detail.cover})` : undefined }}>
              {!detail.cover && <DetailCoverGlyph>{detail.name.slice(0, 2)}</DetailCoverGlyph>}
              <DetailCoverMask />
              {detail.source === 'OFFICIAL' && <DetailOfficial>{t('topicPlaza.eyebrow')}</DetailOfficial>}
              <DetailCoverTitle>{detail.name}</DetailCoverTitle>
            </DetailCover>
            <DetailBody>
              {formatDate(detail.publishedAt ?? detail.createdAt) && (
                <DetailMeta>
                  {t('topicPlaza.officialPublishedAt', { date: formatDate(detail.publishedAt ?? detail.createdAt) })}
                </DetailMeta>
              )}
              <DetailActions>
                <ActionPill $active={detail.liked} onClick={() => void handleLike(detail)}>
                  {detail.liked ? <LikeFilled /> : <LikeOutlined />}
                  <span>{t('topicPlaza.likeN', { count: detail.likes })}</span>
                </ActionPill>
                <ActionPill $active={detail.favored} onClick={() => void handleFavorite(detail)}>
                  {detail.favored ? <StarFilled /> : <StarOutlined />}
                  <span>{t('topicPlaza.favoriteN', { count: detail.favorites })}</span>
                </ActionPill>
                <ActionStat>
                  <DownloadOutlined /> {t('topicPlaza.downloadN', { count: detail.downloads })}
                </ActionStat>
                <DownloadPrimary
                  type="primary"
                  icon={<DownloadOutlined />}
                  loading={busyId === detail.id}
                  onClick={() => void handleDownload(detail)}>
                  {t('topicPlaza.downloadImport')}
                </DownloadPrimary>
              </DetailActions>

              {detail.tags.length > 0 && (
                <Space wrap size={[6, 6]} style={{ marginBottom: 4 }}>
                  {detail.tags.map((tag) => (
                    <Tag key={tag} bordered={false} color="green">
                      {tag}
                    </Tag>
                  ))}
                </Space>
              )}

              <DetailSummary>{detail.summary}</DetailSummary>

              <SectionTitle>{t('topicPlaza.directionsCount', { count: detail.directions.length })}</SectionTitle>
              {detail.directions.map((dir, index) => (
                <DirCard key={`${dir.name}-${index}`}>
                  <DirHead>
                    <strong>
                      {index + 1}. {dir.name}
                    </strong>
                    {typeof dir.score === 'number' && (
                      <ScorePill>{t('topicPlaza.score', { score: dir.score })}</ScorePill>
                    )}
                  </DirHead>
                  {dir.analysis && <DirText>{dir.analysis}</DirText>}
                  {dir.journals && dir.journals.length > 0 && (
                    <DirJournals>
                      <DirJournalsLabel>{t('topicPlaza.recommendedJournals')}</DirJournalsLabel>
                      {dir.journals.map((journal) => (
                        <Tag key={journal} bordered={false} color="green">
                          {journal}
                        </Tag>
                      ))}
                    </DirJournals>
                  )}
                </DirCard>
              ))}
            </DetailBody>
          </DetailModal>
        )}
      </Modal>
    </Page>
  )
}

// ==================== styles ====================

const Page = styled.div`
  flex: 1; width: 100%; min-width: 0; box-sizing: border-box; height: 100%; overflow: auto;
  padding: 20px 24px 48px;
`
const Hero = styled.div`
  position: relative; display: flex; align-items: center; gap: 16px; padding: 20px 22px;
  border: 1px solid rgba(16, 185, 129, 0.2); border-radius: 20px; overflow: hidden;
  background:
    radial-gradient(120% 150% at 4% 0%, rgba(255, 255, 255, 0.92) 0%, rgba(255, 255, 255, 0) 48%),
    linear-gradient(104deg, #f2fdf8 0%, #e3fcec 54%, #d1fae5 100%);
  box-shadow: 0 12px 30px -18px rgba(16, 185, 129, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.7);

  body[theme-mode='dark'] & {
    border-color: rgba(16, 185, 129, 0.28);
    background:
      radial-gradient(120% 150% at 4% 0%, rgba(52, 211, 153, 0.14) 0%, rgba(52, 211, 153, 0) 50%),
      linear-gradient(104deg, #0c1f1a 0%, #0f2a22 55%, #103029 100%);
    box-shadow: 0 14px 32px -20px rgba(0, 0, 0, 0.6), inset 0 1px 0 rgba(255, 255, 255, 0.06);
  }
`
const HeroDeco = styled.div`
  position: absolute; right: 150px; top: 50%; transform: translateY(-50%); opacity: 0.85;
  pointer-events: none;
  @media (max-width: 820px) { display: none; }
`
const BackBtn = styled.button`
  flex: 0 0 auto; width: 34px; height: 34px; display: grid; place-items: center; border-radius: 10px;
  border: 1px solid rgba(16, 185, 129, 0.22); background: rgba(255, 255, 255, 0.7); color: #047857;
  cursor: pointer; font-size: 15px; transition: background 0.2s ease, transform 0.2s ease;
  &:hover { background: #fff; transform: translateX(-2px); }
  body[theme-mode='dark'] & {
    background: rgba(255, 255, 255, 0.08); border-color: rgba(16, 185, 129, 0.3); color: #6ee7b7;
  }
  body[theme-mode='dark'] &:hover { background: rgba(255, 255, 255, 0.16); }
`
const HeroBadge = styled.span`
  flex: 0 0 auto; width: 50px; height: 50px; display: grid; place-items: center; border-radius: 15px;
  border: 1px solid rgba(255, 255, 255, 0.6); background: linear-gradient(158deg, #34d399 0%, #059669 100%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.5), 0 10px 18px -8px rgba(5, 150, 105, 0.55);
`
const HeroText = styled.div`
  position: relative; flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px;
`
const HeroEyebrow = styled.div`
  align-self: flex-start; font-size: 11px; font-weight: 700; letter-spacing: 0.05em; color: #059669;
  margin-bottom: 2px;
  body[theme-mode='dark'] & { color: #34d399; }
`
const HeroRight = styled.div`
  position: relative; flex: 0 0 auto; display: flex; align-items: center; gap: 10px;
  @media (max-width: 640px) { width: 100%; justify-content: flex-start; }
`
const Title = styled.div`
  font-size: 22px; font-weight: 750; color: #064e3b; line-height: 1.15;
  body[theme-mode='dark'] & { color: #d1fae5; }
`
const Subtitle = styled.div`
  font-size: 13px; color: rgba(6, 78, 59, 0.66);
  body[theme-mode='dark'] & { color: rgba(209, 250, 229, 0.66); }
`
const QuotaPill = styled.div`
  display: inline-flex; align-items: center; font-size: 12px; font-weight: 600; color: #047857;
  background: rgba(255, 255, 255, 0.78); border: 1px solid rgba(16, 185, 129, 0.28); padding: 6px 13px;
  border-radius: 999px; white-space: nowrap;
  body[theme-mode='dark'] & {
    color: #6ee7b7; background: rgba(255, 255, 255, 0.06); border-color: rgba(16, 185, 129, 0.3);
  }
`
const CloseBtn = styled.span`
  display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px;
  border-radius: 999px; background: rgba(2, 44, 34, 0.5); color: #fff; font-size: 14px;
  backdrop-filter: blur(4px); transition: background 0.2s ease;
  &:hover { background: rgba(2, 44, 34, 0.72); }
`
const EmptyWrap = styled.div`
  display: flex; flex-direction: column; align-items: center; text-align: center; padding: 64px 24px 40px;
`
const EmptyTitle = styled.div`
  margin-top: 14px; font-size: 16px; font-weight: 700; color: var(--color-text-1);
`
const EmptyText = styled.div`
  margin-top: 6px; max-width: 420px; font-size: 13px; line-height: 1.7; color: var(--color-text-3);
`
const Toolbar = styled.div`
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin: 18px 0 20px; padding: 12px 14px;
  border-radius: 14px; border: 1px solid var(--color-border); background: var(--color-background-soft);
`
const Grid = styled.div`
  display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 20px;
`
const Card = styled.div`
  border: 1px solid var(--color-border); border-radius: 16px; overflow: hidden;
  background: var(--color-background); cursor: pointer;
  transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.25s ease, border-color 0.25s ease;
  &:hover {
    transform: translateY(-3px); border-color: rgba(16, 185, 129, 0.4);
    box-shadow: 0 16px 30px -16px rgba(16, 185, 129, 0.45);
  }
`
const Cover = styled.div`
  position: relative; height: 132px; background-size: cover; background-position: center;
  background-image: linear-gradient(135deg, #ecfdf5 0%, #d1fae5 55%, #a7f3d0 100%); display: flex;
  align-items: center; justify-content: center; overflow: hidden;
  body[theme-mode='dark'] & { background-image: linear-gradient(135deg, #103029 0%, #0f3a2e 55%, #115e47 100%); }
  &::after {
    content: ''; position: absolute; right: -40px; bottom: -56px; width: 150px; height: 150px;
    border-radius: 999px;
    background: radial-gradient(circle at 30% 30%, rgba(255, 255, 255, 0.55), rgba(255, 255, 255, 0) 70%);
    pointer-events: none;
  }
`
const CoverFallback = styled.div`
  font-size: 34px; font-weight: 800; color: rgba(5, 150, 105, 0.55); letter-spacing: 0.04em;
`
const OfficialBadge = styled.div`
  position: absolute; top: 10px; left: 10px; display: inline-flex; align-items: center; gap: 4px;
  background: rgba(255, 255, 255, 0.9); color: #047857; font-size: 11px; font-weight: 700; padding: 3px 9px;
  border-radius: 999px; border: 1px solid rgba(16, 185, 129, 0.3);
  box-shadow: 0 4px 10px -4px rgba(5, 150, 105, 0.4);
`
const CardBody = styled.div`
  padding: 12px 14px 10px;
`
const CardName = styled.div`
  font-weight: 650; font-size: 15.5px; line-height: 1.4; color: var(--color-text-1); display: -webkit-box;
  -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
`
const CardSummary = styled.div`
  font-size: 12.5px; line-height: 1.6; color: var(--color-text-3); margin: 7px 0 10px; display: -webkit-box;
  -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; cursor: help;
`
const CardDate = styled.div`
  font-size: 11.5px; color: var(--color-text-3); margin-bottom: 10px;
`
const DirRow = styled.div`
  display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px;
`
const DirTag = styled.span<{ $muted?: boolean }>`
  display: inline-flex; align-items: center; font-size: 11.5px; font-weight: 600; line-height: 1;
  padding: 4px 9px; border-radius: 999px;
  color: ${(p) => (p.$muted ? 'var(--color-text-3)' : '#047857')};
  background: ${(p) => (p.$muted ? 'var(--color-background-soft)' : 'rgba(16, 185, 129, 0.1)')};
  border: 1px solid ${(p) => (p.$muted ? 'var(--color-border)' : 'rgba(16, 185, 129, 0.22)')};
  cursor: ${(p) => (p.$muted ? 'default' : 'pointer')};
  transition: background 0.15s ease;
  &:hover {
    background: ${(p) => (p.$muted ? 'var(--color-background-soft)' : 'rgba(16, 185, 129, 0.18)')};
  }
`
const CardFooter = styled.div`
  display: flex; align-items: center; justify-content: space-between;
`
const IconBtn = styled.span<{ $active?: boolean }>`
  display: inline-flex; align-items: center; gap: 3px; font-size: 12px; cursor: pointer; padding: 2px 6px;
  border-radius: 6px;
  color: ${(p) => (p.$active ? '#059669' : 'var(--color-text-3)')};
  transition: background 0.2s ease, color 0.2s ease;
  &:hover { background: rgba(16, 185, 129, 0.1); color: #059669; }
`
const DownloadCount = styled.span`
  display: inline-flex; align-items: center; gap: 3px; font-size: 12px; color: var(--color-text-3);
  padding: 2px 6px;
`
const PaginationRow = styled.div`
  display: flex; justify-content: center; margin-top: 24px;
`
const DetailModal = styled.div`
  display: flex; flex-direction: column; max-height: 86vh;
`
const DetailCover = styled.div`
  position: relative; flex: 0 0 auto; height: 168px; background-size: cover; background-position: center;
  background-image: linear-gradient(135deg, #34d399 0%, #10b981 45%, #0d9488 100%); display: flex;
  align-items: center; justify-content: center;
`
const DetailCoverGlyph = styled.div`
  font-size: 56px; font-weight: 800; color: rgba(255, 255, 255, 0.55); letter-spacing: 0.06em;
`
const DetailCoverMask = styled.div`
  position: absolute; inset: 0;
  background: linear-gradient(180deg, rgba(2, 44, 34, 0) 35%, rgba(2, 44, 34, 0.6) 100%);
`
const DetailOfficial = styled.div`
  position: absolute; top: 14px; left: 16px; display: inline-flex; align-items: center; font-size: 11.5px;
  font-weight: 700; color: #065f46; background: rgba(255, 255, 255, 0.92); border-radius: 999px;
  padding: 4px 11px; box-shadow: 0 4px 12px -4px rgba(5, 150, 105, 0.5);
`
const DetailCoverTitle = styled.div`
  position: absolute; left: 20px; right: 20px; bottom: 16px; font-size: 21px; font-weight: 750;
  line-height: 1.3; color: #fff; text-shadow: 0 2px 12px rgba(0, 0, 0, 0.35);
`
const DetailBody = styled.div`
  flex: 1; min-height: 0; overflow: auto; padding: 18px 22px 24px; display: flex; flex-direction: column;
  gap: 12px;
`
const DetailMeta = styled.div`
  font-size: 12px; color: var(--color-text-3);
`
const DetailActions = styled.div`
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
`
const ActionPill = styled.button<{ $active?: boolean }>`
  display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 14px; border-radius: 999px;
  cursor: pointer; font-size: 13px; font-weight: 600;
  color: ${(p) => (p.$active ? '#059669' : 'var(--color-text-2)')};
  background: ${(p) => (p.$active ? 'rgba(16, 185, 129, 0.12)' : 'var(--color-background-soft)')};
  border: 1px solid ${(p) => (p.$active ? 'rgba(16, 185, 129, 0.4)' : 'var(--color-border)')};
  transition: all 0.2s ease;
  &:hover { color: #059669; border-color: rgba(16, 185, 129, 0.4); background: rgba(16, 185, 129, 0.1); }
`
const ActionStat = styled.span`
  display: inline-flex; align-items: center; gap: 5px; font-size: 13px; color: var(--color-text-3);
`
const DownloadPrimary = styled(Button)`
  margin-left: auto; height: 36px; border-radius: 999px; font-weight: 600;
`
const ScorePill = styled.span`
  flex: 0 0 auto; display: inline-flex; align-items: center; font-size: 12px; font-weight: 700;
  color: #b45309; background: rgba(251, 191, 36, 0.16); border: 1px solid rgba(251, 191, 36, 0.4);
  border-radius: 999px; padding: 2px 10px;
`
const DetailSummary = styled.p`
  margin: 0; color: var(--color-text-2); line-height: 1.75; font-size: 13.5px;
`
const SectionTitle = styled.div`
  font-weight: 700; font-size: 14px; margin: 18px 0 12px; padding-left: 10px; border-left: 3px solid #10b981;
  color: var(--color-text-1);
`
const DirCard = styled.div`
  position: relative; border: 1px solid var(--color-border); border-radius: 12px; padding: 14px 16px;
  margin-bottom: 12px; background: var(--color-background);
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
  &:hover { border-color: rgba(16, 185, 129, 0.4); box-shadow: 0 10px 24px -16px rgba(16, 185, 129, 0.5); }
`
const DirHead = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px;
  strong { font-size: 14px; color: var(--color-text-1); }
`
const DirText = styled.div`
  font-size: 13px; color: var(--color-text-2); line-height: 1.75; white-space: pre-wrap;
`
const DirJournals = styled.div`
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 12px; padding-top: 10px;
  border-top: 1px dashed var(--color-border);
`
const DirJournalsLabel = styled.span`
  font-size: 12px; font-weight: 600; color: var(--color-text-3); margin-right: 2px;
`

export default TopicPlazaPage
