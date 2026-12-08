import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeCaptures, researchRows, validatedCsv, linkedinId } from './records.mjs';
import { importCsv } from '../../../../server/tracker/model.mjs';
const card = { id: '4000000001', text: 'Selected, Backend Engineer (Verified job)\nBackend Engineer\n\nExample Ltd\n\nAhmedabad\n\nPosted 1 week ago\n1 week ago', logo: 'https://media.licdn.com/example.png' };
const capture = (filter = 'Unfiltered', stamp = '2026-10-24T01:00:00.000Z') => ({ capturedAt: stamp, filter, pages: [{ page: 1, url: 'https://www.linkedin.com/jobs/search-results/', jobs: [card, card] }] });
test('responsive duplicates and overlapping searches retain one identity with provenance', () => {
  const jobs = mergeCaptures([capture(), capture('Past month', '2026-10-24T02:00:00.000Z')]);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].observations.length, 2);
  assert.equal(jobs[0].role, 'Backend Engineer');
  assert.equal(jobs[0].seenInPastMonthSearch, true);
  assert.equal(jobs[0].firstCapturedAt, '2026-10-24T01:00:00.000Z');
  assert.equal(mergeCaptures([jobs, jobs])[0].observations.length, 2);
});
test('imports skip exact live identities and never modify the live snapshot', () => {
  const jobs = mergeCaptures([capture()]);
  for (const live of [
    [{ id: 'existing', url: 'https://www.linkedin.com/jobs/view/backend-4000000001/?trk=search', stage: 'Applied' }],
    [{ id: 'LI-4000000001', stage: 'Preparing' }],
    [{ id: 'existing', requisition: '4000000001' }]
  ]) {
    const before = structuredClone(live);
    assert.deepEqual(researchRows(jobs, live), []);
    assert.deepEqual(live, before);
  }
  assert.equal(linkedinId('https://example.org/jobs/view/4000000001/'), null);
});
test('validated CSV creates Research records with source timestamps and no invented details', () => {
  const rows = researchRows(mergeCaptures([capture()]), []);
  const [job] = importCsv(validatedCsv(rows));
  assert.equal(job.id, 'LI-4000000001');
  assert.equal(job.data.channel, 'LinkedIn');
  assert.equal(job.data.shortlisted, false);
  assert.equal(job.data.archived, false);
  assert.equal(job.data.stage, 'Not applied');
  assert.equal(job.data.description, '');
  assert.equal(job.data.postedAtText, '1 week ago');
  assert.equal(JSON.parse(job.data.sourceEvidence).observations[0].sourceText, card.text);
});
test('malformed captures fail before import preparation', () => {
  assert.throws(() => mergeCaptures([{ pages: [{ jobs: [{ id: 'bad', text: 'Incomplete' }] }] }]));
  assert.throws(() => mergeCaptures([{ ...capture(), capturedAt: '' }]));
});
