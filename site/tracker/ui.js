import { initials, logoFor, hue, linkParts, dueState, dueLabel, columnFor, shortDate } from './board.mjs';

export const $ = id => document.getElementById(id);
// Keep pasted source and saved values intact. Normalise punctuation only where text is painted.
function displayText(text) { return String(text).replace(/[ \t]*\u2014[ \t]*/g, ' · '); }

export function node(tag, text, className) {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = displayText(text);
  if (className) result.className = className;
  return result;
}
export function button(text, className, run) { const b = node('button', text, className); b.type = 'button'; if (run) b.addEventListener('click', run); return b; }
export function safeUrl(value) {
  try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null; }
  catch { return null; }
}
// Plain text with its URLs as real links. Only http and https survive safeUrl; anything else stays text.
export function linkedText(text) {
  const span = node('span');
  for (const part of linkParts(text)) {
    const href = part.href && safeUrl(part.href);
    span.append(href ? link(part.text, href) : displayText(part.text));
  }
  return span;
}
export function link(text, href, className) { const a = node('a', text, className); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; }
export function logoNode(company, logos, large = false) {
  const wrap = node('span', undefined, large ? 'logo logo-lg' : 'logo');
  wrap.setAttribute('aria-hidden', 'true');
  const fallback = () => { wrap.replaceChildren(node('span', initials(company), 'logo-initials')); wrap.style.setProperty('--h', hue(company)); };
  const known = logoFor(company, logos);
  if (!known) { fallback(); return wrap; }
  const img = node('img'); img.alt = ''; img.loading = 'lazy'; img.src = `/tracker/logos/${known.file}`; img.addEventListener('error', fallback);
  wrap.append(img); return wrap;
}

const paths = {
  home: '<path d="m3 9 7-6 7 6v8H3z"/><path d="M8 17v-5h4v5"/>',
  board: '<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M8 4v12m4-12v12"/>',
  plus: '<path d="M10 4v12M4 10h12"/>',
  sun: '<circle cx="10" cy="10" r="3.25"/><path d="M10 2v2m0 12v2M2 10h2m12 0h2M4.3 4.3l1.4 1.4m8.6 8.6 1.4 1.4m0-11.4-1.4 1.4m-8.6 8.6-1.4 1.4"/>',
  moon: '<path d="M16.8 12.1A7 7 0 0 1 7.9 3.2a7 7 0 1 0 8.9 8.9Z"/>',
  system: '<rect x="2.5" y="4" width="15" height="10" rx="2"/><path d="M7 17h6m-3-3v3"/>',
  sidebar: '<rect x="2.5" y="3.5" width="15" height="13" rx="2"/><path d="M7.5 3.5v13m6-8.5-2 2 2 2"/>',
  search: '<circle cx="8.5" cy="8.5" r="4.5"/><path d="m12 12 4.5 4.5"/>',
  external: '<path d="M11 3h6v6m0-6-7 7m-2-5H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-3"/>',
  book: '<path d="M10 5.5c-2-1.5-4.5-1.8-7-1v11c2.5-.8 5-.5 7 1 2-1.5 4.5-1.8 7-1v-11c-2.5-.8-5-.5-7 1Zm0 0v11"/>',
  file: '<path d="M5 3h6l4 4v10H5zM11 3v4h4m-7 4h4m-4 3h4"/>',
  clock: '<circle cx="10" cy="10" r="7"/><path d="M10 6v4l3 2"/>',
  more: '<circle cx="4" cy="10" r=".65"/><circle cx="10" cy="10" r=".65"/><circle cx="16" cy="10" r=".65"/>',
  menu: '<path d="M3 5h14M3 10h14M3 15h14"/>',
  close: '<path d="m5 5 10 10M5 15 15 5"/>',
};

export function icon(name) {
  return `<svg class="icon" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths[name]}</svg>`;
}

export const count = value => value.toLocaleString('en-IN');

export function toast(text, error = false, action = null, actionLabel = 'Retry') {
  const item = node('div', undefined, error ? 'toast toast-error' : 'toast');
  item.append(node('span', text));
  if (action) item.append(button(actionLabel, 'secondary toast-action', () => { item.remove(); action(); }));
  $('toast-stack').replaceChildren(item);
  setTimeout(() => item.remove(), actionLabel === 'Undo' ? 8000 : action ? 10000 : 4000);
}

export function emptyState(text, ...actions) {
  const empty = node('div', undefined, 'empty-state');
  empty.tabIndex = -1;
  empty.append(node('p', text), ...actions);
  return empty;
}

export function chip(text, tone = 'neutral') {
  return node('span', text, `chip chip-${tone}`);
}

export function stageChip(stage) {
  const item = chip(stage);
  item.dataset.stage = columnFor(stage)?.key ?? 'saved';
  return item;
}

export function fitChip(fit) {
  const labels = {strong: 'Strong', fair: 'Fair', weak: 'Weak', no: 'No'};
  if (!Object.hasOwn(labels, fit?.verdict)) return null;
  return chip([labels[fit.verdict], fit.verdict !== 'no' && fit.total > 0 && `${fit.matched}/${fit.total}`].filter(Boolean).join(' '),
    fit.verdict === 'strong' ? 'success' : fit.verdict === 'no' ? 'danger' : 'neutral');
}

// Dates here are calendar days parsed as UTC midnight, so the weekday is read in UTC whatever the viewer's zone.
const weekdayName = new Intl.DateTimeFormat('en-IN', {weekday: 'short', timeZone: 'UTC'});
export function formatDate(date, today, {weekday = false} = {}) {
  const text = shortDate(date, today);
  return text && weekday ? `${weekdayName.format(new Date(date))} ${text}` : text;
}

export function dueChip(job, today) {
  const state = dueState(job, today);
  if (!state) return null;
  return chip(state === 'upcoming' ? formatDate(job.nextActionDate, today, {weekday: true}) : dueLabel(job, today),
    state === 'overdue' ? 'danger' : state === 'today' ? 'warning' : 'neutral');
}

export function sectionHeader(title, total) {
  const head = node('header', undefined, 'section-head');
  head.append(node('h2', title));
  if (total !== undefined) head.append(node('span', count(total), 'section-count'));
  return head;
}

export function jobRow(job, {layout = 'row', status = [], actions = [], facts = [], meta = '', badge = null, fit = null, openRole, logo, busy = false}) {
  const item = node('li', undefined, `job-row job-${layout}`);
  item.dataset.id = job.id;
  if (busy) item.setAttribute('aria-busy', 'true');
  const names = node('div', undefined, 'job-identity');
  const company = node('span', [job.company, meta].filter(Boolean).join(' · '), 'job-company');
  if (badge) company.append(badge);
  const title = button(job.role, 'card-title', () => openRole(job.id));
  title.setAttribute('aria-label', displayText(`${job.role} at ${job.company}`));
  title.title = displayText(job.role);
  company.title = displayText(job.company);
  names.append(company, title);
  if (facts.length) {
    const line = node('p', undefined, 'job-facts');
    facts.forEach((fact, index) => {
      if (index) line.append(' · ');
      line.append(fact instanceof Node ? fact : displayText(fact));
    });
    names.append(line);
  }
  item.append(logo, names);
  if (status.length) {
    const middle = node('div', undefined, 'job-status');
    middle.append(...status.filter(Boolean));
    item.append(middle);
  }
  if (fit || actions.length) {
    const controls = node('div', undefined, 'job-actions');
    if (fit) controls.append(fit);
    controls.append(...actions);
    item.append(controls);
  }
  if (busy) item.querySelectorAll('button').forEach(control => { control.disabled = true; });
  item.addEventListener('click', event => {
    if (busy || event.target.closest('button, a, summary, details, input')) return;
    title.focus({preventScroll: true});
    openRole(job.id);
  });
  return item;
}

export function field(label, name, type = 'text', options = {}) {
  const control = node(type === 'textarea' ? 'textarea' : type === 'select' ? 'select' : 'input');
  if (control.tagName === 'INPUT') control.type = type;
  control.name = name;
  Object.assign(control, options);
  const wrap = node('label', undefined, 'field');
  wrap.append(node('span', label), control);
  return wrap;
}

export function skeleton(root, lane = false) {
  root.setAttribute('aria-busy', 'true');
  root.replaceChildren(...Array.from({length: lane ? 6 : 4}, () => node('div', undefined, lane ? 'skeleton-lane' : 'skeleton-row')));
}

export const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* Preference is simply not remembered. */ } }
};

export function focusableIn(root) {
  return [...root.querySelectorAll('button, a[href], input, select, textarea, summary, [tabindex]')]
    .filter(element => element.tabIndex >= 0 && !element.disabled && !element.closest('[inert]') && element.getClientRects().length);
}

export function trapTab(event, root) {
  if (event.key !== 'Tab') return;
  const controls = focusableIn(root);
  const first = controls[0], last = controls.at(-1), active = document.activeElement;
  if (!first) { event.preventDefault(); return; }
  if (event.shiftKey && (active === first || !controls.includes(active))) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && (active === last || !controls.includes(active))) { event.preventDefault(); first.focus(); }
}

export function initPopover(popover) {
  document.addEventListener('click', event => { if (!popover.contains(event.target)) popover.open = false; });
  popover.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !popover.open) return;
    event.preventDefault();
    event.stopPropagation();
    popover.open = false;
    popover.querySelector('summary').focus();
  });
}

export function initShell() {
  const root = document.documentElement;
  const sidebar = $('sidebar'), toggle = $('sidebar-toggle'), menu = $('open-sidebar');
  const mobile = matchMedia('(max-width: 899px)');
  const themeButton = $('theme-switch');
  const themes = ['system', 'light', 'dark'];
  const themeIcons = {system: 'system', light: 'sun', dark: 'moon'};
  function setTheme(value) {
    const theme = themes.includes(value) ? value : 'system';
    const label = theme[0].toUpperCase() + theme.slice(1);
    root.dataset.theme = theme;
    themeButton.querySelector('.sidebar-icon').innerHTML = icon(themeIcons[theme]);
    themeButton.querySelector('.sidebar-theme').textContent = label;
    themeButton.title = `Theme: ${label}. Change theme`;
    themeButton.setAttribute('aria-label', themeButton.title);
  }
  setTheme(store.get('workspace.theme'));
  themeButton.addEventListener('click', () => {
    const next = themes[(themes.indexOf(root.dataset.theme) + 1) % themes.length];
    setTheme(next);
    store.set('workspace.theme', next);
  });

  function setCollapsed(collapsed) {
    root.toggleAttribute('data-sidebar-collapsed', collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
    toggle.setAttribute('aria-label', toggle.title);
  }
  setCollapsed(store.get('workspace.sidebarCollapsed') === 'true');
  toggle.addEventListener('click', () => {
    const collapsed = !root.hasAttribute('data-sidebar-collapsed');
    setCollapsed(collapsed);
    store.set('workspace.sidebarCollapsed', String(collapsed));
  });

  function setDrawer(open) {
    if ((sidebar.dataset.open === 'true') === open) return;
    sidebar.dataset.open = String(open);
    menu.setAttribute('aria-expanded', String(open));
    $('sidebar-backdrop').hidden = !open;
    $('main').inert = open;
    $('mobile-bar').inert = open;
    if (open) {
      sidebar.setAttribute('role', 'dialog');
      sidebar.setAttribute('aria-modal', 'true');
      sidebar.setAttribute('aria-label', 'Workspace menu');
      $('close-sidebar').focus();
    } else {
      sidebar.removeAttribute('role');
      sidebar.removeAttribute('aria-modal');
      sidebar.removeAttribute('aria-label');
      if (mobile.matches) menu.focus();
    }
  }
  menu.addEventListener('click', () => setDrawer(true));
  $('close-sidebar').addEventListener('click', () => setDrawer(false));
  $('sidebar-backdrop').addEventListener('click', () => setDrawer(false));
  mobile.addEventListener('change', () => setDrawer(false));
  sidebar.addEventListener('keydown', event => {
    if (sidebar.dataset.open !== 'true') return;
    if (event.key === 'Escape') { event.preventDefault(); setDrawer(false); }
    else trapTab(event, sidebar);
  });
  sidebar.addEventListener('click', event => {
    if (event.target.closest('a[href], [data-close-drawer]')) setDrawer(false);
  });
}
