/** Types of the MCP marketplace (servers listed by the MCP registry) and of edits to built-in servers. */

/** How a registry server is shipped. `remote` servers are reached over HTTP; the others are installed. */
export type McpRegistryPackageType = 'remote' | 'npm' | 'pypi' | 'nuget' | 'oci' | 'mcpb' | 'unknown'

/** Orders the marketplace list can be sorted in. */
export type McpRegistrySort = 'official' | 'updated' | 'name'

// The persisted `mcp` slice keeps one BuiltinMcpOverride per built-in server, so these field names and
// types are part of the saved format. Every field is optional: only what the user changed is stored.

/** Whether the server runs, and how it is started or reached. */
interface LaunchFields {
  isActive: boolean
  args: string[]
  env: { [name: string]: string }
  headers: { [name: string]: string }
  timeout: number
  longRunning: boolean
}

/** Tools the model may not call, and tools that always ask before they run. */
interface ToolFields {
  disabledTools: string[]
  disabledAutoApproveTools: string[]
}

/** How the server is shown in the list. */
interface ListingFields {
  description: string
  providerUrl: string
  logoUrl: string
  tags: string[]
}

/** When the user installed and trusted the server (milliseconds since the epoch), and whether it needs setup. */
interface InstallFields {
  installedAt: number
  trustedAt: number
  shouldConfig: boolean
}

/** What the user changed on a built-in MCP server. */
export type BuiltinMcpOverride = Partial<LaunchFields & ToolFields & ListingFields & InstallFields>

/** An environment variable a package expects, such as an API key. */
export interface McpRegistryEnvironmentVariable {
  name: string
  description?: string
  isRequired?: boolean
  /** Mask the value in the UI. */
  isSecret?: boolean
  format?: string
}

/** One way to run a registry server: a package EasyIdea launches, or a remote endpoint. */
export interface McpRegistryInstallOption {
  id: string
  packageType: McpRegistryPackageType
  label: string
  /** False when EasyIdea cannot run this option; `unsupportedReason` says why. */
  installable: boolean
  transportType?: 'stdio' | 'sse' | 'streamableHttp'
  /** The package name (npm, PyPI ...) or the image reference. */
  identifier?: string
  version?: string
  registryBaseUrl?: string
  /** The endpoint of a remote server. */
  url?: string
  environmentVariables?: McpRegistryEnvironmentVariable[]
  /** The command that will be run, shown before installing. */
  commandPreview?: string
  unsupportedReason?: string
}

/** A server of the marketplace list. */
export interface McpRegistryEntry {
  id: string
  name: string
  title?: string
  description?: string
  version?: string
  websiteUrl?: string
  repositoryUrl?: string
  iconUrl?: string
  tags: string[]
  /** At least one install option works. */
  installable: boolean
  /** Published by the vendor of the server itself. */
  official: boolean
  publishedAt?: string
  updatedAt?: string
  installOptions: McpRegistryInstallOption[]
  /** Lower-case text that the list filter searches. */
  searchText: string
}
