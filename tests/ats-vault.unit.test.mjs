import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  defaultAccount,
  ensureAtsAccount,
  generateStrongPassword,
  loadIndex,
  normalizeHost,
  readAtsPassword,
  serviceNameForHost
} from '../scripts/ats-vault.mjs';

function makeMemoryKeychain() {
  const store = new Map();
  return {
    store,
    get({ service, account }) {
      return store.get(`${service}|${account}`) ?? null;
    },
    set({ service, account, password }) {
      store.set(`${service}|${account}`, password);
    }
  };
}

test('normalizeHost accepts hostnames and full Workday URLs', () => {
  assert.equal(normalizeHost('https://acme.wd1.myworkdayjobs.example/External/job/abc'), 'acme.wd1.myworkdayjobs.example');
  assert.equal(normalizeHost('GLOBEX.wd5.myworkdayjobs.example/'), 'globex.wd5.myworkdayjobs.example');
  assert.equal(serviceNameForHost('globex.wd5.myworkdayjobs.example'), 'job-hunt-kit-ats:globex.wd5.myworkdayjobs.example');
});

test('generateStrongPassword satisfies Workday password rules without shell/JSON quotes', () => {
  for (let i = 0; i < 20; i++) {
    const pw = generateStrongPassword(24);
    assert.equal(pw.length, 24);
    assert.match(pw, /[A-Z]/);
    assert.match(pw, /[a-z]/);
    assert.match(pw, /[0-9]/);
    assert.match(pw, /[!@#$%^&*\-_=+]/);
    assert.doesNotMatch(pw, /['"`\\\s]/);
  }
});

test('ensureAtsAccount generates once, reuses existing password, and never writes password to index file', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats-vault-test-'));
  const indexPath = path.join(tmpDir, 'ats-accounts.json');
  const keychain = makeMemoryKeychain();
  let calls = 0;

  try {
    const first = ensureAtsAccount({
      host: 'https://acme.wd1.myworkdayjobs.example/External/job/123',
      company: 'Acme',
      account: 'alex@acme.example',
      indexPath,
      keychain,
      passwordGenerator: () => {
        calls++;
        return 'Generated#Pass12345678Aa';
      }
    });
    assert.equal(first.existed, false);
    assert.equal(first.host, 'acme.wd1.myworkdayjobs.example');
    assert.equal(calls, 1);

    const second = ensureAtsAccount({
      host: 'acme.wd1.myworkdayjobs.example',
      company: 'Acme',
      account: 'alex@acme.example',
      indexPath,
      keychain,
      passwordGenerator: () => {
        calls++;
        return 'ShouldNotOverwrite!99Zz';
      }
    });
    assert.equal(second.existed, true);
    assert.equal(calls, 1);
    assert.equal(readAtsPassword('acme.wd1.myworkdayjobs.example', { account: 'alex@acme.example', keychain }), 'Generated#Pass12345678Aa');

    const rawIndex = fs.readFileSync(indexPath, 'utf8');
    assert.doesNotMatch(rawIndex, /Generated#Pass/);
    const idx = loadIndex(indexPath);
    assert.equal(idx.accounts['acme.wd1.myworkdayjobs.example'].account, 'alex@acme.example');
    assert.equal(idx.accounts['acme.wd1.myworkdayjobs.example'].company, 'Acme');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('the Keychain account comes from the application profile and is required', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ats-vault-profile-'));
  try {
    assert.throws(() => defaultAccount({PROFILE_DIR: 'profile.example'}), /contact\.email/);
    fs.writeFileSync(path.join(dir, 'application-profile.json'), JSON.stringify({contact: {email: ' alex@acme.example '}}));
    assert.equal(defaultAccount({PROFILE_DIR: dir}), 'alex@acme.example');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
