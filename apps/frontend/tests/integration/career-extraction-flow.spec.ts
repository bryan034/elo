import {test,expect} from '@playwright/test';
import {createLocalAccount,fillCurrentEmployment,skipFirstTour} from './account-helpers';

const enabled=process.env.CAREER_FLOW_E2E==='1';
const source='Synthetic ExampleCo is hiring a Software Engineer Intern. The role is in Singapore. Build Python APIs. Python is required. Git is preferred. A computing diploma is required. Apply by 31 December 2026.';

test.describe('Career extraction through real services',()=>{
 test.skip(!enabled,'Run only through the isolated run-career-flow.py harness.');
 test.setTimeout(600_000);

 test('extracts, saves, researches, answers, edits and restores the canonical goal',async({page})=>{
  const account=await createLocalAccount(page,'Synthetic career extraction account');
  await page.getByRole('button',{name:'Employed',exact:true}).click();await fillCurrentEmployment(page);
  await page.getByRole('button',{name:'No applicable previous education'}).click();
  await page.getByRole('button',{name:'Enter elo',exact:true}).click();
  await skipFirstTour(page);
  await page.goto('/career-goal/job-description?new=1');
  await page.getByRole('tab',{name:'Upload document'}).click();
  await page.getByLabel('Job description document',{exact:true}).setInputFiles({name:'synthetic-role.txt',mimeType:'text/plain',buffer:Buffer.from(source)});
  await expect(page.getByRole('textbox',{name:'Review and edit the preview'})).toHaveValue(source);
  await page.getByRole('button',{name:'Extract career goal'}).click();
  await expect(page).toHaveURL(/\/career-goal\/chat\?source=jd$/);
  await Promise.race([
   expect(page.getByRole('log')).toContainText('Ask me anything about this goal set!',{timeout:180_000}),
   page.getByRole('log').getByRole('alert').waitFor({state:'visible',timeout:180_000}).then(async()=>{
    throw new Error('Career extraction failed: '+await page.getByRole('log').getByRole('alert').innerText());
   }),
  ]);
  await expect(page.locator('.goal-chat-header')).toContainText('Software Engineer');
  const workspace=async()=>(await account.get('/api/v1/career/workspace')).json();
  const initial=await workspace();
  expect(initial).toMatchObject({phase:'ready',research_id:expect.any(String)});
  const before=await (await account.get('/api/v1/career/goals/current')).json();
  expect(before.goal).toMatchObject({company:'Synthetic ExampleCo',location:'Singapore',employment_type:'internship',
   job_dates:[{kind:'application_deadline',text:'31 December 2026',date:'2026-12-31'}]});
  expect(before.goal.skills).toEqual(expect.arrayContaining([expect.objectContaining({name:'Python',priority:'required',origin:'employer'}),expect.objectContaining({name:'Git',priority:'preferred',origin:'employer'})]));
  expect(before.goal.non_skill_requirements).toEqual(expect.arrayContaining([expect.objectContaining({category:'qualification',priority:'required'})]));
  expect(before.goal).not.toHaveProperty('source_text');
  const notice=page.getByRole('dialog').filter({hasText:'research on Software Engineer Intern'});
  await expect(notice).toBeVisible();
  await notice.getByRole('button',{name:'Got it',exact:true}).click();
  await expect(notice).toBeHidden();
  const box=page.getByRole('textbox',{name:'Message Pip'});
  await box.fill('Which skills are required and preferred?');await page.getByRole('button',{name:'Send message'}).click();
  await expect(page.locator('.agent-exchange .assistant').last()).toContainText('Python',{timeout:180_000});
  await expect(page.locator('.agent-exchange .assistant').last()).toContainText('Git');
  await expect(page.getByRole('button',{name:'Send message'})).toBeDisabled();
  await box.fill('Change the location to London.');await page.getByRole('button',{name:'Send message'}).click();
  await expect.poll(async()=>((await (await account.get('/api/v1/career/goals/current')).json()).goal.location),{timeout:180_000}).toBe('London');
  const edited=await (await account.get('/api/v1/career/goals/current')).json();
  expect(edited.goal._id).toBe(before.goal._id);expect(edited.goal.version).toBeGreaterThan(before.goal.version);
  expect(edited.goal.skills).toEqual(before.goal.skills);expect(edited.goal.job_dates).toEqual(before.goal.job_dates);
  await page.reload();
  await expect(page.getByRole('textbox',{name:'Message Pip'})).toBeVisible({timeout:180_000});
  await expect(page.getByRole('log').getByRole('alert')).toHaveCount(0);
  const refreshed=await workspace();
  expect(refreshed).toMatchObject({phase:'ready',research_id:expect.any(String),error:null});
  expect(refreshed.research_id).not.toBe(initial.research_id);
  const restored=await (await account.get('/api/v1/career/goals/current')).json();expect(restored.goal).toEqual(edited.goal);
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:test.info().outputPath('career-fixture.png'),fullPage:true});
  const noOwner=await page.request.get('/api/v1/career/goals/current');expect(noOwner.status()).toBe(401);
  const plan=await page.request.put('/api/v1/profile/dev/account-type',{headers:account.headers,data:{account_type:'premium'}});
  expect(plan.ok()).toBeTruthy();
  expect((await plan.json()).account_type).toBe('premium');
  await page.goto('/career-goal/job-description?new=1');
  const input=page.getByRole('textbox',{name:'Job description',exact:true});
  const malformed=source+' Synthetic malformed output.';
  await input.fill(malformed);
  await page.getByRole('button',{name:'Extract career goal'}).click();
  const progress=page.getByRole('region',{name:'Skills needed'});
  await expect(progress.getByRole('alert')).toContainText('We couldn’t read a career goal from this description',{timeout:30_000});
  await expect(progress.getByRole('button',{name:/Retry: Work out the skills needed/})).toBeEnabled();
  const unchanged=await (await account.get('/api/v1/career/goals/current')).json();expect(unchanged.goal).toEqual(edited.goal);
  await page.getByRole('button',{name:'← Career Goal',exact:true}).click();
  await expect(input).toHaveValue(malformed);
  await page.getByRole('link',{name:/back to Career Goal/i}).click();
  await page.getByRole('alertdialog',{name:'Leave this page?'}).getByRole('button',{name:'Leave',exact:true}).click();
  await expect(page.getByRole('heading',{name:/Software Engineer/})).toBeVisible();
 });
});
