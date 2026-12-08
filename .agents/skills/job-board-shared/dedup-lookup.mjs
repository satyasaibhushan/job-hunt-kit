// Read-only dedup lookup for job-board skills.
// Returns slim rows for exact record IDs, URLs, requisitions, source-ID URL fragments and company names,
// so a skill never needs to dump the whole tracker per job.
//
// Usage (repo root):
//   node .agents/skills/job-board-shared/dedup-lookup.mjs /tmp/run/lookup.json
// lookup.json: {"ids":["NK-123"],"urls":["https://..."],"requisitions":["123"],"urlContains":["123"],"companies":["Acme"]}
// Every key is optional. Company matches are case-insensitive and exact; they flag possible cross-source
// duplicates for review, never identity.
import { readFile } from 'node:fs/promises';
import { openStore } from '../../../server/tracker/store.mjs';
import { companyFence, heldJobId, loadFences } from './holds.mjs';

const file = process.argv[2];
if (!file) { console.error('Usage: dedup-lookup.mjs LOOKUP_JSON'); process.exit(2); }
const input = JSON.parse(await readFile(file, 'utf8'));
const list = key => [...new Set((input[key] ?? []).map(String).map(s => s.trim()).filter(Boolean))];
const ids = new Set(list('ids')), urls = new Set(list('urls')), reqs = new Set(list('requisitions'));
const fragments = list('urlContains');
const rawCompanies = list('companies');
const companies = new Set(rawCompanies.map(s => s.toLowerCase()));

// Company holds and referral contacts come from the profile and apply only when switched on there.
const fences = loadFences();
const holds = [];
for (const company of rawCompanies) {
  const fence = companyFence(company, fences);
  if (fence) holds.push({input: company, ...fence});
}
for (const id of ids) {
  const company = heldJobId(id, fences);
  if (company) holds.push({input: id, kind: 'held-record', company, reason: fences.holds.rule || 'Company hold'});
}

const {jobs} = await openStore().read();
const matches = [];
for (const job of [...jobs].sort((a, b) => a.id.localeCompare(b.id))) {
  const id = job.id;
  const data = job.data ?? {};
  const url = data.url ?? '';
  const hit = ids.has(id) || urls.has(url) || reqs.has(data.requisition ?? '')
    || fragments.some(fragment => url.includes(fragment)) || companies.has(String(data.company ?? '').trim().toLowerCase());
  if (!hit) continue;
  matches.push({
    id, version: job.version, company: data.company, role: data.role, stage: data.stage, channel: data.channel,
    queue: data.queue, url, requisition: data.requisition, appliedAt: data.appliedAt,
    archived: data.archived === true, shortlisted: data.shortlisted === true
  });
}
console.log(JSON.stringify({matches, holds}, null, 2));
