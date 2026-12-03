import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * 托管 Git 运行时解析（IntelliJ 式：不随安装包分发，系统缺 git 时由
 * resources/scripts/install-git.js 按需下载 dugite-native 到 ~/.easyidea/git-runtime）：
 * - Windows：MinGit 布局，git 位于 cmd/git.exe
 * - macOS：便携布局，git 位于 bin/git（配套 libexec/git-core 与模板目录）
 * 仅依赖 fs/os/path，供 opencode/childEnv 与 utils/process 静态引入，避免加载环。
 */
export function getManagedGitRuntimeDir(): string {
  return path.join(os.homedir(), '.easyidea', 'git-runtime')
}

export function resolveManagedGitRoot(): string | null {
  const root = getManagedGitRuntimeDir()
  const relativeBinary = process.platform === 'win32' ? path.join('cmd', 'git.exe') : path.join('bin', 'git')
  try {
    if (fs.existsSync(path.join(root, relativeBinary))) {
      return root
    }
  } catch {
    // ignore
  }
  return null
}

export function resolveManagedGitBinary(): string | null {
  const root = resolveManagedGitRoot()
  if (!root) {
    return null
  }
  return path.join(root, process.platform === 'win32' ? path.join('cmd', 'git.exe') : path.join('bin', 'git'))
}
