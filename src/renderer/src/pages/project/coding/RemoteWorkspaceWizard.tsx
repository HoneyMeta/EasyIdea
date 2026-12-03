import { CheckCircle, Desktop, Folder, FolderOpen, House, Key, Sparkle, TreeStructure } from '@phosphor-icons/react'
import { CodingWorkspaceGateway } from '@renderer/services/CodingWorkspaceGateway'
import { createDefaultManagedCodeServerMetadata, getLocalCodingRoot } from '@renderer/services/CodingWorkspaceService'
import type { CodingWorkspaceProfile, RemoteLinuxWorkspaceAuthType } from '@renderer/types/easyidea'
import type {
  RemoteWorkspaceBrowseDirectoryEntry,
  RemoteWorkspaceConnectionTestRequest,
  RemoteWorkspaceConnectionTestResult
} from '@shared/remoteWorkspace'
import { App, Button, Checkbox, Input, Modal, Radio, Space, Spin, Steps, Typography } from 'antd'
import type { FC, ReactNode } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import styled from 'styled-components'

const DEFAULT_COPY_EXCLUDES = [
  'node_modules',
  '.venv',
  'venv',
  'dist',
  'build',
  'out',
  'coverage',
  '__pycache__',
  '.pytest_cache'
]

interface RemoteWorkspaceWizardProps {
  open: boolean
  projectId: string
  projectDataPath: string
  initialProfile?: CodingWorkspaceProfile | null
  onClose: () => void
  onCompleted: (profile: CodingWorkspaceProfile) => void
  onDeleted?: (profileId: string) => void
}

function normalizeRemotePath(inputPath: string): string {
  const normalized = (inputPath || '').replace(/\\/g, '/').trim()
  if (!normalized) {
    return '/'
  }
  const collapsed = normalized.replace(/\/+/g, '/')
  if (collapsed === '/') {
    return '/'
  }
  return collapsed.endsWith('/') && collapsed.length > 1 ? collapsed.slice(0, -1) : collapsed
}

function getParentRemotePath(inputPath: string): string {
  const normalized = normalizeRemotePath(inputPath)
  if (normalized === '/' || !normalized.startsWith('/')) {
    return '/'
  }
  const segments = normalized.split('/').filter(Boolean)
  if (segments.length <= 1) {
    return '/'
  }
  return `/${segments.slice(0, -1).join('/')}`
}

function buildSuggestedRoot(homeDir: string | undefined, projectId: string): string {
  if (homeDir) {
    return `${homeDir}/easyidea/${projectId}`
  }
  return `/tmp/easyidea/${projectId}`
}

function buildConnectionKey(params: {
  host: string
  port: number
  username: string
  authType: RemoteLinuxWorkspaceAuthType
  password?: string
  privateKeyPath?: string
  passphrase?: string
}): string {
  return [
    params.host.trim(),
    String(params.port),
    params.username.trim(),
    params.authType,
    params.authType === 'password' ? params.password || '' : '',
    params.authType === 'privateKey' ? params.privateKeyPath?.trim() || '' : '',
    params.authType === 'privateKey' ? params.passphrase || '' : ''
  ].join('::')
}

const RemoteWorkspaceWizard: FC<RemoteWorkspaceWizardProps> = ({
  open,
  projectId,
  projectDataPath,
  initialProfile,
  onClose,
  onCompleted,
  onDeleted
}) => {
  const { message: messageApi, modal } = App.useApp()
  const { t } = useTranslation()
  const isEditing = Boolean(initialProfile)
  const [step, setStep] = useState(0)
  const [name, setName] = useState(t('coding.remoteWizard.defaultName'))
  const [host, setHost] = useState('')
  const [port, setPort] = useState('22')
  const [username, setUsername] = useState('root')
  const [authType, setAuthType] = useState<RemoteLinuxWorkspaceAuthType>('password')
  const [password, setPassword] = useState('')
  const [privateKeyPath, setPrivateKeyPath] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [remoteRoot, setRemoteRoot] = useState('')
  const [directoryInputPath, setDirectoryInputPath] = useState('/')
  const [copyInit, setCopyInit] = useState(true)
  const [testing, setTesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [browseLoading, setBrowseLoading] = useState(false)
  const [browseCurrentPath, setBrowseCurrentPath] = useState('/')
  const [browseEntries, setBrowseEntries] = useState<RemoteWorkspaceBrowseDirectoryEntry[]>([])
  const [browseError, setBrowseError] = useState('')
  const [testedConnectionKey, setTestedConnectionKey] = useState('')
  const [testResult, setTestResult] = useState<RemoteWorkspaceConnectionTestResult | null>(null)
  const skipNextConnectionResetRef = useRef<string | null>(null)

  const portNumber = useMemo(() => Number.parseInt(port, 10) || 22, [port])
  const localCodesPath = useMemo(() => getLocalCodingRoot(projectDataPath), [projectDataPath])
  const suggestedRoot = useMemo(
    () => buildSuggestedRoot(testResult?.homeDir, projectId),
    [projectId, testResult?.homeDir]
  )
  const hasBrowseApi = typeof window.api.remoteWorkspace?.browseDirectory === 'function'
  const connectionKey = useMemo(
    () =>
      buildConnectionKey({
        host,
        port: portNumber,
        username,
        authType,
        password,
        privateKeyPath,
        passphrase
      }),
    [authType, host, passphrase, password, portNumber, privateKeyPath, username]
  )
  const hasValidConnectionTest = Boolean(testResult?.success) && testedConnectionKey === connectionKey
  const hasSavedPassword = Boolean(isEditing && initialProfile?.remoteConfig.authType === 'password')
  const hasSavedPrivateKeyPassphrase = Boolean(isEditing && initialProfile?.remoteConfig.authType === 'privateKey')
  const directoryEntries = useMemo(() => browseEntries.filter((entry) => entry.isDirectory), [browseEntries])
  const confirmedRemoteRoot = useMemo(() => (remoteRoot ? normalizeRemotePath(remoteRoot) : ''), [remoteRoot])
  const currentDirectoryInput = useMemo(() => normalizeRemotePath(directoryInputPath), [directoryInputPath])

  const buildConnectionRequest = useCallback(
    (): RemoteWorkspaceConnectionTestRequest => ({
      profileId: initialProfile?.id,
      host: host.trim(),
      port: portNumber,
      username: username.trim(),
      authType,
      password: authType === 'password' ? password : undefined,
      privateKeyPath: authType === 'privateKey' ? privateKeyPath.trim() : undefined,
      passphrase: authType === 'privateKey' ? passphrase : undefined
    }),
    [authType, host, initialProfile?.id, passphrase, password, portNumber, privateKeyPath, username]
  )

  const canGoNext = useMemo(() => {
    if (step === 0) {
      return Boolean(name.trim() && host.trim() && username.trim())
    }
    if (step === 1) {
      if (authType === 'password') {
        return Boolean(password || (isEditing && initialProfile?.remoteConfig.authType === 'password'))
      }
      return Boolean(privateKeyPath.trim())
    }
    if (step === 2) {
      return Boolean(hasValidConnectionTest && confirmedRemoteRoot)
    }
    return true
  }, [
    authType,
    confirmedRemoteRoot,
    hasValidConnectionTest,
    host,
    initialProfile?.remoteConfig.authType,
    isEditing,
    name,
    password,
    privateKeyPath,
    step,
    username
  ])

  useEffect(() => {
    if (!open) {
      skipNextConnectionResetRef.current = null
      setStep(0)
      setName(t('coding.remoteWizard.defaultName'))
      setHost('')
      setPort('22')
      setUsername('root')
      setAuthType('password')
      setPassword('')
      setPrivateKeyPath('')
      setPassphrase('')
      setRemoteRoot('')
      setDirectoryInputPath('/')
      setCopyInit(true)
      setTesting(false)
      setSaving(false)
      setBrowseLoading(false)
      setBrowseCurrentPath('/')
      setBrowseEntries([])
      setBrowseError('')
      setTestedConnectionKey('')
      setTestResult(null)
      return
    }

    if (!initialProfile) {
      return
    }

    const nextRemoteRoot = normalizeRemotePath(initialProfile.remoteConfig.remoteRoot)
    const nextConnectionKey = buildConnectionKey({
      host: initialProfile.remoteConfig.host,
      port: initialProfile.remoteConfig.port,
      username: initialProfile.remoteConfig.username,
      authType: initialProfile.remoteConfig.authType,
      password: '',
      privateKeyPath: initialProfile.remoteConfig.privateKeyPath,
      passphrase: ''
    })

    skipNextConnectionResetRef.current = nextConnectionKey
    setStep(0)
    setName(initialProfile.name)
    setHost(initialProfile.remoteConfig.host)
    setPort(String(initialProfile.remoteConfig.port || 22))
    setUsername(initialProfile.remoteConfig.username)
    setAuthType(initialProfile.remoteConfig.authType)
    setPassword('')
    setPrivateKeyPath(initialProfile.remoteConfig.privateKeyPath || '')
    setPassphrase('')
    setRemoteRoot(nextRemoteRoot)
    setDirectoryInputPath(nextRemoteRoot)
    setCopyInit(false)
    setTesting(false)
    setSaving(false)
    setBrowseLoading(false)
    setBrowseCurrentPath(nextRemoteRoot)
    setBrowseEntries([])
    setBrowseError('')
    setTestedConnectionKey(nextConnectionKey)
    setTestResult({
      success: true,
      fingerprint: initialProfile.remoteConfig.fingerprint,
      arch: initialProfile.remoteConfig.arch,
      homeDir: initialProfile.remoteConfig.homeDir
    })
  }, [initialProfile, open, t])

  useEffect(() => {
    if (!open) {
      return
    }
    if (skipNextConnectionResetRef.current && skipNextConnectionResetRef.current === connectionKey) {
      skipNextConnectionResetRef.current = null
      return
    }
    setTestResult(null)
    setTestedConnectionKey('')
    setRemoteRoot('')
    setDirectoryInputPath('/')
    setBrowseCurrentPath('/')
    setBrowseEntries([])
    setBrowseError('')
  }, [connectionKey, open])

  const loadBrowseDirectory = useCallback(
    async (targetPath: string, requestOverride?: RemoteWorkspaceConnectionTestRequest) => {
      const nextPath = normalizeRemotePath(targetPath)
      setDirectoryInputPath(nextPath)

      if (!hasBrowseApi) {
        setBrowseError(t('coding.remoteWizard.browseApiMissing'))
        setBrowseEntries([])
        setBrowseCurrentPath(nextPath)
        return
      }

      const request = requestOverride || buildConnectionRequest()
      setBrowseLoading(true)
      setBrowseError('')
      try {
        const result = await window.api.remoteWorkspace.browseDirectory({
          ...request,
          dirPath: nextPath
        })
        setBrowseCurrentPath(result.currentPath)
        setBrowseEntries(result.entries)
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error)
        setBrowseError(text)
        setBrowseEntries([])
        setBrowseCurrentPath(nextPath)
      } finally {
        setBrowseLoading(false)
      }
    },
    [buildConnectionRequest, hasBrowseApi, t]
  )

  const handleTestConnection = useCallback(async () => {
    setTesting(true)
    try {
      const request = buildConnectionRequest()
      const result = await window.api.remoteWorkspace.testConnection(request)
      setTestResult(result)
      if (!result.success) {
        setTestedConnectionKey('')
        messageApi.error(result.error || t('coding.remoteWizard.testFailed'))
        return
      }

      setTestedConnectionKey(connectionKey)
      setRemoteRoot('')
      setDirectoryInputPath('/')
      setBrowseCurrentPath('/')
      setStep(2)
      messageApi.success(t('coding.remoteWizard.testSuccess'))
      await loadBrowseDirectory('/', request)
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      setTestResult({ success: false, error: text })
      setTestedConnectionKey('')
      messageApi.error(text)
    } finally {
      setTesting(false)
    }
  }, [buildConnectionRequest, connectionKey, loadBrowseDirectory, messageApi, t])

  const handleConfirmDirectory = useCallback(() => {
    const normalizedPath = normalizeRemotePath(directoryInputPath)
    setRemoteRoot(normalizedPath)
    messageApi.success(t('coding.remoteWizard.directorySelected', { path: normalizedPath }))
  }, [directoryInputPath, messageApi, t])

  const handleComplete = useCallback(async () => {
    if (!hasValidConnectionTest) {
      messageApi.warning(t('coding.remoteWizard.completeTestFirst'))
      return
    }

    setSaving(true)
    try {
      const nextRemoteConfig: CodingWorkspaceProfile['remoteConfig'] = {
        platform: 'linux',
        host: host.trim(),
        port: portNumber,
        username: username.trim(),
        authType,
        privateKeyPath: authType === 'privateKey' ? privateKeyPath.trim() : undefined,
        remoteRoot: confirmedRemoteRoot,
        fingerprint: testResult?.fingerprint,
        arch: testResult?.arch,
        homeDir: testResult?.homeDir,
        managedCodeServer: initialProfile?.remoteConfig.managedCodeServer || createDefaultManagedCodeServerMetadata()
      }

      const profile = initialProfile
        ? await CodingWorkspaceGateway.saveProfile({
            ...initialProfile,
            name: name.trim(),
            remoteConfig: nextRemoteConfig
          })
        : await CodingWorkspaceGateway.createProfile({
            projectId,
            name: name.trim(),
            remoteConfig: nextRemoteConfig
          })

      const remoteConfigChanged =
        !!initialProfile &&
        (initialProfile.remoteConfig.host !== nextRemoteConfig.host ||
          initialProfile.remoteConfig.port !== nextRemoteConfig.port ||
          initialProfile.remoteConfig.username !== nextRemoteConfig.username ||
          initialProfile.remoteConfig.authType !== nextRemoteConfig.authType ||
          (initialProfile.remoteConfig.privateKeyPath || '') !== (nextRemoteConfig.privateKeyPath || '') ||
          initialProfile.remoteConfig.remoteRoot !== nextRemoteConfig.remoteRoot)

      if (remoteConfigChanged) {
        await window.api.remoteWorkspace.stopIdeSession(profile.id).catch(() => undefined)
      }

      if (initialProfile && initialProfile.remoteConfig.authType !== authType) {
        await CodingWorkspaceGateway.deleteSecret(profile.id)
      }

      if (authType === 'password') {
        if (password) {
          await CodingWorkspaceGateway.saveSecret(profile.id, { password })
        }
      } else if (passphrase) {
        await CodingWorkspaceGateway.saveSecret(profile.id, { passphrase })
      }

      if (!isEditing && copyInit) {
        const localEntryPaths = await window.api.file
          .listDirectory(localCodesPath, {
            recursive: false,
            includeHidden: true,
            includeFiles: true,
            includeDirectories: true,
            maxEntries: 100000,
            searchPattern: '.'
          })
          .catch(() => [])

        const uploadResult = await window.api.remoteWorkspace.uploadLocalEntries({
          profileId: profile.id,
          sourcePaths: localEntryPaths,
          targetDir: confirmedRemoteRoot,
          requireEmptyTarget: true,
          conflictStrategy: 'autoRename',
          excludePatterns: DEFAULT_COPY_EXCLUDES
        })

        if (!uploadResult.success) {
          throw new Error(uploadResult.error || t('coding.remoteWizard.remoteInitFailed'))
        }
      }

      await CodingWorkspaceGateway.activateRemote(projectId, profile.id)
      messageApi.success(isEditing ? t('coding.remoteWizard.settingsUpdated') : t('coding.remoteWizard.savedActivated'))
      onCompleted(profile)
      onClose()
    } catch (error) {
      messageApi.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }, [
    authType,
    confirmedRemoteRoot,
    copyInit,
    hasValidConnectionTest,
    host,
    localCodesPath,
    messageApi,
    name,
    onClose,
    onCompleted,
    passphrase,
    password,
    portNumber,
    privateKeyPath,
    projectId,
    initialProfile,
    isEditing,
    t,
    testResult?.arch,
    testResult?.fingerprint,
    testResult?.homeDir,
    username
  ])

  const handleDelete = useCallback(() => {
    if (!initialProfile) {
      return
    }

    modal.confirm({
      title: t('coding.remoteWizard.deleteConfirmTitle'),
      content: t('coding.remoteWizard.deleteConfirmContent', { name: initialProfile.name }),
      okText: t('common.delete'),
      okButtonProps: { danger: true },
      cancelText: t('common.cancel'),
      onOk: async () => {
        await CodingWorkspaceGateway.deleteProfile(projectId, initialProfile.id)
        messageApi.success(t('coding.remoteWizard.deleted'))
        onDeleted?.(initialProfile.id)
        onClose()
      }
    })
  }, [initialProfile, messageApi, modal, onClose, onDeleted, projectId, t])

  const footer = (
    <Space>
      {isEditing ? (
        <Button danger onClick={handleDelete}>
          {t('common.delete')}
        </Button>
      ) : null}
      <Button onClick={onClose}>{t('common.cancel')}</Button>
      {step > 0 ? (
        <Button onClick={() => setStep((value) => value - 1)}>{t('coding.remoteWizard.prevStep')}</Button>
      ) : null}
      {step === 0 ? (
        <Button type="primary" onClick={() => setStep(1)} disabled={!canGoNext}>
          {t('coding.remoteWizard.nextStep')}
        </Button>
      ) : null}
      {step === 1 ? (
        <Button type="primary" loading={testing} onClick={() => void handleTestConnection()} disabled={!canGoNext}>
          {hasValidConnectionTest ? t('coding.remoteWizard.retestContinue') : t('coding.remoteWizard.testContinue')}
        </Button>
      ) : null}
      {step === 2 ? (
        <Button type="primary" onClick={() => setStep(3)} disabled={!canGoNext}>
          {t('coding.remoteWizard.nextStep')}
        </Button>
      ) : null}
      {step === 3 ? (
        <Button type="primary" loading={saving} onClick={() => void handleComplete()}>
          {isEditing ? t('coding.remoteWizard.saveActivate') : t('coding.remoteWizard.completeActivate')}
        </Button>
      ) : null}
    </Space>
  )

  return (
    <Modal
      open={open}
      title={null}
      onCancel={onClose}
      footer={footer}
      width={860}
      destroyOnHidden
      styles={{ body: { padding: '24px 24px 20px' } }}>
      <Header>
        <HeaderIcon>
          <Desktop size={22} weight="duotone" />
        </HeaderIcon>
        <div>
          <HeaderTitle>
            {isEditing ? t('coding.remoteWizard.editTitle') : t('coding.remoteWizard.addTitle')}
          </HeaderTitle>
          <HeaderSubtitle>Linux + SSH · managed code-server</HeaderSubtitle>
        </div>
      </Header>

      <Steps
        current={step}
        items={[
          { title: t('coding.remoteWizard.stepServer') },
          { title: t('coding.remoteWizard.stepAuth') },
          { title: t('coding.remoteWizard.stepDirectory') },
          { title: t('coding.remoteWizard.stepDone') }
        ]}
        style={{ marginBottom: 24 }}
      />

      {step === 0 ? (
        <StepShell>
          <SectionCard>
            <SectionHeader>
              <SectionIcon>
                <Desktop size={18} weight="duotone" />
              </SectionIcon>
              <div>
                <SectionTitle>{t('coding.remoteWizard.serverSectionTitle')}</SectionTitle>
                <SectionHint>{t('coding.remoteWizard.serverSectionHint')}</SectionHint>
              </div>
            </SectionHeader>
            <Field label={t('coding.remoteWizard.workspaceNameLabel')}>
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t('coding.remoteWizard.workspaceNamePlaceholder')}
              />
            </Field>
            <TwoColumn>
              <Field label={t('coding.remoteWizard.hostLabel')}>
                <Input
                  value={host}
                  onChange={(event) => setHost(event.target.value)}
                  placeholder={t('coding.remoteWizard.hostPlaceholder')}
                />
              </Field>
              <Field label={t('coding.remoteWizard.portLabel')}>
                <Input value={port} onChange={(event) => setPort(event.target.value)} />
              </Field>
            </TwoColumn>
            <Field label={t('coding.remoteWizard.usernameLabel')}>
              <Input value={username} onChange={(event) => setUsername(event.target.value)} />
            </Field>
          </SectionCard>
        </StepShell>
      ) : null}

      {step === 1 ? (
        <StepShell>
          <SectionCard>
            <SectionHeader>
              <SectionIcon>
                <Key size={18} weight="duotone" />
              </SectionIcon>
              <div>
                <SectionTitle>{t('coding.remoteWizard.authSectionTitle')}</SectionTitle>
                <SectionHint>{t('coding.remoteWizard.authSectionHint')}</SectionHint>
              </div>
            </SectionHeader>
            <Field label={t('coding.remoteWizard.authMethodLabel')}>
              <Radio.Group value={authType} onChange={(event) => setAuthType(event.target.value)}>
                <Radio.Button value="password">{t('coding.remoteWizard.authPassword')}</Radio.Button>
                <Radio.Button value="privateKey">{t('coding.remoteWizard.authPrivateKey')}</Radio.Button>
              </Radio.Group>
            </Field>
            {authType === 'password' ? (
              <Field label={t('coding.remoteWizard.passwordLabel')}>
                <>
                  <Input.Password
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder={hasSavedPassword ? t('coding.remoteWizard.passwordSavedPlaceholder') : undefined}
                  />
                  {hasSavedPassword ? (
                    <CredentialHint $tone={password ? 'editing' : 'saved'}>
                      <CheckCircle size={14} weight={password ? 'duotone' : 'fill'} />
                      <span>
                        {password
                          ? t('coding.remoteWizard.passwordReplaceHint')
                          : t('coding.remoteWizard.passwordSavedHint')}
                      </span>
                    </CredentialHint>
                  ) : null}
                </>
              </Field>
            ) : (
              <>
                <Field label={t('coding.remoteWizard.privateKeyPathLabel')}>
                  <Input
                    value={privateKeyPath}
                    onChange={(event) => setPrivateKeyPath(event.target.value)}
                    placeholder={t('coding.remoteWizard.privateKeyPathPlaceholder')}
                  />
                </Field>
                <Field label={t('coding.remoteWizard.passphraseLabel')}>
                  <>
                    <Input.Password
                      value={passphrase}
                      onChange={(event) => setPassphrase(event.target.value)}
                      placeholder={
                        hasSavedPrivateKeyPassphrase
                          ? t('coding.remoteWizard.passphraseSavedPlaceholder')
                          : t('coding.remoteWizard.passphraseEmptyPlaceholder')
                      }
                    />
                    {hasSavedPrivateKeyPassphrase ? (
                      <CredentialHint $tone={passphrase ? 'editing' : 'saved'}>
                        <CheckCircle size={14} weight={passphrase ? 'duotone' : 'fill'} />
                        <span>
                          {passphrase
                            ? t('coding.remoteWizard.passphraseReplaceHint')
                            : t('coding.remoteWizard.passphraseSavedHint')}
                        </span>
                      </CredentialHint>
                    ) : null}
                  </>
                </Field>
              </>
            )}
          </SectionCard>

          <SectionCard>
            <SectionHeader>
              <SectionIcon>
                <Sparkle size={18} weight="duotone" />
              </SectionIcon>
              <div>
                <SectionTitle>{t('coding.remoteWizard.resultSectionTitle')}</SectionTitle>
                <SectionHint>{t('coding.remoteWizard.resultSectionHint')}</SectionHint>
              </div>
            </SectionHeader>
            {testResult?.success ? (
              <StatusRow $tone="success">
                <CheckCircle size={18} weight="fill" />
                <div>
                  <div>{t('coding.remoteWizard.lastTestSuccess')}</div>
                  <StatusSubtext>
                    {t('coding.remoteWizard.testSuccessDetail', {
                      home: testResult.homeDir || t('coding.remoteWizard.unknown'),
                      arch: testResult.arch || t('coding.remoteWizard.unknown')
                    })}
                  </StatusSubtext>
                </div>
              </StatusRow>
            ) : testResult?.error ? (
              <StatusRow $tone="danger">
                <CheckCircle size={18} weight="fill" />
                <div>
                  <div>{t('coding.remoteWizard.lastTestFailed')}</div>
                  <StatusSubtext>{testResult.error}</StatusSubtext>
                </div>
              </StatusRow>
            ) : (
              <StatusRow $tone="muted">
                <CheckCircle size={18} weight="duotone" />
                <div>
                  <div>{t('coding.remoteWizard.noTestYet')}</div>
                  <StatusSubtext>{t('coding.remoteWizard.noTestYetHint')}</StatusSubtext>
                </div>
              </StatusRow>
            )}
          </SectionCard>
        </StepShell>
      ) : null}

      {step === 2 ? (
        <StepShell>
          <SectionCard>
            <SectionHeader>
              <SectionIcon>
                <FolderOpen size={18} weight="duotone" />
              </SectionIcon>
              <div>
                <SectionTitle>{t('coding.remoteWizard.dirSectionTitle')}</SectionTitle>
                <SectionHint>{t('coding.remoteWizard.dirSectionHint')}</SectionHint>
              </div>
            </SectionHeader>

            <PathInputRow>
              <StyledInput
                value={directoryInputPath}
                onChange={(event) => setDirectoryInputPath(event.target.value)}
                onPressEnter={() => void loadBrowseDirectory(directoryInputPath)}
                placeholder="/"
              />
              <Button
                onClick={() => void loadBrowseDirectory(directoryInputPath)}
                disabled={browseLoading || !hasValidConnectionTest}>
                {t('coding.remoteWizard.open')}
              </Button>
              <Button type="primary" onClick={handleConfirmDirectory}>
                {t('common.confirm')}
              </Button>
            </PathInputRow>

            <ConfirmStrip>
              <SelectionSummary>
                <SelectionLabel>{t('coding.remoteWizard.selectedDir')}</SelectionLabel>
                <SelectionPath>{confirmedRemoteRoot || t('coding.remoteWizard.notConfirmed')}</SelectionPath>
              </SelectionSummary>
              {!isEditing ? (
                <Checkbox checked={copyInit} onChange={(event) => setCopyInit(event.target.checked)}>
                  {t('coding.remoteWizard.copyLocalCodes')}
                </Checkbox>
              ) : null}
            </ConfirmStrip>

            <ToolbarRow>
              <Button
                onClick={() => void loadBrowseDirectory('/')}
                disabled={browseLoading || !hasValidConnectionTest}
                icon={<House size={14} />}>
                /
              </Button>
              <Button
                onClick={() => void loadBrowseDirectory(getParentRemotePath(directoryInputPath))}
                disabled={browseLoading || currentDirectoryInput === '/'}>
                {t('coding.remoteWizard.parentDir')}
              </Button>
              <Button
                onClick={() => {
                  setDirectoryInputPath(suggestedRoot)
                  setRemoteRoot(suggestedRoot)
                }}>
                {t('coding.remoteWizard.useRecommendedDir')}
              </Button>
            </ToolbarRow>

            <DirectoryShell>
              <DirectoryHeader>
                <div>
                  <DirectoryTitle>{t('coding.remoteWizard.currentPath')}</DirectoryTitle>
                  <DirectoryPath>{browseCurrentPath}</DirectoryPath>
                </div>
                <DirectoryMeta>
                  {t('coding.remoteWizard.folderCount', { count: directoryEntries.length })}
                </DirectoryMeta>
              </DirectoryHeader>

              {browseLoading ? (
                <DirectoryState>
                  <Spin />
                  <DirectoryStateText>{t('coding.remoteWizard.loadingDir')}</DirectoryStateText>
                </DirectoryState>
              ) : browseError ? (
                <DirectoryState>
                  <Typography.Text type="danger">{browseError}</Typography.Text>
                  <Button onClick={() => void loadBrowseDirectory(directoryInputPath || '/')}>
                    {t('coding.remoteWizard.retryRead')}
                  </Button>
                </DirectoryState>
              ) : directoryEntries.length > 0 ? (
                <DirectoryList>
                  {directoryEntries.map((entry) => (
                    <DirectoryItem
                      key={entry.path}
                      $active={currentDirectoryInput === normalizeRemotePath(entry.path)}
                      onClick={() => void loadBrowseDirectory(entry.path)}>
                      <DirectoryItemMain>
                        <Folder size={18} weight="duotone" />
                        <div>
                          <DirectoryItemName>{entry.name}</DirectoryItemName>
                          <DirectoryItemPath>{entry.path}</DirectoryItemPath>
                        </div>
                      </DirectoryItemMain>
                      <TreeStructure size={16} />
                    </DirectoryItem>
                  ))}
                </DirectoryList>
              ) : (
                <DirectoryState>
                  <DirectoryEmpty>{t('coding.remoteWizard.noSubFolders')}</DirectoryEmpty>
                </DirectoryState>
              )}
            </DirectoryShell>
          </SectionCard>

          <CompactHint>
            {isEditing ? t('coding.remoteWizard.editDirHint') : t('coding.remoteWizard.copyDirHint')}
          </CompactHint>
        </StepShell>
      ) : null}

      {step === 3 ? (
        <StepShell>
          <SectionCard>
            <SectionHeader>
              <SectionIcon>
                <CheckCircle size={18} weight="duotone" />
              </SectionIcon>
              <div>
                <SectionTitle>{t('coding.remoteWizard.confirmSectionTitle')}</SectionTitle>
                <SectionHint>{t('coding.remoteWizard.confirmSectionHint')}</SectionHint>
              </div>
            </SectionHeader>
            <InfoGrid>
              <InfoItem>
                <InfoLabel>{t('coding.remoteWizard.infoName')}</InfoLabel>
                <InfoValue>{name}</InfoValue>
              </InfoItem>
              <InfoItem>
                <InfoLabel>{t('coding.remoteWizard.infoHost')}</InfoLabel>
                <InfoValue>
                  {username}@{host}:{portNumber}
                </InfoValue>
              </InfoItem>
              <InfoItem>
                <InfoLabel>{t('coding.remoteWizard.infoRemoteDir')}</InfoLabel>
                <InfoValue>{confirmedRemoteRoot}</InfoValue>
              </InfoItem>
              <InfoItem>
                <InfoLabel>{t('coding.remoteWizard.infoAuthMethod')}</InfoLabel>
                <InfoValue>
                  {authType === 'password'
                    ? t('coding.remoteWizard.authPassword')
                    : t('coding.remoteWizard.authPrivateKey')}
                </InfoValue>
              </InfoItem>
              {!isEditing ? (
                <InfoItem>
                  <InfoLabel>{t('coding.remoteWizard.infoCopyInit')}</InfoLabel>
                  <InfoValue>{copyInit ? t('coding.remoteWizard.yes') : t('coding.remoteWizard.no')}</InfoValue>
                </InfoItem>
              ) : null}
            </InfoGrid>
          </SectionCard>
        </StepShell>
      ) : null}
    </Modal>
  )
}

const Field: FC<{ label: string; children: ReactNode }> = ({ label, children }) => {
  return (
    <FieldBlock>
      <FieldLabel>{label}</FieldLabel>
      {children}
    </FieldBlock>
  )
}

const Header = styled.div`
  display: flex; align-items: center; gap: 14px; padding-top: 12px; margin-bottom: 20px;
`

const HeaderIcon = styled.div`
  width: 42px; height: 42px; border-radius: 12px; display: inline-flex; align-items: center;
  justify-content: center; background: var(--color-primary-bg, rgba(22, 119, 255, 0.12));
  color: var(--color-primary, #1677ff);
`

const HeaderTitle = styled.div`
  font-size: 24px; font-weight: 700; line-height: 1.2;
`

const HeaderSubtitle = styled.div`
  margin-top: 4px; color: var(--color-text-3); font-size: 13px;
`

const StepShell = styled.div`
  display: grid; gap: 14px;
`

const SectionCard = styled.div`
  border: 1px solid var(--color-border); border-radius: 12px; padding: 16px;
  background: var(--color-background-soft, rgba(0, 0, 0, 0.015));
`

const SectionHeader = styled.div`
  display: flex; align-items: flex-start; gap: 12px; margin-bottom: 14px;
`

const SectionIcon = styled.div`
  width: 32px; height: 32px; border-radius: 10px; display: inline-flex; align-items: center;
  justify-content: center; background: var(--color-background-mute, rgba(0, 0, 0, 0.04));
  color: var(--color-text-2); flex-shrink: 0;
`

const SectionTitle = styled.div`
  font-size: 16px; font-weight: 600;
`

const SectionHint = styled.div`
  margin-top: 4px; color: var(--color-text-3); font-size: 12px;
`

const FieldBlock = styled.div`
  display: grid; gap: 8px;
  & + & { margin-top: 14px; }
`

const FieldLabel = styled.div`
  font-size: 13px; font-weight: 600; color: var(--color-text-2);
`

const CredentialHint = styled.div<{ $tone: 'saved' | 'editing' }>`
  display: inline-flex; align-items: center; gap: 6px; font-size: 12px; line-height: 1.5;
  color: ${({ $tone }) => ($tone === 'editing' ? 'var(--color-primary)' : 'var(--color-success, #389e0d)')};
`

const TwoColumn = styled.div`
  display: grid; grid-template-columns: minmax(0, 1fr) 160px; gap: 14px;
  @media (max-width: 720px) { grid-template-columns: 1fr; }
`

const StatusRow = styled.div<{ $tone: 'success' | 'danger' | 'muted' }>`
  display: flex; align-items: flex-start; gap: 12px; padding: 14px 16px; border-radius: 12px;
  color: ${({ $tone }) =>
    $tone === 'success'
      ? 'var(--color-success, #2b8a3e)'
      : $tone === 'danger'
        ? 'var(--color-error, #d92d20)'
        : 'var(--color-text-2)'};
  background: ${({ $tone }) =>
    $tone === 'success'
      ? 'rgba(43, 138, 62, 0.08)'
      : $tone === 'danger'
        ? 'rgba(217, 45, 32, 0.08)'
        : 'var(--color-background-mute, rgba(0, 0, 0, 0.04))'};
`

const StatusSubtext = styled.div`
  margin-top: 4px; color: var(--color-text-3); font-size: 13px;
`

const PathInputRow = styled.div`
  display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 8px;
  @media (max-width: 720px) { grid-template-columns: 1fr; }
`

const StyledInput = styled(Input)`
  height: 40px; font-size: 14px;
`

const ToolbarRow = styled.div`
  display: flex; flex-wrap: wrap; gap: 8px;
`

const ConfirmStrip = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 14px;
  border: 1px solid rgba(43, 138, 62, 0.18); border-radius: 12px; background: rgba(43, 138, 62, 0.05);
  @media (max-width: 720px) { align-items: flex-start; flex-direction: column; }
`

const SelectionSummary = styled.div`
  min-width: 0;
`

const SelectionLabel = styled.div`
  font-size: 12px; color: var(--color-text-3);
`

const DirectoryShell = styled.div`
  border: 1px solid var(--color-border); border-radius: 12px; background: var(--color-background);
  overflow: hidden;
`

const DirectoryHeader = styled.div`
  display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 14px;
  border-bottom: 1px solid var(--color-border); background: var(--color-background-soft, rgba(0, 0, 0, 0.02));
`

const DirectoryTitle = styled.div`
  font-size: 13px; color: var(--color-text-3);
`

const DirectoryPath = styled.div`
  margin-top: 4px; font-weight: 600; word-break: break-all;
`

const DirectoryMeta = styled.div`
  color: var(--color-text-3); font-size: 13px; white-space: nowrap;
`

const DirectoryState = styled.div`
  min-height: 180px; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 10px; padding: 20px;
`

const DirectoryStateText = styled.div`
  font-size: 13px; color: var(--color-text-3);
`

const DirectoryList = styled.div`
  max-height: 280px; overflow-y: auto; padding: 8px; display: grid; gap: 6px;
`

const DirectoryItem = styled.button<{ $active: boolean }>`
  width: 100%;
  border: 1px solid ${({ $active }) => ($active ? 'var(--color-primary, #1677ff)' : 'var(--color-border)')};
  border-radius: 10px; padding: 10px 12px;
  background: ${({ $active }) => ($active ? 'var(--color-primary-bg, rgba(22, 119, 255, 0.08))' : 'var(--color-background)')};
  color: var(--color-text); display: flex; align-items: center; justify-content: space-between; gap: 12px;
  text-align: left; cursor: pointer; transition: all 0.15s ease;
  &:hover {
    border-color: var(--color-primary, #1677ff);
    background: var(--color-primary-bg, rgba(22, 119, 255, 0.08));
  }
`

const DirectoryItemMain = styled.div`
  display: flex; align-items: flex-start; gap: 10px; min-width: 0;
`

const DirectoryItemName = styled.div`
  font-weight: 600;
`

const DirectoryItemPath = styled.div`
  margin-top: 4px; color: var(--color-text-3); font-size: 12px; word-break: break-all;
`

const SelectionPath = styled.div`
  margin-top: 4px; color: var(--color-text); font-weight: 600; font-size: 13px; word-break: break-all;
`

const DirectoryEmpty = styled.div`
  font-size: 13px; color: var(--color-text-3);
`

const CompactHint = styled.div`
  font-size: 12px; color: var(--color-text-3); padding: 0 2px;
`

const InfoGrid = styled.div`
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px;
  @media (max-width: 720px) { grid-template-columns: 1fr; }
`

const InfoItem = styled.div`
  border: 1px solid var(--color-border); border-radius: 14px; padding: 14px 16px;
  background: var(--color-background-soft, rgba(0, 0, 0, 0.02));
`

const InfoLabel = styled.div`
  font-size: 12px; color: var(--color-text-3); margin-bottom: 6px;
`

const InfoValue = styled.div`
  font-weight: 600; word-break: break-all;
`

export default RemoteWorkspaceWizard
