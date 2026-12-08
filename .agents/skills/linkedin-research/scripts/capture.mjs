import { chromium } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({ options: Object.fromEntries(['cdp', 'tab-id', 'from', 'to', 'filter', 'out'].map(k => [k, { type: 'string' }])) });
const first = Number(args.from), last = Number(args.to);
if (!args.out || !args['tab-id'] || !Number.isInteger(first) || first < 1 || !Number.isInteger(last) || last < first || !['month', 'any'].includes(args.filter)) {
  throw Error('Required: --cdp LOOPBACK_URL --tab-id ID --from N --to N --filter month|any --out NEW_FILE');
}
const endpoint = new URL(args.cdp);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname)) throw Error('CDP must be loopback');
const targets = await fetch(new URL('/json/list', endpoint)).then(r => r.json());
const target = targets.find(t => t.id === args['tab-id'] && t.type === 'page');
if (!target || new URL(target.url).hostname !== 'www.linkedin.com' || !new URL(target.url).pathname.startsWith('/jobs/')) throw Error('Known approved LinkedIn jobs tab not found');
const output = { capturedAt: new Date().toISOString(), filter: args.filter === 'month' ? 'Past month' : 'Unfiltered', pages: [] };
await writeFile(args.out, JSON.stringify(output, null, 2), { flag: 'wx', mode: 0o600 });
const checkpoint = () => writeFile(args.out, JSON.stringify(output, null, 2), { mode: 0o600 });
const browser = await chromium.connectOverCDP(endpoint.href);
try {
  const matches = browser.contexts().flatMap(c => c.pages()).filter(p => p.url() === target.url);
  if (matches.length !== 1) throw Error('Target URL is ambiguous; use a unique approved tab');
  const page = matches[0];
  const selector = '[componentkey^="job-card-component-ref-"]';
  for (let number = first; number <= last; number++) {
    if (new URL(page.url()).hostname !== 'www.linkedin.com') throw Error('Tab left approved site');
    const expected = (number - 1) * 25;
    await page.waitForFunction(offset => Number(new URL(location.href).searchParams.get('start') ?? 0) === offset, expected, { timeout: 15000 });
    if (!await page.getByRole('button', { name: args.filter === 'month' ? /Past month/ : /Date posted/ }).count()) throw Error('Requested date filter is not active');
    await page.waitForFunction(selector => document.querySelector(selector) || [...document.querySelectorAll('h1,h2,p')].some(e => e.textContent.trim() === 'No results found'), selector, { timeout: 15000 });
    if (await page.getByText('No results found', { exact: true }).count()) {
      output.endReason = `No results found on page ${number}`;
      output.endUrl = page.url();
      break;
    }
    const cards = await page.locator(selector).evaluateAll(elements => elements.map(e => ({
      id: e.getAttribute('componentkey').replace('job-card-component-ref-', ''), text: e.innerText,
      logo: e.querySelector('img')?.currentSrc ?? ''
    })));
    const jobs = [...new Map(cards.map(j => [j.id, j])).values()];
    if (!jobs.length || jobs.some(j => !/^\d+$/.test(j.id))) throw Error('Unexpected card identity');
    output.pages.push({ page: number, url: page.url(), capturedAt: new Date().toISOString(), jobs });
    await checkpoint();
    console.log(JSON.stringify({ page: number, count: jobs.length }));
    if (number === last) break;
    const next = page.getByRole('button', { name: 'Next', exact: true }).filter({ hasText: /^Next$/ });
    if (await next.count() !== 1 || !await next.isEnabled()) { output.endReason = 'No enabled Next control'; break; }
    await next.click();
    // URL and cards must both settle; a temporarily missing first card is not a new page.
    await page.waitForFunction(({ offset, previous }) => {
      const empty = [...document.querySelectorAll('h1,h2,p')].some(e => e.textContent.trim() === 'No results found');
      const key = document.querySelector('[componentkey^="job-card-component-ref-"]')?.getAttribute('componentkey');
      return Number(new URL(location.href).searchParams.get('start') ?? 0) === offset && (empty || (key && key !== `job-card-component-ref-${previous}`));
    }, { offset: number * 25, previous: jobs[0].id }, { timeout: 20000 });
  }
  output.finishedAt = new Date().toISOString();
} catch (error) {
  output.error = error.message;
  process.exitCode = 1;
  console.error(error.message);
} finally {
  await checkpoint();
  await browser.close();
}
