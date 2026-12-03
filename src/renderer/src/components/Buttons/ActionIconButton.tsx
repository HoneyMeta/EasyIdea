import { cn } from '@renderer/utils'
import type { ButtonProps } from 'antd'
import { Button } from 'antd'
import type { ReactNode } from 'react'
import { memo } from 'react'

/** A 30 px round text button around an icon (any of the app's icon sets is tinted alike). */
const ROUND_ICON = [
  'flex h-[30px] w-[30px] cursor-pointer flex-row items-center justify-center border-none p-0 text-base',
  'transition-all duration-300 ease-in-out',
  '[&_.anticon]:text-icon [&_.icon]:text-icon [&_.lucide]:text-icon'
].join(' ')

/** While active, the icon takes the primary colour. */
const ACTIVE = '[&_.anticon]:text-primary! [&_.icon]:text-primary! [&_.lucide]:text-primary!'

function IconButton({
  children,
  active = false,
  className,
  ...props
}: ButtonProps & { children: ReactNode; active?: boolean }) {
  return (
    <Button type="text" shape="circle" className={cn(ROUND_ICON, active && ACTIVE, className)} {...props}>
      {children}
    </Button>
  )
}

export default memo(IconButton)
