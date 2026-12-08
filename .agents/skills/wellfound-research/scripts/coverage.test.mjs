import test from 'node:test';
import assert from 'node:assert/strict';
import {matchRecord, recordData, enrichmentPatch} from './coverage.mjs';

const job = {id: '123', url: 'https://wellfound.com/jobs/123-engineer', company: 'Example', role: 'Engineer', description: 'A full description. '.repeat(20), complete: true, capturedAt: '2026-11-05T21:00:00Z', detailCapturedAt: '2026-11-05T21:01:00Z', detail: {startup: {id: '12'}, skills: []}};
const decision = {id: '123', action: 'hold', reason: 'Known referral path.'};

test('company and title alone cannot merge tracker records', () => {
  assert.equal(matchRecord(job, decision, [{id: 'LI-9', company: 'Example', role: 'Engineer', description: 'Different responsibilities.'}]), null);
});
test('a confirmed duplicate must resolve to its established tracker identity', () => {
  assert.throws(() => matchRecord(job, {...decision, action: 'skip'}, []), /not found/);
  const existing = {id: 'LI-9', company: 'Example', role: 'Engineer'};
  assert.equal(matchRecord(job, {...decision, action: 'skip', reason: 'Same opening: LI-9', appliedCompany: [existing]}, [existing]), existing);
});
test('research enrichment preserves application progress and personal fields', () => {
  const current = {company: 'Example', role: 'Engineer', stage: 'Interviewing', queue: 'Interviewing', channel: 'LinkedIn', url: 'https://www.linkedin.com/jobs/view/9/', nextAction: 'Interview tomorrow', notes: 'Personal note', starred: true, shortlisted: true, sourceEvidence: '{"existing":true}'};
  const patch = enrichmentPatch(current, recordData(job, decision, []));
  for (const field of ['stage', 'queue', 'channel', 'url', 'nextAction', 'notes', 'starred', 'shortlisted']) assert.equal(patch[field], undefined);
  assert.equal(JSON.parse(patch.sourceEvidence).existing, true);
});
test('an uncertain write is not an application and a later block cannot erase a confirmed submission', () => {
  const uncertain = {id: '123', action: 'apply', status: 'uncertain'};
  assert.equal(recordData(job, decision, [uncertain]).stage, 'Not applied');
  assert.equal(recordData(job, decision, [uncertain]).queue, 'Verification hold');
  const confirmed = {...uncertain, status: 'confirmed', verifiedAt: '2026-11-05T21:05:00Z'};
  assert.equal(recordData(job, decision, [confirmed, {...uncertain, status: 'blocked', blocker: 'Old blocker'}]).stage, 'Applied');
});
test('company hides apply only to the captured IDs confirmed hidden', () => {
  const receipt = {action: 'hide', status: 'confirmed', companyId: '12', ids: ['999']};
  assert.equal(JSON.parse(recordData(job, decision, [receipt]).sourceEvidence).wellfoundJobs['123'].hidden, null);
});
test('a confirmed application advances a matched pending record without changing its primary source', () => {
  const current = {company: 'Example', role: 'Engineer', stage: 'Not applied', channel: 'LinkedIn', url: 'https://www.linkedin.com/jobs/view/9/'};
  const data = recordData(job, decision, [{id: '123', action: 'apply', status: 'confirmed', verifiedAt: '2026-11-05T21:05:00Z'}]);
  const patch = enrichmentPatch(current, data);
  assert.equal(patch.stage, 'Applied');
  assert.equal(patch.channel, undefined);
  assert.equal(patch.url, undefined);
});
