// Blocks personal data from entering the repository.
// Usage: npm run leak-scan [-- --staged | --history]
//   (default) tracked files in the working tree
//   --staged  the index, as the pre-commit hook sees it
//   --history every blob reachable from a branch or tag (what a push can publish; tool-local refs are skipped)
// LEAK_DENYLIST points at a private list of literal strings (one per line, # comments) kept outside the repo,
// by default ~/.config/job-hunt-kit/denylist.txt. Hits print the file, line and rule, never the matched text.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const git = (args, input) => execFileSync('git', args, {cwd: root, input, maxBuffer: 512e6});
const expand = file => file.replace(/^~(?=$|\/)/, homedir());

// Placeholder domains and public identifiers that are safe to commit.
const placeholderEmail = /@(example\.(com|org|net)|[a-z0-9-]+\.(example|test|invalid|localhost))$|^(noreply|no-reply|git)@|@users\.noreply\.github\.com$/i;
export const generic = [
  ['email', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, value => !placeholderEmail.test(value)],
  ['phone', /(?<![\w.])\+\d{1,3}[ -]?\(?\d{2,5}\)?[ -]?\d{3,5}[ -]?\d{3,5}(?![\w.])/g, value => !/\+1[ -]?555/.test(value)],
  ['home path', /\/(Users|home)\/(?!(<|\$|\{|you\b|me\b|runner\b|example\b|alex\b|test\b))[A-Za-z][\w.-]*/g],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
  ['AWS key', /\bAKIA[0-9A-Z]{16}\b/g],
  ['GitHub token', /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b/g],
  ['API key', /\bsk-(proj-|ant-)?[A-Za-z0-9_-]{20,}\b|\bAIza[0-9A-Za-z_-]{35}\b|\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g],
  ['bearer token', /\bBearer\s+[A-Za-z0-9._~+/-]{24,}=*/g],
];

export function loadDenylist(file) {
  if (!file || !existsSync(file)) return null;
  const entries = readFileSync(file, 'utf8').split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  if (!entries.length) return null;
  const escaped = entries.sort((a, b) => b.length - a.length).map(entry => entry.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  // A letter after a backslash is an escape such as \n in source text, so it still counts as a word boundary.
  return new RegExp(`(?<!(?<!\\\\)[A-Za-z0-9])(?:${escaped.join('|')})(?![A-Za-z0-9])`, 'gi');
}

export function loadAllowlist(file = path.join(root, 'scripts/leak-allow.txt')) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#'));
}

// Allowed public strings are blanked (same length, so line numbers hold) before any rule runs.
export function scanText(text, {denylist, allowlist = []}) {
  let masked = text;
  for (const allowed of allowlist) masked = masked.replace(new RegExp(allowed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), match => ' '.repeat(match.length));
  const hits = [];
  const lineOf = index => masked.slice(0, index).split('\n').length;
  const rules = denylist ? [['denylist', denylist], ...generic] : generic;
  for (const [rule, pattern, keep = () => true] of rules) {
    pattern.lastIndex = 0;
    for (const match of masked.matchAll(pattern)) if (keep(match[0])) hits.push({rule, line: lineOf(match.index)});
  }
  return hits;
}

function* trackedFiles() {
  for (const file of git(['ls-files', '-z']).toString().split('\0').filter(Boolean)) {
    const full = path.join(root, file);
    if (!existsSync(full)) continue;
    // Git stores a symlink as its target path, so scan that text rather than following the link.
    const stat = lstatSync(full);
    if (stat.isSymbolicLink()) yield [file, Buffer.from(readlinkSync(full))];
    else if (stat.isFile()) yield [file, readFileSync(full)];
  }
}
function* stagedFiles() {
  for (const file of git(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']).toString().split('\0').filter(Boolean)) {
    yield [file, git(['show', `:${file}`])];
  }
}
function* historyBlobs() {
  const seen = new Set();
  for (const line of git(['rev-list', '--branches', '--tags', '--objects']).toString().split('\n')) {
    const [sha, ...name] = line.split(' ');
    if (!sha || !name.length || seen.has(sha)) continue;
    if (git(['cat-file', '-t', sha]).toString().trim() !== 'blob') continue;
    seen.add(sha);
    yield [`${name.join(' ')} @${sha.slice(0, 10)}`, git(['cat-file', 'blob', sha])];
  }
}

async function main() {
  const mode = process.argv[2] ?? '--tracked';
  const sources = {'--tracked': trackedFiles, '--staged': stagedFiles, '--history': historyBlobs}[mode];
  if (!sources) { console.error('Usage: npm run leak-scan [-- --staged | --history]'); process.exit(2); }
  const denylistFile = expand(process.env.LEAK_DENYLIST ?? '~/.config/job-hunt-kit/denylist.txt');
  const denylist = loadDenylist(denylistFile);
  if (!denylist) console.error('No denylist found; running the generic patterns only. Set LEAK_DENYLIST to a private list.');
  const allowlist = loadAllowlist();
  let files = 0; let total = 0;
  for (const [name, buffer] of sources()) {
    files += 1;
    if (buffer.includes(0)) continue; // binary
    for (const hit of scanText(buffer.toString('utf8'), {denylist, allowlist})) {
      total += 1;
      console.log(`${name}:${hit.line} ${hit.rule}`);
    }
  }
  console.log(`${total} hit${total === 1 ? '' : 's'} in ${files} file${files === 1 ? '' : 's'} (${mode.slice(2)}).`);
  process.exitCode = total ? 1 : 0;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
