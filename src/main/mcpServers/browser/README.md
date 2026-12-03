# `@easyidea/browser`

A built-in MCP server that lets the model use a real browser window. Pages are driven through the
Chrome DevTools Protocol, so scripts run exactly as they would in the user's browser.

## Sessions

| Session | Storage | Notes |
| --- | --- | --- |
| normal (default) | `persist:default` partition, kept on disk | Logins and cookies survive restarts and are shared by every caller of the server. |
| private (`privateMode: true`) | `private` partition, memory only | Nothing is kept once the window closes. |

Each session has one window with a Chrome-like tab strip (`tabStrip.ts`). `newTab: true` opens another tab,
which is what parallel page loads need. A window that has not been used for five minutes is closed the next time
the server is called, and at most five windows are open at once.

## Tools

- **`open`** `{ url, format?, timeout?, privateMode?, newTab?, showWindow? }`
  Loads `url`. Without `format` it answers `{ currentUrl, title, tabId }`. With `format` (`html`, `txt`,
  `markdown` or `json`) it answers `{ tabId, content }`; `json` parses the page text and falls back to
  `{ data: text }`.
- **`execute`** `{ code, timeout?, privateMode?, tabId? }`
  Evaluates JavaScript in the visible tab (or `tabId`) and returns the value, as text or JSON.
- **`reset`** `{ privateMode?, tabId? }`
  Closes one tab (both arguments), one window (`privateMode` only) or everything (no arguments).

## Files

- `controller.ts` - windows, tabs, navigation and CDP evaluation.
- `tabStrip.ts` - the tab strip page and the messages it exchanges with the controller.
- `tools.ts` - tool schemas and argument handling.
- `server.ts` - the MCP server wiring.
