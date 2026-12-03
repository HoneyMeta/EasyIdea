/**
 * Values that the main process, the preload script and the renderer all need: which file extensions
 * count as images, documents or text, byte units, a few defaults and limits, and the update endpoints.
 */
import { codeLanguages } from './code-languages'

/** `'png jpg'` -> `['.png', '.jpg']`: extensions written without their dot, separated by spaces. */
const dotted = (names: string): string[] => names.split(' ').map((name) => `.${name}`)

// ---------------------------------------------------------------------------------------------
// What a file is, judged by its extension (lower case, dot included)

export const imageExts = dotted('jpg jpeg png gif bmp webp')
export const videoExts = dotted('mp4 avi mov wmv flv mkv')
export const audioExts = dotted('mp3 wav ogg flac aac')
export const documentExts = dotted('pdf doc docx pptx xlsx odt odp ods')

/**
 * Text formats Linguist has no entry for. They come first in textExts, in this order. `.out` is left out on
 * purpose: such files are mostly compiled programs.
 */
const UNLISTED_TEXT_FORMATS = [
  // source and template languages
  'R ets uniswap usf ush vm',
  // dotfiles and other tool configuration
  'babelrc bashrc browserslistrc conf config dockerignore eslintignore eslintrc fishrc htaccess npmignore npmrc',
  'prettierignore prettierrc rc robots yarnrc zshrc',
  // project documents, data feeds, build and query files
  'authors changelog license nfo readme text atom ldif map ndjson bazel build pom dml psql openapi swagger',
  // version-control metadata
  'bzrignore gitattributes githistory hgignore svnignore',
  // subtitles, logs and reports
  'ass sub log rpt',
  // electronic design: SPICE, LEF/DEF, EDIF, SKILL, Spectre, SDF
  'cir def edif il ils lef net scs sdf spi'
].flatMap(dotted)

/** Everything opened as text: the unlisted formats, then every extension Linguist knows, each once. */
export const textExts = [
  ...new Set([
    ...UNLISTED_TEXT_FORMATS,
    ...Object.values(codeLanguages).flatMap((language) => language.extensions ?? [])
  ])
]

// ---------------------------------------------------------------------------------------------
// Byte units (binary)

export const KB = 2 ** 10
export const MB = 2 ** 20
export const GB = 2 ** 30

// ---------------------------------------------------------------------------------------------
// Defaults and limits

/** The interface language before the user picks one. */
export const defaultLanguage = 'en-US'

/** The local OpenAI-compatible API server listens here until the user changes it. */
export const API_SERVER_DEFAULTS = { HOST: '127.0.0.1', PORT: 23333 }

/** Hosts that skip the proxy when the user has not given a list: this machine, by name and by address. */
export const defaultByPassRules = ['localhost', '127.0.0.1', '::1'].join(',')

/** The main window cannot be made smaller than this. */
export const MIN_WINDOW_WIDTH = 960
export const MIN_WINDOW_HEIGHT = 600

/**
 * Folders under userData that Chromium or the logger keep open while the app runs. When the user moves the
 * data directory these stay behind.
 */
export const occupiedDirs = [
  'logs',
  // Chromium's network state, of the app and of webviews
  'Network',
  'Partitions/webview/Network'
]

/** The folder in the user's home where EasyIdea keeps the tools it manages (bin/, git-runtime/, ovms/ ...). */
export const HOME_EASYIDEA_DIR = '.easyidea'

/** Ctrl/Cmd with =, - and 0 zoom the window. They are built in: shown in the shortcut list, never rebound. */
export const ZOOM_SHORTCUTS = (
  [
    ['zoom_in', '='],
    ['zoom_out', '-'],
    ['zoom_reset', '0']
  ] as const
).map(([key, accelerator]) => ({
  key,
  shortcut: ['CommandOrControl', accelerator],
  editable: false,
  enabled: true,
  system: true
}))

// ---------------------------------------------------------------------------------------------
// Updates. Installed apps request exactly these addresses and send these channel names.

const RELEASES = 'https://releases.honeymeta.com'
const UPDATE_MANIFEST = 'https://officialsite.honeymeta.com/EasyIdeaUpdate.json'

/** Where the release files are downloaded from. Both names lead to the same server. */
export const FeedUrl = { PRODUCTION: RELEASES, GITHUB_LATEST: RELEASES } as const
export type FeedUrl = (typeof FeedUrl)[keyof typeof FeedUrl]

/** The manifest that says which release each installed version moves to. Both mirrors read the same file. */
export const UpdateConfigUrl = { GITHUB: UPDATE_MANIFEST, GITCODE: UPDATE_MANIFEST } as const
export type UpdateConfigUrl = (typeof UpdateConfigUrl)[keyof typeof UpdateConfigUrl]

/** Release channels: stable, release candidates, early previews. The value is also the version suffix. */
export const UpgradeChannel = { LATEST: 'latest', RC: 'rc', BETA: 'beta' } as const
export type UpgradeChannel = (typeof UpgradeChannel)[keyof typeof UpgradeChannel]

/** The mirror a manifest entry names its feed for. */
export const UpdateMirror = { GITHUB: 'github', GITCODE: 'gitcode' } as const
export type UpdateMirror = (typeof UpdateMirror)[keyof typeof UpdateMirror]

// ---------------------------------------------------------------------------------------------
// Configured executables (Git, Git Bash): the path and whether the user set it or it was found

type ExecutableOrigin = 'manual' | 'auto'

interface ConfiguredExecutable {
  path: string | null
  source: ExecutableOrigin | null
}

export type GitBashPathSource = ExecutableOrigin
export type GitBashPathInfo = ConfiguredExecutable
export type GitPathSource = ExecutableOrigin
export type GitPathInfo = ConfiguredExecutable
