/**
 * 桌宠设置：开关（复用科研Claw 悬浮窗）、皮肤切换与预览、大小调整、
 * 导入 Codex 格式皮肤、第三方皮肤平台链接。应用不自带宠物皮肤，没有皮肤时提示怎样添加。
 * 皮肤兼容 OpenAI Codex 桌宠格式（pet.json + spritesheet.webp），
 * 也会自动识别 ~/.codex/pets（npx petdex install 安装的皮肤直接可用）。
 */
import { ArrowSquareOut, DownloadSimple, FolderOpen, PawPrint } from '@phosphor-icons/react'
import PetSprite from '@renderer/components/DesktopPet/PetSprite'
import ResearchClawLogo from '@renderer/components/ResearchClaw/ResearchClawLogo'
import { useAppDispatch, useAppSelector } from '@renderer/store'
import { setResearchClawFloatingBubbleEnabled } from '@renderer/store/researchClaw'
import { Alert, Button, Slider, Switch, Tag } from 'antd'
import type { FC } from 'react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

import { SettingContainer as Page, SettingGroup as Group, SettingHelpText, SettingTitle } from '.'

type PetSkin = {
  slug: string
  displayName: string
  description?: string
  spritesheetUrl?: string
  source: 'builtin' | 'user' | 'codex' | 'classic'
}

/** Where to get more skins; a name with `nameKey` is translated, the others are proper names. */
const SKIN_PLATFORMS: Array<{ name: string; nameKey?: string; url: string; descriptionKey: string }> = [
  {
    name: 'Petdex',
    url: 'https://petdex.dev',
    descriptionKey: 'settings.desktopPet.platformList.petdex'
  },
  {
    name: 'awesome-codex-pets',
    url: 'https://github.com/BeiXiao/awesome-codex-pets',
    descriptionKey: 'settings.desktopPet.platformList.awesomeCodexPets'
  },
  {
    name: 'hatch-pet',
    nameKey: 'settings.desktopPet.platformList.hatchPetName',
    url: 'https://github.com/openai/skills/blob/main/skills/.curated/hatch-pet/SKILL.md',
    descriptionKey: 'settings.desktopPet.platformList.hatchPet'
  }
]

const SIZE_MARKS = { 96: '96', 128: '128', 168: '168', 208: '208', 256: '256', 288: '288' }

const DesktopPetSettings: FC = () => {
  const { t } = useTranslation()
  const dispatch = useAppDispatch()
  const bubbleEnabled = useAppSelector((state) => state.researchClaw.floatingBubbleEnabled)
  const [config, setConfig] = useState<{ skin: string; size: number } | null>(null)
  const [skins, setSkins] = useState<PetSkin[]>([])
  const [importing, setImporting] = useState(false)
  // the app ships no pet skin: until the user adds one, only the classic floating ball is listed
  const noPetSkin = config !== null && !skins.some((skin) => skin.slug !== 'classic')
  // the main process names the classic ball in Chinese; it is shown in the UI language
  const skinName = (skin: PetSkin) =>
    skin.slug === 'classic' ? t('settings.desktopPet.classicName') : skin.displayName
  const skinDescription = (skin: PetSkin) =>
    skin.slug === 'classic' ? t('settings.desktopPet.classicDescription') : skin.description

  const refresh = useCallback(async () => {
    try {
      const [nextConfig, nextSkins] = await Promise.all([
        window.api.desktopPet.getConfig(),
        window.api.desktopPet.listSkins()
      ])
      setConfig(nextConfig)
      setSkins(nextSkins)
    } catch {
      window.toast.error(t('settings.desktopPet.loadFailed', '加载桌宠配置失败'))
    }
  }, [t])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const handleToggleEnabled = useCallback(
    (checked: boolean) => {
      dispatch(setResearchClawFloatingBubbleEnabled(checked))
      void window.api.researchClaw.setFloatingBubbleEnabled(checked)
    },
    [dispatch]
  )

  const handleSelectSkin = useCallback(async (slug: string) => {
    const next = await window.api.desktopPet.setConfig({ skin: slug })
    setConfig(next)
  }, [])

  const handleSizeChange = useCallback(async (size: number) => {
    const next = await window.api.desktopPet.setConfig({ size })
    setConfig(next)
  }, [])

  const handleImport = useCallback(async () => {
    setImporting(true)
    try {
      const imported = await window.api.desktopPet.importSkin()
      if (imported) {
        window.toast.success(
          t('settings.desktopPet.imported', { defaultValue: '已导入皮肤「{{name}}」', name: imported.displayName })
        )
        await refresh()
      }
    } catch (error) {
      window.toast.error(error instanceof Error ? error.message : t('settings.desktopPet.importFailed', '导入皮肤失败'))
    } finally {
      setImporting(false)
    }
  }, [refresh, t])

  return (
    <Page>
      <Group>
        <SettingTitle>
          <TitleRow>
            <TitleLeft>
              <PawPrint size={18} weight="bold" />
              <span>{t('settings.desktopPet.title', '桌面宠物')}</span>
            </TitleLeft>
            <Switch checked={bubbleEnabled} onChange={handleToggleEnabled} />
          </TitleRow>
        </SettingTitle>
        <SettingHelpText>
          {t(
            'settings.desktopPet.hint',
            '一只住在桌面上的科研伙伴：AI 干活时它会忙碌，等你确认时它会提醒，出错会沮丧，完成会庆祝。左键打开科研Claw，右键换肤，按住可拖到任意位置。皮肤兼容 OpenAI Codex 桌宠格式。'
          )}
        </SettingHelpText>

        <SectionLabel>{t('settings.desktopPet.skins', '皮肤')}</SectionLabel>
        {noPetSkin ? (
          <NoSkinAlert
            type="info"
            showIcon
            message={t('settings.desktopPet.noSkin')}
            description={t('settings.desktopPet.noSkinHint')}
          />
        ) : null}
        <SkinGrid>
          {skins.map((skin) => {
            const spritesheetUrl = skin.slug === 'classic' ? undefined : skin.spritesheetUrl
            const active = config?.skin === skin.slug
            return (
              <SkinCard key={skin.slug} $active={active} onClick={() => void handleSelectSkin(skin.slug)}>
                <SkinPreview>
                  {skin.slug === 'classic' ? (
                    <ResearchClawLogo size={56} />
                  ) : spritesheetUrl ? (
                    <PetSprite spritesheetUrl={spritesheetUrl} pose={active ? 'waving' : 'idle'} size={84} />
                  ) : (
                    <PawPrint size={40} />
                  )}
                </SkinPreview>
                <SkinName title={skinDescription(skin) || skinName(skin)}>{skinName(skin)}</SkinName>
                <SkinSource>
                  {skin.source === 'codex' ? (
                    <Tag color="blue">Codex</Tag>
                  ) : skin.source === 'user' ? (
                    <Tag color="green">{t('settings.desktopPet.sourceUser', '导入')}</Tag>
                  ) : (
                    <Tag>{t('settings.desktopPet.sourceBuiltin', '内置')}</Tag>
                  )}
                </SkinSource>
              </SkinCard>
            )
          })}
        </SkinGrid>
        <ActionsRow>
          <Button icon={<DownloadSimple size={14} />} loading={importing} onClick={() => void handleImport()}>
            {t('settings.desktopPet.import', '导入皮肤（Codex 格式文件夹）')}
          </Button>
          <Button icon={<FolderOpen size={14} />} onClick={() => void window.api.desktopPet.openSkinsFolder()}>
            {t('settings.desktopPet.openFolder', '打开皮肤目录')}
          </Button>
        </ActionsRow>

        <SectionLabel>{t('settings.desktopPet.size', '大小')}</SectionLabel>
        <SliderWrap>
          <Slider
            min={96}
            max={288}
            step={8}
            marks={SIZE_MARKS}
            value={config?.size ?? 168}
            disabled={!config || config.skin === 'classic'}
            onChange={(value) => setConfig((current) => (current ? { ...current, size: value } : current))}
            onChangeComplete={(value) => void handleSizeChange(value)}
          />
        </SliderWrap>

        <SectionLabel>{t('settings.desktopPet.platforms', '获取更多皮肤')}</SectionLabel>
        <SettingHelpText>
          {t(
            'settings.desktopPet.platformsHint',
            '以下平台的皮肤均为 Codex 桌宠格式：下载后用"导入皮肤"选择文件夹，或用 npx petdex install 安装到 ~/.codex/pets（本应用自动识别）。'
          )}
        </SettingHelpText>
        <PlatformList>
          {SKIN_PLATFORMS.map((platform) => (
            <PlatformCard key={platform.url} onClick={() => window.open(platform.url, '_blank')}>
              <PlatformName>
                {platform.nameKey ? t(platform.nameKey) : platform.name}
                <ArrowSquareOut size={13} />
              </PlatformName>
              <PlatformDescription>{t(platform.descriptionKey)}</PlatformDescription>
            </PlatformCard>
          ))}
        </PlatformList>
      </Group>
    </Page>
  )
}

const TitleRow = styled.div`
  display: flex; flex: 1; align-items: center; justify-content: space-between;
`

const TitleLeft = styled.div`
  display: flex; align-items: center; gap: 8px;
`

const SectionLabel = styled.div`
  margin: 18px 0 8px; color: var(--color-text-1); font-size: 13px; font-weight: 640;
`

const NoSkinAlert = styled(Alert)`
  margin-bottom: 10px;
`

const SkinGrid = styled.div`
  display: grid; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: 10px;
`

const SkinCard = styled.div<{ $active: boolean }>`
  display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 12px 10px 10px;
  border: 2px solid ${({ $active }) => ($active ? 'var(--color-primary)' : 'var(--color-border)')};
  border-radius: 12px; background: var(--color-background); cursor: pointer;
  transition: border-color 0.16s ease, box-shadow 0.16s ease, transform 0.16s ease;
  &:hover {
    border-color: var(--color-primary); box-shadow: 0 6px 18px rgba(15, 23, 42, 0.08); transform: translateY(-1px);
  }
`

const SkinPreview = styled.div`
  display: flex; align-items: flex-end; justify-content: center; height: 96px;
`

const SkinName = styled.div`
  max-width: 100%; overflow: hidden; color: var(--color-text-1); font-size: 12.5px; font-weight: 620;
  text-overflow: ellipsis; white-space: nowrap;
`

const SkinSource = styled.div`
  .ant-tag {
    margin-inline-end: 0;
  }
`

const ActionsRow = styled.div`
  display: flex; gap: 8px; margin-top: 12px;
`

const SliderWrap = styled.div`
  padding: 0 8px;
`

const PlatformList = styled.div`
  display: flex; flex-direction: column; gap: 8px; margin-top: 8px;
`

const PlatformCard = styled.div`
  padding: 10px 12px; border: 1px solid var(--color-border); border-radius: 10px; background: var(--color-background);
  cursor: pointer; transition: border-color 0.16s ease;
  &:hover {
    border-color: var(--color-primary);
  }
`

const PlatformName = styled.div`
  display: flex; align-items: center; gap: 5px; color: var(--color-text-1); font-size: 13px; font-weight: 640;
`

const PlatformDescription = styled.div`
  margin-top: 3px; color: var(--color-text-3); font-size: 12px;
`

export default DesktopPetSettings
