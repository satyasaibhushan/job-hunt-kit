import test from 'node:test';
import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { trackerToday } from '../server/tracker/model.mjs';
import { jobs, loaded, mergeUpdates, pageFor } from './browser-harness.mjs';

const day = trackerToday();

test('the board keeps the eight lanes in order, counts overdue cards and scrolls inside each lane', async () => {
  const page = await pageFor({width:1440,height:900}, undefined, [{...jobs[0], nextActionDate:'2020-01-01'}, ...jobs.slice(1)]);
  try {
    const scroller = page.locator('.lane-scroller');
    const saved = page.locator('#lane-saved');
    await expect(page.locator('#screen-summary')).toBeFocused();
    await expect(scroller).toHaveCSS('scroll-snap-type', 'x');
    await expect(scroller).not.toHaveCSS('mask-image', 'none');
    await expect(scroller.locator('.lane > header h2')).toHaveText(['Saved', 'Preparing', 'Applied', 'Assessment', 'Interviewing', 'Waiting', 'Closed', 'Offer']);
    await expect(saved.getByText('1 overdue')).toBeVisible();
    const body = saved.locator('.lane-body');
    await body.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(body.locator('.job-card').last()).toBeInViewport();
    await scroller.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    await expect(page.locator('#lane-offer')).toBeInViewport();
    await expect(scroller).toHaveCSS('mask-image', 'none');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 1440);
  } finally { await page.close(); }
});

test('hide lane persists and leaves the last lane visible', async () => {
  const page = await pageFor();
  try {
    await page.getByLabel('Saved lane options').click();
    await page.getByRole('button',{name:'Hide lane'}).click();
    await expect(page.locator('#lane-saved')).toHaveCount(0);
    await page.reload();
    await expect(page.locator('#lane-saved')).toHaveCount(0);
    await page.getByRole('button',{name:'Show hidden lanes (1)'}).click();
    await expect(page.locator('#lane-saved')).toBeVisible();
    await page.evaluate(() => localStorage.setItem('tracker.hiddenColumns', JSON.stringify(['preparing','applied','assessment','interviewing','waiting','rejected','offer'])));
    await page.reload();
    await page.getByLabel('Saved lane options').click();
    await expect(page.getByRole('button',{name:'Hide lane'})).toBeDisabled();
  } finally { await page.close(); }
});

test('Applied from a card saves the stage, date, timeline and next step in one command', async () => {
  const records = [{...jobs[0]}], posts = [];
  const page = await pageFor(undefined, undefined, records);
  await mergeUpdates(page, records, posts);
  try {
    await page.locator('#lane-saved .job-card').hover();
    await page.locator('#lane-saved').getByRole('button', {name:'Mark applied'}).click();
    await loaded(page);
    await page.locator('#composer-form').getByRole('button',{name:'Save'}).click();
    await expect(page.locator('#lane-applied .job-card')).toHaveCount(1);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].patch.stage,'Applied');
    assert.equal(posts[0].patch.appliedAt,day);
    assert.equal(posts[0].patch.nextAction,'Follow up on the application');
    assert.ok(posts[0].patch.nextActionDate > day);
    assert.deepEqual(posts[0].patch.timeline,[{date:day,kind:'applied',title:'Applied'}]);
    await page.locator('#lane-applied .card-title').click();
    await loaded(page);
    await expect(page.locator('#role-timeline .timeline-title')).toHaveText(['Applied']);
  } finally { await page.close(); }
});

test('dragging to Interviewing opens the event form, while Saved to Preparing writes directly', async () => {
  const records = [{...jobs[0],stage:'Applied'}, {...jobs[1]}], posts = [];
  const page = await pageFor(undefined, undefined, records);
  await mergeUpdates(page, records, posts);
  try {
    await page.locator('#lane-applied .job-card').dragTo(page.locator('#lane-interviewing .lane-body'));
    await expect(page.locator('#composer-form')).toBeVisible();
    await expect(page.locator('.composer-outcome')).toHaveText('Moves to Interviewing.');
    assert.equal(posts.length, 0);
    await page.locator('#composer-form').getByRole('button',{name:'Cancel'}).click();
    await page.locator('#close-dialog').click();
    await expect(page.locator('#lane-applied .job-card')).toHaveCount(1);
    assert.equal(posts.length, 0);
    await page.locator('#lane-saved .job-card').dragTo(page.locator('#lane-preparing .lane-body'));
    await expect(page.locator('#lane-preparing .job-card')).toHaveCount(1);
    assert.deepEqual(posts.map(command => command.patch),[{stage:'Preparing'}]);
  } finally { await page.close(); }
});

test('phone shows lane tabs, Closed last and empty lanes stay usable', async () => {
  const page = await pageFor({width:390,height:844});
  try {
    const tabs = page.getByRole('tablist');
    await expect(tabs.getByRole('tab').last()).toHaveText('Closed 0');
    await tabs.getByRole('tab',{name:'Offer 0'}).click();
    await expect(page.locator('#lane-offer')).toBeVisible();
    await expect(page.locator('#lane-offer')).toContainText('Nothing here');
    await expect(page.locator('#lane-saved')).toBeHidden();
    await tabs.getByRole('tab',{name:'Saved 34'}).click();
    await expect(page.locator('#lane-saved .job-card')).toHaveCount(34);
    await expect(page.locator('#lane-saved .section-head h2')).toBeHidden();
    await expect(page.locator('#lane-saved .lane-body')).toHaveCSS('overflow-y', 'visible');
    await expect(page.locator('#lane-saved .job-actions').first()).toHaveCSS('grid-column-start', '3');
    await page.locator('#lane-saved .card-title').first().click();
    const modal = await page.locator('#role-dialog').boundingBox();
    assert.deepEqual(modal, {x:0,y:0,width:390,height:844});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  } finally { await page.close(); }
});

test('undated Saved steps follow fit and card controls stay clear of the identity on hover', async () => {
  const record = {...jobs[0], starred:true, company:'A longer company name', role:'Backend Engineer',
    experience:'0-100 years', skills:'Kotlin'};
  const page = await pageFor(undefined, undefined, [record, {...jobs[1], stage:'Offer'}]);
  try {
    await page.emulateMedia({colorScheme:'dark'});
    await expect(page.locator('#screen-summary')).toContainText('1 offer.');
    const card = page.locator('#lane-saved .job-card');
    const lane = page.locator('#lane-saved');
    assert.notEqual(await lane.evaluate(el => getComputedStyle(el).backgroundColor),
      await card.evaluate(el => getComputedStyle(el).backgroundColor));
    await expect(card.locator('.job-status .chip')).toHaveText('Fair 1/1');
    await expect(card.locator('.card-status-text')).toHaveCSS('-webkit-line-clamp', '1');
    const title = card.locator('.card-title');
    const before = await title.boundingBox();
    await card.hover();
    assert.deepEqual(await title.boundingBox(), before);
    const action = await card.locator('.card-action').boundingBox();
    assert.ok(action.y >= before.y + before.height);
    await expect(card.locator('.star-button')).toHaveCSS('opacity','1');
  } finally { await page.close(); }
});
