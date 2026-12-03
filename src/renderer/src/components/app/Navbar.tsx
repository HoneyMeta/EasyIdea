/**
 * The page title bar of the old left-sidebar layout. EasyIdea always uses the top tab bar
 * (`settings.navbarPosition` is 'top' and nothing in the app changes it), where this bar is not
 * shown; the pages that still wrap their title in it render nothing there.
 */
import type { FC, HTMLAttributes, PropsWithChildren } from 'react'

type Props = PropsWithChildren & HTMLAttributes<HTMLDivElement>

export const Navbar: FC<Props> = () => null

export const NavbarCenter: FC<Props> = () => null
