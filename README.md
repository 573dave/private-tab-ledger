# Private Tab Ledger

**A tab saver built for private/incognito windows.** Capture your open tabs, rate them, search them and reopen them later. Your tabs live **only in a JSON file you choose**, never in browser storage, sync, history or the network.

Works in Chrome, Brave, Edge and other Chromium browsers (Manifest V3). The extension appears in the browser as **Tab DB Manager**.

![Private Tab Ledger in dark mode](docs/screenshot-dark.png)

<details>
<summary>Light mode</summary>

![Private Tab Ledger in light mode](docs/screenshot-light.png)
</details>

## Why

Private windows forget everything when they close, which is the point. Sometimes you still want to keep *some* of what you found. Regular bookmarks and tab-session extensions write to the browser profile. This one writes to a file you pick, and nowhere else.

## Install

1. Download or clone this repo.
2. Open `chrome://extensions` (Brave: `brave://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and choose the repo folder.
4. Allow it in private windows (see below).
5. Click the toolbar icon or press **Alt+Shift+K**.

### Enable it in private / incognito windows

Browsers disable extensions in private windows until you allow them, one extension at a time.

- **Chrome / Edge:** `chrome://extensions` → **Tab DB Manager** → **Details** → turn on **Allow in Incognito**.
- **Brave:** `brave://extensions` → **Tab DB Manager** → **Details** → turn on **Allow in Private**.

Then open a private window (`Ctrl+Shift+N`, or `⌘+Shift+N` on macOS). The toolbar icon may be hidden under the puzzle-piece menu; pin it there. The private window gets its own copy of the manager, which can't see your regular tabs, and the regular one can't see your private tabs.

### A Brave shortcut that opens private (or through a SOCKS5 proxy)

Brave accepts Chromium command-line switches:

| Switch | Effect |
|---|---|
| `--incognito` | Opens straight into a private window. |
| `--proxy-server="socks5://127.0.0.1:1080"` | Sends all traffic through a SOCKS5 proxy (there's no `--socks5` switch; this is the one). Hostnames are resolved by the proxy. |
| `--host-resolver-rules="MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"` | Recommended alongside the proxy: stops Brave doing local DNS lookups (e.g. prefetching), so DNS doesn't leak around the proxy. |
| `--user-data-dir="<folder>"` | Uses a separate profile. **Needed for the proxy switches to work while Brave is already open** (see the note below). |

Replace `127.0.0.1:1080` with your proxy's address and port.

> **Important:** if Brave is already running with the same profile, a new launch just hands off to the running browser and **ignores proxy switches**. That means traffic would *not* go through the proxy. Either close Brave completely first, or give the proxied shortcut its own `--user-data-dir`, which also keeps its history, cookies and extensions separate. In a new profile you'll need to load this extension and allow it in private again.

**Windows.** Right-click the desktop → **New → Shortcut**, and paste a target such as:

```
"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe" --incognito
```

```
"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe" --incognito --user-data-dir="C:\BraveProxy" --proxy-server="socks5://127.0.0.1:1080" --host-resolver-rules="MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"
```

Use a full folder path for `--user-data-dir` in a shortcut; environment variables like `%LOCALAPPDATA%` aren't reliably expanded there. The **Target** field is limited to 260 characters. If yours is too long, put the command in a file such as `Brave-Proxy.cmd` and point a shortcut at that file:

```bat
@echo off
start "" "C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe" ^
  --incognito ^
  --user-data-dir="%LOCALAPPDATA%\BraveProxy" ^
  --proxy-server="socks5://127.0.0.1:1080" ^
  --host-resolver-rules="MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"
```

(To hide the console window flash, set the shortcut's **Run** option to *Minimized*.)

**macOS.** In Terminal, or saved as an Automator/Shortcuts "Run Shell Script" app:

```sh
open -na "Brave Browser" --args --incognito \
  --user-data-dir="$HOME/Library/Application Support/BraveProxy" \
  --proxy-server="socks5://127.0.0.1:1080" \
  --host-resolver-rules="MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"
```

**Linux.** Create `~/.local/share/applications/brave-proxy.desktop`:

```ini
[Desktop Entry]
Type=Application
Name=Brave (Private, Proxy)
Icon=brave-browser
Exec=sh -c 'exec brave-browser --incognito --user-data-dir="$HOME/.config/BraveProxy" --proxy-server=socks5://127.0.0.1:1080 --host-resolver-rules="MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"'
```

(`brave-browser` may be called `brave` on your distro.) Drop the proxy switches for a plain private-window shortcut.

**Check it works:** with the proxy shortcut, visit any "what is my IP" page and confirm it shows the proxy's IP rather than your own. Also check `brave://net-internals/#proxy`, which lists the active proxy settings.

## Features

| | |
|---|---|
| **Save tabs** | Captures the web tabs in this window (or all windows) as a named session. Browser pages (`chrome://`, extensions, `about:`) are skipped. |
| **Skip saved** | Doesn't add URLs that are already in the file. |
| **Close after saving** | Writes the file **first**, and closes the tabs only if the write succeeded. Pinned tabs and the manager stay open. |
| **Open / Save / Save as** | Save writes back to the file you opened if the browser supports the File System Access API; otherwise it shows a Save As dialog. |
| **Import** | Merges another ledger file, an old v1 HTML export, or a browser bookmarks export. |
| **Reopen** | Each session's **Open** button restores its tabs (those matching the current filter) in a new window, a private one if you're in one. |
| **Rate & filter** | 0–5 stars (click a star again to clear it). Filter by "N and up" or "Unrated", and search titles and URLs. |
| **Undo** | Removing a tab or session can be undone from the toast. Leaving with unsaved changes asks first. |
| **Keyboard** | `Ctrl+S` save · `Ctrl+Shift+S` save as · `Ctrl+O` open · `/` search · `Esc` clear search |
| **Themes** | Follows your system by default, or pick Light or Dark. |

## Privacy

- **`"incognito": "split"`.** Private windows get their own manager instance, which can't see regular-window tabs.
- **Minimal permissions:**
  - `tabs` reads titles and URLs when you click Save tabs.
  - `favicon` shows icons from the browser's local cache, without any network requests.
  - `downloads` provides the Save As fallback.
  - `storage` holds your **theme choice only**.
- **No host permissions and no web-accessible resources,** so websites can't detect the extension.
- **A strict Content Security Policy** (`connect-src 'none'`): the manager page can't make network requests at all.
- **Files are treated as untrusted.** Titles are rendered as plain text, and only `http(s)`, `ftp` and `file` URLs become clickable links.

> **Brave users:** Brave turns off the File System Access API by default, so Save shows a Save As dialog each time. To save in place, enable `brave://flags/#file-system-access-api`.

## File format

```json
{
  "format": "tab-db",
  "version": 3,
  "savedAt": "2026-12-18T21:40:00.000Z",
  "exports": [
    {
      "id": 1,
      "name": "Trip planning",
      "timestamp": "2026-12-18T21:40:00.000Z",
      "tabs": [
        { "url": "https://example.com/", "title": "Example", "rating": 4, "pinned": true }
      ]
    }
  ]
}
```

It's plain JSON, so it's easy to diff, grep, script against, or keep in an encrypted folder. A bare array of `{ url, title }` objects is also accepted.

## Development

No build step: the source is the extension.

```
background.js   toolbar button / shortcut: open or focus the manager
manager.html    the page
manager.js      page controller (state, events)
manager.css     styles (system fonts only, no external requests)
lib/model.js    pure, immutable data layer
lib/file-io.js  open / save / import, with fallbacks
lib/render.js   DOM rendering (never innerHTML)
tests/          unit tests (node:test) and a Playwright end-to-end run
```

```sh
npm test            # unit tests
npm run coverage    # unit tests with coverage
npm i -D playwright && npx playwright install chromium
npm run e2e         # loads the extension into Chromium and drives the UI
```

`npm run e2e` also accepts `PLAYWRIGHT_MODULE`, `CHROMIUM_PATH`, `HEADED=1` and `SHOT_DIR` environment variables; see the top of `tests/e2e.mjs`.

## License

[The Unlicense](LICENSE): public domain. Do whatever you like with it.
