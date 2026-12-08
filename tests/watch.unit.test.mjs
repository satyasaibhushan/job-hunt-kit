import test from 'node:test';
import assert from 'node:assert/strict';
import { detectApplyRoute } from '../server/discover/apply-route.mjs';
import { classifyPostings } from '../server/discover/identity.mjs';
import { mapHnComment, captureHn } from '../server/discover/hn.mjs';
import { allowedByRobots, createWatchReader } from '../server/discover/watch-http.mjs';
import { captureWatchSources } from '../server/discover/watch.mjs';
import config from './fixtures/profile/watch.json' with {type: 'json'};

process.env.PROFILE_DIR = new URL('./fixtures/profile', import.meta.url).pathname;
import { applyRouteLabel } from '../site/tracker/apply-route.mjs';

const capturedAt = '2026-11-19T09:45:10.000Z';
const map = (text, extras = {}) => mapHnComment({id: 345, text, ...extras}, {...config, country: 'India', capturedAt});

test('apply routes detect all supported ATS providers, board login, email and unknown URLs', () => {
  const cases = {
    'https://job-boards.eu.greenhouse.io/company/jobs/42': 'ats:greenhouse',
    'https://fixture.example/jobs?gh_jid=42': 'ats:greenhouse',
    'https://jobs.eu.lever.co/company/42/apply': 'ats:lever',
    'https://jobs.ashbyhq.com/company/42': 'ats:ashby',
    'https://careers.smartrecruiters.com/company/42': 'ats:smartrecruiters',
    'https://globex.wd5.myworkdayjobs.com/en-US/Jobs/job/42': 'ats:workday',
    'https://wd1.myworkdaysite.com/recruiting/company/jobs': 'ats:workday',
    'https://wellfound.com/jobs/42': 'board-login:wellfound',
    'mailto:jobs@acme.example': 'email',
    'https://jobs.lever.co.fixture.example/listing': 'unknown',
    'https://fixture.example/jobs/42': 'unknown'
  };
  for (const [applyUrl, applyRoute] of Object.entries(cases)) {
    assert.deepEqual(detectApplyRoute(applyUrl), {applyRoute, applyUrl});
    assert.ok(applyRouteLabel(applyRoute));
  }
  for (const value of ['', 'javascript:alert(1)', 'https://user:secret@' + 'lever.co/', 'mailto:incomplete']) {
    assert.deepEqual(detectApplyRoute(value), {applyRoute: 'unknown', applyUrl: ''});
  }
});

test('HN mapping preserves the posting, its scoped ID, the capture and the observed apply URL', () => {
  const job = map('Fixture &amp; Co | Hybrid | Senior Platform Engineer | Pune, India<p>Work on TypeScript &#x2F; Postgres.<p>Apply at: <a href="https://jobs.lever.co/fixture/42?x=1&amp;y=2">job page</a>', {created_at: capturedAt});
  assert.equal(job.company, 'Fixture & Co');
  assert.equal(job.role, 'Senior Platform Engineer');
  assert.equal(job.location, 'Pune, India');
  assert.equal(job.url, 'https://news.ycombinator.com/item?id=345');
  assert.equal(job.board, 'hn');
  assert.equal(job.postingId, '345');
  assert.equal(job.requisition, '');
  assert.equal(job.channel, 'HN Who is Hiring');
  assert.equal(job.queue, 'Discovered');
  assert.equal(job.postedAtText, '2026-11-19');
  assert.match(job.description, /\nWork on TypeScript \/ Postgres\.\nApply at:/);
  assert.deepEqual(JSON.parse(job.sourceEvidence), {
    capturedAt, board: 'hn', applyRoute: 'ats:lever', applyUrl: 'https://jobs.lever.co/fixture/42?x=1&y=2',
    id: '345', site: 'hn', job_url: job.url, date_posted: '2026-11-19', location: job.location
  });
});

test('HN applies configured filters and leaves absent application evidence empty', () => {
  const unspecified = map('Fixture | Data Engineer II | Remote (anywhere)<p>Help maintain our product.');
  assert.equal(unspecified.location, 'Remote (anywhere)');
  assert.equal(unspecified.postedAtText, '');
  assert.deepEqual(JSON.parse(unspecified.sourceEvidence).applyRoute, 'unknown');
  assert.deepEqual(JSON.parse(unspecified.sourceEvidence).applyUrl, '');
  const contact = map('Fixture | Backend Engineer | Ahmedabad<p>Send your CV to hiring@acme.example.');
  assert.equal(JSON.parse(contact.sourceEvidence).applyRoute, 'email');
  assert.equal(JSON.parse(contact.sourceEvidence).applyUrl, 'mailto:hiring@acme.example');
  const domestic = map('Fixture | Data Engineer<p>We are hiring in India.');
  assert.equal(domestic.location, 'We are hiring in India.');
  for (const text of [
    'Fixture | Backend Engineer | Remote (US only)<p>We have customers in India.',
    'Fixture | Backend Engineer | Remote (worldwide: US and UK only)',
    'Fixture | Backend Engineer | Remote (worldwide except India)',
    'Fixture | Product Designer | Pune',
    'Looking to work as a Backend Engineer in Pune',
    'Example Person | Backend Engineer | Pune<p>I am a software engineer seeking opportunities.'
  ]) assert.equal(map(text), null, text);
});

test('HN without a profile country matches only the listed location names', () => {
  const plain = (text) => mapHnComment({id: 346, text}, {...config, capturedAt});
  assert.equal(plain('Fixture | Backend Engineer | Pune').location, 'Pune');
  assert.equal(plain('Fixture | Backend Engineer | Chennai'), null);
  assert.equal(plain('Fixture | Backend Engineer | Remote (US only)'), null);
});

test('HN uses the latest hiring thread and does not take matches from replies or the looking-for-work thread', async () => {
  const calls = [];
  const readJson = async url => {
    calls.push(url);
    if (calls.length === 1) return {hits: [
      {title: 'Ask HN: Who wants to be hired? (November)', objectID: '889'},
      {title: 'Ask HN: Who is hiring? (November)', objectID: '888'},
      {title: 'Ask HN: Who is hiring? (October)', objectID: '777'}
    ]};
    return {children: [
      {id: 1, text: 'Fixture | Backend Engineer | Ahmedabad', children: [{id: 2, text: 'Reply | Backend Engineer | Pune'}]},
      {id: 3, text: null}
    ]};
  };
  const result = await captureHn(readJson, {...config, country: 'India'}, capturedAt);
  assert.equal(new URL(calls[0]).searchParams.get('tags'), 'story,author_whoishiring');
  assert.equal(calls[1], 'https://hn.algolia.com/api/v1/items/888');
  assert.equal(result.scanned, 2);
  assert.deepEqual(result.postings.map(({postingId}) => postingId), ['1']);
});

test('watch reports policy blocks and inaccessible sources separately from an empty capture', async () => {
  let calls = 0;
  const result = await captureWatchSources(['yc', 'getro-peakxv', 'getro-accel', 'hn', 'goodfit', 'indeed', 'naukri'], capturedAt, async () => {
    calls++;
    throw new Error('HTTP 429 from hn.algolia.com.');
  });
  assert.equal(calls, 1);
  assert.deepEqual(result.postings, []);
  const statusFor = board => result.boards.find(item => item.board === board).status;
  assert.equal(statusFor('hn'), 'unreachable');
  assert.equal(statusFor('goodfit'), 'manual');
  for (const source of ['yc', 'getro-peakxv', 'getro-accel', 'indeed', 'naukri']) assert.equal(statusFor(source), 'blocked by policy');
  for (const source of ['linkedin', 'instahyre', 'cutshort', 'hirist', 'wellfound']) assert.equal(statusFor(source), "needs your signed-in session: not polled");
});

test('sources switched off in the profile are reported and never polled', async () => {
  let calls = 0;
  const off = {sources: {hn: {enabled: false}}};
  const result = await captureWatchSources(['hn', 'yc'], capturedAt, async () => { calls++; return {hits: []}; }, off);
  assert.equal(calls, 0);
  assert.deepEqual(result.boards.filter(item => item.board === 'hn' || item.board === 'yc').map(item => item.status), ['disabled', 'disabled']);
});

test('robots applies the most specific rule and stops at a disallow before reading job data', async () => {
  const robots = 'User-agent: *\nDisallow: /api/\nAllow: /api/public$\nDisallow: /*?private=*\n\nUser-agent: OtherBot\nDisallow: /';
  assert.equal(allowedByRobots(robots, '/api/public'), true);
  assert.equal(allowedByRobots(robots, '/api/public?limit=3'), false);
  assert.equal(allowedByRobots(robots, '/news?private=1'), false);
  assert.equal(allowedByRobots(robots + '\n\nUser-agent: job-hunt-kit-watcher\nAllow: /api/', '/api/private'), true);
  const reads = [];
  const readJson = createWatchReader(async url => {
    reads.push(url.pathname);
    return {status: 200, body: robots};
  });
  await assert.rejects(readJson('https://fixture.example/api/private'), /robots\.txt disallows/);
  assert.deepEqual(reads, ['/robots.txt']);
});

test('provider IDs dedupe old and archived watcher records and stay scoped across boards', () => {
  const archived = {id: 'old', company: 'Fixture', role: 'Backend Engineer', archived: true, sourceEvidence: {board: 'hn', id: '345'}};
  const sample = {postingId: '345', company: 'Different company name', role: 'Backend Engineer'};
  const rows = classifyPostings([{...sample, board: 'hn'}, {...sample, board: 'getro-accel'}], [archived]);
  assert.deepEqual(rows.map(row => row.status), ['exact match', 'new']);
  assert.equal(rows[0].match.archived, true);
});
