import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Personal data lives in the gitignored profile/ folder. Committed templates in profile.example/ fill any gap,
// so a fresh clone runs with every optional feature switched off.
export const repoRoot = fileURLToPath(new URL('../', import.meta.url));
export const exampleDir = path.join(repoRoot, 'profile.example');
export function profileDir(env = process.env) {
  return path.resolve(repoRoot, env.PROFILE_DIR || 'profile');
}
export function hasProfile(env = process.env) {
  return existsSync(path.join(profileDir(env), 'profile.json'));
}
export function profilePath(name, env = process.env) {
  return path.join(profileDir(env), name);
}
export function readProfileFile(name, env = process.env) {
  for (const dir of [profileDir(env), exampleDir]) {
    const file = path.join(dir, name);
    if (existsSync(file)) return readFileSync(file, 'utf8');
  }
  throw new Error(`${name} is missing from the profile and its template.`);
}
export function readProfileJson(name, env = process.env) {
  return JSON.parse(readProfileFile(name, env));
}
// Country drives location screening and job-board country flags; the time zone sets the tracker's calendar day.
// An empty country screens only the preferred locations. An empty time zone uses the system zone.
export function profileLocale(env = process.env) {
  const locale = readProfileJson('profile.json', env).locale ?? {};
  const country = typeof locale.country === 'string' ? locale.country.trim() : '';
  const configured = typeof locale.timeZone === 'string' ? locale.timeZone.trim() : '';
  if (!configured) return {country, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone};
  try { new Intl.DateTimeFormat('en-CA', {timeZone: configured}); }
  catch { throw new Error(`profile.json locale.timeZone "${configured}" is not an IANA time zone such as Europe/Berlin.`); }
  return {country, timeZone: configured};
}
export function screeningProfile(env = process.env) {
  return {...readProfileJson('screening.json', env), locale: profileLocale(env)};
}
// Company holds are opt-in. A disabled or missing manifest behaves as an empty one.
export function companyHoldManifest(env = process.env) {
  const holds = readProfileJson('holds.json', env);
  if (holds.enabled !== true) return {enabled: false, version: Number.isInteger(holds.version) ? holds.version : 1, companies: []};
  return {enabled: true, version: holds.version, companies: holds.companies ?? []};
}
// Referral contacts are opt-in too. Only enabled contacts with a named company can hold an application.
export function referralContacts(env = process.env) {
  const referrals = readProfileJson('referrals.json', env);
  if (referrals.enabled !== true) return [];
  return (referrals.contacts ?? []).filter(contact => typeof contact?.company === 'string' && contact.company.trim());
}
