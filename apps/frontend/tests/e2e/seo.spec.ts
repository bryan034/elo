import { expect, test } from '@playwright/test';

test('robots.txt and sitemap.xml are publicly accessible without auth cache blocks', async ({ request }) => {
 const robots = await request.get('/robots.txt');
 expect(robots.status()).toBe(200);
 expect(robots.headers()['content-type']).toContain('text/plain');
 expect(robots.headers()['cache-control'] || '').not.toContain('no-store');
 const robotsBody = await robots.text();
 expect(robotsBody).toContain('Allow: /');
 expect(robotsBody).not.toContain('Disallow: /dashboard');
 expect(robotsBody).toContain('Disallow: /api/');
 expect(robotsBody).toContain('Disallow: /admin/');
 expect(robotsBody).not.toContain('Disallow: /onboarding');
 expect(robotsBody).not.toContain('Disallow: /career');
 expect(robotsBody).toContain('Sitemap: https://elocareers.com/sitemap.xml');

 const sitemap = await request.get('/sitemap.xml');
 expect(sitemap.status()).toBe(200);
 expect(sitemap.headers()['content-type']).toContain('xml');
 expect(sitemap.headers()['cache-control'] || '').not.toContain('no-store');
 const sitemapBody = await sitemap.text();
 expect(sitemapBody).toContain('<loc>https://elocareers.com/</loc>');
 expect(sitemapBody).toContain('<loc>https://elocareers.com/terms</loc>');
 expect(sitemapBody).toContain('<loc>https://elocareers.com/privacy</loc>');

 const ogImage = await request.get('/brand/elo-og.png');
 expect(ogImage.status()).toBe(200);
 expect(ogImage.headers()['content-type']).toContain('image/png');
});

test('public pages emit SEO metadata, canonicals, OpenGraph tags, JSON-LD, and crawlable SSR links', async ({ request }) => {
 const home = await request.get('/');
 expect(home.status()).toBe(200);
 const nonce = home.headers()['content-security-policy']?.match(/'nonce-([^']+)'/)?.[1];
 expect(nonce).toBeTruthy();
 const html = await home.text();
 expect(html).toContain('Career Planning &amp; Skills Gap Analysis in Singapore');
 expect(html).toContain('rel="canonical" href="https://elocareers.com"');
 expect(html).toContain('property="og:locale" content="en_SG"');
 expect(html).toContain('property="og:image" content="https://elocareers.com/brand/elo-og.png"');
 expect(html).toContain('name="twitter:card" content="summary_large_image"');
 expect(html).toContain(`type="application/ld+json" nonce="${nonce}"`);
 expect(html).toContain('"@type":"WebApplication"');
 expect(html).toContain('"@type":"FAQPage"');
 expect(html).toContain('<h1>What should I learn for my next job?</h1>');
 expect(html).toContain('Match each sale to a customer');
 expect(html).toContain('href="/register"');
 expect(html).toContain('href="/login"');
 expect(html).toContain('href="/terms"');
 expect(html).toContain('href="/privacy"');
 expect(html).not.toContain('Checking account access');

 for (const [path, title] of [
  ['/terms', 'Terms of Service · elo'],
  ['/privacy', 'Privacy Policy · elo'],
  ['/login', 'Sign in · elo'],
  ['/register', 'Create account · elo'],
 ]) {
  const response = await request.get(path);
  expect(response.status()).toBe(200);
  const body = await response.text();
  expect(body).toContain(`property="og:url" content="https://elocareers.com${path}"`);
  expect(body).toContain(`property="og:title" content="${title}"`);
  expect(body).toContain(`<title>${title}</title>`);
  expect(body).toContain(`rel="canonical" href="https://elocareers.com${path}"`);
 }
});

test('visitors can explore the plan and FAQ without account requests or analytics', async ({ page }) => {
 const requests: string[] = [];
 const errors: Error[] = [];
 page.on('pageerror', error => errors.push(error));
 page.on('request', request => {
  const path = new URL(request.url()).pathname;
  if (path.startsWith('/api/') || path.startsWith('/analytics/')) requests.push(path);
 });
 await page.goto('/');
 await page.getByRole('link', { name: 'Example plan' }).click();
 await expect(page.getByRole('heading', { name: 'A first week in data analysis' })).toBeInViewport();
 await page.getByRole('link', { name: 'FAQ' }).click();
 const question = page.getByText('Do I need a CV?', { exact: true });
 await question.focus();
 await page.keyboard.press('Enter');
 await expect(page.getByText(/No. You can describe your skills/)).toBeVisible();
 await page.getByRole('link', { name: 'Back to top' }).click();
 await expect(page.getByRole('link', { name: 'Create account' })).toBeInViewport();
 expect(requests).toEqual([]);
 expect(errors).toEqual([]);
});

test.describe('returning visitors', () => {
 test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
   localStorage.setItem('elo.access-epoch', '1');
   localStorage.setItem('elo.start-page', '/calendar');
   sessionStorage.setItem('elo.session', JSON.stringify({ marker: 'synthetic-session', epoch: '1' }));
  });
 });

 test('keeps recovery controls if a profile retry loses the account configuration', async ({ page }) => {
  let configReads = 0;
  await page.route('**/api/**', route => {
   const path = new URL(route.request().url()).pathname;
   if (path.endsWith('/auth-config') && ++configReads === 1) return route.fulfill({ json: { mode: 'email' } });
   if (path.endsWith('/school-categories')) return route.fulfill({ json: [] });
   if (path.endsWith('/auth/session')) return route.fulfill({ json: { id: 'synthetic', name: 'Synthetic', provider: 'email' } });
   return route.fulfill({ status: 503, json: { detail: 'Unavailable' } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Retry profile' }).click();
  await expect(page.getByRole('button', { name: 'Retry connection' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
 });

 for (const [complete, target] of [[true, '/calendar'], [false, '/onboarding']] as const) {
  test(`home restores a returning user to ${target}`, async ({ page }) => {
   await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth-config')) return route.fulfill({ json: { mode: 'email' } });
    if (path.endsWith('/school-categories')) return route.fulfill({ json: [] });
    if (path.endsWith('/auth/session')) return route.fulfill({ json: { id: 'synthetic', name: 'Synthetic', provider: 'email' } });
    if (path === '/api/v1/profile') return route.fulfill({ json: { version: 1, onboarding_complete: complete, education: {} } });
    return route.fulfill({ status: 503, json: {} });
   });
   await page.goto('/');
   await expect(page).toHaveURL(target);
  });
 }
});

test('private workspace, setup, and auth utility routes declare noindex', async ({ request }) => {
 for (const path of ['/forgot-password', '/goodbye', '/onboarding', '/dashboard']) {
  const response = await request.get(path);
  expect(response.status()).toBe(200);
  const body = await response.text();
  expect(body).toMatch(/<meta name="robots" content="noindex,\s*nofollow"/);
 }
});

test('homepage renders legal footer cleanly on mobile and keeps CSP script nonces intact', async ({ page }) => {
 await page.route('**/api/v1/profile**', route => route.fulfill({ json: route.request().url().endsWith('/auth-config') ? { mode: 'email' } : [] }));
 await page.setViewportSize({ width: 390, height: 844 });
 const response = await page.goto('/');
 const nonce = response!.headers()['content-security-policy']?.match(/'nonce-([^']+)'/)?.[1];
 expect(nonce).toBeTruthy();
 await expect(page.getByRole('link', { name: 'Create account', exact: true })).toBeVisible();
 await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
 await expect(page.getByRole('link', { name: 'Terms of Service', exact: true })).toBeVisible();
 await expect(page.getByRole('link', { name: 'Privacy Policy', exact: true })).toBeVisible();
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 const nonces = await page.locator('script').evaluateAll(nodes => nodes.map(node => (node as HTMLScriptElement).nonce));
 expect(nonces.length).toBeGreaterThan(0);
 expect(nonces.every(value => value === nonce)).toBe(true);
});
