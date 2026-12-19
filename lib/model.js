// Pure, immutable data layer for the tab database. No DOM or chrome.* here,
// so everything in this file is unit-testable under plain Node.

export const FORMAT = 'tab-db';
export const FORMAT_VERSION = 3;
export const MAX_RATING = 5;

const LINKABLE_PROTOCOLS = new Set(['http:', 'https:', 'ftp:', 'file:']);

let idCounter = 0;
const makeId = () => globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${++idCounter}`;

/** True only for schemes that are safe to render as a clickable link / reopen. */
export function isLinkableUrl(url) {
  if (typeof url !== 'string') return false;
  try {
    return LINKABLE_PROTOCOLS.has(new URL(url).protocol);
  } catch {
    return false;
  }
}

function cleanRating(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n >= 0 && n <= MAX_RATING ? n : 0;
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function makeTab({ url, title, rating, pinned }) {
  return Object.freeze({
    id: makeId(),
    url,
    title: cleanText(title) || url,
    rating: cleanRating(rating),
    pinned: pinned === true,
  });
}

function normalizeTab(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const url = cleanText(raw.url);
  return url ? makeTab({ ...raw, url }) : null;
}

function normalizeSession(raw, fallbackName) {
  const tabs = Array.isArray(raw?.tabs) ? raw.tabs.map(normalizeTab).filter(Boolean) : [];
  const ts = cleanText(raw?.timestamp);
  return Object.freeze({
    id: makeId(),
    name: cleanText(raw?.name) || fallbackName,
    timestamp: ts && !Number.isNaN(Date.parse(ts)) ? ts : new Date().toISOString(),
    tabs: Object.freeze(tabs),
  });
}

const freezeDb = (sessions) => Object.freeze({ sessions: Object.freeze(sessions) });

export const emptyDb = () => freezeDb([]);

/** Parse a JSON file (v2 `{exports}`, v3, or a bare tab array) into a db. Throws with a user-facing message. */
export function parseDb(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('File is not valid JSON.');
  }
  const rawSessions = Array.isArray(parsed)
    ? [{ name: 'Imported tabs', tabs: parsed }]
    : Array.isArray(parsed?.exports) ? parsed.exports : null;
  if (!rawSessions) throw new Error('Unrecognized file format: expected an "exports" list.');
  return freezeDb(
    rawSessions
      .map((s, i) => normalizeSession(s, `Session ${i + 1}`))
      .filter(s => s.tabs.length > 0),
  );
}

/** Serialize to JSON. Keeps the v2 `exports` shape so older builds can still read it. */
export function serializeDb(db) {
  const exports = db.sessions.map((s, i) => ({
    id: i + 1,
    name: s.name,
    timestamp: s.timestamp,
    tabs: s.tabs.map(({ url, title, rating, pinned }) =>
      (pinned ? { url, title, rating, pinned } : { url, title, rating })),
  }));
  return JSON.stringify({ format: FORMAT, version: FORMAT_VERSION, savedAt: new Date().toISOString(), exports }, null, 2);
}

/** chrome.tabs.Tab[] -> tabs, keeping only real web pages (drops chrome://, extension pages, about:, etc.). */
export function tabsFromChrome(chromeTabs) {
  return chromeTabs
    .filter(t => isLinkableUrl(t?.url))
    .map(t => makeTab({ url: t.url, title: t.title, rating: 0, pinned: t.pinned }));
}

/** [{href, text}] (from an imported HTML page) -> tabs. */
export function tabsFromAnchors(anchors) {
  return anchors
    .filter(a => isLinkableUrl(a?.href))
    .map(a => makeTab({ url: a.href, title: a.text, rating: 0 }));
}

export const countTabs = (db) => db.sessions.reduce((n, s) => n + s.tabs.length, 0);

export const savedUrlSet = (db) => new Set(db.sessions.flatMap(s => s.tabs.map(t => t.url)));

/** Prepend a new session. Returns { db, added, skipped }; db is unchanged (same ref) if nothing was added. */
export function addSession(db, { name, timestamp = new Date().toISOString(), tabs }, { skipDuplicates = true } = {}) {
  const known = skipDuplicates ? savedUrlSet(db) : new Set();
  const seen = new Set();
  const fresh = tabs.filter(t => {
    if (skipDuplicates && (known.has(t.url) || seen.has(t.url))) return false;
    seen.add(t.url);
    return true;
  });
  const skipped = tabs.length - fresh.length;
  if (fresh.length === 0) return { db, added: 0, skipped };
  const session = Object.freeze({ id: makeId(), name, timestamp, tabs: Object.freeze(fresh) });
  return { db: freezeDb([session, ...db.sessions]), added: fresh.length, skipped };
}

function mapTabs(db, fn) {
  return freezeDb(
    db.sessions
      .map(s => Object.freeze({ ...s, tabs: Object.freeze(fn(s.tabs)) }))
      .filter(s => s.tabs.length > 0),
  );
}

export const removeTab = (db, tabId) => mapTabs(db, tabs => tabs.filter(t => t.id !== tabId));

export const removeSession = (db, sessionId) => freezeDb(db.sessions.filter(s => s.id !== sessionId));

export function renameSession(db, sessionId, name) {
  const clean = cleanText(name);
  if (!clean) return db;
  return freezeDb(db.sessions.map(s => (s.id === sessionId ? Object.freeze({ ...s, name: clean }) : s)));
}

/** Set a rating; choosing the current rating again clears it (toggle). */
export function setRating(db, tabId, rating) {
  return mapTabs(db, tabs => tabs.map(t => {
    if (t.id !== tabId) return t;
    const wanted = cleanRating(rating);
    return Object.freeze({ ...t, rating: wanted === t.rating ? 0 : wanted });
  }));
}

/**
 * Filter for display. rating: '' = any, '0' = unrated only, 'N' = at least N stars.
 * Returns [{ session, tabs }] for sessions with at least one match.
 */
export function filterSessions(db, { query = '', rating = '' } = {}) {
  const q = query.trim().toLowerCase();
  const r = rating === '' ? null : Number(rating);
  const matches = (t) =>
    (!q || t.title.toLowerCase().includes(q) || t.url.toLowerCase().includes(q)) &&
    (r === null || (r === 0 ? t.rating === 0 : t.rating >= r));
  return db.sessions
    .map(session => ({ session, tabs: session.tabs.filter(matches) }))
    .filter(m => m.tabs.length > 0);
}
