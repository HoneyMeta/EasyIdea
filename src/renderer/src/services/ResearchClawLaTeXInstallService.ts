import { loggerService } from '@logger'

const logger = loggerService.withContext('ResearchClawLaTeXInstallService')

const LATEX_INSTALL_TOPIC_NAME = 'TeX 安装与配置'

function buildInstallPrompt(source: 'settings' | 'writing'): string {
  const platform = window.electron?.process?.platform
  const isMac = platform === 'darwin'
  const isWindows = platform === 'win32'
  const targetName = isMac ? 'BasicTeX' : 'MiKTeX'
  const xelatexExamplePath = isMac
    ? '/Library/TeX/texbin/xelatex'
    : 'C:\\Program Files\\MiKTeX\\miktex\\bin\\x64\\xelatex.exe'

  return [
    `请帮我完成 ${targetName} 的一键安装与配置。`,
    '要求：',
    '1. 优先使用已绑定的 LaTeX 安装 Skill 和 latex-installer MCP 工具，不要只给口头建议。',
    '2. 先检查当前系统和 LaTeX 状态，再决定下一步。',
    isMac
      ? '3. 当前是 macOS。如果没有安装 BasicTeX，请优先调用 latex_installer_install_tex_distribution 下载并启动官方 BasicTeX 安装包；若该工具不可用，再回退到 latex_installer_install_miktex，但在 macOS 上它也应打开 BasicTeX，而不是 MiKTeX。'
      : isWindows
        ? '3. 当前是 Windows。如果没有安装 MiKTeX，请优先调用 latex_installer_install_tex_distribution 下载并启动官方 MiKTeX 安装包；若该工具不可用，再回退到 latex_installer_install_miktex。'
        : '3. 先根据当前平台确认是否支持自动安装；如果支持，则使用 latex-installer MCP 的平台对应安装工具继续，不要凭空假设当前系统是 Windows。',
    '4. 安装过程中如需要我点击、授权或完成系统弹窗，请明确告诉我当前需要做什么。',
    '5. 如果你已经拿到用户给出的 xelatex 完整路径，优先立刻调用 latex_installer_configure_xelatex 把该路径写入 EasyIdea 设置。不要只说“下一步我会尝试配置”。',
    '6. 只要存在可用配置工具，就不要让用户手动回到设置页自己填写路径。',
    `7. 如果安装器流程结束后还需要用户配合，请明确要求用户把 xelatex 的完整路径发给你，例如 ${xelatexExamplePath}。`,
    '8. 安装完成后，自动检测 xelatex，并把 EasyIdea 的 TeX 编译器路径配置为 xelatex。',
    '9. 最后再次检查，确认 EasyIdea 已经能使用 xelatex。',
    isMac ? '10. macOS 只需要安装 BasicTeX 并配置 xelatex，不要再把用户引导到 MiKTeX。' : null,
    `当前系统：${isMac ? 'macOS' : isWindows ? 'Windows' : platform || '未知'}`,
    `当前入口：${source === 'settings' ? '设置页' : '写作页'}`
  ]
    .filter(Boolean)
    .join('\n')
}

export async function startResearchClawLatexInstallTask(source: 'settings' | 'writing'): Promise<boolean> {
  try {
    return await window.api.researchClaw.startLocalTask({
      topicName: LATEX_INSTALL_TOPIC_NAME,
      text: buildInstallPrompt(source)
    })
  } catch (error) {
    logger.error('Failed to start ResearchClaw LaTeX install task', error as Error)
    return false
  }
}
