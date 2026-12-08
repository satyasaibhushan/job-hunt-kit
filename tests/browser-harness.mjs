import test from 'node:test';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium, expect } from '@playwright/test';
import { blankJob, trackerToday, stages } from '../server/tracker/model.mjs';
import { scopeOf, slimTextFields, slimBooleanFields, closeReasonLimit, slimJob } from '../server/tracker/scope.mjs';
import { evidenceApplyRoute } from '../site/tracker/apply-route.mjs';
import { screeningProfile } from '../server/profile.mjs';

// The page bakes in the screening profile at build time; the test:browser script builds with the same fixture profile.
process.env.PROFILE_DIR ??= path.join(import.meta.dirname, 'fixtures/profile');

// Shared browser-test harness: one static server over dist/ and one Chromium per test file.
// Each *.browser.test.mjs imports this, which registers its own before/after hooks.
// Real built page and styles, deterministic API responses. No database credentials or writes.
// Fixture 0 is the most recently updated, so the default order is fixture order.
export const stamp = i => new Date(Date.UTC(2026, 10, 9, 12) - i * 3600e3).toISOString();
export const jobs = Array.from({length: 40}, (_, i) => ({...blankJob(), id: `fixture-${i}`, version: 1,
  company: `Company ${String(i).padStart(2, '0')}`, role: 'Software Development Engineer II, Product Engineering',
  location: 'Bengaluru, India', shortlisted: true, notes: `Saved notes ${i}`, nextAction: 'Confirm the exact requisition and requirements',
  stage: i < 34 ? 'Not applied' : 'Preparing', createdAt: stamp(i + 100), updatedAt: stamp(i)}));
export const nextText = 'Confirm the exact requisition and requirements';
// Mirrors the server's slim projection (server/tracker/scope.mjs) so the page sees what production sends.
export function slim(record) {
  const full = {...blankJob(), ...record};
  const reason = full.closeReason ?? '';
  const timeline = Array.isArray(full.timeline) ? full.timeline : [];
  const last = timeline.at(-1);
  const closure = full.stage === 'Rejected' && timeline.findLast(item => item.date === full.closedAt && ['rejected','withdrawn','closed'].includes(item.kind));
  return slimJob({
    id: full.id, version: full.version, created_at: full.createdAt, updated_at: full.updatedAt,
    data: {
      ...Object.fromEntries(slimTextFields.map(field => [field, full[field] ?? ''])),
      ...Object.fromEntries(slimBooleanFields.map(field => [field, full[field] === true])),
      experience: full.experience.slice(0, 80),
      closeReason: reason.slice(0, closeReasonLimit), closeReasonTruncated: reason.length > closeReasonLimit
    },
    fit_inputs: {skills: full.skills, requirements: full.requirements, description: full.description, experience: full.experience},
    checked_at: full.checkedAt,
    apply_route: scopeOf(full) === 'research' ? evidenceApplyRoute(full.sourceEvidence) : '',
    exclusion_reason: full.queue === 'Excluded' ? full.exclusionReason : null,
    duplicate_note: full.queue === 'Possible duplicate' ? full.sourceNotes?.slice(0, 160) : null,
    closure_kind: closure?.kind, timeline_count: timeline.length, timeline_last: last ? {date: last.date, kind: last.kind, title: last.title} : null
  }, trackerToday(), screeningProfile());
}
export function viewBody(records, scope) {
  const rows = records.filter(record => scopeOf(record) === scope).map(slim);
  if (scope === 'research') return {view: scope, jobs: rows, stages};
  const research = records.filter(record => scopeOf(record) === 'research');
  const queues = {};
  for (const record of research) queues[record.queue ?? ''] = (queues[record.queue ?? ''] ?? 0) + 1;
  return {view: scope, jobs: rows, stages, research: {total: research.length, queues}};
}
export let browser, server, base;
const distDir = process.env.DIST_DIR ?? 'dist';
export const evidence = process.env.TRACKER_EVIDENCE_DIR;
test.before(async () => {
  server = createServer(async (req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname;
    try {
      const file = path.resolve(distDir, '.' + name);
      if (!file.startsWith(path.resolve(distDir) + '/')) throw Error('Invalid path');
      res.setHeader('Content-Type', ({'.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.mjs':'text/javascript', '.woff2':'font/woff2', '.json':'application/json', '.png':'image/png', '.svg':'image/svg+xml'})[path.extname(file)] ?? 'application/octet-stream');
      res.end(await readFile(file));
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({headless:true});
  if (evidence) await mkdir(evidence, {recursive:true});
});
test.after(async () => { await browser?.close(); await new Promise(resolve => server?.close(resolve)); });
export async function pageFor(viewport = {width:1440, height:900}, detail, records = jobs, requests = [], hash = '#/board', ai) {
  const page = await browser.newPage({viewport, reducedMotion:'reduce'});
  await page.route('**/api/tracker*', async route => {
    const params = new URL(route.request().url()).searchParams;
    const task = params.get('ai');
    if (task && ai) return ai(route, task);
    if (task === 'status') return route.fulfill({json:{enabled:false, provider:'off'}});
    const id = params.get('id'), scope = params.get('view');
    requests.push(id ? `id=${id}` : scope ? `view=${scope}` : 'list');
    if (id && detail) return detail(route, id);
    if (id) return route.fulfill({json:{job:{...blankJob(), ...records.find(j => j.id === id)}, source:{}, events:[]}});
    if (scope) return route.fulfill({json:viewBody(records, scope)});
    await route.fulfill({json:{jobs:records, stages}});
  });
  await page.goto(base + '/tracker.html' + hash);
  await expect(page.locator('#add-job')).toBeEnabled();
  return page;
}
export async function navigate(page, view) {
  await page.locator(`#nav-${view}`).click();
  await expect(page.locator(`#nav-${view}`)).toHaveAttribute('aria-current', 'page');
}

export const open = (page, id = 'fixture-0') => page.locator(`[data-id="${id}"] .card-title`).click();
export const detailBody = (id, extra = {}) => ({job:{...jobs.find(j => j.id === id), ...extra}, source:{Queue:'Original research'}, events:[]});
export const loaded = page => expect(page.locator('#detail-status')).toBeHidden();

export async function mergeUpdates(page, records, posts) {
  await page.route('**/api/tracker', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const command = route.request().postDataJSON();
    posts.push(command);
    const index = records.findIndex(job => job.id === command.id);
    const previous = records[index];
    if (command.version !== previous?.version) return route.fulfill({status:409, json:{error:'Version changed'}});
    records[index] = {...previous, ...command.patch, version:command.version + 1};
    await route.fulfill({json:{job:records[index]}});
  });
}
