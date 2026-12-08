import { byClosed, byUpdated, columnFor, columns, displayAction, displayReason, dueState, isActionable, isClosed, movePatch, visibleColumns } from '../board.mjs';
import { dropAction, primaryPreset } from '../log.mjs';
import { $, button, chip, count, dueChip, fitChip, formatDate, jobRow, node, sectionHeader, stageChip, store } from '../ui.js';
import { jobFit } from './research.js';

const pageSize = 40;
let laneResize;
const mobile = matchMedia('(max-width: 660px)');
const cardLabels = {applied: 'Mark applied', reply: 'Log reply', note: 'Add note'};
const laneOf = job => isClosed(job) ? 'closed' : columnFor(job.stage)?.key ?? 'saved';
const overdue = (job, today) => isActionable(job.nextAction) && dueState(job, today) === 'overdue';
const due = (job, today) => isActionable(job.nextAction) && ['overdue', 'today'].includes(dueState(job, today));

export function init(ctx) {
  mobile.addEventListener('change', () => { if (ctx.state.view === 'board') ctx.render(); });
}

function card(job, ctx) {
  const today = ctx.today();
  const lane = laneOf(job);
  const closed = lane === 'closed';
  const preset = primaryPreset(job);
  const update = button(cardLabels[preset], 'secondary card-action', () => ctx.openRole(job.id, {preset}));
  update.dataset.action = 'update';
  const star = button(job.starred ? '★' : '☆', 'quiet star-button', () => ctx.toggleStar(job));
  star.dataset.action = 'star';
  star.setAttribute('aria-label', `Star ${job.role} at ${job.company}`);
  star.setAttribute('aria-pressed', String(!!job.starred));
  star.title = job.starred ? 'Unstar role' : 'Star role';
  const text = value => node('span', value, 'card-status-text');
  let status = [];
  if (closed) {
    const date = formatDate(job.closedAt, today);
    const reason = displayReason(job).split('\n')[0];
    status = [text([job.archived && !['Rejected', 'Withdrawn'].includes(job.stage) ? 'Archived' : job.stage, date].filter(Boolean).join(' · ')), reason && text(reason)];
  } else if (['saved', 'preparing'].includes(lane) && !job.nextActionDate) {
    status = [fitChip(jobFit(job, today)), isActionable(job.nextAction) && text(displayAction(job.nextAction) || job.nextAction)];
  } else if (isActionable(job.nextAction)) {
    status = [dueChip(job, today), text(displayAction(job.nextAction) || job.nextAction)];
  } else if (['interviewing', 'assessment', 'waiting', 'offer'].includes(lane)) {
    status = [stageChip(job.stage)];
  } else if (job.appliedAt) {
    status = [text(`Applied ${formatDate(job.appliedAt, today)}`)];
  } else if (['saved', 'preparing'].includes(lane)) {
    status = [fitChip(jobFit(job, today))];
  }
  const item = jobRow(job, {...ctx.rowOptions(job), layout: 'card', status: status.filter(Boolean), actions: [star, update]});
  item.classList.toggle('is-closed', closed);
  item.dataset.lane = lane;
  if (!mobile.matches && matchMedia('(pointer: fine)').matches && !ctx.movingIds.has(job.id)) {
    item.draggable = true;
    item.addEventListener('dragstart', event => {
      event.dataTransfer.setData('text/plain', job.id);
      event.dataTransfer.effectAllowed = 'move';
      item.classList.add('is-dragging');
    });
    item.addEventListener('dragend', () => {
      item.classList.remove('is-dragging');
      $('board').querySelectorAll('.drop-target').forEach(target => target.classList.remove('drop-target'));
    });
  }
  return item;
}

function dropOn(section, column, ctx) {
  section.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('text/plain')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    section.classList.add('drop-target');
  });
  section.addEventListener('dragleave', event => {
    if (!section.contains(event.relatedTarget)) section.classList.remove('drop-target');
  });
  section.addEventListener('drop', event => {
    event.preventDefault();
    section.classList.remove('drop-target');
    const job = ctx.findJob(event.dataTransfer.getData('text/plain'));
    if (!job || laneOf(job) === column.key || ctx.movingIds.has(job.id)) return;
    [...$('board').querySelectorAll('.job-card')].find(card => card.dataset.id === job.id)?.querySelector('.card-title').focus({preventScroll: true});
    const stage = column.stages[0];
    const preparation = ['saved', 'preparing'];
    if (preparation.includes(laneOf(job)) && preparation.includes(column.key)) {
      ctx.move(job, movePatch(job, stage), `${job.company} moved to ${column.title}.`);
    } else {
      const options = dropAction(stage);
      if (column.key === 'interviewing') Object.assign(options, {type: 'Interview', stage: 'Interviewing'});
      ctx.openRole(job.id, options);
    }
  });
}

function columnMenu(column, visible, ctx) {
  const details = node('details', undefined, 'popover lane-menu');
  const summary = node('summary', '⋯', 'quiet');
  summary.setAttribute('aria-label', `${column.title} lane options`);
  const panel = node('div', undefined, 'popover-panel');
  const hide = button('Hide lane', 'quiet', () => {
    ctx.state.hiddenColumns.push(column.key);
    store.set('tracker.hiddenColumns', JSON.stringify(ctx.state.hiddenColumns));
    ctx.render();
    $('show-lanes')?.focus();
  });
  hide.disabled = visible === 1;
  panel.append(hide);
  details.append(summary, panel);
  return details;
}

export function render(ctx) {
  const root = $('board');
  const tabsScroll = root.querySelector('.column-tabs')?.scrollLeft ?? 0;
  const scroller = root.querySelector('.lane-scroller');
  const scrollLeft = scroller?.scrollLeft ?? 0;
  const scrollTops = new Map([...root.querySelectorAll('[data-column]')].map(lane => [lane.dataset.column, lane.querySelector('.lane-body').scrollTop]));
  laneResize?.disconnect();
  root.replaceChildren();
  root.toggleAttribute('data-at-end', true);
  if (!ctx.boardJobs.length) {
    root.append(ctx.noRoles('No roles on your board.'));
    return;
  }
  const {state} = ctx;
  const shown = visibleColumns(state.hiddenColumns);
  const order = [...shown].sort((a, b) => (a.key === 'closed') - (b.key === 'closed'));
  if (!shown.some(column => column.key === state.activeColumn)) state.activeColumn = shown[0].key;
  const groups = new Map(shown.map(column => [column.key, []]));
  for (const job of ctx.boardJobs) groups.get(laneOf(job))?.push(job);
  const tabScroller = node('div', undefined, 'column-tabs');
  const tabs = node('div', undefined, 'board-tabs');
  tabScroller.append(tabs);
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Board lanes');
  const lanes = node('div', undefined, 'lane-scroller');
  root.append(tabScroller, lanes);
  const hidden = columns.length - shown.length;
  const reveal = button(`Show hidden lanes (${hidden})`, 'secondary', () => {
    state.hiddenColumns = [];
    store.set('tracker.hiddenColumns', '[]');
    ctx.render();
    $(`tab-${state.activeColumn}`)?.focus();
    if (!mobile.matches) root.querySelector('.lane-menu summary')?.focus();
  });
  reveal.id = 'show-lanes';
  function activate(key) {
    state.activeColumn = key;
    ctx.render();
    $(`tab-${key}`).focus();
  }
  for (const column of order) {
    const tab = button(`${column.title} ${count(groups.get(column.key).length)}`, 'quiet', () => activate(column.key));
    tab.id = `tab-${column.key}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `lane-${column.key}`);
    tab.setAttribute('aria-selected', String(column.key === state.activeColumn));
    tab.tabIndex = column.key === state.activeColumn ? 0 : -1;
    tabs.append(tab);
  }
  tabs.onkeydown = event => {
    const current = order.findIndex(column => column.key === state.activeColumn);
    const next = {ArrowLeft: (current - 1 + order.length) % order.length, ArrowRight: (current + 1) % order.length, Home: 0, End: order.length - 1}[event.key];
    if (next === undefined) return;
    event.preventDefault();
    activate(order[next].key);
  };
  if (hidden && mobile.matches) tabScroller.append(reveal);
  for (const column of shown) {
    const jobs = groups.get(column.key);
    const today = ctx.today();
    jobs.sort(column.key === 'closed' ? byClosed : (a, b) => {
      const aDue = due(a, today), bDue = due(b, today);
      return Number(bDue) - Number(aDue) || (aDue && bDue ? a.nextActionDate.localeCompare(b.nextActionDate) : 0) || byUpdated(a, b);
    });
    const section = node('section', undefined, 'lane');
    section.id = `lane-${column.key}`;
    section.dataset.column = column.key;
    section.dataset.active = String(column.key === state.activeColumn);
    section.setAttribute('aria-label', column.title);
    const header = sectionHeader(column.title, jobs.length);
    const late = column.key === 'closed' ? 0 : jobs.filter(job => overdue(job, today)).length;
    if (late) header.querySelector('.section-count').before(chip(`${count(late)} overdue`, 'danger'));
    header.append(columnMenu(column, shown.length, ctx));
    const body = node('div', undefined, 'lane-body');
    const limit = state.columnLimits.get(column.key) ?? pageSize;
    if (!jobs.length) body.append(node('p', 'Nothing here', 'lane-empty'));
    const list = node('ul', undefined, 'job-list');
    list.dataset.group = column.key;
    for (const job of jobs.slice(0, limit)) list.append(card(job, ctx));
    body.append(list);
    if (jobs.length > limit) body.append(button('Show more', 'secondary lane-more', () => {
      state.columnLimits.set(column.key, limit + pageSize);
      ctx.render();
      $(section.id).querySelectorAll('.card-title')[limit]?.focus();
    }));
    section.append(header, body);
    if (!mobile.matches) dropOn(section, column, ctx);
    lanes.append(section);
    body.scrollTop = scrollTops.get(column.key) ?? 0;
  }
  if (hidden && !mobile.matches) lanes.append(reveal);
  tabScroller.scrollLeft = tabsScroll;
  lanes.scrollLeft = scrollLeft;
  const updateFade = () => root.toggleAttribute('data-at-end', lanes.scrollLeft + lanes.clientWidth >= lanes.scrollWidth - 4);
  lanes.addEventListener('scroll', updateFade, {passive: true});
  updateFade();
  // The lane widths can change when the board is resized or revealed.
  laneResize = new ResizeObserver(updateFade);
  laneResize.observe(lanes);
}
