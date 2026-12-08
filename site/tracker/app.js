import { calendarDate, isActionable, isClosed, setCalendarZone, viewOf } from './board.mjs';
import profile from './screening-profile.json' with {type: 'json'};
import { undoPatch } from './log.mjs';
import { funnelStats } from './stats.mjs';
import { todayGroups } from './today.mjs';
import { $, button, count, emptyState, formatDate, initPopover, logoNode, skeleton, store, toast, trapTab } from './ui.js';
import { createRoleDialog } from './role.js';
import { createFind } from './find.js';
import { createJobForm } from './job-form.js';
import { createAiAssist } from './ai-assist.js';
import * as board from './views/board.js';
import * as research from './views/research.js';
import * as todayView from './views/today.js';

const views = {today: todayView, board, research};
const redirects = {dashboard: 'today', calendar: 'today', applications: 'board', 'applications/table': 'board', archive: 'board'};
setCalendarZone(profile.locale?.timeZone);
const today = () => calendarDate(new Date().toISOString());
const day = () => currentDay;
let currentDay = today();
function hiddenColumns() {
  try {
    const keys = JSON.parse(store.get('tracker.hiddenColumns'));
    return Array.isArray(keys) ? [...new Set(keys.map(key => key === 'rejected' ? 'closed' : key))] : [];
  } catch { return []; }
}
const state = {
  view: 'today', jobs: [], researchJobs: null, researchState: 'idle', researchTotal: null, loaded: false,
  activeColumn: 'saved', columnLimits: new Map(), hiddenColumns: hiddenColumns(), listLimit: 100, showUpcoming: false
};
const cache = new Map(), pendingMoves = new Map(), movingIds = new Set();
let logos, loadError, route, routeReady = false, focusOnLoad = true, researchLoad, pipelineLoad, mutation = 0;
const touched = new Map();
const logo = (company, large) => logoNode(company, logos, large);
const ctx = {
  api, findJob, replace, move, toggleStar, today: day, dateLabel: value => formatDate(value, day()), logo,
  render, openRole, closeRoute, state, movingIds, loadResearch, attachToast, detachToast,
  rowOptions: job => ({openRole, logo: logo(job.company), busy: movingIds.has(job.id)}),
  noRoles: text => emptyState(text, button('Add job', 'secondary', () => openRole()), button('Go to Research', 'quiet', () => navigate('research')))
};
const role = createRoleDialog(ctx);
const find = createFind(ctx);
const add = createAddDialog();
const main = $('main');

async function api(query = '', command) {
  let response;
  try {
    response = await fetch('/api/tracker' + query, {
      method: command ? 'POST' : 'GET',
      headers: {'X-Tracker-Client': 'browser', ...(command && {'Content-Type': 'application/json'})},
      ...(command && {body: JSON.stringify(command)})
    });
  } catch {
    throw new Error('Connection lost. Retry the same action to check whether it saved.');
  }
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('Your session may have expired. Reload this page to sign in again.');
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || 'Request failed.'), {status: response.status});
  return data;
}

function findJob(id) { return cache.get(id) ?? null; }

function remember(incoming) {
  const existing = findJob(incoming.id);
  if (existing?.version > incoming.version) return existing;
  const useFull = existing?.version === incoming.version && !existing.slim && incoming.slim;
  const current = useFull ? existing : incoming;
  const timeline = current.timeline;
  const last = timeline?.at(-1);
  const job = Array.isArray(timeline) ? {...current, slim: false, timelineCount: timeline.length,
    timelineLast: last ? {date: last.date, kind: last.kind, title: last.title} : null} : current;
  // The queue labels come from the list projection, even when the role was opened first.
  const metadata = incoming.slim ? incoming : existing;
  if (metadata?.queue === job.queue) {
    for (const key of ['duplicateOf', 'exclusionReason']) {
      if (metadata?.[key]) job[key] = metadata[key];
    }
  }
  cache.set(job.id, job);
  return job;
}

function replace(incoming, {fromRead = false} = {}) {
  const before = findJob(incoming.id);
  const job = remember(incoming);
  const inResearch = viewOf(job) === 'research';
  const wasInInbox = before && viewOf(before) === 'research' && research.inInbox(before);
  const isInInbox = inResearch && research.inInbox(job);
  if (!state.researchJobs && state.researchTotal !== null && (before || !fromRead)) {
    state.researchTotal += Number(isInInbox) - Number(!!wasInInbox);
  }
  state.jobs = state.jobs.filter(item => item.id !== job.id);
  if (state.researchJobs) state.researchJobs = state.researchJobs.filter(item => item.id !== job.id);
  if (!inResearch) state.jobs.push(job);
  else state.researchJobs?.push(job);
  if (!fromRead) touched.set(job.id, ++mutation);
  return job;
}

function applyList(incoming, scope, started) {
  const map = new Map(incoming.map(row => [row.id, remember(row)]));
  for (const [id, sequence] of touched) if (sequence > started && findJob(id)) map.set(id, findJob(id));
  return [...map.values()].filter(job => (viewOf(job) === 'research') === (scope === 'research'));
}

function root() { return $(state.view); }
function visibleRows(within = root()) {
  return [...within.querySelectorAll('.job-row')].filter(item => item.getClientRects().length);
}
function captureFocus() {
  const element = document.activeElement;
  return focusOf(element);
}
function focusOf(element) {
  const item = element?.closest('.job-row');
  if (!item) return {element};
  const list = item.parentElement;
  return {
    element, id: item.dataset.id, action: element.dataset.action,
    group: list.dataset.group, index: [...list.children].indexOf(item),
    overall: visibleRows().indexOf(item)
  };
}
function focusRow(item, action, preventScroll = true) {
  const target = (action && [...item.querySelectorAll('[data-action]')].find(control => control.dataset.action === action && !control.disabled)) || item.querySelector('.card-title:not(:disabled)');
  target?.focus({preventScroll});
}
function restoreFocus(origin, {preferId} = {}) {
  if (document.querySelector('dialog[open]')) return;
  const rows = visibleRows();
  const exact = rows.find(item => item.dataset.id === (preferId ?? origin?.id));
  if (exact && (preferId || exact.parentElement.dataset.group === origin?.group)) {
    focusRow(exact, origin?.action);
    return;
  }
  if (!preferId && origin?.element?.isConnected && origin.element !== document.body && origin.element.getClientRects().length) {
    origin.element.focus({preventScroll: true});
    return;
  }
  const group = rows.filter(item => item.parentElement.dataset.group === origin?.group);
  const replacement = origin?.id && (group[Math.min(origin.index, group.length - 1)] ??
    rows.filter(item => item.dataset.id !== origin.id)[origin.overall] ?? rows.filter(item => item.dataset.id !== origin.id).at(-1));
  if (replacement) focusRow(replacement, origin.action);
  else if (rows.length) focusRow(rows[0]);
  else (root().querySelector('.empty-state') ?? $('screen-summary')).focus({preventScroll: true});
}

function render({preserve = true} = {}) {
  const focus = preserve ? captureFocus() : null;
  currentDay = today();
  ctx.boardJobs = state.jobs.filter(job => viewOf(job) === 'board');
  ctx.openJobs = ctx.boardJobs.filter(job => !isClosed(job));
  ctx.stats = funnelStats(ctx.boardJobs);
  ctx.groups = todayGroups(ctx.boardJobs, ctx.today());
  ctx.need = ctx.groups.overdue.length + ctx.groups.today.length + ctx.groups.quiet.length;
  ctx.researchCount = state.researchJobs ? state.researchJobs.filter(research.inInbox).length : state.researchTotal;
  $('count-today').textContent = state.loaded ? count(ctx.need) : '';
  $('count-board').textContent = state.loaded ? count(ctx.openJobs.length) : '';
  $('count-research').textContent = ctx.researchCount === null ? '' : count(ctx.researchCount);
  const waiting = ctx.openJobs.filter(job => job.stage === 'Applied' && !job.lastContactAt).length;
  const next = !ctx.need && ctx.openJobs.filter(job => job.nextActionDate > day() && isActionable(job.nextAction))
    .sort((a, b) => a.nextActionDate.localeCompare(b.nextActionDate))[0];
  const offers = ctx.openJobs.filter(job => job.stage === 'Offer').length;
  const lines = {
    today: `${count(ctx.need)} need you.${next ? ` Next: ${formatDate(next.nextActionDate, day(), {weekday: true})}, ${next.company}.` : ''}`,
    board: `${count(ctx.openJobs.length)} open. ${count(waiting)} waiting to hear back. ${count(offers)} ${offers === 1 ? 'offer' : 'offers'}.`,
    research: research.summary(ctx)
  };
  $('screen-summary').textContent = state.loaded ? lines[state.view] : loadError ? 'Your job tracker is unavailable.' : 'Loading your job search.';
  for (const section of document.querySelectorAll('[data-view-root]')) section.hidden = section !== root();
  if (state.loaded || state.view === 'research') {
    root().removeAttribute('aria-busy');
    views[state.view].render(ctx);
  } else if (loadError) {
    root().removeAttribute('aria-busy');
    root().replaceChildren(emptyState('The tracker could not be reached.', button('Try again', 'secondary', refresh)));
  } else skeleton(root(), state.view === 'board');
  find.paint();
  if (focus?.id && !movingIds.has(focus.id)) restoreFocus(focus);
  if (focusOnLoad && (state.loaded || loadError) && (state.view !== 'research' || state.researchJobs || state.researchState === 'error')) {
    focusOnLoad = false;
    if (!route?.id && !route?.add && !$('find-dialog').open) $('screen-summary').focus({preventScroll: true});
  }
}

function routeFromLocation() {
  const [path, search] = location.hash.slice(1).split('?', 2);
  const raw = path.replace(/^\//, '');
  const view = Object.hasOwn(views, raw) ? raw : (Object.hasOwn(redirects, raw) ? redirects[raw] : 'today');
  const params = new URLSearchParams(search);
  const id = params.get('role') || null;
  return {view, id, add: !id && (params.get('add') === '1' || params.get('new') === '1'), log: id && params.get('log')};
}
function hashFor({view, id, add, log}) {
  const params = new URLSearchParams();
  if (id) params.set('role', id);
  if (id && log) params.set('log', log);
  if (add) params.set('add', '1');
  return `#/${view}${params.size ? '?' + params : ''}`;
}
function navigate(view) { location.hash = hashFor({view}); }

function syncRoute() {
  const next = routeFromLocation();
  if (route && hashFor(route) === hashFor(next)) {
    if (location.hash !== hashFor(next)) history.replaceState(history.state, '', hashFor(next));
    return;
  }
  const active = $('role-dialog').open ? role : add.active() ? add : null;
  if (active && !active.close(true)) {
    history.pushState(null, '', hashFor(route));
    return;
  }
  const changed = !routeReady || state.view !== next.view;
  route = next;
  routeReady = true;
  if (location.hash !== hashFor(next)) history.replaceState(history.state, '', hashFor(next));
  if (changed) {
    if (state.view === 'research') research.leave();
    state.view = next.view;
    if (state.view === 'research') research.enter();
    focusOnLoad = true;
    for (const anchor of document.querySelectorAll('[data-tracker-view]')) {
      if (anchor.dataset.trackerView === next.view) anchor.setAttribute('aria-current', 'page');
      else anchor.removeAttribute('aria-current');
    }
    document.title = `${next.view[0].toUpperCase() + next.view.slice(1)} · Job Hunt Kit`;
    render({preserve: false});
    window.scrollTo(0, 0);
    if (next.view === 'research') void loadResearch();
  }
  if (next.id) role.open(next.id, {...history.state?.trackerLog, preset: next.log}, captureFocus());
  else if (next.add) add.open(captureFocus());
  else if (!changed) {
    render({preserve: false});
    restoreFocus(active?.trigger());
  }
}

function openRole(id, options, opener = captureFocus()) {
  const next = {view: state.view, id, add: !id, log: options?.preset};
  if ($('role-dialog').open || add.active()) return;
  history.pushState({trackerModal: true, trackerLog: options}, '', hashFor(next));
  route = next;
  if (id) role.open(id, options, opener);
  else add.open(opener);
}

function closeRoute(opener) {
  route = {view: state.view};
  if (history.state?.trackerModal) history.back();
  else history.replaceState(null, '', hashFor(route));
  render({preserve: false});
  restoreFocus(opener);
}

function attachToast(dialog) { dialog.append($('toast-stack')); }
function detachToast() { main.append($('toast-stack')); }

// A request ID belongs to the exact version and patch. A retry may discover a prior successful write.
async function move(job, patch, success, options = {}) {
  if (movingIds.has(job.id)) return false;
  const origin = options.origin ?? captureFocus();
  const body = {action: 'update', id: job.id, version: job.version, patch, ...(options.undoOf && {undoOf: options.undoOf}), ...(options.holdManifest && {holdManifest: options.holdManifest})};
  const signature = JSON.stringify(body);
  if (!pendingMoves.has(signature)) pendingMoves.set(signature, {...body, requestId: crypto.randomUUID()});
  const command = pendingMoves.get(signature);
  movingIds.add(job.id);
  render({preserve: false});
  if (role.id() === job.id) role.sync(findJob(job.id));
  let saved = false;
  try {
    const result = await api('', command);
    pendingMoves.delete(signature);
    const fresh = replace(result.job);
    saved = true;
    role.sync(fresh);
    if (options.inDialog && role.id() === job.id) role.refreshHistory();
    const reversed = options.undo ? undoPatch(job, result.job) : null;
    const undo = reversed && Object.keys(reversed).length ? () => move(result.job, reversed, `Undid the change to ${job.company}.`, {
      undoOf: command.requestId, origin, restoreId: job.id
    }) : null;
    toast(success, false, undo, undo ? 'Undo' : 'Retry');
    options.onSaved?.(fresh);
    return true;
  } catch (error) {
    let message = error.message;
    const conflict = error.status === 409 || error.status === 404;
    if (conflict) {
      pendingMoves.delete(signature);
      try {
        const detail = await api('?id=' + encodeURIComponent(job.id));
        const fresh = replace(detail.job, {fromRead: true});
        role.sync(fresh, detail);
        message = `${job.company} changed elsewhere. It has been refreshed; check it and try again.`;
      } catch (refreshError) {
        if (refreshError.status === 404) {
          state.jobs = state.jobs.filter(item => item.id !== job.id);
          if (state.researchJobs) state.researchJobs = state.researchJobs.filter(item => item.id !== job.id);
          cache.delete(job.id);
          message = `${job.company} is no longer in the tracker.`;
        }
      }
    }
    const retry = !conflict ? () => {
      if (movingIds.has(job.id) || options.beforeRetry?.() === false) return;
      return move(job, patch, success, {...options, origin});
    } : null;
    options.onError?.(message, conflict);
    if (!options.onError || retry) toast(message, true, retry);
    return false;
  } finally {
    movingIds.delete(job.id);
    options.onSettled?.();
    if (role.id() === job.id) role.sync(findJob(job.id));
    const stillHere = origin.id && (document.activeElement === document.body || !document.activeElement.isConnected);
    const target = saved && options.restoreId;
    render({preserve: !stillHere && !target});
    if (stillHere || target) restoreFocus(origin, {preferId: target || undefined});
  }
}

function toggleStar(job, inDialog = false) {
  const focused = document.activeElement === $('detail-star');
  return move(job, {starred: !job.starred}, `${job.company} ${job.starred ? 'unstarred' : 'starred'}.`, {
    inDialog, onSettled: () => { if (inDialog && focused && role.id() === job.id) $('detail-star').focus(); }
  });
}

async function loadLogos() {
  if (logos) return;
  try {
    const response = await fetch('/tracker/logos/manifest.json');
    logos = response.ok ? (await response.json()).logos ?? {} : {};
  } catch { logos = {}; }
}

function refresh() {
  if (pipelineLoad) return pipelineLoad;
  $('refresh').disabled = true;
  const started = mutation;
  pipelineLoad = (async () => {
    try {
      const [data] = await Promise.all([api('?view=pipeline'), loadLogos()]);
      state.jobs = applyList(data.jobs, 'pipeline', started);
      const queues = data.research?.queues;
      state.researchTotal = queues
        ? Object.entries(queues).filter(([queue]) => research.inInbox({queue})).reduce((total, [, n]) => total + n, 0)
        : data.research?.total ?? 0;
      state.loaded = true;
      loadError = false;
      $('add-job').disabled = $('export').disabled = false;
      if (state.view === 'research' || state.researchJobs) void loadResearch(true);
    } catch (error) {
      loadError = true;
      toast(error.message, true, refresh);
    } finally {
      $('refresh').disabled = false;
      pipelineLoad = null;
      render();
    }
  })();
  return pipelineLoad;
}

function loadResearch(force = false) {
  if (researchLoad || !state.loaded || (state.researchJobs && !force)) return researchLoad;
  const started = mutation;
  state.researchState = 'loading';
  render();
  researchLoad = (async () => {
    try {
      const data = await api('?view=research');
      state.researchJobs = applyList(data.jobs, 'research', started);
      state.researchState = 'loaded';
    } catch (error) {
      state.researchState = state.researchJobs ? 'loaded' : 'error';
      if (state.researchJobs) toast('Research could not be loaded.', true, () => loadResearch(true));
    } finally {
      researchLoad = null;
      render();
    }
  })();
  return researchLoad;
}

function createAddDialog() {
  const dialog = $('add-dialog');
  const paste = createAiAssist(ctx);
  let editing, opener, closingTrigger, busy, pending;
  function finish(fromRoute = false, created) {
    closingTrigger = opener;
    dialog.close();
    detachToast();
    $('add-fields').replaceChildren();
    editing = pending = null;
    if (!fromRoute && created) {
      const next = {view: state.view, id: created.id};
      history.replaceState(history.state, '', hashFor(next));
      route = next;
      role.open(created.id, null, opener);
    } else if (!fromRoute) closeRoute(opener);
  }
  function close(fromRoute = false) {
    if (busy || (editing?.dirty() && !confirm('Discard the unsaved role?'))) return false;
    finish(fromRoute);
    return true;
  }
  async function save(values) {
    if (busy || !editing) return;
    const signature = JSON.stringify(values);
    if (pending?.signature !== signature) pending = {signature, command: {action: 'create', requestId: crypto.randomUUID(), job: values}};
    const item = editing;
    busy = item.form.inert = true;
    item.setError('');
    try {
      const {job} = await api('', pending.command);
      const fresh = replace(job);
      finish(false, fresh);
      toast(`Saved ${job.company} to Board.`);
    } catch (error) {
      item.setError(error.message);
      toast(error.message, true, () => save(values));
    } finally { busy = item.form.inert = false; }
  }
  $('close-add').addEventListener('click', () => close());
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('keydown', event => {
    trapTab(event, dialog);
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); editing.form.requestSubmit(); }
  });
  return {
    close, active: () => !!editing, trigger: () => closingTrigger,
    async open(origin) {
      opener = origin;
      const draft = createJobForm(null, {onSave: save, onCancel: () => close()});
      editing = draft;
      $('add-fields').append(draft.form);
      await paste(draft.form);
      if (editing !== draft) return;
      dialog.showModal();
      dialog.scrollTop = 0;
      attachToast(dialog);
      const {paste: posting, company} = draft.form.elements;
      (posting ?? company).focus();
    }
  };
}

async function exportCsv() {
  $('export').disabled = true;
  try {
    const response = await fetch('/api/tracker?format=csv', {headers: {'X-Tracker-Client': 'browser'}});
    if (!response.ok || !response.headers.get('content-type')?.includes('text/csv')) throw new Error('Export failed. Check your connection and session.');
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `job-tracker-${today()}.csv`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('Export downloaded.');
  } catch (error) { toast(error.message, true, exportCsv); }
  finally { $('export').disabled = false; }
}

window.addEventListener('hashchange', syncRoute);
window.addEventListener('pagehide', () => { if (state.view === 'research') research.leave(); });
window.addEventListener('popstate', syncRoute);
$('add-job').addEventListener('click', () => openRole());
$('find-job').addEventListener('click', () => find.open());
$('refresh').addEventListener('click', () => { $('more-menu').open = false; void refresh(); });
$('export').addEventListener('click', () => { $('more-menu').open = false; void exportCsv(); });
document.querySelector('.skip').addEventListener('click', event => { event.preventDefault(); main.focus(); });
const theme = $('tracker-theme');
theme.value = store.get('workspace.theme') || 'system';
theme.addEventListener('change', () => {
  document.documentElement.dataset.theme = theme.value;
  store.set('workspace.theme', theme.value);
});
for (const id of ['more-menu', 'role-more']) initPopover($(id));
document.addEventListener('click', event => {
  for (const popup of document.querySelectorAll('.lane-menu[open], .later-popover[open]')) if (!popup.contains(event.target)) popup.open = false;
});
document.addEventListener('keydown', event => {
  if (document.querySelector('dialog[open]') || event.defaultPrevented) return;
  const popup = event.target.closest('.popover[open]');
  if (event.key === 'Escape' && popup) {
    popup.open = false;
    popup.querySelector('summary').focus();
    return;
  }
  const modified = event.ctrlKey || event.metaKey;
  if (modified && event.key.toLowerCase() === 'k') {
    event.preventDefault(); find.open(); return;
  }
  if (modified || event.altKey || event.target.closest('input, textarea, select, [contenteditable]')) return;
  const key = event.key.toLowerCase();
  const view = {'1': 'today', '2': 'board', '3': 'research'}[key];
  if (view) { event.preventDefault(); navigate(view); return; }
  if (key === '/') { event.preventDefault(); find.open(); return; }
  if (key === 'n' && !$('add-job').disabled) { event.preventDefault(); openRole(); return; }
  if (!['today', 'research'].includes(state.view) || popup) return;
  const rows = visibleRows();
  const row = event.target.closest('.job-row');
  const index = rows.indexOf(row);
  if (['j', 'k', 'arrowdown', 'arrowup'].includes(key) && rows.length) {
    event.preventDefault();
    const offset = ['j', 'arrowdown'].includes(key) ? 1 : -1;
    focusRow(rows[index < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, index + offset))], null, false);
  } else {
    const action = state.view === 'today' ? {d: 'done'}[key] : {s: 'save', x: 'dismiss'}[key];
    const target = row ?? (action === 'done' ? rows[0] : null);
    const control = action && target?.querySelector(`[data-action="${action}"]`);
    if (control && !control.disabled) {
      event.preventDefault();
      if (!row) control.focus({preventScroll: true});
      control.click();
    }
  }
});
board.init(ctx);
research.init(ctx);
syncRoute();
void refresh();
