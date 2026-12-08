import assert from 'node:assert/strict';
import test from 'node:test';
import { exportCsv, importCsv } from '../server/tracker/model.mjs';
import { mapJobSpyRow, parseJobSpyJsonl } from '../server/discover/jobspy.mjs';

const jsonl = String.raw`{"id":"nk-123456","site":"naukri","job_url":"https://www.naukri.com/job-listings-example-123456?utm_source=fixture","job_url_direct":"https://example.org/apply/42","title":"Senior Software Engineer","company":"Example Systems Pvt Ltd","location":"Bengaluru, India","date_posted":"2026-11-18","job_type":"fulltime","salary_source":"direct_data","interval":"yearly","min_amount":3000000,"max_amount":5000000,"currency":"INR","is_remote":false,"job_level":"mid-senior level","job_function":"Engineering","listing_type":"standard","emails":"careers@example.org","description":"Build products.\n\n## Responsibilities\n- Maintain the API.\n\n**Requirements:**\n- Three years of experience.\n\n## Benefits\n- Flexible hours.","company_industry":"Software","company_url":"https://www.naukri.com/example-systems","company_logo":"https://example.org/logo.png","company_url_direct":"https://example.org","company_addresses":"Bengaluru, India","company_num_employees":"51-200","company_revenue":"Source-reported revenue range","company_description":"Example Systems builds software.","skills":"TypeScript, Postgres","experience_range":"3-5 years","company_rating":4.5,"company_reviews_count":12,"vacancy_count":2,"work_from_home_type":"Hybrid"}
{"site":"linkedin","id":"li-9","title":"Engineer","company":"Example Studio","is_remote":false}
`;
const [row, sparseRow] = parseJobSpyJsonl(jsonl);
const capturedAt = '2026-11-19T23:34:56.789Z';

test('maps the complete JobSpy JSONL field set into tracker CSV fields and capture evidence', () => {
  const {board, postingId, ...data} = mapJobSpyRow(row, {
    board: 'naukri', capturedAt, warnings: ['WARNING: Naukri: a detail request failed.']
  });
  assert.equal(board, 'naukri');
  assert.equal(postingId, 'nk-123456');
  const [saved] = importCsv(exportCsv([{id: 'JS-naukri-nk-123456', data: {...data, stage: 'Not applied'}}]));
  assert.deepEqual(saved.data, {
    company: row.company, role: row.title, url: row.job_url, requisition: row.id,
    location: 'Bengaluru, India (Hybrid)', channel: 'Naukri', queue: 'Discovered', stage: 'Not applied',
    nextAction: '', nextActionDate: '', notes: '', contact: '', resumeVersion: '',
    description: row.description, companyWebsite: '', companySummary: row.company_description,
    employmentType: row.job_type, experience: row.experience_range, skills: row.skills,
    responsibilities: '- Maintain the API.', requirements: '- Three years of experience.',
    postedAtText: row.date_posted, sourceNotes: 'WARNING: Naukri: a detail request failed.', sourceEvidence: data.sourceEvidence,
    pay: 'INR 3000000 to 5000000 (yearly)', checkedAt: '2026-11-19',
    appliedAt: '', lastContactAt: '', advancedAt: '', closedAt: '', closedFrom: '', closeReason: '',
    shortlisted: false, archived: false, starred: false, timeline: []
  });
  const expectedEvidence = {...row, capturedAt, board};
  for (const field of ['title', 'company', 'job_type', 'description', 'company_description', 'skills', 'experience_range']) {
    delete expectedEvidence[field];
  }
  assert.deepEqual(JSON.parse(data.sourceEvidence), expectedEvidence);
});

test('keeps sparse fields empty and preserves a false remote observation only as evidence', () => {
  const job = mapJobSpyRow(sparseRow, {board: 'linkedin', capturedAt});
  assert.equal(job.channel, 'LinkedIn');
  assert.equal(job.requisition, 'li-9');
  for (const field of ['url', 'postedAtText', 'location', 'experience', 'skills', 'pay', 'sourceNotes']) {
    assert.equal(job[field], '', field);
  }
  assert.equal(JSON.parse(job.sourceEvidence).is_remote, false);
});

test('keeps heuristic pay, unverified websites and Naukri fallback work mode as evidence', () => {
  const job = mapJobSpyRow({
    ...row, salary_source: 'description', work_from_home_type: 'Work from office', job_url: 'not an HTTP URL'
  }, {board: 'naukri', capturedAt});
  assert.equal(job.pay, '');
  assert.equal(job.location, row.location);
  assert.equal(job.url, '');
  assert.match(job.sourceNotes, /invalid posting URL/);
  const evidence = JSON.parse(job.sourceEvidence);
  assert.equal(evidence.salary_source, 'description');
  assert.equal(evidence.max_amount, 5000000);
  assert.equal(evidence.work_from_home_type, 'Work from office');
  assert.equal(evidence.job_url, 'not an HTTP URL');
  assert.equal(evidence.company_url_direct, 'https://example.org');
});

test('uses original intervals and preserves a single published bound', () => {
  const job = mapJobSpyRow({site: 'indeed', id: 'in-key', salary_source: 'direct_data', min_amount: 0, currency: 'INR', interval: 'monthly'}, {
    board: 'indeed', capturedAt
  });
  assert.equal(job.channel, 'Indeed');
  assert.equal(job.pay, 'INR from 0 (monthly)');
  assert.equal(mapJobSpyRow({site: 'google'}, {board: 'google', capturedAt}).channel, 'Google Jobs');
});

test('bounds long tracker text and preserves valid JSON and identity when truncating metadata', () => {
  const job = mapJobSpyRow({
    ...row, company_description: 'x'.repeat(30001), company_addresses: '"'.repeat(45000)
  }, {board: 'naukri', capturedAt, warnings: ['y'.repeat(30001)]});
  for (const field of ['companySummary', 'sourceNotes']) {
    assert.ok(job[field].length <= 30000);
    assert.match(job[field], /\[truncated\]$/);
  }
  assert.ok(job.sourceEvidence.length <= 30000);
  const evidence = JSON.parse(job.sourceEvidence);
  assert.equal(evidence.capturedAt, capturedAt);
  assert.equal(evidence.id, row.id);
  assert.equal(evidence.job_url_direct, row.job_url_direct);
  assert.match(evidence.company_addresses, /\[truncated\]$/);
});
