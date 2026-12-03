import { promises as fs } from 'node:fs'
import type { Server } from 'node:net'
import net from 'node:net'
import path from 'node:path'

import { loggerService } from '@logger'
import { getResourcePath } from '@main/utils'
import type {
  CodingWorkspaceProfile,
  RemoteIdeOpenFileRequest,
  RemoteIdeSessionStartRequest,
  RemoteIdeSessionStartResult
} from '@shared/remoteWorkspace'
import { app } from 'electron'
import type { Client } from 'ssh2'

import { remoteWorkspaceService } from './RemoteWorkspaceService'

const logger = loggerService.withContext('RemoteIdeSessionService')

type RemoteIdeSession = {
  profileId: string
  client: Client
  tunnelServer: Server
  localPort: number
  remotePort: number
  localUrl: string
  sessionSocketPath: string
  executablePath: string
  pidFilePath: string
}
type GithubReleaseAsset = {
  name: string
  browser_download_url: string
}

type GithubLatestRelease = {
  tag_name?: string
  assets?: GithubReleaseAsset[]
}

function quoteForShell(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`
}

function normalizeRemotePath(inputPath: string): string {
  return path.posix.normalize((inputPath || '').replace(/\\/g, '/'))
}

async function fileExists(candidatePath: string): Promise<boolean> {
  try {
    await fs.access(candidatePath)
    return true
  } catch {
    return false
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function findArtifactInDirectory(directoryPath: string, patterns: RegExp[]): Promise<string | undefined> {
  try {
    const entries = await fs.readdir(directoryPath, { withFileTypes: true })
    const matchedFile = entries
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .sort((left, right) => right.localeCompare(left))
      .find((fileName) => patterns.some((pattern) => pattern.test(fileName)))

    return matchedFile ? path.join(directoryPath, matchedFile) : undefined
  } catch {
    return undefined
  }
}

async function findArtifactRecursively(
  directoryPath: string,
  patterns: RegExp[],
  maxDepth = 4
): Promise<string | undefined> {
  if (maxDepth < 0) {
    return undefined
  }

  const directMatch = await findArtifactInDirectory(directoryPath, patterns)
  if (directMatch) {
    return directMatch
  }

  try {
    const entries = await fs.readdir(directoryPath, { withFileTypes: true })
    const directories = entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((left, right) => left.localeCompare(right))

    for (const directoryName of directories) {
      const nestedMatch = await findArtifactRecursively(path.join(directoryPath, directoryName), patterns, maxDepth - 1)
      if (nestedMatch) {
        return nestedMatch
      }
    }
  } catch {
    return undefined
  }

  return undefined
}

export class RemoteIdeSessionService {
  private readonly sessions = new Map<string, RemoteIdeSession>()

  private async downloadFallbackArtifact(assetFileName: string): Promise<string> {
    const cacheDir = path.join(app.getPath('userData'), 'remote-ide-cache')
    const cachePath = path.join(cacheDir, assetFileName)
    if (await fileExists(cachePath)) {
      return cachePath
    }

    const releaseResponse = await fetch('https://api.github.com/repos/coder/code-server/releases/latest', {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'EasyIdea-RemoteIde'
      }
    })
    if (!releaseResponse.ok) {
      throw new Error(
        `Failed to query latest code-server release: ${releaseResponse.status} ${releaseResponse.statusText}`
      )
    }

    const release = (await releaseResponse.json()) as GithubLatestRelease
    const asset = release.assets?.find((item) => /linux-(amd64|x64)\.tar\.gz$/i.test(item.name))
    if (!asset) {
      throw new Error('Latest code-server release does not provide a Linux x64 tar.gz asset')
    }

    const downloadResponse = await fetch(asset.browser_download_url, {
      headers: {
        Accept: 'application/octet-stream',
        'User-Agent': 'EasyIdea-RemoteIde'
      }
    })
    if (!downloadResponse.ok) {
      throw new Error(
        `Failed to download code-server release asset: ${downloadResponse.status} ${downloadResponse.statusText}`
      )
    }

    const buffer = Buffer.from(await downloadResponse.arrayBuffer())
    await fs.mkdir(cacheDir, { recursive: true })
    await fs.writeFile(cachePath, buffer)
    logger.info('Downloaded fallback code-server artifact', {
      cachePath,
      releaseTag: release.tag_name,
      sourceAsset: asset.name
    })
    return cachePath
  }

  private async resolveArtifactPath(profile: CodingWorkspaceProfile): Promise<string> {
    const assetFileName = profile.remoteConfig.managedCodeServer.assetFileName
    const referenceRoot = path.join(process.cwd(), '参考项目', 'code-server-main')
    const searchDirectories = [
      path.join(getResourcePath(), 'remote-ide'),
      path.join(app.getAppPath(), 'resources', 'remote-ide'),
      path.join(process.cwd(), 'resources', 'remote-ide'),
      path.join(app.getPath('userData'), 'remote-ide-cache'),
      path.join(referenceRoot, 'release-standalone'),
      path.join(referenceRoot, 'release'),
      path.join(referenceRoot, 'dist'),
      referenceRoot
    ]
    const exactCandidates = searchDirectories.map((directoryPath) => path.join(directoryPath, assetFileName))

    for (const candidate of exactCandidates) {
      if (await fileExists(candidate)) {
        return candidate
      }
    }

    const artifactPatterns = [
      new RegExp(`^${escapeRegExp(assetFileName)}$`, 'i'),
      /code-server.*linux.*(amd64|x64).*\.tar\.gz$/i,
      /code-server.*(amd64|x64).*linux.*\.tar\.gz$/i
    ]

    for (const directoryPath of searchDirectories) {
      const matchedCandidate = await findArtifactInDirectory(directoryPath, artifactPatterns)
      if (matchedCandidate) {
        return matchedCandidate
      }
    }

    const recursiveRoots = [referenceRoot]
    for (const directoryPath of recursiveRoots) {
      const matchedCandidate = await findArtifactRecursively(directoryPath, artifactPatterns)
      if (matchedCandidate) {
        return matchedCandidate
      }
    }

    try {
      return await this.downloadFallbackArtifact(assetFileName)
    } catch (error) {
      throw new Error(
        `Bundled code-server artifact not found: ${assetFileName}. ${error instanceof Error ? error.message : String(error)}`
      )
    }
  }

  private async ensureRemoteCodeServer(
    profile: CodingWorkspaceProfile
  ): Promise<{ executablePath: string; sessionSocketPath: string }> {
    const version = profile.remoteConfig.managedCodeServer.version
    const installBaseDir =
      profile.remoteConfig.managedCodeServer.installDir || `~/.easyidea/remote-ide/code-server/${version}`
    const normalizedInstallBaseDir = normalizeRemotePath(installBaseDir)
    const expectedSocketPath =
      profile.remoteConfig.managedCodeServer.sessionSocketPath || `${normalizedInstallBaseDir}/code-server-ipc.sock`
    const existingExecutable = profile.remoteConfig.managedCodeServer.executablePath

    if (existingExecutable) {
      const probe = await remoteWorkspaceService.execCommand(
        profile.id,
        `[ -x ${quoteForShell(existingExecutable)} ] && printf ok`,
        {
          timeoutMs: 8000
        }
      )
      if (probe.stdout.trim() === 'ok') {
        return {
          executablePath: normalizeRemotePath(existingExecutable),
          sessionSocketPath: normalizeRemotePath(expectedSocketPath)
        }
      }
    }

    const systemCodeServerProbe = await remoteWorkspaceService.execCommand(
      profile.id,
      'command -v code-server >/dev/null 2>&1 && command -v code-server || true',
      { timeoutMs: 8000 }
    )
    const systemExecutablePath = normalizeRemotePath(systemCodeServerProbe.stdout.trim().split(/\r?\n/).pop() || '')
    if (systemExecutablePath) {
      profile.remoteConfig.managedCodeServer.executablePath = systemExecutablePath
      profile.remoteConfig.managedCodeServer.installDir =
        profile.remoteConfig.managedCodeServer.installDir ||
        path.posix.dirname(path.posix.dirname(systemExecutablePath))
      profile.remoteConfig.managedCodeServer.sessionSocketPath = normalizeRemotePath(expectedSocketPath)
      remoteWorkspaceService.saveProfile({
        ...profile,
        updatedAt: new Date().toISOString()
      })
      return {
        executablePath: systemExecutablePath,
        sessionSocketPath: normalizeRemotePath(expectedSocketPath)
      }
    }

    const localArtifactPath = await this.resolveArtifactPath(profile)
    const remoteArchivePath = `${normalizedInstallBaseDir}/${profile.remoteConfig.managedCodeServer.assetFileName}`

    await remoteWorkspaceService.writeFile({
      profileId: profile.id,
      filePath: `${normalizedInstallBaseDir}/.keep`,
      content: ''
    })
    await remoteWorkspaceService.deletePath({
      profileId: profile.id,
      path: `${normalizedInstallBaseDir}/.keep`
    })
    await remoteWorkspaceService.uploadLocalEntries({
      profileId: profile.id,
      sourcePaths: [localArtifactPath],
      targetDir: normalizedInstallBaseDir,
      excludePatterns: [],
      requireEmptyTarget: false
    })

    const extract = await remoteWorkspaceService.execCommand(
      profile.id,
      [
        `mkdir -p ${quoteForShell(normalizedInstallBaseDir)}`,
        `tar -xzf ${quoteForShell(remoteArchivePath)} -C ${quoteForShell(normalizedInstallBaseDir)}`,
        `find ${quoteForShell(normalizedInstallBaseDir)} -type f -path '*/bin/code-server' | head -n 1`
      ].join(' && '),
      { timeoutMs: 60000 }
    )

    const executablePath = normalizeRemotePath(extract.stdout.trim().split(/\r?\n/).pop() || '')
    if (!executablePath) {
      throw new Error(extract.stderr || 'Failed to locate code-server executable after extraction')
    }

    profile.remoteConfig.managedCodeServer.installDir = normalizedInstallBaseDir
    profile.remoteConfig.managedCodeServer.executablePath = executablePath
    profile.remoteConfig.managedCodeServer.sessionSocketPath = normalizeRemotePath(expectedSocketPath)
    remoteWorkspaceService.saveProfile({
      ...profile,
      updatedAt: new Date().toISOString()
    })

    return {
      executablePath,
      sessionSocketPath: normalizeRemotePath(expectedSocketPath)
    }
  }

  private async createTunnel(client: Client, remotePort: number): Promise<{ server: Server; localPort: number }> {
    const server = net.createServer((socket) => {
      client.forwardOut(
        socket.remoteAddress || '127.0.0.1',
        socket.remotePort || 0,
        '127.0.0.1',
        remotePort,
        (error, upstream) => {
          if (error) {
            socket.destroy(error)
            return
          }

          socket.pipe(upstream)
          upstream.pipe(socket)
        }
      )
    })

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => resolve())
    })

    const address = server.address()
    if (!address || typeof address === 'string') {
      server.close()
      throw new Error('Failed to allocate local port for remote IDE tunnel')
    }

    return {
      server,
      localPort: address.port
    }
  }

  public async startSession(request: RemoteIdeSessionStartRequest): Promise<RemoteIdeSessionStartResult> {
    const existing = this.sessions.get(request.profileId)
    if (existing) {
      return {
        success: true,
        localUrl: existing.localUrl,
        localPort: existing.localPort,
        remotePort: existing.remotePort,
        sessionSocketPath: existing.sessionSocketPath,
        remoteRoot: remoteWorkspaceService.getProfile(request.profileId).remoteConfig.remoteRoot
      }
    }

    try {
      const profile = remoteWorkspaceService.getProfile(request.profileId)
      const { executablePath, sessionSocketPath } = await this.ensureRemoteCodeServer(profile)
      const installBaseDir = normalizeRemotePath(
        profile.remoteConfig.managedCodeServer.installDir ||
          `~/.easyidea/remote-ide/code-server/${profile.remoteConfig.managedCodeServer.version}`
      )
      const remoteRoot = normalizeRemotePath(profile.remoteConfig.remoteRoot)
      const userDataDir = `${installBaseDir}/user-data`
      const extensionsDir = `${installBaseDir}/extensions`
      const logPath = `${installBaseDir}/code-server.log`
      const pidFilePath = `${installBaseDir}/code-server.pid`
      const client = await remoteWorkspaceService.connectProfileClient(request.profileId)

      client.on('close', () => {
        this.sessions.delete(request.profileId)
      })

      const remotePort = await new Promise<number>((resolve, reject) => {
        const shellScript = [
          `export LANG=C.UTF-8 LC_ALL=C.UTF-8`,
          `mkdir -p ${quoteForShell(userDataDir)} ${quoteForShell(extensionsDir)}`,
          `rm -f ${quoteForShell(logPath)} ${quoteForShell(sessionSocketPath)} ${quoteForShell(pidFilePath)}`,
          `nohup ${quoteForShell(executablePath)} --auth none --bind-addr 127.0.0.1:0 --disable-telemetry --user-data-dir ${quoteForShell(userDataDir)} --extensions-dir ${quoteForShell(extensionsDir)} --session-socket ${quoteForShell(sessionSocketPath)} ${quoteForShell(remoteRoot)} > ${quoteForShell(logPath)} 2>&1 < /dev/null &`,
          `printf '%s' "$!" > ${quoteForShell(pidFilePath)}`,
          `for i in $(seq 1 40); do port=$(grep -oE '127\\.0\\.0\\.1:[0-9]+' ${quoteForShell(logPath)} | tail -n 1 | awk -F: '{print $2}'); if [ -n "$port" ]; then printf '%s' "$port"; exit 0; fi; sleep 0.5; done; exit 1`
        ].join(' && ')

        client.exec(`sh -lc ${quoteForShell(shellScript)}`, (error, stream) => {
          if (error) {
            reject(error)
            return
          }

          let stdout = ''
          let stderr = ''
          stream.on('data', (chunk: Buffer | string) => {
            stdout += Buffer.from(chunk).toString('utf8')
          })
          stream.stderr.on('data', (chunk: Buffer | string) => {
            stderr += Buffer.from(chunk).toString('utf8')
          })
          stream.on('close', (code) => {
            if ((code ?? 1) !== 0) {
              reject(new Error(stderr || 'Failed to start remote code-server session'))
              return
            }

            const parsedPort = Number.parseInt(stdout.trim(), 10)
            if (!Number.isFinite(parsedPort) || parsedPort <= 0) {
              reject(new Error(stderr || 'Failed to parse remote code-server port'))
              return
            }

            resolve(parsedPort)
          })
        })
      })

      const tunnel = await this.createTunnel(client, remotePort)
      const localUrl = `http://127.0.0.1:${tunnel.localPort}/?folder=${encodeURIComponent(remoteRoot)}`

      this.sessions.set(request.profileId, {
        profileId: request.profileId,
        client,
        tunnelServer: tunnel.server,
        localPort: tunnel.localPort,
        remotePort,
        localUrl,
        sessionSocketPath,
        executablePath,
        pidFilePath
      })

      profile.remoteConfig.managedCodeServer.lastStartedAt = new Date().toISOString()
      profile.remoteConfig.managedCodeServer.sessionSocketPath = sessionSocketPath
      profile.remoteConfig.managedCodeServer.executablePath = executablePath
      remoteWorkspaceService.saveProfile({
        ...profile,
        updatedAt: new Date().toISOString()
      })

      return {
        success: true,
        localUrl,
        localPort: tunnel.localPort,
        remotePort,
        sessionSocketPath,
        remoteRoot
      }
    } catch (error) {
      logger.error('Failed to start remote IDE session', error as Error, { profileId: request.profileId })
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error)
      }
    }
  }

  public async stopSession(profileId: string): Promise<void> {
    const session = this.sessions.get(profileId)
    if (!session) {
      return
    }

    try {
      await remoteWorkspaceService.execCommand(
        profileId,
        `[ -f ${quoteForShell(session.pidFilePath)} ] && kill $(cat ${quoteForShell(session.pidFilePath)}) || true`,
        { timeoutMs: 8000 }
      )
    } catch {
      // ignore remote stop errors
    }

    try {
      session.tunnelServer.close()
    } catch {
      // ignore
    }
    try {
      session.client.end()
    } catch {
      // ignore
    }
    this.sessions.delete(profileId)
  }

  public async openFileInIde(request: RemoteIdeOpenFileRequest): Promise<void> {
    let session = this.sessions.get(request.profileId)
    if (!session) {
      const result = await this.startSession({ profileId: request.profileId })
      if (!result.success) {
        throw new Error(result.error || 'Failed to start remote IDE session')
      }
      session = this.sessions.get(request.profileId)
    }
    if (!session) {
      throw new Error('Remote IDE session is unavailable')
    }

    const command = `${quoteForShell(session.executablePath)} --session-socket ${quoteForShell(session.sessionSocketPath)} ${quoteForShell(normalizeRemotePath(request.filePath))}`
    const result = await remoteWorkspaceService.execCommand(request.profileId, command, { timeoutMs: 15000 })
    if (result.exitCode !== 0) {
      throw new Error(result.stderr || result.stdout || 'Failed to open file in remote IDE')
    }
  }
}

export const remoteIdeSessionService = new RemoteIdeSessionService()
