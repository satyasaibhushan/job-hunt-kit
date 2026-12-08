import { describeChange, displayChannel, displayFact, displayPlace, displayReason, isClosed, calendarDate, railOrder, timelineItems, timelineKindLabels } from './board.mjs';
import { assessFit, fitSummary } from './fit.mjs';
import profile from './screening-profile.json' with {type: 'json'};
import { postingListItems } from './role.mjs';
import { createComposer } from './composer.js';
import { createJobForm, fieldLabels } from './job-form.js';
import { $, button, dueChip, field, fitChip, formatDate, icon, link, linkedText, node, safeUrl, sectionHeader, stageChip, trapTab } from './ui.js';

const beforeApplied = job => ['Not applied', 'Preparing', 'Referral requested', 'Referred'].includes(job.stage);
const sameEntry = (a, b) => !!a && Object.keys(a).length === Object.keys(b).length &&
  Object.entries(b).every(([key, value]) => a[key] === value);
const richText = text => {
  const item = node('div', undefined, 'role-text');
  item.append(linkedText(text));
  return item;
};

function disclosure(id, title, open, ...children) {
  const item = node('details', undefined, 'role-disclosure');
  item.id = id;
  item.open = open;
  item.append(node('summary', title), ...children);
  return item;
}

function facts(pairs) {
  const list = node('dl', undefined, 'role-facts');
  for (const [label, value] of pairs) {
    if (value === '' || value === undefined || value === null) continue;
    const item = node('dd');
    item.append(value instanceof Node ? value : linkedText(String(value)));
    list.append(node('dt', label), item);
  }
  return list;
}

function makeInline(label, onCancel, onSave) {
  const form = node('form', undefined, 'inline-form');
  form.setAttribute('aria-label', label);
  const grid = node('div', undefined, 'form-grid');
  const actions = node('div', undefined, 'form-actions');
  const save = button('Save', 'primary');
  save.type = 'submit';
  actions.append(button('Cancel', 'quiet', onCancel), save);
  form.append(grid, actions);
  form.addEventListener('submit', event => { event.preventDefault(); if (!form.inert) onSave(); });
  return {form, grid, save};
}

export function createRoleDialog(ctx) {
  const dialog = $('role-dialog');
  const body = $('role-sections');
  const identity = $('role-identity');
  let id, selected, opener, quick, entryRequest = 0, editVersion, edit, next, notes, entryEdit;
  let detailData, readPending, openingOptions, closingTrigger, busy = false;
  const headline = () => $('role-title');
  function error(message) {
    const line = $('dialog-error');
    line.textContent = message;
    if (message) line.scrollIntoView({block: 'nearest'});
  }
  const date = value => formatDate(value, ctx.today());
  const composer = createComposer($('composer'), ctx, () => selected, () => {
    if (quick) finish();
    else sync();
  });

  function dirty() {
    return edit?.dirty() || composer.dirty() || next?.dirty() || notes?.dirty() || entryEdit?.dirty();
  }

  function finish(fromRoute = false) {
    const trigger = closingTrigger = opener;
    ++entryRequest;
    dialog.close();
    ctx.detachToast();
    id = selected = opener = edit = next = notes = entryEdit = null;
    composer.reset();
    $('edit-fields').replaceChildren();
    body.replaceChildren();
    if (!fromRoute) ctx.closeRoute(trigger);
  }

  function close(fromRoute = false) {
    if (busy || composer.busy()) return false;
    if (dirty() && !confirm('Discard unsaved edits?')) return false;
    finish(fromRoute);
    return true;
  }

  function status(message = '', retry = false) {
    $('detail-status').textContent = message;
    $('detail-status').hidden = !message;
    const control = $('retry-detail');
    if (!retry && document.activeElement === control) headline()?.focus({preventScroll: true});
    control.hidden = !retry;
    $('role-details').setAttribute('aria-busy', String(readPending));
  }

  function header(job) {
    const active = document.activeElement;
    const title = node('h2', job?.role ?? 'Role details', 'role-title');
    title.id = 'role-title';
    title.tabIndex = -1;
    identity.replaceChildren();
    if (job) {
      const copy = node('div', undefined, 'role-name');
      copy.append(node('p', job.company, 'job-company'), title);
      const meta = node('p', undefined, 'role-meta');
      meta.append(stageChip(job.stage === 'Not applied' && job.shortlisted ? 'Saved' : job.stage));
      const line = [displayPlace(job.location), displayChannel(job.channel)].filter(Boolean).join(' · ');
      if (line) meta.append(' ', node('span', line));
      if (job.appliedAt) meta.append(line ? ' · ' : ' ', node('span', `Applied ${date(job.appliedAt)}`, 'role-applied-date'));
      copy.append(meta);
      identity.append(ctx.logo(job.company, true), copy);
    } else identity.append(title);
    if (active.id === title.id) title.focus({preventScroll: true});
    $('role-actions').querySelectorAll('#detail-star, #role-more').forEach(control => { control.hidden = !job || !!edit; });
    const posting = $('detail-posting');
    const href = safeUrl(job?.url);
    posting.hidden = !href || !!edit;
    if (href) posting.href = href;
    else posting.removeAttribute('href');
    const star = $('detail-star');
    star.textContent = job?.starred ? '★' : '☆';
    star.title = job?.starred ? 'Unstar role' : 'Star role';
    star.setAttribute('aria-pressed', String(!!job?.starred));
    star.disabled = !!job && ctx.movingIds.has(job.id);
    $('research-role').hidden = !job || isClosed(job) || job.stage !== 'Not applied' || !job.shortlisted;
    $('dismiss-role').hidden = !job || (!beforeApplied(job) && !job.archived) || (job.archived && job.stage !== 'Not applied');
    $('dismiss-role').textContent = job?.archived ? 'Restore' : 'Dismiss';
  }

  function attachEditor(inline, job, patch, message, onSaved) {
    inline.form.inert = busy = true;
    error('');
    void ctx.move(job, patch, message, {
      inDialog: true,
      onSaved,
      onError: error,
      beforeRetry() {
        if (!inline.form.isConnected || busy) return false;
        inline.form.inert = busy = true;
        error('');
        return true;
      },
      onSettled() {
        inline.form.inert = busy = false;
        sync();
      }
    });
  }

  function nextStep(job) {
    const section = node('section', undefined, 'role-section');
    const head = sectionHeader('Next step');
    if (!next && !isClosed(job)) {
      const editStep = button(job.nextAction ? 'Edit' : 'Add a next step', 'quiet', () => {
        const initial = {nextAction: job.nextAction ?? '', nextActionDate: job.nextActionDate ?? ''};
        const inline = makeInline('Next step', () => {
          if (next.dirty() && !confirm('Discard the unsaved next step?')) return;
          next = null; sync(); body.querySelector('[data-focus="next"]')?.focus();
        }, () => {
          const patch = values();
          if (!patch.nextAction) patch.nextActionDate = '';
          if (selected.version !== job.version && (selected.nextAction !== initial.nextAction || selected.nextActionDate !== initial.nextActionDate)) {
            error('The next step changed elsewhere. Reopen the editor to see the saved step.');
            return;
          }
          attachEditor(inline, selected, patch, 'Next step saved.', () => { next = null; sync(); body.querySelector('[data-focus="next"]')?.focus(); });
        });
        inline.grid.append(field('Next step', 'nextAction', 'text', {value: initial.nextAction, maxLength: 4000}),
          field('Next step date', 'nextActionDate', 'date', {value: initial.nextActionDate}));
        const values = () => ({nextAction: inline.form.elements.nextAction.value.trim(), nextActionDate: inline.form.elements.nextActionDate.value});
        next = {...inline, dirty: () => JSON.stringify(values()) !== JSON.stringify(initial)};
        sync(); next.form.elements.nextAction.focus();
      });
      editStep.dataset.focus = 'next';
      head.append(editStep);
    }
    section.append(head);
    if (next) section.append(next.form);
    else if (job.nextAction) {
      const line = node('div', undefined, 'next-line');
      const due = dueChip(job, ctx.today());
      if (due) line.append(due);
      line.append(linkedText(job.nextAction));
      section.append(line);
    }
    return section;
  }

  function noteSection(job) {
    if (job.slim) return job.notes ? richText(job.notes) : null;
    if (!notes || (!notes.dirty() && notes.original !== (job.notes ?? ''))) {
      const initial = job.notes ?? '';
      const form = node('form', undefined, 'notes-form');
      form.setAttribute('aria-label', 'Personal notes');
      const wrap = field('Personal notes', 'notes', 'textarea', {value: initial, rows: 4, maxLength: 30000});
      wrap.firstChild.classList.add('sr-only');
      const input = wrap.lastChild;
      const save = button('Save', 'primary');
      save.type = 'submit';
      const actions = node('div', undefined, 'form-actions');
      const dirty = () => input.value !== initial;
      actions.hidden = true;
      input.addEventListener('input', () => { actions.hidden = !dirty(); });
      form.addEventListener('submit', event => {
        event.preventDefault();
        if (!dirty() || form.inert) return;
        if ((selected.notes ?? '') !== initial) {
          error('Notes changed elsewhere. Reload the role before saving these edits.');
          return;
        }
        attachEditor({form}, selected, {notes: input.value}, 'Notes saved.', () => {
          notes = null; sync(); body.querySelector('#role-notes textarea')?.focus();
        });
      });
      actions.append(save);
      form.append(wrap, actions);
      notes = {form, dirty, original: initial};
    }
    return notes.form;
  }

  function posting(job, result) {
    const fragment = document.createDocumentFragment();
    const labels = {location: 'Location', experience: 'Experience', title: 'Title', skills: 'Skills'};
    const gates = result?.gates.filter(gate => gate.status !== 'unknown') ?? [];
    if (gates.length) {
      const experience = displayFact(job.experience);
      const gateFacts = gates.map(({name, reason}) =>
        [labels[name], name === 'experience' && experience ? `${experience}\n${reason}` : reason]);
      fragment.append(sectionHeader('Fit'), facts(gateFacts));
    }
    for (const key of ['skills', 'requirements', 'responsibilities', 'description']) {
      if (!displayFact(job[key])) continue;
      const items = key !== 'description' && postingListItems(job[key]);
      fragment.append(sectionHeader(fieldLabels[key]));
      if (items) {
        const list = node('ul', undefined, 'posting-list');
        for (const text of items) { const item = node('li'); item.append(linkedText(text)); list.append(item); }
        fragment.append(list);
      } else {
        const content = richText(job[key]);
        if (key === 'description' && (job[key].length > 640 || job[key].split('\n').length > 8)) {
          fragment.append(disclosure('posting-description', 'Full description', false, content));
        } else fragment.append(content);
      }
    }
    const roleFacts = facts(['employmentType', 'pay', 'requisition', 'contact', 'resumeVersion',
      'companyWebsite', 'companySummary', 'postedAtText'].map(key => [fieldLabels[key], displayFact(job[key])]));
    if (roleFacts.childElementCount) fragment.append(sectionHeader('Role facts'), roleFacts);
    return fragment;
  }

  function history(job, changes) {
    const fragment = document.createDocumentFragment();
    const system = ['queue', 'checkedAt', 'appliedAt', 'lastContactAt', 'advancedAt', 'closedAt', 'closedFrom', 'sourceNotes', 'sourceEvidence'];
    fragment.append(facts([['Record ID', job.id], ['Added', date(calendarDate(job.createdAt))], ['Last updated', date(calendarDate(job.updatedAt))]]));
    if (changes.length || detailData.events.length) {
      const list = node('ul', undefined, 'history-list');
      for (const event of detailData.events) {
        const changes = event.changes ?? {};
        const lines = Object.entries(changes.fields ?? {}).map(([key, value]) => describeChange(key, value, fieldLabels));
        const item = node('li', `${date(calendarDate(event.created_at))} · ${event.actor === 'agent' ? 'Agent' : 'You'}`);
        for (const line of lines.length ? lines : [changes.action === 'create' ? 'Role added' : changes.action === 'import' ? 'Role imported' : 'Saved']) item.append(node('div', line));
        list.append(item);
      }
      if (!detailData.events.length) for (const item of changes) list.append(node('li', `${date(item.date)} · ${item.title}`));
      fragment.append(sectionHeader('Activity'), list);
    }
    const imported = facts([
      ['Version', job.version], ['On board', job.shortlisted ? 'Yes' : 'No'], ['Archived', job.archived ? 'Yes' : 'No'],
      ...system.map(key => [fieldLabels[key], displayFact(job[key])]),
      ...Object.entries(detailData.source).map(([label, value]) =>
        [label, displayFact(String(value ?? '').replace(/^\s*unknown\s*[:;]\s*/i, ''))])
    ]);
    fragment.append(disclosure('role-imported', 'Imported fields', false, imported));
    return fragment;
  }

  function editEntry(item) {
    const original = selected.timeline[item.index];
    const cancel = () => {
      if (entryEdit.dirty() && !confirm('Discard the unsaved entry?')) return;
      entryEdit = null; sync(); body.querySelector(`[data-focus="entry-${item.index}"]`)?.focus();
    };
    const inline = makeInline('Edit entry', cancel, () => {
      const job = selected;
      const at = job.timeline?.findIndex((entry, index) => index === item.index && sameEntry(entry, original));
      if (at === undefined || at < 0) { error('This timeline changed while you were editing. Reopen the entry.'); return; }
      const entry = values();
      if (!entry.title) { error('Enter what happened.'); return; }
      attachEditor(inline, job, {timeline: job.timeline.map((previous, index) => index === at ? entry : previous)}, 'Timeline entry saved.', () => {
        entryEdit = null; sync(); body.querySelector(`[data-focus="entry-${at}"]`)?.focus();
      });
    });
    const labels = [['Date', 'date', 'date', 10], ['What happened', 'title', 'text', 140], ['Detail', 'detail', 'textarea', 2000],
      ['Lesson', 'lesson', 'textarea', 1000], ['Source', 'source', 'text', 500]];
    for (const [label, name, type, maxLength] of labels) inline.grid.append(field(label, name, type, {
      value: original[name] ?? '', maxLength, required: ['title', 'date'].includes(name)
    }));
    const values = () => {
      const result = {kind: original.kind};
      for (const control of inline.form.elements) if (control.name && control.value.trim()) result[control.name] = control.value.trim();
      return result;
    };
    const stamp = JSON.stringify(values());
    entryEdit = {...inline, index: item.index, original, dirty: () => JSON.stringify(values()) !== stamp};
    sync(); inline.form.elements.title.focus();
  }

  function timeline(job, items) {
    const section = node('section', undefined, 'role-section');
    section.id = 'role-timeline';
    section.append(sectionHeader('Timeline', items.length));
    const list = node('ul', undefined, 'timeline-list');
    for (const item of items) {
      const row = node('li', undefined, item.origin === 'derived' ? 'timeline-item derived' : 'timeline-item');
      const stamp = node('div', undefined, 'timeline-stamp');
      const copy = node('div', undefined, 'timeline-copy');
      const title = node('p', item.title, 'timeline-title');
      const kind = timelineKindLabels[item.kind] ?? (item.kind === 'contact' ? 'Contact' : 'Tracker');
      stamp.append(node('div', date(item.date), 'timeline-date'), node('div', kind, 'timeline-kind'));
      copy.append(title);
      if (item.detail) copy.append(richText(item.detail));
      if (item.lesson) { const lesson = richText(item.lesson); lesson.prepend(node('strong', 'Lesson ')); copy.append(lesson); }
      if (item.source) { const source = richText(item.source); source.prepend(node('strong', 'Source ')); copy.append(source); }
      row.append(stamp, copy);
      if (item.index !== undefined && !entryEdit) {
        const actions = node('div', undefined, 'timeline-actions');
        const editButton = button('Edit', 'quiet', () => editEntry(item));
        editButton.dataset.focus = `entry-${item.index}`;
        editButton.setAttribute('aria-label', `Edit ${item.title}`);
        const remove = button('Delete', 'danger quiet', () => {
          if (!confirm('Delete this timeline entry?')) return;
          void ctx.move(job, {timeline: job.timeline.filter((_, index) => index !== item.index)}, 'Timeline entry deleted.', {inDialog: true});
        });
        remove.setAttribute('aria-label', `Delete ${item.title}`);
        actions.append(editButton, remove);
        row.append(actions);
      }
      list.append(row);
    }
    if (list.childElementCount) section.append(list);
    if (entryEdit) section.append(entryEdit.form);
    return section;
  }

  function sections(job) {
    const active = document.activeElement;
    const focusKey = body.contains(active) && active.dataset.focus;
    const focusedDisclosure = active.matches('details[id] > summary') ? active.parentElement.id : null;
    const disclosures = new Map([...body.querySelectorAll('details[id]')].map(item => [item.id, item.open]));
    const {shown, updates} = railOrder(timelineItems(job, detailData.events));
    const result = job.slim ? null : assessFit(job, profile, ctx.today());
    const postingPanel = disclosure('role-posting', 'Posting', beforeApplied(job), posting(job, result));
    const verdict = fitChip(result ? fitSummary(result) : job.fit);
    if (verdict) postingPanel.firstChild.append(verdict);
    const noteForm = noteSection(job);
    const notePanel = disclosure('role-notes', 'Notes', !!job.notes, ...(noteForm ? [noteForm] : []));
    const source = disclosure('role-history', 'History and source', false, history(job, updates));
    const parts = [];
    if (beforeApplied(job)) parts.push(postingPanel);
    if (!isClosed(job)) parts.push(nextStep(job));
    const reason = isClosed(job) && displayReason(job);
    if (reason) {
      const closure = node('section', undefined, 'role-section closure');
      closure.append(sectionHeader('Why it closed'), richText(reason));
      const meta = [job.closedFrom && `Closed at ${job.closedFrom}`, date(job.closedAt)].filter(Boolean).join(' · ');
      if (meta) closure.append(node('p', meta, 'muted'));
      parts.push(closure);
    }
    if (shown.length || entryEdit) parts.push(timeline(job, shown));
    if (!beforeApplied(job)) parts.push(postingPanel);
    parts.push(notePanel, source);
    body.replaceChildren(...parts);
    for (const [key, open] of disclosures) {
      const panel = $(key);
      if (panel) panel.open = open || (key === 'role-notes' && !!job.notes);
    }
    if (body.contains(active)) active.focus({preventScroll: true});
    else if (focusedDisclosure) $(focusedDisclosure)?.querySelector('summary').focus({preventScroll: true});
    else if (focusKey) [...body.querySelectorAll('[data-focus]')].find(control => control.dataset.focus === focusKey)?.focus({preventScroll: true});
  }

  function sync(data, detail) {
    if (!dialog.open || (data && data.id !== id)) return;
    if (data) selected = data;
    if (detail) detailData = {source: detail.source ?? {}, events: detail.events ?? [], holdManifest: detail.holdManifest};
    dialog.dataset.version = selected?.version ?? '';
    header(selected);
    $('role-details').hidden = !selected || !!edit;
    if (selected) {
      composer.sync();
      if (!edit) sections(selected);
    }
  }

  async function load(options = openingOptions ?? {}) {
    const request = ++entryRequest;
    const wanted = id;
    readPending = true;
    status('Loading details…');
    try {
      const result = await ctx.api('?id=' + encodeURIComponent(wanted));
      if (request !== entryRequest || id !== wanted || !dialog.open) return;
      const fresh = ctx.replace(result.job, {fromRead: true});
      readPending = false;
      status();
      if (edit && !busy) {
        if (!edit.dirty()) {
          editVersion = fresh;
          edit.replace(fresh);
        } else if (fresh.version === editVersion.version) edit.upgrade(fresh);
        else edit.setError('This role changed elsewhere. Your draft is preserved.', {reloadable: true});
      }
      sync(fresh, result.job.version === fresh.version ? result : null);
      if (options.preset && !composer.isOpen() && !edit) composer.open(options);
      openingOptions = null;
    } catch (failure) {
      if (request !== entryRequest || id !== wanted) return;
      readPending = false;
      status(selected ? 'Details could not be loaded.' : failure.message, true);
    }
  }

  function open(wanted, options, trigger) {
    id = wanted;
    opener = trigger;
    quick = !!options?.preset;
    edit = next = notes = entryEdit = null;
    detailData = {source: {}, events: []};
    selected = ctx.findJob(id);
    openingOptions = selected ? null : options;
    error('');
    $('role-more').open = false;
    dialog.scrollTop = 0;
    dialog.showModal();
    ctx.attachToast(dialog);
    sync();
    headline()?.focus({preventScroll: true});
    if (selected && options?.preset) composer.open(options);
    void load(openingOptions ?? {});
  }

  function endEdit() {
    if (busy || (edit?.dirty() && !confirm('Discard unsaved edits?'))) return;
    edit = null;
    $('edit-fields').replaceChildren();
    sync();
    $('role-more').querySelector('summary').focus();
  }

  function startEdit() {
    editVersion = selected;
    edit = createJobForm(selected, {
      onCancel: endEdit,
      onReload() {
        if (!confirm('Reload the saved role and discard your edits?')) return;
        editVersion = selected;
        edit.replace(selected);
        edit.setError('', {});
        void load();
      },
      onSave(patch) {
        if (!Object.keys(patch).length) { endEdit(); return; }
        const original = editVersion;
        const correction = ['stage', 'appliedAt', 'lastContactAt', 'advancedAt', 'closedAt'].some(key => Object.hasOwn(patch, key));
        if (correction && !Array.isArray(original.timeline)) {
          if (selected.version !== original.version || !Array.isArray(selected.timeline)) {
            edit.setError('Load the full timeline before correcting a stage or date.', {reloadable: true});
            return;
          }
        }
        if (correction) {
          const timeline = original.timeline ?? selected.timeline;
          const applied = patch.stage === 'Applied' && !timeline.some(item => item.kind === 'applied');
          const date = applied ? (patch.appliedAt || original.appliedAt || ctx.today()) : ctx.today();
          patch.timeline = [...timeline, {date, kind: applied ? 'applied' : 'note', title: applied ? 'Applied' : 'Corrected tracker details'}];
        }
        const editing = edit;
        function pending() {
          if (busy || editing !== edit) return false;
          busy = editing.form.inert = true;
          editing.setError('');
          return true;
        }
        if (!pending()) return;
        // Moving a role into or out of a major company hold must name the manifest scope the server approved.
        const holdManifest = detailData.holdManifest?.jobIds[0] === original.id && ('queue' in patch || 'company' in patch) ? detailData.holdManifest : undefined;
        void ctx.move(original, patch, `${original.company} saved.`, {
          inDialog: true, beforeRetry: pending, holdManifest,
          onSaved: () => finish(),
          onError(message, conflict) { editing.setError(message, {reloadable: conflict}); },
          onSettled() { busy = editing.form.inert = false; if (dialog.open) sync(); }
        });
      }
    });
    $('edit-fields').append(edit.form);
    sync();
    edit.form.elements.company.focus();
  }

  $('detail-posting').insertAdjacentHTML('beforeend', icon('external'));
  $('retry-detail').addEventListener('click', () => { void load(); });
  $('close-dialog').innerHTML = icon('close');
  $('close-dialog').addEventListener('click', () => close());
  $('edit-role').addEventListener('click', () => {
    if (busy || composer.busy() || (dirty() && !confirm('Discard unsaved edits?'))) return;
    next = notes = entryEdit = null;
    composer.reset();
    $('role-more').open = false;
    startEdit();
  });
  $('detail-star').addEventListener('click', () => { if (selected) ctx.toggleStar(selected, true); });
  $('research-role').addEventListener('click', () => {
    $('role-more').open = false;
    if (selected) ctx.move(selected, {shortlisted: false}, `Moved ${selected.company} to Research.`, {inDialog: true, undo: true});
  });
  $('dismiss-role').addEventListener('click', () => {
    $('role-more').open = false;
    if (!selected) return;
    const patch = {archived: !selected.archived};
    if (selected.archived && selected.shortlisted) patch.shortlisted = false;
    ctx.move(selected, patch, `${selected.archived ? 'Restored' : 'Dismissed'} ${selected.company}.`, {inDialog: true, undo: true});
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('keydown', event => {
    trapTab(event, dialog);
    if (!(event.metaKey || event.ctrlKey) || event.key !== 'Enter') return;
    event.preventDefault();
    const form = event.target.closest('form');
    if (form) form.requestSubmit();
    else if (edit) edit.form.requestSubmit();
    else if (composer.isOpen()) composer.submit();
    else if (next) next.form.requestSubmit();
    else if (entryEdit) entryEdit.form.requestSubmit();
  });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
  });
  async function refreshHistory() {
    const request = entryRequest, wanted = id;
    try {
      const result = await ctx.api('?id=' + encodeURIComponent(wanted));
      if (request === entryRequest && id === wanted && dialog.open && result.job.version >= selected.version) {
        sync(ctx.replace(result.job, {fromRead: true}), result);
      }
    } catch { /* The saved response remains usable if the audit read fails. */ }
  }

  return {open, close, sync, refreshHistory, trigger: () => closingTrigger, id: () => id};
}
