import test from 'node:test';
import assert from 'node:assert/strict';
import { postingListItems } from '../site/tracker/role.mjs';
import { doneAction, dropAction, logDefaults, logPatch, presetsFor, primaryPreset, undoPatch } from '../site/tracker/log.mjs';

test('posting lists show chips without breaking prose or commas within parentheses', () => {
  assert.deepEqual(postingListItems('SQL (Postgres, MySQL), Python'), ['SQL (Postgres, MySQL)', 'Python']);
  const responsibility = 'Own an integration from the first release through ongoing production support.';
  assert.deepEqual(postingListItems(`- ${responsibility}\n- Review changes.`), [responsibility, 'Review changes.']);
  assert.equal(postingListItems('The engineer works with the rest of the company to deliver production changes, from design through launch.'), null);
});

const day = '2026-11-20';
const previous = {date: '2026-11-18', kind: 'note', title: 'Saved the posting'};
const step = {nextAction: 'Send availability', nextActionDate: '2026-11-23'};
const record = (stage, extra = {}) => ({stage, ...step, timeline: [previous], ...extra});
const entry = (kind, title) => [previous, {date: day, kind, title}];
function patch(job, preset, overrides = {}, options) {
  return logPatch(job, preset, {...logDefaults(job, preset, day, options), ...overrides}, day);
}

test('presets and card actions follow the stage', () => {
  assert.deepEqual(presetsFor('Preparing'), ['applied', 'closed', 'note']);
  assert.deepEqual(presetsFor('Applied'), ['reply', 'follow', 'interview', 'closed', 'note']);
  assert.deepEqual(presetsFor('Interviewing'), ['reply', 'follow', 'interview', 'offer', 'closed', 'note']);
  assert.deepEqual(presetsFor('Withdrawn'), ['note']);
  assert.equal(primaryPreset(record('Preparing')), 'applied');
  assert.equal(primaryPreset(record('Applied')), 'reply');
  assert.equal(primaryPreset(record('Offer')), 'note');
  assert.equal(dropAction('Assessment').type, 'Assessment');
});

test('Applied records the date, entry and follow-up in one patch', () => {
  const saved = record('Not applied');
  assert.deepEqual(patch(saved, 'applied'), {
    timeline: entry('applied', 'Applied'), stage: 'Applied', appliedAt: day,
    nextAction: 'Follow up on the application', nextActionDate: '2026-12-04'
  });
  assert.deepEqual(saved.timeline, [previous]);
});

test('Reply records last contact and Followed up leaves last contact unchanged', () => {
  const applied = record('Applied');
  assert.deepEqual(patch(applied, 'reply', step), {timeline: entry('message-in', 'Recruiter replied'), lastContactAt: day, ...step});
  assert.deepEqual(patch(applied, 'follow'), {
    timeline: entry('follow-up', 'Send availability'), nextAction: 'Send availability', nextActionDate: '2026-11-27'
  });
});

test('Interview records the scheduling day, keeps the round date as the next step and maps each type', () => {
  for (const [type, stage, kind] of [['Screen', 'Recruiter screen', 'interview'], ['Assessment', 'Assessment', 'assessment'], ['Interview', 'Interviewing', 'interview']]) {
    const defaults = logDefaults(record('Applied'), 'interview', day, {type});
    const overrides = {title: 'Interview scheduled: Round 1 on 23 Nov', when: '2026-11-23', round: 'Round 1', nextAction: 'Attend Round 1', nextActionDate: '2026-11-23'};
    assert.deepEqual(logPatch(record('Applied'), 'interview', {...defaults, ...overrides}, day), {
      timeline: entry(kind, overrides.title), lastContactAt: day, stage, nextAction: overrides.nextAction, nextActionDate: overrides.when
    });
  }
});

test('Offer sets the offer stage, records contact and leaves a dated action', () => {
  assert.deepEqual(patch(record('Interviewing'), 'offer'), {
    timeline: entry('offer', 'Offer received'), lastContactAt: day, stage: 'Offer',
    nextAction: 'Reply to the offer', nextActionDate: '2026-11-23'
  });
});

test('Closed maps the selected outcome and clears the action, including when the reason is empty', () => {
  const values = [['Rejected', 'Rejected', 'rejected', 'Rejected'], ['Withdrew', 'Withdrawn', 'withdrawn', 'Withdrew'],
    ['No response', 'Rejected', 'closed', 'Closed after no response']];
  for (const [outcome, stage, kind, title] of values) {
    assert.deepEqual(patch(record('Applied'), 'closed', {reason: ' '}, {outcome}), {
      timeline: entry(kind, title), stage, closedAt: day, closeReason: '', nextAction: '', nextActionDate: ''
    });
  }
});

test('Note leaves the next step alone and Done on a scheduled round targets Waiting', () => {
  assert.deepEqual(patch(record('Offer'), 'note', {title: 'Checked the offer'}), {timeline: entry('note', 'Checked the offer')});
  assert.deepEqual(doneAction(record('Interviewing', {nextAction: 'Attend panel interview'})), {
    preset: 'note', title: 'panel interview done', kind: 'interview', stage: 'Awaiting decision', completedRound: true, done: true
  });
  assert.equal(doneAction(record('Assessment')).kind, 'assessment');
});

test('undo restores all changed fields and uses no truncated slim data', () => {
  const before = record('Applied', {appliedAt: '2026-10-29'});
  const after = {...before, stage: 'Rejected', closedAt:day, closedFrom: 'Applied', advancedAt:day, closeReason:'Reason',
    nextAction:'', nextActionDate:'', timeline:entry('closed', 'Closed'), version: 2};
  assert.deepEqual(undoPatch(before, after), {
    stage:'Applied', closedAt:'', closedFrom:'', advancedAt:'', closeReason:'', ...step, timeline:[previous]
  });
  assert.deepEqual(undoPatch({slim:true, archived:false, experience:'short'}, {archived:true, notes:'Full', closeReason:'Long', experience:'Long'}), {archived:false});
});

test('dropping an archived role onto its underlying stage reopens it, while a note leaves it closed', () => {
  const archived = record('Interviewing', {archived:true});
  assert.deepEqual(patch(archived, 'note', {title:'Reviewed the history'}), {timeline:entry('note','Reviewed the history')});
  const values = {title:'Scheduled another round',type:'Interview',when:'2026-11-23',nextAction:'Attend panel',reopen:true};
  const update = patch(archived, 'interview', values);
  assert.equal(update.stage,'Interviewing');
  assert.equal(update.archived,false);
  assert.equal(update.nextActionDate,'2026-11-23');
});
