import { displayAction, displayChannel, isApplication, share } from '../board.mjs';
import { doneAction } from '../log.mjs';
import { shiftDay } from '../today.mjs';
import { sourceYield } from '../stats.mjs';
import { $, button, chip, count, dueChip, emptyState, field, formatDate, jobRow, node, sectionHeader } from '../ui.js';

function later(job, ctx) {
  const menu = node('details', undefined, 'popover later-popover');
  const summary = node('summary', 'Later', 'quiet');
  const panel = node('div', undefined, 'popover-panel');
  const run = day => {
    menu.open = false;
    ctx.move(job, {nextActionDate: day}, `Moved to ${formatDate(day, ctx.today())}.`, {undo: true});
  };
  for (const [label, days] of [['Tomorrow', 1], ['In 3 days', 3], ['Next week', 7]]) {
    panel.append(button(label, 'quiet', () => run(shiftDay(ctx.today(), days))));
  }
  const date = field('Pick a date', 'later', 'date', {min: shiftDay(ctx.today(), 1)});
  date.querySelector('input').addEventListener('change', event => {
    if (event.target.validity.valid && event.target.value) run(event.target.value);
  });
  panel.append(date);
  menu.append(summary, panel);
  if (ctx.movingIds.has(job.id)) menu.inert = true;
  return menu;
}

function group(ctx, title, items, key) {
  const section = node('section', undefined, 'today-group');
  const list = node('ul', undefined, 'job-list');
  list.dataset.group = key;
  section.append(sectionHeader(title, items.length), list);
  const limited = key === 'upcoming' && !ctx.state.showUpcoming && items.length > 6;
  for (const item of limited ? items.slice(0, 6) : items) {
    const job = item.job ?? item;
    const quiet = key === 'quiet';
    const main = button(quiet ? 'Followed up' : 'Done', 'secondary', () => ctx.openRole(job.id, quiet ? {preset: 'follow'} : doneAction(job)));
    main.dataset.action = quiet ? 'follow' : 'done';
    if (!quiet) main.title = 'Done (D)';
    const end = quiet ? button('Close', 'quiet', () => ctx.openRole(job.id, {preset: 'closed', outcome: 'No response'})) : later(job, ctx);
    const status = quiet ? [node('span', `No reply in ${count(item.days)} days`, 'muted')]
      : [node('span', displayAction(job.nextAction) || job.nextAction), dueChip(job, ctx.today())];
    list.append(jobRow(job, {
      ...ctx.rowOptions(job), meta: job.stage === 'Not applied' ? 'Saved' : job.stage, status, actions: [main, end]
    }));
  }
  if (limited) section.append(button(`Show all ${count(items.length)}`, 'secondary', () => {
    ctx.state.showUpcoming = true;
    ctx.render();
    $('today').querySelector('[data-group="upcoming"] .job-row:nth-child(7) .card-title')?.focus();
  }));
  return section;
}

export function render(ctx) {
  const root = $('today');
  const {groups, stats, need, boardJobs} = ctx;
  root.replaceChildren();
  if (!boardJobs.length) {
    root.append(ctx.noRoles('No roles yet.'));
    return;
  }
  if (!need) {
    root.append(emptyState('Nothing needs you today.'));
  }
  for (const [key, title] of [['overdue', 'Overdue'], ['today', 'Today'], ['quiet', 'Gone quiet'], ['upcoming', 'Next 7 days']]) {
    if (groups[key].length) root.append(group(ctx, title, groups[key], key));
  }
  const summary = node('section', undefined, 'today-stats');
  const rate = share(stats.heardBack, stats.sent);
  const line = `${count(stats.sent)} applied · ${count(stats.heardBack)} heard back${rate ? ` (${rate})` : ''} · ${count(stats.interviews)} reached interview · ${count(stats.offers)} offer · ${count(boardJobs.length - ctx.openJobs.length)} closed`;
  summary.append(sectionHeader('How it is going'), node('p', line));
  const sources = sourceYield(boardJobs.filter(isApplication)
    .map(job => ({...job, channel: displayChannel(job.channel)})).filter(job => job.channel));
  if (sources.length) {
    const table = node('table', undefined, 'source-yield');
    table.setAttribute('aria-label', 'Replies by source');
    const head = table.createTHead().insertRow();
    for (const label of ['Source', 'Applied', 'Heard back']) {
      const cell = node('th', label);
      cell.scope = 'col';
      head.append(cell);
    }
    const body = table.createTBody();
    for (const source of sources) {
      const row = body.insertRow();
      row.insertCell().append(node('span', source.channel));
      row.insertCell().textContent = count(source.sent);
      row.insertCell().textContent = count(source.heardBack);
    }
    summary.append(table);
  }
  root.append(summary);
}
