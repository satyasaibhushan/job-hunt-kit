import test from 'node:test';
import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { jobs, loaded, pageFor } from './browser-harness.mjs';

for (const enabled of [true,false]) {
  test(`Add job ${enabled ? 'fills empty fields for review' : 'supports manual entry without a paste panel'} and opens the Saved role`, async () => {
    const records = [...jobs], posts = [];
    const page = await pageFor(undefined, undefined, records, [], '#/board', (route, task) => {
      if (task === 'status') return route.fulfill({json:{enabled}});
      assert.equal(task,'extract');
      assert.deepEqual(route.request().postDataJSON(),{text:'Northbank Systems\nPlatform Engineer\nBengaluru'});
      return route.fulfill({json:{fields:{company:'Northbank Systems',role:'Platform Engineer',location:'Bengaluru'}, provider:'fixture',model:'fixture'}});
    });
    await page.route('**/api/tracker', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const command = route.request().postDataJSON();
      posts.push(command);
      const job = {...jobs[0], stage:'Not applied', id:'created', ...command.job};
      records.push(job);
      await route.fulfill({json:{job}});
    });
    try {
      await page.locator('#add-job').click();
      await expect(page).toHaveURL(/\?add=1$/);
      const add = page.locator('#add-dialog');
      await expect(add.locator('[placeholder]')).toHaveCount(0);
      await expect(add.getByLabel(enabled ? 'Paste a posting' : 'Company', {exact:true})).toBeFocused();
      await add.getByText('More fields', {exact:true}).click();
      await expect(add.getByLabel('Next step', {exact:true})).toBeVisible();
      await expect(add.getByLabel('Applied on')).toBeHidden();
      await expect(add.getByText('Source and system details')).toBeHidden();
      await add.getByText('More fields', {exact:true}).click();
      await add.getByRole('button',{name:'Save'}).click();
      await expect(add.getByText('Enter the company.')).toBeVisible();
      if (enabled) {
        await add.getByLabel('Paste a posting').fill('Northbank Systems\nPlatform Engineer\nBengaluru');
        await add.getByRole('button',{name:'Fill from posting'}).click();
        await expect(add.getByLabel('Company',{exact:true})).toHaveValue('Northbank Systems');
        await expect(add.getByLabel('Location or work mode')).toHaveValue('Bengaluru');
      } else {
        await expect(add.getByLabel('Paste a posting')).toHaveCount(0);
        await add.getByLabel('Company',{exact:true}).fill('Northbank Systems');
        await add.getByLabel('Role',{exact:true}).fill('Platform Engineer');
      }
      await add.getByLabel('Role',{exact:true}).fill('Reviewed Engineer');
      await add.getByRole('button',{name:'Save'}).click();
      await expect(page).toHaveURL(/\?role=created$/);
      await loaded(page);
      await expect(page.locator('#role-title')).toHaveText('Reviewed Engineer');
      await expect(page.locator('.role-meta .chip')).toHaveText('Saved');
      assert.equal(posts.length,1);
      assert.equal(posts[0].job.shortlisted,true);
      assert.equal(posts[0].job.paste,undefined);
      assert.equal(posts[0].job.experience,undefined);
    } finally { await page.close(); }
  });
}
