import test from 'node:test';
import assert from 'node:assert/strict';
import { blankJob, exportCsv, fields, importCsv, trackerToday, validatePatch, viewJob } from '../server/tracker/model.mjs';

const rich = {
  companyWebsite: 'https://example.com/about', companySummary: 'Builds hiring tools.\nWorks globally.',
  employmentType: 'Full-time', experience: '3+ years building services\nor equivalent experience',
  skills: 'TypeScript, React\nPostgres', responsibilities: 'Own APIs.\nReview changes.',
  requirements: 'Build reliable services.\nCommunicate clearly.', postedAtText: '2 days ago',
  sourceNotes: 'Salary not disclosed, per listing.',
  sourceEvidence: 'https://example.com/jobs/42\nCaptured 2026-10-24T06:30:00Z from the employer listing.'
};
const historical = {company: 'Historical', role: 'Engineer', stage: 'Not applied', notes: 'Personal notes', description: 'Original description'};

test('old records gain empty rich fields without inference or loss on reads and unrelated updates', () => {
  const viewed = viewJob({id: 'old', data: historical, version: 1});
  const updated = validatePatch({nextAction: 'Review listing'}, historical);
  for (const field of Object.keys(rich)) {
    assert.equal(viewed[field], '', field);
    assert.equal(updated[field], '', field);
  }
  assert.equal(viewed.description, historical.description);
  assert.equal(updated.notes, historical.notes);
  assert.deepEqual(validatePatch({notes: 'Updated personal notes'}, {...historical, ...rich}), {...blankJob(), ...historical, ...rich, notes: 'Updated personal notes'});
});

test('rich fields share text validation and website URL protections with agent and UI updates', () => {
  const current = {...blankJob(), ...historical};
  assert.deepEqual(validatePatch(rich, current), {...current, ...rich});
  for (const field of Object.keys(rich)) {
    assert.throws(() => validatePatch({[field]: ['inferred value']}, current), /must be text/);
    const limit = ['companyWebsite', 'employmentType', 'experience', 'postedAtText'].includes(field) ? 4000 : 30000;
    const value = field === 'companyWebsite' ? 'https://example.com/' + 'x'.repeat(limit - 20) : 'x'.repeat(limit);
    assert.doesNotThrow(() => validatePatch({[field]: value}, current));
    assert.throws(() => validatePatch({[field]: 'x'.repeat(limit + 1)}, current), /too long/);
    assert.equal(validatePatch({[field]: ''}, {...current, ...rich})[field], '');
  }
  for (const website of ['javascript:alert(1)', 'data:text/html,test', 'file:///tmp/job', '/about', 'example.com', 'https://user:secret@example.com', 'https://user@example.com']) {
    assert.throws(() => validatePatch({companyWebsite: website}, current), /http or https/);
  }
  assert.doesNotThrow(() => validatePatch({companyWebsite: 'http://example.com', postedAtText: 'Yesterday, as shown by source'}, current));
});

test('CSV snapshots round-trip rich multiline source data separately from personal notes and raw evidence', () => {
  const data = {...blankJob(), ...historical, ...rich, description: 'Full description, "quoted"\nKept intact.', checkedAt: '2026-10-24T06:30:00Z'};
  const source = {'Original source annotation': 'Untouched, with commas\nand a timestamp: 2026-10-23', 'Your notes (edit here)': 'Old imported notes'};
  const [imported] = importCsv(exportCsv([{id: 'rich', data, source, version: 3}]));
  assert.deepEqual(imported.data, data);
  assert.equal(imported.source['Original source annotation'], source['Original source annotation']);
  assert.equal(imported.source[fields.sourceNotes], rich.sourceNotes);
  assert.equal(imported.source['Your notes (edit here)'], historical.notes);
  assert.deepEqual(source, {'Original source annotation': 'Untouched, with commas\nand a timestamp: 2026-10-23', 'Your notes (edit here)': 'Old imported notes'});
});

test('a legacy CSV without rich columns imports with rich values empty and all source evidence preserved', () => {
  const csv = 'Record ID,Employer,Role,Application stage (edit here),Original source annotation\n'
    + 'JB-legacy-1,Acme Widgets,Backend Engineer,Not applied,"Seen on a board, 2026-10-01"\n'
    + 'JB-legacy-2,Globex,Platform Engineer,Applied,"Referral note\nsecond line"\n';
  const rows = importCsv(csv);
  assert.equal(rows.length, 2);
  const roundTrip = importCsv(exportCsv(rows.map(row => ({...row, version: 1}))));
  assert.deepEqual(roundTrip.map(row => row.data), rows.map(row => row.data));
  for (let index = 0; index < rows.length; index++) {
    for (const [field, value] of Object.entries(rows[index].source)) assert.equal(roundTrip[index].source[field], value);
    for (const field of Object.keys(rich)) if (!Object.hasOwn(rows[index].source, fields[field])) assert.equal(rows[index].data[field], '');
  }
  assert.equal(rows[1].source['Original source annotation'], 'Referral note\nsecond line');
});

test('milestones are stamped once, on the move that earns them, and explicit dates win', async () => {
  const {validatePatch, importCsv} = await import('../server/tracker/model.mjs');
  const applied = validatePatch({company: 'Acme', role: 'Engineer', stage: 'Applied'}, {}, '2026-11-01');
  assert.equal(applied.advancedAt, '');
  const screened = validatePatch({stage: 'Assessment'}, applied, '2026-11-03');
  assert.equal(screened.advancedAt, '2026-11-03');
  assert.equal(validatePatch({stage: 'Interviewing'}, screened, '2026-11-04').advancedAt, '2026-11-03');
  const rejected = validatePatch({stage: 'Rejected'}, screened, '2026-11-06');
  assert.deepEqual([rejected.closedAt, rejected.closedFrom], ['2026-11-06', 'Assessment']);
  const backdated = validatePatch({stage: 'Rejected', closedAt: '2026-11-02', closedFrom: 'Applied', closeReason: 'Experience'}, applied, '2026-11-06');
  assert.deepEqual([backdated.closedAt, backdated.closedFrom], ['2026-11-02', 'Applied']);
  assert.equal(validatePatch({notes: 'x'}, rejected, '2026-11-09').closedAt, '2026-11-06');
  assert.throws(() => validatePatch({closedFrom: 'Nope'}, applied), /closedFrom/);
  const [imported] = importCsv('Record ID,Employer,Role,Application stage (edit here)\nX-1,Acme,Engineer,Interviewing\n');
  assert.equal(imported.data.advancedAt, '');
});

const entry = extra => ({date: '2026-11-01', kind: 'message-in', title: 'Recruiter replied', ...extra});
test('moving to Applied stamps the calendar date and appends a validated timeline entry', () => {
  const today = trackerToday(new Date('2026-11-01T20:00:00Z'), 'Asia/Kolkata');
  const earlier = entry({kind: 'note', title: 'Prepared the application'});
  const current = {...historical, stage: 'Preparing', timeline: [earlier]};
  const applied = validatePatch({stage: 'Applied'}, current, today);
  assert.equal(applied.appliedAt, '2026-11-02');
  assert.deepEqual(applied.timeline, [earlier, {date: '2026-11-02', kind: 'applied', title: 'Applied', source: 'Stage moved in the tracker'}]);
  assert.deepEqual(current.timeline, [earlier]);
  assert.throws(() => validatePatch({stage: 'Applied'}, {...current, timeline: Array(200).fill(earlier)}, today), /at most 200 entries/);
});

test('an agent-supplied application entry and explicit date survive the move without duplication', () => {
  const timeline = [entry({kind: 'applied', title: 'Submitted on company site'})];
  const applied = validatePatch({stage: 'Applied', appliedAt: '2026-11-01', timeline}, historical, '2026-11-03');
  assert.equal(applied.appliedAt, '2026-11-01');
  assert.deepEqual(applied.timeline, timeline);
});

test('moving back to Applied keeps the original date and only fills a missing entry', () => {
  const current = {...historical, stage: 'Preparing', appliedAt: '2026-11-01'};
  const applied = validatePatch({stage: 'Applied'}, current, '2026-11-06');
  assert.equal(applied.appliedAt, '2026-11-01');
  assert.deepEqual(applied.timeline, [{date: '2026-11-01', kind: 'applied', title: 'Applied', source: 'Stage moved in the tracker'}]);
  const reapplied = validatePatch({stage: 'Applied'}, {...applied, stage: 'Preparing'}, '2026-11-07');
  assert.deepEqual(reapplied.timeline, applied.timeline);
});

test('historical Applied CSV rows stay undated and gain no timeline entry', () => {
  const [imported] = importCsv('Record ID,Employer,Role,Application stage (edit here)\nX-1,Acme,Engineer,Applied\n');
  assert.equal(imported.data.appliedAt, '');
  assert.deepEqual(imported.data.timeline, []);
});

test('timeline entries are validated, stored by date, and keep same-day order', () => {
  const current = {...blankJob(), ...historical};
  const timeline = [entry({date: '2026-11-03', kind: 'interview', title: 'Second'}), entry({title: 'First a'}), entry({kind: 'note', title: 'First b', detail: 'More', lesson: 'Observed: replies came within a day.', source: 'https://example.com/mail'})];
  const saved = validatePatch({timeline}, current).timeline;
  assert.deepEqual(saved.map(item => item.title), ['First a', 'First b', 'Second']);
  assert.deepEqual(timeline.map(item => item.title), ['Second', 'First a', 'First b'], 'the caller array is not reordered');
  for (const [bad, message] of [
    ['not a list', /list of entries/], [[null], /must be an object/], [[[]], /must be an object/],
    [[entry({date: '2026-02-30'})], /valid YYYY-MM-DD/], [[entry({date: ''})], /valid YYYY-MM-DD/],
    [[entry({kind: 'stage'})], /kind must be one of/], [[entry({title: '  '})], /title is required/],
    [[entry({extra: 'x'})], /unknown key extra/], [[entry({detail: 3})], /must be text/],
    [[entry({title: 'x'.repeat(141)})], /title is too long/], [[entry({detail: 'x'.repeat(2001)})], /detail is too long/],
    [Array.from({length: 201}, () => entry()), /at most 200/]
  ]) assert.throws(() => validatePatch({timeline: bad}, current), message);
  assert.doesNotThrow(() => validatePatch({timeline: Array.from({length: 200}, () => entry())}, current));
});

test('records without a timeline read as an empty one and unrelated updates keep it', () => {
  assert.deepEqual(viewJob({id: 'old', data: historical, version: 1}).timeline, []);
  const withTimeline = {...blankJob(), ...historical, timeline: [entry()]};
  assert.deepEqual(validatePatch({notes: 'Changed'}, withTimeline).timeline, [entry()]);
  assert.deepEqual(validatePatch({timeline: []}, withTimeline).timeline, []);
});

test('CSV carries the timeline as JSON text in its own column', () => {
  const data = {...blankJob(), ...historical, timeline: [entry({detail: 'Said "next week",\nby email'})]};
  const csv = exportCsv([{id: 'with-timeline', data, source: {}, version: 2}, {id: 'without', data: {...blankJob(), ...historical}, source: {}, version: 1}]);
  assert.ok(csv.split('\n')[0].includes('Timeline'));
  const [first, second] = importCsv(csv);
  assert.deepEqual(first.data.timeline, data.timeline);
  assert.deepEqual(second.data.timeline, []);
  assert.throws(() => importCsv('Record ID,Employer,Role,Timeline\nX-1,Acme,Engineer,not json\n'), /Row 2: Timeline must be JSON text/);
  assert.throws(() => importCsv('Record ID,Employer,Role,Timeline\nX-1,Acme,Engineer,"[{""date"":""2026-11-01"",""kind"":""bad"",""title"":""x""}]"\n'), /Row 2: timeline entry 1: kind/);
});

test('slim experience is capped without making the full field editable from a slim row', async () => {
  const {slimRow} = await import('../server/tracker/scope.mjs');
  const {editableBeforeDetail} = await import('../site/tracker/board.mjs');
  const row = {id: 'JB-slim', version: 1, created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', data: {...blankJob(), experience: 'x'.repeat(200)}};
  assert.equal(slimRow(row).data.experience.length, 80);
  assert.equal(editableBeforeDetail({slim: true}, 'experience'), false);
});
