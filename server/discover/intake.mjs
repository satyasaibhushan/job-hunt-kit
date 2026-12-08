import { createHash, randomUUID } from 'node:crypto';
import { blankJob, importRowsByteLimit, TrackerError } from '../tracker/model.mjs';
import { tracker } from '../tracker/service.mjs';
import { canonicalUrl, classifyPostings } from './identity.mjs';
import { limitText } from './jobspy.mjs';

function jsonObject(value) {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}

async function existingIdentities(store) {
  // Older tracker rows can have human-written source evidence instead of JSON.
  const {jobs} = await store.read();
  return [...jobs].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map(({id, data}) => {
    const evidence = typeof data.sourceEvidence === 'string' ? jsonObject(data.sourceEvidence) : null;
    const text = value => value == null ? null : typeof value === 'string' ? value : JSON.stringify(value);
    return {
      id, company: data.company ?? null, role: data.role ?? null, url: data.url ?? null,
      requisition: data.requisition ?? null, location: data.location ?? null,
      stage: data.stage ?? 'Not applied', archived: data.archived === undefined ? null : data.archived === true,
      sourceEvidence: {
        board: text(evidence?.board ?? evidence?.site),
        postingId: text(evidence?.postingId ?? evidence?.id ?? evidence?.jobId ?? evidence?.job_id)
      }
    };
  });
}

function identify(posting) {
  const {board, postingId, company, role, url} = posting;
  const missing = [];
  if (!company.trim()) missing.push('company');
  if (!role.trim()) missing.push('role');
  const key = canonicalUrl(url);
  const id = postingId || (key ? createHash('sha1').update(key).digest('hex').slice(0, 16) : '');
  if (!id) missing.push('posting ID or URL');
  else if (`JS-${board}-${id}`.length > 100) missing.push('posting ID within the tracker limit');
  else if (url.length > 4000) missing.push('posting URL within the tracker limit');
  return missing.length
    ? {job: posting, status: 'missing required field', missing}
    : {job: {...posting, id: `JS-${board}-${id}`, stage: blankJob().stage}};
}

function importRow({job, status, match, scores}) {
  const {id, board, postingId, ...data} = job;
  if (status === 'possible duplicate') {
    const {company, title} = scores;
    const warning = `Possible duplicate of ${match.id} (company ${company.toFixed(2)}, title ${title.toFixed(2)}). Review before applying.`;
    data.sourceNotes = limitText([warning, data.sourceNotes].filter(Boolean).join('\n'));
    data.queue = 'Possible duplicate';
  }
  return {id, data};
}

function previewRow({job, status, match, scores, missing}) {
  return {
    board: job.board, company: job.company, role: job.role, url: job.url, status,
    ...(job.id && {id: job.id}),
    ...(match && {match: {id: match.id, stage: match.stage, archived: match.archived === true}}),
    ...(scores && {scores}),
    ...(missing && {missing})
  };
}

function* importChunks(candidates) {
  let rows = [], bytes = 2;
  for (const candidate of candidates) {
    const row = importRow(candidate);
    const size = Buffer.byteLength(JSON.stringify(row));
    if (rows.length && (bytes + 1 + size >= importRowsByteLimit || rows.length === 10000)) {
      yield {rows, bytes};
      rows = []; bytes = 2;
    }
    bytes += size + Number(rows.length > 0);
    rows.push(row);
  }
  if (rows.length) yield {rows, bytes};
}

async function importChunk(service, command) {
  try {
    return await service.mutate(command, 'agent');
  } catch (error) {
    if (error instanceof TrackerError) throw error;
    // The store may have saved the import before the error surfaced; a retry with the same requestId is safe.
    return service.mutate(command, 'agent');
  }
}

export async function intakeDiscoveries(store, {postings, boards}, {write = false, importPossibleDuplicates = true} = {}) {
  const identified = postings.map(identify);
  const valid = identified.filter(row => !row.missing).map(row => row.job);
  const classified = classifyPostings(valid, await existingIdentities(store)).values();
  const rows = identified.map(row => row.missing ? row : classified.next().value);
  const candidates = rows.filter(row => row.status === 'new' || (importPossibleDuplicates && row.status === 'possible duplicate'));
  let imported = 0;
  let skippedExisting = rows.filter(row => row.status === 'exact match').length;
  const chunks = [];
  if (write) {
    const service = tracker(store);
    for (const {rows, bytes} of importChunks(candidates)) {
      const requestId = randomUUID();
      const chunk = {requestId, rows: rows.length, bytes};
      try {
        const result = await importChunk(service, {action: 'import-rows', requestId, rows});
        imported += result.imported;
        skippedExisting += result.skipped;
        chunks.push({...chunk, ...result});
      } catch (error) {
        chunks.push({...chunk, error: error instanceof TrackerError ? error.message : 'Import could not be confirmed.'});
      }
    }
  }
  return {mode: write ? 'import' : 'dry run', rows: rows.map(previewRow), summary: {imported, skippedExisting}, boards, chunks};
}
