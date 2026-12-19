// File access. Uses the File System Access API so "Save" can write back to the
// file you opened; falls back to <input type=file> and a "Save as" download.
// File handles live only in memory for this page: nothing is persisted.

import { parseDb, tabsFromAnchors, addSession, emptyDb } from './model.js';

const JSON_TYPE = { description: 'Tab DB (JSON)', accept: { 'application/json': ['.json'] } };
const HTML_TYPE = { description: 'HTML page / bookmarks export', accept: { 'text/html': ['.html', '.htm'] } };

const hasFsa = () => typeof window.showOpenFilePicker === 'function';
const isAbort = (err) => err?.name === 'AbortError';

function pickWithInput(accept) {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept });
    input.addEventListener('change', () => resolve(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => resolve(null), { once: true });
    input.click();
  });
}

/** Returns { file, handle } or null if the user cancelled. handle is null without FSA support. */
export async function pickFile({ allowHtml = false } = {}) {
  if (hasFsa()) {
    try {
      const [handle] = await window.showOpenFilePicker({
        types: allowHtml ? [JSON_TYPE, HTML_TYPE] : [JSON_TYPE],
        excludeAcceptAllOption: false,
      });
      return { file: await handle.getFile(), handle };
    } catch (err) {
      if (isAbort(err)) return null;
      throw err;
    }
  }
  const file = await pickWithInput(allowHtml ? '.json,.html,.htm,application/json,text/html' : '.json,application/json');
  return file ? { file, handle: null } : null;
}

const isHtmlFile = (file) => /\.html?$/i.test(file.name) || file.type === 'text/html';

/**
 * Read a JSON db, a v1 HTML export, or any HTML page / bookmarks export.
 * v1 exports put links in td.title; otherwise every <a href> is taken.
 */
export async function readDbFile(file) {
  const text = await file.text();
  if (!isHtmlFile(file)) return parseDb(text);

  const doc = new DOMParser().parseFromString(text, 'text/html');
  const v1Links = doc.querySelectorAll('td.title > a');
  const links = v1Links.length ? v1Links : doc.querySelectorAll('a[href]');
  const tabs = tabsFromAnchors([...links].map(a => ({ href: a.getAttribute('href'), text: a.textContent })));
  if (tabs.length === 0) throw new Error('No links found in that HTML file.');
  return addSession(emptyDb(), { name: `Imported from ${file.name}`, tabs }, { skipDuplicates: true }).db;
}

async function ensureWritable(handle) {
  const opts = { mode: 'readwrite' };
  if ((await handle.queryPermission?.(opts)) === 'granted') return true;
  return (await handle.requestPermission?.(opts)) === 'granted';
}

async function writeHandle(handle, text) {
  const writable = await handle.createWritable();
  await writable.write(text);
  await writable.close();
}

const DOWNLOAD_TIMEOUT_MS = 120_000;

/** Resolve once a download finishes; reject if it is interrupted or takes too long. */
function waitForDownload(id) {
  return new Promise((resolve, reject) => {
    const done = (fn, arg) => {
      clearTimeout(timer);
      chrome.downloads.onChanged.removeListener(onChanged);
      fn(arg);
    };
    const onChanged = (delta) => {
      if (delta.id !== id || !delta.state) return;
      if (delta.state.current === 'complete') done(resolve);
      if (delta.state.current === 'interrupted') done(reject, new Error('The download was interrupted.'));
    };
    const timer = setTimeout(() => done(reject, new Error('Timed out waiting for the download to finish.')), DOWNLOAD_TIMEOUT_MS);
    chrome.downloads.onChanged.addListener(onChanged);
    chrome.downloads.search({ id }).then(([item]) => {
      if (item?.state === 'complete') done(resolve);
    }, () => {});
  });
}

/**
 * Fallback when the File System Access API is unavailable (e.g. Brave, where it is
 * off by default): a "Save as" download dialog. Returns the chosen file name, or
 * null if the user cancelled.
 */
async function downloadText(text, filename) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  try {
    let id;
    try {
      id = await chrome.downloads.download({ url, filename, saveAs: true, conflictAction: 'overwrite' });
    } catch (err) {
      if (/cancel/i.test(err?.message ?? '')) return null;
      throw err;
    }
    if (id === undefined) return null;
    await waitForDownload(id);
    const [item] = await chrome.downloads.search({ id });
    return item?.filename?.split(/[\\/]/).pop() || filename;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}

/**
 * Save text. Writes in place when we hold a handle (and saveAs is false),
 * otherwise asks for a location. Returns { handle, name } or null if cancelled.
 * `handle` may be null when the download fallback was used.
 */
export async function saveText(text, { handle, suggestedName, saveAs = false }) {
  if (handle && !saveAs && (await ensureWritable(handle))) {
    await writeHandle(handle, text);
    return { handle, name: handle.name };
  }
  if (typeof window.showSaveFilePicker === 'function') {
    try {
      const target = await window.showSaveFilePicker({ suggestedName, types: [JSON_TYPE] });
      await writeHandle(target, text);
      return { handle: target, name: target.name };
    } catch (err) {
      if (isAbort(err)) return null;
      throw err;
    }
  }
  const name = await downloadText(text, suggestedName);
  return name ? { handle: null, name } : null;
}
