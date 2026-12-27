import { chooseCv, expectActiveCv, openCvMenu, openCvUploadPanel } from '../fixtures/cv-ui';
import { test, expect, type Page } from '@playwright/test';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { createLocalAccount } from './account-helpers';
import { submitCvUpload } from './cv-upload';
import { grantPremium } from './plan-fixtures';

async function uploadCv(page: Page, files: Parameters<ReturnType<Page['getByLabel']>['setInputFiles']>[0]) {
 await expect(page.locator('.cv-workspace')).toHaveAttribute('aria-busy', 'false');
 await expect(page.locator('form[aria-busy="true"]')).toHaveCount(0);
 await page.getByLabel('CV document', { exact: true }).setInputFiles(files);
 expect((await submitCvUpload(page)).status()).toBe(202);
}

test('saved CVs keep the active CV and compose capability input through real services', async ({ page, browser }) => {
 test.setTimeout(210_000);
 page.setDefaultTimeout(15_000);
 const account = await createLocalAccount(page, 'Synthetic CV reviewer');
 const before = await (await account.get('/api/v1/profile')).json();
 const complete = await account.finish({ expected_version: before.version, occupational_status: 'employed', no_previous_education: true });
 expect(complete.ok()).toBeTruthy();
 await grantPremium(account);
 await page.goto('/cv');await openCvUploadPanel(page);

 const source = path.join(process.cwd(), 'tests/fixtures/synthetic-cv.docx');
 await uploadCv(page, source);
 let cvId = '';
 await expect.poll(async () => {
  const value = await (await account.get('/api/v1/cv')).json();
  cvId = value.cvs[0]?.id ?? '';
  return value.cvs[0]?.status;
 }, { timeout: 30_000 }).toBe('ready');
 const initialList = await (await account.get('/api/v1/cv')).json();
 expect(initialList.cvs.some((cv:{id:string})=>cv.id===cvId)).toBe(true);
 await openCvUploadPanel(page);
 await page.evaluate(() => window.dispatchEvent(new Event('focus')));
 await expectActiveCv(page, cvId);
 await expect.poll(async()=>(await (await account.get('/api/v1/cv')).json()).selection.cv_id).toBe(cvId);
 await page.screenshot({ path: test.info().outputPath('saved-cv-review.png'), fullPage: true });

 const current = await (await account.get(`/api/v1/cv/${cvId}`)).json();
 const project = current.items.find((item: { kind: string }) => item.kind === 'project');
 const selected = (await (await account.get('/api/v1/cv')).json()).selection;
 const manual = await (await account.get('/api/v1/profile/capabilities')).json();
 const snapshot = await account.get(`/api/v1/cv/${cvId}/capability-input?expected_version=${current.version}&expected_selection_version=${selected.version}&expected_declarations_version=${manual.version}`);
 expect(snapshot.ok()).toBeTruthy();
 const input = await snapshot.json();
 expect(input.cv_id).toBe(cvId);
 expect(input.declarations).toEqual([]);
 expect(input.items.find((item: { id: string }) => item.id === project.id).description).toBe(project.description);
 expect((await account.get(`/api/v1/cv/${cvId}/capability-input?expected_version=0&expected_selection_version=${selected.version}&expected_declarations_version=${manual.version}`)).status()).toBe(409);

 await uploadCv(page, { name: 'synthetic-cv.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: readFileSync(path.join(process.cwd(), 'tests/fixtures/synthetic-cv-failure.docx')) });
 await expect.poll(async () => {
  const value = await (await account.get('/api/v1/cv')).json();
  return value.cvs.find((item: { id: string }) => item.id !== cvId)?.status;
 }, { timeout: 90_000, intervals: [2_000] }).toBe('failed');
 const finalList = await (await account.get('/api/v1/cv')).json();
 expect(finalList.cvs).toHaveLength(2);
 expect(finalList.cvs.map((item: { file_name: string }) => item.file_name)).toEqual(['synthetic-cv.docx', 'synthetic-cv.docx']);
 expect(finalList.selection.cv_id).toBe(cvId);
 expect((await (await account.get(`/api/v1/cv/${cvId}/clarifications`)).json()).deferred).toBe(true);

 await openCvUploadPanel(page);
 await page.route(/\/api\/v1\/cv(?:\?.*)?$/, route => {
  const url = new URL(route.request().url()); url.searchParams.set('limit', '1');
  return route.continue({url:url.toString()});
 });
 const activeCvRead = page.waitForResponse(response =>
  response.request().method() === 'GET' && new URL(response.url()).pathname === `/api/v1/cv/${cvId}`);
 await page.reload();
 expect((await activeCvRead).status()).toBe(200);
 await openCvUploadPanel(page);
 await expect(page.getByLabel('Selected CV', {exact:true})).toHaveText('Active CV: synthetic-cv.docx');
 await expectActiveCv(page, cvId);
 const menu = await openCvMenu(page);
 await menu.getByRole('menuitem', {name:'Show more saved CVs',exact:true}).click();
 await expect(menu.getByRole('menuitem', {name:'Show more saved CVs',exact:true})).toHaveCount(0);
 await expect(menu.locator(`[data-cv-id="${cvId}"]`)).toHaveCount(1);
 await expect(menu.locator('li').filter({has: page.locator(`[data-cv-id="${cvId}"]`)}).getByRole('menuitem', {name:/^Make active/})).toHaveCount(0);
 await page.keyboard.press('Escape');
 await expect(menu).toBeHidden();
 await expectActiveCv(page, cvId);

 const otherContext = await browser.newContext({ baseURL: process.env.PROFILE_E2E_BASE_URL });
 try {
  const otherPage = await otherContext.newPage();
  const other = await createLocalAccount(otherPage, 'Synthetic isolated CV owner');
  const otherProfile = await (await other.get('/api/v1/profile')).json();
  expect((await other.finish({ expected_version: otherProfile.version, occupational_status: 'employed', no_previous_education: true })).ok()).toBeTruthy();
  expect((await other.get(`/api/v1/cv/${cvId}`)).status()).toBe(404);
  expect((await other.get(`/api/v1/cv/operations/${current.operation_id}`)).status()).toBe(404);
  expect((await (await other.get('/api/v1/cv')).json()).cvs).toEqual([]);
 } finally { await otherContext.close(); }
 expect((await page.request.get('/api/v1/cv')).status()).toBe(401);

 const conversationList = await (await account.get(`/api/v1/cv/conversations?cv_id=${cvId}`)).json();
 await chooseCv(page, cvId);
 await page.locator('.cv-pick-links').getByRole('button', {name:'Delete CV',exact:true}).click();
 await page.getByRole('alertdialog').getByRole('button', {name:'Delete CV',exact:true}).click();
 await expect(page.locator(`.cv-pick[data-shown-cv="${cvId}"]`)).toHaveCount(0);
 await expect(page.getByLabel('Selected CV', {exact:true})).toContainText('No active CV yet.');
 expect((await account.get(`/api/v1/cv/${cvId}`)).status()).toBe(404);
 for (const chat of conversationList.conversations) expect((await account.get(`/api/v1/cv/conversations/${chat.id}`)).status()).toBe(404);
 await page.reload();await openCvUploadPanel(page);
 await expect(page.locator(`.cv-pick[data-shown-cv="${cvId}"]`)).toHaveCount(0);
 await expect(page.getByLabel('CV document', {exact:true})).toBeEnabled();
});
