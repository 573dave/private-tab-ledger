import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  emptyDb, parseDb, serializeDb, isLinkableUrl, tabsFromChrome, tabsFromAnchors,
  addSession, removeTab, removeSession, renameSession, setRating,
  filterSessions, countTabs, savedUrlSet,
} from '../lib/model.js';

const sample = JSON.stringify({
  exports: [
    { id: 1, name: 'Morning', timestamp: '2025-01-01T10:00:00.000Z', tabs: [
      { url: 'https://a.example/', title: 'Alpha', rating: 3 },
      { url: 'https://b.example/page', title: 'Beta', rating: 0, pinned: true },
    ] },
    { id: 2, name: 'Empty', timestamp: '2025-01-02T10:00:00.000Z', tabs: [] },
    { id: 3, name: 'Night', timestamp: '2025-01-03T10:00:00.000Z', tabs: [
      { url: 'https://c.example/', title: 'Gamma', rating: 5 },
    ] },
  ],
});

test('isLinkableUrl allows web/file schemes only', () => {
  assert.equal(isLinkableUrl('https://x.y/'), true);
  assert.equal(isLinkableUrl('http://x.y/'), true);
  assert.equal(isLinkableUrl('file:///tmp/a.html'), true);
  assert.equal(isLinkableUrl('javascript:alert(1)'), false);
  assert.equal(isLinkableUrl('data:text/html,hi'), false);
  assert.equal(isLinkableUrl('chrome://settings'), false);
  assert.equal(isLinkableUrl('not a url'), false);
  assert.equal(isLinkableUrl(undefined), false);
});

test('parseDb reads v2 format and drops empty sessions', () => {
  const db = parseDb(sample);
  assert.equal(db.sessions.length, 2);
  assert.equal(db.sessions[0].name, 'Morning');
  assert.equal(db.sessions[0].tabs[1].pinned, true);
  assert.equal(countTabs(db), 3);
  assert.ok(db.sessions[0].tabs[0].id, 'tabs get transient ids');
});

test('parseDb accepts a bare array of tabs', () => {
  const db = parseDb(JSON.stringify([{ url: 'https://x.example/', title: 'X' }]));
  assert.equal(db.sessions.length, 1);
  assert.equal(db.sessions[0].tabs[0].title, 'X');
});

test('parseDb sanitizes bad fields', () => {
  const db = parseDb(JSON.stringify({ exports: [{ name: 42, timestamp: 'nope', tabs: [
    { url: 'https://ok.example/', rating: 99 },
    { url: '   ' },
    { title: 'no url' },
    null,
    { url: 'https://r.example/', title: '  ', rating: 2.6 },
  ] }] }));
  const [s] = db.sessions;
  assert.equal(s.name, 'Session 1');
  assert.ok(!Number.isNaN(Date.parse(s.timestamp)));
  assert.equal(s.tabs.length, 2);
  assert.equal(s.tabs[0].rating, 0, 'out-of-range rating reset');
  assert.equal(s.tabs[0].title, 'https://ok.example/', 'missing title falls back to url');
  assert.equal(s.tabs[1].rating, 3, 'fractional rating rounded');
});

test('parseDb rejects invalid JSON and unknown shapes', () => {
  assert.throws(() => parseDb('{nope'), /not valid JSON/);
  assert.throws(() => parseDb('{"foo":1}'), /Unrecognized/);
  assert.throws(() => parseDb('null'), /Unrecognized/);
});

test('serializeDb round-trips and stays v2-compatible', () => {
  const db = parseDb(sample);
  const out = JSON.parse(serializeDb(db));
  assert.equal(out.format, 'tab-db');
  assert.equal(out.version, 3);
  assert.equal(out.exports.length, 2);
  assert.deepEqual(out.exports[0].tabs[0], { url: 'https://a.example/', title: 'Alpha', rating: 3 });
  assert.equal(out.exports[0].tabs[1].pinned, true);
  assert.equal(out.exports[0].tabs[0].id, undefined, 'transient ids are not written');
  const again = parseDb(serializeDb(db));
  assert.equal(countTabs(again), 3);
});

test('tabsFromChrome keeps savable tabs and skips excluded urls', () => {
  const tabs = tabsFromChrome([
    { url: 'https://a.example/', title: 'A', pinned: true, id: 1 },
    { url: 'chrome://newtab/', title: 'New', id: 2 },
    { url: 'chrome-extension://abc/manager.html', title: 'Mgr', id: 3 },
    { url: 'https://b.example/', title: '', id: 4 },
    { title: 'loading', id: 5 },
  ]);
  assert.deepEqual(tabs.map(t => t.url), ['https://a.example/', 'https://b.example/']);
  assert.equal(tabs[0].pinned, true);
  assert.equal(tabs[1].title, 'https://b.example/');
});

test('tabsFromAnchors converts link data and ignores unsafe hrefs', () => {
  const tabs = tabsFromAnchors([
    { href: 'https://a.example/', text: ' A ' },
    { href: 'javascript:void(0)', text: 'bad' },
    { href: '', text: 'empty' },
  ]);
  assert.equal(tabs.length, 1);
  assert.equal(tabs[0].title, 'A');
});

test('addSession prepends, skips duplicates, and does not mutate', () => {
  const db = parseDb(sample);
  const before = serializeDb(db);
  const r = addSession(db, { name: 'New', tabs: tabsFromChrome([
    { url: 'https://a.example/', title: 'dupe' },
    { url: 'https://new.example/', title: 'fresh' },
  ]) }, { skipDuplicates: true });
  assert.equal(r.added, 1);
  assert.equal(r.skipped, 1);
  assert.equal(r.db.sessions[0].name, 'New');
  assert.equal(serializeDb(db), before, 'original db unchanged');

  const all = addSession(db, { name: 'All', tabs: tabsFromChrome([{ url: 'https://a.example/' }]) }, { skipDuplicates: false });
  assert.equal(all.added, 1);
});

test('addSession with nothing new returns the same db', () => {
  const db = parseDb(sample);
  const r = addSession(db, { name: 'x', tabs: tabsFromChrome([{ url: 'https://a.example/' }]) }, { skipDuplicates: true });
  assert.equal(r.db, db);
  assert.equal(r.added, 0);
});

test('removeTab removes and drops emptied sessions', () => {
  const db = parseDb(sample);
  const gamma = db.sessions[1].tabs[0];
  const next = removeTab(db, gamma.id);
  assert.equal(next.sessions.length, 1);
  assert.equal(countTabs(next), 2);
  assert.equal(countTabs(db), 3);
});

test('removeSession, renameSession, setRating', () => {
  const db = parseDb(sample);
  const [s0, s1] = db.sessions;
  assert.equal(removeSession(db, s0.id).sessions.length, 1);
  assert.equal(renameSession(db, s1.id, '  Late  ').sessions[1].name, 'Late');
  assert.equal(renameSession(db, s1.id, '   '), db, 'blank rename is ignored');
  const tab = s0.tabs[0];
  assert.equal(setRating(db, tab.id, 5).sessions[0].tabs[0].rating, 5);
  assert.equal(setRating(db, tab.id, 3).sessions[0].tabs[0].rating, 0, 'same rating toggles off');
  assert.equal(setRating(db, tab.id, 9).sessions[0].tabs[0].rating, 0);
  assert.equal(db.sessions[0].tabs[0].rating, 3, 'original unchanged');
});

test('filterSessions matches title or url and rating', () => {
  const db = parseDb(sample);
  assert.equal(filterSessions(db, {}).length, 2);
  const byUrl = filterSessions(db, { query: 'B.EXAMPLE' });
  assert.equal(byUrl.length, 1);
  assert.equal(byUrl[0].tabs[0].title, 'Beta');
  assert.equal(filterSessions(db, { query: 'gam' })[0].session.name, 'Night');
  assert.equal(countTabs({ sessions: filterSessions(db, { rating: '3' }).map(m => ({ tabs: m.tabs })) }), 2, '>= 3 stars');
  const unrated = filterSessions(db, { rating: '0' });
  assert.equal(unrated.length, 1);
  assert.equal(unrated[0].tabs[0].title, 'Beta');
});

test('savedUrlSet and emptyDb', () => {
  assert.equal(countTabs(emptyDb()), 0);
  const set = savedUrlSet(parseDb(sample));
  assert.ok(set.has('https://c.example/'));
  assert.equal(set.size, 3);
});
