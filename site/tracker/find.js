import { isClosed, viewOf } from './board.mjs';
import { rankRoles } from './palette.mjs';
import { $, jobRow, stageChip, trapTab } from './ui.js';

export function createFind(ctx) {
  const dialog = $('find-dialog');
  const query = $('find-query');
  const list = $('find-results');
  let opener, index = 0;
  function close() {
    dialog.close();
    opener?.focus();
  }
  function select(id) {
    close();
    ctx.openRole(id);
  }
  function highlight(next, scroll = false) {
    index = next;
    const active = list.children[index];
    for (const row of list.children) {
      row.classList.toggle('is-active', row === active);
      row.setAttribute('aria-selected', String(row === active));
    }
    if (active) query.setAttribute('aria-activedescendant', active.id);
    else query.removeAttribute('aria-activedescendant');
    if (scroll) active?.scrollIntoView({block: 'nearest'});
  }
  function paint(reset = true) {
    const activeId = reset ? null : list.children[index]?.dataset.id;
    const jobs = [...ctx.state.jobs, ...ctx.state.researchJobs ?? []].filter(job => viewOf(job) !== 'dismissed');
    const hasQuery = !!query.value.trim();
    const ranked = hasQuery ? rankRoles(jobs, query.value).slice(0, 8) : [];
    list.replaceChildren(...ranked.map((job, position) => {
      const stage = viewOf(job) === 'research' ? 'Research' : isClosed(job) && !['Rejected', 'Withdrawn'].includes(job.stage) ? 'Archived'
        : job.stage === 'Not applied' ? 'Saved' : job.stage;
      const row = jobRow(job, {...ctx.rowOptions(job), layout: 'find', status: [stageChip(stage)], openRole: select});
      row.id = `find-option-${position}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-label', `${job.role} at ${job.company}, ${stage}`);
      row.querySelector('.card-title').tabIndex = -1;
      return row;
    }));
    list.hidden = !ranked.length;
    query.setAttribute('aria-expanded', String(!list.hidden));
    $('find-empty').hidden = !hasQuery || ranked.length > 0;
    highlight(Math.max(0, ranked.findIndex(job => job.id === activeId)));
  }
  query.addEventListener('input', () => paint());
  dialog.addEventListener('keydown', event => {
    trapTab(event, dialog);
    if (event.target !== query || event.isComposing || !list.children.length) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      list.children[index]?.querySelector('.card-title').click();
    }
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      const total = list.children.length;
      highlight((index + (event.key === 'ArrowDown' ? 1 : -1) + total) % total, true);
    }
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  return {
    open() {
      if (dialog.open) return;
      opener = document.activeElement;
      query.value = '';
      paint();
      dialog.showModal();
      query.focus();
    },
    paint() { if (dialog.open) paint(false); }
  };
}
