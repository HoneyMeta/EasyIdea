import type { CSSProperties, FC } from 'react'

type Props = Record<'message' | 'commandLabel' | 'commandPreview', string>

const commandBox: CSSProperties = {
  padding: 8,
  borderRadius: 6,
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-all',
  background: 'var(--color-fill-secondary)'
}

/** Body of the "run this server?" prompt for servers added from an install link: the warning, then the command. */
const ProtocolInstallWarningContent: FC<Props> = ({ message, commandLabel, commandPreview }) => (
  <div style={{ display: 'grid', gap: 12, textAlign: 'left' }}>
    <p>{message}</p>
    {commandPreview ? (
      <div style={{ display: 'grid', gap: 4 }}>
        <div style={{ fontWeight: 600 }}>{commandLabel}</div>
        <pre style={commandBox}>{commandPreview}</pre>
      </div>
    ) : null}
  </div>
)

export default ProtocolInstallWarningContent
