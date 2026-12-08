import test from 'node:test';
import { expect } from '@playwright/test';
import { jobs, loaded, navigate, pageFor } from './browser-harness.mjs';

test('screened rows show fit and evidence, while missing screening gets no chip', async () => {
  const job = {...jobs[0],shortlisted:false,role:'Backend Engineer',nextAction:''};
  const page = await pageFor(undefined, undefined, [
    {...job,id:'strong',company:'Strong Co',location:'Pune',experience:'0-100 years',skills:'Go, Terraform',requirements:'Kafka',channel:'Hirist'},
    {...job,id:'no',company:'No Co',location:'Pune; mode unknown',experience:'8+ years',skills:'Terraform',channel:'Naukri'},
    {...job,id:'unscreened',company:'No screening',location:'',experience:'',role:'Research record'}
  ], [], '#/research');
  try {
    const strong = page.locator('[data-id="strong"]');
    const no = page.locator('[data-id="no"]');
    await expect(strong.locator('.chip')).toHaveText('Strong 3/3');
    await expect(strong.locator('.job-facts')).toContainText('Pune · 0-100 years · Hirist');
    await expect(no.locator('.chip')).toHaveText('No');
    await expect(no.locator('.fact-fail')).toContainText(/8/);
    await expect(no.locator('.job-facts')).toHaveText(/^Needs .+ · Pune · 8/);
    await expect(page.locator('#screen-summary')).toBeFocused();
    const fit = page.locator('#research-fit');
    await expect(fit.locator('option')).toHaveText(['Any', 'Strong', 'Fair or better']);
    await fit.selectOption('fair+');
    await expect(strong).toBeVisible();
    await expect(no).toHaveCount(0);
    await expect(page.locator('#research-sort option')).toHaveText(['Best fit', 'Newest']);
    await expect(page.locator('[data-id="unscreened"] .chip')).toHaveCount(0);
    await expect(page.locator('#research')).not.toContainText(/No skills listed|Not sent|No reason|unknown|—/i);
  } finally { await page.close(); }
});

test('the selected Research queue explains its rows and empty states', async () => {
  const reference = {...jobs[0], role:'Backend Engineer'};
  const base = {...jobs[1], shortlisted:false};
  const records = [
    reference,
    {...base, id:'excluded', queue:'Excluded', exclusionReason:'Outside the target location'},
    {...base, id:'duplicate', queue:'Possible duplicate', sourceNotes:`Possible duplicate of ${reference.id} (company 0.98, title 0.98).`}
  ];
  const page = await pageFor(undefined, undefined, records, [], '#/research');
  try {
    const show = page.locator('#research-show');
    const summary = page.locator('#screen-summary');
    await expect(page.locator('#research-results')).toContainText('Inbox clear.');
    await show.selectOption('excluded');
    await expect(summary).toHaveText('1 excluded.');
    await expect(page.locator('[data-id="excluded"] .job-facts')).toContainText('Outside the target location');
    await show.selectOption('duplicate');
    await expect(summary).toHaveText('1 possible duplicate.');
    await expect(page.locator('[data-id="duplicate"] .job-facts')).toContainText(`Possible duplicate of ${reference.company}, Backend Engineer`);
    await show.selectOption('dismissed');
    await expect(summary).toHaveText('0 dismissed.');
    await expect(page.locator('#research-results')).toContainText('Nothing dismissed.');
    await expect(page.getByRole('button', {name:'Clear filters'})).toHaveCount(0);
    await page.locator('#research-query').fill('unmatched query');
    await expect(page.locator('#research-results')).toContainText('No roles match.');
    await expect(page.getByRole('button', {name:'Clear filters'})).toBeVisible();
  } finally { await page.close(); }
});

test('the exclusion reason arrives when Research loads after a direct role link', async () => {
  const record = {...jobs[0], queue:'Excluded', shortlisted:false, exclusionReason:'Outside the target level'};
  const detail = {...record};
  delete detail.exclusionReason;
  const page = await pageFor(undefined, route => route.fulfill({json:{job:detail, events:[]}}), [record], [], '#/board?role=fixture-0');
  try {
    await expect(page.locator('#role-title')).toHaveText(record.role);
    await loaded(page);
    await page.getByRole('button', {name:'Close', exact:true}).click();
    await navigate(page, 'research');
    await page.locator('#research-show').selectOption('excluded');
    await expect(page.locator('.job-facts')).toContainText(record.exclusionReason);
  } finally { await page.close(); }
});
