/**
 * A provider's logo as a small square: the built-in logo, a logo the user picked (a data URL, or
 * 'poe' for the Poe icon), or else the first letter of its name on a colour derived from the name.
 */
import { PoeLogo } from '@renderer/components/Icons'
import { getProviderLogo } from '@renderer/config/providers'
import type { Provider } from '@renderer/types'
import { generateColorFromChar, getFirstCharacter, getForegroundColor } from '@renderer/utils'
import { Avatar } from 'antd'
import type { CSSProperties } from 'react'
import styled from 'styled-components'

type Look = { size?: number; className?: string; style?: CSSProperties }

type PrimitiveProps = Look & { providerId: string; providerName: string; logoSrc?: string }

/** The Poe logo is an icon component, not an image. */
const POE = 'poe'

export function ProviderAvatarPrimitive({ providerId, providerName, logoSrc, size, ...placement }: PrimitiveProps) {
  if (providerId === POE) {
    return (
      <IconFrame {...placement}>
        <PoeLogo fontSize={size} />
      </IconFrame>
    )
  }
  if (logoSrc) return <Logo {...placement} draggable="false" shape="square" src={logoSrc} size={size} />

  // no logo: the initial on a colour of its own
  const tint = generateColorFromChar(providerName)
  const ink = providerName ? getForegroundColor(tint) : 'white'
  const initial = getFirstCharacter(providerName)
  return (
    <Logo
      className={placement.className}
      size={size}
      shape="square"
      style={{ backgroundColor: tint, color: ink, ...placement.style }}>
      {initial}
    </Logo>
  )
}

type AvatarProps = Look & { provider: Provider; customLogos?: Record<string, string> }

export function ProviderAvatar({ provider, customLogos = {}, ...look }: AvatarProps) {
  const builtIn = getProviderLogo(provider.id)
  const picked = builtIn ? undefined : customLogos[provider.id]
  const isPoe = picked === POE
  const logo = {
    providerId: isPoe ? POE : provider.id,
    providerName: provider.name,
    logoSrc: builtIn || (isPoe ? undefined : picked)
  }
  return <ProviderAvatarPrimitive {...look} {...logo} />
}

const frame = 'width: 100%; height: 100%; border: 0.5px solid var(--color-border);'

const IconFrame = styled.div`
  ${frame} display: flex; justify-content: center; align-items: center; border-radius: 4px;
  & > svg { width: 80%; height: 80%; }
`

const Logo = styled(Avatar)`
  ${frame} border-radius: 4px !important;
`
