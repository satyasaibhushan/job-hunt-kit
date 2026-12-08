import test from 'node:test';
import assert from 'node:assert/strict';
import { pipeline } from '../site/tracker/board.mjs';
import { funnelStats, sourceYield } from '../site/tracker/stats.mjs';

const sent = (id, fields = {}) => ({id, stage: 'Applied', appliedAt: '2026-11-01', ...fields});

test('the funnel matches the pipeline on the same cohort, including exits and closedFrom', () => {
  const cohort = [
    sent('silent'),
    sent('reply', {lastContactAt: '2026-11-12'}),
    sent('screen', {stage: 'Recruiter screen'}),
    sent('assessment-exit', {stage: 'Rejected', closedFrom: 'Assessment'}),
    sent('interview-exit', {stage: 'Rejected', closedFrom: 'Interviewing'}),
    sent('awaiting', {stage: 'Awaiting decision'}),
    sent('offer', {stage: 'Accepted'}),
    sent('withdrew', {stage: 'Withdrawn', lastContactAt: '2026-11-12'}),
    sent('exit-no-stage', {stage: 'Rejected', appliedAt: ''})
  ];
  const {interviews, contactedAtApplied, ...result} = funnelStats(cohort);
  assert.deepEqual(result, pipeline(cohort));
  assert.equal(result.heardBack, 8);
  assert.equal(result.silent, 1);
  assert.equal(sourceYield(cohort)[0].heardBack, result.heardBack);
  assert.deepEqual(result.rows.map(row => row.reached), [9, 5, 2, 1]);
  assert.equal(interviews, 3);
  assert.equal(contactedAtApplied, 1);
});

test('source yield groups trimmed labels case-insensitively and needs five sends for a reply rate', () => {
  const cohort = [
    sent('linkedin-1', {channel: ' LinkedIn '}),
    sent('linkedin-2', {channel: 'LINKEDIN', lastContactAt: '2026-11-07'}),
    sent('linkedin-3', {channel: 'LinkedIn', stage: 'Interviewing'}),
    sent('linkedin-4', {channel: 'LinkedIn', stage: 'Withdrawn', closedFrom: 'Applied'}),
    sent('linkedin-5', {channel: 'linkedin', stage: 'Rejected', closedFrom: 'Applied'}),
    sent('referral-1', {channel: 'Referral', stage: 'Recruiter screen'}),
    sent('referral-2', {channel: 'Referral', stage: 'Withdrawn', closedFrom: 'Interviewing'}),
    sent('unknown', {channel: '  '})
  ];
  assert.deepEqual(sourceYield(cohort), [
    {channel: 'LinkedIn', sent: 5, heardBack: 3, interviews: 1, replyRate: .6},
    {channel: 'Referral', sent: 2, heardBack: 2, interviews: 1, replyRate: null},
    {channel: 'Not recorded', sent: 1, heardBack: 0, interviews: 0, replyRate: null}
  ]);
});

test('closing after no response does not increase reply counts in either read', () => {
  const closed = sent('no-reply', {stage:'Rejected', closedFrom:'Applied', closedAt:'2026-11-20'});
  const full = {...closed, timeline:[
    {date:'2026-11-20',kind:'closed',title:'Closed after no response'},
    {date:'2026-11-21',kind:'note',title:'Read the posting again'}
  ]};
  const slim = {...closed, closureKind:'closed'};
  assert.equal(funnelStats([full, slim]).heardBack, 0);
  assert.equal(sourceYield([full, slim])[0].heardBack, 0);
  assert.equal(funnelStats([{...slim,lastContactAt:'2026-11-11'}]).heardBack, 1);
  assert.equal(funnelStats([closed]).heardBack, 1, 'Preserve legacy rejections without a recorded outcome');
});
