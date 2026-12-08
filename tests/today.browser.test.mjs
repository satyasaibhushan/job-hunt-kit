import test from 'node:test';
import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { trackerToday } from '../server/tracker/model.mjs';
import { shiftDay } from '../site/tracker/today.mjs';
import { jobs, loaded, mergeUpdates, navigate, pageFor } from './browser-harness.mjs';

const day = trackerToday();
const recordsForToday = () => [
  {...jobs[0], stage:'Interviewing', nextAction:'Attend systems round', nextActionDate:shiftDay(day, -3)},
  {...jobs[1], nextAction:'Review the posting', nextActionDate:shiftDay(day, -2), stage:'Not applied'},
  {...jobs[2], stage:'Applied', appliedAt:shiftDay(day, -14), nextAction:'Wait for reply'},
  {...jobs[3], stage:'Applied', nextAction:'Send availability', nextActionDate:shiftDay(day, 7)},
  {...jobs[4], shortlisted:false, queue:'Excluded'}, {...jobs[5], shortlisted:false}
];

test('Today is the default and old routes redirect with the same role params', async () => {
  const page = await pageFor(undefined, undefined, recordsForToday(), [], '');
  try {
    await expect(page).toHaveURL(/#\/today$/);
    await expect(page.locator('#count-today')).toHaveText('3');
    await expect(page.locator('#count-board')).toHaveText('4');
    await expect(page.locator('#count-research')).toHaveText('1');
    for (const [old, current] of [['dashboard','today'], ['calendar','today'], ['applications','board'], ['applications/table','board'], ['archive','board']]) {
      await page.evaluate(hash => { location.hash = hash; }, '#/' + old);
      await expect(page).toHaveURL(new RegExp(`#/${current}$`));
    }
  } finally { await page.close(); }
});

test('Done records a completed round at its current version and lands focus on the next row', async () => {
  const records = recordsForToday(), posts = [];
  const page = await pageFor(undefined, undefined, records, [], '#/today');
  await mergeUpdates(page, records, posts);
  try {
    const overdue = page.locator('[data-group="overdue"]');
    const rows = overdue.locator('.job-row');
    await expect(rows).toHaveCount(2);
    await expect(page.locator('#screen-summary')).toBeFocused();
    await page.keyboard.press('d');
    await expect(page).toHaveURL(/role=fixture-0&log=note$/);
    await loaded(page);
    const form = page.locator('#composer-form');
    await expect(form.getByLabel('What happened')).toHaveValue('systems round done');
    await expect(form.getByLabel('Stage after')).toHaveValue('Awaiting decision');
    await expect(form.getByLabel('Next step', {exact:true})).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#role-dialog')).toBeHidden();
    assert.equal(posts.length, 1);
    assert.deepEqual(posts[0].patch, {
      timeline:[{date:day, kind:'interview', title:'systems round done'}], stage:'Awaiting decision',
      nextAction:'Follow up on the decision', nextActionDate:shiftDay(day, 7)
    });
    await expect(rows).toHaveCount(1);
    await expect(rows.first().getByRole('button',{name:'Done'})).toBeFocused();
    await expect(page.locator('#count-today')).toHaveText('2');
  } finally { await page.close(); }
});

test('Later updates only the date and Undo sends the inverse at the returned version', async () => {
  const records = recordsForToday(), posts = [];
  const page = await pageFor(undefined, undefined, records, [], '#/today');
  await mergeUpdates(page, records, posts);
  try {
    const first = page.locator('[data-group="overdue"] .job-row').first();
    await first.getByText('Later', {exact:true}).click();
    await first.getByRole('button',{name:'Tomorrow'}).click();
    const undo = page.getByRole('button',{name:'Undo'});
    await undo.click();
    await expect(first).toHaveAttribute('data-id','fixture-0');
    assert.equal(posts.length, 2);
    assert.deepEqual(posts[0].patch, {nextActionDate:shiftDay(day, 1)});
    assert.deepEqual(posts[1].patch, {nextActionDate:shiftDay(day, -3)});
    assert.equal(posts[1].version, 2);
    assert.equal(posts[1].undoOf, posts[0].requestId);
    await expect(first.locator('.card-title')).toBeFocused();
  } finally { await page.close(); }
});

test('Done on a Saved role waits for a dated next step while a manual Note stays optional', async () => {
  const records = recordsForToday(), posts = [];
  const page = await pageFor(undefined, undefined, records, [], '#/today');
  await mergeUpdates(page, records, posts);
  try {
    const row = page.locator('[data-id="fixture-1"]');
    await row.getByRole('button', {name:'Done'}).click();
    await loaded(page);
    const form = page.locator('#composer-form');
    const next = form.getByLabel('Next step', {exact:true});
    const save = form.getByRole('button', {name:'Save'});
    await expect(next).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(save).toBeDisabled();
    assert.equal(posts.length, 0);
    await next.fill('await response');
    await form.getByLabel('Next step date').fill(shiftDay(day, 2));
    await expect(save).toBeDisabled();
    await next.fill('Ask about on-call responsibilities');
    await form.getByLabel('Next step date').fill('');
    await expect(save).toBeDisabled();
    await form.getByLabel('Next step date').fill(shiftDay(day, 2));
    await save.click();
    await expect(row).toBeVisible();
    assert.deepEqual(posts[0].patch, {
      timeline:[{date:day, kind:'note', title:'Review the posting'}],
      nextAction:'Ask about on-call responsibilities', nextActionDate:shiftDay(day, 2)
    });
    await row.locator('.card-title').click();
    await loaded(page);
    await page.locator('[data-preset="note"]').click();
    await form.getByLabel('What happened').fill('Saved the hiring page');
    assert.equal(await next.evaluate(input => input.required), false);
    await expect(save).toBeEnabled();
  } finally { await page.close(); }
});

test('Today aligns with Research and keeps the funnel and source names in one compact table', async () => {
  const records = recordsForToday();
  records[0].channel = 'Aggregator: Wellfound';
  records[0].appliedAt = shiftDay(day, -7);
  const page = await pageFor(undefined, undefined, records, [], '#/today');
  try {
    const summary = page.locator('#screen-summary');
    await expect(summary).toHaveText('3 need you.');
    const before = await summary.boundingBox();
    const row = page.locator('[data-id="fixture-0"]');
    await expect(row.locator('.job-company')).toHaveText('Company 00 · Interviewing');
    await expect(row.locator('.job-facts')).toHaveCount(0);
    await expect(row).toHaveCSS('padding-left','8px');
    await expect(row.locator('.job-status > span').first()).toHaveCSS('font-size','14px');
    const sources = page.locator('.source-yield');
    await expect(sources.getByText('Wellfound', {exact:true})).toBeVisible();
    await expect(sources.locator('th').first()).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
    assert.ok((await sources.boundingBox()).width < 500);
    await navigate(page,'research');
    await expect(page.locator('.job-research').first()).toBeVisible();
    const after = await summary.boundingBox();
    assert.equal(after.x, before.x);
    assert.equal(after.width, before.width);
  } finally { await page.close(); }
});

test('the phone fits compact Today rows and an unclipped Later date picker', async () => {
  const records = recordsForToday();
  records[0].role = 'Backend Engineer';
  const page = await pageFor({width:390,height:844}, undefined, records, [], '#/today');
  try {
    const row = page.locator('[data-group="overdue"] .job-row').first();
    assert.ok((await row.boundingBox()).height < 145);
    assert.ok((await page.locator('.tracker-bar').boundingBox()).height < 100);
    await expect(page.getByRole('button',{name:'Find',exact:true}).locator('span')).toBeHidden();
    await row.getByText('Later', {exact:true}).click();
    const picker = row.getByLabel('Pick a date');
    const bounds = await picker.boundingBox();
    assert.ok(bounds.width >= 150 && bounds.x + bounds.width <= 390);
  } finally { await page.close(); }
});
