import { PROVIDER_URLS } from '@renderer/config/providers'
import { useAwsBedrockSettings } from '@renderer/hooks/useAwsBedrock'
import { Alert, Input, Radio } from 'antd'
import type { FC } from 'react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SettingSubtitle as Subtitle } from '..'
import { hintRow, KeyPageRow } from './panelParts'

const GAP = { marginTop: 15 }
const BELOW = { marginTop: 5 }
const DEFAULT_REGION = 'us-east-1'

/** A credential field kept locally while typing and stored when it loses focus. */
function useDraft(stored: string, store: (value: string) => void) {
  const [draft, setDraft] = useState(stored)
  return {
    value: draft,
    onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
    onBlur: () => store(draft)
  }
}

/** AWS Bedrock signs in with IAM access keys or with a Bedrock API key; the region applies to both. */
const BedrockPanel: FC = () => {
  const { t } = useTranslation()
  const say = (key: string) => t(`settings.provider.aws-bedrock.${key}`)
  const bedrock = useAwsBedrockSettings()
  const accessKey = useDraft(bedrock.accessKeyId, bedrock.setAccessKeyId)
  const secretKey = useDraft(bedrock.secretAccessKey, bedrock.setSecretAccessKey)
  const apiKey = useDraft(bedrock.apiKey, bedrock.setApiKey)
  const region = useDraft(bedrock.region, bedrock.setRegion)
  const keyPage = PROVIDER_URLS['aws-bedrock']?.websites?.apiKey
  const secret = { spellCheck: false, style: BELOW }

  const iamFields = (
    <>
      <Subtitle style={GAP}>{say('access_key_id')}</Subtitle>
      <Input {...accessKey} style={BELOW} placeholder={say('access_key_id')} />
      {hintRow(say('access_key_id_help'))}
      <Subtitle style={GAP}>{say('secret_access_key')}</Subtitle>
      <Input.Password {...secretKey} {...secret} placeholder={say('secret_access_key')} />
      {keyPage ? <KeyPageRow href={keyPage} hint={say('secret_access_key_help')} /> : null}
    </>
  )

  const keyFields = (
    <>
      <Subtitle style={GAP}>{say('api_key')}</Subtitle>
      <Input.Password {...apiKey} {...secret} placeholder={say('api_key')} />
      {hintRow(say('api_key_help'))}
    </>
  )

  const methods = [
    { value: 'iam', label: say('auth_type_iam') },
    { value: 'apiKey', label: say('auth_type_api_key') }
  ]

  return (
    <>
      <Subtitle style={BELOW}>{say('title')}</Subtitle>
      <Alert showIcon type="info" style={BELOW} message={say('description')} />
      <Subtitle style={GAP}>{say('auth_type')}</Subtitle>
      <Radio.Group value={bedrock.authType} style={BELOW} onChange={({ target }) => bedrock.setAuthType(target.value)}>
        {methods.map(({ value, label }) => (
          <Radio key={value} value={value}>
            {label}
          </Radio>
        ))}
      </Radio.Group>
      {hintRow(say('auth_type_help'))}
      {bedrock.authType === 'iam' ? iamFields : null}
      {bedrock.authType === 'apiKey' ? keyFields : null}
      <Subtitle style={GAP}>{say('region')}</Subtitle>
      <Input {...region} style={BELOW} placeholder={DEFAULT_REGION} />
      {hintRow(say('region_help'))}
    </>
  )
}

export default BedrockPanel
