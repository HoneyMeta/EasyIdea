/**
 * GitHub Copilot's API answers clients that present themselves as the VS Code chat extension; these
 * headers go with every Copilot request (the editor fields in both spellings).
 */
const editor = 'vscode/1.104.1'
const chatExtension = 'copilot-chat/0.26.7'

export const COPILOT_DEFAULT_HEADERS = Object.freeze({
  'Copilot-Integration-Id': 'vscode-chat',
  'User-Agent': 'GitHubCopilotChat/0.26.7',
  'Editor-Version': editor,
  'Editor-Plugin-Version': chatExtension,
  'editor-version': editor,
  'editor-plugin-version': chatExtension,
  'copilot-vision-request': 'true'
})
