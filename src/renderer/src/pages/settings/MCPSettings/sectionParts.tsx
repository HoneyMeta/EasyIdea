import { Tooltip, Typography } from 'antd'
import type { FC, ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

/** Small pieces shared by the tools, prompts and resources tabs. */

const { Paragraph, Text } = Typography

const SECONDARY_LINE = { fontSize: '13px', marginTop: 4 }
const NOTE_SPACING = { marginBottom: 0, marginTop: 4 }

export const strong = (content: ReactNode) => <Text strong>{content}</Text>

/** A secondary paragraph (a parameter's description) without the paragraph's bottom margin. */
export const note = (content: ReactNode) => (
  <Paragraph type="secondary" style={NOTE_SPACING}>
    {content}
  </Paragraph>
)

/** The red asterisk after a required parameter, explained on hover. */
export const RequiredMark: FC = () => {
  const { t } = useTranslation()
  return (
    <Tooltip title={t('common.required_field')}>
      <span className="text-[#f5222d]">*</span>
    </Tooltip>
  )
}

/** A parameter name with the asterisk when it is required. */
export const ParameterName: FC<{ name: string; required?: boolean }> = ({ name, required }) => (
  <span className="flex gap-1">
    {strong(name)}
    {required ? <RequiredMark /> : null}
  </span>
)

/** Heading of a tab section ("Available prompts", ...). */
export const SectionHeading: FC<{ children: ReactNode }> = ({ children }) => (
  <h3 className="mb-2 font-medium text-[var(--color-text-secondary)] text-sm">{children}</h3>
)

/** A folded entry: name on top, the shortened description below it. */
export const FoldHeader: FC<{ title: string; description?: string }> = ({ title, description }) => (
  <div className="flex w-full flex-col items-start">
    <div className="flex w-full items-center">{strong(title)}</div>
    {description ? (
      <Text type="secondary" style={SECONDARY_LINE}>
        {description}
      </Text>
    ) : null}
  </div>
)
