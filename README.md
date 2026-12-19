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
4. Open the extension's **Details** and turn on **Allow in Incognito** (Brave: *Allow in Private*).
5. Click the toolbar icon or press **Alt+Shift+K**.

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
