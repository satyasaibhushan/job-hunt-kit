import { columnFor, isActionable, isClosed, movePatch } from './board.mjs';
import { shiftDay } from './today.mjs';

export const presets = {
  applied: 'Applied', reply: 'Reply', follow: 'Followed up', interview: 'Interview', offer: 'Offer',
  closed: 'Closed', note: 'Note'
};
export const interviewTypes = {Screen: 'Recruiter screen', Assessment: 'Assessment', Interview: 'Interviewing'};
export const closeOutcomes = {
  Rejected: {stage: 'Rejected', kind: 'rejected', title: 'Rejected'},
  Withdrew: {stage: 'Withdrawn', kind: 'withdrawn', title: 'Withdrew'},
  'No response': {stage: 'Rejected', kind: 'closed', title: 'Closed after no response'}
};
const beforeApplying = job => ['saved', 'preparing'].includes(columnFor(job.stage)?.key);
export function presetsFor(job) {
  if (typeof job === 'string') job = {stage: job};
  if (isClosed(job)) return ['note'];
  if (beforeApplying(job)) return ['applied', 'closed', 'note'];
  return ['reply', 'follow', 'interview', ...(job.stage === 'Interviewing' || job.stage === 'Recruiter screen' ? ['offer'] : []), 'closed', 'note'];
}
export function primaryPreset(job) {
  if (isClosed(job)) return 'note';
  if (beforeApplying(job)) return 'applied';
  return job.stage === 'Applied' ? 'reply' : 'note';
}
export function doneAction(job) {
  if (job.stage === 'Applied') return {preset: 'follow', title: job.nextAction, done: true};
  const round = job.nextAction?.match(/^Attend (.+)$/i)?.[1];
  if (round && ['assessment', 'interviewing'].includes(columnFor(job.stage)?.key)) {
    return {preset: 'note', title: `${round} done`, kind: job.stage === 'Assessment' ? 'assessment' : 'interview', stage: 'Awaiting decision', completedRound: true, done: true};
  }
  const kind = {Assessment: 'assessment', 'Recruiter screen': 'interview', Interviewing: 'interview'}[job.stage];
  return {preset: 'note', title: job.nextAction, kind, done: true};
}
export function dropAction(stage) {
  if (stage === 'Applied') return {preset: 'applied', stage};
  if (Object.values(interviewTypes).includes(stage)) return {preset: 'interview', type: Object.keys(interviewTypes).find(type => interviewTypes[type] === stage), stage};
  if (stage === 'Offer') return {preset: 'offer', stage};
  if (stage === 'Rejected' || stage === 'Withdrawn') return {preset: 'closed', outcome: stage === 'Withdrawn' ? 'Withdrew' : 'Rejected'};
  return {preset: 'note', stage, title: `Moved to ${stage}`};
}

export function logDefaults(job, preset, today, options = {}) {
  const date = options.date || today;
  const values = {
    date, title: '', detail: '', lesson: '', source: '', stage: job.stage,
    nextAction: job.nextAction ?? '', nextActionDate: job.nextActionDate ?? '',
    type: options.type ?? 'Interview', when: '', round: '', outcome: options.outcome ?? 'Rejected', reason: ''
  };
  let defaults;
  switch (preset) {
    case 'applied':
      defaults = {title: 'Applied', stage: 'Applied', nextAction: 'Follow up on the application', nextActionDate: shiftDay(date, 14)};
      break;
    case 'reply':
      defaults = {title: 'Recruiter replied', nextAction: '', nextActionDate: ''};
      break;
    case 'follow': {
      const step = isActionable(job.nextAction) ? job.nextAction : 'Follow up on the application';
      defaults = {title: isActionable(job.nextAction) ? job.nextAction : 'Followed up', nextAction: step, nextActionDate: shiftDay(date, 7)};
      break;
    }
    case 'interview':
      defaults = {title: 'Interview scheduled', stage: interviewTypes[values.type], nextAction: '', nextActionDate: ''};
      break;
    case 'offer':
      defaults = {title: 'Offer received', stage: 'Offer', nextAction: 'Reply to the offer', nextActionDate: shiftDay(date, 3)};
      break;
    case 'closed':
      defaults = {...closeOutcomes[values.outcome], nextAction: '', nextActionDate: ''};
      break;
  }
  return {...values, ...defaults, ...(options.completedRound && {nextAction: '', nextActionDate: ''}),
    ...(options.stage && {stage: options.stage}), ...(options.title && {title: options.title.slice(0, 140)})};
}

const kinds = {applied: 'applied', reply: 'message-in', follow: 'follow-up', offer: 'offer', note: 'note'};

export function logPatch(job, preset, values, today) {
  if (!Array.isArray(job.timeline)) throw new Error('Load the full timeline before saving.');
  const date = values.date || today;
  const outcome = closeOutcomes[values.outcome];
  const kind = preset === 'closed' ? outcome.kind
    : preset === 'interview' ? (values.type === 'Assessment' ? 'assessment' : 'interview')
    : values.kind || kinds[preset];
  const entry = {date, kind, title: values.title.trim()};
  for (const key of ['detail', 'lesson', 'source']) {
    const text = values[key]?.trim();
    if (text) entry[key] = text;
  }
  const patch = {timeline: [...job.timeline, entry]};
  const stage = preset === 'closed' ? outcome.stage : preset === 'interview' ? interviewTypes[values.type] : values.stage || job.stage;
  if (stage !== job.stage || (job.archived && values.reopen)) Object.assign(patch, movePatch(job, stage));
  if (preset === 'applied') patch.appliedAt = date;
  if (['reply', 'interview', 'offer'].includes(preset)) patch.lastContactAt = date;
  if (preset === 'closed') {
    Object.assign(patch, {closedAt: date, closeReason: values.reason.trim(), nextAction: '', nextActionDate: ''});
  } else if (preset !== 'note' || values.nextChanged) {
    patch.nextAction = values.nextAction.trim();
    patch.nextActionDate = preset === 'interview' ? values.when : values.nextActionDate;
  }
  return patch;
}

const fields = ('company role url requisition location channel queue stage nextAction nextActionDate notes contact resumeVersion description companyWebsite companySummary employmentType experience skills responsibilities requirements postedAtText sourceNotes sourceEvidence pay checkedAt appliedAt lastContactAt advancedAt closedAt closedFrom closeReason shortlisted archived starred timeline').split(' ');
const defaultValue = field => field === 'timeline' ? [] : ['shortlisted', 'archived', 'starred'].includes(field) ? false : '';

function sameValue(left, right) {
  if (left === right) return true;
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  return left.every((entry, index) => Object.keys(entry).length === Object.keys(right[index]).length &&
    Object.entries(entry).every(([key, value]) => right[index][key] === value));
}

export function undoPatch(before, after) {
  const patch = {};
  for (const field of fields) {
    // Slim reads omit long text and carry only excerpts of experience and close reason.
    // The quick writes never change those fields. Always use full data for composer undo.
    if (before.slim && (!Object.hasOwn(before, field) || field === 'experience' || field === 'closeReason')) continue;
    const value = before[field] ?? defaultValue(field);
    if (!sameValue(value, after[field] ?? defaultValue(field))) patch[field] = value;
  }
  return patch;
}
