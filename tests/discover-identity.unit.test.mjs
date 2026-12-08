import assert from 'node:assert/strict';
import test from 'node:test';
import { canonicalUrl, classifyPostings, normaliseCompany, normaliseTitle } from '../server/discover/identity.mjs';

test('title abbreviations expand before possible-duplicate scoring', () => {
  const company = 'Example Systems', location = 'Bengaluru';
  for (const [short, full] of [
    ['Sr. Software Engineer', 'Senior Software Engineer'], ['Snr. Software Eng.', 'Senior Software Engineer'],
    ['Jr. Java Dev', 'Junior Java Developer'], ['Software Eng. Mgr.', 'Software Engineer Manager']
  ]) {
    const [result] = classifyPostings([{company, location, role: short}], [{company, location, role: full}]);
    assert.equal(result.status, 'possible duplicate', short);
    assert.equal(result.scores.title, 1);
  }
});

test('canonical URLs fold LinkedIn slug, host and tracking variants', () => {
  const clean = 'https://linkedin.com/jobs/view/987654';
  assert.equal(canonicalUrl('https://WWW.LinkedIn.com/jobs/view/software-engineer-987654/?utm_source=email&trk=jobs&refId=one&trackingId=two'), clean);
  assert.equal(canonicalUrl('https://linkedin.com/jobs/view/987654?trkInfo=mail'), clean);
  assert.equal(canonicalUrl('javascript:alert(1)'), '');
  assert.equal(canonicalUrl('https://user:secret@' + 'linkedin.com/jobs/view/987654'), '');
});

test('canonical URLs preserve functional query IDs, path case and fragments', () => {
  assert.equal(canonicalUrl('https://www.indeed.com/viewjob?vjk=Other&fbclid=ignored&jk=Key'),
    'https://indeed.com/viewjob?jk=Key&vjk=Other');
  assert.notEqual(canonicalUrl('https://indeed.com/jobs?vjk=One'), canonicalUrl('https://indeed.com/jobs?vjk=Two'));
  assert.equal(canonicalUrl('https://WWW.example.com/Jobs?utm_campaign=test&gh_jid=42&a=1#/Jobs/42'),
    'https://example.com/Jobs?a=1&gh_jid=42#/Jobs/42');
  assert.equal(canonicalUrl('https://www.linkedin.com/jobs/search/?trackingId=test&currentJobId=123'),
    'https://linkedin.com/jobs/search/?currentJobId=123');
});

test('company normalization removes trailing legal suffixes and keeps employer words', () => {
  for (const suffix of ['Pvt Ltd', 'Private Limited', 'Pvt. Ltd.', 'Pvt.Ltd.', 'Inc.', ', LLC', 'Limited LLC']) {
    assert.equal(normaliseCompany(`  EXAMPLE   Technologies ${suffix} `), 'example technologies');
  }
  assert.notEqual(normaliseCompany('Example Technologies'), normaliseCompany('Example'));
  assert.equal(normaliseCompany('Inc Research'), 'inc research');
});

const posting = (patch = {}) => ({
  id: 'incoming', company: 'Imaginary Systems LLC', role: 'Senior Software Engineer',
  location: 'Bengaluru, Karnataka, India', board: 'linkedin', ...patch
});
const existing = (patch = {}) => ({
  id: 'existing', company: 'Imaginary Systems', role: 'Senior Software Engineer',
  location: 'Bangalore', stage: 'Applied', archived: true, ...patch
});

test('repost matches the archived application by a stored board posting ID', () => {
  const tracked = existing({sourceEvidence: {board: 'LinkedIn', postingId: 'li-321'}});
  const [result] = classifyPostings([posting({postingId: 'li-321', url: 'https://www.linkedin.com/jobs/view/reposted-321?trk=new'})], [tracked]);
  assert.equal(result.status, 'exact match');
  assert.deepEqual(result.match, tracked);
});

test('existing board URL supplies an ID when older source evidence is absent', () => {
  const tracked = existing({url: 'https://www.linkedin.com/jobs/search/?currentJobId=321', requisition: '321'});
  const [result] = classifyPostings([posting({postingId: 'li-321', url: 'https://linkedin.com/jobs/view/321'})], [tracked]);
  assert.equal(result.status, 'exact match');
  assert.equal(result.match.id, 'existing');
});

test('same employer requisition matches across boards, while same-title sibling requisitions are new', () => {
  const tracked = existing({requisition: 'REQ-0042'});
  const [matched, sibling] = classifyPostings([
    posting({id: 'match', requisition: 'REQ-0042', board: 'naukri', postingId: 'nk-001'}),
    posting({id: 'sibling', requisition: 'REQ-0043', postingId: 'li-002'})
  ], [tracked]);
  assert.equal(matched.status, 'exact match');
  assert.equal(sibling.status, 'new');
});

test('source posting IDs on different boards do not count as conflicting employer requisitions', () => {
  const [result] = classifyPostings([
    posting({postingId: 'li-321', requisition: 'li-321'})
  ], [existing({url: 'https://naukri.com/job-listings-senior-engineer-123456', requisition: '123456'})]);
  assert.equal(result.status, 'possible duplicate');
});

test('Bengaluru and Bangalore can match fuzzily, while conflicting cities and workplace modes stay distinct', () => {
  const tracked = existing({location: 'Greater Bangalore Metropolitan Area (Hybrid)'});
  const results = classifyPostings([
    posting({id: 'local', location: 'Bengaluru, Karnataka, India (Hybrid)', role: 'Senior Sofware Engineer'}),
    posting({id: 'different city', location: 'Chennai, Tamil Nadu, India (Hybrid)'}),
    posting({id: 'different mode', location: 'Bengaluru, India (Remote)'})
  ], [tracked]);
  assert.equal(results[0].status, 'possible duplicate');
  assert.equal(results[0].match.id, 'existing');
  assert.equal(results[0].scores.company, 1);
  assert.ok(results[0].scores.title >= 0.90 && results[0].scores.title < 1);
  assert.equal(results[1].status, 'new');
  assert.equal(results[2].status, 'new');
});

test('similar titles for different levels, teams or C++ and C# stay distinct', () => {
  assert.equal(normaliseTitle(' Senior C++ Engineer  '), 'senior c++ engineer');
  assert.equal(normaliseTitle('Senior C# Engineer'), 'senior c# engineer');
  for (const [a, b] of [
    ['Senior Software Engineer, Application Platform', 'Staff Software Engineer, Application Platform'],
    ['Software Engineer II, Application Platform', 'Software Engineer III, Application Platform'],
    ['SDE2, Application Platform', 'SDE3, Application Platform'],
    ['Senior Software Engineer (Team Data One)', 'Senior Software Engineer (Team Data Two)'],
    ['Senior C++ Software Engineer, Backend Platform', 'Senior C# Software Engineer, Backend Platform']
  ]) {
    const [result] = classifyPostings([posting({role: a})], [existing({role: b})]);
    assert.equal(result.status, 'new', `${a} / ${b}`);
  }
});

test('free-form tracker location labels preserve the city without implying remote work', () => {
  for (const location of ['Bengaluru office', 'Bangalore Urban Remote Work Policy In office']) {
    const [result] = classifyPostings([posting()], [existing({location})]);
    assert.equal(result.status, 'possible duplicate', location);
  }
});

test('matches within a batch by canonical URL even when the posting ID and date are absent', () => {
  const result = classifyPostings([
    posting({id: 'first', url: 'https://example.org/careers?gh_jid=123&trk=first'}),
    posting({id: 'second', url: 'https://www.example.org/careers?gh_jid=123&trk=second'})
  ], []);
  assert.equal(result[0].status, 'new');
  assert.equal(result[1].status, 'exact match');
  assert.equal(result[1].match.id, 'first');
});
