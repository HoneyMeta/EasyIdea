import { PROVIDER_URLS } from '@renderer/config/providers'
import { useVertexAISettings } from '@renderer/hooks/useVertexAI'
import { Alert, Input } from 'antd'
import type { FC } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SettingSubtitle as Subtitle } from '..'
import { hintRow, KeyPageRow } from './panelParts'

const BELOW = { marginTop: 5 }
const FOUR_ROWS = { minRows: 4, maxRows: 4 }
const DEFAULT_REGION = 'us-central1'

/**
 * Vertex AI: a service account (client e-mail and private key, stored as typed), the project id
 * and the location (stored when the field loses focus).
 */
const VertexPanel: FC = () => {
  const { t } = useTranslation()
  const say = (key: string) => t(`settings.provider.vertex_ai.${key}`)
  const vertex = useVertexAISettings()
  const [project, setProject] = useState(vertex.projectId)
  const [region, setRegion] = useState(vertex.location)
  const keyPage = PROVIDER_URLS.vertexai?.websites?.apiKey
  const { clientEmail, privateKey } = vertex.serviceAccount

  return (
    <>
      <Subtitle style={BELOW}>{say('service_account.title')}</Subtitle>
      <Alert showIcon type="info" style={BELOW} message={say('service_account.description')} />

      <Subtitle style={BELOW}>{say('service_account.client_email')}</Subtitle>
      <Input.Password
        style={BELOW}
        value={clientEmail}
        placeholder={say('service_account.client_email_placeholder')}
        onChange={({ target }) => vertex.setServiceAccountClientEmail(target.value)}
        onBlur={() => vertex.setServiceAccountClientEmail(clientEmail)}
      />
      {hintRow(say('service_account.client_email_help'))}

      <Subtitle style={BELOW}>{say('service_account.private_key')}</Subtitle>
      <Input.TextArea
        spellCheck={false}
        style={BELOW}
        autoSize={FOUR_ROWS}
        value={privateKey}
        placeholder={say('service_account.private_key_placeholder')}
        onChange={({ target }) => vertex.setServiceAccountPrivateKey(target.value)}
        onBlur={() => vertex.setServiceAccountPrivateKey(privateKey)}
      />
      {keyPage ? <KeyPageRow href={keyPage} hint={say('service_account.private_key_help')} /> : null}

      <Subtitle style={BELOW}>{say('project_id')}</Subtitle>
      <Input.Password
        style={BELOW}
        value={project}
        placeholder={say('project_id_placeholder')}
        onChange={({ target }) => setProject(target.value)}
        onBlur={() => vertex.setProjectId(project)}
      />
      {hintRow(say('project_id_help'))}

      <Subtitle style={BELOW}>{say('location')}</Subtitle>
      <Input
        style={BELOW}
        value={region}
        placeholder={DEFAULT_REGION}
        onChange={({ target }) => setRegion(target.value)}
        onBlur={() => vertex.setLocation(region)}
      />
      {hintRow(say('location_help'))}
    </>
  )
}

export default VertexPanel
