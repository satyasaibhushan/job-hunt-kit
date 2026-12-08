import { columns, isActionable, isClosed } from './board.mjs';
import { closeOutcomes, interviewTypes, logDefaults, logPatch, presets, presetsFor } from './log.mjs';
import { shiftDay } from './today.mjs';
import { button, field, node } from './ui.js';

const stages = columns.flatMap(column => column.stages);
const changed = (a, b) => JSON.stringify(a) !== JSON.stringify(b);

export function createComposer(root, ctx, current, onSave) {
  let editor = null, bar;
  function controls(job) {
    if (!job) { root.replaceChildren(); return; }
    if (!bar?.isConnected) {
      bar = node('div', undefined, 'composer-bar');
      bar.setAttribute('role', 'group');
      bar.setAttribute('aria-label', 'Record an event');
      root.prepend(bar);
    }
    const activeElement = document.activeElement;
    const focusedPreset = bar.contains(activeElement) ? activeElement.dataset.preset : null;
    const allowed = presetsFor(job);
    if (editor && !allowed.includes(editor.preset)) allowed.push(editor.preset);
    bar.replaceChildren(...allowed.map(preset => {
      const toggle = button(presets[preset], 'secondary', () => {
        if (editor?.preset === preset) { if (discard()) reset(); }
        else if (discard()) open({preset});
      });
      toggle.dataset.preset = preset;
      toggle.disabled = !!editor?.busy;
      toggle.setAttribute('aria-expanded', String(editor?.preset === preset));
      if (editor?.preset === preset) toggle.setAttribute('aria-controls', 'composer-form');
      return toggle;
    }));
    if (focusedPreset) bar.querySelector(`[data-preset="${focusedPreset}"]`)?.focus({preventScroll: true});
  }

  function dirty() { return !!editor && changed(editor.values(), editor.initial); }
  function discard() { return !editor?.busy && (!dirty() || confirm('Discard the unsaved entry?')); }
  function reset(focus = false) {
    const preset = editor?.preset;
    editor?.form.remove();
    editor = null;
    controls(current());
    if (focus) bar?.querySelector(`[data-preset="${preset}"]`)?.focus({preventScroll: true});
  }

  function open(options) {
    const job = current();
    if (!job || !Object.hasOwn(presets, options.preset)) return;
    editor?.form.remove();
    const {preset} = options;
    const defaults = logDefaults(job, preset, ctx.today(), options);
    if (options.completedRound) {
      defaults.nextAction = 'Follow up on the decision';
      defaults.nextActionDate = shiftDay(defaults.date, 7);
    } else if (options.done && preset === 'note') {
      defaults.nextAction = '';
      defaults.nextActionDate = '';
    }
    const form = node('form', undefined, 'composer-form');
    form.id = 'composer-form';
    form.setAttribute('aria-label', `Record ${presets[preset].toLowerCase()}`);
    const grid = node('div', undefined, 'form-grid');
    const add = (label, name, type, attributes, values, wide = false, parent = grid) => {
      const wrap = field(label, name, type, attributes);
      const control = wrap.lastChild;
      if (values) control.append(...values.map(value => new Option(value, value)));
      control.value = defaults[name] ?? '';
      if (wide) wrap.classList.add('wide');
      parent.append(wrap);
      return control;
    };
    let type, round, when;
    if (preset === 'interview') {
      round = add('Round', 'round', 'text', {required: true, maxLength: 120});
      when = add('When', 'when', 'date', {required: true});
      type = add('Type', 'type', 'select', {}, Object.keys(interviewTypes));
    }
    const date = add('Date', 'date', 'date', {required: true});
    date.max = ctx.today();
    const title = add('What happened', 'title', 'text', {required: true, maxLength: 140});
    title.parentElement.classList.add('composer-title');
    add('Detail', 'detail', 'textarea', {rows: 1, maxLength: 2000}, null, true);
    const outcome = preset === 'closed' ? add('Outcome', 'outcome', 'select', {}, Object.keys(closeOutcomes)) : null;
    const locked = ['applied', 'closed', 'interview', 'offer'].includes(preset) || (isClosed(job) && !options.stage);
    const allowed = stages.filter(stage => stage === job.stage || (stage !== 'Applied' && !['Withdrawn', 'Rejected'].includes(stage)));
    const stage = add('Stage after', 'stage', 'select', {disabled: locked}, locked ? [defaults.stage] : allowed);
    stage.parentElement.hidden = locked;
    let next, nextDate;
    if (outcome) add('Reason', 'reason', 'textarea', {rows: 1, maxLength: 30000}).parentElement.classList.add('composer-reason');
    else if (!isClosed(job) || options.stage) {
      next = add('Next step', 'nextAction', 'text', {maxLength: 4000});
      next.parentElement.classList.add('composer-next');
      next.parentElement.hidden = !!round;
      nextDate = add('Next step date', 'nextActionDate', 'date', {readOnly: !!round});
      nextDate.parentElement.hidden = !!round;
    }
    const more = node('details', undefined, 'form-more');
    const extra = node('div', undefined, 'form-grid');
    more.append(node('summary', 'More'), extra);
    add('Lesson', 'lesson', 'textarea', {rows: 2, maxLength: 1000}, null, false, extra);
    add('Source', 'source', 'text', {maxLength: 500}, null, false, extra);
    const errors = node('p', undefined, 'field-error');
    errors.setAttribute('role', 'alert');
    const actions = node('div', undefined, 'form-actions');
    const cancel = button('Cancel', 'quiet', () => { if (discard()) reset(true); });
    const save = button('Save', 'primary');
    save.type = 'submit';
    actions.append(cancel, save);
    const outcomeLine = node('p', undefined, 'composer-outcome muted');
    form.append(grid, more, errors, outcomeLine, actions);
    const values = () => Object.fromEntries([...form.elements].filter(control => control.name).map(control => [control.name, control.value]));
    const state = {preset, form, values, initial: values(), save, busy: false};
    editor = state;
    root.append(form);
    controls(job);

    function validate() {
      const selected = current();
      const requiredNext = preset !== 'closed' && !isClosed({...selected, stage: stage.value, archived: false})
        && (preset !== 'note' || options.done);
      const step = next?.value.trim();
      const nextDay = nextDate?.value;
      const stepSummary = [step, nextDay && ctx.dateLabel(nextDay)].filter(Boolean).join(', ');
      outcomeLine.textContent = [
        locked && stage.value !== selected?.stage && `Moves to ${stage.value}.`,
        round && stepSummary && `Next step: ${stepSummary}.`
      ].filter(Boolean).join(' ');
      outcomeLine.hidden = !outcomeLine.textContent;
      if (next) {
        next.required = requiredNext;
        nextDate.required = requiredNext || (preset === 'note' && !!nextDate.value);
        next.setCustomValidity((requiredNext || nextDate.value) && !isActionable(next.value) ? 'Enter an action you can take.' : '');
      }
      title.setCustomValidity(title.value.trim() ? '' : 'Enter what happened.');
      if (round) round.setCustomValidity(round.value.trim() ? '' : 'Enter the round.');
      save.disabled = state.busy || !Array.isArray(selected?.timeline) || !form.checkValidity();
    }
    let previous = state.initial;
    const suggestions = {...state.initial};
    function suggest(control, value) {
      if (!control) return;
      if (control.value === suggestions[control.name]) control.value = value;
      suggestions[control.name] = value;
    }
    form.addEventListener('input', event => {
      const control = event.target;
      if (control === date && date.value) {
        const offset = {applied: 14, follow: 7, offer: 3}[preset] ?? (options.completedRound ? 7 : 0);
        if (offset && previous.date && nextDate?.value === shiftDay(previous.date, offset)) nextDate.value = shiftDay(date.value, offset);
      }
      if (control === outcome) {
        const choice = closeOutcomes[outcome.value];
        suggest(title, choice.title);
        stage.replaceChildren(new Option(choice.stage, choice.stage));
      }
      if (control === round || control === when || control === type) {
        const name = round.value.trim();
        if (type.value) stage.replaceChildren(new Option(interviewTypes[type.value], interviewTypes[type.value]));
        if (name || when.value) {
          suggest(title, `Interview scheduled${name ? `: ${name}` : ''}${when.value ? ` on ${ctx.dateLabel(when.value)}` : ''}`.slice(0, 140));
        }
        suggest(next, name ? `Attend ${name}` : '');
        nextDate.value = when.value;
      }
      previous = values();
      validate();
    });
    state.validate = validate;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      validate();
      if (save.disabled) return;
      const nextChanged = !!next && (next.value !== (job.nextAction ?? '') || nextDate.value !== (job.nextActionDate ?? ''));
      const currentJob = current();
      const patch = logPatch(currentJob, preset, {...values(), kind: options.kind, nextChanged, reopen: !!options.stage && !options.completedRound}, ctx.today());
      function pending() {
        if (editor !== state || state.busy) return false;
        state.busy = form.inert = true;
        errors.replaceChildren();
        validate();
        controls(currentJob);
        return true;
      }
      if (!pending()) return;
      await ctx.move(currentJob, patch, `Saved entry for ${currentJob.company}.`, {
        undo: true, inDialog: true, beforeRetry: pending,
        onSaved: () => { if (editor === state) { reset(true); onSave(); } },
        onError(message) { if (editor === state) errors.textContent = message; },
        onSettled: () => {
          state.busy = form.inert = false;
          if (editor === state) { validate(); controls(current()); }
        }
      });
    });
    validate();
    if ((options.done || preset === 'reply') && next) next.focus();
    else if (round) round.focus();
    else { title.focus(); title.select(); }
  }

  return {
    open, reset, dirty, busy: () => !!editor?.busy,
    sync() { controls(current()); editor?.validate(); },
    submit() { editor?.form.requestSubmit(); },
    isOpen: () => !!editor
  };
}
