import test from 'node:test';
import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { jobs, mergeUpdates, navigate, pageFor } from './browser-harness.mjs';

const research = {...jobs[0],shortlisted:false,queue:'Discovered'};

test('Research shows known application routes and filters by source on mobile', async () => {
  const records = [
    {...research,id:'hn',channel:'HN Who is Hiring',sourceEvidence:'{"applyRoute":"ats:greenhouse"}'},
    {...research,id:'accel',channel:'Accel',sourceEvidence:'{"applyRoute":"board-login:wellfound"}'},
    {...research,id:'yc',channel:'YC Startup Jobs',sourceEvidence:'{"applyRoute":"email"}'},
    {...research,id:'old',channel:'Naukri',sourceEvidence:'{"applyRoute":"unknown"}'}
  ];
  const page = await pageFor({width:390,height:844}, undefined, records, [], '#/research');
  try {
    const rows = page.locator('#research .job-row');
    await expect(rows).toHaveCount(4);
    await expect(page.locator('[data-id="hn"] .job-facts')).toContainText('Greenhouse');
    await expect(page.locator('[data-id="accel"] .job-facts')).toContainText('Needs login: Wellfound');
    await expect(page.locator('[data-id="yc"] .job-facts')).toContainText('Email');
    await expect(page.locator('[data-id="old"] .job-facts')).not.toContainText('unknown');
    await page.locator('#research-filters > summary').click();
    const source = page.getByRole('combobox',{name:'Source'});
    await source.selectOption('HN Who is Hiring');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toHaveAttribute('data-id','hn');
    await navigate(page,'board'); await navigate(page,'research');
    await expect(source).toHaveValue('HN Who is Hiring');
    await expect(rows).toHaveCount(1);
  } finally { await page.close(); }
});

test('Inbox filters, keyboard triage, Undo focus and dismissed restoration all use versioned patches', async () => {
  const records = [
    {...research,id:'first',company:'A Company'}, {...research,id:'second',company:'B Company'},
    {...research,id:'excluded',queue:'Excluded'}, {...research,id:'duplicate',queue:'Possible duplicate'}
  ], posts = [];
  const page = await pageFor(undefined, undefined, records, [], '#/research');
  await mergeUpdates(page, records, posts);
  try {
    const rows = page.locator('#research-results .job-row');
    await expect(rows).toHaveCount(2);
    await expect(page.locator('#count-research')).toHaveText('2');
    const filter = page.getByRole('searchbox',{name:'Filter roles'});
    await filter.pressSequentially('s x j k');
    assert.equal(posts.length,0);
    await filter.fill('');
    await rows.first().locator('.card-title').focus();
    await page.keyboard.press('j');
    await expect(rows.nth(1).locator('.card-title')).toBeFocused();
    await page.keyboard.press('k');
    await expect(rows.first().locator('.card-title')).toBeFocused();
    const savedId = await rows.first().getAttribute('data-id');
    await page.keyboard.press('s');
    await expect(rows).toHaveCount(1);
    assert.deepEqual(posts[0].patch,{shortlisted:true});
    await page.getByRole('button',{name:'Undo'}).click();
    await expect(rows).toHaveCount(2);
    await expect(page.locator(`[data-id="${savedId}"] .card-title`)).toBeFocused();
    await page.keyboard.press('x');
    await expect(rows).toHaveCount(1);
    assert.deepEqual(posts[2].patch,{archived:true});
    await page.getByRole('combobox',{name:'Show'}).selectOption('dismissed');
    await expect(rows.first()).toHaveAttribute('data-id',savedId);
    await rows.first().getByRole('button',{name:'Restore'}).click();
    await expect(rows).toHaveCount(0);
    await page.getByRole('combobox',{name:'Show'}).selectOption('inbox');
    await expect(rows).toHaveCount(2);
  } finally { await page.close(); }
});
