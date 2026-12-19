import { expect, test, type Page } from '@playwright/test';
import type { ChatBooking, ChatSlot, Expert, ExpertApplication, SocialsWorkspace } from '../../src/lib/api/socials';
import { workspace } from '../fixtures/roadmap-workspace';

const network = { operator: false, goal_role: null, goal_company: null, members: [], saved_members: [], connected_members: [], goal_available: false, recommendations: [], saved_expert_ids: [], connections: [], incoming: [] };
const ownProfile = { id: 'member_owner', name: 'Synthetic Member', headline: '', photo: null, experiences: [], discoverable: false, version: 0 };
const expert: Expert = { bio: '', accepting: true, id: 'analyst', name: 'Synthetic Analyst', role: 'Data Analyst', field: 'Data', organisation: 'Synthetic Studio', linkedin_url: null, open_slots: 1, skills: [], verified: false, years_experience: null };
const slot: ChatSlot = { id: 'd06ecfbd-0405-4445-b6f9-8c6d0dd7b3d4', version: 1, starts_at: '2030-01-08T11:00:00Z', durations: [30, 60] };
const request: ChatBooking = {
 id: '08f07748-08a4-4e0b-8492-17536d96d9e5', version: 2, expert_id: expert.id, expert_name: expert.name,
 starts_at: slot.starts_at, duration_minutes: 30, status: 'requested', question: 'What do you work on each week?',
 meeting_url: null, prep_done: false, notes: '', member_name: 'Synthetic Member',
};

async function signIn(page: Page, plan?: 'free' | 'premium') {
 await page.addInitScript(() => {
  localStorage.setItem('elo.access-epoch', '1');
  sessionStorage.setItem('elo.session', JSON.stringify({ marker: 'synthetic-token', epoch: '1' }));
 });
 await page.route('**/api/v1/profile/**', route => {
  const path = new URL(route.request().url()).pathname;
  if (path.endsWith('/auth/session')) return route.fulfill({ json: { id: 'synthetic', name: 'Synthetic Member', provider: 'local_test', account_type: plan } });
  return route.fulfill({ json: { mode: 'local_test' } });
 });
 await page.route('**/api/v1/profile', route => route.fulfill({ json: { version: 1, onboarding_complete: true, education: {} } }));
 await page.route('**/api/v1/socials/profile', route => route.fulfill({ json: ownProfile }));
 await page.route('**/api/v1/socials/conversations', route => route.fulfill({ json: [] }));
 await page.route('**/api/v1/socials/expert/listing', route => route.fulfill({ json: {
  expert: { ...expert, verified: true, years_experience: 5 }, active: true, version: 0, weekly: null, skills,
 } }));
 await page.route('**/api/v1/jobs/applications', route => route.fulfill({ json: { items: [] } }));
}

const skills = [
 { id: 'language.sql', name: 'SQL' }, { id: 'language.python', name: 'Python' },
 { id: 'tool.power_bi', name: 'Power BI' }, { id: 'tool.tableau', name: 'Tableau' }, { id: 'language.java', name: 'Java' },
];

test('the Free network page opens the existing plan comparison and keeps the directory private', async ({ page }) => {
 await signIn(page);
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: {
  ...network, access: 'locked', experts: [], bookings: [], recommendation: null, expert_inbox: false, expert_application_status: 'none',
 } }));
 await page.goto('/chats-socials');
 await expect(page.getByRole('link', { name: 'Network', exact: true })).toHaveAttribute('aria-current', 'page');
 await expect(page.getByRole('heading', { name: 'Network' })).toBeVisible();
 await expect(page.getByRole('searchbox', { name: 'Search experts' })).toHaveCount(0);
 await expect(page.getByRole('heading', { name: 'All experts' })).toHaveCount(0);
 const upgrade = page.getByRole('button', { name: 'Upgrade to Premium' });
 await upgrade.click();
 const popup = page.getByRole('dialog');
 await expect(popup.getByText('Expert networking is Premium')).toBeVisible();
 await expect(popup.getByRole('button', { name: 'Upgrade to Premium' })).toBeEnabled();
 await page.keyboard.press('Escape');
 await expect(upgrade).toBeFocused();
});

test('the expert teaser moves to a single row above the offer on narrow screens', async ({ page }) => {
 await signIn(page, 'free');
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: {
  ...network, operator: true, access: 'locked', experts: [], bookings: [], recommendation: null, expert_inbox: false, expert_application_status: 'none',
 } }));
 await page.setViewportSize({ width: 1440, height: 900 });
 await page.goto('/chats-socials');
 const row = page.locator('.teaser-row');
 const columns = page.locator('.teaser-column:visible');
 await expect(columns).toHaveCount(2);
 await expect(row).toBeHidden();

 await page.setViewportSize({ width: 390, height: 844 });
 await expect(columns).toHaveCount(0);
 await expect(row).toBeVisible();
 const track = row.locator('.teaser-track');
 await expect(track).toHaveCSS('animation-name', 'teaser-right');

 const tabs = await page.getByRole('navigation', { name: 'Networking' }).boundingBox();
 const preview = await row.boundingBox();
 const offer = await page.locator('.network-offer').boundingBox();
 expect(tabs!.y + tabs!.height).toBeLessThanOrEqual(preview!.y);
 expect(preview!.y + preview!.height).toBeLessThanOrEqual(offer!.y);
 expect(preview!.x + preview!.width).toBeLessThanOrEqual(390);

 await page.emulateMedia({ reducedMotion: 'reduce' });
 await expect(track).toHaveCSS('animation-name', 'none');

 await page.setViewportSize({ width: 1440, height: 900 });
 await expect(columns).toHaveCount(2);
 await expect(columns.nth(0).locator('.teaser-track')).toHaveCSS('animation-name', 'none');
 await expect(columns.nth(1).locator('.teaser-track')).toHaveCSS('animation-name', 'none');
});

test('a Free applicant can resume, verify, submit, revise and reach the inbox', async ({ page }, testInfo) => {
 await signIn(page);
 await page.setViewportSize({ width: 390, height: 844 });
 const path = '/api/v1/socials/expert-application';
 let state: ExpertApplication = { status: 'none', version: 0, details: null, email_verified: false, challenge: null, reason: null, skills };
 const verificationIds: string[] = [];
 let sent = 0;
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: {
  ...network, access: 'locked', experts: [], recommendation: null, bookings: [], expert_inbox: state.status === 'approved', expert_application_status: state.status,
 } }));
 await page.route('**/api/v1/socials/expert/requests', route => route.fulfill({ json: [] }));
 await page.route('**/api/v1/socials/expert-application**', route => {
  const request = route.request();
  const action = new URL(request.url()).pathname.slice(path.length);
  expect(request.headers()['x-elo-session']).toBe('synthetic-token');
  if (action === '/status') return route.fulfill({ json: { status: state.status } });
  if (request.method() === 'GET') return route.fulfill({ json: state });
  const body = request.postDataJSON();
  expect(body.mutation_id).toBeTruthy();
  if (action === '/work-email/verify' && body.code === '012345' && verificationIds.length) {
   verificationIds.push(body.mutation_id);
   return route.fulfill({ json: state });
  }
  expect(body.expected_version).toBe(state.version);
  if (action === '') {
   expect(request.method()).toBe('PUT');
   const changed = state.details?.organisation !== body.details.organisation || state.details?.work_email !== body.details.work_email;
   state = { ...state, status: 'draft', details: body.details, version: state.version + 1, reason: null,
    challenge: changed ? null : state.challenge, email_verified: !changed && state.email_verified };
  } else if (action === '/work-email/code') {
   sent++;
   state = { ...state, version: state.version + 1, challenge: {
    challenge_id: 'test-code', masked_email: 'a***@company.test',
    resend_at: new Date(Date.now() + 60_000).toISOString(), expires_at: new Date(Date.now() + 600_000).toISOString(),
   } };
  } else if (action === '/work-email/verify') {
   expect(body.challenge_id).toBe('test-code');
   if (body.code !== '012345') return route.fulfill({ status: 400, json: { code: 'wrong_code', detail: 'That code didn’t match.' } });
   verificationIds.push(body.mutation_id);
   state = { ...state, version: state.version + 1, challenge: null, email_verified: true };
   return route.abort('failed');
  } else {
   expect(action).toBe('/submit');
   expect(body.adult_attested).toBe(true);
   expect(state.email_verified).toBeTruthy();
   state = { ...state, status: 'submitted', version: state.version + 1 };
  }
  return route.fulfill({ json: state });
 });

 await page.goto('/chats-socials');
 await expect(page.getByRole('heading', { name: 'Your chats' })).toHaveCount(0);
 await expect(page.getByText('Premium members only')).toBeVisible();
 await page.getByRole('link', { name: 'Become an expert' }).click();
 await expect(page.getByLabel('Display name')).toHaveValue('Synthetic Member');
 await page.getByLabel('Organisation').fill('Synthetic Studio');
 await page.getByLabel('Job title').fill('Analyst');
 await page.getByLabel('Field', { exact: true }).fill('Data');
 await page.getByLabel('Years of experience').fill('5');
 await expect(page.getByRole('textbox', { name: 'LinkedIn profile', exact: true })).toHaveAccessibleDescription('Members can open your LinkedIn profile from your expert listing.');
 await page.getByLabel('LinkedIn profile').fill('https://www.linkedin.com/in/synthetic-member');
 await page.getByLabel('How can you help members?').fill('I can review a portfolio project.');
 await page.getByLabel('Qualifications or certifications').fill('Private certificate');
 for (const skill of skills.slice(0, 4)) await page.getByRole('button', { name: skill.name, exact: true }).click();
 const own = page.getByLabel('Add your own skill');
 await expect(own).toHaveAccessibleDescription(/Only catalogue skills count for automatic skill matches/);
 await own.fill('Prompt design engineering');
 await page.getByRole('button', { name: 'Add', exact: true }).click();
 await expect(page.getByRole('alert').filter({ hasText: 'up to two words' })).toBeVisible();
 await own.fill('Prompt design');
 await own.press('Enter');
 await expect(page.getByRole('button', { name: 'Remove Prompt design' })).toBeVisible();
 await expect(page.getByText('5 of 5')).toBeVisible();
 await expect(page.getByRole('button', { name: 'Java', exact: true })).toBeDisabled();
 await expect(own).toBeDisabled();
 const next = page.getByRole('button', { name: 'Save and continue' });
 for (const width of [360, 768, 1280, 390]) {
  await page.setViewportSize({ width, height: 844 });
  await next.evaluate(element => element.scrollIntoView({ block: 'end' }));
  await expect.poll(async () => {
   const button = await next.boundingBox();
   const pip = await page.getByRole('button', { name: 'Open Pip', exact: true }).boundingBox();
   return button!.x + button!.width <= pip!.x || button!.y + button!.height <= pip!.y || pip!.y + pip!.height <= button!.y;
  }).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 }
 await page.screenshot({ path: testInfo.outputPath('expert-actions-mobile.png') });
 await page.getByRole('button', { name: 'Save and exit' }).click();
 await expect(page.getByRole('link', { name: 'Continue application' })).toBeVisible();
 await page.goto('/profile');
 await page.getByRole('link', { name: /Continue application/ }).click();
 await page.getByLabel('Email', { exact: true }).fill('Analyst@company.test');
 await page.getByLabel('Mobile number (optional)').fill('+65 8000 0000');
 await page.getByRole('button', { name: 'Send code' }).click();
 await expect(page.getByRole('button', { name: /Resend in/ })).toBeDisabled();
 await expect(page.getByLabel('Verification code')).toBeFocused();
 const pip = await page.getByRole('button', { name: 'Open Pip', exact: true }).boundingBox();
 const tabbar = await page.getByRole('navigation', { name: 'Main sections' }).boundingBox();
 expect(pip!.y + pip!.height).toBeLessThanOrEqual(tabbar!.y);
 expect(state.details).toMatchObject({ work_email: 'analyst@company.test', mobile: '+6580000000', skill_ids: skills.slice(0, 4).map(skill => skill.id), custom_skills: ['Prompt design'] });
 await page.getByLabel('Verification code').fill('999999');
 await page.getByRole('button', { name: 'Verify and continue' }).click();
 await expect(page.locator('form').getByRole('alert')).toContainText('didn’t match');
 await page.getByLabel('Verification code').fill('012345');
 await page.getByRole('button', { name: 'Verify and continue' }).click();
 await expect(page.locator('form').getByRole('alert')).toContainText('couldn’t confirm');
 await page.getByRole('button', { name: 'Verify and continue' }).click();
 await expect(page.getByRole('heading', { name: 'Review and submit' })).toBeVisible();
 expect(verificationIds).toHaveLength(2);
 expect(verificationIds[0]).toBe(verificationIds[1]);
 const preview = page.getByRole('complementary', { name: 'What members will see' });
 await expect(preview.getByText('Members can open your LinkedIn profile from your expert listing.')).toBeVisible();
 await expect(preview.getByRole('link')).toHaveAttribute('href', 'https://www.linkedin.com/in/synthetic-member');
 await expect(page.getByRole('region', { name: 'Private details' })).not.toContainText(/linkedin/i);
 await expect(preview).toContainText('Analyst at Synthetic Studio');
 await expect(preview).not.toContainText('analyst@company.test');
 await expect(preview).not.toContainText('80000000');
 await expect(preview).toContainText('I can review a portfolio project.');
 await expect(preview).not.toContainText('Private certificate');
 const submit = page.getByRole('button', { name: 'Submit application' });
 await expect(submit).toBeDisabled();
 await page.getByRole('checkbox', { name: /at least 18/ }).check();
 await submit.click();
 await expect(page.getByRole('heading', { name: 'Application under review' })).toBeVisible();
 await expect(page.getByRole('textbox')).toHaveCount(0);
 state = { ...state, status: 'declined', version: state.version + 1, reason: 'Check your job title.' };
 await page.getByRole('button', { name: 'Check status' }).click();
 await expect(page.getByText('Check your job title.')).toBeVisible();
 await page.getByLabel('Job title').fill('Lead Analyst');
 await page.getByRole('button', { name: 'Save and continue' }).click();
 await page.getByRole('button', { name: 'Continue to review' }).click();
 await expect(preview).toContainText('Lead Analyst');
 await page.getByRole('checkbox', { name: /at least 18/ }).check();
 await submit.click();
 await expect(page.getByRole('heading', { name: 'Application under review' })).toBeVisible();
 state = { ...state, status: 'approved', version: state.version + 1 };
 await page.getByRole('button', { name: 'Check status' }).click();
 await page.getByRole('link', { name: 'Open expert inbox' }).click();
 const inbox = page.getByRole('region', { name: 'Expert inbox' });
 await expect(inbox.getByRole('button', { name: 'Availability' })).toBeEnabled();
 await expect(inbox.getByRole('button', { name: 'Edit expert profile' })).toBeVisible();
 await expect(page.locator('.network-header').getByText('✦ Expert')).toBeVisible();
 const [badgeBox, myProfileBox] = await Promise.all([page.locator('.network-header .member-expert').boundingBox(), page.getByRole('link', { name: 'My profile' }).boundingBox()]);
 expect(myProfileBox!.x).toBeGreaterThan(badgeBox!.x);
 await expect(page.getByRole('link', { name: 'Apply to be an expert' })).toHaveCount(0);
 expect(sent).toBe(1);
});

test('an approved listing shows the previewed link and review label without opening a private application in Discover', async ({ page }, testInfo) => {
 await signIn(page);
 const details = {
  name: 'Alex Tan', role: expert.role, field: expert.field, organisation: expert.organisation, years_experience: 4,
  linkedin_url: 'https://www.linkedin.com/in/' + 'synthetic-profile'.repeat(6), bio: 'I can review SQL projects.',
  work_email: 'alex@example.test', mobile: '+6580000000', qualification: 'Private certificate', skill_ids: [skills[0].id], custom_skills: [],
 };
 let actor = 'applicant';
 let status = 'draft';
 let privateReads = 0;
 const application = { details, skills, reason: null, email_verified: true, challenge: null };
 const queue = { account_id: 'applicant', name: details.name, role: details.role, organisation: details.organisation, submitted_at: slot.starts_at, version: 4 };
 await page.route('**/api/v1/profile/auth/session', route => route.fulfill({ json: {
  id: actor, name: actor, provider: 'local_test', account_type: actor === 'member' ? 'premium' : 'free',
 } }));
 await page.route('**/api/v1/socials/expert-application', route => {
  privateReads++;
  return route.fulfill({ json: { ...application, status, version: 3 } });
 });
 await page.route('**/api/v1/socials/expert-application/submit', route => {
  expect(route.request().postDataJSON()).toMatchObject({ expected_version: 3, adult_attested: true });
  status = 'submitted';
  return route.fulfill({ json: { ...application, status, version: 4 } });
 });
 const base = '**/api/v1/socials/operator/expert-applications';
 await page.route(base, route => route.fulfill({ json: status === 'submitted' ? [queue] : [] }));
 await page.route(base + '/applicant', route => {
  privateReads++;
  return route.fulfill({ json: { ...application, ...queue, status, email_verified_at: slot.starts_at, expert_id: null } });
 });
 await page.route(base + '/applicant/decision', route => {
  expect(actor).toBe('reviewer');
  expect(route.request().postDataJSON()).toMatchObject({ expected_version: 4, decision: 'approve' });
  status = 'approved';
  return route.fulfill({ json: { account_id: queue.account_id, version: 5, expert_id: expert.id, status, reason: null } });
 });
 const photo = await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg'));
 const approved = { ...expert, name: details.name, linkedin_url: details.linkedin_url, bio: details.bio, verified: true, photo };
 const manual = { ...expert, name: 'Blair Koh', id: 'manual' };
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: {
  ...network, operator: actor === 'reviewer', access: actor === 'member' ? 'enabled' : 'locked',
  experts: actor === 'member' && status === 'approved' ? [approved, manual] : [],
  recommendation: null, bookings: [], expert_inbox: false, expert_application_status: 'none',
 } }));

 await page.goto('/chats-socials/apply');
 const preview = page.getByRole('complementary', { name: 'What members will see' });
 for (const width of [390, 1280]) {
  await page.setViewportSize({ width, height: 844 });
  await expect(preview.getByRole('link')).toHaveAttribute('href', details.linkedin_url);
  await expect(preview).not.toContainText(/reviewed by elo|verified badge/i);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath(`expert-review-${width}.png`), fullPage: true });
 }
 await page.getByRole('checkbox', { name: /at least 18/ }).check();
 await page.getByRole('button', { name: 'Submit application' }).click();
 await expect(page.getByRole('heading', { name: 'Application under review' })).toBeVisible();
 expect(privateReads).toBe(1);
 actor = 'reviewer';
 await page.goto('/chats-socials?tab=review');
 await expect(page.getByRole('article').getByRole('link', { name: /Open profile/ })).toHaveAttribute('href', details.linkedin_url);
 await page.getByRole('button', { name: 'Approve application' }).click();
 await expect(page.getByText('Alex Tan is now listed as an expert.')).toBeVisible();
 actor = 'member';
 await page.goto('/chats-socials');
 const row = page.getByRole('article').filter({ hasText: details.name });
 await expect(row.getByText('Reviewed by elo')).toBeVisible();
 await expect(row.getByAltText('')).toHaveAttribute('src', photo);
 const unreviewed = page.getByRole('article').filter({ hasText: manual.name });
 await expect(unreviewed.getByText('✦ Expert')).toBeVisible();
 await expect(unreviewed).not.toContainText(/reviewed by elo/i);
 await row.getByRole('link', { name: 'View profile' }).click();
 const dialog = page.getByRole('dialog', { name: 'Expert profile' });
 for (const width of [1280, 390]) {
  await page.setViewportSize({ width, height: 844 });
  await expect(dialog.getByText('Application reviewed by elo')).toBeVisible();
  await expect(dialog.getByRole('link', { name: /View LinkedIn profile/ })).toHaveAttribute('href', details.linkedin_url);
  for (const value of [details.work_email, details.mobile, details.qualification]) await expect(dialog).not.toContainText(value);
 }
 await page.keyboard.press('Escape');
 await unreviewed.getByRole('link', { name: 'View profile' }).click();
 await expect(dialog.getByText(manual.name)).toBeVisible();
 await expect(dialog).not.toContainText(/reviewed by elo/i);
 expect(privateReads).toBe(2);
});

test('clearing a private phone number survives Back and Save and exit while a code is pending', async ({ page }) => {
 await signIn(page);
 let draft: ExpertApplication = {
  status: 'draft', version: 7, email_verified: false, reason: null, skills,
  details: { bio: 'I can review a portfolio project.', qualification: '', name: 'Synthetic Member', role: 'Analyst', field: 'Data', organisation: 'Synthetic Studio',
   years_experience: 5, linkedin_url: 'https://www.linkedin.com/in/synthetic-member', skill_ids: ['language.sql'], custom_skills: [], work_email: 'member@company.test', mobile: '+6580000000' },
  challenge: { challenge_id: 'pending', masked_email: 'm***@company.test', resend_at: new Date(Date.now() + 60_000).toISOString(),
   expires_at: new Date(Date.now() + 600_000).toISOString() },
 };
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: {
  ...network, access: 'locked', experts: [], recommendation: null, bookings: [], expert_inbox: false, expert_application_status: 'draft',
 } }));
 await page.route('**/api/v1/socials/expert-application', route => {
  if (route.request().method() === 'PUT') {
   const body = route.request().postDataJSON();
   expect(body.expected_version).toBe(7);
   draft = { ...draft, version: 8, details: body.details };
  }
  return route.fulfill({ json: draft });
 });
 await page.goto('/chats-socials/apply');
 await expect(page.getByRole('button', { name: /Resend in/ })).toBeDisabled();
 await page.getByLabel('Mobile number (optional)').clear();
 await page.getByRole('button', { name: 'Back', exact: true }).click();
 await page.getByRole('button', { name: 'Save and exit' }).click();
 await page.getByRole('link', { name: 'Continue application' }).click();
 await expect(page.getByLabel('Mobile number (optional)')).toHaveValue('');
 await expect(page.getByLabel('Email', { exact: true })).toHaveValue('member@company.test');
 await expect(page.getByLabel('Verification code')).toBeVisible();
 await page.getByRole('button', { name: 'Save and exit' }).click();
 await expect(page.getByRole('link', { name: 'Continue application' })).toBeVisible();
 expect(draft.details?.mobile).toBeNull();
});

test('recovers unsaved edits after a lost response and a concurrent change without overwriting other fields', async ({ page }) => {
 await signIn(page);
 await page.route('**/api/v1/profile', route => route.fulfill({ json: { version: 1, onboarding_complete: true, education: {},
  employment: { employer: 'A'.repeat(121), role: 'Analyst', industry: 'Data' } } }));
 let state: ExpertApplication = { status: 'none', version: 0, details: null, email_verified: false, challenge: null, reason: null, skills };
 await page.route('**/api/v1/socials/expert-application', route => {
  if (route.request().method() === 'GET') return route.fulfill({ json: state });
  const body = route.request().postDataJSON();
  if (state.version === 0) {
   state = { ...state, status: 'draft', version: 2, details: { ...body.details, field: 'Analytics' } };
   return route.abort('failed');
  }
  if (body.expected_version !== state.version) {
   return route.fulfill({ status: 409, json: { code: 'application_changed', detail: 'This application has changed.' } });
  }
  state = { ...state, version: 3, details: body.details };
  return route.fulfill({ json: state });
 });
 await page.goto('/chats-socials/apply');
 const save = page.getByRole('button', { name: 'Save and continue' });
 await expect(page.getByText('Shorten this to 120 characters for your listing.')).toBeVisible();
 await expect(save).toBeDisabled();
 await page.getByLabel('Organisation').fill('Synthetic Studio');
 await page.getByLabel('Years of experience').fill('5');
 await page.getByLabel('LinkedIn profile').fill('https://www.linkedin.com/in/synthetic-member');
 await page.getByLabel('How can you help members?').fill('I can review a portfolio project.');
 await page.getByLabel('Qualifications or certifications').fill('Private certificate');
 await page.getByRole('button', { name: 'SQL', exact: true }).click();
 await save.click();
 await expect(page.locator('form').getByRole('alert')).toContainText('couldn’t confirm');
 await page.getByLabel('Job title').fill('Lead Analyst');
 await save.click();
 await expect(save).toBeDisabled();
 await page.getByRole('button', { name: 'Keep my edits' }).click();
 await expect(page.getByLabel('Job title')).toHaveValue('Lead Analyst');
 await expect(page.getByLabel('Field', { exact: true })).toHaveValue('Analytics');
 await save.click();
 await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
 expect(state.version).toBe(3);
 expect(state.details).toMatchObject({ role: 'Lead Analyst', field: 'Analytics', skill_ids: ['language.sql'] });
});

test('members can filter by skill and field without duplicating the recommended expert', async ({ page }) => {
 await signIn(page);
 const colleagues: Expert[] = [
  { ...expert, verified: true, years_experience: 6, skills: [skills[0], skills[2]] },
  { ...expert, id: 'designer', field: 'Design', role: 'Designer', name: 'Synthetic Designer', open_slots: 0, skills: [skills[3]] },
 ];
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: {
  ...network, access: 'enabled', bookings: [], expert_inbox: false, expert_application_status: 'none',
  goal_role: 'Data analyst', goal_available: true,
  recommendations: [{ expert_id: expert.id, role_match: true, field_match: true, matched_skills: [skills[0], skills[2]] }],
  experts: colleagues, recommendation: { expert_id: expert.id, role: 'Data analyst', matched_skills: [skills[0], skills[2]] },
 } }));
 await page.goto('/chats-socials');
 await expect(page.getByText('Synthetic can discuss SQL and Power BI.')).toBeVisible();
 await expect(page.getByText('Email verified')).toHaveCount(0);
 const recommended = page.getByRole('region', { name: 'Recommended for you' }).getByRole('link', { name: 'View profile' });
 await recommended.focus();
 await page.keyboard.press('Enter');
 const profile = page.getByRole('dialog', { name: 'Expert profile' });
 await expect(profile.getByText('Synthetic can discuss SQL and Power BI.')).toBeVisible();
 await expect(profile.getByText('Data · 6 years of experience')).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(recommended).toBeFocused();
 const header = page.locator('.network-header');
 await expect(header.getByRole('link', { name: 'Become an expert' })).toBeVisible();
 const [applyBox, profileBox] = await Promise.all([header.getByRole('link', { name: 'Become an expert' }).boundingBox(), header.getByRole('link', { name: 'My profile' }).boundingBox()]);
 expect(profileBox!.x).toBeGreaterThan(applyBox!.x);
 await page.getByRole('button', { name: 'Filters' }).click();
 await page.getByRole('combobox', { name: 'Skill' }).selectOption('language.sql');
 await page.getByRole('button', { name: 'Show results' }).click();
 await expect(page.getByRole('heading', { name: 'Synthetic Analyst' })).toHaveCount(1);
 await expect(page.getByRole('heading', { name: 'Synthetic Designer' })).toHaveCount(0);
 const result = page.getByRole('region', { name: 'Search results' }).getByRole('link', { name: 'View profile' });
 await result.click();
 await expect(profile.getByText('Synthetic can discuss SQL and Power BI.')).toBeVisible();
 await profile.getByRole('button', { name: 'Close' }).click();
 await expect(result).toBeFocused();
 await page.getByRole('button', { name: 'Filters (1)' }).click();
 await page.getByRole('combobox', { name: 'Field' }).selectOption('Design');
 await page.getByRole('button', { name: 'Show results' }).click();
 await expect(page.getByText('No experts match those filters.')).toBeVisible();
 await page.getByRole('button', { name: 'Clear filters' }).click();
 await page.getByRole('region', { name: 'More experts' }).getByRole('link', { name: 'View profile' }).click();
 await expect(profile.getByText('No upcoming times')).toBeVisible();
 await expect(profile.getByRole('button', { name: 'Request a chat' })).toHaveCount(0);
 await expect(profile.getByText('Synthetic can discuss SQL and Power BI.')).toHaveCount(0);
 await profile.getByRole('link', { name: 'Write introduction' }).click();
 await expect(page.getByRole('textbox', { name: 'Write a message' })).toBeEmpty();
 await expect(page.getByText('Sending your introduction also requests a connection.')).toBeVisible();
 await expect(page.getByRole('button', { name: 'Request a coffee chat' })).toHaveCount(0);
});

test('requests a chat once after a lost response and reload, then opens its confirmed follow-up in Roadmap', async ({ page }, testInfo) => {
 await signIn(page);
 let booking: ChatBooking | null = null;
 let reads = 0;
 let offline = false;
 const mutationIds: string[] = [];
 await page.route('**/api/v1/socials/workspace', route => {
  if (offline) return route.fulfill({ status: 503, json: {} });
  const state: SocialsWorkspace = {
   ...network, access: 'enabled', experts: [{ ...expert, open_slots: booking ? 0 : 1 }],
   goal_role: expert.role, goal_available: true,
   recommendations: [{ expert_id: expert.id, role_match: true, field_match: true, matched_skills: [] }],
   recommendation: { expert_id: expert.id, role: expert.role, matched_skills: [] }, bookings: booking ? [booking] : [], expert_inbox: false, expert_application_status: 'none',
  };
  return route.fulfill({ json: state });
 });
 await page.route('**/api/v1/socials/experts/analyst/slots', route => {
  reads++;
  return route.fulfill({ json: [slot] });
 });
 await page.route('**/api/v1/socials/bookings', route => {
  const body = route.request().postDataJSON();
  expect(body).toEqual({ mutation_id: expect.any(String), expert_id: expert.id, slot_id: slot.id, slot_version: 1, duration_minutes: 30, adult_attested: true, question: request.question });
  mutationIds.push(body.mutation_id);
  if (!booking) { booking = request; return route.abort('failed'); }
  return route.fulfill({ json: booking });
 });
 await page.route('**/api/v1/socials/agenda', route => route.fulfill({ json: booking?.status === 'accepted' ? [booking] : [] }));
 await page.route('**/api/v1/roadmaps/workspace*', route => route.fulfill({ json: workspace({}) }));

 await page.goto('/chats-socials');
 await expect(page.getByRole('heading', { name: 'Recommended for you' })).toBeVisible();
 await page.screenshot({ path: testInfo.outputPath('chats-socials.png'), fullPage: true });
 await page.setViewportSize({ width: 390, height: 844 });
 await page.getByRole('link', { name: 'Coffee chats' }).click();
 await page.getByRole('button', { name: 'Request a chat', exact: true }).click();
 const drawer = page.getByRole('dialog', { name: `Request a chat with ${expert.name}` });
 await expect(drawer.getByRole('radio', { name: /1 hour/ })).toBeEnabled();
 await drawer.getByRole('radio', { name: /8 Jan/ }).check();
 await expect(drawer.getByRole('button', { name: 'Send request' })).toBeDisabled();
 await drawer.getByRole('checkbox', { name: /18 or over/ }).check();
 await drawer.getByRole('textbox', { name: /What would you like to ask/ }).fill(request.question);
 await page.screenshot({ path: testInfo.outputPath('request-mobile.png') });
 await drawer.getByRole('button', { name: 'Send request' }).click();
 await expect(drawer.getByRole('alert')).toHaveText("We couldn't confirm your request. Retry the same request to check.");
 await expect(drawer.getByRole('textbox')).toBeDisabled();
 await expect(drawer.getByRole('radio')).toHaveCount(0);
 await page.keyboard.press('Escape');
 offline = true;
 await page.evaluate(() => window.dispatchEvent(new Event('focus')));
 const retry = page.getByRole('button', { name: 'Try again', exact: true });
 await expect(retry).toBeVisible();
 offline = false;
 await retry.click();
 const checkRequest = page.getByRole('button', { name: 'Check request with Synthetic Analyst' });
 await expect(checkRequest).toBeVisible();
 await page.reload();
 await expect(checkRequest).toBeVisible();
 await checkRequest.click();
 await expect(drawer.getByRole('textbox')).toHaveValue(request.question);
 await expect(drawer.getByRole('textbox')).toBeDisabled();
 await expect(drawer.getByRole('checkbox')).toBeChecked();
 await expect(drawer.getByText(/8 Jan.*SGT.*30 minutes/)).toBeVisible();
 await expect(drawer.getByRole('radio')).toHaveCount(0);
 expect(mutationIds).toHaveLength(1);
 await drawer.getByRole('button', { name: 'Retry same request' }).click();
 await expect(page.getByText('Waiting for reply', { exact: true })).toBeVisible();
 expect(mutationIds).toHaveLength(2);
 expect(mutationIds[0]).toBe(mutationIds[1]);
 expect(reads).toBe(1);
 await page.reload();
 await expect(page.getByText('Waiting for reply', { exact: true })).toBeVisible();
 await expect(checkRequest).toHaveCount(0);
 expect(mutationIds).toHaveLength(2);

 const pendingAgenda = page.waitForResponse('**/api/v1/socials/agenda');
 await page.goto('/roadmap');
 await pendingAgenda;
 await expect(page.getByRole('region', { name: 'Expert chats' })).toHaveCount(0);
 booking = { ...request, version: 3, status: 'accepted', meeting_url: 'https://meet.example.test/synthetic' };
 await page.goto('/roadmap');
 const agenda = page.getByRole('region', { name: 'Expert chats' });
 await expect(agenda.getByText('Prep: write three questions · Notes after the chat')).toBeVisible();
 await agenda.getByRole('link', { name: 'Open chat follow-up' }).click();
 await expect(page.getByText('Confirmed', { exact: true })).toBeVisible();
 await expect(page.getByRole('link', { name: 'Open meeting link' })).toHaveAttribute('href', booking.meeting_url!);
});

test('a reload during submission from a profile preserves the exact request until a definite rejection', async ({ page }) => {
 await signIn(page);
 const sent: unknown[] = [];
 const reply = Promise.withResolvers<void>();
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: {
  ...network, access: 'enabled', experts: [{ ...expert, accepting: !sent.length, open_slots: sent.length ? 0 : 1 }],
  recommendation: null, bookings: [], expert_inbox: false, expert_application_status: 'none',
 } }));
 await page.route('**/api/v1/socials/experts/analyst/slots', route => route.fulfill({ json: [slot] }));
 await page.route('**/api/v1/socials/bookings', async route => {
  sent.push(route.request().postDataJSON());
  if (sent.length === 1) await reply.promise;
  return route.fulfill({ status: 409, json: { code: 'requests_paused' } });
 });
 await page.goto('/chats-socials?expert=analyst');
 const profile = page.getByRole('dialog', { name: 'Expert profile' });
 await profile.getByRole('button', { name: 'Request a chat' }).click();
 const dialog = page.getByRole('dialog', { name: `Request a chat with ${expert.name}` });
 await dialog.getByRole('radio', { name: '1 hour' }).check();
 await dialog.getByRole('radio', { name: /8 Jan/ }).check();
 await dialog.getByRole('textbox').fill(`  ${request.question}  `);
 await dialog.getByRole('checkbox').check();
 try {
  await dialog.getByRole('button', { name: 'Send request' }).click();
  await expect.poll(() => sent.length).toBe(1);
  await expect(dialog.getByRole('button', { name: /Sending request/ })).toBeDisabled();
  await page.reload();
 } finally {
  reply.resolve();
 }
 await expect(dialog.getByRole('textbox')).toHaveValue(request.question);
 await expect(dialog.getByText(/8 Jan.*SGT.*60 minutes/)).toBeVisible();
 expect(sent).toHaveLength(1);
 await dialog.getByRole('button', { name: 'Retry same request' }).click();
 await expect(dialog.getByRole('alert')).toHaveText('This expert is not taking new requests.');
 expect(sent).toEqual([sent[0], sent[0]]);
 await page.reload();
 await profile.getByRole('button', { name: 'Close', exact: true }).click();
 await expect(page.getByRole('heading', { name: 'Network', exact: true })).toBeVisible();
 await expect(page.getByRole('button', { name: 'Check request with Synthetic Analyst' })).toHaveCount(0);
 expect(sent).toHaveLength(2);
});

test('a taken time keeps the question and offers only the updated one-hour slot', async ({ page }) => {
 await signIn(page);
 await page.setViewportSize({ width: 360, height: 800 });
 let reads = 0;
 const ids: string[] = [];
 const replacement: ChatSlot = { id: 'later', version: 8, starts_at: '2030-01-10T04:00:00Z', durations: [60] };
 const booked = { ...request, starts_at: replacement.starts_at, duration_minutes: 60 };
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: {
  ...network, access: 'enabled', experts: [expert], recommendation: null, bookings: ids.length === 2 ? [booked] : [],
  expert_inbox: false, expert_application_status: 'none',
 } }));
 await page.route('**/api/v1/socials/experts/analyst/slots', route => route.fulfill({ json: [++reads === 1 ? slot : replacement] }));
 await page.route('**/api/v1/socials/bookings', route => {
  const body = route.request().postDataJSON();
  ids.push(body.mutation_id);
  expect(body.question).toBe(request.question);
  if (ids.length === 1) {
   expect(body).toMatchObject({ slot_id: slot.id, slot_version: 1, duration_minutes: 30 });
   return route.fulfill({ status: 409, json: { code: 'slot_unavailable' } });
  }
  expect(body).toMatchObject({ slot_id: 'later', slot_version: 8, duration_minutes: 60 });
  return route.fulfill({ json: booked });
 });
 await page.goto('/chats-socials');
 await page.getByRole('button', { name: 'Request a chat' }).click();
 const dialog = page.getByRole('dialog');
 await dialog.getByRole('radio', { name: /8 Jan/ }).check();
 await dialog.getByRole('textbox').fill(request.question);
 await dialog.getByRole('checkbox').check();
 await dialog.getByRole('button', { name: 'Send request' }).click();
 await expect(dialog.getByRole('alert')).toHaveText('That time was taken. Choose another time.');
 await expect(dialog.getByRole('radio', { name: '1 hour' })).toBeChecked();
 await expect(dialog.getByRole('radio', { name: '30 minutes' })).toHaveCount(0);
 await expect(dialog.getByRole('textbox')).toHaveValue(request.question);
 await expect(dialog.getByRole('button', { name: 'Send request' })).toBeDisabled();
 expect(ids).toHaveLength(1);
 await dialog.getByRole('radio', { name: /10 Jan.*SGT/ }).check();
 await dialog.getByRole('button', { name: 'Send request' }).click();
 await expect(page.getByText('Waiting for reply', { exact: true })).toBeVisible();
 expect(reads).toBe(2);
 expect(ids).toHaveLength(2);
 expect(ids[0]).not.toBe(ids[1]);
});

test('shows an assigned expert inbox while the member directory is locked', async ({ page }) => {
 await signIn(page);
 let booking: ChatBooking = request;
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: {
  ...network, access: 'locked', experts: [], recommendation: null, bookings: [], expert_inbox: true, expert_application_status: 'listed',
 } }));
 await page.route('**/api/v1/socials/expert/requests', route => route.fulfill({ json: [booking] }));
 await page.route('**/api/v1/socials/bookings/*/decision', route => {
  expect(route.request().postDataJSON()).toMatchObject({ decision: 'accept', expected_version: booking.version, meeting_url: 'https://meet.example.test/synthetic' });
  booking = { ...booking, version: 3, status: 'accepted', meeting_url: 'https://meet.example.test/synthetic' };
  return route.fulfill({ json: booking });
 });
 await page.goto('/chats-socials');
 await expect(page.getByRole('heading', { name: 'Expert inbox' })).toBeVisible();
 await page.getByRole('link', { name: 'Discover', exact: true }).click();
 await expect(page.getByText('Premium members only')).toBeVisible();
 await page.getByRole('link', { name: 'Expert inbox' }).click();
 await expect(page.getByRole('searchbox', { name: 'Search experts' })).toHaveCount(0);
 await expect(page.getByRole('heading', { name: 'All experts' })).toHaveCount(0);
 const inbox = page.getByRole('region', { name: 'Expert inbox' });
 await expect(inbox.getByText(request.question)).toBeVisible();
 await inbox.getByRole('textbox', { name: 'Meeting link' }).fill('https://meet.example.test/synthetic');
 await inbox.getByRole('button', { name: 'Accept' }).click();
 await expect(inbox.getByText('Confirmed', { exact: true })).toBeVisible();
 await expect(inbox.getByRole('link', { name: 'Open meeting link' })).toHaveAttribute('href', 'https://meet.example.test/synthetic');
});

test('a member can search for a profile, bookmark it and withdraw a request after reload', async ({ page }) => {
 await signIn(page);
 const state: SocialsWorkspace = {
  ...network, experts: [expert], access: 'enabled', recommendation: null,
  expert_inbox: false, bookings: [], expert_application_status: 'none',
 };
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: state }));
 await page.route('**/api/v1/socials/experts/analyst/saved', route => {
  expect(route.request().method()).toBe('PUT');
  const { saved } = route.request().postDataJSON();
  state.saved_expert_ids = saved ? [expert.id] : [];
  return route.fulfill({ json: { saved } });
 });
 await page.route('**/api/v1/socials/experts/analyst/connection', route => {
  const body = route.request().postDataJSON();
  expect(body.mutation_id).toBeTruthy();
  expect(body.expected_version).toBe(state.connections[0]?.version ?? 0);
  expect(body.action).toBe(state.connections.length ? 'withdraw' : 'request');
  state.connections = [{ id: 'connection', expert_id: expert.id, status: body.action === 'request' ? 'pending' : 'withdrawn', version: body.expected_version + 1 }];
  return route.fulfill({ json: state.connections[0] });
 });
 await page.goto('/chats-socials');
 const search = page.getByRole('searchbox', { name: 'Search experts' });
 await search.fill('No such profile');
 await expect(page.getByText('No experts match those filters.')).toBeVisible();
 await search.fill('sTuDio');
 await page.getByRole('button', { name: 'Save Synthetic Analyst' }).click();
 await page.getByRole('link', { name: 'Saved', exact: true }).click();
 const saved = page.getByRole('link', { name: 'Synthetic Analyst' });
 await saved.click();
 const dialog = page.getByRole('dialog');
 await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
 await expect(dialog.getByRole('button', { name: 'Withdraw request' })).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(saved).toBeFocused();
 await page.getByRole('link', { name: 'My connections' }).click();
 await expect(page.getByRole('heading', { name: 'Sent requests' })).toBeVisible();
 await page.reload();
 await expect(page.getByRole('heading', { name: 'Sent requests' })).toBeVisible();
 await page.getByRole('button', { name: 'Withdraw request' }).click();
 await expect(page.getByRole('heading', { name: 'Sent requests' })).toHaveCount(0);
 await page.getByRole('link', { name: 'Saved', exact: true }).click();
 await page.getByRole('button', { name: 'Remove Synthetic Analyst from saved' }).click();
 await expect(page.getByRole('link', { name: 'Synthetic Analyst' })).toHaveCount(0);
});

test('recommendations explain the goal, page through verified experts on mobile and recover when Career returns', async ({ page }) => {
 await signIn(page);
 await page.emulateMedia({ reducedMotion: 'reduce' });
 await page.setViewportSize({ width: 390, height: 844 });
 const reads: string[] = [];
 page.on('request', req => {
  const path = new URL(req.url()).pathname;
  if (/\/socials\/(workspace|expert-application|experts\/[^/]+\/slots)$/.test(path)) reads.push(path);
 });
 const experts = ['Lin', 'Ali', 'Teo'].map(name => ({ ...expert, id: name, name, verified: true, skills: [skills[0]] }));
 let available = false;
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: {
  ...network, access: 'enabled', experts, bookings: [], expert_inbox: false, expert_application_status: 'none',
  goal_available: available, goal_role: available ? 'Junior Data Analyst' : null, recommendation: null,
  recommendations: available ? experts.map(item => ({ expert_id: item.id, role_match: true, field_match: false, matched_skills: item.skills })) : [],
 } }));
 await page.goto('/chats-socials');
 await expect(page.getByRole('heading', { name: 'All experts' })).toBeVisible();
 available = true;
 await page.getByRole('button', { name: 'Retry recommendations' }).click();
 const matches = page.getByRole('region', { name: 'Recommended for you' });
 await expect(matches.getByRole('article')).toHaveCount(3);
 await expect(page.getByRole('heading', { name: 'More experts' })).toHaveCount(0);
 await expect(matches.getByText('Lin can discuss SQL.')).toBeVisible();
 await expect(matches.getByRole('link', { name: 'Junior Data Analyst' })).toHaveAttribute('href', '/career-goal');
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 await expect(matches.getByRole('button', { name: 'Previous expert' })).toBeDisabled();
 await matches.getByRole('button', { name: 'Next expert' }).click();
 await expect(matches.getByRole('button', { name: 'Previous expert' })).toBeEnabled();
 const current = matches.getByRole('article').filter({ hasText: 'Ali can discuss SQL.' }).getByRole('link', { name: 'View profile' });
 await current.focus();
 const scroll = () => current.evaluate(link => [link.closest('.network-cards')?.scrollLeft, link.closest('main')?.scrollTop]);
 await expect.poll(async () => (await scroll())[0]).toBeGreaterThan(120);
 const position = await scroll();
 await page.keyboard.press('Enter');
 await expect(page.getByRole('dialog').getByText('Ali can discuss SQL.')).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(current).toBeFocused();
 expect(await scroll()).toEqual(position);
 expect(reads).toEqual(['/api/v1/socials/workspace', '/api/v1/socials/workspace']);
 await page.getByRole('searchbox', { name: 'Search experts' }).fill('Teo');
 await expect(page.getByRole('article')).toHaveCount(1);
 await expect(page.getByRole('article')).toContainText('Teo');
 await page.getByRole('link', { name: 'View profile' }).click();
 await expect(page.getByRole('dialog').getByText('Teo can discuss SQL.')).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(page.getByRole('searchbox', { name: 'Search experts' })).toHaveValue('Teo');
});

test('messages keep the draft on a lost response and retry the same send once', async ({ page }) => {
 await signIn(page);
 const connection = { id: 'peer', status: 'connected', expert_id: expert.id, version: 2 };
 const message = { id: '27ec2220c4dfa22e130a24ea', sent_at: slot.starts_at, mine: true, unread: false, text: 'Is this a good first project?' };
 const ids: string[] = [];
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: {
  ...network, connections: [connection], access: 'enabled', experts: [expert], bookings: [],
  recommendation: null, expert_inbox: false, expert_application_status: 'none',
 } }));
 await page.route('**/api/v1/socials/conversations', route => route.fulfill({ json: [
  { ...connection, name: expert.name, as_expert: false, latest: ids.length > 1 ? message : null, unread: false },
 ] }));
 await page.route('**/api/v1/socials/conversations/peer/messages', route => {
  if (route.request().method() === 'GET') return route.fulfill({ json: { messages: [message], more: false } });
  const body = route.request().postDataJSON();
  expect(body).toMatchObject({ text: message.text, expected_version: 2 });
  ids.push(body.mutation_id);
  if (ids.length === 1) return route.abort();
  return route.fulfill({ json: message });
 });
 await page.setViewportSize({ width: 1280, height: 860 });
 await page.goto('/chats-socials?tab=messages&thread=peer');
 const composer = page.getByRole('textbox', { name: 'Write a message' });
 const send = page.getByRole('button', { name: 'Send message' });
 await expect(send).toBeDisabled();
 await composer.fill(message.text);
 await send.click();
 await expect(page.getByRole('region', { name: 'Direct messages' }).getByRole('alert')).toBeVisible();
 await expect(composer).toHaveValue(message.text);
 await send.click();
 await expect(page.getByRole('log')).toContainText(message.text);
 await expect(composer).toHaveValue('');
 expect(ids).toHaveLength(2);
 expect(ids[0]).toBeTruthy();
 expect(ids[1]).toBe(ids[0]);
 await page.setViewportSize({ width: 390, height: 844 });
 await page.getByRole('link', { name: 'All conversations' }).click();
 await expect(page.getByRole('searchbox', { name: 'Search conversations' })).toBeVisible();
 await expect(page.getByRole('log')).toHaveCount(0);
});

test('refreshing an expert inbox includes introductions and never reuses a withdrawn message in a later connection', async ({ page }) => {
 await signIn(page);
 const intro = { id: '27ec2220c4dfa22e130a24ea', sent_at: slot.starts_at, mine: false, unread: false, text: 'Could you tell me about a project?' };
 let version = 0;
 const pending = () => ({ id: 'inbound', expert_id: expert.id, status: version === 1 ? 'pending' : 'connected', version });
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: {
  ...network, access: 'locked', experts: [], bookings: [], recommendation: null, expert_inbox: true,
  expert_application_status: 'listed', incoming: version ? [{ ...pending(), member_name: 'Synthetic visitor' }] : [],
 } }));
 await page.route('**/api/v1/socials/expert/requests', route => route.fulfill({ json: [] }));
 await page.route('**/api/v1/socials/conversations', route => route.fulfill({ json: version ? [
  { ...pending(), as_expert: true, name: 'Synthetic visitor', latest: version === 1 ? intro : null, unread: false },
 ] : [] }));
 await page.route('**/api/v1/socials/conversations/inbound/messages', route => route.fulfill({ json: {
  messages: version === 1 ? [intro] : [], more: false,
 } }));
 await page.goto('/chats-socials?tab=expert');
 await expect(page.getByRole('heading', { name: 'Expert inbox' })).toBeVisible();
 version = 1;
 await page.getByRole('button', { name: 'Refresh requests' }).click();
 await page.getByRole('link', { name: 'Read introduction' }).click();
 await expect(page.getByRole('log')).toContainText(intro.text);
 version = 4;
 await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
 await expect(page.getByRole('textbox', { name: 'Write a message' })).toBeVisible();
 await expect(page.getByText(intro.text)).toHaveCount(0);
 await expect(page.getByRole('log')).toHaveCount(0);
});

test('only a reviewer can see the queue and decline with feedback or approve the next applicant', async ({ page }) => {
 await signIn(page);
 let operator = false;
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: {
  ...network, operator, access: 'locked', experts: [], recommendation: null, bookings: [], expert_inbox: false, expert_application_status: 'none',
 } }));
 const base = '/api/v1/socials/operator/expert-applications';
 let reads = 0;
 let pending = ['One', 'Two'].map((id, index) => ({
  account_id: id, name: 'Applicant ' + id, role: expert.role, organisation: expert.organisation, submitted_at: slot.starts_at, version: index + 3,
 }));
 await page.route('**' + base, route => {
  reads++;
  return route.fulfill({ json: pending });
 });
 await page.route('**' + base + '/*', route => {
  const item = pending.find(entry => route.request().url().endsWith('/' + entry.account_id))!;
  return route.fulfill({ json: {
   ...item, status: 'submitted', skills, email_verified_at: slot.starts_at, expert_id: null, reason: null,
   details: { ...item, field: expert.field, years_experience: 5, skill_ids: [skills[0].id], custom_skills: [], linkedin_url: null,
    mobile: null, bio: 'I can help with SQL.', qualification: 'Private certificate', work_email: 'work@company.test' },
  } });
 });
 await page.route('**' + base + '/*/decision', route => {
  const [item, ...others] = pending;
  const approval = item.account_id === 'Two';
  const body = route.request().postDataJSON();
  expect(route.request().url()).toContain('/' + item.account_id + '/decision');
  expect(body).toEqual({ expected_version: item.version, mutation_id: expect.any(String),
   ...approval ? { decision: 'approve' } : { decision: 'decline', reason: 'Please update your role.' } });
  pending = others;
  return route.fulfill({ json: { account_id: item.account_id, status: approval ? 'approved' : 'declined',
   expert_id: approval ? expert.id : null, reason: body.reason ?? null, version: item.version + 1 } });
 });
 await page.goto('/chats-socials?tab=review');
 await expect(page.getByText('Premium members only')).toBeVisible();
 await expect(page.getByRole('link', { name: 'Review applications' })).toHaveCount(0);
 expect(reads).toBe(0);
 operator = true;
 await page.reload();
 await expect(page.getByText('Private certificate')).toBeVisible();
 await page.getByRole('button', { name: 'Decline' }).click();
 const decline = page.getByRole('button', { name: 'Decline and send feedback' });
 await expect(decline).toBeDisabled();
 await page.getByLabel('Feedback for the applicant').fill(' Please update your role. ');
 await decline.click();
 await expect(page.getByText('Applicant One can now review your feedback and reapply.')).toBeVisible();
 await expect(page.getByRole('article').getByText('Applicant Two')).toBeVisible();
 await page.getByRole('button', { name: 'Approve application' }).click();
 await expect(page.getByText('Applicant Two is now listed as an expert.')).toBeVisible();
 await expect(page.getByText('No applications to review.')).toBeVisible();
 expect(pending).toEqual([]);
});

test('a Free expert can edit their listing and publish weekly times from the mobile inbox', async ({ page }, testInfo) => {
 await signIn(page);
 await page.setViewportSize({ width: 375, height: 812 });
 const photo = await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg'));
 const host: Expert = { ...expert, verified: true, years_experience: 5, skills: [skills[0]], photo };
 let version = 0;
 let weekly: { weekday: number; time: string } | null = null;
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: {
  ...network, access: 'locked', experts: [], recommendation: null, bookings: [], expert_inbox: true, expert_application_status: 'approved',
 } }));
 await page.route('**/api/v1/socials/expert/requests', route => route.fulfill({ json: [] }));
 await page.route(/\/api\/v1\/socials\/expert\/(listing|availability)$/, route => {
  if (route.request().method() === 'PUT') {
   const body = route.request().postDataJSON();
   expect(body.expected_version).toBe(version++);
   expect(body.mutation_id).toBeTruthy();
   expect(body).not.toHaveProperty('photo');
   expect(route.request().postData()).not.toContain('data:image');
   if (route.request().url().endsWith('/availability')) {
    expect(body).toMatchObject({ accepting: true, weekly: { weekday: 2, time: '19:30' } });
    weekly = body.weekly;
   } else {
    expect(body).toMatchObject({ years_experience: 5, bio: 'I can help with SQL.', skill_ids: [skills[0].id] });
    host.bio = body.bio;
   }
  }
  return route.fulfill({ json: { expert: host, active: true, skills, version, weekly } });
 });
 await page.goto('/chats-socials');
 await expect(page.locator('.network-header').getByText('✦ Expert')).toBeVisible();
 const summary = page.getByRole('complementary', { name: 'Your expert listing' });
 await expect(summary.getByAltText('')).toHaveAttribute('src', photo);
 await expect(summary.getByText('Application reviewed by elo')).toBeVisible();
 await expect(summary.getByRole('link', { name: 'Manage Network photo' })).toHaveAttribute('href', '/chats-socials/profile');
 await page.getByRole('button', { name: 'Edit expert profile' }).click();
 await page.getByLabel('How can you help members?').fill('I can help with SQL.');
 await page.getByRole('button', { name: 'Save expert profile' }).click();
 await expect(page.getByText('I can help with SQL.')).toBeVisible();
 await page.getByRole('button', { name: 'Availability' }).click();
 await page.getByLabel('Offer a weekly coffee chat').check();
 await page.getByRole('combobox', { name: 'Day' }).selectOption('2');
 await page.getByLabel('Time in Singapore').selectOption('19:30');
 await page.getByRole('button', { name: 'Save availability' }).click();
 await expect(page.getByText('Wednesdays · 7:30 pm SGT')).toBeVisible();
 await expect(summary.getByAltText('')).toHaveAttribute('src', photo);
 host.photo = null;
 await page.getByRole('button', { name: 'Refresh requests' }).click();
 await expect(summary.getByText('SA', { exact: true })).toBeVisible();
 await expect(summary.getByAltText('')).toHaveCount(0);
 await expect(summary.getByText('Open to requests')).toBeVisible();
 await page.screenshot({ path: testInfo.outputPath('expert-host-mobile.png'), fullPage: true });
 expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('Pip uses current matches locally and lets a member open Messages on the same page', async ({ page }) => {
 await signIn(page, 'premium');
 const at = '2030-01-09T09:15:00Z';
 const chat = { id: 'pip-network', kind: 'helper', title: 'Discover experts', href: null, created_at: at, updated_at: at };
 const matches = { ...network, access: 'enabled', experts: [{ ...expert, name: 'Casey Analyst', skills: [skills[0]] }],
  goal_role: 'Junior Data Analyst', goal_available: true, expert_inbox: false, expert_application_status: 'none',
  recommendations: [{ expert_id: expert.id, role_match: true, field_match: true, matched_skills: [skills[0]] }], recommendation: null, bookings: [] };
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: matches }));
 await page.route('**/api/v1/socials/expert-application/status', route => route.fulfill({ json: { status: 'none' } }));
 await page.route('**/api/v1/career/pip/route', route => {
  expect(route.request().postDataJSON()).toEqual({ path: '/chats-socials', message: 'Who should I talk to?', chat_id: null, time_zone: expect.any(String), turn_id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) });
  const destination = { kind: 'page', target: 'expert_matches', href: '/chats-socials?tab=discover', label: 'Discover experts' };
  return route.fulfill({ json: { chat, reply: 'Browse the directory.', offer: null, actions: [], destination } });
 });
 await page.goto('/chats-socials?tab=saved');
 await page.getByRole('button', { name: 'Open Pip' }).click();
 const panel = page.getByRole('region', { name: 'Ask Pip for help' });
 await panel.getByRole('button', { name: 'Who should I talk to?' }).click();
 await expect(panel).toContainText('Junior Data Analyst');
 await expect(panel).toContainText('Casey can discuss SQL.');
 await expect(panel.getByRole('button', { name: 'View Casey’s profile' })).toBeVisible();
 await expect(panel.getByRole('button', { name: 'Where are my messages?' })).toBeVisible();
 await panel.getByRole('button', { name: 'Message Casey' }).click();
 await expect(panel).toBeHidden();
 await expect(page).toHaveURL(/chats-socials\?tab=messages&to=analyst$/);
 await expect(page.getByRole('heading', { name: 'Say hello to Casey' })).toBeVisible();
 await expect(page.getByRole('textbox', { name: 'Write a message' })).toBeEmpty();
});

test('review selected CV experience, crop a private photo and publish only the edited profile', async ({ page }, testInfo) => {
 await signIn(page, 'free');
 await page.setViewportSize({ width: 390, height: 844 });
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: {
  ...network, access: 'locked', experts: [], bookings: [], recommendation: null, expert_inbox: false, expert_application_status: 'none',
 } }));
 const experience = { role: 'Analyst', company: 'Example Studio', dates: '2022 – 2024', description: 'A'.repeat(999) + '📊' };
 const other = { ...experience, role: 'Intern', description: 'x'.repeat(121) };
 await page.route('**/api/v1/cv/network-experience', route => route.fulfill({ json: { experiences: [other, experience] } }));
 let profile = { ...ownProfile };
 let writes = 0;
 await page.route('**/api/v1/socials/profile', route => {
  if (route.request().method() === 'PUT') {
   const body = route.request().postDataJSON();
   expect(body.expected_version).toBe(profile.version);
   expect(body.photo).toMatch(/^data:image\/jpeg;base64,/);
   expect(body.experiences).toEqual([{ ...experience, role: writes === 0 ? 'Data Analyst' : 'Reporting Analyst' }]);
   expect(body.discoverable).toBe(true);
   expect(body.adult_attested).toBe(true);
   profile = { ...profile, ...body, version: profile.version + 1 };
   writes++;
  }
  return route.fulfill({ json: profile });
 });
 await page.goto('/chats-socials');
 await page.getByRole('link', { name: 'My profile', exact: true }).click();
 await expect(page).toHaveURL(/chats-socials\/profile$/);
 await expect(page.getByLabel('Show my profile in Discover')).not.toBeChecked();
 await page.getByLabel('Headline').fill('Analytics lead');
 await page.getByRole('button', { name: 'Review', exact: true }).first().click();
 const dialog = page.getByRole('dialog');
 await expect(dialog.getByText('121/1000')).toBeVisible();
 await expect(dialog.getByLabel('Description')).toHaveValue(other.description);
 await page.keyboard.press('Escape');
 await page.getByRole('button', { name: 'Review', exact: true }).last().click();
 await dialog.getByLabel('Job title').fill('Data Analyst');
 await expect(dialog.getByText('1000/1000')).toBeVisible();
 await dialog.getByLabel('Description').fill(experience.description + 'x');
 await expect(dialog.getByText(/1001\/1000.*Shorten the description/)).toBeVisible();
 await expect(dialog.getByRole('button', { name: 'Use experience' })).toBeDisabled();
 await expect(dialog.getByLabel('Description')).toHaveValue(experience.description + 'x');
 await dialog.getByLabel('Description').fill(experience.description);
 await dialog.getByRole('button', { name: 'Use experience' }).click();
 await page.getByRole('button', { name: 'Add photo' }).click();
 const image = await page.evaluate(() => {
  const canvas = document.createElement('canvas');
  canvas.width = 610;
  canvas.height = 450;
  return canvas.toDataURL().split(',')[1];
 });
 await dialog.getByLabel('Upload a photo').setInputFiles({ name: 'large.png', mimeType: 'image/png', buffer: Buffer.alloc(2 * 1024 * 1024 + 1) });
 await expect(dialog.getByText('Choose a JPEG, PNG or WebP up to 2 MB.')).toBeVisible();
 await dialog.getByLabel('Upload a photo').setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64') });
 await dialog.getByLabel('Zoom').press('ArrowRight');
 await dialog.getByRole('button', { name: 'Use photo' }).click();
 await expect(dialog).toHaveCount(0);
 await page.getByRole('button', { name: 'Preview card' }).click();
 await expect(dialog.getByText('Data Analyst at Example Studio')).toBeVisible();
 await expect(dialog.getByText(experience.description)).toBeHidden();
 await dialog.getByRole('button', { name: 'Show description' }).click();
 await expect(dialog.getByText(experience.description)).toBeVisible();
 await dialog.getByRole('button', { name: 'Close' }).click();
 expect(writes).toBe(0);
 await page.getByLabel('Show my profile in Discover').check();
 await expect(page.getByRole('button', { name: 'Save profile' })).toBeDisabled();
 await expect(page.locator('.member-status')).toHaveText('Discovery is off. Save to turn it on.');
 const reminder = page.getByRole('button', { name: /Confirm you’re 18/ });
 await reminder.press('Enter');
 await expect(page.getByLabel('I confirm I am 18 or older')).toBeFocused();
 expect(writes).toBe(0);
 await page.screenshot({ path: testInfo.outputPath('profile-visibility-390.png') });
 await page.getByLabel('I confirm I am 18 or older').check();
 await page.getByRole('button', { name: 'Save profile' }).click();
 await expect(page.getByRole('status').filter({ hasText: 'Changes saved' })).toBeVisible();
 await page.reload();
 await expect(page.getByLabel('Show my profile in Discover')).toBeChecked();
 await expect(page.getByLabel('Headline')).toHaveValue('Analytics lead');
 await expect(page.getByText('Data Analyst at Example Studio').first()).toBeVisible();
 expect(writes).toBe(1);
 await page.getByRole('button', { name: 'Edit', exact: true }).click();
 await expect(dialog.getByLabel('Description')).toHaveValue(experience.description);
 await dialog.getByLabel('Job title').fill('Reporting Analyst');
 await dialog.getByRole('button', { name: 'Use experience' }).click();
 await page.getByRole('button', { name: 'Save profile' }).click();
 await expect(page.getByRole('status').filter({ hasText: 'Changes saved' })).toBeVisible();
 await page.reload();
 await page.getByRole('button', { name: 'Edit', exact: true }).click();
 await expect(dialog.getByLabel('Job title')).toHaveValue('Reporting Analyst');
 await expect(dialog.getByLabel('Description')).toHaveValue(experience.description);
 expect(writes).toBe(2);
});

test('relevant members can be saved and connected with independently of expert bookings', async ({ page }) => {
 await signIn(page, 'premium');
 const member = { ...ownProfile, id: 'member_peer', name: 'Sam Example', headline: 'Team lead', experiences: [
  { role: 'Analyst', company: 'Sample Bank', dates: '2020 – 2022', description: 'Worked on data.' },
 ] };
 const state: SocialsWorkspace = {
  ...network, access: 'enabled', goal_available: true, goal_role: 'Analyst', goal_company: 'Sample Bank',
  experts: [expert], members: [member], bookings: [], expert_inbox: false, expert_application_status: 'none', recommendation: null,
 };
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: state }));
 await page.route('**/api/v1/socials/experts/member_peer/saved', route => {
  state.saved_members = [member];
  state.saved_expert_ids = [member.id];
  return route.fulfill({ json: { saved: true } });
 });
 await page.route('**/api/v1/socials/experts/member_peer/connection', route => {
  expect(route.request().postDataJSON()).toMatchObject({ action: 'request', expected_version: 0 });
  state.connected_members = [member];
  state.connections = [{ id: 'peer-request', expert_id: member.id, version: 1, status: 'pending' }];
  return route.fulfill({ json: state.connections[0] });
 });
 await page.goto('/chats-socials');
 const matches = page.getByRole('region', { name: 'People with relevant experience' });
 await expect(matches.getByText(/Analyst at Sample Bank/)).toBeVisible();
 await matches.getByRole('button', { name: 'Sam Example', exact: true }).click();
 const dialog = page.getByRole('dialog', { name: 'Member profile' });
 await expect(dialog.getByText('Worked on data.')).toBeHidden();
 await dialog.getByRole('button', { name: 'Show description' }).click();
 await expect(dialog.getByText('Worked on data.')).toBeVisible();
 await expect(dialog.getByText('Request a chat')).toHaveCount(0);
 await dialog.getByRole('button', { name: 'Save Sam Example' }).click();
 await expect(dialog.getByRole('button', { name: 'Remove Sam Example from saved' })).toBeVisible();
 await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
 await expect(dialog.getByRole('link', { name: 'Requested' })).toBeVisible();
 await page.keyboard.press('Escape');
 await page.getByRole('link', { name: 'Saved', exact: true }).click();
 await expect(page.getByText('Sam Example')).toBeVisible();
 await page.getByRole('link', { name: 'My connections' }).click();
 await expect(page.getByRole('button', { name: 'Withdraw request' })).toBeVisible();
});

test('both editors keep manual experience and photo replacements local until saved', async ({ page }, testInfo) => {
 await signIn(page, 'free');
 await page.emulateMedia({ reducedMotion: 'reduce' });
 const original = await page.evaluate(() => document.createElement('canvas').toDataURL('image/jpeg'));
 const member = { ...ownProfile, photo: original, name: 'Synthetic Member', version: 3 };
 const writes: string[] = [];
 page.on('request', request => {
  if (['PUT', 'PATCH'].includes(request.method())) writes.push(new URL(request.url()).pathname);
 });
 await page.route('**/api/v1/profile/school-categories', route => route.fulfill({ json: [{ id: 'university', label: 'University' }] }));
 await page.route('**/api/v1/profile/planning-inputs*', route => route.fulfill({ json: {
  profile_version: 1, planning_revision: 1, ready: false, issues: [], availability_periods: [],
 } }));
 await page.route('**/api/v1/profile', route => route.fulfill({ json: {
  version: 1, onboarding_complete: true, occupational_status: 'employed', school_category: null, education: {},
 } }));
 await page.route('**/api/v1/socials/profile', route => route.fulfill({ json: member }));
 let cvFails = true;
 await page.route('**/api/v1/cv/network-experience', route => cvFails
  ? route.fulfill({ status: 503, json: { detail: 'Unavailable' } })
  : route.fulfill({ json: { experiences: [] } }));
 for (const path of ['/chats-socials/profile', '/profile/edit']) {
  cvFails = true;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path);
  await expect(page.getByRole('textbox', { name: 'Display name' })).toHaveCount(1);
  const retry = page.getByRole('button', { name: 'Retry CV suggestions' });
  await expect(retry).toBeVisible();
  await page.getByRole('button', { name: 'Add experience' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Job title').fill('Analytics intern');
  await dialog.getByRole('button', { name: 'Use experience' }).click();
  await expect(page.getByText('Analytics intern', { exact: true })).toBeVisible();
  cvFails = false;
  await retry.click();
  await expect(page.getByText('Checking your selected CV…')).toHaveCount(0);
  await expect(retry).toHaveCount(0);
  await page.getByRole('button', { name: 'Change photo' }).click();
  await dialog.getByLabel('Upload a photo').setInputFiles({
   name: 'replacement.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(original.split(',')[1], 'base64'),
  });
  await dialog.getByRole('button', { name: 'Use photo' }).click();
  const avatar = page.locator('.member-editor img.network-avatar');
  await expect(avatar).not.toHaveAttribute('src', original);
  await page.getByRole('button', { name: 'Undo photo change' }).click();
  await expect(avatar).toHaveAttribute('src', original);
  await page.getByLabel('Display name', { exact: true }).fill('A'.repeat(80));
  await page.getByLabel('Show my profile in Discover').check();
  const bar = page.locator('.member-bar, .profile-editor-actions');
  await expect(bar.getByRole('button', { name: /^Save/ })).toBeDisabled();
  async function checkBar(width: number) {
   expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
   const pip = await page.getByRole('button', { name: 'Open Pip', exact: true }).boundingBox();
   const footer = await bar.boundingBox();
   expect(footer!.x + footer!.width).toBeLessThanOrEqual(pip!.x);
   for (const button of await bar.getByRole('button').all()) {
    const box = await button.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(pip!.x);
    expect(box!.height).toBeGreaterThanOrEqual(44);
   }
   if (width <= 820) {
    const tabs = await page.getByRole('navigation', { name: 'Main sections' }).boundingBox();
    expect(footer!.y + footer!.height).toBeLessThanOrEqual(tabs!.y);
    expect(pip!.y + pip!.height).toBeLessThanOrEqual(tabs!.y);
   }
  }
  for (const width of [360, 390, 768, 1280, 375]) {
   await page.setViewportSize({ width, height: width === 375 ? 667 : 844 });
   await page.getByLabel('Headline').scrollIntoViewIfNeeded();
   await checkBar(width);
   if (width === 360 || width === 1280) await page.screenshot({ path: testInfo.outputPath(`${path.endsWith('edit') ? 'combined' : 'member'}-${width}.png`) });
  }
  await bar.getByRole('button', { name: /Confirm you’re 18/ }).click();
  const age = page.getByLabel('I confirm I am 18 or older');
  await expect(age).toBeFocused();
  await checkBar(375);
  await age.check();
  await expect(bar.getByRole('button', { name: /^Save/ })).toBeEnabled();
  await checkBar(375);
  await page.screenshot({ path: testInfo.outputPath(`${path.endsWith('edit') ? 'combined' : 'member'}-age-375.png`) });
  await page.getByRole('button', { name: 'Preview card' }).click();
  await expect(dialog.getByText('Analytics intern', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Preview card' })).toBeFocused();
  if (path.endsWith('profile')) await page.getByRole('button', { name: 'Discard' }).click();
  await page.reload();
  await expect(avatar).toHaveAttribute('src', original);
  await expect(page.getByLabel('Show my profile in Discover')).not.toBeChecked();
  await expect(page.getByText('Analytics intern', { exact: true })).toHaveCount(0);
  expect(writes).toEqual([]);
 }
});

test('removing the profile photo saves immediately, confirms with a toast and reports failures', async ({ page }) => {
 await signIn(page, 'free');
 await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: {
  ...network, access: 'locked', experts: [], bookings: [], recommendation: null, expert_inbox: false, expert_application_status: 'none',
 } }));
 let profile = { ...ownProfile, photo: 'data:image/jpeg;base64,AA==', headline: 'Saved headline' };
 let fail = true;
 const writes: unknown[] = [];
 await page.route('**/api/v1/socials/profile', route => {
  if (route.request().method() === 'PUT') {
   const body = route.request().postDataJSON();
   if (fail) return route.fulfill({ status: 503, json: { detail: 'Unavailable' } });
   expect(body.headline).toBe('Saved headline');
   expect(body.discoverable).toBe(false);
   expect(body.expected_version).toBe(0);
   writes.push(body.photo);
   profile = { ...profile, ...body, version: profile.version + 1 };
  }
  return route.fulfill({ json: profile });
 });
 await page.goto('/chats-socials/profile');
 await page.getByLabel('Headline').fill('Unsaved headline');
 await page.getByLabel('Show my profile in Discover').check();
 await page.getByRole('button', { name: 'Remove saved photo now' }).click();
 await expect(page.getByRole('alert').filter({ hasText: 'Could not remove your photo' })).toBeVisible();
 await expect(page.getByRole('button', { name: 'Remove saved photo now' })).toBeVisible();
 fail = false;
 await page.getByRole('button', { name: 'Remove saved photo now' }).click();
 await expect(page.getByRole('status').filter({ hasText: 'Photo removed' })).toBeVisible();
 await expect(page.getByRole('button', { name: 'Add photo' })).toBeVisible();
 await expect(page.getByLabel('Headline')).toHaveValue('Unsaved headline');
 await expect(page.getByLabel('Show my profile in Discover')).toBeChecked();
 await page.getByRole('button', { name: 'Discard' }).click();
 await expect(page.getByLabel('Headline')).toHaveValue('Saved headline');
 await page.reload();
 await expect(page.getByRole('button', { name: 'Add photo' })).toBeVisible();
 expect(writes).toEqual([null]);
});

for (const viewport of [{ width: 360, height: 760 }, { width: 1280, height: 900 }]) {
 test(`the edit expert profile dialog keeps its controls inside the dialog at ${viewport.width}px`, async ({ page }) => {
  await page.setViewportSize(viewport);
  await signIn(page);
  await page.route('**/api/v1/socials/workspace', route => route.fulfill({ json: {
   ...network, access: 'locked', experts: [], recommendation: null, bookings: [], expert_inbox: true, expert_application_status: 'approved',
  } }));
  await page.route('**/api/v1/socials/expert/requests', route => route.fulfill({ json: [] }));
  await page.goto('/chats-socials?tab=expert#expert-inbox');
  await page.getByRole('button', { name: 'Edit expert profile' }).click();
  const dialog = page.getByRole('dialog');
  await page.getByLabel('Add your own skill').fill('Prompt design');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const box = await dialog.boundingBox();
  for (const control of [page.getByLabel('Add your own skill'), page.getByRole('button', { name: 'Add', exact: true }), page.getByRole('button', { name: 'Save expert profile' })]) {
   await control.scrollIntoViewIfNeeded();
   const inner = await control.boundingBox();
   expect(inner!.x).toBeGreaterThanOrEqual(box!.x);
   expect(inner!.x + inner!.width).toBeLessThanOrEqual(box!.x + box!.width);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
 });
}
