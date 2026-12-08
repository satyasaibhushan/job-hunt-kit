// Board rules shared by the browser app and tests. Pure functions only: no DOM, no fetch.
// Stage names are the stored values; columns only group them for display and never rename them.
export const columns = [
  {key: 'saved', title: 'Saved', stages: ['Not applied']},
  {key: 'preparing', title: 'Preparing', stages: ['Preparing', 'Referral requested', 'Referred']},
  {key: 'applied', title: 'Applied', stages: ['Applied']},
  {key: 'assessment', title: 'Assessment', stages: ['Assessment']},
  {key: 'interviewing', title: 'Interviewing', stages: ['Recruiter screen', 'Interviewing']},
  {key: 'waiting', title: 'Waiting', stages: ['Awaiting decision']},
  {key: 'closed', title: 'Closed', stages: ['Rejected', 'Withdrawn']},
  {key: 'offer', title: 'Offer', stages: ['Offer', 'Accepted']}
];
export const closedStages = ['Rejected', 'Withdrawn'];

export function columnFor(stage) {
  return columns.find(column => column.stages.includes(stage)) ?? null;
}
// Hiding is a display preference only. Unknown keys are ignored and at least one column always shows.
export function visibleColumns(hiddenKeys) {
  const hidden = new Set(hiddenKeys ?? []);
  const shown = columns.filter(column => !hidden.has(column.key));
  return shown.length ? shown : columns;
}
export function isClosed(job) {
  return job.archived === true || closedStages.includes(job.stage);
}
// The board is the personal pipeline: imported research priority (shortlisted) or any recorded progress.
export function viewOf(job) {
  const stage = job.stage ?? 'Not applied';
  if (job.archived === true && stage === 'Not applied') return 'dismissed';
  if (job.shortlisted || stage !== 'Not applied') return 'board';
  return 'research';
}
export function dueState(job, today) {
  if (!job.nextActionDate) return null;
  if (job.nextActionDate < today) return 'overdue';
  if (job.nextActionDate === today) return 'today';
  return 'upcoming';
}
export function isDue(job, today) {
  const state = dueState(job, today);
  return state === 'overdue' || state === 'today';
}
const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function shortDate(iso, today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso ?? '')) return '';
  const [year, month, day] = iso.split('-').map(Number);
  const sameYear = today && today.slice(0, 4) === iso.slice(0, 4);
  return `${day} ${monthNames[month - 1]}${sameYear ? '' : ` ${year}`}`;
}
export function daysBetween(from, to) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
}
export function initials(company) {
  const words = (company ?? '').trim().split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word));
  if (!words.length) return '?';
  if (words.length === 1) return words[0].replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}
// Logos come only from the cached manifest keyed by employer name. Nothing is guessed from URLs.
export function logoFor(company, manifest) {
  if (!manifest || !company) return null;
  const direct = manifest[company];
  if (direct) return direct;
  const wanted = company.trim().toLowerCase();
  const key = Object.keys(manifest).find(name => name.toLowerCase() === wanted);
  return key ? manifest[key] : null;
}
export function hue(company) {
  let hash = 0;
  for (const char of company ?? '') hash = (hash * 31 + char.codePointAt(0)) % 360;
  return hash;
}
// Fields a slim list read carries (server/tracker/scope.mjs builds the same list; a test keeps them equal).
// The edit form keeps every other field disabled until the full role has loaded, so a save can never blank it.
export const slimFields = ['company', 'role', 'stage', 'location', 'channel', 'queue', 'url', 'nextAction', 'nextActionDate', 'appliedAt', 'lastContactAt', 'advancedAt', 'closedAt', 'closedFrom', 'shortlisted', 'archived', 'starred'];
export function editableBeforeDetail(job, field) {
  if (job?.slim !== true) return true;
  if (field === 'closeReason') return job.closeReasonTruncated !== true;
  return slimFields.includes(field);
}
export function dueLabel(job, today) {
  const state = dueState(job, today);
  if (state === 'overdue') { return `${daysBetween(job.nextActionDate, today)}d overdue`; }
  if (state === 'today') return 'Due today';
  if (state === 'upcoming') return `Due ${shortDate(job.nextActionDate, today)}`;
  return '';
}
// Search runs over the slim fields only, so it never depends on long text that loads with detail.
export function matches(job, search) {
  const needle = search.trim().toLowerCase();
  if (!needle) return true;
  return [job.company, job.role, job.location, job.queue, job.channel, job.nextAction].join(' ').toLowerCase().includes(needle);
}
// Sorting. Every list defaults to most recently updated; starring never reorders.
const updatedTime = job => { const time = Date.parse(job.updatedAt ?? ''); return Number.isNaN(time) ? 0 : time; };
export function byUpdated(a, b) {
  return updatedTime(b) - updatedTime(a) || String(a.id).localeCompare(String(b.id));
}
// Dated next steps first, soonest first; undated ones follow by recency.
export function byNextStep(a, b) {
  const dated = job => (job.nextAction && job.nextActionDate) ? job.nextActionDate : '';
  const x = dated(a), y = dated(b);
  if (x && y) return x.localeCompare(y) || byUpdated(a, b);
  if (x || y) return x ? -1 : 1;
  return byUpdated(a, b);
}
// A move changes only what the chosen stage requires. Moving back to Saved keeps the role on the board.
export function movePatch(job, stage) {
  const patch = {stage};
  if (stage === 'Not applied' && !job.shortlisted) patch.shortlisted = true;
  if (job.archived && !closedStages.includes(stage)) patch.archived = false;
  return patch;
}
export function describeChange(field, change, labels) {
  const label = labels[field] ?? field;
  if (field === 'timeline') return describeTimelineChange(change);
  if (['notes', 'description', 'sourceNotes', 'sourceEvidence'].includes(field)) return `${label} updated`;
  if (typeof change.after === 'boolean') return `${label}: ${change.after ? 'yes' : 'no'}`;
  const before = change.before ? String(change.before) : '';
  const after = change.after ? String(change.after) : '';
  if (!before) return `${label} set to ${after}`;
  if (!after) return `${label} cleared (was ${before})`;
  return `${label}: ${before} → ${after}`;
}
const entries = n => n === 1 ? '1 timeline entry' : `${n} timeline entries`;
function describeTimelineChange(change) {
  const before = Array.isArray(change.before) ? change.before.length : 0;
  const after = Array.isArray(change.after) ? change.after.length : 0;
  if (after > before) return `Added ${entries(after - before)}`;
  if (after < before) return `Removed ${entries(before - after)}`;
  return 'Timeline entry edited';
}

// Overview: where every sent application stands. Research rows and roles still being prepared are not applications.
export const flowRows = [
  {key: 'applied', title: 'Applied', stages: ['Applied'], hereLabel: 'no reply yet'},
  {key: 'process', title: 'In process', stages: ['Recruiter screen', 'Assessment', 'Interviewing'], hereLabel: 'in rounds now'},
  {key: 'awaiting', title: 'Awaiting decision', stages: ['Awaiting decision'], hereLabel: 'waiting on them'},
  {key: 'offer', title: 'Offer', stages: ['Offer', 'Accepted'], hereLabel: 'on the table'}
];
const flowIndex = stage => flowRows.findIndex(row => row.stages.includes(stage));
// The furthest stage a role reached: where it closed, otherwise where it is now.
// A rejection with no recorded stage still means something was sent; a withdrawal only counts if an applied date says so.
export function furthestStage(job) {
  if (!closedStages.includes(job.stage)) return job.stage;
  if (job.closedFrom) return job.closedFrom;
  return job.stage === 'Rejected' || job.appliedAt ? 'Applied' : '';
}
export function isApplication(job) {
  return flowIndex(furthestStage(job)) >= 0;
}
export function hasHeardBack(job) {
  if (job.lastContactAt || flowIndex(furthestStage(job)) > 0) return true;
  if (job.stage !== 'Rejected') return false;
  // No response uses the Rejected stage, with a different recorded closure kind.
  const closure = job.timeline?.findLast(item => item.date === job.closedAt && closingKinds.includes(item.kind))?.kind ?? job.closureKind;
  return closure !== 'closed';
}
// Most recent closure first so the latest lesson is on top.
export function byClosed(a, b) {
  return (b.closedAt || '').localeCompare(a.closedAt || '') || byUpdated(a, b);
}
export function share(part, whole) {
  if (!whole || !part) return '';
  const percent = part / whole * 100;
  return percent < 1 ? '<1%' : `${Math.round(percent)}%`;
}
export function pipeline(jobs, researchCount = null) {
  const applications = jobs.filter(isApplication);
  const rows = flowRows.map((row, index) => {
    const reached = applications.filter(job => flowIndex(furthestStage(job)) >= index);
    const here = reached.filter(job => !closedStages.includes(job.stage) && row.stages.includes(job.stage));
    const movedOn = reached.filter(job => flowIndex(furthestStage(job)) > index);
    const exits = [];
    for (const job of reached.filter(job => closedStages.includes(job.stage) && flowIndex(furthestStage(job)) === index)) {
      const from = job.closedFrom || '';
      const exit = exits.find(e => e.stage === job.stage && e.from === from) ?? exits[exits.push({stage: job.stage, from, count: 0}) - 1];
      exit.count++;
    }
    exits.sort((a, b) => closedStages.indexOf(a.stage) - closedStages.indexOf(b.stage) || a.from.localeCompare(b.from));
    const accepted = row.key === 'offer' ? here.filter(job => job.stage === 'Accepted').length : 0;
    return {...row, reached: reached.length, here: here.length - accepted, accepted, movedOn: movedOn.length, exits};
  });
  const sent = applications.length;
  const heardBack = applications.filter(hasHeardBack).length;
  const closed = jobs.filter(job => closedStages.includes(job.stage));
  const appliedDates = applications.map(job => job.appliedAt).filter(Boolean).sort();
  return {
    sent, heardBack, silent: sent - heardBack, movedForward: rows[1].reached, awaiting: rows[2].here, offers: rows[3].reached,
    rejected: closed.filter(job => job.stage === 'Rejected' && isApplication(job)).length,
    withdrawn: closed.filter(job => job.stage === 'Withdrawn' && isApplication(job)).length,
    rows, firstAppliedAt: appliedDates[0] ?? '',
    preparing: jobs.filter(job => viewOf(job) === 'board' && !isClosed(job) && !isApplication(job)).length,
    // Slim pipeline reads leave research rows on the server; the caller passes their count instead.
    research: researchCount ?? jobs.filter(job => viewOf(job) === 'research').length,
    log: closed.sort(byClosed)
  };
}

// Dates and ages use the profile's calendar zone (locale.timeZone in screening-profile.json). The app sets it at
// startup; undefined means the system zone.
let calendarZone;
export function setCalendarZone(timeZone) { calendarZone = timeZone || undefined; }
// A date-only value is already a calendar day and passes through; a timestamp is read in the calendar zone.
export function calendarDate(value, timeZone = calendarZone) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const time = Date.parse(value + 'T00:00:00Z');
    return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value ? value : '';
  }
  const time = Date.parse(value ?? '');
  if (Number.isNaN(time)) return '';
  return new Intl.DateTimeFormat('en-CA', {timeZone, year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date(time));
}
// Timeline. Recorded entries are what someone wrote down; derived items are read from dates, stage events and dated
// note lines so older roles still show their history. Nothing here invents a lesson.
export const timelineKindLabels = {
  applied: 'Applied', 'message-in': 'Reply', 'message-out': 'Message sent', 'follow-up': 'Follow-up', assessment: 'Assessment',
  interview: 'Interview', offer: 'Offer', rejected: 'Rejected', withdrawn: 'Withdrawn', closed: 'Closed', note: 'Note'
};
// Dot colour families for the rail.
export function kindFamily(kind) {
  if (['rejected', 'withdrawn', 'closed'].includes(kind)) return 'bad';
  if (['applied', 'message-in', 'message-out', 'follow-up', 'assessment', 'interview', 'offer', 'stage'].includes(kind)) return 'progress';
  if (kind === 'next') return 'next';
  return 'neutral';
}
const stageKinds = {Applied: 'applied', Assessment: 'assessment', 'Recruiter screen': 'interview', Interviewing: 'interview', Offer: 'offer', Accepted: 'offer', Rejected: 'rejected', Withdrawn: 'withdrawn'};
const closingKinds = ['rejected', 'withdrawn', 'closed'];
const noteLine = /^(\d{4}-\d{2}-\d{2})[:\s]\s*(.*)$/;
function entry(date, kind, title, origin, extra = {}) {
  return {date, kind, title, detail: extra.detail ?? '', lesson: extra.lesson ?? '', source: extra.source ?? '', origin, ...(extra.index === undefined ? {} : {index: extra.index})};
}
// Builds the rail for one job. Works on a slim job too: it then uses timelineLast in place of the full array.
export function timelineItems(job, events = []) {
  const recorded = Array.isArray(job.timeline)
    ? job.timeline.map((item, index) => entry(item.date, item.kind, item.title, 'recorded', {...item, index}))
    : job.timelineLast ? [entry(job.timelineLast.date, job.timelineLast.kind, job.timelineLast.title, 'recorded')] : [];
  const derived = [];
  const created = calendarDate(job.createdAt);
  if (created) derived.push(entry(created, 'added', 'Added to tracker', 'derived'));
  // Events arrive newest first; walk them oldest first so same-day moves read in order.
  for (const event of [...events].reverse()) {
    const changes = event.changes?.fields;
    const stage = changes?.stage?.after;
    const date = calendarDate(event.created_at);
    // The event composer already recorded the move, possibly on a different day than the save.
    const timeline = changes?.timeline;
    if (!stage || !date || (timeline?.after?.length > (timeline?.before?.length ?? 0))) continue;
    derived.push(entry(date, stageKinds[stage] ?? 'stage', `Moved to ${stage}`, 'derived'));
  }
  const all = () => [...recorded, ...derived];
  const covered = (date, kinds) => all().some(item => item.date === date && kinds.includes(item.kind));
  if (job.appliedAt && !covered(job.appliedAt, ['applied'])) derived.push(entry(job.appliedAt, 'applied', 'Applied', 'derived'));
  if (job.advancedAt && !covered(job.advancedAt, ['assessment', 'interview', 'offer', 'stage', 'message-in'])) derived.push(entry(job.advancedAt, 'stage', 'Moved forward', 'derived'));
  if (job.closedAt) {
    const kind = stageKinds[job.stage] && closingKinds.includes(stageKinds[job.stage]) ? stageKinds[job.stage] : 'closed';
    const detail = [job.closedFrom ? `Closed at ${job.closedFrom}.` : '', job.closeReason ?? ''].filter(Boolean).join(' ');
    // A same-day stage move already marks the close; give it the reason instead of adding a second item.
    const move = derived.find(item => item.date === job.closedAt && closingKinds.includes(item.kind));
    if (move) move.detail ||= detail;
    else if (!covered(job.closedAt, closingKinds)) derived.push(entry(job.closedAt, kind, timelineKindLabels[kind], 'derived', {detail}));
  }
  if (job.lastContactAt && !recorded.some(item => item.date === job.lastContactAt)) derived.push(entry(job.lastContactAt, 'contact', 'Last contact', 'derived'));
  for (const line of (job.notes ?? '').split('\n')) {
    const match = line.trim().match(noteLine);
    if (!match || !calendarDate(match[1]) || !match[2].trim()) continue;
    const text = match[2].trim();
    // A note is one paragraph; splitting it into title and detail cut sentences in half.
    derived.push(entry(match[1], 'note', text, 'derived'));
  }
  // A recorded entry wins over a derived one of the same kind on the same date.
  const kept = derived.filter(item => !recorded.some(other => other.date === item.date && other.kind === item.kind));
  const items = [...recorded, ...kept].sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'added' ? -1 : b.kind === 'added' ? 1 : 0));
  const action = job.nextAction?.trim();
  if (action && !isClosed(job)) items.push(entry(job.nextActionDate ?? '', 'next', action, 'pending'));
  return items;
}
// Bookkeeping lines (duplicates, waiting notes) are not something to do, so cards hide them; the modal keeps the text.
const bookkeeping = /^\s*(duplicate of|canonical|do not apply|already applied|awaiting|await|wait for)\b/i;
export function isActionable(text) {
  const value = (text ?? '').trim();
  return value !== '' && !bookkeeping.test(value);
}
// A derived prompt for silent applications. It is never stored; the card shows it apart from a real next step.
export function staleHint(job, today) {
  if (job.stage !== 'Applied' || isActionable(job.nextAction) || job.lastContactAt || !job.appliedAt) return '';
  const days = daysBetween(job.appliedAt, today);
  return days >= 14 ? `No reply in ${days}d, follow up?` : '';
}
// Rail items that only record tracker bookkeeping; the modal folds them into one disclosure.
export function isTrackerUpdate(item) {
  return item.origin === 'derived' && ['added', 'stage'].includes(item.kind);
}
// Newest first for the modal, with the pending next step kept apart for the summary line.
export function railOrder(items) {
  const pending = items.find(item => item.origin === 'pending') ?? null;
  const past = items.filter(item => item.origin !== 'pending').reverse();
  const shown = past.filter(item => !isTrackerUpdate(item));
  // On the newest date an outcome (rejected, reply, interview) says more than a same-day note or contact date.
  const newest = shown[0] ?? past[0] ?? null;
  const latest = shown.find(item => item.date === newest?.date && !['note', 'contact'].includes(item.kind)) ?? newest;
  return {pending, latest, shown, updates: past.filter(isTrackerUpdate)};
}

// Card display text. Stored values stay as written; these only shape what a card or row shows.
// Agents filled closeReason with placeholders when the employer said nothing, so those count as absent.
const placeholderReason = /^\s*no (reason|feedback|response)\b/i;
const reasonLabel = /^\s*(?:(?:employer|recruiter|company)[- ]stated(?: reason)?|stated reason|reason)\s*:\s*/i;
export function displayReason(job) {
  const reason = (job?.closeReason ?? '').trim();
  if (!reason || placeholderReason.test(reason)) return '';
  return reason.replace(reasonLabel, '').trim();
}
// URLs with a scheme, www. hosts, or bare host/path forms such as forms.gle/abc. A bare domain without a path
// (Example.com) is left alone because it is usually a company name.
const urlPattern = /\b(?:https?:\/\/|www\.)[^\s<>"']+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s<>"']*/gi;
// Splits text into plain and link parts. Closing punctuation after a URL belongs to the sentence, not the link.
export function linkParts(text) {
  const parts = [];
  const source = text ?? '';
  let last = 0;
  for (const match of source.matchAll(urlPattern)) {
    const url = match[0].replace(/[.,;:!?)\]}]+$/, '');
    if (!url) continue;
    if (match.index > last) parts.push({text: source.slice(last, match.index)});
    parts.push({text: url, href: /^https?:\/\//i.test(url) ? url : `https://${url}`});
    last = match.index + url.length;
  }
  if (last < source.length) parts.push({text: source.slice(last)});
  return parts;
}
export function displayAction(text) {
  return linkParts(text).filter(part => !part.href).map(part => part.text).join('')
    .replace(/\(\s*\)|\[\s*\]|\{\s*\}/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?)])/g, '$1')
    .replace(/[\s,;:.(\[{-]+$/, '')
    .trim();
}
// Work mode words as sources write them; "Permanent remote" and similar qualifiers belong to the mode.
const modePattern = /\b(?:(?:permanent(?:ly)?|fully|100%)\s+)?(on[- ]?site|in[- ]office|hybrid|remote)\b/i;
const modeNames = {hybrid: 'Hybrid', remote: 'Remote'};
export function displayFact(value) {
  const text = String(value ?? '').trim();
  return /^(?:unknown|not (?:listed|provided|stated|specified)|n\/a)$/i.test(text) ? '' : text;
}

export function displayChannel(channel) {
  return displayFact(channel?.replace(/^Aggregator:\s*/i, ''));
}

export function displayPlace(location) {
  const edges = /^[\s,;|•·/-]+|[\s,;|•·/-]+$/g;
  const text = displayFact(location?.replace(/[;,]?\s*\bmode unknown\b/gi, '').replace(edges, ''));
  const match = text.match(modePattern);
  if (!match) return text;
  const mode = modeNames[match[1].toLowerCase()] ?? 'On-site';
  const place = (text.slice(0, match.index) + ' ' + text.slice(match.index + match[0].length))
    .replace(/\(\s*\)|\[\s*\]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,)\]])/g, '$1')
    .replace(edges, '');
  return place ? `${place} · ${mode}` : mode;
}
