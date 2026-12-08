const trackingParameters = new Set([
  'trk', 'trkinfo', 'refid', 'trackingid', 'tracking', 'li_fat_id',
  'fbclid', 'gclid', 'dclid', 'msclkid', 'mc_cid', 'mc_eid'
]);
const idPrefixes = {linkedin: 'li', naukri: 'nk', indeed: 'in', google: 'go'};
const watcherBoards = new Set(['yc', 'getro-peakxv', 'getro-accel', 'hn', 'goodfit']);

export function canonicalUrl(value) {
  let url;
  try { url = new URL(value); } catch { return ''; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';

  url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
  for (const key of [...url.searchParams.keys()]) {
    const name = key.toLowerCase();
    if (name.startsWith('utm_') || trackingParameters.has(name)) url.searchParams.delete(key);
  }
  if (url.search) url.searchParams.sort();

  if (/(^|\.)linkedin\.com$/.test(url.hostname)) {
    const postingId = url.pathname.match(/^\/jobs\/view\/(?:[^/]+-)?(\d+)\/?$/)?.[1];
    if (postingId) url.pathname = `/jobs/view/${postingId}`;
  }
  return url.href;
}

const fold = value => (value ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

export function normaliseCompany(value) {
  const company = fold(value);
  return company.replace(/(?:[\s,]+(?:pvt(?:\.\s*|\s+)(?:limited|ltd\.?)|private\s+limited|private\s+ltd\.?|limited|ltd\.?|incorporated|inc\.?|llc|llp|plc|corp\.?|corporation))+$/, '').trim();
}

export function normaliseTitle(value) {
  return fold(value).replace(/[^\p{L}\p{N}+#]+/gu, ' ').trim().split(' ')
    .map(word => titleAbbreviations.get(word) ?? word).join(' ');
}

const titleAbbreviations = new Map([
  ['sr', 'senior'], ['snr', 'senior'], ['jr', 'junior'], ['mgr', 'manager'], ['eng', 'engineer'], ['dev', 'developer']
]);

function boardIdFromUrl(key) {
  if (!key) return [];
  const url = new URL(key);
  if (/(^|\.)linkedin\.com$/.test(url.hostname)) {
    return ['linkedin', url.pathname.match(/^\/jobs\/view\/(\d+)$/)?.[1] ?? url.searchParams.get('currentJobId')];
  }
  if (/(^|\.)naukri\.com$/.test(url.hostname)) {
    return ['naukri', url.pathname.match(/^\/job-listings[-/].*?(\d+)\/?$/)?.[1]];
  }
  if (/(^|\.)indeed\.(?:com|co\.in|co\.uk|ca|in)$/.test(url.hostname)) {
    return ['indeed', url.searchParams.get('jk') || url.searchParams.get('vjk')];
  }
  if (url.hostname === 'news.ycombinator.com' && url.pathname === '/item') {
    return ['hn', url.searchParams.get('id')];
  }
  return [];
}

function sourceId(board, value) {
  if (value == null) return '';
  if (watcherBoards.has(board)) return String(value).trim();
  if (!Object.hasOwn(idPrefixes, board)) return '';
  const id = String(value).trim();
  const prefix = `${idPrefixes[board]}-`;
  return id.startsWith(prefix) ? id.slice(prefix.length) : id;
}

function requisitionOf(job, board, postingId, urlBoard, urlId) {
  const value = job.requisition?.trim() ?? '';
  if (/^(?:unknown|n\/?a|not listed|not available|[-–—])$/i.test(value)) return '';
  if (postingId && sourceId(board, value) === postingId) return '';
  if (urlId && sourceId(urlBoard, value) === urlId) return '';
  return value;
}

const seniorityWords = new Map([
  ['i', '1'], ['ii', '2'], ['iii', '3'], ['iv', '4'], ['v', '5']
]);

function seniority(title) {
  const words = title.match(/\b(?:senior|junior|staff|principal|lead|intern|entry level|mid level|founding)\b/g) ?? [];
  const level = title.match(/\b(?:engineer|developer|sde|swe|mts|level) ?(i{1,3}|iv|v|[1-9])\b|\b(l[1-9])\b/);
  if (level) words.push(level[1] ?? level[2].slice(1));
  return [...new Set(words.map(word => seniorityWords.get(word) ?? word))].sort().join(' ');
}

const regionNames = new Set([
  'in', 'india', 'pan india', 'all india', 'anywhere', 'worldwide', 'global', 'apac',
  'andhra pradesh', 'arunachal pradesh', 'assam', 'bihar', 'chhattisgarh', 'goa', 'gujarat',
  'haryana', 'himachal pradesh', 'jharkhand', 'karnataka', 'kerala', 'madhya pradesh', 'maharashtra',
  'manipur', 'meghalaya', 'mizoram', 'nagaland', 'odisha', 'punjab', 'rajasthan', 'sikkim',
  'tamil nadu', 'telangana', 'tripura', 'uttar pradesh', 'uttarakhand', 'west bengal', 'ncr'
]);
const workplacePattern = /\b(?:work from (?:office|home)|in[ -]office|on[ -]?site|hybrid|remote)\b/g;
const cityAliases = new Map([
  ['bangalore', 'bengaluru'], ['bombay', 'mumbai'], ['gurgaon', 'gurugram'],
  ['new delhi', 'delhi'], ['calcutta', 'kolkata'], ['madras', 'chennai']
]);

function places(value) {
  return new Set(locationText(value).replace(workplacePattern, '')
    .split(/[,/•|;()]|\s+-\s+/)
    .map(part => part.trim()
      .replace(/^greater /, '')
      .replace(/ (?:office(?: coordination| flexibility)?|india)$/, '')
      .replace(/ (?:urban|rural|metropolitan area|area|city)$/, ''))
    .filter(part => /^[\p{L} ]{2,35}$/u.test(part) && !regionNames.has(part)
      && !/\b(?:flexibility|preferred|only|negotiable|policy|listed|listing|multiple|based|country)\b/.test(part))
    .map(part => cityAliases.get(part) ?? part));
}

function workplace(value) {
  const modes = new Set((locationText(value).match(workplacePattern) ?? []).map(mode => {
    if (mode === 'hybrid') return 'hybrid';
    if (mode === 'remote' || mode === 'work from home') return 'remote';
    return 'onsite';
  }));
  return modes.size === 1 ? [...modes][0] : '';
}

function locationText(value) {
  return fold(value).replace(/\bremote work policy\b/g, '').replace(/\s+/g, ' ');
}

function team(value) {
  const [, ...qualifiers] = fold(value).split(/[(),:|]|\s+[-–—]\s+/);
  for (const qualifier of qualifiers) {
    const name = qualifier.trim().match(/^(?:team (.+)|(.+) team)$/);
    if (name) return name[1] ?? name[2];
  }
  return fold(value).match(/\b(?:on|for|in) (?:the )?([\p{L}\p{N} ]+) team\b/u)?.[1] ?? '';
}

function identity(job) {
  const url = canonicalUrl(job.url);
  const [urlBoard, urlId] = boardIdFromUrl(url);
  const evidence = job.sourceEvidence ?? {};
  const board = fold(job.board || evidence.board || evidence.site || urlBoard);
  const postingId = sourceId(board, job.postingId ?? evidence.postingId ?? evidence.id);
  const company = normaliseCompany(job.company);
  const title = normaliseTitle(job.role);
  const requisition = requisitionOf(job, board, postingId, urlBoard, urlId);
  return {
    job, company, title, requisition, cities: places(job.location),
    seniority: seniority(title), team: team(job.role), mode: workplace(job.location),
    languages: (title.match(/\bc(?:\+\+|#)/g) ?? []).sort().join(' '),
    keys: [
      ...[postingId && `${board}:${postingId}`, urlId && `${urlBoard}:${urlId}`].filter(Boolean),
      ...(url ? [`url:${url}`] : []),
      ...(company && requisition ? [`req:${JSON.stringify([company, requisition])}`] : [])
    ]
  };
}

function similarity(a, b, minimum) {
  if (!a || !b) return 0;
  const length = Math.max(a.length, b.length);
  if (a === b) return 1;
  if (Math.min(a.length, b.length) / length < minimum) return 0;
  let previous = Array.from({length: b.length + 1}, (_, i) => i);
  let current = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    current[0] = i;
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + Number(a[i - 1] !== b[j - 1]));
    }
    [previous, current] = [current, previous];
  }
  return 1 - previous[b.length] / length;
}

const conflicts = (a, b) => Boolean(a && b && a !== b);

function possibleDuplicate(candidate, existing) {
  if (conflicts(candidate.requisition, existing.requisition) || candidate.seniority !== existing.seniority
    || conflicts(candidate.team, existing.team) || conflicts(candidate.mode, existing.mode)
    || conflicts(candidate.languages, existing.languages)) return null;
  if (candidate.cities.size && existing.cities.size
    && ![...candidate.cities].some(city => existing.cities.has(city))) return null;

  const company = similarity(candidate.company, existing.company, 0.85);
  if (company < 0.85) return null;
  const title = similarity(candidate.title, existing.title, 0.90);
  return title >= 0.90 ? {company, title} : null;
}

export function classifyPostings(postings, existing) {
  const references = existing.map(identity);
  const keys = new Map();
  const index = (entry, match = entry) => {
    for (const key of entry.keys) if (!keys.has(key)) keys.set(key, match);
  };
  for (const entry of references) index(entry);

  return postings.map(job => {
    const entry = identity(job);
    const exact = entry.keys.map(key => keys.get(key)).find(Boolean);
    if (exact) {
      index(entry, exact);
      return {status: 'exact match', job, match: exact.job};
    }
    let best;
    for (const reference of references) {
      const scores = possibleDuplicate(entry, reference);
      if (scores && (!best || scores.company + scores.title > best.scores.company + best.scores.title)) {
        best = {status: 'possible duplicate', job, match: reference.job, scores};
      }
    }
    index(entry);
    references.push(entry);
    return best ?? {status: 'new', job};
  });
}
