import test from 'node:test';
import assert from 'node:assert/strict';
import { companyFence, heldJobId, loadFences } from './holds.mjs';

const fences = {
  holds: {enabled: true, rule: 'Wait for the referral reply', companies: [{name: 'Globex', aliases: ['Globex Corporation'], jobIds: ['JB-1']}]},
  referrals: [{name: 'Sam Contact', company: 'Initech'}]
};

test('holds and referrals match exact names and aliases, never substrings', () => {
  assert.deepEqual(companyFence('globex corporation', fences), {kind: 'company-hold', company: 'Globex', reason: 'Wait for the referral reply'});
  assert.equal(companyFence('Initech', fences).kind, 'referral');
  assert.equal(companyFence('Globex Partner Services', fences), null);
  assert.equal(companyFence('', fences), null);
  assert.equal(heldJobId('JB-1', fences), 'Globex');
  assert.equal(heldJobId('JB-2', fences), null);
});

test('the committed templates fence nothing', () => {
  const env = {PROFILE_DIR: 'profile.example'};
  const empty = loadFences(env);
  assert.deepEqual(empty, {holds: {enabled: false, version: 1, companies: []}, referrals: []});
  assert.equal(companyFence('Globex', empty), null);
});
