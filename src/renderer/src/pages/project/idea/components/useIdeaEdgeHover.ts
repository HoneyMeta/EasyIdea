import { useCallback, useEffect, useRef, useState } from 'react'

export function useIdeaEdgeHover(hideDelay = 140) {
  const [hovered, setHovered] = useState(false)
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const showHover = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current)
      hideTimerRef.current = null
    }
    setHovered(true)
  }, [])

  const hideHover = useCallback(() => {
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
    hideTimerRef.current = setTimeout(() => {
      setHovered(false)
      hideTimerRef.current = null
    }, hideDelay)
  }, [hideDelay])

  useEffect(
    () => () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
    },
    []
  )

  return { hovered, showHover, hideHover }
}
