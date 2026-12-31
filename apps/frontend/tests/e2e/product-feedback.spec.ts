import { expect, test, type Page, type Route } from '@playwright/test';

async function settings(page: Page, enabled: boolean | undefined, submit?: (route: Route) => Promise<void>) {
  await page.addInitScript(() => {
    localStorage.setItem('elo.access-epoch', '1');
    sessionStorage.setItem('elo.session', JSON.stringify({ marker: 'synthetic-marker', epoch: '1' }));
  });
  await page.route('**/api/v1/**', route => {
    switch (new URL(route.request().url()).pathname) {
      case '/api/v1/profile/auth-config':
        return route.fulfill({ json: { mode: 'local_test', product_feedback_enabled: enabled, payments_enabled: false } });
      case '/api/v1/profile/school-categories': return route.fulfill({ json: [] });
      case '/api/v1/profile/auth/session': return route.fulfill({ json: {
        id: 'synthetic', name: 'Test', provider: 'local_test', email_verified: true, account_type: 'free',
        legal_acceptance_required: false,
      } });
      case '/api/v1/profile': return route.fulfill({ json: { version: 1, onboarding_complete: true, education: {} } });
      case '/api/v1/profile/product-feedback':
        if (!submit) throw new Error('Unexpected feedback request');
        return submit(route);
      default: return route.fulfill({ status: 404, json: { detail: 'Not available' } });
    }
  });
  await page.goto('/settings/general');
  await expect(page.getByRole('button', { name: 'Give me a tour' })).toBeVisible();
}

test('requires an explicit server capability even in local test mode', async ({ page }) => {
  await settings(page, undefined);
  await expect(page.getByText('Send product feedback')).toHaveCount(0);
});

test('a mutation conflict keeps the draft and gives recovery guidance without echoing a response', async ({ page }) => {
  const ids: string[] = [];
  await settings(page, true, async route => {
    ids.push(route.request().postDataJSON().mutation_id);
    if (ids.length === 1) return route.fulfill({ status: 409, json: { detail: 'Untrusted server prose' } });
    return route.fulfill({ json: { receipt_id: 'f8059238-7f7b-4fcf-b65b-ae7617d97f02', status: 'received' } });
  });
  const panel = page.getByRole('region', { name: 'Send product feedback' });
  const text = panel.getByLabel('What happened?');
  await text.fill('Synthetic conflict');
  await panel.getByRole('button', { name: 'Send feedback' }).click();
  await expect(panel.getByRole('alert')).toContainText('Edit the report');
  await expect(panel).not.toContainText('Untrusted server prose');
  await expect(text).toHaveValue('Synthetic conflict');
  await panel.getByLabel('Product area').selectOption('settings');
  await panel.getByRole('button', { name: 'Send feedback' }).click();
  await expect(panel.getByRole('status')).toContainText('Feedback received');
  expect(new Set(ids).size).toBe(2);
});

test('submits through the tab marker and retries a lost response exactly once', async ({ page }) => {
  const seen: Record<string, string>[] = [];
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const receipt = 'acba8e42-d87f-4ec7-b0b8-fb1046956f24';
  await settings(page, true, async route => {
    const request = route.request();
    expect(request.method()).toBe('POST');
    expect(request.headers()['x-elo-browser']).toBe('1');
    expect(request.headers()['x-elo-session']).toBe('synthetic-marker');
    expect(request.headers().authorization).toBeUndefined();
    expect(new URL(request.url()).search).toBe('');
    seen.push(request.postDataJSON());
    if (seen.length === 1) {
      await pending;
      return route.fulfill({ status: 503, json: { detail: 'Never display synthetic private data' } });
    }
    return route.fulfill({ json: { receipt_id: receipt, status: 'received' } });
  });
  const panel = page.getByRole('region', { name: 'Send product feedback' });
  const prose = panel.getByLabel('What happened?');
  const send = panel.getByRole('button', { name: 'Send feedback' });
  await expect(send).toBeDisabled();
  await prose.fill('   ');
  await expect(send).toBeDisabled();
  await panel.getByLabel('Product area').selectOption('notifications');
  await panel.getByLabel('Type (optional)').selectOption('problem');
  await prose.fill('  通知 came back  ');
  await prose.press('Tab');
  await expect(send).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel.getByText('Sending feedback…')).toBeVisible();
  await expect(prose).toBeDisabled();
  await expect.poll(() => seen.length).toBe(1);
  release();
  await expect(panel.getByRole('alert')).toContainText('Retry');
  await expect(page.getByText('Never display synthetic private data')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Retry feedback' }).click();
  await expect(panel.getByRole('status')).toContainText(receipt);
  expect(seen).toHaveLength(2);
  expect(seen[1]).toEqual(seen[0]);
  expect(seen[0]).toEqual({ area: 'notifications', kind: 'problem', text: '通知 came back', mutation_id: expect.any(String) });
  await expect(prose).toHaveValue('');
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain('通知 came back');
});

test('phone layout counts Unicode characters and edits replace the mutation ID', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 780 });
  const ids: string[] = [];
  await settings(page, true, async route => {
    ids.push(route.request().postDataJSON().mutation_id);
    await route.fulfill({ status: 429, json: {} });
  });
  const panel = page.getByRole('region', { name: 'Send product feedback' });
  const text = panel.getByLabel('What happened?');
  const send = panel.getByRole('button', { name: 'Send feedback' });
  await text.fill('😀'.repeat(2001));
  await expect(send).toBeDisabled();
  await text.fill('😀'.repeat(2000));
  await expect(panel.getByText('2,000 / 2,000 characters')).toBeVisible();
  await send.click();
  await expect(panel.getByRole('alert')).toContainText('Wait');
  await text.fill('Edited report');
  await send.click();
  await expect(panel.getByRole('alert')).toBeVisible();
  expect(ids).toHaveLength(2);
  expect(ids[1]).not.toBe(ids[0]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
