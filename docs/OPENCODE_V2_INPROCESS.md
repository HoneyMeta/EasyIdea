# OpenCode V2 in-process engine

Status: implemented on branch `feature/opencode-v2` (2026-11-24): engine, history migration,
sub-agent map, packaging. Memory plugin (opencode-mem 2.43, V2 plugin) is being ported.

## Upgrading OpenCode

1. Bump `@opencode/sdk`, `@opencode/core`, `@opencode/client`, `@opencode/plugin` together and
   re-create `patches/@opencode__core@<version>.patch` (only the `#v1-migration` node mapping; pnpm
   fails the install if it no longer applies — that is the signal to look).
2. Run the v1compat tests (`src/main/services/opencode/host/__tests__`) and a real turn through the
   app (tool call, sub-agent, question). Only `host/v1compat/*` and `host/plugin.ts` should need changes.
3. Build the installer: `scripts/verify-engine-deps.js` (run by after-pack) fails the build if a
   runtime dependency of the engine is missing from app.asar. electron-builder does not package
   peer dependencies that pnpm installs for development; add such packages to `dependencies`.

## Gotchas found while building this

- Session permission rules are evaluated after config rules and the last match wins, so the
  always-denied tools (`execute` = Code Mode, `generate_image`, `generate_video`) are appended to
  every session ruleset by v1compat, not only to the global config.
- MCP servers default to Code Mode in V2; EasyIdea sets `codemode: false` so tools stay direct.
- Sub-agents run in the background: the parent's round ends with "working in the background" and it
  is re-run with a `<background-result>` message later. v1compat holds the parent's `session.idle`
  until its running children finish (15 s grace if it does not resume), otherwise the UI would end
  the turn before the parent's real answer.
- OpenCode prefixes a sub-agent's task with "You are a subagent spawned by another session."; the
  history converter hides that line.
- V2 sends the calling session in MCP `_meta["ai.opencode/sessionID"]`; EasyIdeaDomainMcpService reads
  it (the plugin still injects `__easyidea_session` as a fallback).
- Importing `@opencode/sdk` takes ~6 s warm (41 s on a cold disk with antivirus); the engine starts
  in the background as soon as something lists sessions, so the first message rarely waits.
- V2 keeps the V1 tables in its database, so the migrated DB is larger (≈100 MB → ≈180 MB on a real
  profile). V1 snapshot repos are not carried over: diff/revert of turns made before the upgrade
  may find no snapshot.

## Why

The OpenCode 1.18 sidecar (built from vendored source with Bun, ~13k files, spawned as a separate
HTTP server with a password, health polling and one server per config fingerprint) caused most of
the install, upgrade, runtime and debugging problems. OpenCode 2.x ships `@opencode/sdk`, which runs
OpenCode's server router in memory with no listener.

## Architecture

```
renderer ──IPC──> main: OpenCodeConversationService (unchanged logic, V1 wire contract)
                        │  openCodeFetch("http://opencode.inproc/session/...")
                        ▼
                  main: OpenCodeHostService ──MessagePort──> utilityProcess: opencode-host
                                                              ├─ v1compat router (V1 REST + SSE over V2 SDK)
                                                              ├─ EasyIdea V2 plugin (providers, MCP, tool hooks)
                                                              └─ @opencode/sdk OpenCode.create({ database, config })
```

- The engine runs in an Electron `utilityProcess`, not in the main process: the agent loop, SQLite
  (`node:sqlite` is synchronous) and file tools must not block the windows.
- Main talks to it with a fetch-over-MessagePort bridge (`host/protocol.ts`). Responses stream, so
  `GET /event` (SSE) works unchanged.
- `OpenCodeConversationService` and `agents/services/opencode` keep speaking the **V1 REST contract**
  they were written against. The host's `v1compat` layer translates it to the V2 SDK. This freezes the
  consumer side; an OpenCode upgrade only touches `v1compat` and the plugin.
- No `opencode.json` is written into project folders any more (the old way left API keys in users'
  project directories). Provider/model/MCP settings are pushed per directory with
  `PUT /easyidea/location-config` and applied by the EasyIdea plugin's transforms.

## Files

| Path | Role |
|---|---|
| `src/main/services/opencode/host/protocol.ts` | Bridge message types (shared by main and host) |
| `src/main/services/opencode/host/entry.ts` | utilityProcess entry; bundled by esbuild to `out/main/opencode-host.mjs` |
| `src/main/services/opencode/host/v1compat/*` | V1 routes, V2→V1 converters, V2→V1 event translator |
| `src/main/services/opencode/host/plugin.ts` | EasyIdea V2 plugin (per-location config registry, tool-context hook) |
| `src/main/services/opencode/host/migration.ts` | First-run database preparation (copy V1 DB, legacy merges) |
| `src/main/services/opencode/OpenCodeHostService.ts` | Main side: fork/restart host, `openCodeFetch` |
| `patches/@opencode__core@2.4.1.patch` | Enables OpenCode's own V1→V2 history migration under Node |
| `src/main/services/opencode/host/memory.ts` | Memory: loads `opencode-mem/v2`, EasyIdea policy wrapper, `POST /easyidea/memory` |
| `src/main/services/opencode/memoryPaths.ts` | Memory settings file locations (shared by main and host) |
| `src/main/services/OpenCodeMemoryService.ts` | Main side of memory: writes the settings files, forwards the memory manager to the host |
| `patches/opencode-mem@2.43.0.patch` | opencode-mem reads EasyIdea's settings/data dirs instead of `~/.config/opencode`, `~/.opencode-mem` |

## History migration

OpenCode 2 migrates V1 history **in place**: it opens the V1 database, adds the V2 tables
(`session_v2`, `session_message`, ...) and converts every V1 session (`session`/`message`/`part`) into
them, tracked by `kv['migration.v1-v2']`. Under Node the `#v1-migration` import resolves to a no-op;
the only Bun-only calls in `v1-migration.bun.js` are `import("bun:sqlite")` (for `opencode-next.db`,
which we never have) and `Bun.CryptoHasher`. The patch adds `dist/database/v1-migration.node.js`
(same code, `node:crypto`/`node:sqlite`) and maps the `node` condition to it.

EasyIdea never migrates the live V1 file. On first start of the V2 engine it copies the V1 database
(`~/.easyidea/opencode-runtime/data/opencode/opencode*.db`, after the legacy merges the 1.18 entry
used to do) to `~/.easyidea/opencode-v2/opencode.db` and opens the copy. The V1 file stays untouched,
so an older EasyIdea still works after a downgrade. V1 is never written again, so OpenCode's known
"import runs once" issue cannot orphan sessions.

## V1 contract served by v1compat

Requests (all with `x-opencode-directory` header):
`GET /global/health`, `GET|POST /session`, `GET|PATCH|DELETE /session/:id`,
`POST /session/:id/prompt_async`, `GET /session/:id/message`, `GET /session/:id/diff`,
`GET /session/:id/children`, `POST /session/:id/abort`, `POST /session/:id/summarize`,
`POST /session/:id/revert`, `POST /session/:id/unrevert`, `POST /permission/:id/reply`,
`POST /question/:id/reply`, `POST /question/:id/reject`, `GET /event` (SSE),
`POST /instance/dispose` (no-op). `GET /api/session` returns 404 so callers use the legacy list.

Events (`{type, properties}`): `message.updated`, `message.part.updated`, `message.part.delta`,
`session.status`, `session.idle`, `session.error`, `session.compacted`, `session.created`,
`session.updated`, `session.deleted`, `permission.asked`, `question.asked`, `todo.updated`,
`session.diff`.

Tool names are mapped back to V1 names for the renderer: `shell`→`bash`, `subagent`→`task`,
`patch`→`apply_patch`; V2 `path` inputs are mirrored as `filePath`; `subagent` input `agent` is
mirrored as `subagent_type`.

### Sub-agents (task parts)

A V2 `subagent` call becomes a V1 tool part `tool: "task"` whose `state.input` has
`subagent_type`, `description`, `prompt`, and whose `state.metadata.sessionId` is the child session.
Sub-agents always run in the background: the tool completes immediately with "working in the
background", the child session runs, and the parent later receives a synthetic
`<background-result kind="subagent" sessionID=... state=...>` message and continues. The child
session has `parentID` set; list children with `GET /session/:id/children`.

## Memory (opencode-mem 2.43)

The memory feature is opencode-mem's V2 plugin (`opencode-mem/v2`) running in the host, wrapped by
`host/memory.ts`. The host also serves the memory manager (`POST /easyidea/memory`, body
`{op, args, directory}`; ops are a whitelist of opencode-mem's api-handlers/tags/client functions plus
`easyidea.setMemoryEnabled` and `status`). Main never opens the store itself: opencode-mem 2.4x keeps it
in Turso databases, which are single-owner on Windows.

Settings are files, written by `OpenCodeMemoryService` (main) under `<userData>/.easyidea-memory`:
`opencode-mem.jsonc` (global, written at engine start and on settings changes) and
`projects/<sha256(path)[0..24]>/opencode-mem.jsonc` (per project folder, rewritten before every turn,
also when memory is off). The patched `config.js` takes the global file from
`EASYIDEA_OPENCODE_MEM_CONFIG_FILE` and asks the host (`globalThis[Symbol.for("easyidea.opencode-mem.projectConfigFile")]`)
for a project's file, so nothing is read from or written to the project folder. The store stays at
`<userData>/.easyidea-memory/data`; opencode-mem migrates a 2.17 store to Turso on first use.

opencode-mem keeps one CONFIG per process, so the wrapper reloads a Location's file before its hooks run
when another Location's settings were active. Per Location, the wrapper:

- imports opencode-mem only when memory is on (global or project) and starts it on the first turn after it
  was switched on; the `memory` tool is offered only while memory is on (tool reload on change);
- refuses `profile` without global memory and every other mode without project memory;
- injects user-scope memories (EasyIdea's "global memory") when global memory is on;
- hides memories switched off in EasyIdea's manager (`metadata.disabled`) from recall and search;
- points transformers.js at `HF_ENDPOINT`/`EASYIDEA_HF_ENDPOINT`, or at hf-mirror.com when
  huggingface.co does not answer within 5 s and the embedding model is not cached yet, and lets a failed
  model load be retried after 2 minutes (upstream never retries).

Mapping of EasyIdea switches: project injection off → `chatMessage.maxMemories: 0`; auto-capture follows
the project switch (`autoCaptureEnabled`), and profile learning, which opencode-mem 2.4x only runs after
an auto-capture pass, is kept off by a huge `userProfileAnalysisInterval` unless "learn profile" is on;
"follow OpenCode model" writes the conversation's provider/model as `opencodeProvider`/`opencodeModel`.
`autoUpdate` and `webServerEnabled` are always false.

