import { test, expect, type Page } from '@playwright/test';

const versions = { terms_version: '2026-12-15-beta-network', privacy_version: '2026-12-17-beta-analytics' };
async function acceptLegalDocuments(page: Page) {
 for (const box of [/13 or older/, /I have read the Privacy Policy/]) {
  await page.getByRole('checkbox', { name: box }).check();
 }
}

test('registration submits the versions displayed even if Profile advertises newer documents', async ({ page }) => {
 const reload = 'These documents changed. Reload to read the latest versions.';
 const errors: string[] = [];
 page.on('pageerror', error => errors.push(error.message));
 await page.route('**/api/v1/profile/auth-config', route => route.fulfill({
  json: { mode: 'email', terms_version: 'new-terms', privacy_version: 'new-privacy' },
 }));
 await page.route('**/api/v1/profile/school-categories', route => route.fulfill({ json: [] }));
 await page.route('**/api/v1/profile/auth/attempts', route => route.fulfill({ json: { nonce: 'synthetic' } }));
 await page.route('**/api/v1/profile/auth/complete', route => route.fulfill({ status: 422, json: { detail: reload } }));
 const documents = [
  ['terms', 'Terms of Service', versions.terms_version],
  ['privacy', 'Privacy Policy', versions.privacy_version],
 ] as const;
 for (const [path, , version] of documents) {
  await page.goto('/' + path);
  await expect(page.getByText('Version ' + version, { exact: false })).toBeVisible();
 }
 await page.setViewportSize({ width: 390, height: 844 });
 await page.goto('/register');
 for (const [, title, version] of documents) {
  const button = page.getByRole('button', { name: title });
  await button.click();
  const dialog = page.getByRole('dialog', { name: title });
  await expect(dialog).toContainText('Version ' + version);
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
 }
 await page.getByLabel('Email address').fill('reader@example.test');
 await page.getByLabel('Password', { exact: true }).fill('Synthetic passphrase 2026!');
 await page.getByLabel('Confirm password', { exact: true }).fill('Synthetic passphrase 2026!');
 await acceptLegalDocuments(page);
 const submitted = page.waitForRequest('**/api/v1/profile/auth/complete');
 await page.getByRole('button', { name: 'Create account', exact: true }).click();
 expect((await submitted).postDataJSON().legal).toEqual({ ...versions, marketing_emails: false });
 await expect(page.getByRole('main').getByRole('alert')).toContainText(reload);
 await expect(page).toHaveURL(/\/register$/);
 expect(errors).toEqual([]);
});

test('dark entry actions change colour on hover and keep readable labels', async ({ page, baseURL }) => {
 await page.context().addCookies([{ name: 'elo-theme', value: 'dark', url: baseURL! }]);
 await page.route('**/api/v1/profile/school-categories', route => route.fulfill({ json: [] }));
 await page.route('**/api/v1/profile/auth-config', route => route.fulfill({ json: { ...versions, mode: 'email', email_password_enabled: true } }));
 await page.goto('/');
 for (const name of ['Create account', 'Sign in']) {
  const action = page.getByRole('link', { name, exact: true });
  const colours = () => action.evaluate(element => {
   const { color, backgroundColor } = getComputedStyle(element);
   function luminance(rgb: string) {
    const [r, g, b] = rgb.match(/\d+/g)!.map(channel => {
     const value = Number(channel) / 255;
     return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
   }
   const text = luminance(color);
   const fill = luminance(backgroundColor);
   return { fill, contrast: (Math.max(text, fill) + 0.05) / (Math.min(text, fill) + 0.05) };
  });
  const resting = await colours();
  expect(resting.contrast).toBeGreaterThanOrEqual(4.5);
  await action.hover();
  await action.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
  const hovered = await colours();
  expect(hovered.fill).not.toBe(resting.fill);
  expect(hovered.contrast).toBeGreaterThanOrEqual(4.5);
 }
});

test('P09–P16 Google entry, OTP verification, initial setup, reload and logout', async ({ page }) => {
 let privateReads=0; let attempts=0; let completed=0; let nonce=''; let accessToken=''; let ended=false;
 const account={id:'synthetic-google',name:'Synthetic Google Account',provider:'google',email:'synthetic@example.test',email_verified:true,legal_acceptance_required:true};
 let profile={version:0,onboarding_complete:false,occupational_status:null,school_category:null,education_context:null,education_review_required:false,education:{}};
 await page.route('https://accounts.google.com/gsi/client', route=>route.fulfill({contentType:'application/javascript',body:`window.google={accounts:{id:{initialize:function(o){this.options=o;},renderButton:function(el){const b=document.createElement('button');b.textContent='Continue with Google (test)';b.onclick=()=>this.options.callback({credential:'verified-google-'+this.options.nonce});el.appendChild(b);},disableAutoSelect:function(){}}}};`}));
 await page.route('**/api/v1/profile**', route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/auth-config'))return route.fulfill({json:{...versions,mode:'google',google_enabled:true,email_password_enabled:true,email_verification_required:true}});
  if(path.endsWith('/school-categories'))return route.fulfill({json:[{id:'university',label:'University'}]});
  if(path.endsWith('/auth/attempts')){attempts++;nonce='synthetic-nonce-'+attempts;return route.fulfill({json:{nonce}});}
  if(path.endsWith('/auth/attempts/cancel'))return route.fulfill({json:{ok:true}});
  if(path.endsWith('/auth/complete')){
   const input=route.request().postDataJSON();expect(input.legal).toBeUndefined();expect(input.credential).toBe('verified-google-'+nonce);accessToken=input.session_token;expect(accessToken.length).toBeGreaterThanOrEqual(32);completed++;return route.fulfill({json:{verification_required:true,challenge_id:'synthetic-challenge',masked_email:'s***@example.test',expires_at:new Date(Date.now()+600000).toISOString(),resend_at:new Date(Date.now()+60000).toISOString()}});
  }
  if(path.endsWith('/legal/acceptance')){expect(route.request().postDataJSON()).toEqual(versions);account.legal_acceptance_required=false;return route.fulfill({json:{...versions,legal_acceptance_required:false,accepted_at:new Date().toISOString()}});}
  if(path.endsWith('/auth/verify-email')){expect(route.request().postDataJSON().code).toBe('123456');return route.fulfill({json:account});}
  if(route.request().method()==='PATCH'){
   expect(new URL(route.request().url()).searchParams.get('onboarding_draft')).toBe('true');
   profile={...profile,...route.request().postDataJSON(),version:profile.version+1};
   return route.fulfill({json:profile});
  }
  if(path.endsWith('/onboarding/complete')){profile={...profile,...route.request().postDataJSON(),version:profile.version+1,onboarding_complete:true};return route.fulfill({json:profile});}
  if(path.endsWith('/auth/logout')){ended=true;return route.fulfill({json:{ok:true}});}
  if(path.endsWith('/auth/session'))return route.fulfill({status:ended?401:200,json:ended?{detail:'Ended'}:account});
  if(path.endsWith('/companies')||path.endsWith('/industries'))return route.fulfill({json:[]});
  if(path.endsWith('/planning-inputs'))return route.fulfill({json:{profile_version:0,planning_revision:0,ready:false,issues:[],availability_periods:[]}});
  privateReads++;expect(route.request().headers()['x-elo-session']).toBe(accessToken);return route.fulfill({json:profile});
 });
 await page.goto('/');
 await expect(page.getByRole('link',{name:'Create account',exact:true})).toBeVisible();
 expect(privateReads).toBe(0);
 await page.setViewportSize({width:390,height:844});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.getByRole('link',{name:'Create account',exact:true}).click();
 await page.getByRole('button',{name:'Continue with Google (test)'}).click();
 await expect(page.getByRole('heading',{name:'Verify your email.'})).toBeVisible();
 expect(privateReads).toBe(0);
 await page.getByRole('textbox',{name:'Verification code'}).fill('123456');
 await page.getByRole('button',{name:'Verify email',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Agree to our terms.'})).toBeVisible();
 await acceptLegalDocuments(page);
 await page.getByRole('button',{name:'Continue to elo',exact:true}).click();
 await expect(page).toHaveURL(/\/onboarding$/);
 expect(completed).toBe(1);
 await page.reload();
 await expect(page.getByRole('heading',{name:'Where are you right now?'})).toBeVisible();
 await page.getByRole('button',{name:'Employed',exact:true}).click();
 await page.getByRole('textbox',{name:'Place of employment'}).fill('Synthetic company');
 await page.getByRole('button',{name:'Continue',exact:true}).click();
 await page.getByRole('textbox',{name:'Role',exact:true}).fill('Synthetic analyst');
 await page.getByRole('button',{name:'Continue',exact:true}).click();
 await page.getByRole('textbox',{name:'Industry',exact:true}).fill('Synthetic industry');
 await page.getByRole('button',{name:'Continue',exact:true}).click();
 await page.getByRole('button',{name:'No applicable previous education'}).click();
 await page.getByRole('button',{name:'Enter elo',exact:true}).click();
 await expect(page).toHaveURL(/\/dashboard$/);
 expect(completed).toBe(1);
 await expect(page.getByRole('dialog',{name:'Hi, I’m Pip.'})).toBeVisible();
 await page.getByRole('button',{name:'Skip tour'}).click();
 await expect(page).toHaveURL(/\/dashboard$/);
 await page.getByRole('navigation',{name:'Main sections'}).getByRole('button',{name:'More'}).click();
 await page.getByRole('button',{name:'Sign out',exact:true}).click();
 await expect(page).toHaveURL(/\/$/);
 await page.reload();
 await expect(page.getByRole('link',{name:'Create account',exact:true})).toBeVisible();
 await expect(page.getByText('Synthetic Google Account',{exact:true})).toHaveCount(0);
});

test('signed-out deep links and unavailable configuration never expose private UI',async({page})=>{
 await page.route('**/api/v1/profile**', route=>route.fulfill({status:503,json:{detail:'Connection unavailable'}}));
 await page.goto('/login?returnTo=https://outside.example.invalid');
 await expect(page.getByRole('main').getByRole('alert')).toContainText('We couldn’t reach your account');
 await expect(page.getByRole('button',{name:'Retry connection'})).toBeVisible();
 await expect(page.getByRole('button',{name:'Save background'})).toHaveCount(0);
 expect(page.url()).not.toContain('outside.example.invalid/');
});

test('email-only registration accepts a non-Gmail address and verifies OTP without Google', async ({page}) => {
 let googleRequests=0;
 const account={id:'synthetic-email',name:'Synthetic Account',provider:'email',email:'synthetic-user@outlook.com',email_verified:true};
 let registration:{email:string;password:string;session_token:string;credential?:string;legal?:object}|undefined;
 page.on('request', request=>{if(request.url().startsWith('https://accounts.google.com/'))googleRequests++;});
 await page.route('**/api/v1/profile**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/auth-config'))return route.fulfill({json:{...versions,mode:'email',google_enabled:false,email_password_enabled:true,email_verification_required:true}});
  if(path.endsWith('/auth/attempts'))return route.fulfill({json:{nonce:'synthetic-email-only-nonce'}});
  if(path.endsWith('/auth/attempts/cancel'))return route.fulfill({json:{ok:true}});
  if(path.endsWith('/auth/complete')){
   registration=route.request().postDataJSON();
   return route.fulfill({json:{verification_required:true,challenge_id:'synthetic-challenge',masked_email:'s***@outlook.com',expires_at:new Date(Date.now()+600000).toISOString(),resend_at:new Date(Date.now()+60000).toISOString()}});
  }
  if(path.endsWith('/auth/verify-email')){
   expect(route.request().postDataJSON().code).toBe('123456');
   return route.fulfill({json:account});
  }
  if(path.endsWith('/auth/session'))return route.fulfill({json:account});
  if(path.endsWith('/school-categories'))return route.fulfill({json:[]});
  return route.fulfill({json:{version:0,onboarding_complete:false,occupational_status:null,school_category:null,education_context:null,education_review_required:false,education:{}}});
 });
 await page.goto('/register');
 await expect(page.getByText('Or continue with Google')).toHaveCount(0);
 await page.getByRole('textbox',{name:'Email address'}).fill('synthetic-user@outlook.com');
 await page.getByLabel('Password',{exact:true}).fill('Synthetic passphrase 2026!');
 await page.getByLabel('Confirm password',{exact:true}).fill('Synthetic passphrase 2026!');
 await expect(page.getByRole('button',{name:'Create account',exact:true})).toBeDisabled();
 await acceptLegalDocuments(page);
 await page.getByRole('checkbox',{name:/news and offers/}).check();
 await page.getByRole('button',{name:'Create account',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Verify your email.'})).toBeVisible();
 await expect(page.getByText(/check your spam folder/i)).toBeVisible();
 expect(registration?.email).toBe('synthetic-user@outlook.com');
 expect(registration?.credential).toBeUndefined();
 expect(registration?.legal).toEqual({...versions,marketing_emails:true});
 await page.getByRole('textbox',{name:'Verification code'}).fill('123456');
 await page.getByRole('button',{name:'Verify email',exact:true}).click();
 await expect(page).toHaveURL(/\/onboarding$/);
 expect(googleRequests).toBe(0);
});

test('signing in with an unused email moves to create account with the email filled in', async ({page}) => {
 let attempts=0; const intents:string[]=[];
 await page.route('**/api/v1/profile**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/auth-config'))return route.fulfill({json:{...versions,mode:'email',google_enabled:false}});
  if(path.endsWith('/auth/attempts')){intents.push(route.request().postDataJSON().intent);return route.fulfill({json:{nonce:'synthetic-nonce-'+(++attempts)}});}
  if(path.endsWith('/auth/attempts/cancel'))return route.fulfill({json:{ok:true}});
  if(path.endsWith('/auth/complete'))return route.fulfill({status:404,json:{detail:'No account was found for this email address.'}});
  return route.fulfill({json:[]});
 });
 await page.goto('/login');
 await page.getByRole('textbox',{name:'Email address'}).fill('unused@example.test');
 await page.getByLabel('Password',{exact:true}).fill('Synthetic passphrase 2026!');
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 await expect(page).toHaveURL(/\/register$/);
 await expect(page.getByRole('textbox',{name:'Email address'})).toHaveValue('unused@example.test');
 await expect(page.getByText('You’re new here.')).toBeVisible();
 await expect(page.getByLabel('Password',{exact:true})).toBeFocused();
 await expect(page.getByLabel('Password',{exact:true})).toHaveValue('');
 await page.getByLabel('Password',{exact:true}).fill('Synthetic passphrase 2026!');
 await page.getByLabel('Confirm password',{exact:true}).fill('Synthetic passphrase 2026!');
 await acceptLegalDocuments(page);
 await expect(page.getByRole('button',{name:'Create account',exact:true})).toBeEnabled();
 expect(intents.at(-1)).toBe('register');
 await page.screenshot({path:'test-results/handoff.png',fullPage:true});
});

test('LinkedIn registration keeps the callback in the initiating tab, then asks for the legal documents and confirms only the name', async ({ page }) => {
 const state = 'synthetic-linkedin-state-for-this-attempt';
 const redirect = 'http://127.0.0.1:3000/linkedin-oauth.html';
 const url = 'https://www.linkedin.com/oauth/v2/authorization?' + new URLSearchParams({ state, redirect_uri: redirect });
 const account = { id: 'synthetic-linkedin', provider: 'linkedin', email: 'member@example.test',
  name: 'Synthetic Member', email_verified: true, name_confirmation_required: true, legal_acceptance_required: true };
 let completed = 0;
 let attempt: { flow_id: string; attempt_id: string };
 await page.context().route('https://www.linkedin.com/oauth/v2/authorization**', route => route.fulfill({
  status: 302, headers: { location: redirect + '?code=synthetic-code&state=' + state },
 }));
 await page.route('**/api/v1/profile**', route => {
  const path = new URL(route.request().url()).pathname;
  if (path.endsWith('/auth-config')) return route.fulfill({ json: { ...versions, mode: 'email', linkedin_enabled: true } });
  if (path.endsWith('/school-categories') || path.endsWith('/school-countries')) return route.fulfill({ json: [] });
  if (path.endsWith('/auth/attempts')) {
   const { flow_id, attempt_id } = route.request().postDataJSON();
   attempt = { flow_id, attempt_id };
   return route.fulfill({ json: { nonce: 'synthetic-nonce' } });
  }
  if (path.endsWith('/auth/linkedin/start')) {
   expect(route.request().postDataJSON()).toEqual(attempt);
   return route.fulfill({ json: { url, state } });
  }
  if (path.endsWith('/auth/complete')) {
   expect(route.request().postDataJSON()).toEqual({ ...attempt, session_token: expect.any(String),
    linkedin: { code: 'synthetic-code', state } });
   completed++;
   return route.fulfill({ json: { verification_required: true, challenge_id: 'synthetic', masked_email: 'm***@example.test',
    expires_at: new Date(Date.now() + 600000).toISOString(), resend_at: new Date(Date.now() + 60000).toISOString() } });
  }
  if (path.endsWith('/legal/acceptance')) {
   expect(route.request().postDataJSON()).toEqual(versions);
   account.legal_acceptance_required = false;
   return route.fulfill({ json: { ...versions, legal_acceptance_required: false, accepted_at: new Date().toISOString() } });
  }
  if (path.endsWith('/auth/verify-email') || path.endsWith('/auth/session')) return route.fulfill({ json: account });
  if (path.endsWith('/auth/onboarding-name')) {
   expect(route.request().postDataJSON()).toEqual({ name: 'My name' });
   expect(route.request().headers()['x-elo-session']).toBeTruthy();
   account.name = 'My name';
   account.name_confirmation_required = false;
   return route.fulfill({ json: { ok: true } });
  }
  expect(route.request().method()).toBe('GET');
  return route.fulfill({ json: { version: 0, onboarding_complete: false, occupational_status: null, education: {} } });
 });
 await page.goto('/register');
 const button = page.getByRole('button', { name: 'Continue with LinkedIn' });
 await expect(button).toBeEnabled();
 await button.click();
 await page.getByLabel('Verification code').fill('123456');
 await page.getByRole('button', { name: 'Verify email', exact: true }).click();
 await expect(page.getByRole('heading', { name: 'Agree to our terms.' })).toBeVisible();
 await acceptLegalDocuments(page);
 await page.getByRole('button', { name: 'Continue to elo', exact: true }).click();
 await expect(page).toHaveURL(/\/onboarding$/);
 await expect(page.getByLabel('Verified email')).toHaveValue(account.email);
 await expect(page.getByLabel('Verified email')).not.toBeEditable();
 await expect(page.getByLabel('Display name')).toHaveValue('Synthetic Member');
 await page.getByLabel('Display name').fill(' My name ');
 await page.getByRole('button', { name: 'Continue', exact: true }).click();
 await expect(page.getByRole('heading', { name: 'Where are you right now?' })).toBeVisible();
 await page.reload();
 await expect(page.getByRole('button', { name: 'Student', exact: true })).toBeVisible();
 expect(completed).toBe(1);
});
