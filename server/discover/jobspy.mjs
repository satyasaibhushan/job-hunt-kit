import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalUrl } from './identity.mjs';

export const channels = {naukri: 'Naukri', linkedin: 'LinkedIn', indeed: 'Indeed', google: 'Google Jobs'};
const postingPrefixes = {naukri: /^nk-.+/, linkedin: /^li-.+/, indeed: /^in-.+/, google: /^go-.+/};
const textLimits = {description: 100000, companySummary: 30000, skills: 30000, responsibilities: 30000, requirements: 30000, sourceNotes: 30000};
const marker = ' [truncated]';
const text = value => typeof value === 'string' ? value.replaceAll('\0', '') : '';

export function limitText(value, limit = 30000) {
  if (value.length <= limit) return value;
  return value.slice(0, limit - marker.length).replace(/[\uD800-\uDBFF]$/, '') + marker;
}

const metadataFields = [
  'id', 'site', 'job_url', 'job_url_direct', 'date_posted', 'location', 'salary_source', 'interval', 'min_amount',
  'max_amount', 'currency', 'is_remote', 'job_level', 'job_function', 'listing_type', 'emails', 'company_industry',
  'company_url', 'company_logo', 'company_url_direct', 'company_addresses', 'company_num_employees', 'company_revenue',
  'company_rating', 'company_reviews_count', 'vacancy_count', 'work_from_home_type'
];

function sourceEvidence(row, board, capturedAt, apply) {
  const evidence = {capturedAt, board, ...apply};
  for (const key of metadataFields) {
    const value = row[key];
    if (typeof value === 'string' && value.trim()) evidence[key] = text(value);
    else if (typeof value === 'boolean' || Number.isFinite(value)) evidence[key] = value;
  }
  let json = JSON.stringify(evidence);
  // Trim the largest metadata values first so the capture time and posting ID remain readable as JSON.
  const flexible = metadataFields.filter(key => !['id', 'site'].includes(key) && typeof evidence[key] === 'string');
  while (json.length > 30000 && flexible.length) {
    flexible.sort((a, b) => evidence[b].length - evidence[a].length);
    const key = flexible[0];
    const length = Math.max(marker.length, evidence[key].length - (json.length - 30000));
    evidence[key] = limitText(evidence[key], length);
    if (length === marker.length) flexible.shift();
    json = JSON.stringify(evidence);
  }
  if (json.length <= 30000) return json;
  return JSON.stringify({capturedAt, board, ...apply, id: limitText(text(row.id), 4000), truncated: true});
}

function publishedPay(row) {
  const {salary_source: source, min_amount: min, max_amount: max} = row;
  const currency = text(row.currency).trim(), interval = text(row.interval).trim();
  if (source !== 'direct_data' || !currency || !interval || (!Number.isFinite(min) && !Number.isFinite(max))) return '';
  if (Number.isFinite(min) && Number.isFinite(max) && min > max) return '';
  const amount = Number.isFinite(min) && Number.isFinite(max)
    ? (min === max ? min : `${min} to ${max}`)
    : (Number.isFinite(min) ? `from ${min}` : `up to ${max}`);
  return `${currency} ${amount} (${interval})`;
}

function locationOf(row, board) {
  const location = text(row.location);
  const mode = text(row.work_from_home_type).trim();
  if (!mode || (board === 'naukri' && /^work from office$/i.test(mode))
    || location.toLowerCase().includes(mode.toLowerCase())) return location;
  return location ? `${location} (${mode})` : mode;
}

function descriptionSections(description) {
  const sections = {responsibilities: [], requirements: []};
  let section;
  for (const line of description.split('\n')) {
    const heading = line.trim().match(/^(?:#{1,6}\s+(.+?)\s*#*|\*\*(.+?)\*\*:?|__(.+?)__:?|([\p{L} /&-]+):)$/u);
    if (heading) {
      const label = heading.slice(1).find(Boolean).trim().replace(/:$/, '').toLowerCase();
      if (/^(?:(?:key|job|role) )?responsibilities$|^what you(?:'ll| will) do$/.test(label)) {
        section = 'responsibilities';
      } else if (/^(?:(?:minimum|required|job|role|technical) )?(?:requirements|qualifications)$|^what you(?:'ll| will) need$/.test(label)) {
        section = 'requirements';
      } else {
        section = undefined;
      }
    } else if (section) {
      sections[section].push(line);
    }
  }
  return Object.fromEntries(Object.entries(sections).map(([key, lines]) => [key, lines.join('\n').trim()]));
}

export function mapJobSpyRow(row, {board, capturedAt, warnings = [], channel = channels[board], apply}) {
  const postingId = text(row.id).trim();
  const url = text(row.job_url);
  const validUrl = canonicalUrl(url);
  const description = text(row.description);
  const sourceNotes = [...warnings];
  if (url && !validUrl) sourceNotes.push('JobSpy returned an invalid posting URL. See source evidence.');
  const job = {
    company: text(row.company),
    role: text(row.title),
    url: validUrl ? url : '',
    requisition: postingPrefixes[board]?.test(postingId) ? postingId : '',
    location: locationOf(row, board),
    channel,
    queue: 'Discovered',
    employmentType: text(row.job_type),
    experience: text(row.experience_range),
    skills: text(row.skills),
    description,
    companySummary: text(row.company_description),
    ...descriptionSections(description),
    postedAtText: text(row.date_posted),
    checkedAt: capturedAt.slice(0, 10),
    pay: publishedPay(row),
    sourceNotes: sourceNotes.join('\n')
  };
  for (const [key, value] of Object.entries(job)) {
    // Tracker validates short text at 4,000 characters. A truncated link would change identity.
    if (key !== 'url') job[key] = limitText(value, textLimits[key] ?? 4000);
  }
  job.sourceEvidence = sourceEvidence(row, board, capturedAt, apply);
  return {board, postingId, ...job};
}

export function parseJobSpyJsonl(content) {
  return content.split('\n').filter(line => line.trim()).map(line => {
    const row = JSON.parse(line);
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Expected one job object per line.');
    return row;
  });
}

export const defaultTimeout = 180;

function runJobSpy(args, timeout) {
  return new Promise(resolve => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      !/^(?:(?:http|https|all)_proxy|database_url(?:_unpooled)?)$/i.test(key)));
    // uvx can launch a scraper process that inherits stderr and outlives uvx itself.
    const processGroup = process.platform !== 'win32';
    const child = spawn('uvx', args, {stdio: ['ignore', 'ignore', 'pipe'], env, detached: processGroup});
    let stderr = '';
    let timedOut = false, interrupted = false;
    function stop() {
      if (!child.pid) return;
      if (!processGroup) { child.kill('SIGKILL'); return; }
      try { process.kill(-child.pid, 'SIGKILL'); }
      catch (error) { if (error.code !== 'ESRCH') child.kill('SIGKILL'); }
    }
    function interrupt() { interrupted = true; stop(); }
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeout * 1000);
    process.once('SIGINT', interrupt);
    function finish(result) {
      clearTimeout(timer);
      process.removeListener('SIGINT', interrupt);
      resolve(result);
    }
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-30000); });
    child.once('error', error => finish({exitCode: null, stderr: error.message}));
    child.once('close', (exitCode, signal) => {
      if (interrupted || signal === 'SIGINT' || exitCode === 130) finish({exitCode: 130, stderr});
      else finish({exitCode, timedOut, stderr: signal && !timedOut ? `${stderr}\nStopped by ${signal}.` : stderr});
    });
  });
}

export async function captureJobSpy({term, boards, location, country = '', hours, results, fetchDescription, timeout = defaultTimeout}) {
  const dir = await mkdtemp(join(tmpdir(), 'job-hunt-kit-discover-'));
  const statuses = [], postings = [];
  try {
    for (const board of boards) {
      const path = join(dir, `${board}.jsonl`);
      const args = ['--from', 'python-jobspy==1.4.1', 'jobspy', term, '--site', board, '--location', location,
        '--hours-old', String(hours), '--results-wanted', String(results), '--description-format', 'markdown',
        '--fields', 'all', '-o', path];
      // JobSpy picks the Indeed (and LinkedIn) country site from this flag; without a profile country it uses its default.
      if (['linkedin', 'indeed'].includes(board) && country.trim()) args.push('--country-indeed', country.trim().toLowerCase());
      if (fetchDescription) args.push('--fetch-description');

      const {exitCode, stderr, timedOut} = await runJobSpy(args, timeout);
      if (exitCode === 130) throw Object.assign(new Error('Discovery interrupted.'), {exitCode: 130});
      let rows = [], outputError = '';
      try {
        rows = parseJobSpyJsonl(await readFile(path, 'utf8'));
      } catch (error) {
        if (exitCode === 0 || error.code !== 'ENOENT') outputError = `Could not read ${board} JSONL. ${error.message}`;
      }
      const diagnostics = [stderr.trim(), outputError].filter(Boolean).join('\n');
      const warnings = diagnostics.split('\n').filter(line => /^(?:WARNING|ERROR|CRITICAL):/i.test(line));
      const failed = exitCode !== 0 || outputError || (!rows.length && warnings.some(line => /^(?:ERROR|CRITICAL):/i.test(line)));
      if (failed && diagnostics) warnings.push(diagnostics);
      statuses.push({
        board, status: timedOut ? 'unreachable (timed out)' : failed ? 'unreachable' : warnings.length ? 'partial' : 'ok',
        exitCode, stderrTail: diagnostics.slice(-4000), rowCount: rows.length
      });
      const capturedAt = new Date().toISOString();
      postings.push(...rows.map(row => mapJobSpyRow(row, {board, capturedAt, warnings: [...new Set(warnings)]})));
    }
    return {postings, boards: statuses};
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
}
