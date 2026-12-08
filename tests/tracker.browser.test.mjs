import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { expect } from '@playwright/test';
import { stamp, jobs, nextText, base, evidence, pageFor, navigate, open, detailBody, loaded, mergeUpdates } from './browser-harness.mjs';

async function editRole(page) {
  await page.locator('#role-more > summary').click();
  await page.locator('#edit-role').click();
}


const starButton = page => page.locator('[data-id="fixture-0"] .star-button');
async function starFixture() {
  const records = jobs.slice(0, 2).map(job => ({...job}));
  const posts = [];
  let detailRead = 0;
  const page = await pageFor(undefined, (route, id) => {
    detailRead++;
    return route.fulfill({json:{job:records.find(job => job.id === id), source:{}, events:[]}});
  }, records);
  const save = route => {
    const command = route.request().postDataJSON();
    posts.push(command);
    records[0] = {...records[0], ...command.patch, version:command.version + 1};
    return route.fulfill({json:{job:records[0]}});
  };
  return {page, records, posts, save, detailReads: () => detailRead};
}
const timelineRole = () => ({...jobs[0], id:'tl', company:'Timeline Co', role:'Platform engineer', stage:'Applied',
  createdAt:'2026-09-01T06:00:00.000Z', appliedAt:'2026-09-10', lastContactAt:'2026-09-20',
  nextAction:'Send a follow-up to the recruiter', nextActionDate:'2026-11-12',
  timeline:[
    {date:'2026-09-10', kind:'applied', title:'Applied on the careers site'},
    {date:'2026-09-20', kind:'message-in', title:'Recruiter replied', lesson:'Observed: the referral got a reply within ten days.'}
  ]});

test('details open before a two-second API response, refresh clean fields without moving focus', async () => {
  let respond, requested;
  const request = new Promise(resolve => {requested = resolve;});
  const gate = new Promise(resolve => {respond = resolve;});
  const page = await pageFor(undefined, async (route, id) => {requested(); await gate; await route.fulfill({json:detailBody(id,{version:2,notes:'Fresh notes'})});});
  try {
    const start = performance.now(); await open(page); await request;
    await expect(page.locator('#role-dialog')).toBeVisible({timeout:350});
    const openedMs = +(performance.now() - start).toFixed(1);
    assert.ok(openedMs < 1000, 'Opening waits on API');
    console.log(`Modal visible in ${openedMs}ms with detail API unresolved`);
    await expect(page.locator('#role-details')).toContainText(nextText);
    await expect(page.locator('#role-notes')).not.toContainText('Saved notes 0');
    await expect(page.locator('#detail-status')).toContainText('Loading');
    if (evidence) await page.screenshot({path:path.join(evidence, 'delayed-detail-open.png')});
    await editRole(page); await page.locator('#role-form [name=nextAction]').focus();
    await expect(page.locator('#role-form [name=notes]')).toBeDisabled();
    await page.waitForTimeout(2000); respond();
    await expect(page.locator('#role-form [name=notes]')).toBeEnabled();
    await expect(page.locator('#role-form [name=notes]')).toHaveValue('Fresh notes');
    await expect(page.locator('#role-form [name=nextAction]')).toBeFocused();
    await expect(page.locator('#detail-status')).toBeHidden();
    console.log('Modal opened while detail response was held for two seconds');
  } finally {respond(); await page.close();}
});

test('fresh response preserves dirty draft and original version; cancel shows the fresh role', async () => {
  let respond;
  const gate = new Promise(resolve => {respond = resolve;});
  const posts = [];
  const page = await pageFor(undefined, async (route, id) => {await gate; await route.fulfill({json:detailBody(id,{version:2,notes:'Concurrent saved notes'})});});
  await page.route('**/api/tracker', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    posts.push(route.request().postDataJSON());
    await route.fulfill({status:409,json:{error:'This role changed since you opened it.'}});
  });
  try {
    await open(page); await editRole(page);
    await page.locator('#role-form [name=nextAction]').fill('My unsaved draft'); respond();
    await expect(page.locator('#reload-role')).toBeVisible();
    await expect(page.locator('#role-form [name=nextAction]')).toHaveValue('My unsaved draft');
    await expect(page.locator('#role-form [name=nextAction]')).toBeFocused();
    await page.locator('#save-role').click();
    await expect(page.locator('#form-error')).toContainText('changed elsewhere');
    assert.equal(posts[0].version, 1, 'Draft was silently rebased onto a newer version');
    assert.deepEqual(posts[0].patch, {nextAction:'My unsaved draft'}, 'Only the changed field is sent');
    await expect(page.locator('#role-form [name=nextAction]')).toHaveValue('My unsaved draft');
    page.once('dialog', d => d.accept()); await page.locator('#cancel-edit').click();
    await expect(page.locator('#role-notes textarea')).toHaveValue('Concurrent saved notes');
    await editRole(page);
    await expect(page.locator('#role-form [name=notes]')).toHaveValue('Concurrent saved notes');
  } finally {respond(); await page.close();}
});

test('close and reopen ignore late responses, including same-record requests', async () => {
  const pending = [];
  const page = await pageFor(undefined, async (route, id) => {
    await new Promise(resolve => pending.push({route,id,resolve}));
  });
  const finish = async (index, extra) => {
    await pending[index].route.fulfill({json:detailBody(pending[index].id, extra)}); pending[index].resolve();
  };
  try {
    await open(page); await expect.poll(() => pending.length).toBe(1);
    await page.locator('#close-dialog').click();
    await expect(page.locator('[data-id="fixture-0"] .card-title')).toBeFocused();
    await open(page, 'fixture-1'); await expect.poll(() => pending.length).toBe(2);
    await finish(0,{company:'WRONG OLD RESPONSE',version:8});
    await expect(page.locator('#role-identity .job-company')).toHaveText('Company 01');
    await finish(1,{version:2}); await expect(page.locator('#detail-status')).toBeHidden();
    await page.locator('#close-dialog').click();
    await open(page); await expect.poll(() => pending.length).toBe(3);
    await page.locator('#close-dialog').click(); await open(page); await expect.poll(() => pending.length).toBe(4);
    await finish(3,{notes:'Newest request',version:3});
    await expect(page.locator('#role-notes textarea')).toHaveValue('Newest request');
    await finish(2,{notes:'Late stale request',version:2});
    await expect(page.locator('#role-notes textarea')).toHaveValue('Newest request');
    await expect(page.locator('#role-dialog')).toBeVisible();
  } finally {for (const p of pending) p.resolve(); await page.close();}
});

test('failed background read keeps role usable and retry refreshes it', async () => {
  let calls = 0;
  const page = await pageFor(undefined, async (route, id) => {
    if (++calls === 1) await route.fulfill({status:503,json:{error:'Fixture unavailable'}});
    else await route.fulfill({json:detailBody(id,{notes:'Recovered fresh notes',version:2})});
  });
  try {
    await open(page);
    await expect(page.locator('#role-details')).toContainText(nextText);
    await expect(page.locator('#detail-status')).toContainText('Details could not be loaded');
    await page.locator('#retry-detail').click();
    await expect(page.locator('#role-notes textarea')).toHaveValue('Recovered fresh notes');
    await expect(page.locator('#role-title')).toBeFocused();
    await expect(page.locator('#detail-status')).toBeHidden();
    await page.locator('#close-dialog').click(); await open(page);
    await expect.poll(() => calls).toBe(3);
  } finally {await page.close();}
});

test('a successful save invalidates pending detail reads and keeps the saved object for the next opening', async () => {
  let respond;
  const gate = new Promise(resolve => {respond = resolve;});
  const page = await pageFor(undefined, async (route, id) => {await gate; await route.fulfill({json:detailBody(id)});});
  await page.route('**/api/tracker', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const command = route.request().postDataJSON();
    await route.fulfill({json:{job:{...jobs[0],...command.patch,version:2}}});
  });
  try {
    await open(page); await editRole(page);
    await page.locator('#role-form [name=nextAction]').fill('Saved before read finished');
    await page.locator('#save-role').click(); await expect(page.locator('#role-dialog')).not.toBeVisible();
    respond(); await open(page);
    await expect(page.locator('#role-details')).toContainText('Saved before read finished');
    await expect(page.locator('#detail-status')).toBeHidden();
    await editRole(page);
    await expect(page.locator('#role-dialog')).toHaveAttribute('data-version', '2');
  } finally {respond(); await page.close();}
});

test('a detail refresh keeps an expanded description and its keyboard focus', async () => {
  const long = Array.from({length:12}, (_, i) => `Original line ${i + 1}`).join('\n');
  const records = [{...jobs[0], description:long}];
  const page = await pageFor(undefined, undefined, records);
  await page.route('**/api/tracker', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const command = route.request().postDataJSON();
    records[0] = {...records[0], ...command.patch, description:long.replace('Original line 12', 'Fresh line 12'), version:command.version + 1};
    await route.fulfill({json:{job:records[0]}});
  });
  try {
    await open(page); await loaded(page);
    const toggle = page.locator('#posting-description summary');
    await expect(page.locator('#posting-description')).not.toHaveAttribute('open', '');
    await toggle.click();
    await expect(toggle).toBeFocused();
    await page.evaluate(() => document.getElementById('detail-star').click());
    await expect(page.locator('#posting-description')).toContainText('Fresh line 12');
    await expect(page.locator('#posting-description')).toHaveAttribute('open', '');
    await expect(toggle).toBeFocused();
  } finally {await page.close();}
});

for (const viewport of [{width:1440,height:900},{width:390,height:844}]) {
  test(`rich role details render safely and collapsed fields survive form saves at ${viewport.width}px`, async () => {
    const rich = {
      companyWebsite:'https://example.com/about', companySummary:'Makes tools for hiring.\nWorks globally.',
      employmentType:'Full-time', experience:'3+ years building services\nor equivalent', skills:'TypeScript, React\nPostgres',
      responsibilities:'Own APIs.\nReview changes.', requirements:'Reliable services and clear communication.',
      postedAtText:'2 days ago', checkedAt:'2026-10-24T06:30:00Z',
      sourceNotes:'Source says: <img src=x onerror=alert(1)>',
      sourceEvidence:'https://example.com/jobs/42\nCaptured 2026-10-24T06:30:00Z',
      description:'Complete original description.\nKeep all of it.'
    };
    const records = [{...jobs[0], ...rich}];
    const posts = [];
    const page = await pageFor(viewport, undefined, records);
    await page.route('**/api/tracker', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const command = route.request().postDataJSON(); posts.push(command);
      records[0] = {...records[0], ...command.patch, version:command.version + 1};
      await route.fulfill({json:{job:records[0]}});
    });
    try {
      await open(page); await loaded(page);
      const details = page.locator('#role-posting');
      for (const heading of ['Role facts', 'Description']) await expect(details.getByRole('heading', {name:heading,exact:true})).toBeVisible();
      for (const field of ['companySummary','employmentType','experience','responsibilities','requirements']) {
        for (const line of rich[field].split('\n')) await expect(details).toContainText(line);
      }
      await expect(details.locator('.posting-list').first().locator('li')).toHaveText(['TypeScript','React','Postgres']);
      await expect(details.locator('img')).toHaveCount(0);
      await expect(details.getByRole('link',{name:rich.companyWebsite})).toHaveAttribute('href',rich.companyWebsite);
      await expect(details.getByText('Complete original description.', {exact:false})).toContainText('Keep all of it.');
      // Source and system details stay collapsed until asked for, and every stored value is readable there.
      const evidenceBox = page.locator('#role-history');
      assert.equal(await evidenceBox.evaluate(el => el.open), false);
      await evidenceBox.locator(':scope > summary').click();
      const imported = evidenceBox.locator('#role-imported');
      await imported.locator('summary').click();
      for (const field of ['checkedAt','sourceNotes']) await expect(imported).toContainText(rich[field]);
      for (const line of rich.sourceEvidence.split('\n')) await expect(imported).toContainText(line);
      await expect(page.locator('#role-history .role-facts img')).toHaveCount(0);
      if (evidence) await page.screenshot({path:path.join(evidence, `rich-role-${viewport.width}.png`)});
      const width = await page.locator('#role-dialog').evaluate(el => ({scroll:el.scrollWidth,client:el.clientWidth}));
      assert.ok(width.scroll <= width.client + 1, 'Rich fields overflow the sheet');
      await editRole(page);
      await page.locator('#role-form [name=notes]').fill('Only personal notes changed');
      await page.locator('#save-role').click(); await expect(page.locator('#role-dialog')).not.toBeVisible();
      assert.deepEqual(posts[0].patch, {notes:'Only personal notes changed'});
      for (const [field, value] of Object.entries(rich)) assert.equal(records[0][field], value, field);
      await open(page); await loaded(page);
      await editRole(page);
      await page.locator('[name=skills]').fill('TypeScript\nPostgres\nRedis');
      await page.locator('[name=sourceNotes]').fill('Listing updated; pay still undisclosed.');
      await page.locator('#save-role').click(); await expect(page.locator('#role-dialog')).not.toBeVisible();
      assert.deepEqual(posts[1].patch, {skills:'TypeScript\nPostgres\nRedis', sourceNotes:'Listing updated; pay still undisclosed.'});
      assert.equal(records[0].description, rich.description);
      await page.reload(); await open(page); await loaded(page);
      await expect(page.locator('#role-notes textarea')).toHaveValue('Only personal notes changed');
      await page.locator('#role-history > summary').click();
      await page.locator('#role-imported > summary').click();
      await expect(page.locator('#role-imported')).toContainText('Listing updated; pay still undisclosed.');
    } finally {await page.close();}
  });
}

test('historical role omits empty rich sections and opens an empty compatible form', async () => {
  const legacy = {id:'fixture-0',company:'Historical',role:'Engineer',stage:'Not applied',shortlisted:true,version:1,notes:'Original notes',description:'Original description'};
  const page = await pageFor(undefined, undefined, [legacy]);
  try {
    await open(page); await loaded(page);
    await expect(page.getByRole('heading',{name:'Role facts'})).toHaveCount(0);
    await expect(page.locator('#role-notes textarea')).toHaveValue('Original notes');
    await editRole(page);
    for (const field of ['companyWebsite','companySummary','employmentType','experience','skills','responsibilities','requirements','postedAtText','checkedAt','sourceNotes','sourceEvidence']) await expect(page.locator(`[name=${field}]`)).toHaveValue('');
    await expect(page.locator('[name=description]')).toHaveValue('Original description');
  } finally {await page.close();}
});

test('a response arriving during save cannot change the command version or draft', async () => {
  let respondDetail, respondSave;
  const detailGate = new Promise(resolve => {respondDetail = resolve;});
  const saveGate = new Promise(resolve => {respondSave = resolve;});
  let command;
  const page = await pageFor(undefined, async (route, id) => {await detailGate; await route.fulfill({json:detailBody(id,{version:2,notes:'Other writer'})});});
  await page.route('**/api/tracker', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    command = route.request().postDataJSON(); await saveGate;
    await route.fulfill({status:409,json:{error:'This role changed since you opened it.'}});
  });
  try {
    await open(page); await editRole(page);
    await page.locator('#role-form [name=nextAction]').fill('Draft during save'); await page.locator('#save-role').click();
    await expect.poll(() => command?.version).toBe(1); respondDetail();
    await expect(page.locator('#detail-status')).toBeHidden();
    await expect(page.locator('#role-form [name=nextAction]')).toHaveValue('Draft during save');
    await expect(page.locator('#role-form')).toHaveJSProperty('inert', true); respondSave();
    await expect(page.locator('#reload-role')).toBeVisible();
    await expect(page.locator('#role-form [name=nextAction]')).toHaveValue('Draft during save');
    page.once('dialog', d => d.accept()); await page.locator('#reload-role').click();
    await expect(page.locator('#role-form [name=notes]')).toHaveValue('Other writer');
    await expect(page.locator('#role-dialog')).toHaveAttribute('data-version', '2');
  } finally {respondDetail(); respondSave(); await page.close();}
});

test('a failed star retains state and focus; retry reuses the request ID and blocks duplicate pending actions', async () => {
  const {page, posts, save} = await starFixture();
  let release;
  const gate = new Promise(resolve=>{release=resolve;});
  let attempts = 0;
  await page.route('**/api/tracker', async route => {
    if(route.request().method()!=='POST')return route.fallback();
    if(++attempts===1){posts.push(route.request().postDataJSON());return route.fulfill({status:503,json:{error:'Fixture unavailable'}});}
    await gate; await save(route);
  });
  try {
    await starButton(page).focus(); await page.keyboard.press('Enter');
    await expect(page.locator('#toast-stack')).toContainText('Fixture unavailable');
    await expect(starButton(page)).toHaveAttribute('aria-pressed','false');
    await expect(starButton(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(starButton(page)).toBeDisabled();
    await page.keyboard.press('Enter'); assert.equal(attempts,2);
    release(); await expect(starButton(page)).toHaveAttribute('aria-pressed','true');
    await expect(starButton(page)).toBeFocused();
    assert.deepEqual(posts[0],posts[1]);
  } finally {release(); await page.close();}
});

test('star conflict refreshes the saved role without retrying and the next action uses its version', async () => {
  const fixture=await starFixture(); const {page,records,posts,save}=fixture;
  let attempts=0;
  await page.route('**/api/tracker', async route=>{
    if(route.request().method()!=='POST')return route.fallback();
    if(++attempts===1){
      posts.push(route.request().postDataJSON());records[0]={...records[0],starred:true,version:2};
      return route.fulfill({status:409,json:{error:'This role changed since you opened it.'}});
    }
    await save(route);
  });
  try {
    await starButton(page).click();
    await expect(page.locator('#toast-stack')).toContainText('changed elsewhere');
    await expect(starButton(page)).toHaveAttribute('aria-pressed','true');
    await expect(starButton(page)).toBeFocused();
    assert.equal(attempts,1);assert.equal(fixture.detailReads(),1);
    await starButton(page).click(); await expect(starButton(page)).toHaveAttribute('aria-pressed','false');
    assert.equal(posts[1].version,2);assert.deepEqual(posts[1].patch,{starred:false});
    assert.notEqual(posts[1].requestId,posts[0].requestId);
  } finally {await page.close();}
});

test('long columns and lists render in steps while counts stay true', async () => {
  const saved = Array.from({length:95}, (_, i) => ({...jobs[0], id:`bulk-${i}`, company:`Bulk ${i}`, updatedAt:stamp(i)}));
  const research = Array.from({length:130}, (_, i) => ({...jobs[0], id:`pool-${i}`, company:`Pool ${i}`, shortlisted:false, queue:'Priority actions', updatedAt:stamp(i)}));
  const page = await pageFor(undefined, undefined, [...saved, ...research]);
  try {
    const column = page.locator('#lane-saved');
    await expect(column.locator('.section-count')).toHaveText('95');
    await expect(column.locator('.job-card')).toHaveCount(40);
    await column.locator('.lane-more').click();
    await expect(column.locator('.job-card')).toHaveCount(80);
    await expect(column.locator('.lane-more')).toHaveText('Show more');
    await column.locator('.lane-more').click();
    await expect(column.locator('.job-card')).toHaveCount(95);
    await expect(column.locator('.lane-more')).toHaveCount(0);
    await navigate(page, 'research');
    await expect(page.locator('#research-results .job-row')).toHaveCount(100);
    await expect(page.locator('.pagination > span')).toHaveText('Showing 100 of 130');
    await page.getByRole('button',{name:'Show 100 more'}).click();
    await expect(page.locator('#research-results .job-row')).toHaveCount(130);
    await expect(page.getByRole('button',{name:'Show 100 more'})).toBeHidden();
  } finally {await page.close();}
});

test('research rows load only when the Research tab first opens', async () => {
  const research = Array.from({length:7}, (_, i) => ({...jobs[0], id:`pool-${i}`, company:`Pool ${i}`, shortlisted:false, queue:i < 3 ? 'Priority actions' : 'Verification hold'}));
  const requests = [];
  const page = await pageFor(undefined, undefined, [...jobs.slice(0, 5), ...research], requests);
  try {
    assert.deepEqual(requests, ['view=pipeline']);
    await expect(page.locator('#count-research')).toHaveText('7');
    await navigate(page, 'research');
    await expect(page.locator('#research-results .job-row')).toHaveCount(7);
    await navigate(page, 'board'); await navigate(page, 'research');
    await expect(page.locator('#research-results .job-row')).toHaveCount(7);
    assert.deepEqual(requests.filter(item => item.startsWith('view=')), ['view=pipeline', 'view=research']);
  } finally {await page.close();}
});

test('the timeline shows a slim rail first, then the full rail with lessons, and entries are added and deleted whole', async () => {
  const records = [timelineRole()], posts = [];
  let respond;
  const gate = new Promise(resolve => {respond = resolve;});
  const page = await pageFor(undefined, async (route, id) => {await gate; await route.fulfill({json:{job:records.find(job => job.id === id), source:{}, events:[]}});}, records);
  await mergeUpdates(page, records, posts);
  try {
    await open(page, 'tl');
    const titles = page.locator('#role-timeline .timeline-title');
    const bar = page.locator('#composer');
    await expect(titles).toHaveText(['Recruiter replied', 'Applied']);
    await expect(page.locator('#role-timeline .timeline-actions')).toHaveCount(0);
    await bar.getByRole('button',{name:'Followed up'}).click();
    const form = page.locator('#composer-form');
    await expect(form.getByRole('button',{name:'Save'})).toBeDisabled();
    await expect(form.getByLabel('What happened')).toBeFocused();
    await form.getByLabel('Date',{exact:true}).fill('2026-11-05');
    await form.getByLabel('What happened').fill('Sent a follow-up email');
    respond(); await loaded(page);
    await expect(form.getByLabel('What happened')).toHaveValue('Sent a follow-up email');
    await expect(titles).toHaveText(['Recruiter replied', 'Applied on the careers site']);
    await expect(page.locator('#role-timeline')).toContainText('the referral got a reply within ten days');
    await form.getByRole('button',{name:'Save'}).click();
    await expect(form).toHaveCount(0);
    const [applied, replied] = timelineRole().timeline;
    const newEntry = {date:'2026-11-05', kind:'follow-up', title:'Sent a follow-up email'};
    assert.equal(posts[0].version, 1);
    assert.deepEqual(posts[0].patch, {timeline:[applied, replied, newEntry],
      nextAction:'Send a follow-up to the recruiter', nextActionDate:'2026-11-12'});
    await expect(titles).toHaveText(['Sent a follow-up email', 'Recruiter replied', 'Applied on the careers site']);
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', {name:'Delete Applied on the careers site'}).click();
    await expect.poll(() => posts.length).toBe(2);
    assert.equal(posts[1].version, 2);
    assert.deepEqual(posts[1].patch, {timeline:[replied, newEntry]});
    await expect(titles.filter({hasText:'Applied on the careers site'})).toHaveCount(0);
  } finally {respond(); await page.close();}
});

test('a draft on entry C hides row actions and survives a deletion that shifts C to another index', async () => {
  const timeline = ['A', 'B', 'C', 'D'].map((title, index) => ({
    date: `2026-11-0${index + 1}`, kind: 'note', title
  }));
  const records = [{...timelineRole(), timeline}];
  const page = await pageFor(undefined, undefined, records);
  const posts = [];
  await page.route('**/api/tracker', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const command = route.request().postDataJSON();
    posts.push(command);
    if (command.version !== records[0].version) return route.fulfill({status: 409, json: {error: 'Version changed'}});
    records[0] = {...records[0], ...command.patch, version: command.version + 1};
    await route.fulfill({json: {job: records[0]}});
  });
  try {
    await open(page, 'tl');
    await loaded(page);
    const removeA = page.getByRole('button', {name: 'Delete A', exact: true});
    await expect(removeA).toBeVisible();
    await page.getByRole('button', {name: 'Edit C', exact: true}).click();
    const form = page.getByRole('form', {name: 'Edit entry'});
    await form.getByLabel('What happened').fill('Draft for C');
    await expect(removeA).toBeHidden();
    await expect(page.locator('.timeline-actions')).toHaveCount(0);
    // Delete A in another session. The initial save gets a 409 and refreshes the modal with the new timeline.
    records[0] = {...records[0], version: 2, timeline: timeline.slice(1)};
    await form.getByRole('button', {name: 'Save'}).click();
    await expect(page.locator('#role-dialog')).toHaveAttribute('data-version', '2');
    await form.getByRole('button', {name: 'Save'}).click();
    await expect(page.locator('#dialog-error')).toHaveText('This timeline changed while you were editing. Reopen the entry.');
    await expect(page.locator('#dialog-error')).toBeInViewport();
    await expect(form.getByLabel('What happened')).toHaveValue('Draft for C');
    assert.equal(posts.length, 1);
    assert.deepEqual(records[0].timeline, timeline.slice(1));
    page.once('dialog', dialog => dialog.accept());
    await form.getByRole('button', {name: 'Cancel'}).click();
    await page.getByRole('button', {name: 'Edit C', exact: true}).click();
    await form.getByLabel('What happened').fill('Updated C');
    await form.getByRole('button', {name: 'Save'}).click();
    await expect(form).toHaveCount(0);
    assert.deepEqual(records[0].timeline.map(entry => entry.title), ['B', 'Updated C', 'D']);
  } finally { await page.close(); }
});

test('saving before or after the full role loads never blanks fields the board did not load', async () => {
  const kept = {description:'Full original description', sourceNotes:'Captured from the listing', sourceEvidence:'https://example.com/jobs/7'};
  const records = [{...jobs[0], ...kept}], posts = [];
  let respond;
  const gate = new Promise(resolve => {respond = resolve;});
  const page = await pageFor(undefined, async (route, id) => {await gate; await route.fulfill({json:{job:records.find(job => job.id === id), source:{}, events:[]}});}, records);
  await mergeUpdates(page, records, posts);
  try {
    await open(page); await editRole(page);
    for (const field of Object.keys(kept)) await expect(page.locator(`[name=${field}]`)).toBeDisabled();
    await page.locator('#role-form [name=nextAction]').fill('Saved before the role loaded');
    await page.locator('#save-role').click(); await expect(page.locator('#role-dialog')).not.toBeVisible();
    assert.deepEqual(posts[0].patch, {nextAction:'Saved before the role loaded'});
    for (const [field, value] of Object.entries(kept)) assert.equal(records[0][field], value, field);
    respond();
    await open(page); await loaded(page); await editRole(page);
    for (const [field, value] of Object.entries(kept)) await expect(page.locator(`[name=${field}]`)).toHaveValue(value);
    await page.locator('#role-form [name=nextAction]').fill('Saved after the role loaded');
    await page.locator('#save-role').click(); await expect(page.locator('#role-dialog')).not.toBeVisible();
    assert.deepEqual(posts[1].patch, {nextAction:'Saved after the role loaded'});
    for (const [field, value] of Object.entries(kept)) assert.equal(records[0][field], value, field);
  } finally {respond(); await page.close();}
});

test('role URL follows the modal through Back, Forward and a direct link', async () => {
  const page = await pageFor();
  try {
    const card = page.locator('[data-id="fixture-0"] .card-title');
    await card.click();
    await expect(page).toHaveURL(/#\/board\?role=fixture-0$/);
    await expect(page.locator('#role-identity .job-company')).toHaveText('Company 00');
    await page.goBack();
    await expect(page.locator('#role-dialog')).toBeHidden();
    await expect(card).toBeFocused();
    await page.goForward();
    await expect(page.locator('#role-dialog')).toBeVisible();
    await page.locator('#close-dialog').click();
    await expect(page).toHaveURL(/#\/board$/);
    await expect(card).toBeFocused();
    await page.goto(base + '/tracker.html#/board?role=fixture-1');
    await expect(page.locator('#role-identity .job-company')).toHaveText('Company 01');
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/#\/board$/);
    await expect(page.locator('#role-dialog')).toBeHidden();
  } finally { await page.close(); }
});

test('a direct link can open a research role without fetching its list or changing the count', async () => {
  const role = {...jobs[0], id:'research-direct', shortlisted:false, company:'Deep Link Co'};
  const requests = [];
  const page = await pageFor(undefined, undefined, [...jobs, role], requests, '#/dashboard?role=research-direct');
  try {
    await expect(page.locator('#role-identity .job-company')).toHaveText('Deep Link Co');
    await expect(page.locator('.role-meta .chip')).toHaveText('Not applied');
    await expect(page.locator('#count-research')).toHaveText('1');
    await page.keyboard.press('Escape');
    await expect(page.locator('#count-research')).toHaveText('1');
    assert.deepEqual(requests.filter(request => request.startsWith('view=')), ['view=pipeline']);
  } finally { await page.close(); }
});

test('Retry toasts expire after ten seconds and plain successes after four seconds', async () => {
  const {page, posts, save} = await starFixture();
  let attempts = 0;
  await page.route('**/api/tracker', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (++attempts <= 2) {
      posts.push(route.request().postDataJSON());
      return route.fulfill({status:503,json:{error:'Temporary write failure'}});
    }
    return save(route);
  });
  try {
    await page.clock.install();
    await starButton(page).click();
    const stack = page.locator('#toast-stack');
    await expect(stack).toContainText('Temporary write failure');
    await page.clock.fastForward(5000);
    await expect(stack).toContainText('Temporary write failure');
    await page.clock.fastForward(5100);
    await expect(stack.locator('.toast')).toHaveCount(0);
    await starButton(page).click();
    await stack.getByRole('button', {name:'Retry'}).click();
    await expect(stack).toContainText('starred');
    assert.deepEqual(posts[0], posts[1]);
    assert.deepEqual(posts[1], posts[2]);
    await page.clock.fastForward(4100);
    await expect(stack.locator('.toast')).toHaveCount(0);
  } finally { await page.close(); }
});
