import { useAppSelector } from '@renderer/store'

/** The user's avatar: an emoji, or a picture (data URL or file path). */
const useAvatar = () => useAppSelector(({ runtime }) => runtime.avatar)

export default useAvatar
