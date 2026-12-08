import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadAllowlist, loadDenylist, scanText } from '../scripts/leak-scan.mjs';

// Sensitive-looking samples are split so this file never trips the scanner it tests.
const rules = text => scanText(text, {denylist: null}).map(hit => hit.rule);

test('generic rules catch personal emails, phones, home paths and secrets', () => {
  assert.deepEqual(rules('mail ' + 'jordan.lee' + '@' + 'gmail.com'), ['email']);
  assert.deepEqual(rules('call +91 ' + '98765 43210'), ['phone']);
  assert.deepEqual(rules('see /Us' + 'ers/jordan/notes'), ['home path']);
  assert.deepEqual(rules('token ' + 'ghp_' + 'a'.repeat(36)), ['GitHub token']);
  assert.deepEqual(rules('key ' + 'AKIA' + 'ABCDEFGHIJKLMNOP'), ['AWS key']);
  assert.deepEqual(rules('-----BEGIN ' + 'OPENSSH PRIVATE KEY-----'), ['private key']);
});

test('placeholders used in docs and fixtures pass', () => {
  assert.deepEqual(rules('alex@example.com hiring@acme.example noreply@github.com +1 555 0100 0100 /Users/alex/kit /home/runner/work $HOME'), []);
});

test('the private denylist matches whole words case-insensitively and reports lines, never values', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'job-hunt-kit-leak-test-'));
  try {
    const file = path.join(dir, 'denylist.txt');
    await writeFile(file, '# comment\nGlobex\nJB-1234\n\n');
    const denylist = loadDenylist(file);
    const hits = scanText('ok line\nApplied at GLOBEX today\nGlobexian is fine\nRecord JB-1234.', {denylist});
    assert.deepEqual(hits, [{rule: 'denylist', line: 2}, {rule: 'denylist', line: 4}]);
    assert.deepEqual(scanText(String.raw`const card = 'Engineer\nGlobex\tRemote';`, {denylist}), [{rule: 'denylist', line: 1}]);
    assert.deepEqual(scanText('nGlobex and xGlobex', {denylist}), []);
    assert.equal(loadDenylist(path.join(dir, 'missing.txt')), null);
    await writeFile(file, '# only comments\n');
    assert.equal(loadDenylist(file), null);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('allowlisted public strings are masked before any rule runs, keeping line numbers', () => {
  const denylist = /(?<![A-Za-z0-9])(?:nook)(?![A-Za-z0-9])/gi;
  const text = 'Install from https://github.com/owner/Nook\nThen open Nook settings';
  assert.deepEqual(scanText(text, {denylist, allowlist: ['github.com/owner/Nook']}), [{rule: 'denylist', line: 2}]);
  assert.ok(loadAllowlist().length > 0);
});
