import { expect, test, type Page } from '@playwright/test';
import type { Application, ApplicationDraft, TestDelivery } from '../../src/lib/api/jobs';
import { featureFlags } from '../../src/lib/feature-flags';
import { delivered, example, form, listing, review, saved } from '../fixtures/jobs';

async function workspace(page: Page, outcome: TestDelivery['state'] = 'received') {
  const mode = process.env.NEXT_PUBLIC_ELO_PRODUCTION === '1' ? 'email' : 'local_test';
  const errors: string[] = [];
  const calls: string[] = [];
  const drafts: ApplicationDraft[] = [];
  const submissions: unknown[] = [];
  let items: Application[] = [];
  let hasSample = false;
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('elo.access-epoch', '1');
    sessionStorage.setItem('elo.session', JSON.stringify({ marker: 'synthetic-token', epoch: '1' }));
  });
  await page.context().route('https://jobs.example.test/**', route =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Sample employer</h1>' }));
  await page.route('**/api/v1/**', route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace('/api/v1/', '');
    const method = request.method();
    const reply = (json: unknown) => route.fulfill({ json });
    if (path === 'profile/auth/session') return reply({
      id: 'local-test', name: 'Alex Tan', email: 'alex@example.test', provider: mode, email_verified: true, account_type: 'free', onboarding_complete: true
    });
    if (path === 'profile/auth-config') return reply({ mode });
    if (path === 'profile/school-categories') return reply([{ id: 'university', label: 'University' }]);
    if (path === 'profile') return reply({ version: 1, onboarding_complete: true, education: {} });
    if (path.startsWith('notifications')) return reply({ items: [], unread_count: 0 });
    if (path === 'career/goals/current') return reply({ goal: null, selection_version: 0, dependent_results_need_review: false });
    if (path === 'cv/dev/sample' && method === 'POST') {
      hasSample = true;
      return reply({ cv_id: form.cvs[0].id });
    }
    if (!path.startsWith('jobs/')) return route.fulfill({ status: 503, json: { detail: 'Service unavailable' } });
    calls.push(method + ' ' + path + url.search);
    expect(request.headers()['x-elo-session']).toBe('synthetic-token');
    if (path === 'jobs/filters') return reply({ job_types: [{ value: 'full_time', count: 1 }], industries: [], companies: [], workplaces: [] });
    if (path === 'jobs/search') return reply({ items: [listing], total: 1, next_cursor: null });
    if (path === 'jobs/external-searches') return reply({ items: [{ name: 'LinkedIn', url: 'https://jobs.example.test/find' }] });
    if (path === 'jobs/postings/' + listing.id) return reply(listing);
    if (path === 'jobs/applications' && method === 'GET') return reply({ items });
    if (path === 'jobs/applications' && method === 'POST') {
      const data = request.postDataJSON();
      items = [saved(data.posting_id === example.id ? example : listing)];
      return reply(items[0]);
    }
    if (path === 'jobs/applications/link' && method === 'POST') {
      const data = request.postDataJSON();
      items = [{ ...saved(), source: 'link', snapshot: { ...saved().snapshot, ...data, listing_url: data.url, apply_url: data.url } }];
      return reply(items[0]);
    }
    if (path === 'jobs/applications/' + items[0]?.id && method === 'PATCH') {
      const item = items[0];
      const { expected_version, ...change } = request.postDataJSON();
      expect(expected_version).toBe(item.version);
      const history = change.status === item.status ? item.history : [...item.history, { status: change.status, at: '2026-12-30T08:00:00Z' }];
      items = [{ ...item, ...change, version: item.version + 1, history }];
      return reply(items[0]);
    }
    if (path === 'jobs/pilot/postings') return reply([example]);
    const pilot = 'jobs/pilot/postings/' + example.id;
    if (path === pilot + '/form') return reply({ ...form, cvs: hasSample ? form.cvs : [] });
    if (path === pilot + '/review' && method === 'POST') {
      const draft = request.postDataJSON();
      drafts.push(draft);
      return reply(review(draft));
    }
    if (path === pilot + '/submit' && method === 'POST') {
      submissions.push(request.postDataJSON());
      items = [delivered(outcome)];
      return reply(items[0]);
    }
    errors.push('Unexpected Jobs request ' + path);
    return route.fulfill({ status: 404, json: { detail: 'Unknown fixture request' } });
  });
  await page.goto('/jobs');
  return { calls, drafts, submissions, errors };
}

async function fitsScreen(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
}

if (featureFlags.jobs) {
  test('narrow screens fit the help text and closing a test application restores keyboard focus', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await workspace(page);
    const pip = page.getByRole('button', { name: 'Open Pip' });
    const submit = page.getByRole('button', { name: 'Find jobs', exact: true });
    await expect(pip).toHaveCount(1);
    await expect(submit).toBeVisible();
    expect((await pip.boundingBox())!.y).toBeLessThan((await submit.boundingBox())!.y);
    const barTitle = page.locator('.workspace-topbar > strong');
    await expect(barTitle).toHaveText('Jobs');
    expect(await barTitle.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await submit.click({ trial: true });
    await pip.click();
    await page.getByRole('button', { name: 'Close chat with Pip' }).click();
    await expect(pip).toBeFocused();
    const help = page.getByRole('button', { name: 'About Search Jobs' });
    await help.focus();
    await expect(page.getByRole('tooltip')).toBeVisible();
    await fitsScreen(page);
    await page.getByRole('button', { name: 'Show test jobs' }).click();
    const apply = page.getByRole('button', { name: 'Apply with elo' });
    for (const escape of [true, false]) {
      await apply.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog')).toBeVisible();
      if (escape) await page.keyboard.press('Escape');
      else await page.getByRole('button', { name: 'Close application' }).click();
      await expect(apply).toBeFocused();
    }
  });

  for (const applied of [true, false]) {
    test(applied ? 'Pip opens the existing tracker from Jobs when all tracked roles are already applied for'
      : 'Back returns to the saved role after following Pip to the Jobs tracker and leaving for Roadmap', async ({ page }) => {
      const { errors } = await workspace(page);
      const at = '2030-01-09T09:15:00Z';
      const destination = { kind: 'page', target: 'jobs', href: '/jobs#saved-jobs', label: 'Search Jobs' };
      await page.route('**/api/v1/career/pip/route', route => route.fulfill({ json: {
        chat: { id: 'tracker', kind: 'helper', title: 'Track jobs', href: null, created_at: at, updated_at: at },
        reply: 'Check the next step for your applications.', actions: [], destination: null,
        offer: { text: 'Open saved jobs?', action: { destination, handoff: null, label: 'Search Jobs' } },
      } }));
      await page.route('**/api/v1/jobs/applications', route => route.fulfill({ json: {
        items: [applied ? { ...saved(), status: 'applied', applied_at: '2026-12-20' } : saved()],
      } }));
      await page.reload();
      await expect(page.getByText('1 tracked')).toBeVisible();
      await page.getByRole('button', { name: 'Open Pip' }).click();
      const message = page.getByRole('textbox', { name: 'Tell Pip what you need' });
      await message.fill('What should I do next?');
      await message.press('Enter');
      await page.getByRole('button', { name: 'Yes', exact: true }).click();
      if (applied) {
        await expect(page).toHaveURL(/\/jobs#applications$/);
        await expect(page.getByRole('tab', { name: 'Applications' })).toHaveAttribute('aria-selected', 'true');
        await expect(page.getByRole('combobox', { name: 'Status' })).toHaveValue('applied');
      } else {
        const savedTab = page.getByRole('tab', { name: 'Saved' });
        await expect(savedTab).toHaveAttribute('aria-selected', 'true');
        await expect(page).toHaveURL(/\/jobs#saved-jobs$/);
        await page.getByRole('button', { name: 'Close chat with Pip' }).click();
        await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Roadmap' }).click();
        await expect(page).toHaveURL(/\/roadmap$/);
        await expect(savedTab).toHaveCount(0);
        await page.goBack();
        await expect(page).toHaveURL(/\/jobs#saved-jobs$/);
        await expect(savedTab).toHaveAttribute('aria-selected', 'true');
        await expect(page.getByRole('listitem').filter({ hasText: listing.title })).toBeVisible();
      }
      expect(errors).toEqual([]);
    });
  }

  test('search, prepare and track a real listing without direct submission', async ({ page }, testInfo) => {
    const { calls, errors } = await workspace(page);
    const year = new Date().getFullYear() + 1;
    await expect(page.getByText('0 tracked')).toBeVisible();
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await page.getByRole('checkbox', { name: /Full-time/ }).check();
    await page.getByLabel('Sort results').selectOption('newest');
    await page.getByLabel('Job title or keywords').fill('Payments');
    await page.getByRole('button', { name: 'Find jobs', exact: true }).click();
    await expect(page.getByRole('heading', { name: listing.title })).toBeVisible();
    expect(calls).toContain('GET jobs/search?q=Payments&sort=newest&job_type=full_time');
    await expect(page.getByRole('link', { name: /Apply on employer site/ })).toHaveAttribute('href', listing.apply_url);
    await expect(page.getByRole('button', { name: 'Apply with elo' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Job details' }).click();
    await expect(page.getByText(listing.excerpt)).toBeVisible();
    await expect(page.getByText('SQL', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Save job', exact: true }).click();
    await expect(page.getByText('1 tracked')).toBeVisible();
    await page.getByRole('tab', { name: 'Find jobs' }).press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Saved' })).toBeFocused();
    await page.getByText('Prepare application', { exact: true }).click();
    await page.getByLabel('Deadline', { exact: true }).fill(year + '-04-10');
    await page.getByRole('textbox', { name: 'Notes', exact: true }).fill('Add a payments example.');
    await page.getByRole('button', { name: 'Save details' }).click();
    await expect(page.getByText('Next deadline')).toBeVisible();
    await fitsScreen(page);
    await page.screenshot({ path: testInfo.outputPath('jobs-shortlist.png'), fullPage: true });
    const status = page.getByRole('combobox', { name: 'Status', exact: true });
    await status.selectOption('applied');
    await expect(page.getByText('Your shortlist is empty')).toBeVisible();
    await page.getByRole('tab', { name: 'Applications' }).click();
    await expect(page.getByText('Self-reported')).toBeVisible();
    await status.selectOption('interviewing');
    await expect(status).toHaveValue('interviewing');
    await page.getByText('Dates and notes', { exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Notes', exact: true })).toHaveValue('Add a payments example.');
    await page.getByLabel('Follow-up date').fill(year + '-04-15');
    await page.getByRole('button', { name: 'Save details' }).click();
    await expect(page.getByText('Next follow-up')).toBeVisible();
    await page.getByText('Status history', { exact: true }).click();
    await expect(page.locator('.jobs-history li')).toHaveCount(3);
    await page.setViewportSize({ width: 375, height: 812 });
    await fitsScreen(page);
    await page.screenshot({ path: testInfo.outputPath('jobs-tracker-phone.png'), fullPage: true });
    await status.selectOption('withdrawn');
    await expect(page.getByText('Past reminder')).toBeVisible();
    await expect(page.getByText('Next follow-up')).toHaveCount(0);
    await page.getByRole('tab', { name: 'Find jobs' }).click();
    await expect(page.getByLabel('Job title or keywords')).toHaveValue('Payments');
    expect(calls.filter(call => call.includes('/search?'))).toHaveLength(1);
    expect(calls.some(call => call.includes('/pilot/'))).toBe(false);
    expect(errors).toEqual([]);
  });

  test('manual employer link waits for a self-report and updates the same saved job', async ({ page }) => {
    const { calls, errors } = await workspace(page);
    await page.getByRole('tab', { name: 'Saved' }).click();
    await page.getByRole('button', { name: 'Save a job from a link' }).click();
    await page.getByLabel('Job link').fill('https://jobs.example.test/writer');
    await page.getByLabel('Job title', { exact: true }).fill('Sample writer');
    await page.getByLabel('Employer', { exact: true }).fill('Sample Press');
    await page.getByRole('button', { name: 'Save job', exact: true }).click();
    const [employer] = await Promise.all([
      page.waitForEvent('popup'), page.getByRole('link', { name: /Apply on employer site/ }).click()
    ]);
    await expect(employer.getByRole('heading', { name: 'Sample employer' })).toBeVisible();
    expect(calls.some(call => call.startsWith('PATCH'))).toBe(false);
    await employer.close();
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const check = page.getByRole('region', { name: 'Application check' });
    await expect(check).toContainText('Did you apply to Sample writer at Sample Press?');
    await check.getByRole('button', { name: 'Yes, I applied' }).click();
    await expect(check).toHaveCount(0);
    await page.getByRole('tab', { name: 'Applications' }).click();
    await expect(page.getByText('Self-reported')).toBeVisible();
    expect(calls.filter(call => call.startsWith('PATCH'))).toHaveLength(1);
    expect(calls.filter(call => call.startsWith('POST'))).toEqual(['POST jobs/applications/link']);
    expect(errors).toEqual([]);
  });

  for (const outcome of ['received', 'failed', 'uncertain'] as const) {
    test('Free account reviews the local sample before one test submission with outcome ' + outcome, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: outcome === 'failed' ? 1280 : 375, height: 812 });
      const { calls, errors, drafts, submissions } = await workspace(page, outcome);
      await page.getByRole('button', { name: 'Show test jobs' }).click();
      await page.getByRole('button', { name: 'Apply with elo' }).click();
      const dialog = page.getByRole('dialog', { name: /Apply with elo|Review your application|Test application/ });
      await expect(dialog.getByText(/monthly CV upload/)).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Review application' })).toBeDisabled();
      await dialog.getByRole('button', { name: 'Load sample CV' }).click();
      await dialog.getByLabel('Saved CV').selectOption(form.cvs[0].id);
      await expect(dialog.getByLabel('First name')).toHaveValue('Alex');
      await expect(dialog.getByLabel(/authorised to work/)).toHaveValue('');
      await expect(dialog.getByLabel(/visa sponsorship/)).toHaveValue('');
      await expect(dialog.getByLabel(/I consent/)).not.toBeChecked();
      await dialog.getByLabel(/authorised to work/).selectOption('1');
      await dialog.getByLabel(/visa sponsorship/).selectOption('0');
      await dialog.getByLabel(/like to learn/).fill('Build reports with SQL.');
      await dialog.getByLabel(/I consent/).check();
      await dialog.getByLabel(/only synthetic/).check();
      await dialog.getByRole('button', { name: 'Review application' }).click();
      await expect(dialog.getByRole('heading', { name: 'Review your application' })).toBeFocused();
      await expect(dialog.getByText(example.company + ' / ' + example.location)).toBeVisible();
      await expect(dialog.getByText(/Sent as CV.docx/)).toBeVisible();
      await expect(dialog.getByText('Build reports with SQL.')).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Submit test application' })).toBeDisabled();
      expect(submissions).toHaveLength(0);
      expect(await dialog.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
      if (outcome === 'received') await page.screenshot({ path: testInfo.outputPath('jobs-review-phone.png') });
      await dialog.getByLabel(/I confirm/).check();
      await dialog.getByRole('button', { name: 'Submit test application' }).click();
      if (outcome === 'received') {
        await expect(dialog.getByText('Test application received')).toBeVisible();
        await dialog.getByRole('button', { name: 'View applications' }).click();
        await expect(page.getByText('test-' + '1'.repeat(32))).toBeVisible();
        await page.reload();
        await expect(page.getByText('test-' + '1'.repeat(32))).toBeVisible();
        await expect(page.getByRole('tab', { name: 'Applications' })).toHaveAttribute('aria-selected', 'true');
      } else {
        await expect(dialog.getByText(outcome === 'failed' ? /test employer declined/ : /Delivery is uncertain/)).toBeVisible();
        await dialog.getByRole('button', { name: 'View saved jobs' }).click();
        await expect(page.getByRole('tab', { name: 'Saved' })).toHaveAttribute('aria-selected', 'true');
        await expect(page.getByRole('button', { name: 'Apply with elo' })).toHaveCount(outcome === 'failed' ? 1 : 0);
        await expect(page.getByText(/Test receipt/)).toHaveCount(0);
      }
      await fitsScreen(page);
      expect(drafts).toHaveLength(1);
      expect(drafts[0].answers).toMatchObject({ question_1: '1', question_2: '0', question_3: 'Build reports with SQL.', question_4: '1' });
      expect(submissions).toEqual([{ review_id: review(drafts[0]).review_id, draft: drafts[0], confirmed: true }]);
      expect(calls.some(call => /jobs\/(filters|search|external-searches)/.test(call))).toBe(false);
      expect(errors).toEqual([]);
    });
  }
} else {
  test('Jobs stays hidden and makes no requests when the flag is off', async ({ page }) => {
    const { calls } = await workspace(page);
    await expect(page.getByRole('heading', { name: '404' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Search Jobs' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Search Jobs' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Show test jobs' })).toHaveCount(0);
    expect(calls).toEqual([]);
  });
}
