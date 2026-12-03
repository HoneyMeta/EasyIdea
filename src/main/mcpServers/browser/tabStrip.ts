/**
 * The Chrome-like strip at the top of a browser window: a row of tabs (with window buttons on Windows/Linux)
 * and a toolbar with back/forward/reload and an address box.
 *
 * The strip is a small page of its own, loaded from a data: URL into a BrowserView. The main process drives
 * it through `window.strip.*` calls; the page reports clicks back by logging `ACTION_PREFIX + JSON` to the
 * console, which the main process reads from the view's `console-message` event.
 */

/** Tab row (42px) plus toolbar (50px). Page views are placed below this. */
export const TAB_STRIP_HEIGHT = 92

const ACTION_PREFIX = '__easyidea_tab_strip__:'

type PlainAction = 'new' | 'back' | 'forward' | 'refresh' | 'window-minimize' | 'window-maximize' | 'window-close'

export type StripAction =
  | { type: 'switch'; tabId: string }
  | { type: 'close'; tabId: string }
  | { type: 'navigate'; url: string }
  | { [T in PlainAction]: { type: T } }[PlainAction]

export interface StripState {
  tabs: Array<{ id: string; title: string; url: string; isActive: boolean }>
  url: string
  canGoBack: boolean
  canGoForward: boolean
}

/** The action carried by a console line of the strip page, or null for any other console output. */
export function parseStripMessage(message: string): StripAction | null {
  if (!message.startsWith(ACTION_PREFIX)) return null
  try {
    const action = JSON.parse(message.slice(ACTION_PREFIX.length))
    return action && typeof action.type === 'string' ? (action as StripAction) : null
  } catch {
    return null
  }
}

/** Script snippets the main process runs inside the strip page. */
export const stripCalls = {
  render: (state: StripState) => `window.strip.render(${JSON.stringify(state)})`,
  platform: (platform: 'mac' | 'win' | 'linux') => `window.strip.setPlatform(${JSON.stringify(platform)})`,
  theme: (dark: boolean) => `window.strip.setDark(${dark})`
}

const STYLE = `
* { box-sizing: border-box; margin: 0; padding: 0; }
:root {
  --row: #dee1e6; --bar: #ffffff; --tab-hover: rgba(0,0,0,.04); --tab-active: #ffffff;
  --field: #f1f3f4; --field-focus: #ffffff; --button-hover: rgba(0,0,0,.08);
  --icon: #9aa0a6; --text: #5f6368; --text-strong: #202124; --divider: #c4c7cc;
  --focus-shadow: 0 1px 6px rgba(32,33,36,.28); --danger: #e81123;
  --mac-inset: 0px; --controls-width: 0px;
}
body.dark {
  --row: #202124; --bar: #292a2d; --tab-hover: rgba(255,255,255,.06); --tab-active: #292a2d;
  --field: #35363a; --field-focus: #202124; --button-hover: rgba(255,255,255,.1);
  --icon: #5f6368; --text: #9aa0a6; --text-strong: #e8eaed; --divider: #3c3d41;
  --focus-shadow: 0 1px 6px rgba(0,0,0,.5);
}
body.mac { --mac-inset: 70px; }
body.win, body.linux { --controls-width: 138px; }
html, body { height: 100%; overflow: hidden; user-select: none; }
body {
  display: flex; flex-direction: column; background: var(--row); color: var(--text);
  font: 12px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}
svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }

#strip {
  display: flex; align-items: flex-end; height: 42px; flex: none; -webkit-app-region: drag;
  padding: 8px 8px 0 calc(8px + var(--mac-inset));
}
#tabs { display: flex; align-items: flex-end; flex: 1; min-width: 0; height: 34px; overflow: hidden; }
.tab {
  position: relative; display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 6px 0 10px;
  flex: 1 1 240px; min-width: 36px; max-width: 240px; border-radius: 8px 8px 0 0; cursor: pointer;
  -webkit-app-region: no-drag; transition: background .1s;
}
.tab:hover { background: var(--tab-hover); }
.tab.active { background: var(--tab-active); z-index: 1; }
.tab::after { content: ''; position: absolute; right: 0; top: 8px; bottom: 8px; width: 1px; background: var(--divider); }
.tab:last-of-type::after, .tab:hover::after, .tab.active::after, .tab.left-of-active::after, .tab.left-of-hover::after { display: none; }
.tab .icon { display: flex; flex: none; color: var(--icon); }
.tab .title { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.tab.active .title { color: var(--text-strong); }
.tab .close { display: flex; flex: none; padding: 4px; border-radius: 50%; opacity: 0; transition: opacity .1s; }
.tab:hover .close { opacity: 1; }
.tab .close:hover { background: var(--button-hover); color: var(--text-strong); }
.tab .close svg { width: 12px; height: 12px; }
.tab.narrow { justify-content: center; padding: 0; }
.tab.narrow .title { display: none; }
.tab.narrow .close { position: absolute; }
.tab.narrow:hover .icon { visibility: hidden; }
#add {
  display: flex; align-items: center; justify-content: center; flex: none; width: 28px; height: 28px;
  margin: 0 0 3px 4px; border: none; border-radius: 50%; background: none; color: var(--text);
  cursor: pointer; -webkit-app-region: no-drag;
}
#add:hover { background: var(--button-hover); }

#controls { display: none; flex: none; height: 42px; margin: -8px -8px 0 auto; -webkit-app-region: no-drag; }
body.win #controls, body.linux #controls { display: flex; }
#controls button { width: 46px; border: none; background: none; color: var(--text); cursor: pointer; }
#controls button:hover { background: var(--button-hover); color: var(--text-strong); }
#controls button.danger:hover { background: var(--danger); color: #fff; }
#controls svg { width: 10px; height: 10px; stroke-width: 1.2; }

#toolbar { display: flex; align-items: center; gap: 4px; height: 50px; padding: 6px 16px 8px 8px; background: var(--bar); -webkit-app-region: drag; }
#toolbar > button {
  display: flex; align-items: center; justify-content: center; flex: none; width: 32px; height: 32px;
  border: none; border-radius: 50%; background: none; color: var(--text); cursor: pointer; -webkit-app-region: no-drag;
}
#toolbar > button:hover:not(:disabled) { background: var(--button-hover); }
#toolbar > button:disabled { opacity: .3; cursor: default; }
#toolbar > button svg { width: 18px; height: 18px; }
#omnibox {
  display: flex; align-items: center; flex: 1; height: 36px; padding: 0 16px; border-radius: 18px;
  background: var(--field); -webkit-app-region: no-drag; transition: background .2s, box-shadow .2s;
}
#omnibox:focus-within { background: var(--field-focus); box-shadow: var(--focus-shadow); }
#address { flex: 1; border: none; outline: none; background: none; color: var(--text-strong); font: inherit; font-size: 14px; }
#address::placeholder { color: var(--text); }
`

const ICON = {
  globe:
    '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.2"/><path d="M1.8 8h12.4M8 1.8c2.3 2.4 2.3 10 0 12.4M8 1.8c-2.3 2.4-2.3 10 0 12.4"/></svg>',
  close: '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
  plus: '<svg viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"/></svg>',
  back: '<svg viewBox="0 0 16 16"><path d="M13 8H3M7.5 3.5L3 8l4.5 4.5"/></svg>',
  forward: '<svg viewBox="0 0 16 16"><path d="M3 8h10M8.5 3.5L13 8l-4.5 4.5"/></svg>',
  reload: '<svg viewBox="0 0 16 16"><path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5v3h-3"/></svg>',
  minimize: '<svg viewBox="0 0 10 10"><path d="M0 5h10"/></svg>',
  maximize: '<svg viewBox="0 0 10 10"><rect x=".6" y=".6" width="8.8" height="8.8"/></svg>',
  windowClose: '<svg viewBox="0 0 10 10"><path d="M0 0l10 10M10 0L0 10"/></svg>'
}

// Runs inside the strip page. Plain ES5-ish JavaScript, without backslashes, backticks or template holes, so
// it can live inside this template literal unchanged.
const SCRIPT = `
(function () {
  var PREFIX = ${JSON.stringify(ACTION_PREFIX)};
  var ICONS = ${JSON.stringify({ globe: ICON.globe, close: ICON.close, plus: ICON.plus })};
  function send(action) { console.log(PREFIX + JSON.stringify(action)); }
  function byId(id) { return document.getElementById(id); }
  function escape(text) {
    return String(text).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  var tabs = byId('tabs');
  var address = byId('address');
  var back = byId('back');
  var forward = byId('forward');

  // While tabs are being closed with the mouse their widths stay put, so the next close button ends up under
  // the pointer. The widths are released when the pointer leaves the strip or after a second of quiet.
  var pinned = false;
  var pinTimer = 0;
  function unpin() {
    pinned = false;
    clearTimeout(pinTimer);
    tabs.querySelectorAll('.tab').forEach(function (tab) { tab.style.flex = ''; tab.style.width = ''; });
  }
  function pin() {
    pinned = true;
    clearTimeout(pinTimer);
    pinTimer = setTimeout(unpin, 1000);
  }
  byId('strip').addEventListener('mouseleave', function () { if (pinned) unpin(); });

  function decorate() {
    var list = Array.prototype.slice.call(tabs.querySelectorAll('.tab'));
    list.forEach(function (tab, i) {
      var next = list[i + 1];
      tab.classList.toggle('left-of-active', !!next && next.classList.contains('active'));
      tab.classList.toggle('narrow', tab.offsetWidth < 72);
    });
  }

  window.strip = {
    render: function (state) {
      var widths = {};
      if (pinned) tabs.querySelectorAll('.tab').forEach(function (tab) { widths[tab.dataset.id] = tab.offsetWidth; });
      var html = '';
      state.tabs.forEach(function (tab) {
        html += '<div class="tab' + (tab.isActive ? ' active' : '') + '" data-id="' + escape(tab.id) + '" title="' + escape(tab.url) + '">'
          + '<span class="icon">' + ICONS.globe + '</span>'
          + '<span class="title">' + escape(tab.title || 'New Tab') + '</span>'
          + '<span class="close" data-id="' + escape(tab.id) + '">' + ICONS.close + '</span></div>';
      });
      tabs.innerHTML = html + '<button id="add" title="New tab">' + ICONS.plus + '</button>';
      if (pinned) {
        tabs.querySelectorAll('.tab').forEach(function (tab) {
          var width = widths[tab.dataset.id];
          if (width) { tab.style.flex = '0 0 ' + width + 'px'; tab.style.width = width + 'px'; }
        });
      }
      decorate();
      if (document.activeElement !== address) address.value = state.url || '';
      back.disabled = !state.canGoBack;
      forward.disabled = !state.canGoForward;
    },
    setPlatform: function (platform) { document.body.classList.add(platform); },
    setDark: function (dark) { document.body.classList.toggle('dark', !!dark); }
  };

  tabs.addEventListener('click', function (event) {
    if (event.target.closest('#add')) return send({ type: 'new' });
    var close = event.target.closest('.close');
    if (close) {
      event.stopPropagation();
      pin();
      return send({ type: 'close', tabId: close.dataset.id });
    }
    var tab = event.target.closest('.tab');
    if (tab) send({ type: 'switch', tabId: tab.dataset.id });
  });
  tabs.addEventListener('auxclick', function (event) {
    var tab = event.button === 1 && event.target.closest('.tab');
    if (!tab) return;
    pin();
    send({ type: 'close', tabId: tab.dataset.id });
  });
  tabs.addEventListener('mouseover', function (event) {
    tabs.querySelectorAll('.left-of-hover').forEach(function (tab) { tab.classList.remove('left-of-hover'); });
    var tab = event.target.closest('.tab');
    var before = tab && tab.previousElementSibling;
    if (before && before.classList.contains('tab')) before.classList.add('left-of-hover');
  });
  tabs.addEventListener('mouseleave', function () {
    tabs.querySelectorAll('.left-of-hover').forEach(function (tab) { tab.classList.remove('left-of-hover'); });
  });

  address.addEventListener('focus', function () { address.select(); });
  address.addEventListener('keydown', function (event) {
    var url = address.value.trim();
    if (event.key === 'Enter' && url) send({ type: 'navigate', url: url });
  });
  back.addEventListener('click', function () { send({ type: 'back' }); });
  forward.addEventListener('click', function () { send({ type: 'forward' }); });
  byId('reload').addEventListener('click', function () { send({ type: 'refresh' }); });
  byId('minimize').addEventListener('click', function () { send({ type: 'window-minimize' }); });
  byId('maximize').addEventListener('click', function () { send({ type: 'window-maximize' }); });
  byId('close').addEventListener('click', function () { send({ type: 'window-close' }); });
  window.addEventListener('resize', decorate);
})();
`

const PAGE = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><style>${STYLE}</style></head>
<body>
  <div id="strip">
    <div id="tabs"></div>
    <div id="controls">
      <button id="minimize" title="Minimize">${ICON.minimize}</button>
      <button id="maximize" title="Maximize">${ICON.maximize}</button>
      <button id="close" class="danger" title="Close">${ICON.windowClose}</button>
    </div>
  </div>
  <div id="toolbar">
    <button id="back" title="Back" disabled>${ICON.back}</button>
    <button id="forward" title="Forward" disabled>${ICON.forward}</button>
    <button id="reload" title="Refresh">${ICON.reload}</button>
    <label id="omnibox"><input id="address" type="text" placeholder="Search or enter URL" spellcheck="false"></label>
  </div>
  <script>${SCRIPT}</script>
</body>
</html>`

/** The strip page as a URL a BrowserView can load. */
export const tabStripUrl = () => `data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`
