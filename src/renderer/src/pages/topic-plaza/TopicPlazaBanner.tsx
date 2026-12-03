import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import styled, { keyframes } from 'styled-components'

import { CompassMark, IdeaConstellation } from './plazaArt'

/**
 * 选题广场 首页入口横幅（浅色玻璃版）。
 * 与首页 Hero 的浅绿玻璃质感一致：薄荷渐变卡片 + 翡翠实心图标 + 翡翠主按钮，琥珀做点缀，
 * 不再用深色/紫色重底。自绘指南针隐喻「为选题指明方向」，极淡灵感星座呼应导图项目。
 */

const drift = keyframes`
  0%, 100% { transform: translateY(-50%) translateX(0); }
  50% { transform: translateY(-50%) translateX(-6px); }
`

const Banner = styled.button`
  position: relative; width: 100%; box-sizing: border-box; font-family: inherit; display: flex;
  align-items: center; gap: 18px; padding: 18px 22px; margin: 0 0 16px;
  border: 1px solid rgba(16, 185, 129, 0.22); border-radius: 20px; cursor: pointer; text-align: left;
  overflow: hidden;
  background:
    radial-gradient(120% 150% at 6% 0%, rgba(255, 255, 255, 0.9) 0%, rgba(255, 255, 255, 0) 46%),
    linear-gradient(104deg, #f2fdf8 0%, #dcfce7 52%, #bbf7d0 100%);
  box-shadow: 0 12px 28px -16px rgba(16, 185, 129, 0.4), inset 0 1px 0 rgba(255, 255, 255, 0.7);
  transition:
    transform 0.35s cubic-bezier(0.22, 1, 0.36, 1),
    box-shadow 0.35s cubic-bezier(0.22, 1, 0.36, 1),
    border-color 0.35s ease;

  &:hover {
    transform: translateY(-2px); border-color: rgba(16, 185, 129, 0.4);
    box-shadow: 0 20px 38px -18px rgba(16, 185, 129, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.85);
  }
  &:active { transform: translateY(0); }
  &:focus-visible { outline: 2px solid rgba(16, 185, 129, 0.55); outline-offset: 2px; }

  body[theme-mode='dark'] & {
    border-color: rgba(16, 185, 129, 0.28);
    background:
      radial-gradient(120% 150% at 6% 0%, rgba(52, 211, 153, 0.12) 0%, rgba(52, 211, 153, 0) 46%),
      linear-gradient(104deg, #0c1f1a 0%, #0f2a22 52%, #103029 100%);
    box-shadow: 0 14px 30px -18px rgba(0, 0, 0, 0.6), inset 0 1px 0 rgba(255, 255, 255, 0.06);
  }
  body[theme-mode='dark'] &:hover { border-color: rgba(16, 185, 129, 0.45); }
`

const Constellation = styled.div`
  position: absolute; right: 156px; top: 50%; transform: translateY(-50%); opacity: 0.85;
  pointer-events: none;
  animation: ${drift} 9s ease-in-out infinite;

  @media (max-width: 860px) { display: none; }
`

const IconBadge = styled.span`
  position: relative; flex: 0 0 auto; width: 52px; height: 52px; display: grid; place-items: center;
  border-radius: 15px; border: 1px solid rgba(255, 255, 255, 0.6);
  background: linear-gradient(158deg, #34d399 0%, #059669 100%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.5), 0 10px 18px -8px rgba(5, 150, 105, 0.6);
`

const Body = styled.span`
  position: relative; display: flex; flex-direction: column; gap: 4px; min-width: 0; flex: 1;
`

const Eyebrow = styled.span`
  align-self: flex-start; display: inline-flex; align-items: center; height: 21px; padding: 0 9px;
  border-radius: 999px; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; color: #047857;
  background: rgba(16, 185, 129, 0.14); border: 1px solid rgba(16, 185, 129, 0.3);
  body[theme-mode='dark'] & { color: #34d399; }
`

const Title = styled.span`
  font-size: 18px; font-weight: 700; letter-spacing: 0.01em; color: #064e3b; line-height: 1.2;
  body[theme-mode='dark'] & { color: #d1fae5; }
`

const Subtitle = styled.span`
  font-size: 12.5px; line-height: 1.5; color: rgba(6, 78, 59, 0.7); overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap;
  body[theme-mode='dark'] & { color: rgba(209, 250, 229, 0.7); }

  @media (max-width: 720px) { white-space: normal; }
`

const Cta = styled.span`
  position: relative; flex: 0 0 auto; display: inline-flex; align-items: center; gap: 7px; height: 38px;
  padding: 0 16px; border-radius: 999px; font-size: 13.5px; font-weight: 700; color: #ffffff;
  background: linear-gradient(180deg, #10b981 0%, #059669 100%);
  box-shadow: 0 10px 18px -8px rgba(5, 150, 105, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.35);

  svg { transition: transform 0.3s cubic-bezier(0.22, 1, 0.36, 1); }
  ${Banner}:hover & svg {
    transform: translateX(3px);
  }

  @media (max-width: 560px) { display: none; }
`

function ArrowIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
      <path
        d="M3 8h9.2M8.4 3.8 12.8 8l-4.4 4.2"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export default function TopicPlazaBanner() {
  const navigate = useNavigate()
  const { t } = useTranslation()
  return (
    <Banner type="button" onClick={() => navigate('/topic-plaza')} aria-label={t('topicPlaza.title')}>
      <Constellation>
        <IdeaConstellation width={220} height={140} stroke="rgba(16,185,129,0.35)" dot="rgba(16,185,129,0.55)" />
      </Constellation>
      <IconBadge>
        <CompassMark size={30} stroke="rgba(255,255,255,0.75)" />
      </IconBadge>
      <Body>
        <Eyebrow>{t('topicPlaza.bannerEyebrow')}</Eyebrow>
        <Title>{t('topicPlaza.title')}</Title>
        <Subtitle>{t('topicPlaza.bannerSubtitle')}</Subtitle>
      </Body>
      <Cta>
        {t('topicPlaza.bannerCta')}
        <ArrowIcon />
      </Cta>
    </Banner>
  )
}
