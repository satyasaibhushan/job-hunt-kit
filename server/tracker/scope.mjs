import { assessFit, fitSummary, fitTextLimits } from '../../site/tracker/fit.mjs';
import { applyRouteLabel } from '../../site/tracker/apply-route.mjs';
import { columns } from '../../site/tracker/board.mjs';

// Which rows a slim read returns. Research is the unshortlisted, untouched backlog; pipeline is everything else
// (board plus dismissed research). Tests check these conditions against viewOf in site/tracker/board.mjs,
// so the server split and the browser views cannot drift.
export const researchConditions = [
  {name: 'notArchived', test: job => job.archived !== true},
  {name: 'notShortlisted', test: job => job.shortlisted !== true},
  {name: 'notStarted', test: job => (job.stage ?? 'Not applied') === 'Not applied'}
];
export const scopes = ['pipeline', 'research'];
export function scopeOf(job) {
  return researchConditions.every(condition => condition.test(job)) ? 'research' : 'pipeline';
}
// Browser fields for cards, search, sorting and the overview. Long text loads with detail.
export const slimTextFields = ['company', 'role', 'stage', 'location', 'channel', 'queue', 'url', 'nextAction', 'nextActionDate', 'appliedAt', 'lastContactAt', 'advancedAt', 'closedAt', 'closedFrom'];
export const slimBooleanFields = ['shortlisted', 'archived', 'starred'];
export const closeReasonLimit = 300;
const fitStages = columns.filter(({key}) => ['saved', 'preparing'].includes(key)).flatMap(({stages}) => stages);
const text = value => typeof value === 'string' ? value : value == null ? '' : String(value);
// Counts characters like the code points of the visible text, not UTF-16 units.
const left = (value, limit) => {
  const string = text(value);
  return string.length <= limit ? string : [...string.slice(0, limit * 2)].slice(0, limit).join('');
};
const nonBlank = value => text(value).trim() || null;
function jsonObject(value) {
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}

// Projects a stored row ({id, data, source, version, created_at, updated_at}) to the bounded slim shape.
export function slimRow(row) {
  const data = row.data ?? {};
  const timeline = Array.isArray(data.timeline) ? data.timeline : null;
  const slim = {
    ...Object.fromEntries(slimTextFields.map(field => [field, text(data[field])])),
    ...Object.fromEntries(slimBooleanFields.map(field => [field, data[field] === true])),
    experience: left(data.experience, 80),
    closeReason: left(data.closeReason, closeReasonLimit),
    closeReasonTruncated: [...text(data.closeReason)].length > closeReasonLimit
  };
  const fitInputs = data.archived === true || fitStages.includes(data.stage ?? 'Not applied')
    ? {...Object.fromEntries(Object.entries(fitTextLimits).map(([field, limit]) => [field, data[field] == null ? null : left(data[field], limit)])), experience: data.experience ?? null}
    : null;
  const evidence = scopeOf(data) === 'research' && text(data.sourceEvidence).includes('"applyRoute"') ? jsonObject(data.sourceEvidence) : null;
  const route = evidence?.applyRoute;
  const source = row.source ?? {};
  let closureKind = null;
  if (data.stage === 'Rejected' && timeline) {
    closureKind = timeline.findLast(item => item?.date === data.closedAt && ['rejected', 'withdrawn', 'closed'].includes(item?.kind))?.kind ?? null;
  }
  const last = timeline?.at(-1);
  return {
    id: row.id, version: row.version, created_at: row.created_at, updated_at: row.updated_at, data: slim,
    fit_inputs: fitInputs,
    checked_at: data.checkedAt ?? null,
    apply_route: route == null ? null : typeof route === 'string' ? route : JSON.stringify(route),
    exclusion_reason: data.queue === 'Excluded' ? (() => {
      const reason = nonBlank(source['Fit gaps / exclusion reason']) ?? nonBlank(source['collector exclusion reasons']);
      return reason === null ? null : left(reason, 600);
    })() : null,
    duplicate_note: data.queue === 'Possible duplicate' && data.sourceNotes != null ? left(data.sourceNotes, 160) : null,
    timeline_count: timeline?.length ?? 0,
    timeline_last: last ? {date: last.date ?? null, kind: last.kind ?? null, title: last.title ?? null} : null,
    closure_kind: closureKind
  };
}
export function slimJob(row, today, screeningProfile) {
  const duplicateOf = row.duplicate_note?.match(/^Possible duplicate of (\S+) \(company /)?.[1];
  return {id: row.id, ...row.data,
    ...(row.fit_inputs && {fit: fitSummary(assessFit({...row.data, ...row.fit_inputs}, screeningProfile, today))}),
    ...(row.data.queue === 'Discovered' && row.checked_at ? {checkedAt: row.checked_at} : {}),
    ...(applyRouteLabel(row.apply_route) ? {applyRoute: row.apply_route} : {}),
    ...(duplicateOf ? {duplicateOf} : {}),
    ...(row.exclusion_reason ? {exclusionReason: row.exclusion_reason} : {}),
    ...(row.closure_kind ? {closureKind: row.closure_kind} : {}),
    timelineCount: row.timeline_count, timelineLast: row.timeline_last ?? null, slim: true, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at};
}
