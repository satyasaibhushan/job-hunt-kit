import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { profilePath, readProfileJson } from '../server/profile.mjs';

export const DEFAULT_INDEX_PATH = profilePath('ats-accounts.json');
export const SERVICE_PREFIX = 'job-hunt-kit-ats:';

// The Keychain account is the email in the application profile, so every ATS login matches what forms receive.
export function defaultAccount(env = process.env) {
  const email = readProfileJson('application-profile.json', env).contact?.email?.trim();
  if (!email) throw new Error('Set contact.email in profile/application-profile.json (run /setup) or pass --account.');
  return email;
}

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const DIGITS = '23456789';
const SPECIAL = '!@#$%^&*-_=+';
const ALL = UPPER + LOWER + DIGITS + SPECIAL;

export function normalizeHost(rawHostOrUrl) {
  const s = String(rawHostOrUrl || '').trim();
  if (!s) throw new Error('Host or URL is required.');
  if (/^https?:\/\//i.test(s)) {
    return new URL(s).hostname.toLowerCase();
  }
  return s.replace(/^\/+|\/+$/g, '').split('/')[0].toLowerCase();
}

export function serviceNameForHost(host) {
  return `${SERVICE_PREFIX}${normalizeHost(host)}`;
}

export function generateStrongPassword(length = 24) {
  if (length < 16) throw new Error('Password length must be at least 16.');
  const pick = chars => chars[crypto.randomInt(chars.length)];
  const chars = [
    pick(UPPER), pick(UPPER),
    pick(LOWER), pick(LOWER),
    pick(DIGITS), pick(DIGITS),
    pick(SPECIAL), pick(SPECIAL)
  ];
  while (chars.length < length) {
    chars.push(pick(ALL));
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function defaultKeychainBackend() {
  return {
    get({ service, account }) {
      try {
        const out = execFileSync(
          '/usr/bin/security',
          ['find-generic-password', '-a', account, '-s', service, '-w'],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
        );
        return out.replace(/\r?\n$/, '');
      } catch (err) {
        const stderr = String(err.stderr || err.message || '');
        if (/could not be found|SecKeychainSearchCopyNext/i.test(stderr)) {
          return null;
        }
        throw new Error(`Keychain read failed for ${service}: ${stderr.trim()}`);
      }
    },
    set({ service, account, label, password }) {
      const cmd = [
        'add-generic-password',
        '-U',
        '-a', JSON.stringify(account),
        '-s', JSON.stringify(service),
        '-l', JSON.stringify(label),
        '-T', JSON.stringify('/usr/bin/security'),
        '-w', JSON.stringify(password)
      ].join(' ');
      execFileSync('/usr/bin/security', ['-i'], {
        input: `${cmd}\n`,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe']
      });
    }
  };
}

export function loadIndex(indexPath = DEFAULT_INDEX_PATH) {
  if (!fs.existsSync(indexPath)) {
    return { version: 1, accounts: {} };
  }
  const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  return { version: 1, accounts: parsed.accounts || {} };
}

export function saveIndex(index, indexPath = DEFAULT_INDEX_PATH) {
  fs.mkdirSync(path.dirname(indexPath), { recursive: true });
  fs.writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n', { mode: 0o600 });
}

export function readAtsPassword(hostOrUrl, {
  account = defaultAccount(),
  keychain = defaultKeychainBackend()
} = {}) {
  const host = normalizeHost(hostOrUrl);
  const service = serviceNameForHost(host);
  return keychain.get({ service, account });
}

export function ensureAtsAccount({
  host: hostOrUrl,
  company = '',
  account = defaultAccount(),
  indexPath = DEFAULT_INDEX_PATH,
  keychain = defaultKeychainBackend(),
  passwordGenerator = generateStrongPassword
} = {}) {
  const host = normalizeHost(hostOrUrl);
  const service = serviceNameForHost(host);
  const label = `job-hunt-kit ATS (${company || host})`;
  const existing = keychain.get({ service, account });
  const now = new Date().toISOString();
  const index = loadIndex(indexPath);
  const prev = index.accounts[host];

  let existed = Boolean(existing);
  if (!existed) {
    const password = passwordGenerator();
    keychain.set({ service, account, label, password });
  }

  index.accounts[host] = {
    host,
    company: company || prev?.company || host,
    account,
    service,
    createdAt: prev?.createdAt || now,
    updatedAt: now
  };
  saveIndex(index, indexPath);

  return {
    existed,
    host,
    company: index.accounts[host].company,
    account,
    service
  };
}

export function copyAtsPasswordToClipboard(hostOrUrl, {
  account = defaultAccount(),
  keychain = defaultKeychainBackend()
} = {}) {
  const password = readAtsPassword(hostOrUrl, { account, keychain });
  if (!password) {
    throw new Error(`No ATS password stored in Keychain for ${normalizeHost(hostOrUrl)} (${account}).`);
  }
  execFileSync('/usr/bin/pbcopy', [], { input: password, stdio: ['pipe', 'ignore', 'pipe'] });
  return { copied: true, host: normalizeHost(hostOrUrl), account };
}

export function createNookClient({
  // Nook writes a bearer token for its local MCP server; point NOOK_MCP_TOKEN_FILE at it (see Nook's README).
  tokenPath = process.env.NOOK_MCP_TOKEN_FILE,
  endpoint = process.env.NOOK_MCP_URL || 'http://127.0.0.1:47823/mcp',
  clientName = 'job-hunt-kit-ats-vault'
} = {}) {
  if (!tokenPath) throw new Error('Set NOOK_MCP_TOKEN_FILE to the Nook MCP token file.');
  const token = fs.readFileSync(tokenPath, 'utf8').trim();
  let sessionId = null;
  let nextId = 1;

  async function rpc(method, params = {}) {
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json',
      authorization: `Bearer ${token}`
    };
    if (sessionId) headers['mcp-session-id'] = sessionId;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params })
    });
    const sid = res.headers.get('mcp-session-id');
    if (sid) sessionId = sid;
    const text = await res.text();
    if (!res.ok) throw new Error(`Nook MCP HTTP ${res.status}: ${text.slice(0, 200)}`);
    const data = text ? JSON.parse(text) : {};
    if (data.error) throw new Error(`Nook MCP error: ${data.error.message || JSON.stringify(data.error)}`);
    return data.result;
  }

  return {
    async init() {
      await rpc('initialize', {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: clientName, version: '1.0.0' }
      });
    },
    async call(name, args = {}) {
      const result = await rpc('tools/call', { name, arguments: args });
      const text = (result?.content || []).map(c => c.text || '').join('\n');
      if (result?.isError) throw new Error(text || `Nook tool ${name} failed`);
      return text;
    },
    async close() {
      if (!sessionId) return;
      await fetch(endpoint, {
        method: 'DELETE',
        headers: {
          authorization: `Bearer ${token}`,
          'mcp-session-id': sessionId
        }
      }).catch(() => {});
    }
  };
}

function parseCliArgs(argv) {
  const [command, ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const val = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : 'true';
      opts[key] = val;
    }
  }
  return { command, opts };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { command, opts } = parseCliArgs(process.argv.slice(2));
  if (command === 'ensure') {
    const res = ensureAtsAccount({
      host: opts.host || opts.url,
      company: opts.company || '',
      account: opts.account || defaultAccount()
    });
    console.log(JSON.stringify(res, null, 2));
  } else if (command === 'copy') {
    const res = copyAtsPasswordToClipboard(opts.host || opts.url, {
      account: opts.account || defaultAccount()
    });
    console.log(JSON.stringify(res, null, 2));
  } else if (command === 'list') {
    const idx = loadIndex();
    console.log(JSON.stringify(Object.values(idx.accounts), null, 2));
  } else {
    console.error('Usage: node scripts/ats-vault.mjs <ensure --host <host> --company <name> | copy --host <host> | list>');
    process.exit(1);
  }
}
