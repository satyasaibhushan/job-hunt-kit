import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {stringify} from 'csv-stringify/sync';
import {fields, validatePatch, importCsv, trackerToday} from '../../../../server/tracker/model.mjs';
import {hash, jobId, save} from './wellfound.mjs';

const exec = promisify(execFile);
const normalized = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const protectedFields = ['notes', 'contact', 'resumeVersion', 'shortlisted', 'starred', 'archived'];
const parseEvidence = value => { try { return JSON.parse(value || '{}'); } catch { return {legacy: value}; } };
async function cli(...args) {
  const {stdout} = await exec(process.execPath, ['--env-file-if-exists=.env', 'scripts/tracker/cli.mjs', ...args], {maxBuffer: 64 * 1024 * 1024});
  return JSON.parse(stdout);
}

export function matchRecord(job, decision, jobs) {
  const exact = jobs.filter(row => {
    try { if (jobId(row.url) === job.id) return true; } catch {}
    return row.channel === 'Wellfound' && row.requisition === job.id ||
      Boolean(parseEvidence(row.sourceEvidence).wellfoundJobs?.[job.id]);
  });
  if (exact.length > 1) throw Error('Multiple exact tracker identities for ' + job.id);
  if (exact.length) return exact[0];
  const named = (decision.appliedCompany || []).filter(row => decision.reason.includes(row.id));
  const candidates = named.length ? jobs.filter(row => named.some(item => item.id === row.id)) : jobs.filter(row =>
    normalized(row.company) === normalized(job.company) && normalized(row.role) === normalized(job.role) &&
    normalized(job.description).length > 200 && normalized(row.description) === normalized(job.description));
  if (candidates.length > 1) throw Error('Ambiguous cross-source identity for ' + job.id);
  if (decision.action === 'skip' && !candidates.length) throw Error('Prior application record not found for ' + job.id);
  return candidates[0] || null;
}

export function recordData(job, decision, receipts) {
  const detail = job.detail || {};
  const attempts = receipts.filter(row => row.action === 'apply' && row.id === job.id);
  const applied = attempts.findLast(row => row.status === 'confirmed');
  const lastAttempt = applied || attempts.at(-1);
  const hidden = receipts.findLast(row => row.action === 'hide' && row.status === 'confirmed' && row.ids?.includes(job.id));
  let queue = 'Requirements review', nextAction = decision.reason, summary = 'Reviewed on Wellfound. ' + decision.reason;
  if (!job.complete) summary = 'Wellfound did not provide a full description. ' + decision.reason;
  if (decision.action === 'hide') { queue = 'Not relevant'; nextAction = ''; }
  if (decision.action === 'hold') queue = 'Referral hold';
  if (hidden) summary = 'Hidden on Wellfound at company level. ' + decision.reason;
  if (lastAttempt?.status === 'blocked') {
    queue = /location|relocat/i.test(lastAttempt.blocker) ? 'Location hold' : 'Application blocked';
    nextAction = lastAttempt.blocker;
    summary = 'Application not submitted. ' + lastAttempt.blocker;
  }
  if (lastAttempt?.status === 'uncertain') { queue = 'Verification hold'; nextAction = 'Check the live application state before retrying.'; }
  if (applied) {
    queue = 'Applied'; nextAction = '';
    summary = applied.externalUrl ? 'The employer application form confirmed submission.' : 'Wellfound accepted the application. Employer delivery has not been verified.';
  }
  const evidence = {
    jobId: job.id, url: job.url, companyId: String(detail.startup?.id || job.companyMetadata?.id || ''),
    companyUrl: job.companyUrl, logoUrl: job.logoUrl, capturedAt: job.detailCapturedAt || job.capturedAt,
    fullDescriptionCaptured: Boolean(job.complete), decision: decision.action, reason: decision.reason,
    referralCoverage: decision.referralCoverage, descriptionHash: hash(job.description || ''),
    application: lastAttempt ? {status: lastAttempt.status, blocker: lastAttempt.blocker, attemptedAt: lastAttempt.attemptedAt, verifiedAt: lastAttempt.verifiedAt, confirmation: lastAttempt.confirmation, holdObservation: lastAttempt.holdObservation, externalUrl: lastAttempt.externalUrl, resumeSha256: lastAttempt.resumeSha256} : null,
    hidden: hidden ? {companyId: hidden.companyId, verifiedAt: hidden.verifiedAt} : null
  };
  const data = {
    company: job.company, role: job.role, url: job.url, requisition: job.id, channel: 'Wellfound',
    stage: applied ? 'Applied' : 'Not applied', queue, nextAction,
    description: job.description || '', companySummary: detail.startup?.highConcept || '',
    location: [...(detail.locationNames || []), detail.remoteConfig?.kind || ''].filter(Boolean).join(', '),
    employmentType: detail.jobType || '', experience: detail.yearsExperienceMin == null ? '' : String(detail.yearsExperienceMin) + '+ years (source minimum)',
    skills: (detail.skills || []).map(item => item.displayName).join(', '), pay: detail.compensation || '',
    postedAtText: job.cardText?.match(/POSTED[^\n]*/)?.[0] || '', checkedAt: (job.detailCapturedAt || job.capturedAt).slice(0, 10),
    sourceNotes: summary, sourceEvidence: JSON.stringify({wellfoundJobs: {[job.id]: evidence}}),
    shortlisted: false, archived: false, starred: false
  };
  if (applied) data.appliedAt = trackerToday(new Date(applied.verifiedAt));
  validatePatch(data);
  return data;
}

export function enrichmentPatch(current, data) {
  const incoming = parseEvidence(data.sourceEvidence), prior = parseEvidence(current.sourceEvidence);
  const patch = {sourceEvidence: JSON.stringify({...prior, wellfoundJobs: {...prior.wellfoundJobs, ...incoming.wellfoundJobs}})};
  for (const field of ['description', 'companySummary', 'employmentType', 'experience', 'skills', 'pay', 'location', 'postedAtText']) {
    if (!current[field] && data[field]) patch[field] = data[field];
  }
  const line = data.sourceNotes;
  if (!current.sourceNotes?.includes(line)) patch.sourceNotes = [current.sourceNotes, line].filter(Boolean).join('\n');
  // Existing application progress, source priority and personal choices always survive research imports.
  if (current.stage === 'Not applied' && current.channel === 'Wellfound') {
    patch.queue = data.queue;
    if (!current.nextAction && data.nextAction) patch.nextAction = data.nextAction;
  }
  if (['Not applied', 'Preparing'].includes(current.stage) && data.stage === 'Applied') {
    patch.stage = 'Applied'; patch.queue = 'Applied'; patch.appliedAt = data.appliedAt;
  }
  validatePatch(patch, current);
  return patch;
}

export async function prepareCoverage(dir) {
  const read = async name => JSON.parse(await fs.readFile(path.join(dir, name)));
  const manifest = await read('manifest.json'), decisions = await read('decisions.json'), receipts = await read('receipts.json');
  if (!manifest.listComplete || decisions.length !== manifest.jobs.length) throw Error('Complete capture and reviewed decisions required');
  const fingerprint = hash({manifest, decisions, receipts});
  const planFile = path.join(dir, 'coverage-plan.json');
  try { const prior = await read('coverage-plan.json'); if (prior.fingerprint === fingerprint) return prior; throw Error('Coverage plan already exists for another snapshot; reconcile it before replacing'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const live = (await cli('list')).jobs;
  const plan = {fingerprint, preparedAt: new Date().toISOString(), mappings: [], updates: [], importCommand: null};
  const newRows = [], accumulated = new Map();
  for (const job of manifest.jobs) {
    const decision = decisions.find(row => row.id === job.id);
    if (!decision || decision.fingerprint !== hash(job)) throw Error('Stale decision for ' + job.id);
    const data = recordData(job, decision, receipts), current = matchRecord(job, decision, live);
    const id = current?.id || 'WF-' + job.id;
    if (!current && live.some(row => row.id === id)) throw Error('Record ID collision: ' + id);
    plan.mappings.push({jobId: job.id, id, existing: Boolean(current), expected: current ? null : data});
    if (!current) newRows.push({'Record ID': id, ...Object.fromEntries(Object.entries(data).map(([key, value]) => [fields[key], String(value)]))});
    else {
      const prior = accumulated.get(id), effective = {...current, ...prior?.patch};
      const patch = {...prior?.patch, ...enrichmentPatch(effective, data)};
      accumulated.set(id, {current, patch});
    }
  }
  for (const [id, {current, patch}] of accumulated) {
    const file = path.join(dir, 'coverage-update-' + id.replace(/[^a-zA-Z0-9_-]/g, '_') + '.json');
    await save(file, {action: 'update', requestId: randomUUID(), id, version: current.version, patch});
    plan.updates.push({file, id, protected: Object.fromEntries(protectedFields.map(field => [field, current[field]])), stage: current.stage});
  }
  if (newRows.length) {
    const columns = ['Record ID', ...Object.values(fields)], csv = stringify(newRows, {header: true, columns});
    importCsv(csv);
    plan.importCommand = path.join(dir, 'coverage-import.json');
    await save(plan.importCommand, {action: 'import', requestId: randomUUID(), csv});
  }
  await save(planFile, plan);
  return plan;
}

export async function executeCoverage(dir) {
  const plan = JSON.parse(await fs.readFile(path.join(dir, 'coverage-plan.json')));
  const [manifest, decisions, receipts] = await Promise.all(['manifest.json', 'decisions.json', 'receipts.json'].map(async name => JSON.parse(await fs.readFile(path.join(dir, name)))));
  if (hash({manifest, decisions, receipts}) !== plan.fingerprint) throw Error('Source snapshot changed after coverage preparation');
  if (plan.importCommand) await cli('command', plan.importCommand);
  if (new Set(plan.updates.map(update => update.id)).size !== plan.updates.length) throw Error('Updates must have distinct tracker IDs');
  for (let offset = 0; offset < plan.updates.length; offset += 2) {
    const outcomes = await Promise.allSettled(plan.updates.slice(offset, offset + 2).map(update => cli('command', update.file)));
    const failure = outcomes.find(outcome => outcome.status === 'rejected');
    if (failure) throw failure.reason;
    if (offset % 20 === 0) console.log(JSON.stringify({phase: 'tracker-enrichment',completed: Math.min(offset + 2, plan.updates.length),total: plan.updates.length}));
  }
  const after = (await cli('list')).jobs, byId = new Map(after.map(row => [row.id, row]));
  for (const mapping of plan.mappings) {
    const row = byId.get(mapping.id);
    if (!row || !parseEvidence(row.sourceEvidence).wellfoundJobs?.[mapping.jobId]) throw Error('Missing verified coverage for ' + mapping.jobId);
    if (mapping.expected) for (const key of ['description', 'stage', 'queue', 'url']) {
      if (row[key] !== mapping.expected[key]) throw Error('Imported field mismatch: ' + mapping.id + ' ' + key);
    }
  }
  for (const update of plan.updates) {
    const row = byId.get(update.id);
    for (const [key, value] of Object.entries(update.protected)) if (row[key] !== value) throw Error('Personal field changed: ' + update.id + ' ' + key);
    if (!['Not applied', 'Preparing'].includes(update.stage) && row.stage !== update.stage) throw Error('Application progress changed: ' + update.id);
  }
  const result = {verifiedAt: new Date().toISOString(), capturedJobsCovered: plan.mappings.length, newRecords: plan.mappings.filter(row => !row.existing).length, existingRecordsEnriched: plan.updates.length};
  await save(path.join(dir, 'coverage-verified.json'), result);
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode = 'prepare', dir] = process.argv.slice(2);
  if (!dir || !path.isAbsolute(dir) || !['prepare', 'execute'].includes(mode)) throw Error('Usage: coverage.mjs prepare|execute ABSOLUTE_RUN_DIR');
  const result = mode === 'execute' ? await executeCoverage(dir) : await prepareCoverage(dir);
  console.log(JSON.stringify(mode === 'prepare' ? {prepared: true, records: result.mappings.length, existing: result.updates.length, newRecords: result.mappings.filter(row => !row.existing).length} : result));
}
