import { expect, test } from '@playwright/test';

const guides = [
 { path: '/careers/data-analyst-singapore', topic: /data analyst/i, task: 'Check the totals', source: 'discover.nyc.gov.sg' },
 { path: '/careers/software-engineer-singapore', topic: /software engineer/i, task: 'Catch the failure in a test', source: 'www.open.gov.sg' },
 { path: '/guides/cv-skills-gap-analysis', topic: /compare your CV/i, task: 'Rewrite one CV line', source: 'www.nus.edu.sg' },
 { path: '/guides/career-after-ns-singapore', topic: /after NS/i, task: 'Build a practice roster', source: 'www.mindef.gov.sg' },
 { path: '/guides/career-switch-singapore', topic: /career switch/i, task: 'Test the boundary', source: 'www.myskillsfuture.gov.sg' },
];

test('only the five published guide paths appear in the sitemap and under the right section', async ({ request }) => {
 const sitemap = await request.get('/sitemap.xml');
 const urls = [...(await sitemap.text()).matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]);
 expect(urls.sort()).toEqual(['/', '/terms', '/privacy', ...guides.map(guide => guide.path)]
  .map(path => 'https://elocareers.com' + path).sort());
 const home = await request.get('/');
 const html = await home.text();
 for (const { path } of guides) expect(html).toContain(`href="${path}"`);
 for (const path of ['/guides/data-analyst-singapore', '/careers/cv-skills-gap-analysis', '/guides/unpublished', '/careers/unknown']) {
  expect((await request.get(path)).status(), path).toBe(404);
 }
});

test.describe('guide readers without JavaScript', () => {
 test.use({ javaScriptEnabled: false });

 test('all guides serve the article, sources, canonical metadata and links in the original document', async ({ page }) => {
  const descriptions = new Set<string>();
  for (const { path, topic, task, source } of guides) {
   const response = await page.goto(path);
   expect(response?.status()).toBe(200);
   const nonce = response?.headers()['content-security-policy']?.match(/'nonce-([^']+)'/)?.[1];
   expect(nonce).toBeTruthy();
   const canonical = 'https://elocareers.com' + path;
   const article = page.getByRole('article');
   const heading = article.getByRole('heading', { level: 1 });
   await expect(heading).toHaveText(topic);
   const headline = await heading.innerText();
   await expect(page).toHaveTitle(headline + ' · elo');
   await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', canonical);
   await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', canonical);
   await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', 'article');
   await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(0);
   const description = await page.locator('meta[name="description"]').getAttribute('content');
   expect(description).toBeTruthy();
   descriptions.add(description!);
   const schema = page.locator('script[type="application/ld+json"]');
   expect(await schema.evaluate((script: HTMLScriptElement) => script.nonce)).toBe(nonce);
   expect(JSON.parse(await schema.innerText())).toMatchObject({
    '@type': 'Article', headline, description, mainEntityOfPage: canonical, inLanguage: 'en-SG',
   });
   await expect(article.locator(`a[href^="https://${source}/"]`).first()).toBeVisible();
   for (const label of ['Demonstrated', 'Partial', 'No evidence yet', task]) {
    await expect(article.getByText(label, { exact: true })).toBeVisible();
   }
   await expect(article.locator('.plan-week li')).toHaveCount(3);
   await expect(article.getByRole('link', { name: 'Create a free account' })).toHaveAttribute('href', '/register');
   await expect(page.getByRole('link', { name: 'Elo home' })).toHaveAttribute('href', '/');
   const related = await page.locator('#guides a').evaluateAll(links => links.map(link => link.getAttribute('href')));
   expect(related.sort()).toEqual(guides.map(guide => guide.path).filter(other => other !== path).sort());
  }
  expect(descriptions.size).toBe(guides.length);
 });
});

test('phone readers can follow links, check their work with the keyboard and open registration', async ({ page, baseURL }) => {
 const requests: string[] = [];
 const errors: string[] = [];
 page.on('pageerror', error => errors.push(error.message));
 page.on('response', response => {
  if (response.status() >= 400) errors.push(`${response.status()} ${new URL(response.url()).pathname}`);
 });
 page.on('request', request => {
  const url = new URL(request.url());
  if (url.origin !== baseURL || /^\/(api|analytics)\//.test(url.pathname)) requests.push(url.pathname);
 });
 await page.route('**/api/v1/profile/auth-config', route => route.fulfill({ json: { mode: 'email' } }));
 await page.route('**/api/v1/profile/school-categories', route => route.fulfill({ json: [] }));
 await page.route('**/api/v1/profile/auth/attempts', route => route.fulfill({ json: { nonce: 'synthetic' } }));
 await page.route('**/api/v1/profile/auth/attempts/cancel', route => route.fulfill({ json: {} }));
 await page.setViewportSize({ width: 320, height: 700 });
 await page.emulateMedia({ reducedMotion: 'reduce' });
 await page.goto('/');
 await expect(page.getByRole('link', { name: 'How it works' })).toBeVisible();
 await page.getByRole('link', { name: 'Guides', exact: true }).click();
 await expect(page.getByRole('heading', { name: 'Singapore career guides' })).toBeInViewport();
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 for (const { path, topic } of guides) {
  await page.locator('#guides').getByRole('link', { name: topic }).click();
  await expect(page).toHaveURL(path);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(topic);
  const summary = page.getByText('Check your answer', { exact: true });
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('details p').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), path).toBe(true);
 }
 expect(requests).toEqual([]);
 await page.getByRole('link', { name: 'See Priya’s plan' }).click();
 await expect(page.getByRole('heading', { name: 'Priya’s first week' })).toBeInViewport();
 const attempt = page.waitForRequest('**/api/v1/profile/auth/attempts');
 await page.getByRole('link', { name: 'Create a free account' }).click();
 expect((await attempt).postDataJSON().intent).toBe('register');
 await expect(page).toHaveURL('/register');
 await expect(page.getByLabel('Email address')).toBeVisible();
 expect(requests).toContain('/api/v1/profile/auth-config');
 await page.goBack();
 await expect(page).toHaveURL('/guides/career-switch-singapore#example');
 await expect(page.getByRole('heading', { level: 1 })).toHaveText(/career switch/i);
 await page.goForward();
 await expect(page.getByLabel('Email address')).toBeVisible();
 expect(errors).toEqual([]);
});

test('opening a guide leaves a returning reader’s session alone', async ({ page }) => {
 const requests: string[] = [];
 page.on('request', request => {
  const path = new URL(request.url()).pathname;
  if (path.startsWith('/api/') || path.startsWith('/analytics/')) requests.push(path);
 });
 const session = JSON.stringify({ marker: 'synthetic-session', epoch: '1' });
 await page.addInitScript(value => {
  localStorage.setItem('elo.access-epoch', '1');
  sessionStorage.setItem('elo.session', value);
 }, session);
 await page.goto('/careers/data-analyst-singapore');
 await page.keyboard.press('Tab');
 await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
 await page.keyboard.press('Enter');
 await expect(page.getByRole('main')).toBeFocused();
 await page.keyboard.press('Tab');
 await expect(page.getByRole('link', { name: 'See Mei’s plan' })).toBeFocused();
 await page.getByRole('link', { name: 'See Mei’s plan' }).click();
 await expect(page.getByRole('heading', { name: 'Mei’s first week' })).toBeInViewport();
 await page.getByRole('link', { name: 'More guides' }).click();
 await expect(page.getByRole('heading', { name: 'More career guides' })).toBeInViewport();
 expect(await page.evaluate(() => sessionStorage.getItem('elo.session'))).toBe(session);
 expect(requests).toEqual([]);
});
