import { expect, test } from '@playwright/test';

test('deletes the account from Settings, then thanks them and takes feedback', async ({ page }) => {
  let deleted = false;
  let feedback: unknown;
  await page.addInitScript(() => {
    if (location.hostname !== '127.0.0.1' || window.name === 'signed-in') return;
    window.name = 'signed-in';
    localStorage.setItem('elo.access-epoch', '1');
    sessionStorage.setItem('elo.session', JSON.stringify({ marker: 'synthetic-session', epoch: '1' }));
  });
  await page.route('**/api/v1/**', route => {
    const request = route.request();
    switch (new URL(request.url()).pathname) {
      case '/api/v1/profile/auth-config': return route.fulfill({ json: { mode: 'email' } });
      case '/api/v1/profile/school-categories': return route.fulfill({ json: [] });
      case '/api/v1/profile/auth/session': return route.fulfill({ json: {
        id: 'synthetic', name: 'Synthetic user', provider: 'email', email_verified: true, account_type: 'free' } });
      case '/api/v1/profile': return route.fulfill({ json: { version: 1, onboarding_complete: true, occupational_status: 'employed', education: {} } });
      case '/api/v1/profile/account':
        expect(request.method()).toBe('DELETE');
        expect(request.postDataJSON()).toEqual({ confirmation: 'DELETE' });
        deleted = true;
        return route.fulfill({ json: { feedback_token: 'synthetic-receipt' } });
      case '/api/v1/profile/account-feedback':
        feedback = request.postDataJSON();
        return route.fulfill({ json: { ok: true } });
      default: return route.fulfill({ status: 404, json: { detail: 'Not found' } });
    }
  });

  await page.goto('/settings/account');
  await page.getByRole('button', { name: 'Delete account' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Delete your account?' });
  await dialog.getByLabel(/to confirm/).fill('DELETE');
  await dialog.getByRole('button', { name: 'Delete forever' }).click();

  await expect(page).toHaveURL(/\/goodbye$/);
  expect(deleted).toBe(true);
  await expect(page.getByRole('img', { name: 'Pip holding a thank you sign' })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('elo.session'))).toBeNull();
  await page.getByRole('textbox').fill('Too many steps.');
  await page.getByRole('button', { name: 'Send feedback' }).click();
  await expect(page.getByText('Thanks for your feedback')).toBeVisible();
  expect(feedback).toEqual({ feedback_token: 'synthetic-receipt', feedback: 'Too many steps.' });
});
