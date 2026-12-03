import { beforeEach, describe, expect, it, vi } from 'vitest'

const { authStateMock, reduxSelectMock, vertexAccessTokenMock } = vi.hoisted(() => ({
  authStateMock: vi.fn(),
  reduxSelectMock: vi.fn(),
  vertexAccessTokenMock: vi.fn()
}))

vi.mock('@main/services/EasyIdeaAuthBrokerService', () => ({
  easyIdeaAuthBrokerService: {
    getAuthState: authStateMock
  }
}))

vi.mock('@main/services/ReduxService', () => ({
  reduxService: {
    select: reduxSelectMock
  }
}))

vi.mock('@main/services/VertexAIService', () => ({
  default: {
    getInstance: () => ({
      getAccessToken: vertexAccessTokenMock
    })
  }
}))

import { buildOpenCodeProviderConfig } from '../providerConfig'

describe('buildOpenCodeProviderConfig', () => {
  beforeEach(() => {
    authStateMock.mockReset()
    reduxSelectMock.mockReset()
    vertexAccessTokenMock.mockReset()
  })

  it('maps EasyIdea personal provider to bearer-token backed openai-compatible config', async () => {
    authStateMock.mockReturnValue({
      accessToken: 'easyidea-token',
      apiBaseUrl: 'https://api.example.com',
      refreshToken: 'refresh-token'
    })

    const result = await buildOpenCodeProviderConfig({
      model: {
        id: 'easyidea-expert-agent',
        name: 'EasyIdea Expert Agent',
        provider: 'easyidea'
      } as any,
      modelName: 'EasyIdea Expert Agent',
      provider: {
        id: 'easyidea',
        easyideaMode: 'personal',
        type: 'openai',
        apiHost: 'http://127.0.0.1:4000/api/easyidea',
        apiKey: '',
        extra_headers: {},
        models: []
      } as any,
      providerKey: 'EasyIdea-easyidea'
    })

    expect(result.npm).toBe('@ai-sdk/openai-compatible')
    expect(result.options.apiKey).toBe('easyidea-token')
    expect(result.options.baseURL).toBe('https://api.example.com/api/easyidea')
    expect(result.options.headers.Authorization).toBe('Bearer easyidea-token')
  })

  it('maps EasyIdea enterprise provider to the enterprise API prefix with the login bearer token', async () => {
    authStateMock.mockReturnValue({
      accessToken: 'enterprise-token',
      apiBaseUrl: 'https://api.example.com',
      refreshToken: 'refresh-token'
    })

    const result = await buildOpenCodeProviderConfig({
      model: {
        id: 'easyidea-enterprise-expert-agent',
        name: 'EasyIdea Enterprise Expert Agent',
        provider: 'easyidea-enterprise'
      } as any,
      modelName: 'EasyIdea Enterprise Expert Agent',
      provider: {
        id: 'easyidea-enterprise',
        easyideaMode: 'enterprise',
        type: 'openai',
        apiHost: 'http://127.0.0.1:4000/api/enterprise',
        apiKey: '',
        extra_headers: {},
        models: []
      } as any,
      providerKey: 'EasyIdea-enterprise'
    })

    expect(result.npm).toBe('@ai-sdk/openai-compatible')
    expect(result.options.apiKey).toBe('enterprise-token')
    expect(result.options.baseURL).toBe('https://api.example.com/api/enterprise')
    expect(result.options.headers.Authorization).toBe('Bearer enterprise-token')
  })

  it('maps EasyIdea personal Anthropic model to bearer-token backed anthropic config', async () => {
    authStateMock.mockReturnValue({
      accessToken: 'easyidea-token',
      apiBaseUrl: 'https://api.example.com',
      refreshToken: 'refresh-token'
    })

    const result = await buildOpenCodeProviderConfig({
      model: {
        id: 'easyidea-super-agent',
        name: '超级模型组合(2x) Agent',
        provider: 'easyidea',
        endpoint_type: 'anthropic'
      } as any,
      modelName: '超级模型组合(2x) Agent',
      provider: {
        id: 'easyidea',
        easyideaMode: 'personal',
        type: 'openai',
        apiHost: 'http://127.0.0.1:4000/api/easyidea',
        anthropicApiHost: 'http://127.0.0.1:4000/api/easyidea',
        apiKey: '',
        extra_headers: {},
        models: []
      } as any,
      providerKey: 'easyidea'
    })

    expect(result.binding.endpointClass).toBe('anthropic')
    expect(result.npm).toBe('@ai-sdk/anthropic')
    expect(result.options.apiKey).toBe('easyidea-token')
    expect(result.options.baseURL).toBe('https://api.example.com/api/easyidea')
    expect(result.options.headers.Authorization).toBe('Bearer easyidea-token')
  })

  it('defaults kimi-k2.5 to openai-compatible config without an explicit endpoint type', async () => {
    const result = await buildOpenCodeProviderConfig({
      model: {
        id: 'moonshotai/kimi-k2.5',
        name: 'Kimi K2.5',
        provider: 'nvidia'
      } as any,
      modelName: 'Kimi K2.5',
      provider: {
        id: 'nvidia',
        type: 'openai',
        apiHost: 'https://integrate.api.nvidia.com',
        apiKey: 'token',
        extra_headers: {},
        models: []
      } as any,
      providerKey: 'EasyIdea-nvidia'
    })

    expect(result.binding.endpointClass).toBe('openai-chat')
    expect(result.binding.source).toBe('provider-default')
    expect(result.npm).toBe('@ai-sdk/openai-compatible')
    expect(result.options.baseURL).toBe('https://integrate.api.nvidia.com/v1')
  })

  it('uses anthropic config when the runtime forces anthropic mode and an anthropic host is configured', async () => {
    const result = await buildOpenCodeProviderConfig({
      bindingOverride: 'anthropic',
      model: {
        id: 'moonshotai/kimi-k2.5',
        name: 'Kimi K2.5',
        provider: 'moonshot'
      } as any,
      modelName: 'Kimi K2.5',
      provider: {
        id: 'moonshot',
        type: 'openai',
        anthropicApiHost: 'https://api.moonshot.cn/anthropic',
        apiHost: 'https://api.moonshot.cn/v1',
        apiKey: 'token',
        extra_headers: {},
        models: []
      } as any,
      providerKey: 'EasyIdea-moonshot'
    })

    expect(result.binding.endpointClass).toBe('anthropic')
    expect(result.binding.source).toBe('runtime-override')
    expect(result.npm).toBe('@ai-sdk/anthropic')
    expect(result.options.baseURL).toBe('https://api.moonshot.cn/anthropic')
  })

  it('prefers responses config when model endpoint_type is openai-response', async () => {
    const result = await buildOpenCodeProviderConfig({
      model: {
        id: 'moonshotai/kimi-k2.5',
        name: 'Kimi K2.5',
        provider: 'nvidia',
        endpoint_type: 'openai-response'
      } as any,
      modelName: 'Kimi K2.5',
      provider: {
        id: 'nvidia',
        type: 'openai',
        apiHost: 'https://integrate.api.nvidia.com/v1',
        apiKey: 'token',
        extra_headers: {},
        models: []
      } as any,
      providerKey: 'EasyIdea-nvidia'
    })

    expect(result.binding.endpointClass).toBe('openai-response')
    expect(result.npm).toBe('@ai-sdk/openai')
    expect(result.options.baseURL).toBe('https://integrate.api.nvidia.com/v1')
  })

  describe('Anthropic, Vertex AI and Bedrock', () => {
    const anthropic = (extra: Record<string, unknown> = {}) => ({
      model: { id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5', provider: 'anthropic' } as any,
      modelName: 'Claude Sonnet 4.5',
      provider: {
        id: 'anthropic',
        type: 'anthropic',
        apiHost: 'https://api.anthropic.com/v1',
        apiKey: 'test-anthropic-key',
        extra_headers: { 'X-Own': 'mine' },
        models: [],
        ...extra
      } as any,
      providerKey: 'EasyIdea-anthropic'
    })

    it('maps an Anthropic provider to the anthropic SDK with its API key', async () => {
      const result = await buildOpenCodeProviderConfig(anthropic())

      expect(result.binding.endpointClass).toBe('anthropic')
      expect(result.npm).toBe('@ai-sdk/anthropic')
      expect(result.options).toEqual({
        apiKey: 'test-anthropic-key',
        baseURL: 'https://api.anthropic.com',
        headers: {
          'anthropic-beta':
            'claude-code-20250219,interleaved-thinking-2025-05-14,fine-grained-tool-streaming-2025-05-14',
          'X-Own': 'mine'
        }
      })
      expect(authStateMock).not.toHaveBeenCalled()
    })

    it('treats an Anthropic provider still marked with the removed Claude sign-in like one with an API key', async () => {
      const stale = await buildOpenCodeProviderConfig(anthropic({ authType: 'oauth' }))

      expect(stale).toEqual(await buildOpenCodeProviderConfig(anthropic()))
      expect(stale.options.headers.Authorization).toBeUndefined()
    })

    it('refuses an Anthropic provider without an API key', async () => {
      await expect(buildOpenCodeProviderConfig(anthropic({ apiKey: '' }))).rejects.toThrow(
        "Provider 'anthropic' is missing credentials for OpenCode runtime"
      )
    })

    it("maps Vertex AI's Anthropic models with the service account's access token", async () => {
      reduxSelectMock.mockResolvedValue({
        projectId: 'test-project',
        location: 'us-east5',
        serviceAccount: { clientEmail: 'sa@proj.iam.gserviceaccount.com', privateKey: 'test-private-key' }
      })
      vertexAccessTokenMock.mockResolvedValue('vertex-token')

      const result = await buildOpenCodeProviderConfig({
        model: { id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5', provider: 'vertex-anthropic' } as any,
        modelName: 'Claude Sonnet 4.5',
        provider: {
          id: 'vertex-anthropic',
          type: 'vertex-anthropic',
          apiHost: '',
          apiKey: '',
          extra_headers: {},
          models: []
        } as any,
        providerKey: 'EasyIdea-vertex-anthropic'
      })

      expect(result.npm).toBe('@ai-sdk/google-vertex/anthropic')
      expect(result.options).toEqual({
        headers: { Authorization: 'Bearer vertex-token' },
        location: 'us-east5',
        project: 'test-project'
      })
      expect(reduxSelectMock).toHaveBeenCalledWith('state.llm.settings.vertexai')
    })

    it('maps AWS Bedrock with an API key and with IAM keys', async () => {
      const bedrock = {
        model: { id: 'anthropic.claude-3-5-sonnet-20241022-v2:0', name: 'Claude', provider: 'aws-bedrock' } as any,
        modelName: 'Claude',
        provider: {
          id: 'aws-bedrock',
          type: 'aws-bedrock',
          apiHost: '',
          apiKey: '',
          extra_headers: {},
          models: []
        } as any,
        providerKey: 'EasyIdea-aws-bedrock'
      }

      reduxSelectMock.mockResolvedValue({ authType: 'apiKey', apiKey: ' bedrock-key ', region: 'us-east-1' })
      const withKey = await buildOpenCodeProviderConfig(bedrock)
      expect(withKey.npm).toBe('@ai-sdk/amazon-bedrock')
      expect(withKey.options).toEqual({ apiKey: 'bedrock-key', region: 'us-east-1' })

      reduxSelectMock.mockResolvedValue({
        authType: 'iam',
        accessKeyId: 'test-access-key-id',
        secretAccessKey: 'test-secret',
        region: 'eu-west-1'
      })
      const withIam = await buildOpenCodeProviderConfig(bedrock)
      expect(withIam.options).toEqual({
        accessKeyId: 'test-access-key-id',
        region: 'eu-west-1',
        secretAccessKey: 'test-secret'
      })
    })
  })
})
