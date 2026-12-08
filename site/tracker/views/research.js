import { byUpdated, displayChannel, displayFact, displayPlace, calendarDate, viewOf } from '../board.mjs';
import { applyRouteLabel, evidenceApplyRoute } from '../apply-route.mjs';
import { assessFit, fitSummary } from '../fit.mjs';
import profile from '../screening-profile.json' with {type: 'json'};
import { $, button, chip, count, emptyState, fitChip, formatDate, jobRow, node, skeleton, store } from '../ui.js';

const step = 100;
const rank = {strong: 4, fair: 3, weak: 2, unknown: 1, no: 0};
const lastVisitKey = 'tracker.researchLastVisit';
let previousVisit = 0;
const isNew = job => previousVisit > 0 && Date.parse(job.createdAt) > previousVisit;

export function inInbox(job) {
  return !['Excluded', 'Possible duplicate'].includes(job.queue);
}

export function jobFit(job, day) {
  return job.fit ?? (!job.slim ? fitSummary(assessFit(job, profile, day)) : null);
}

function entriesFor(ctx, show) {
  const entries = ctx.state.researchJobs ?? [];
  if (show === 'dismissed') return ctx.state.jobs.filter(job => viewOf(job) === 'dismissed');
  if (show === 'excluded') return entries.filter(job => job.queue === 'Excluded');
  if (show === 'duplicate') return entries.filter(job => job.queue === 'Possible duplicate');
  return entries.filter(job => inInbox(job) && (show !== 'new' || isNew(job)));
}

export function summary(ctx) {
  const show = $('research-show').value;
  const total = entriesFor(ctx, show).length;
  if (show === 'duplicate') return `${count(total)} possible ${total === 1 ? 'duplicate' : 'duplicates'}.`;
  if (show === 'excluded') return `${count(total)} excluded.`;
  if (show === 'dismissed') return `${count(total)} dismissed.`;
  const recent = entriesFor(ctx, 'new').length;
  if (show === 'new') return `${count(recent)} new since your last visit.`;
  return `${count(ctx.researchCount ?? 0)} to triage${recent ? `, ${count(recent)} new since your last visit` : ''}.`;
}

export function enter() {
  previousVisit = Number(store.get(lastVisitKey)) || 0;
}
export function leave() {
  store.set(lastVisitKey, String(Date.now()));
}

export function init(ctx) {
  const refresh = () => { ctx.state.listLimit = step; ctx.render(); };
  for (const id of ['research-show', 'research-source', 'research-fit', 'research-sort']) $(id).addEventListener('change', refresh);
  $('research-query').addEventListener('input', refresh);
  const filters = $('research-filters');
  const mobile = matchMedia('(max-width: 660px)');
  const sync = () => { filters.open = !mobile.matches; };
  mobile.addEventListener('change', sync);
  sync();
}

function row(job, fit, ctx, show) {
  const route = job.applyRoute ?? evidenceApplyRoute(job.sourceEvidence);
  const found = formatDate(calendarDate(job.checkedAt || job.createdAt), ctx.today());
  const fail = fit?.verdict === 'no' && fit.firstFail;
  const excluded = show === 'excluded' && displayFact(job.exclusionReason);
  const duplicate = show === 'duplicate' && job.duplicateOf;
  const match = duplicate && ctx.findJob(duplicate);
  const facts = [
    fail && node('span', fail, 'fact-fail'), displayPlace(job.location), displayFact(job.experience),
    displayChannel(job.channel), found && `Found ${found}`, route !== 'unknown' && applyRouteLabel(route),
    excluded !== fail && excluded, duplicate && `Possible duplicate of ${match ? `${match.company}, ${match.role}` : duplicate}`
  ].filter(Boolean);
  const save = button('Save', 'secondary', () => ctx.move(job, {shortlisted: true}, `Saved ${job.company} to Board.`, {undo: true}));
  save.dataset.action = 'save';
  save.title = 'Save (S)';
  const dismiss = button('Dismiss', 'quiet', () => ctx.move(job, {archived: true}, `Dismissed ${job.company}.`, {undo: true}));
  dismiss.dataset.action = 'dismiss';
  dismiss.title = 'Dismiss (X)';
  const restore = button('Restore', 'secondary', () => {
    const patch = {archived: false, ...(job.shortlisted && {shortlisted: false})};
    ctx.move(job, patch, `Restored ${job.company} to Research.`);
  });
  return jobRow(job, {...ctx.rowOptions(job), layout: 'research', facts, badge: isNew(job) ? chip('New') : null,
    fit: fitChip(fit), actions: show === 'dismissed' ? [restore] : [save, dismiss]});
}

export function render(ctx) {
  const root = $('research-results');
  const {researchJobs, researchState, listLimit} = ctx.state;
  if (!researchJobs) {
    $('research-filters').hidden = true;
    if (researchState === 'error') root.replaceChildren(emptyState('Research could not be loaded.', button('Try again', 'secondary', () => ctx.loadResearch(true))));
    else skeleton(root);
    return;
  }
  root.removeAttribute('aria-busy');
  $('research-filters').hidden = false;
  const show = $('research-show').value;
  const list = entriesFor(ctx, show);
  const source = $('research-source');
  const current = source.value;
  const sources = [...new Set(list.map(job => job.channel).filter(displayChannel))].sort((a, b) => a.localeCompare(b));
  if (sources.join('\n') !== [...source.options].slice(1).map(option => option.value).join('\n')) {
    source.replaceChildren(new Option('All', ''), ...sources.map(value => new Option(displayChannel(value), value)));
    source.value = sources.includes(current) ? current : '';
  }
  const query = $('research-query').value.trim().toLowerCase();
  const fitFilter = $('research-fit').value;
  const sort = $('research-sort').value;
  const filtered = list.filter(job => (!source.value || job.channel === source.value) &&
    (!query || [job.company, job.role, job.location, job.experience, job.channel].join(' ').toLowerCase().includes(query)))
    .map(job => ({job, fit: jobFit(job, ctx.today())}))
    .filter(({fit}) => fitFilter === 'fair+' ? rank[fit?.verdict] >= rank.fair : !fitFilter || fit?.verdict === fitFilter)
    .sort((a, b) => sort === 'fit' ? (rank[b.fit?.verdict] ?? 1) - (rank[a.fit?.verdict] ?? 1) || byUpdated(a.job, b.job)
      : (b.job.createdAt ?? '').localeCompare(a.job.createdAt ?? '') || byUpdated(a.job, b.job));
  root.replaceChildren();
  if (!filtered.length) {
    if (!query && !source.value && !fitFilter && show !== 'inbox') {
      const messages = {new: 'No new roles since your last visit.', excluded: 'Nothing excluded.',
        duplicate: 'No possible duplicates.', dismissed: 'Nothing dismissed.'};
      root.append(emptyState(messages[show]));
    } else if (show === 'inbox' && !query && !source.value && !fitFilter) {
      const last = [...researchJobs, ...ctx.state.jobs].filter(job => job.queue === 'Discovered' && job.checkedAt)
        .map(job => calendarDate(job.checkedAt)).filter(Boolean).sort().at(-1);
      root.append(emptyState(last ? `Inbox clear. Last discovery ${formatDate(last, ctx.today())}.` : 'Inbox clear.'));
    } else root.append(emptyState('No roles match.', button('Clear filters', 'secondary', () => {
      $('research-query').value = $('research-fit').value = source.value = '';
      $('research-show').value = 'inbox';
      $('research-sort').value = 'fit';
      ctx.state.listLimit = step;
      ctx.render();
      $('research-query').focus();
    })));
    return;
  }
  const ul = node('ul', undefined, 'job-list');
  ul.dataset.group = 'research';
  for (const {job, fit} of filtered.slice(0, listLimit)) ul.append(row(job, fit, ctx, show));
  root.append(ul);
  const pagination = node('div', undefined, 'pagination');
  pagination.append(node('span', `Showing ${count(Math.min(listLimit, filtered.length))} of ${count(filtered.length)}`));
  if (listLimit < filtered.length) pagination.append(button('Show 100 more', 'secondary', () => {
    ctx.state.listLimit += step;
    ctx.render();
    root.querySelectorAll('.card-title')[listLimit]?.focus();
  }));
  root.append(pagination);
}
