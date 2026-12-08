import test from 'node:test';
import { expect } from '@playwright/test';
import { jobs, loaded, pageFor } from './browser-harness.mjs';

test('quick find ranks roles, opens the chosen role and returns focus on Escape', async () => {
  const page = await pageFor(undefined, undefined, [
    {...jobs[0], company:'Northbank', role:'Platform Engineer'},
    {...jobs[1], company:'Northbank', role:'Data Engineer', starred:true}
  ]);
  try {
    const opener = page.locator('#find-job');
    await opener.focus();
    await page.keyboard.press('/');
    const query = page.locator('#find-query');
    await expect(query).toBeFocused();
    await query.fill('Northbank');
    await expect(page.locator('#find-results .card-title')).toHaveText(['Data Engineer','Platform Engineer']);
    const active = page.locator('#find-results .is-active');
    await expect(active).toContainText('Data Engineer');
    await page.keyboard.press('ArrowDown');
    await expect(query).toBeFocused();
    await expect(query).toHaveAttribute('aria-activedescendant', 'find-option-1');
    await expect(active).toContainText('Platform Engineer');
    await page.keyboard.type(' P');
    await expect(query).toHaveValue('Northbank P');
    await expect(active).toContainText('Platform Engineer');
    await expect(active.locator('.chip')).toHaveText('Saved');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/role=fixture-0$/);
    await loaded(page);
    await expect(page.locator('#role-title')).toHaveText('Platform Engineer');
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
    await page.keyboard.press('Control+k');
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
  } finally { await page.close(); }
});

test('quick find caps results and labels Research and Closed roles', async () => {
  const records = [
    {...jobs[0], company:'Northbank Research', shortlisted:false},
    {...jobs[1], company:'Northbank Closed', stage:'Rejected'},
    ...jobs.slice(2, 14).map(job => ({...job, company:'Northbank'}))
  ];
  const page = await pageFor(undefined, undefined, records, [], '#/research');
  try {
    await expect(page.locator('#research-results .job-row')).toHaveCount(1);
    await page.keyboard.press('/');
    const query = page.locator('#find-query');
    await query.fill('Northbank');
    await expect(page.locator('#find-results').getByRole('option')).toHaveCount(8);
    await expect(page.locator('#find-results').getByRole('option').first().locator('.chip')).toHaveText('Research');
    await expect(page.locator('#find-results').getByRole('option').nth(1).locator('.chip')).toHaveText('Rejected');
  } finally { await page.close(); }
});
