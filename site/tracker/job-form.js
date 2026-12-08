import { closedStages, columns, editableBeforeDetail } from './board.mjs';
import { $ } from './ui.js';

export const fieldLabels = {
  company: 'Company', role: 'Role', url: 'Posting URL', requisition: 'Requisition', location: 'Location', channel: 'Found through',
  queue: 'Research queue', stage: 'Stage', nextAction: 'Next step', nextActionDate: 'Next step date', notes: 'Notes', contact: 'Contact',
  resumeVersion: 'Resume version', description: 'Description', pay: 'Pay', checkedAt: 'Checked date', appliedAt: 'Applied on',
  lastContactAt: 'Last contact', advancedAt: 'Moved forward on', closedAt: 'Closed on', closedFrom: 'Closed at stage',
  closeReason: 'Close reason', shortlisted: 'On board', archived: 'Archived', starred: 'Starred', companyWebsite: 'Company website',
  companySummary: 'Company summary', employmentType: 'Employment type', experience: 'Experience', skills: 'Skills',
  responsibilities: 'Responsibilities', requirements: 'Requirements', postedAtText: 'Posted date, as stated',
  sourceNotes: 'Source notes', sourceEvidence: 'Source evidence', timeline: 'Timeline'
};
const stages = columns.flatMap(column => column.stages);
const inputValue = control => control.type === 'checkbox' ? control.checked : control.value;

export function createJobForm(job, {onSave, onCancel, onReload}) {
  const form = $('job-form-template').content.firstElementChild.cloneNode(true);
  const creating = !job;
  const initial = {};
  // Capture only fields from the template. Paste input is scratch text and never becomes job data.
  const fields = [...form.elements].filter(control => control.name);
  const reload = form.querySelector('#reload-role');
  const error = form.querySelector('#form-error');
  form.elements.stage.append(...stages.map(value => new Option(value, value)));
  form.elements.closedFrom.append(...stages.filter(stage => !closedStages.includes(stage)).map(value => new Option(value, value)));

  function set(control, data) {
    if (control.type === 'checkbox') control.checked = data?.[control.name] ?? (control.name === 'shortlisted');
    else control.value = data?.[control.name] ?? (control.name === 'stage' ? 'Not applied' : '');
    control.disabled = !editableBeforeDetail(data, control.name);
    if (!control.disabled) initial[control.name] = inputValue(control);
  }
  for (const control of fields) set(control, job);
  if (creating) {
    form.elements.stage.disabled = true;
    form.elements.shortlisted.disabled = true;
    form.elements.archived.disabled = true;
  } else form.querySelector('#more-details').open = true;

  const patch = () => Object.fromEntries(fields.filter(control => !control.disabled && initial[control.name] !== inputValue(control))
    .map(control => [control.name, inputValue(control)]));
  const dirty = () => !!Object.keys(patch()).length || !!form.elements.paste?.value;
  const required = ['company', 'role'];
  function check(control) {
    const feedback = control.parentElement.querySelector('.field-error');
    const invalid = !control.value.trim();
    feedback.textContent = invalid ? `Enter the ${fieldLabels[control.name].toLowerCase()}.` : '';
    feedback.hidden = !invalid;
    control.setAttribute('aria-invalid', String(invalid));
    feedback.id = `error-${control.name}`;
    if (invalid) control.setAttribute('aria-describedby', feedback.id);
    else control.removeAttribute('aria-describedby');
    return !invalid;
  }
  for (const name of required) form.elements[name].addEventListener('input', () => {
    if (form.elements[name].hasAttribute('aria-invalid')) check(form.elements[name]);
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (form.inert) return;
    const invalid = required.map(name => form.elements[name]).filter(control => !check(control));
    if (invalid.length) { invalid[0].focus(); return; }
    const values = creating ? {...patch(), shortlisted: true} : patch();
    if (values.url && !form.elements.url.validity.valid) {
      error.textContent = 'Use a complete posting URL.';
      form.elements.url.focus();
      return;
    }
    onSave(values);
  });
  form.querySelector('#cancel-edit').addEventListener('click', onCancel);
  reload.addEventListener('click', onReload ?? onCancel);
  return {
    form, dirty, patch,
    upgrade(data) { for (const control of fields) if (control.disabled) set(control, data); },
    replace(data) { for (const control of fields) set(control, data); },
    setError(message, {reloadable = false} = {}) {
      error.textContent = message;
      reload.hidden = !reloadable;
    }
  };
}
