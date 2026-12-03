import styled from 'styled-components'

export const RESEARCH_CLAW_ASSISTANT_PENDING_TEXT = 'AI 正在生成中…'

const ResearchClawAssistantPlaceholder = styled.div`
  width: fit-content; max-width: min(100%, 320px); padding: 10px 14px;
  border: 1px solid var(--researchclaw-bubble-assistant-border); border-radius: 14px;
  background: color-mix(in srgb, var(--researchclaw-bubble-assistant-bg) 92%, white 8%);
  color: var(--researchclaw-bubble-assistant-text); font-size: 13px; line-height: 1.5;
  box-shadow: 0 8px 20px rgba(15, 23, 42, 0.05);
`

export default ResearchClawAssistantPlaceholder
