import test from 'node:test';
import assert from 'node:assert/strict';
import { rankRoles, score } from '../site/tracker/palette.mjs';

test('prefixes outrank word starts, substrings and scattered letters', () => {
  const scores = ['Engineering', 'Product Engineer', 'Reengineer', 'Enterprise Group'].map(s => score(s, 'eng'));
  assert.deepEqual(scores, [4, 3, 2, 1]);
  assert.equal(score('Elsewhere', 'eng'), 0);
});

test('roles match either field and ties prefer the latest twenty updates', () => {
  const jobs = Array.from({length: 22}, (_, i) => ({company: 'Acme', role: 'Engineer', updatedAt: String(i).padStart(2, '0')}));
  for (const query of ['acme', 'ENG']) {
    assert.deepEqual(rankRoles(jobs, query), jobs.slice(2).reverse());
  }
});
