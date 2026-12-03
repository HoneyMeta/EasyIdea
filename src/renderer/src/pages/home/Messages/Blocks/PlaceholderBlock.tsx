/** Three pulsing dots under a reply that is still being written. */
import { memo } from 'react'
import { BeatLoader } from 'react-spinners'
import styled from 'styled-components'

const DOTS = { color: 'var(--color-text-1)', size: 8, speedMultiplier: 0.8 }

function LoadingDots() {
  return (
    <DotsRow>
      <BeatLoader {...DOTS} />
    </DotsRow>
  )
}

const DotsRow = styled.div`
  display: flex; flex-direction: row; align-items: center; height: 32px; margin: -5px 0 5px;
`

export default memo(LoadingDots)
