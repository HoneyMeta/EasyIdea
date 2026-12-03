import { getModelLogo } from '@renderer/config/models'
import type { Model } from '@renderer/types'
import type { AvatarProps } from 'antd'
import { Avatar } from 'antd'

type Props = { model?: Model; size: number; props?: AvatarProps; className?: string }

const centred = { display: 'flex', justifyContent: 'center', alignItems: 'center' }

/** A model's logo at a fixed size; models without one show the first letter of their name. */
export default function ModelAvatar({ model, size, props, className }: Props) {
  const logo = getModelLogo(model)
  const box = { width: size, height: size, minWidth: size, minHeight: size, ...centred }
  // the caller's avatar props may override the logo and the box, but not the class
  const shown = { src: logo, style: box, ...props, className }
  return <Avatar {...shown}>{model?.name?.[0]}</Avatar>
}
