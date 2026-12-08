import test from 'node:test';
import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { trackerToday } from '../server/tracker/model.mjs';
import { jobs, loaded, mergeUpdates, navigate, open, pageFor } from './browser-harness.mjs';

const day = trackerToday();
const button = (page, name) => page.locator('#composer').getByRole('button', {name, exact:true});
const compose = page => page.locator('#composer-form');

test('posting is first and open before applying, then below the timeline and closed after applying', async () => {
  const page = await pageFor(undefined, undefined, [jobs[0], {...jobs[1], stage:'Applied', appliedAt:day}]);
  try {
    await open(page); await loaded(page);
    await expect(page.locator('#role-sections > :first-child')).toHaveAttribute('id','role-posting');
    await expect(page.locator('#role-posting')).toHaveAttribute('open','');
    await expect(page.locator('#role-dialog').getByRole('tab')).toHaveCount(0);
    await page.locator('#close-dialog').click();
    await open(page,'fixture-1'); await loaded(page);
    await expect(page.locator('#role-timeline + details')).toHaveAttribute('id','role-posting');
    await expect(page.locator('#role-posting')).not.toHaveAttribute('open','');
    await button(page,'Reply').click();
    await expect(compose(page).getByLabel('Next step',{exact:true})).toBeFocused();
    await expect(button(page,'Save')).toBeDisabled();
    await compose(page).getByLabel('Next step',{exact:true}).fill('Send availability');
    await expect(button(page,'Save')).toBeDisabled();
    await compose(page).getByLabel('Next step date').fill(day);
    await expect(button(page,'Save')).toBeEnabled();
  } finally { await page.close(); }
});

test('Closed with a reason stays on the board and an empty reason stays absent', async () => {
  const records = [{...jobs[0],stage:'Applied'}, {...jobs[1],stage:'Applied'}], posts = [];
  const page = await pageFor(undefined, undefined, records);
  await mergeUpdates(page, records, posts);
  try {
    for (const [id, reason] of [['fixture-0','Team hired internally'], ['fixture-1','']]) {
      await open(page,id); await loaded(page);
      await button(page,'Closed').click();
      if (reason) await compose(page).getByLabel('Reason').fill(reason);
      await button(page,'Save').click();
      await expect(compose(page)).toBeHidden();
      const header = page.locator('#role-dialog').getByRole('heading',{name:'Why it closed'});
      if (reason) await expect(header).toBeVisible();
      else await expect(header).toHaveCount(0);
      await page.locator('#close-dialog').click();
    }
    await expect(page.locator('#lane-closed .job-card')).toHaveCount(2);
    await expect(page.locator('#lane-closed')).toContainText('Team hired internally');
    await expect(page.locator('#lane-closed')).not.toContainText(/No reason|Not sent|No skills listed/);
    assert.equal(posts[0].patch.stage,'Rejected');
    assert.equal(posts[1].patch.closeReason,'');
  } finally { await page.close(); }
});

test('a composer conflict keeps the draft and appends to the fresh timeline on the second save', async () => {
  const records = [{...jobs[0],stage:'Applied'}], posts = [];
  const page = await pageFor(undefined, undefined, records);
  await mergeUpdates(page, records, posts);
  try {
    await open(page); await loaded(page);
    await button(page,'Reply').click();
    const form = compose(page);
    await form.getByLabel('What happened').fill('Recruiter sent a scheduling link');
    await form.getByLabel('Next step',{exact:true}).fill('Book a call');
    await form.getByLabel('Next step date').fill(day);
    const other = {date:day,kind:'note',title:'Reviewed the posting'};
    records[0] = {...records[0],version:2,timeline:[other]};
    await button(page,'Save').click();
    await expect(form.getByRole('alert')).toContainText('changed elsewhere');
    await expect(form.getByLabel('What happened')).toHaveValue('Recruiter sent a scheduling link');
    assert.equal(posts.length,1);
    await form.getByLabel('Next step date').press('Control+Enter');
    await expect(form).toHaveCount(0);
    assert.equal(posts[1].version,2);
    assert.notEqual(posts[1].requestId,posts[0].requestId);
    assert.deepEqual(posts[1].patch.timeline,[other,{date:day,kind:'message-in',title:'Recruiter sent a scheduling link'}]);
    await expect(page.locator('#role-timeline .timeline-title')).toHaveText(['Recruiter sent a scheduling link','Reviewed the posting']);
  } finally { await page.close(); }
});

test('No response closes the role without counting a reply after the page reloads', async () => {
  const records = [{...jobs[0],stage:'Applied',appliedAt:'2026-10-10'}], posts = [];
  const page = await pageFor(undefined, undefined, records);
  await mergeUpdates(page, records, posts);
  try {
    await open(page);
    await loaded(page);
    await button(page,'Closed').click();
    await compose(page).getByLabel('Outcome').selectOption('No response');
    await button(page,'Save').click();
    await expect(compose(page)).toBeHidden();
    assert.equal(posts[0].patch.stage,'Rejected');
    assert.equal(posts[0].patch.timeline.at(-1).kind,'closed');
    await page.locator('#close-dialog').click();
    await navigate(page,'today');
    await expect(page.locator('.today-stats')).toContainText('0 heard back');
    await page.reload();
    await expect(page.locator('.today-stats')).toContainText('0 heard back');
  } finally { await page.close(); }
});

test('role disclosures omit missing values and keep the fit badge and imported evidence accessible', async () => {
  const record = {...jobs[0], stage:'Applied', location:'Bangalore; mode unknown', channel:'Aggregator: Wellfound',
    experience:'0-100 years', skills:'Kotlin', notes:''};
  const page = await pageFor(undefined, route => route.fulfill({json:{
    job:record, source:{'Pay period':'Unknown', 'source pay status':'unknown', 'Salary evidence':'Unknown: no employer confirmation', 'Capture channel':'Wellfound'}, events:[]
  }}), [record]);
  try {
    await open(page); await loaded(page);
    const role = page.locator('#role-dialog');
    const posting = role.locator('#role-posting');
    await expect(posting.locator('summary .chip')).toHaveText('Fair 1/1');
    await expect(role.locator('.role-meta')).toContainText('Bangalore · Wellfound');
    await expect(role.locator('.role-meta')).toHaveCSS('display', 'block');
    await expect(role.locator('#role-timeline')).toHaveCount(0);
    await posting.locator('summary').click();
    await expect(posting.getByRole('heading', {name:'Role facts'})).toHaveCount(0);
    await role.locator('#role-history summary').first().click();
    await expect(role.getByText('Record ID', {exact:true})).toBeVisible();
    await expect(role.getByText('Capture channel', {exact:true})).toBeHidden();
    await role.getByText('Imported fields', {exact:true}).click();
    await expect(role.getByText('Capture channel', {exact:true})).toBeVisible();
    await expect(role.getByText('no employer confirmation', {exact:true})).toBeVisible();
    await role.locator('#role-notes summary').click();
    const notes = role.getByRole('form', {name:'Personal notes'});
    await expect(notes.getByRole('button', {name:'Save'})).toBeHidden();
    await notes.getByRole('textbox').fill('Asked about the team.');
    await expect(notes.getByRole('button', {name:'Save'})).toBeVisible();
    await notes.getByRole('textbox').fill('');
    await expect(notes.getByRole('button', {name:'Save'})).toBeHidden();
    await expect(role.getByRole('button', {name:'Close', exact:true}).locator('svg')).toBeVisible();
    await expect(role).not.toContainText(/unknown|to assess|No skills listed|Not sent|No reason|—/i, {useInnerText:true});
    await role.getByLabel('More role actions').click();
    await role.getByRole('button', {name:'Edit details'}).click();
    await expect(role.locator('[placeholder]')).toHaveCount(0);
  } finally { await page.close(); }
});

test('the Interview form explains its derived fields and keeps the modal anchored', async () => {
  const page = await pageFor(undefined, undefined, [{...jobs[0], stage:'Recruiter screen', timeline:[{date:day, kind:'note', title:'Sent availability'}]}]);
  try {
    await open(page); await loaded(page);
    const role = page.locator('#role-dialog');
    const timeline = role.locator('.timeline-item');
    await expect(timeline.locator('.timeline-stamp')).toContainText('Note');
    await expect(timeline.locator('.timeline-copy')).toHaveText('Sent availability');
    await expect(timeline.locator('.timeline-actions')).toHaveCSS('opacity', '0');
    await timeline.hover();
    await expect(timeline.locator('.timeline-actions')).toHaveCSS('opacity', '1');
    const before = await role.boundingBox();
    await button(page,'Interview').click();
    const form = compose(page);
    await expect(form.getByLabel('Round')).toBeFocused();
    await expect(form.locator('[name="stage"]')).toBeHidden();
    await expect(form.locator('[name="nextActionDate"]')).toBeHidden();
    await expect(form.locator('[name="nextAction"]')).toBeHidden();
    await expect(form.getByLabel('Detail')).toHaveAttribute('rows', '1');
    await expect(form.locator('.form-grid').first()).toHaveCSS('grid-template-columns', /^150px .+ 150px$/);
    await form.getByLabel('Round').fill('System design');
    await form.getByLabel('When').fill(day);
    await form.locator('[name="type"]').selectOption('Assessment');
    await expect(form.locator('.composer-outcome')).toContainText('Moves to Assessment. Next step: Attend System design');
    await expect(form.locator('[name="nextAction"]')).toHaveValue('Attend System design');
    await expect(button(page,'Save')).toBeEnabled();
    assert.equal((await role.boundingBox()).y, before.y);
  } finally { await page.close(); }
});

test('the applied date wraps as a unit in the phone role header', async () => {
  const record = {...jobs[0], stage:'Applied', location:'Anywhere in India', channel:'Aggregator: Wellfound', appliedAt:day};
  const page = await pageFor({width:390,height:844}, undefined, [record], [], '#/board?role=fixture-0');
  try {
    await expect(page.locator('#role-title')).toHaveText(record.role);
    await loaded(page);
    const date = page.locator('.role-applied-date');
    await expect(date).toContainText('Applied');
    assert.equal(await date.evaluate(el => el.getClientRects().length), 1);
  } finally { await page.close(); }
});
