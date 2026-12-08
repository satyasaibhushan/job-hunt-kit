import test from 'node:test';
import assert from 'node:assert/strict';
import { columns, visibleColumns, columnFor, viewOf, initials, logoFor, movePatch, describeChange, pipeline, share, byUpdated, byNextStep, slimFields, editableBeforeDetail, matches, timelineItems, kindFamily, timelineKindLabels, displayReason, displayAction, displayPlace, linkParts, isActionable, staleHint, railOrder, isTrackerUpdate, calendarDate } from '../site/tracker/board.mjs';
import { scopeOf, slimTextFields, slimBooleanFields } from '../server/tracker/scope.mjs';
import { stages, timelineKinds } from '../server/tracker/model.mjs';

const job = extra => ({company: 'Acme', role: 'Engineer', stage: 'Not applied', shortlisted: false, archived: false, nextAction: '', nextActionDate: '', ...extra});

test('each stage has one lane and Closed sits before Offer', () => {
  for (const stage of stages) {
    const homes = columns.filter(column => column.stages.includes(stage)).length;
    assert.equal(homes, 1, stage);
  }
  assert.equal(columnFor('Rejected').key, 'closed');
  assert.equal(columnFor('Withdrawn').key, 'closed');
});

test('hidden columns are left out, but the board never hides every column', () => {
  assert.deepEqual(visibleColumns(['saved', 'closed', 'nope']).map(c => c.key), ['preparing', 'applied', 'assessment', 'interviewing', 'waiting', 'offer']);
  assert.equal(visibleColumns(columns.map(c => c.key)).length, columns.length);
  assert.equal(visibleColumns(undefined).length, columns.length);
});

test('imported research stays out of the board until saved or moved', () => {
  assert.equal(viewOf(job()), 'research');
  assert.equal(viewOf(job({shortlisted: true})), 'board');
  assert.equal(viewOf(job({stage: 'Applied'})), 'board');
  assert.equal(viewOf(job({stage: 'Rejected'})), 'board');
  assert.equal(viewOf(job({stage: 'Rejected', archived: true})), 'board');
  assert.equal(viewOf(job({archived: true})), 'dismissed');
  assert.equal(viewOf(job({stage: 'Withdrawn'})), 'board');
  assert.equal(viewOf(job({stage: 'Applied', archived: true})), 'board');
});

test('a move only changes what the target stage needs', () => {
  assert.deepEqual(movePatch(job({stage: 'Applied'}), 'Interviewing'), {stage: 'Interviewing'});
  assert.deepEqual(movePatch(job({stage: 'Applied'}), 'Not applied'), {stage: 'Not applied', shortlisted: true});
  assert.deepEqual(movePatch(job({shortlisted: true, stage: 'Applied'}), 'Not applied'), {stage: 'Not applied'});
  assert.deepEqual(movePatch(job({stage: 'Applied', archived: true}), 'Interviewing'), {stage: 'Interviewing', archived: false});
  assert.deepEqual(movePatch(job({stage: 'Applied', archived: true}), 'Rejected'), {stage: 'Rejected'});
});

test('every list defaults to most recently updated, and starring never reorders', () => {
  const list = [job({id: 'a', company: 'A', updatedAt: '2026-11-01T10:00:00Z', starred: true}), job({id: 'b', company: 'B', updatedAt: '2026-11-05T10:00:00Z'}), job({id: 'c', company: 'C'})];
  assert.deepEqual([...list].sort(byUpdated).map(j => j.company), ['B', 'A', 'C']);
  const tie = [job({id: 'y', updatedAt: '2026-11-01T00:00:00Z'}), job({id: 'x', updatedAt: '2026-11-01T00:00:00Z'})];
  assert.deepEqual(tie.sort(byUpdated).map(j => j.id), ['x', 'y'], 'equal times fall back to a stable id order');
});

test('next step sort puts dated steps first, soonest first, then the rest by recency', () => {
  const list = [
    job({id: 'b', company: 'B', updatedAt: '2026-11-02T00:00:00Z'}),
    job({id: 'a', company: 'A', nextAction: 'Call', nextActionDate: '2026-11-01'}),
    job({id: 'c', company: 'C', nextAction: 'Call', nextActionDate: '2026-10-01'}),
    job({id: 'd', company: 'D', nextActionDate: '2026-09-01', updatedAt: '2026-11-01T00:00:00Z'})
  ];
  assert.deepEqual(list.sort(byNextStep).map(j => j.company), ['C', 'A', 'B', 'D'], 'a date without a step does not count as due');
});

test('the server research scope and the browser research view agree on every combination', () => {
  for (const archived of [true, false]) for (const shortlisted of [true, false]) for (const stage of ['Not applied', 'Preparing', 'Applied', 'Rejected', 'Withdrawn', undefined]) {
    const record = job({archived, shortlisted, stage});
    assert.equal(scopeOf(record) === 'research', viewOf({...record, stage: stage ?? 'Not applied'}) === 'research', JSON.stringify(record));
  }
  assert.deepEqual(slimFields, [...slimTextFields, ...slimBooleanFields]);
});

test('before detail loads, only fields the slim read carries are editable', () => {
  const slim = job({slim: true});
  for (const field of ['nextAction', 'nextActionDate', 'stage', 'company', 'starred']) assert.equal(editableBeforeDetail(slim, field), true, field);
  for (const field of ['notes', 'description', 'sourceNotes', 'sourceEvidence', 'timeline', 'skills', 'contact']) assert.equal(editableBeforeDetail(slim, field), false, field);
  assert.equal(editableBeforeDetail(slim, 'closeReason'), true);
  assert.equal(editableBeforeDetail({...slim, closeReasonTruncated: true}, 'closeReason'), false, 'a truncated reason would be saved cut short');
  assert.equal(editableBeforeDetail(job(), 'notes'), true);
  assert.equal(editableBeforeDetail(null, 'notes'), true, 'a new role has nothing to wait for');
});

test('search covers the short fields only', () => {
  const record = job({company: 'Acme', role: 'Engineer', location: 'Pune', queue: 'Priority actions', channel: 'LinkedIn', nextAction: 'Ask the recruiter', notes: 'secret phrase'});
  for (const needle of ['acme', 'ENGINEER', 'pune', 'priority', 'linked', 'recruiter', '  ']) assert.equal(matches(record, needle), true, needle);
  assert.equal(matches(record, 'secret'), false);
});

test('initials and logos never guess identity', () => {
  assert.equal(initials('Platform Science'), 'PS');
  assert.equal(initials('Notion'), 'NO');
  assert.equal(initials('100ms'), '10');
  assert.equal(initials(''), '?');
  const manifest = {Google: {file: 'google.png'}};
  assert.deepEqual(logoFor('google', manifest), {file: 'google.png'});
  assert.equal(logoFor('Google Cloud', manifest), null);
  assert.equal(logoFor('Google', null), null);
});

test('activity lines read as plain changes', () => {
  const labels = {stage: 'Stage', notes: 'Notes', shortlisted: 'On board'};
  assert.equal(describeChange('stage', {before: 'Applied', after: 'Interviewing'}, labels), 'Stage: Applied → Interviewing');
  assert.equal(describeChange('stage', {before: '', after: 'Applied'}, labels), 'Stage set to Applied');
  assert.equal(describeChange('notes', {before: 'a', after: 'b'}, labels), 'Notes updated');
  assert.equal(describeChange('shortlisted', {before: false, after: true}, labels), 'On board: yes');
  const entry = {date: '2026-11-01', kind: 'note', title: 'Note'};
  assert.equal(describeChange('timeline', {before: [], after: [entry]}, labels), 'Added 1 timeline entry');
  assert.equal(describeChange('timeline', {before: undefined, after: [entry, entry]}, labels), 'Added 2 timeline entries');
  assert.equal(describeChange('timeline', {before: [entry, entry], after: [entry]}, labels), 'Removed 1 timeline entry');
  assert.equal(describeChange('timeline', {before: [entry], after: [{...entry, title: 'Edited'}]}, labels), 'Timeline entry edited');
});

test('the rail orders recorded and derived items by date and ends with the pending next step', () => {
  const record = job({
    stage: 'Interviewing', createdAt: '2026-10-01T04:00:00Z', appliedAt: '2026-10-02', advancedAt: '2026-10-10', lastContactAt: '2026-10-12',
    nextAction: 'Prepare system design', nextActionDate: '2026-11-14',
    notes: '2026-10-05: Recruiter said the team is hiring two engineers\nNot a dated line',
    timeline: [
      {date: '2026-10-02', kind: 'applied', title: 'Applied through the careers page'},
      {date: '2026-10-10', kind: 'interview', title: 'Recruiter screen', lesson: 'Observed: they asked about on-call twice.'}
    ]
  });
  const events = [{created_at: '2026-10-10T05:00:00Z', changes: {fields: {stage: {before: 'Applied', after: 'Interviewing'}}}}];
  const items = timelineItems(record, events);
  assert.deepEqual(items.map(item => [item.date, item.kind, item.origin]), [
    ['2026-10-01', 'added', 'derived'],
    ['2026-10-02', 'applied', 'recorded'],
    ['2026-10-05', 'note', 'derived'],
    ['2026-10-10', 'interview', 'recorded'],
    ['2026-10-12', 'contact', 'derived'],
    ['2026-11-14', 'next', 'pending']
  ], 'recorded entries replace same-day derived ones of the same kind');
  assert.equal(items[1].index, 0);
  assert.equal(items[3].lesson, 'Observed: they asked about on-call twice.');
  assert.equal(items.at(-1).title, 'Prepare system design');
});

test('a closed role gets one close item carrying its reason, and no pending step', () => {
  const record = job({stage: 'Rejected', appliedAt: '2026-10-02', closedAt: '2026-10-20', closedFrom: 'Applied', closeReason: 'Experience filter', nextAction: 'Ask for feedback'});
  const items = timelineItems(record, [{created_at: '2026-10-20T05:00:00Z', changes: {fields: {stage: {before: 'Applied', after: 'Rejected'}}}}]);
  const closes = items.filter(item => kindFamily(item.kind) === 'bad');
  assert.equal(closes.length, 1);
  assert.equal(closes[0].detail, 'Closed at Applied. Experience filter');
  assert.equal(items.some(item => item.kind === 'next'), false);
});

test('a slim record shows its latest recorded entry until the full timeline loads', () => {
  const items = timelineItems(job({slim: true, timelineCount: 4, timelineLast: {date: '2026-11-01', kind: 'message-in', title: 'Recruiter replied'}}));
  assert.deepEqual(items.map(item => [item.kind, item.title]), [['message-in', 'Recruiter replied']]);
});

test('every stored timeline kind has a label and a dot family', () => {
  assert.deepEqual(Object.keys(timelineKindLabels).sort(), [...timelineKinds].sort());
  assert.equal(kindFamily('rejected'), 'bad');
  assert.equal(kindFamily('interview'), 'progress');
  assert.equal(kindFamily('next'), 'next');
  assert.equal(kindFamily('note'), 'neutral');
});

test('assessments and waiting roles have their own board columns', () => {
  assert.equal(columnFor('Assessment').key, 'assessment');
  assert.equal(columnFor('Awaiting decision').key, 'waiting');
  assert.deepEqual(columns.map(column => column.key), ['saved', 'preparing', 'applied', 'assessment', 'interviewing', 'waiting', 'closed', 'offer']);
});

test('the overview counts only sent applications and says where each one stands', () => {
  const sent = [
    ...Array.from({length: 4}, () => job({stage: 'Applied', appliedAt: '2026-09-12'})),
    job({stage: 'Applied', appliedAt: '2026-09-01', archived: true, lastContactAt: '2026-09-08'}),
    job({stage: 'Awaiting decision', appliedAt: '2026-10-02', advancedAt: '2026-10-20'}),
    job({stage: 'Rejected', closedFrom: 'Applied', closedAt: '2026-10-29'}),
    job({stage: 'Rejected', closedFrom: 'Applied', closedAt: '2026-11-03', closeReason: 'Experience filter'}),
    job({stage: 'Rejected', closedFrom: 'Assessment', closedAt: '2026-11-04', advancedAt: '2026-10-14'}),
    job({stage: 'Withdrawn', closedFrom: 'Applied', closedAt: '2026-10-20'}),
    job({stage: 'Rejected', closedAt: '2026-10-10'}),
    job({stage: 'Accepted', appliedAt: '2026-08-01', advancedAt: '2026-08-10'})
  ];
  const notSent = [job(), job({shortlisted: true}), job({stage: 'Preparing'}), job({stage: 'Withdrawn', closedFrom: 'Preparing', closedAt: '2026-10-01'})];
  const summary = pipeline([...sent, ...notSent]);
  assert.equal(summary.sent, 12);
  assert.equal(summary.silent, 5, 'four at Applied without a reply plus one withdrawn without a reply');
  assert.equal(summary.heardBack, 7);
  assert.equal(summary.movedForward, 3);
  assert.equal(summary.awaiting, 1);
  assert.equal(summary.offers, 1);
  assert.equal(summary.rejected, 4);
  assert.equal(summary.withdrawn, 1);
  assert.equal(summary.firstAppliedAt, '2026-08-01');
  assert.deepEqual({preparing: summary.preparing, research: summary.research}, {preparing: 2, research: 1});
  const rows = summary.rows.map(({key, reached, here, movedOn, accepted, exits}) => ({key, reached, here, movedOn, accepted, exits}));
  assert.deepEqual(rows, [
    {key: 'applied', reached: 12, here: 5, movedOn: 3, accepted: 0, exits: [{stage: 'Rejected', from: '', count: 1}, {stage: 'Rejected', from: 'Applied', count: 2}, {stage: 'Withdrawn', from: 'Applied', count: 1}]},
    {key: 'process', reached: 3, here: 0, movedOn: 2, accepted: 0, exits: [{stage: 'Rejected', from: 'Assessment', count: 1}]},
    {key: 'awaiting', reached: 2, here: 1, movedOn: 1, accepted: 0, exits: []},
    {key: 'offer', reached: 1, here: 0, movedOn: 0, accepted: 1, exits: []}
  ]);
  assert.deepEqual(summary.log.map(j => j.closedAt), ['2026-11-04', '2026-11-03', '2026-10-29', '2026-10-20', '2026-10-10', '2026-10-01'], 'every closed role, newest first');
  assert.equal(pipeline([]).sent, 0);
  assert.equal(pipeline(notSent).rows[0].reached, 0);
});

test('shares stay honest for tiny counts', () => {
  assert.equal(share(4, 237), '2%');
  assert.equal(share(1, 237), '<1%');
  assert.equal(share(0, 237), '');
  assert.equal(share(3, 0), '');
});

test('displayReason drops placeholder reasons and boilerplate labels', () => {
  assert.equal(displayReason({}), '');
  assert.equal(displayReason({closeReason: '   '}), '');
  assert.equal(displayReason({closeReason: 'No reason given by employer (generic rejection email)'}), '');
  assert.equal(displayReason({closeReason: 'no feedback shared'}), '');
  assert.equal(displayReason({closeReason: 'No response after 30 days'}), '');
  assert.equal(displayReason({closeReason: 'Employer-stated: role filled internally.'}), 'role filled internally.');
  assert.equal(displayReason({closeReason: 'Not enough backend depth'}), 'Not enough backend depth');
  assert.equal(displayReason({closeReason: 'Nobody replied to the referral'}), 'Nobody replied to the referral', 'only "no" as a word marks a placeholder');
});

test('displayAction removes links and the brackets they leave behind', () => {
  assert.equal(displayAction('Fill Cube form (forms.gle/5cB8xyz)'), 'Fill Cube form');
  assert.equal(displayAction('Apply at https://x.y/z.'), 'Apply at');
  assert.equal(displayAction('Read www.example.com/blog, then reply'), 'Read, then reply');
  assert.equal(displayAction('Email the Example.com recruiter'), 'Email the Example.com recruiter', 'a bare domain without a path stays');
  assert.equal(displayAction('Follow up   with   the recruiter'), 'Follow up with the recruiter');
  assert.equal(displayAction(''), '');
});

test('linkParts turns http, https and scheme-less URLs into links without trailing punctuation', () => {
  assert.deepEqual(linkParts('See forms.gle/a1. Then https://x.y/z'), [{text: 'See '}, {text: 'forms.gle/a1', href: 'https://forms.gle/a1'}, {text: '. Then '}, {text: 'https://x.y/z', href: 'https://x.y/z'}]);
  assert.deepEqual(linkParts('No links here'), [{text: 'No links here'}]);
  assert.deepEqual(linkParts('javascript:alert(1)'), [{text: 'javascript:alert(1)'}]);
});

test('displayPlace pulls the work mode out without renaming places', () => {
  assert.equal(displayPlace('Bangalore Urban, ONSITE'), 'Bangalore Urban · On-site');
  assert.equal(displayPlace('Bengaluru (Hybrid)'), 'Bengaluru · Hybrid');
  assert.equal(displayPlace('Permanent remote'), 'Remote');
  assert.equal(displayPlace('Hybrid'), 'Hybrid');
  assert.equal(displayPlace('Mumbai, in-office'), 'Mumbai · On-site');
  assert.equal(displayPlace('Pune, on-site'), 'Pune · On-site');
  assert.equal(displayPlace('Bangalore Urban'), 'Bangalore Urban');
  assert.equal(displayPlace('• Bangalore Urban+1'), 'Bangalore Urban+1');
  assert.equal(displayPlace('• Delhi · On-site'), 'Delhi · On-site');
  assert.equal(displayPlace(' | · - Delhi-NCR • | '), 'Delhi-NCR');
  assert.equal(displayPlace(' | · - • '), '');
  assert.equal(displayPlace(''), '');
  assert.equal(displayPlace(undefined), '');
});

test('isActionable hides bookkeeping lines from cards', () => {
  for (const text of ['', '   ', null, undefined, 'Duplicate of rec123', 'canonical row is rec9', 'Do not apply: senior only', 'Already applied via referral', 'Await reply', 'Awaiting recruiter', 'wait for the result']) assert.equal(isActionable(text), false, String(text));
  for (const text of ['Follow up with the recruiter', 'Send availability', 'Waitlist form: fill it in']) assert.equal(isActionable(text), true, text);
});

test('staleHint prompts a follow-up only for silent applications at 14 days or more', () => {
  const today = '2026-11-10';
  const applied = {stage: 'Applied', appliedAt: '2026-10-27'};
  assert.equal(staleHint(applied, today), 'No reply in 14d, follow up?');
  assert.equal(staleHint({...applied, appliedAt: '2026-10-28'}, today), '');
  assert.equal(staleHint({...applied, lastContactAt: '2026-11-01'}, today), '');
  assert.equal(staleHint({...applied, nextAction: 'Email the recruiter'}, today), '');
  assert.equal(staleHint({...applied, nextAction: 'Awaiting reply'}, today), 'No reply in 14d, follow up?');
  assert.equal(staleHint({...applied, stage: 'Assessment'}, today), '');
  assert.equal(staleHint({stage: 'Applied'}, today), '');
});

test('the modal rail is newest first, keeps notes whole and folds tracker bookkeeping', () => {
  const longNote = 'word '.repeat(60).trim();
  const job = {stage: 'Applied', createdAt: '2026-10-01T06:00:00Z', appliedAt: '2026-10-02', notes: `2026-10-05 ${longNote}`, nextAction: 'Follow up', nextActionDate: '2026-11-12', timeline: []};
  const events = [{created_at: '2026-10-01T07:00:00Z', changes: {fields: {stage: {after: 'Preparing'}}}}];
  const items = timelineItems(job, events);
  const note = items.find(item => item.kind === 'note');
  assert.equal(note.title, longNote); assert.equal(note.detail, '');
  const order = railOrder(items);
  assert.equal(order.pending.title, 'Follow up');
  assert.deepEqual(order.shown.map(item => item.kind), ['note', 'applied']);
  assert.equal(order.latest.kind, 'note');
  assert.deepEqual(order.updates.map(item => item.title), ['Moved to Preparing', 'Added to tracker']);
  assert.ok(order.updates.every(isTrackerUpdate));
});

test('a backdated composer entry has one milestone even when the audit write is today', () => {
  const applied = {date:'2026-11-12', kind:'applied', title:'Applied through the careers page'};
  const record = job({stage:'Applied', appliedAt:applied.date, timeline:[applied]});
  const audit = {created_at:'2026-11-20T04:00:00Z', changes:{fields:{stage:{after:'Applied'}, timeline:{before:[], after:[applied]}}}};
  assert.deepEqual(timelineItems(record, [audit]).filter(item => item.kind === 'applied').map(item => item.title), [applied.title]);
});

test('calendar dates keep valid day strings and convert timestamps in the given zone', () => {
  assert.equal(calendarDate('2026-11-19'), '2026-11-19');
  assert.equal(calendarDate('2026-02-30'), '');
  assert.equal(calendarDate('not a date'), '');
  assert.equal(calendarDate('2026-11-01T20:00:00Z', 'Asia/Kolkata'), '2026-11-02');
  assert.equal(calendarDate('2026-11-01T20:00:00Z', 'America/Los_Angeles'), '2026-11-01');
});
