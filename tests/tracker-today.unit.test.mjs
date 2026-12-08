import test from 'node:test';
import assert from 'node:assert/strict';
import { todayGroups } from '../site/tracker/today.mjs';

test('Today groups real dated steps through day seven and quiet jobs at the fourteen-day boundary', () => {
  const day = '2026-11-20';
  const job = (id, fields = {}) => ({id, stage:'Applied', shortlisted:true, ...fields});
  const step = (id, nextActionDate, fields) => job(id, {nextAction: 'Send email', nextActionDate, ...fields});
  const groups = todayGroups([
    step('late', '2026-11-17'), step('today', day), step('offer', day, {stage:'Offer'}),
    step('next', '2026-11-21'), step('end', '2026-11-27'), step('too-far', '2026-11-28'),
    step('undated', ''), step('closed', day, {stage:'Rejected'}), step('dismissed', day, {stage:'Not applied', archived:true}),
    step('research', day, {stage:'Not applied', shortlisted:false}), step('bookkeeping', day, {nextAction:'Await response'}),
    job('quiet', {appliedAt:'2026-11-06', nextAction:'Wait for reply'}),
    job('longest', {appliedAt:'2026-10-20'}), job('too-soon', {appliedAt:'2026-11-07'}),
    job('already-contacted', {appliedAt:'2026-10-20', lastContactAt:day})
  ], day);
  assert.deepEqual(groups.overdue.map(item => item.id), ['late']);
  assert.deepEqual(groups.today.map(item => item.id), ['offer', 'today']);
  assert.deepEqual(groups.quiet.map(({job, days}) => [job.id, days]), [['longest', 31], ['quiet', 14]]);
  assert.deepEqual(groups.upcoming.map(item => item.id), ['next', 'end']);
});
