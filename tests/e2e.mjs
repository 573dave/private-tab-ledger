// End-to-end check: loads the unpacked extension into Chromium via Playwright,
// opens real pages, and drives the manager. File pickers are stubbed in-page.
//
//   npm i -D playwright && npx playwright install chromium   (once)
//   npm run e2e
//   Optional env: PLAYWRIGHT_MODULE=/abs/path/to/node_modules/playwright, CHROMIUM_PATH=/abs/chrome,
//                 HEADED=1, SHOT_DIR=/abs/dir (writes light.png / dark.png)

import http from 'node:http';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const spec = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(spec ? pathToFileURL(path.join(spec, 'index.mjs')).href : 'playwright');

const extDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shotDir = process.env.SHOT_DIR;

const PAGES = {
  '/alpha': 'Alpha page',
  '/beta': 'Beta page',
  '/evil': '<img src=x onerror="document.title=1">Evil',
};
const server = http.createServer((req, res) => {
  const title = PAGES[req.url] ?? 'Unknown';
  const esc = title.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<!doctype html><title>${esc}</title><p>${esc}</p>`);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  executablePath: process.env.CHROMIUM_PATH || undefined,
  headless: !process.env.HEADED,
  args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
});

let failures = 0;
async function step(name, fn) {
  try {
    await fn();
    console.log(`  ✔ ${name}`);
  } catch (err) {
    failures++;
    console.log(`  ✖ ${name}\n    ${err.message.split('\n').join('\n    ')}`);
  }
}

try {
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker');
  const extId = new URL(sw.url()).host;

  for (const p of Object.keys(PAGES)) {
    const pg = await ctx.newPage();
    await pg.goto(base + p);
  }

  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto(`chrome-extension://${extId}/manager.html`);

  const rows = page.locator('.tab');
  const toast = page.locator('#toastText');

  await step('empty state shows on first load', async () => {
    assert.equal(await page.locator('#emptyState').isVisible(), true);
  });

  await step('Save tabs captures open web pages (and skips chrome:// / extension pages)', async () => {
    await page.selectOption('#captureScope', 'all');
    await page.click('#captureBtn');
    await page.waitForSelector('.tab');
    assert.equal(await rows.count(), 3);
    assert.equal(await page.locator('#dirtyMark').isVisible(), true);
  });

  await step('hostile page titles render as text, not markup', async () => {
    assert.equal(await page.locator('.session img:not(.favicon)').count(), 0);
    const titles = await page.locator('.title').allTextContents();
    assert.ok(titles.some(t => t.includes('<img src=x')), titles.join(' | '));
  });

  await step('capturing again skips duplicates', async () => {
    await page.click('#captureBtn');
    assert.match(await toast.textContent(), /already saved/);
    assert.equal(await rows.count(), 3);
  });

  await step('rating, rating filter and search', async () => {
    const alpha = page.locator('.tab', { hasText: 'Alpha page' });
    await alpha.locator('.star').nth(3).click();
    assert.equal(await alpha.locator('.star.on').count(), 4);
    await page.selectOption('#ratingFilter', '4');
    assert.equal(await rows.count(), 1);
    await page.selectOption('#ratingFilter', '0');
    assert.equal(await rows.count(), 2);
    await page.selectOption('#ratingFilter', '');
    await page.fill('#searchInput', '/beta');
    assert.equal(await rows.count(), 1, 'search matches URL');
    await page.fill('#searchInput', '');
  });

  await step('remove tab, then undo', async () => {
    await page.locator('.tab', { hasText: 'Beta page' }).locator('.remove').click();
    assert.equal(await rows.count(), 2);
    await page.click('#toastAction');
    assert.equal(await rows.count(), 3);
    assert.equal(await page.locator('#toast').isVisible(), false, 'toast hides after Undo');
  });

  await step('rename session', async () => {
    await page.fill('.session-name', 'Research');
    await page.keyboard.press('Enter');
    assert.equal(await page.inputValue('.session-name'), 'Research');
  });

  await step('Save writes v2-compatible JSON through the file picker and clears dirty flag', async () => {
    await page.evaluate(() => {
      window.__writes = [];
      window.showSaveFilePicker = async ({ suggestedName }) => ({
        name: suggestedName,
        queryPermission: async () => 'granted',
        createWritable: async () => ({ write: async (t) => window.__writes.push(t), close: async () => {} }),
      });
    });
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => window.__writes.length === 1);
    const saved = JSON.parse(await page.evaluate(() => window.__writes[0]));
    assert.equal(saved.exports[0].name, 'Research');
    assert.equal(saved.exports[0].tabs.length, 3);
    assert.equal(saved.exports[0].tabs.find(t => t.title === 'Alpha page').rating, 4);
    assert.equal(await page.locator('#dirtyMark').isVisible(), false);
  });

  await step('second Save writes in place without asking again', async () => {
    await page.evaluate(() => { window.showSaveFilePicker = () => { throw new Error('picker should not open'); }; });
    await page.locator('.tab', { hasText: 'Beta page' }).locator('.star').nth(1).click();
    await page.click('#saveBtn');
    await page.waitForFunction(() => window.__writes.length === 2);
  });

  await step('Open rejects dangerous links in a crafted file', async () => {
    await page.evaluate(() => {
      const evil = { exports: [{ name: 'Crafted', tabs: [
        { url: 'javascript:document.title="pwned"', title: 'x"><b id=inj>bold</b>' },
        { url: 'https://safe.example/', title: 'Safe', rating: 2 },
      ] }] };
      const file = new File([JSON.stringify(evil)], 'crafted.json', { type: 'application/json' });
      window.showOpenFilePicker = async () => [{ name: 'crafted.json', getFile: async () => file }];
    });
    await page.click('#openBtn');
    await page.waitForFunction(() => document.querySelector('.session-name')?.value === 'Crafted');
    assert.equal(await page.locator('#inj').count(), 0);
    assert.equal(await page.locator('a.title').count(), 1, 'only the https link is clickable');
    assert.equal(await page.locator('span.title').count(), 1);
    assert.match(await page.locator('#fileName').textContent(), /crafted\.json/);
  });

  await step('Import merges a v1 HTML export', async () => {
    await page.evaluate(() => {
      const html = '<table><tr><td class="title"><a href="https://v1.example/">Old v1 tab</a></td></tr>'
        + '<tr><td class="title"><a href="https://safe.example/">dupe</a></td></tr></table>';
      const file = new File([html], 'exported_tabs.html', { type: 'text/html' });
      window.showOpenFilePicker = async () => [{ name: 'exported_tabs.html', getFile: async () => file }];
    });
    await page.click('#importBtn');
    await page.waitForSelector('.tab:has-text("Old v1 tab")');
    assert.equal(await rows.count(), 3, '2 from crafted.json + 1 new');
    assert.equal(await page.locator('.tab', { hasText: 'safe.example' }).count(), 1, 'duplicate skipped');
  });

  await step('without File System Access (Brave default): Open uses a file input', async () => {
    await page.evaluate(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; });
    const chooser = page.waitForEvent('filechooser');
    await page.click('#openBtn');
    await (await chooser).setFiles({
      name: 'fallback.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ exports: [{ name: 'FB', tabs: [{ url: 'https://fb.example/', title: 'FB tab' }] }] })),
    });
    await page.waitForSelector('.tab:has-text("FB tab")');
    assert.equal(await rows.count(), 1);
  });

  await step('without File System Access: Save falls back to a completed download', async () => {
    await page.locator('.star').first().click();
    await page.click('#saveBtn');
    await page.waitForFunction(() => document.getElementById('dirtyMark').hidden, null, { timeout: 15_000 });
    assert.match(await toast.textContent(), /^Saved to /); // Playwright renames intercepted downloads to GUIDs
  });

  await step('close after saving: writes the file first, then closes only saved, unpinned tabs', async () => {
    const extra = await ctx.newPage();
    await extra.goto(base + '/alpha?closeme');
    await page.bringToFront();
    await page.check('#closeAfter');
    const before = ctx.pages().length;
    await page.click('#captureBtn');
    await page.waitForFunction(() => document.getElementById('dirtyMark').hidden, null, { timeout: 15_000 });
    await page.waitForTimeout(500);
    assert.equal(extra.isClosed(), true, 'captured tab closed');
    assert.equal(page.isClosed(), false, 'manager itself stays open');
    assert.ok(ctx.pages().length < before);
    await page.uncheck('#closeAfter');
  });

  await step('Open session reopens its tabs in a new window', async () => {
    const before = ctx.pages().length;
    const opened = ctx.waitForEvent('page');
    await page.locator('.session', { hasText: 'closeme' }).getByRole('button', { name: 'Open' }).click();
    await opened;
    assert.ok(ctx.pages().length > before);
  });

  await step('theme toggle cycles and persists', async () => {
    await page.click('#themeBtn');
    assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
    const stored = await page.evaluate(() => chrome.storage.local.get('theme'));
    assert.equal(stored.theme, 'light');
  });

  if (shotDir) {
    await page.setViewportSize({ width: 1100, height: 700 });
    await page.screenshot({ path: path.join(shotDir, 'light.png'), fullPage: true });
    await page.click('#themeBtn');
    await page.waitForTimeout(400); // let colour transitions settle
    await page.screenshot({ path: path.join(shotDir, 'dark.png'), fullPage: true });
  }

  await step('no uncaught page errors', async () => {
    assert.deepEqual(errors, []);
  });
} finally {
  await ctx.close();
  server.close();
}

console.log(failures ? `\n${failures} e2e step(s) failed` : '\nAll e2e steps passed');
process.exit(failures ? 1 : 0);
