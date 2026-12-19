// Manager page controller: owns state, wires events, delegates to the pure
// model (lib/model.js), file access (lib/file-io.js) and rendering (lib/render.js).

import {
  emptyDb, serializeDb, tabsFromChrome, addSession, removeTab, removeSession,
  renameSession, setRating, filterSessions, countTabs, isLinkableUrl,
} from './lib/model.js';
import { pickFile, readDbFile, saveText } from './lib/file-io.js';
import { renderSessions } from './lib/render.js';

const OPEN_CONFIRM_THRESHOLD = 25;
const TOAST_MS = 5000;
const THEMES = ['system', 'light', 'dark'];
const THEME_ICON = { system: '◐ Auto', light: '☀ Light', dark: '☾ Dark' };

const $ = (id) => document.getElementById(id);
const ui = {
  sessions: $('sessions'), empty: $('emptyState'), stats: $('stats'),
  fileName: $('fileName'), dirty: $('dirtyMark'), privacy: $('privacyBadge'),
  search: $('searchInput'), rating: $('ratingFilter'), theme: $('themeBtn'),
  scope: $('captureScope'), skipDupes: $('skipDupes'), closeAfter: $('closeAfter'),
  toast: $('toast'), toastText: $('toastText'), toastAction: $('toastAction'),
};

let state = Object.freeze({ db: emptyDb(), handle: null, fileName: '', dirty: false });
let undoDb = null;
let toastTimer = 0;

const setState = (patch) => { state = Object.freeze({ ...state, ...patch }); };

// ---------- rendering ----------

function render() {
  const { db, fileName, dirty } = state;
  const matches = filterSessions(db, { query: ui.search.value, rating: ui.rating.value });
  const total = countTabs(db);
  const shown = matches.reduce((n, m) => n + m.tabs.length, 0);

  renderSessions(ui.sessions, matches);
  ui.empty.hidden = total > 0;
  ui.stats.textContent = total === 0 ? ''
    : `${shown === total ? total : `${shown} / ${total}`} tabs · ${db.sessions.length} sessions`;
  ui.fileName.textContent = fileName || 'Untitled — not saved to disk';
  ui.dirty.hidden = !dirty;
  document.title = `${dirty ? '● ' : ''}${fileName || 'Tab DB'} — Tab DB Manager`;
}

function toast(text, { error = false, actionLabel, onAction } = {}) {
  clearTimeout(toastTimer);
  ui.toastText.textContent = text;
  ui.toast.classList.toggle('error', error);
  ui.toastAction.hidden = !onAction;
  ui.toastAction.textContent = actionLabel ?? '';
  ui.toastAction.onclick = onAction ? () => { hideToast(); onAction(); } : null;
  ui.toast.hidden = false;
  toastTimer = setTimeout(hideToast, error ? TOAST_MS * 2 : TOAST_MS);
}

function hideToast() {
  ui.toast.hidden = true;
}

/** Apply a new db. Pass undoLabel to offer an Undo toast. */
function commit(nextDb, { undoLabel, rerender = true } = {}) {
  if (nextDb === state.db) return;
  const prev = state.db;
  setState({ db: nextDb, dirty: true });
  if (rerender) render(); else ui.dirty.hidden = false;
  if (undoLabel) {
    undoDb = prev;
    toast(undoLabel, { actionLabel: 'Undo', onAction: undo });
  }
}

function undo() {
  if (!undoDb) return;
  setState({ db: undoDb, dirty: true });
  undoDb = null;
  render();
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---------- file actions ----------

function confirmDiscard() {
  return !state.dirty || confirm('You have unsaved changes. Discard them?');
}

function newDb() {
  if (!confirmDiscard()) return;
  undoDb = null;
  setState({ db: emptyDb(), handle: null, fileName: '', dirty: false });
  render();
}

async function openDb() {
  if (!confirmDiscard()) return;
  const picked = await pickFile();
  if (!picked) return;
  const db = await readDbFile(picked.file);
  undoDb = null;
  setState({ db, handle: picked.handle, fileName: picked.file.name, dirty: false });
  render();
  toast(`Opened ${plural(countTabs(db), 'tab')}.`);
}

async function importInto() {
  const picked = await pickFile({ allowHtml: true });
  if (!picked) return;
  const incoming = await readDbFile(picked.file);
  const skip = ui.skipDupes.checked;
  let db = state.db;
  let added = 0;
  let skipped = 0;
  for (const s of [...incoming.sessions].reverse()) {
    const r = addSession(db, s, { skipDuplicates: skip });
    db = r.db;
    added += r.added;
    skipped += r.skipped;
  }
  commit(db, { undoLabel: `Imported ${plural(added, 'tab')}${skipped ? `, skipped ${skipped} already saved` : ''}.` });
  if (added === 0) toast('Nothing new to import.');
}

function suggestedName() {
  return state.fileName || `tabs_${new Date().toISOString().slice(0, 10)}.json`;
}

/** Returns true if the file was written. */
async function save({ saveAs = false } = {}) {
  const result = await saveText(serializeDb(state.db), { handle: state.handle, suggestedName: suggestedName(), saveAs });
  if (!result) return false;
  setState({ handle: result.handle, fileName: result.name, dirty: false });
  render();
  toast(`Saved to ${result.name}.`);
  return true;
}

// ---------- tab actions ----------

async function captureTabs() {
  const query = ui.scope.value === 'all' ? {} : { currentWindow: true };
  const chromeTabs = await chrome.tabs.query(query);
  const tabs = tabsFromChrome(chromeTabs);
  const name = `Saved ${new Date().toLocaleString()}`;
  const { db, added, skipped } = addSession(state.db, { name, tabs }, { skipDuplicates: ui.skipDupes.checked });

  if (added === 0) {
    toast(tabs.length ? 'All of these tabs are already saved.' : 'No saveable tabs found.');
  } else {
    commit(db, { undoLabel: `Saved ${plural(added, 'tab')}${skipped ? ` (${skipped} already saved)` : ''}.` });
  }
  if (ui.closeAfter.checked && tabs.length) await closeSavedTabs(chromeTabs);
}

/** Close captured tabs, but only once the database is safely on disk. */
async function closeSavedTabs(chromeTabs) {
  if (state.dirty && !(await save())) {
    toast('Tabs were not closed because the file was not saved.', { error: true });
    return;
  }
  const self = await chrome.tabs.getCurrent();
  const ids = chromeTabs
    .filter(t => !t.pinned && t.id !== self?.id && isLinkableUrl(t.url))
    .map(t => t.id);
  if (ids.length) await chrome.tabs.remove(ids);
}

async function openSession(sessionId) {
  const match = filterSessions(state.db, { query: ui.search.value, rating: ui.rating.value })
    .find(m => m.session.id === sessionId);
  // file:// URLs can't be opened by an extension without extra user permission, so they're skipped.
  const urls = (match?.tabs ?? []).map(t => t.url).filter(u => isLinkableUrl(u) && !u.startsWith('file:'));
  if (!urls.length) {
    toast('No tabs here that can be opened from the extension.');
    return;
  }
  if (urls.length > OPEN_CONFIRM_THRESHOLD && !confirm(`Open ${urls.length} tabs in a new window?`)) return;
  await chrome.windows.create({ url: urls, incognito: chrome.extension.inIncognitoContext });
}

// ---------- events ----------

/** Run an async handler and turn failures into a visible message. */
const guarded = (fn) => async (...args) => {
  try {
    await fn(...args);
  } catch (err) {
    console.error('Tab DB Manager:', err?.message ?? err);
    toast(err?.message || 'Something went wrong.', { error: true });
  }
};

function onSessionsClick(e) {
  const target = e.target.closest('[data-action]');
  if (!target) return;
  const { action, tab, session, value } = target.dataset;
  if (action === 'rate') commit(setRating(state.db, tab, Number(value)));
  else if (action === 'remove-tab') commit(removeTab(state.db, tab), { undoLabel: 'Tab removed.' });
  else if (action === 'remove-session') commit(removeSession(state.db, session), { undoLabel: 'Session deleted.' });
  else if (action === 'open-session') guarded(openSession)(session);
}

function onSessionsChange(e) {
  const t = e.target;
  if (t.dataset.action !== 'rename') return;
  const next = renameSession(state.db, t.dataset.session, t.value);
  if (next === state.db) t.value = state.db.sessions.find(s => s.id === t.dataset.session)?.name ?? '';
  // The input already shows the new name; skip re-rendering so a click that caused this blur still lands.
  commit(next, { rerender: false });
}

function onKeydown(e) {
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (mod && key === 's') { e.preventDefault(); guarded(save)({ saveAs: e.shiftKey }); return; }
  if (mod && key === 'o') { e.preventDefault(); guarded(openDb)(); return; }
  const typing = e.target.matches('input, select, textarea');
  if (e.key === '/' && !typing) { e.preventDefault(); ui.search.focus(); ui.search.select(); }
  if (e.key === 'Escape' && e.target === ui.search) { ui.search.value = ''; render(); }
  if (e.key === 'Enter' && e.target.dataset?.action === 'rename') e.target.blur();
}

async function applyTheme(theme) {
  const t = THEMES.includes(theme) ? theme : 'system';
  if (t === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  ui.theme.textContent = THEME_ICON[t];
  ui.theme.dataset.theme = t;
}

async function cycleTheme() {
  const next = THEMES[(THEMES.indexOf(ui.theme.dataset.theme) + 1) % THEMES.length];
  await applyTheme(next);
  await chrome.storage.local.set({ theme: next }); // the only thing ever stored
}

function wire() {
  $('newBtn').addEventListener('click', newDb);
  $('openBtn').addEventListener('click', guarded(openDb));
  $('importBtn').addEventListener('click', guarded(importInto));
  $('saveBtn').addEventListener('click', guarded(() => save()));
  $('saveAsBtn').addEventListener('click', guarded(() => save({ saveAs: true })));
  $('captureBtn').addEventListener('click', guarded(captureTabs));
  ui.theme.addEventListener('click', guarded(cycleTheme));
  ui.search.addEventListener('input', render);
  ui.rating.addEventListener('change', render);
  ui.sessions.addEventListener('click', onSessionsClick);
  ui.sessions.addEventListener('change', onSessionsChange);
  document.addEventListener('keydown', onKeydown);
  window.addEventListener('beforeunload', (e) => {
    if (state.dirty) e.preventDefault();
  });
}

async function init() {
  wire();
  ui.privacy.hidden = !chrome.extension.inIncognitoContext;
  render();
  try {
    const { theme } = await chrome.storage.local.get('theme');
    await applyTheme(theme);
  } catch {
    await applyTheme('system');
  }
}

init();
