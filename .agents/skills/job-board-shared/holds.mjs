// Company fences shared by every board skill. Both lists are opt-in profile files and match exact
// normalized names or aliases, never substrings.
import { companyHoldManifest, referralContacts } from '../../../server/profile.mjs';

export const normalized = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '');

export function loadFences(env = process.env) {
  return {holds: companyHoldManifest(env), referrals: referralContacts(env)};
}

// Returns {kind, company, reason} for a fenced company, or null when it is open.
export function companyFence(company, {holds, referrals} = loadFences()) {
  const key = normalized(company);
  if (!key) return null;
  const hold = (holds?.companies ?? []).find(entry => [entry.name, ...(entry.aliases ?? [])].some(alias => normalized(alias) === key));
  if (hold) return {kind: 'company-hold', company: hold.name, reason: holds.rule || 'Company hold'};
  const contact = (referrals ?? []).find(entry => normalized(entry.company) === key);
  if (contact) return {kind: 'referral', company: contact.company, reason: 'Active referral contact'};
  return null;
}

export function heldJobId(id, {holds} = loadFences()) {
  return (holds?.companies ?? []).find(entry => (entry.jobIds ?? []).includes(id))?.name ?? null;
}
