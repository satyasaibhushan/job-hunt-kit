import { parse } from 'csv-parse/sync';
import { stringify } from 'csv-stringify/sync';
import { profileLocale } from '../profile.mjs';
export const stages = ['Not applied', 'Preparing', 'Referral requested', 'Referred', 'Applied', 'Recruiter screen', 'Assessment', 'Interviewing', 'Awaiting decision', 'Offer', 'Accepted', 'Rejected', 'Withdrawn'];
// Stages after Applied mean the employer moved the application forward.
export const advancedStages = ['Recruiter screen', 'Assessment', 'Interviewing', 'Awaiting decision', 'Offer', 'Accepted'];
export const closingStages = ['Rejected', 'Withdrawn'];
export const fields = {
  company: 'Employer', role: 'Role', url: 'Exact source URL', requisition: 'Requisition / posting ID',
  location: 'Location / mode', channel: 'Source type', queue: 'Queue', stage: 'Application stage (edit here)',
  nextAction: 'Next action', nextActionDate: 'Next action date (edit here)', notes: 'Your notes (edit here)',
  contact: 'Contact', resumeVersion: 'Resume version', description: 'Saved job description',
  companyWebsite: 'Company website', companySummary: 'Company summary', employmentType: 'Employment type',
  experience: 'Experience wording', skills: 'Skills', responsibilities: 'Responsibilities', requirements: 'Requirements',
  postedAtText: 'Posted date (source text)', sourceNotes: 'Source notes', sourceEvidence: 'Source provenance / evidence',
  pay: 'Published pay (original)', checkedAt: 'Checked date (UTC)', appliedAt: 'Applied date', lastContactAt: 'Last contact date',
  advancedAt: 'Moved forward date', closedAt: 'Closed date', closedFrom: 'Closed at stage', closeReason: 'Close reason',
  shortlisted: 'Shortlisted', archived: 'Archived', starred: 'Starred', timeline: 'Timeline'
};
const booleanFields = ['shortlisted', 'archived', 'starred'];
// The application history. The only list field: a patch replaces the whole array, and versioning guards concurrent writers.
export const timelineKinds = ['applied', 'message-in', 'message-out', 'follow-up', 'assessment', 'interview', 'offer', 'rejected', 'withdrawn', 'closed', 'note'];
const timelineLimits = {date: 10, kind: 20, title: 140, detail: 2000, lesson: 1000, source: 500};
export const timelineMaxEntries = 200;
const textLimits = {closeReason: 30000, description: 100000, notes: 30000, companySummary: 30000, skills: 30000, responsibilities: 30000, requirements: 30000, sourceNotes: 30000, sourceEvidence: 30000};
export class TrackerError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
export function dateOnly(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
// The tracker's calendar day is the profile's locale.timeZone (the system zone when unset).
export function trackerToday(now = new Date(), timeZone = profileLocale().timeZone) {
  return new Intl.DateTimeFormat('en-CA', {timeZone, year: 'numeric', month: '2-digit', day: '2-digit'}).format(now);
}
// Milestone dates default to the day the move is recorded; an explicit date in the patch wins.
function stampMilestones(patch, current, today) {
  const stamped = {...patch};
  const from = current.stage ?? 'Not applied', to = patch.stage;
  if (to === undefined || to === from) return stamped;
  if (to === 'Applied') {
    stamped.appliedAt = patch.appliedAt || current.appliedAt || today;
    const timeline = patch.timeline ?? current.timeline ?? [];
    if (!timeline.some(entry => entry.kind === 'applied')) {
      stamped.timeline = validateTimeline([...timeline, {date: stamped.appliedAt, kind: 'applied', title: 'Applied', source: 'Stage moved in the tracker'}]);
    }
  }
  if (advancedStages.includes(to) && !current.advancedAt && !patch.advancedAt) stamped.advancedAt = today;
  if (closingStages.includes(to) && !closingStages.includes(from)) {
    if (!patch.closedAt) stamped.closedAt = today;
    if (!patch.closedFrom) stamped.closedFrom = from;
  }
  return stamped;
}
// Entries are stored sorted by date; Array.prototype.sort is stable, so same-day entries keep their written order.
export function validateTimeline(value) {
  if (!Array.isArray(value)) throw new TrackerError('timeline must be a list of entries.');
  if (value.length > timelineMaxEntries) throw new TrackerError(`timeline can hold at most ${timelineMaxEntries} entries.`);
  const entries = value.map((entry, index) => {
    const at = `timeline entry ${index + 1}`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new TrackerError(`${at} must be an object.`);
    for (const [key, text] of Object.entries(entry)) {
      if (!Object.hasOwn(timelineLimits, key)) throw new TrackerError(`${at}: unknown key ${key}.`);
      if (typeof text !== 'string') throw new TrackerError(`${at}: ${key} must be text.`);
      if (text.length > timelineLimits[key]) throw new TrackerError(`${at}: ${key} is too long.`);
    }
    if (!dateOnly(entry.date ?? '')) throw new TrackerError(`${at}: date must be a valid YYYY-MM-DD date.`);
    if (!timelineKinds.includes(entry.kind)) throw new TrackerError(`${at}: kind must be one of ${timelineKinds.join(', ')}.`);
    if (!entry.title?.trim()) throw new TrackerError(`${at}: title is required.`);
    return {...entry};
  });
  return entries.sort((a, b) => a.date.localeCompare(b.date));
}
export function validatePatch(patch, current = {}, today = trackerToday()) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new TrackerError('Provide a job object.');
  patch = {...patch};
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(fields, key)) throw new TrackerError(`Unknown field: ${key}`);
    if (key === 'timeline') {
      patch.timeline = validateTimeline(value);
    } else if (booleanFields.includes(key)) {
      if (typeof value !== 'boolean') throw new TrackerError(`${key} must be true or false.`);
    } else {
      if (typeof value !== 'string') throw new TrackerError(`${key} must be text.`);
      const limit = textLimits[key] ?? 4000;
      if (value.length > limit) throw new TrackerError(`${key} is too long.`);
    }
    if (['nextActionDate', 'appliedAt', 'lastContactAt', 'advancedAt', 'closedAt'].includes(key) && value && !dateOnly(value)) throw new TrackerError(`${key} must be a valid YYYY-MM-DD date.`);
    if (['url', 'companyWebsite'].includes(key) && value) {
      const label = key === 'url' ? 'job' : 'company website';
      let url;
      try { url = new URL(value); } catch { throw new TrackerError(`Use a complete http or https ${label} URL.`); }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new TrackerError(`Use a complete http or https ${label} URL without credentials.`);
    }
  }
  const data = {...blankJob(), ...current, ...stampMilestones(patch, current, today)};
  if (data.closedFrom && !stages.includes(data.closedFrom)) throw new TrackerError('closedFrom must be a valid stage.');
  if (!data.company?.trim() || !data.role?.trim()) throw new TrackerError('Company and role are required.');
  if (!stages.includes(data.stage)) throw new TrackerError('Choose a valid application stage.');
  if (data.nextActionDate && !data.nextAction?.trim()) throw new TrackerError('Add a next action before setting its date.');
  return data;
}
export function blankJob() {
  return {...Object.fromEntries(Object.keys(fields).map(k => [k, ''])), stage: 'Not applied', ...Object.fromEntries(booleanFields.map(k => [k, false])), timeline: []};
}
export function importCsv(csv) {
  let rows;
  try { rows = parse(csv, {columns: true, bom: true, skip_empty_lines: true}); }
  catch { throw new TrackerError('CSV could not be read. Check quotes and column counts.'); }
  if (!rows.length || rows.length > 10000) throw new TrackerError('Import between 1 and 10,000 rows.');
  const seen = new Set();
  return rows.map((source, index) => {
    const id = source['Record ID'];
    if (!id || id.length > 100 || seen.has(id)) throw new TrackerError(`Row ${index + 2}: Record ID must be present and unique.`);
    seen.add(id);
    const data = blankJob();
    for (const [field, column] of Object.entries(fields)) {
      if (source[column] === undefined) continue;
      if (booleanFields.includes(field)) {
        if (!['true', 'false', ''].includes(source[column])) throw new TrackerError(`Row ${index + 2}: ${column} must be true or false.`);
        data[field] = source[column] === 'true';
      } else if (field === 'timeline') {
        let entries = [];
        if (source[column] !== '') {
          try { entries = JSON.parse(source[column]); } catch { throw new TrackerError(`Row ${index + 2}: ${column} must be JSON text.`); }
        }
        try { data.timeline = validateTimeline(entries); } catch (error) { throw new TrackerError(`Row ${index + 2}: ${error.message}`); }
      } else data[field] = source[column];
    }
    // Research priority is separate from personal application progress.
    if (source.Shortlisted === undefined) data.shortlisted = source.Queue === 'Priority actions';
    // Historical research may have an action date without an action; preserve it in source.
    if (!data.nextAction) data.nextActionDate = '';
    // Validate as already current so an import never invents milestone dates.
    validatePatch(data, data);
    return {id, data, source};
  });
}
export const importRowsByteLimit = 3000000;
export function importRows(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 10000) throw new TrackerError('Import between 1 and 10,000 rows.');
  if (Buffer.byteLength(JSON.stringify(rows)) >= importRowsByteLimit) throw new TrackerError('Import rows must be under 3 MB.');
  const seen = new Set();
  return rows.map((row, index) => {
    const {id, data} = row ?? {};
    if (typeof id !== 'string' || !id.trim() || id.length > 100 || seen.has(id)) throw new TrackerError(`Row ${index + 1}: Record ID must be present and unique.`);
    seen.add(id);
    return {id, data: validatePatch(data, data), source: {}};
  });
}
export function exportCsv(jobs) {
  const rows = jobs.map(job => {
    const row = {...job.source, 'Record ID': job.id};
    for (const [field, column] of Object.entries(fields)) {
      if (field === 'timeline') row[column] = job.data.timeline?.length ? JSON.stringify(job.data.timeline) : '';
      else row[column] = booleanFields.includes(field) ? String(job.data[field] ?? false) : job.data[field] ?? '';
    }
    row['Tracker version'] = job.version;
    return row;
  });
  const columns = [...new Set(['Record ID', ...rows.flatMap(Object.keys), ...Object.values(fields), 'Tracker version'])];
  return stringify(rows, {header: true, columns});
}
export function viewJob(row) {
  return {id: row.id, ...blankJob(), ...row.data, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at};
}
