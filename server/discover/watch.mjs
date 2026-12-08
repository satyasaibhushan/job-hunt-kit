import { assessFit, fitSummary } from '../../site/tracker/fit.mjs';
import { profileLocale, readProfileJson, screeningProfile } from '../profile.mjs';
import { trackerToday } from '../tracker/model.mjs';
import { captureHn } from './hn.mjs';
import { intakeDiscoveries } from './intake.mjs';
import { createWatchReader } from './watch-http.mjs';

const getroTerms = 'Getro’s terms prohibit scraping its job boards. The documented API requires a network API key.';
const sources = {
  yc: {label: 'YC Startup Jobs', status: 'blocked by policy', reason: 'Y Combinator’s terms restrict automated extraction from the job site.'},
  'getro-peakxv': {label: 'Peak XV', status: 'blocked by policy', reason: getroTerms},
  'getro-accel': {label: 'Accel', status: 'blocked by policy', reason: getroTerms},
  hn: {label: 'HN Who is Hiring', capture: captureHn},
  goodfit: {label: 'Goodfit', status: 'manual', reason: 'The listing is public, but robots.txt disallows /api/ and the documented jobs API requires an organization key.'},
  indeed: {label: 'Indeed', status: 'blocked by policy', reason: 'Indeed’s robots.txt disallows the GraphQL endpoint used by JobSpy.'},
  naukri: {label: 'Naukri', status: 'blocked by policy', reason: 'Could not verify permission to use JobSpy for automated access under Naukri’s terms.'}
};
const sessionBoards = {linkedin: 'LinkedIn', instahyre: 'Instahyre', cutshort: 'Cutshort', hirist: 'Hirist', wellfound: 'Wellfound'};
export const watchSources = Object.keys(sources);

export async function captureWatchSources(selected, capturedAt, readJson = createWatchReader(), config = {...readProfileJson('watch.json'), country: profileLocale().country}) {
  const postings = [], boards = [];
  for (const board of selected) {
    const {label, status, reason, capture} = sources[board];
    if (config.sources?.[board]?.enabled !== true) {
      boards.push({board, label, status: 'disabled', reason: 'Disabled in profile/watch.json.'});
      continue;
    }
    if (!capture) {
      boards.push({board, label, status, reason});
      continue;
    }
    try {
      const result = await capture(readJson, config, capturedAt);
      postings.push(...result.postings);
      boards.push({board, label, status: 'ok', scanned: result.scanned, found: result.postings.length});
    } catch (error) {
      boards.push({board, label, status: 'unreachable', reason: error.message});
    }
  }
  for (const [board, label] of Object.entries(sessionBoards)) {
    boards.push({board, label, status: "needs your signed-in session: not polled"});
  }
  return {postings, boards};
}

function countBy(rows, key) {
  const counts = {};
  for (const row of rows) {
    const value = key(row);
    counts[value] = (counts[value] ?? 0) + 1;
  }
  return counts;
}

export async function runWatch(store, {selected, write, now = new Date()}) {
  const capturedAt = now.toISOString();
  const capture = await captureWatchSources(selected, capturedAt);
  const day = trackerToday(now);
  const profile = screeningProfile();
  const screening = capture.postings.map(job => {
    const {applyRoute, applyUrl} = JSON.parse(job.sourceEvidence);
    return {applyRoute, applyUrl, fit: fitSummary(assessFit(job, profile, day))};
  });
  const result = await intakeDiscoveries(store, capture, {write, importPossibleDuplicates: false});
  const rows = result.rows.map((row, index) => ({...row, ...screening[index]}));
  const boards = result.boards.map(board => {
    if (board.status !== 'ok') return {...board, found: null};
    const matches = rows.filter(row => row.board === board.board);
    const counts = countBy(matches, row => row.status);
    return {...board, new: counts.new ?? 0, exact: counts['exact match'] ?? 0,
      possibleDuplicates: counts['possible duplicate'] ?? 0, missing: counts['missing required field'] ?? 0,
      applyRoutes: countBy(matches, row => row.applyRoute), fit: countBy(matches, row => row.fit.verdict)};
  });
  return {...result, capturedAt, boards, rows};
}
