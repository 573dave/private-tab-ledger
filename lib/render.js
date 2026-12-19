// DOM rendering. All user data goes through textContent / properties, never
// innerHTML, so a malicious file cannot inject markup.

import { isLinkableUrl, MAX_RATING } from './model.js';

function el(tag, props = {}, children = []) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function faviconSrc(pageUrl) {
  // Served from the browser's local favicon cache ("favicon" permission): no network request.
  const u = new URL(chrome.runtime.getURL('/_favicon/'));
  u.searchParams.set('pageUrl', pageUrl);
  u.searchParams.set('size', '32');
  return u.href;
}

function displayUrl(url) {
  try {
    const u = new URL(url);
    return u.host + (u.pathname === '/' ? '' : u.pathname) + u.search;
  } catch {
    return url;
  }
}

function renderStars(tab) {
  const stars = el('span', { className: 'stars', role: 'group' });
  stars.setAttribute('aria-label', `Rating: ${tab.rating} of ${MAX_RATING}`);
  for (let i = 1; i <= MAX_RATING; i++) {
    const on = i <= tab.rating;
    const star = el('button', {
      type: 'button',
      className: `star${on ? ' on' : ''}`,
      textContent: on ? '★' : '☆',
      title: tab.rating === i ? 'Clear rating' : `Rate ${i}`,
    });
    star.dataset.action = 'rate';
    star.dataset.tab = tab.id;
    star.dataset.value = String(i);
    star.setAttribute('aria-label', `${i} star${i > 1 ? 's' : ''}`);
    star.setAttribute('aria-pressed', String(tab.rating === i));
    stars.append(star);
  }
  return stars;
}

function renderTab(tab) {
  const linkable = isLinkableUrl(tab.url);
  const title = linkable
    ? el('a', { className: 'title', href: tab.url, target: '_blank', rel: 'noopener noreferrer', textContent: tab.title, title: tab.url })
    : el('span', { className: 'title', textContent: tab.title, title: 'Not opened: unsupported link type' });

  const icon = linkable
    ? el('img', { className: 'favicon', alt: '', width: 16, height: 16, loading: 'lazy', decoding: 'async', src: faviconSrc(tab.url) })
    : el('span', { className: 'favicon blocked', textContent: '⊘', title: 'Unsupported link type' });

  const remove = el('button', { type: 'button', className: 'remove', textContent: '×', title: 'Remove' });
  remove.dataset.action = 'remove-tab';
  remove.dataset.tab = tab.id;
  remove.setAttribute('aria-label', `Remove ${tab.title}`);

  return el('li', { className: `tab${tab.pinned ? ' pinned' : ''}` }, [
    icon,
    el('div', { className: 'text' }, [title, el('span', { className: 'url', textContent: displayUrl(tab.url) })]),
    renderStars(tab),
    remove,
  ]);
}

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function actionButton(label, action, sessionId, extra = {}) {
  const b = el('button', { type: 'button', textContent: label, ...extra });
  b.dataset.action = action;
  b.dataset.session = sessionId;
  return b;
}

function renderSession({ session, tabs }) {
  const name = el('input', { className: 'session-name', value: session.name, spellcheck: false });
  name.dataset.action = 'rename';
  name.dataset.session = session.id;
  name.setAttribute('aria-label', 'Session name');

  const shown = tabs.length === session.tabs.length ? `${tabs.length}` : `${tabs.length} of ${session.tabs.length}`;
  const meta = el('span', { className: 'session-meta', textContent: `${shown} · ${dateFmt.format(new Date(session.timestamp))}` });

  return el('section', { className: 'session' }, [
    el('header', { className: 'session-head' }, [
      name,
      meta,
      actionButton('Open', 'open-session', session.id, { title: 'Open the listed tabs in a new window' }),
      actionButton('Delete', 'remove-session', session.id, { className: 'danger' }),
    ]),
    el('ul', { className: 'tabs' }, tabs.map(renderTab)),
  ]);
}

/** Re-render, keeping keyboard focus on the equivalent control if it still exists. */
export function renderSessions(container, matches) {
  const active = document.activeElement;
  const key = active && container.contains(active)
    ? ['action', 'tab', 'session', 'value'].map(k => active.dataset[k] ?? '').join('|')
    : null;

  container.replaceChildren(...matches.map(renderSession));

  if (key) {
    const again = [...container.querySelectorAll('[data-action]')]
      .find(n => ['action', 'tab', 'session', 'value'].map(k => n.dataset[k] ?? '').join('|') === key);
    again?.focus();
  }
}
