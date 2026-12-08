import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { captureWatchSources } from '../server/discover/watch.mjs';
import { companyHoldManifest, exampleDir, hasProfile, profileDir, profileLocale, readProfileJson, screeningProfile } from '../server/profile.mjs';
import { exportCompanyHolds } from '../server/tracker/company-holds.mjs';

const dirs = [];
test.after(() => Promise.all(dirs.map(dir => rm(dir, {recursive: true, force: true}))));
async function emptyProfile() {
  const dir = await mkdtemp(path.join(tmpdir(), 'job-hunt-kit-profile-test-'));
  dirs.push(dir);
  return dir;
}

test('PROFILE_DIR overrides the default profile folder', () => {
  assert.equal(profileDir({PROFILE_DIR: '/tmp/somewhere'}), '/tmp/somewhere');
  assert.match(profileDir({}), /[\\/]profile$/);
});

test('a fresh clone with no profile falls back to the committed templates', async () => {
  const env = {PROFILE_DIR: await emptyProfile()};
  assert.equal(hasProfile(env), false);
  for (const name of ['profile.json', 'screening.json', 'watch.json', 'boards.json', 'holds.json', 'referrals.json', 'application-profile.json']) {
    assert.deepEqual(readProfileJson(name, env), JSON.parse(await readFile(path.join(exampleDir, name), 'utf8')), name);
  }
  assert.throws(() => readProfileJson('missing.json', env), /missing from the profile and its template/);
});

test('profile files override templates one file at a time', async () => {
  const dir = await emptyProfile();
  await writeFile(path.join(dir, 'profile.json'), JSON.stringify({version: 1, nook: {spaces: {apply: 'Jobs', scout: 'Scout'}}}));
  const env = {PROFILE_DIR: dir};
  assert.equal(hasProfile(env), true);
  assert.equal(readProfileJson('profile.json', env).nook.spaces.apply, 'Jobs');
  const systemZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  assert.deepEqual(screeningProfile(env), {...JSON.parse(await readFile(path.join(exampleDir, 'screening.json'), 'utf8')), locale: {country: '', timeZone: systemZone}});
});

test('locale comes from profile.json, falls back to the system time zone and rejects unknown zones', async () => {
  const dir = await emptyProfile();
  const env = {PROFILE_DIR: dir};
  const write = locale => writeFile(path.join(dir, 'profile.json'), JSON.stringify({version: 1, locale}));
  await write({country: ' Germany ', timeZone: 'Europe/Berlin'});
  assert.deepEqual(profileLocale(env), {country: 'Germany', timeZone: 'Europe/Berlin'});
  await write({country: '', timeZone: ' '});
  assert.deepEqual(profileLocale(env), {country: '', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone});
  await write({country: 'Germany', timeZone: 'Mars/Olympus'});
  assert.throws(() => profileLocale(env), /not an IANA time zone/);
});

test('company holds are off unless the profile turns them on', async () => {
  const dir = await emptyProfile();
  const env = {PROFILE_DIR: dir};
  assert.deepEqual(companyHoldManifest(env), {enabled: false, version: 1, companies: []});
  // Companies listed while disabled still hold nothing.
  await writeFile(path.join(dir, 'holds.json'), JSON.stringify({enabled: false, version: 4, companies: [{name: 'Globex', jobIds: ['JB-1']}]}));
  assert.deepEqual(companyHoldManifest(env), {enabled: false, version: 4, companies: []});
  await writeFile(path.join(dir, 'holds.json'), JSON.stringify({enabled: true, version: 4, companies: [{name: 'Globex', jobIds: ['JB-1']}]}));
  assert.deepEqual(companyHoldManifest(env).companies.map(company => company.name), ['Globex']);
  const previous = process.env.PROFILE_DIR;
  process.env.PROFILE_DIR = dir;
  try { assert.deepEqual(exportCompanyHolds().jobIds, ['JB-1']); }
  finally { if (previous === undefined) delete process.env.PROFILE_DIR; else process.env.PROFILE_DIR = previous; }
});

test('the template watch config polls nothing', async () => {
  const config = JSON.parse(await readFile(path.join(exampleDir, 'watch.json'), 'utf8'));
  let calls = 0;
  const result = await captureWatchSources(Object.keys(config.sources), '2026-11-20T00:00:00.000Z', async () => { calls++; return {}; }, config);
  assert.equal(calls, 0);
  const polled = result.boards.filter(board => Object.hasOwn(config.sources, board.board));
  assert.equal(polled.length, Object.keys(config.sources).length);
  assert.ok(polled.every(board => board.status === 'disabled'));
});

test('templates carry no personal values, only empty shapes and switches', async () => {
  const holds = JSON.parse(await readFile(path.join(exampleDir, 'holds.json'), 'utf8'));
  assert.equal(holds.enabled, false);
  assert.deepEqual(holds.companies, []);
  const referrals = JSON.parse(await readFile(path.join(exampleDir, 'referrals.json'), 'utf8'));
  assert.equal(referrals.enabled, false);
  assert.deepEqual(referrals.contacts, []);
  assert.deepEqual(referrals.rules, {}, 'referral rules are the user\'s own, set in /setup');
  const boards = JSON.parse(await readFile(path.join(exampleDir, 'boards.json'), 'utf8'));
  assert.ok(Object.values(boards.boards).every(board => board.enabled === false && board.searches.length === 0));
});
