import { companyHoldManifest } from '../profile.mjs';
import { TrackerError } from './model.mjs';

// Holds are opt-in (profile/holds.json, enabled: true). When they are off, the manifest is empty:
// nothing is held, and moving a role into the 'Major company hold' queue is refused.
const companyKey = company => String(company ?? '').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '');
function loadManifest(env = process.env) {
  const manifest = companyHoldManifest(env);
  const employersByJobId = new Map();
  for (const {name, aliases = [], jobIds = []} of manifest.companies) {
    const employers = new Set([name, ...aliases].map(companyKey));
    for (const id of jobIds) {
      if (employersByJobId.has(id)) throw new Error(`Duplicate job ID in company hold manifest: ${id}.`);
      employersByJobId.set(id, employers);
    }
  }
  return {manifest, employersByJobId};
}

export function isCompanyHold(queue) {
  return typeof queue === 'string' && queue.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase() === 'major company hold';
}

export function exportCompanyHolds() {
  const {manifest, employersByJobId} = loadManifest();
  return {...structuredClone(manifest), jobIds: [...employersByJobId.keys()]};
}

export function companyHoldScope(id) {
  const {manifest, employersByJobId} = loadManifest();
  if (employersByJobId.has(id)) return {version: manifest.version, jobIds: [id]};
}

export function validateCompanyHoldScope(scope, jobs) {
  const {manifest, employersByJobId} = loadManifest();
  if (!manifest.enabled && jobs.length) {
    throw new TrackerError('Company holds are turned off in profile/holds.json.');
  }
  for (const {id, company} of jobs) {
    if (!employersByJobId.get(id)?.has(companyKey(company))) {
      throw new TrackerError(`Company hold for ${id} (${company}) is outside the approved manifest.`);
    }
  }
  if (!scope || !Number.isInteger(scope.version)) {
    throw new TrackerError('Company hold changes require holdManifest with a version and exact jobIds.');
  }
  if (scope.version !== manifest.version) {
    throw new TrackerError('Company hold manifest version changed. Export the current manifest before retrying.', 409);
  }
  const expected = new Set(jobs.map(({id}) => id));
  if (!Array.isArray(scope.jobIds) || scope.jobIds.length !== expected.size) {
    throw new TrackerError('Company hold manifest jobIds must match the exact affected Record IDs.');
  }
  const supplied = new Set(scope.jobIds);
  if ([...expected].some(id => !supplied.has(id))) {
    throw new TrackerError('Company hold manifest jobIds must match the exact affected Record IDs.');
  }
}

export function validateCompanyHoldUpdate(scope, id, before, after) {
  const wasHeld = isCompanyHold(before.queue), willBeHeld = isCompanyHold(after.queue);
  if (!wasHeld && !willBeHeld) return;
  if (before.queue === after.queue && before.company === after.company) return;
  const jobs = [];
  if (wasHeld) jobs.push({id, company: before.company});
  if (willBeHeld) jobs.push({id, company: after.company});
  validateCompanyHoldScope(scope, jobs);
}
