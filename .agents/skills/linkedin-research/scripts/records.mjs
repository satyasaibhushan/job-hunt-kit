import { fields, importCsv } from '../../../../server/tracker/model.mjs';
import { stringify } from 'csv-stringify/sync';

export function linkedinId(value) {
  try {
    const url = new URL(value);
    if (!['linkedin.com', 'www.linkedin.com', 'in.linkedin.com'].includes(url.hostname)) return null;
    return url.pathname.match(/^\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/)?.[1] ?? null;
  } catch { return null; }
}

export function mergeCaptures(inputs) {
  const records = new Map();
  function add(record) {
    if (!/^\d+$/.test(record.linkedinJobId) || !record.company || !record.role) throw Error('Invalid job identity or missing company/role');
    if (!record.observations?.length || !record.firstCapturedAt || !record.lastCapturedAt) throw Error('Missing capture provenance');
    const old = records.get(record.linkedinJobId);
    if (!old) { records.set(record.linkedinJobId, structuredClone(record)); return; }
    const observations = [...new Map([...old.observations, ...record.observations].map(o => [JSON.stringify(o), o])).values()];
    const newer = record.lastCapturedAt >= old.lastCapturedAt ? record : old;
    records.set(record.linkedinJobId, { ...old, ...Object.fromEntries(Object.entries(newer).filter(([, v]) => v !== '')), firstCapturedAt: [old.firstCapturedAt, record.firstCapturedAt].sort()[0], lastCapturedAt: [old.lastCapturedAt, record.lastCapturedAt].sort().at(-1), seenInPastMonthSearch: old.seenInPastMonthSearch || record.seenInPastMonthSearch, observations });
  }
  for (const input of inputs) {
    if (Array.isArray(input)) { input.forEach(add); continue; }
    if (!Array.isArray(input.pages)) throw Error('Expected capture pages or master records');
    for (const page of input.pages) for (const card of new Map(page.jobs.map(j => [j.id, j])).values()) {
      const blocks = card.text.split('\n\n').map(s => s.trim()).filter(Boolean);
      if (blocks.length < 3) throw Error(`Unexpected card format for ${card.id}`);
      const stamp = page.capturedAt ?? input.capturedAt;
      if (!stamp || Number.isNaN(Date.parse(stamp))) throw Error('Missing capture timestamp');
      const filter = input.filter ?? 'Unfiltered';
      add({ linkedinJobId: card.id, company: blocks[1], role: blocks[0].split('\n')[0].replace(/^Selected,\s*/, '').replace(' (Verified job)', '').trim(), location: blocks[2], postedAtText: card.text.match(/Posted ([^\n]+)/)?.[1] ?? '', pay: blocks.slice(3).find(s => /INR\/yr/.test(s)) ?? '', url: `https://www.linkedin.com/jobs/view/${card.id}/`, logoUrl: card.logo ?? '', firstCapturedAt: stamp, lastCapturedAt: stamp, seenInPastMonthSearch: filter === 'Past month', observations: [{ filter, page: page.page, capturedAt: stamp, searchUrl: page.url, sourceText: card.text }] });
    }
  }
  return [...records.values()];
}

export function researchRows(records, liveJobs) {
  const known = new Set(liveJobs.flatMap(j => [linkedinId(j.url), /^\d{8,}$/.test(j.requisition ?? '') ? j.requisition : null]).filter(Boolean));
  const ids = new Set(liveJobs.map(j => j.id));
  return records.filter(j => !known.has(j.linkedinJobId) && !ids.has(`LI-${j.linkedinJobId}`)).map(j => {
    const data = { company: j.company, role: j.role, url: j.url, requisition: j.linkedinJobId, location: j.location, channel: 'LinkedIn', queue: 'Requirements review', stage: 'Not applied', shortlisted: false, archived: false, starred: false, postedAtText: j.postedAtText, pay: j.pay, checkedAt: j.lastCapturedAt.slice(0, 10), sourceNotes: `LinkedIn listing card. First fetched: ${j.firstCapturedAt}. Last fetched: ${j.lastCapturedAt}. Full requirements pending; posting age is source wording. Logo URL retained, asset not downloaded.`, sourceEvidence: JSON.stringify({ source: 'LinkedIn', ...j }) };
    return { 'Record ID': `LI-${j.linkedinJobId}`, ...Object.fromEntries(Object.entries(data).map(([key, value]) => [fields[key], typeof value === 'boolean' ? String(value) : value])), 'First fetched at (UTC)': j.firstCapturedAt, 'Last fetched at (UTC)': j.lastCapturedAt, 'Source logo URL': j.logoUrl, 'Capture scope': 'Listing card' };
  });
}

export function validatedCsv(rows) {
  const csv = stringify(rows, { header: true });
  if (Buffer.byteLength(csv) > 3500000) throw Error('Import batch exceeds service limit');
  importCsv(csv);
  return csv;
}
