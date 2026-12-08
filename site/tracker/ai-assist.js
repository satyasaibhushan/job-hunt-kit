import { button, field, node } from './ui.js';

const extractFields = ['company', 'role', 'location', 'employmentType', 'pay', 'experience', 'skills',
  'responsibilities', 'requirements', 'companySummary', 'requisition', 'postedAtText', 'description'];

export function createAiAssist({api, today}) {
  const statusProbe = api('?ai=status').then(status => status.enabled === true, () => false);
  return async function mount(form) {
    if (!await statusProbe || !form.isConnected) return;
    const panel = node('section', undefined, 'paste-panel');
    const wrap = field('Paste a posting', 'paste', 'textarea', {rows: 4, maxLength: 60000});
    const text = wrap.querySelector('textarea');
    const status = node('p', undefined, 'muted');
    status.setAttribute('role', 'status');
    const extract = button('Fill from posting', 'secondary', async () => {
      extract.disabled = text.readOnly = true;
      status.textContent = 'Reading the posting…';
      try {
        const result = await api('?ai=extract', {text: text.value});
        if (!form.isConnected) return;
        const filled = [];
        for (const name of extractFields) {
          const control = form.elements[name];
          if (control.value || !result.fields[name]?.trim()) continue;
          control.value = result.fields[name];
          control.dispatchEvent(new Event('input', {bubbles: true}));
          filled.push(control);
        }
        if (filled.length) {
          const notes = form.elements.sourceNotes;
          const model = [result.provider, result.model].filter(Boolean).join('/');
          const provenance = `Fields extracted with ${model} on ${today()} from pasted text.`;
          notes.value = [...new Set([notes.value, provenance].filter(Boolean))].join('\n');
        }
        for (const control of filled) {
          control.classList.add('changed');
          setTimeout(() => control.classList.remove('changed'), 1500);
        }
        status.textContent = filled.length ? 'Review the filled fields before saving.' : 'No empty fields could be filled.';
      } catch (error) { status.textContent = error.message; }
      finally { extract.disabled = text.readOnly = false; }
    });
    extract.disabled = true;
    text.addEventListener('input', () => { extract.disabled = !text.value.trim(); });
    panel.append(wrap, extract, status);
    form.prepend(panel);
  };
}
