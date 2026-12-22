import {careerFixture,expectGoalFindings,jdTasks,test} from './career-fixture';
import {mockEmptyConversation} from '../fixtures/cv-ui';
import {policy,emptyDeclarations} from '../fixtures/cv';
import {expect} from '@playwright/test';

test('saved briefing accordions, guided refinement, replacement and CV handoff on desktop and mobile',async({page},testInfo)=>{
 await mockEmptyConversation(page);
 await page.route('**/api/v1/profile/capabilities',route=>route.fulfill({json:emptyDeclarations}));
 await page.route('**/api/v1/cv{,/**}',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/skills-profile'))return route.fulfill({json:{version:0,status:'empty',saved_at:null,areas:{},entries:[]}});
  if(path.endsWith('/policy'))return route.fulfill({json:policy});
  if (path === '/api/v1/cv/skills') return route.fallback();
  if(path==='/api/v1/cv')return route.fulfill({json:{cvs:[],selection:{cv_id:null,version:0}}});
  return route.fallback();
 });
 await page.addInitScript(()=>{localStorage.setItem('elo.access-epoch','1');sessionStorage.setItem('elo.session',JSON.stringify({marker:'synthetic-session',epoch:'1'}));});
 await page.route('**/api/v1/profile**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/capabilities'))return route.fallback();
  if(path.endsWith('/auth-config'))return route.fulfill({json:careerFixture(route.request().url(),{mode:'email',google_enabled:false})});
  if(path.endsWith('/auth/session'))return route.fulfill({json:careerFixture(route.request().url(),{id:'synthetic-account',name:'Synthetic User',email_verified:true,provider:'email'})});
  return route.fulfill({json:careerFixture(route.request().url(),{version:1,onboarding_complete:true,occupational_status:'employed',education:{}})});
 });
 let currentRole='Backend Software Engineer',researching=true,edits=0,extractions=0;
 const state=()=>{
  const extraction={role:currentRole,field:'Software Engineering',company:'Example Technologies',location:'Singapore',seniority_level:'Entry level',job_url:null,summary:'Build and maintain backend services, APIs and reliable data systems.',responsibilities:['Build APIs and services','Collaborate with product teams'],skills:[{item_id:'python',name:'Python',category:'Technical',priority:'required',origin:'employer',evidence:'Python is required.'},{item_id:'team',name:'Teamwork',category:'Transferable',priority:'preferred',origin:'employer'}],non_skill_requirements:[{requirement_id:'degree',category:'qualification',description:'Degree in a related discipline',priority:'preferred',evidence:'Degree in a related discipline',group_id:null,group_operator:'all',origin:'employer'}]};
  return {session_id:'000000000000000000000001',revision:edits+1,kind:'jd',phase:researching?'researching':'ready',review:{review_id:'000000000000000000000002',version:edits+1,target_type:'specific_job',extraction,requirements_need_review:false},research:researching?null:{_id:'000000000000000000000003',version:1,last_researched_at:'2026-10-26T00:00:00Z',research_status:'succeeded',process:{round_count:null,stages:[{name:'Technical interview',assessment_type:'Coding exercise'}]},skills:[{name:'SQL joins',interview_stage:'Technical interview',assessment_type:'SQL exercise',source_ids:['s1'],question_patterns:[]}],sources:[{source_id:'s1',platform:'web',title:'Public interview report',url:'https://example.test/report',evidence:'Candidates report an SQL assessment.',reliability:'anecdotal',role_match:'related'}]},current:{selection_version:edits+1,goal:null},coverage:[{platform:'web',status:'succeeded',useful_sources:1,target_sources:3,limit_reached:true}],error:null,retry_after:null};
 };
 await page.route('**/api/v1/career/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/context/assessment'))return route.fulfill({json:careerFixture(route.request().url(),{status:'no_cv',cv_uploaded:false,skills_evaluated:false})});
  if(path.endsWith('/workspace/jd')){extractions++;currentRole='Data Engineer';return route.fulfill({json:careerFixture(route.request().url(),state())});}
  if(path.endsWith('/workspace/messages')){edits++;return route.fulfill({json:careerFixture(route.request().url(),{reply:edits===1?'Which part would you like to change: your role, skills or location?':'Your goal has been updated.',edit_status:'clarifying'})});}
  return route.fulfill({json:careerFixture(route.request().url(),{...state(),tasks:researching?jdTasks('research'):[]})});
 });
 await page.goto('/career-goal');
 await expect(page.getByRole('heading',{level:1,name:'Backend Software Engineer'})).toBeVisible();
 for(const width of [1440,390]){await page.setViewportSize({width,height:1000});await page.screenshot({path:testInfo.outputPath(`career-goal-${width}.png`),fullPage:true});}
 await page.setViewportSize({width:1280,height:900});
 await expect(page.getByRole('heading',{name:'Backend Software Engineer'})).toBeVisible();
 const checklist=page.getByRole('list',{name:'Skills needed tasks'});
 await expect(checklist.getByRole('listitem').filter({hasText:'Research the role, in progress'})).toHaveAttribute('aria-current','step');
 await expect(page.locator('#priorities-title')).toHaveCount(0);
 await expect(page.locator('.evaluate-banner')).toHaveCount(0);
 await expect(page.getByRole('textbox',{name:'Job description'})).toHaveCount(0);
 await expect(page.getByRole('complementary',{name:'Your starting point'})).toHaveCount(0);
 await page.getByRole('navigation',{name:'Career goal pages'}).getByRole('link',{name:'About the role'}).click();
 await expect(page.getByRole('region',{name:'Getting in'})).toContainText('Degree in a related discipline');
 researching=false;
 await page.getByRole('navigation',{name:'Career goal pages'}).getByRole('link',{name:'Skills needed'}).click();
 await expect(page.locator('#priorities-title')).toHaveText('Skills needed');
 await expect(checklist).toHaveCount(0);
 await expect(page.getByText('Python',{exact:true})).toBeVisible();
 await page.getByText('Teamwork',{exact:true}).click();
 await expect(page.locator('.ws-sk-more:visible').getByText('This skill hasn’t been compared with your Skills Profile yet.',{exact:true})).toBeVisible();
 await page.getByRole('navigation',{name:'Career goal pages'}).getByRole('link',{name:'Interview preparation'}).click();
 await expect(page.locator('#interview-preparation')).toContainText('Technical interview · Coding exercise');
 await page.screenshot({path:test.info().outputPath('goal-overview-desktop.png'),fullPage:true});
 await page.setViewportSize({width:390,height:844});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:test.info().outputPath('goal-overview-mobile.png'),fullPage:true});
 await page.getByRole('link',{name:'Refine goal',exact:true}).click();
 await expect(page.getByRole('log')).toContainText('What would you like to change in your career goal');
 await page.getByRole('textbox',{name:'Message Pip'}).fill('Help me refine my goal');
 await page.getByRole('button',{name:'Send message'}).click();
 await expect(page.getByRole('log')).toContainText('Which part would you like to change');
 await page.getByRole('button',{name:'← Career Goal'}).click();
 await expect(page.getByRole('heading',{name:'Backend Software Engineer'})).toBeVisible();
 await page.getByRole('button', { name: 'Manage goal' }).click();
 await expect(page.getByRole('button', { name: 'Delete goal' })).toBeVisible();
 await page.getByRole('button',{name:/Set a new goal/}).click();
 await expect(page.getByRole('heading',{level:1,name:'Where are you headed?'})).toBeVisible();
 await expect(page.getByRole('link',{name:'← Back to saved goal'})).toHaveAttribute('href','/career-goal');
 await page.getByRole('link',{name:'I have a specific job to apply for'}).click();
 await expect(page).toHaveURL(/\/career-goal\/job-description\?new=1$/);
 expect(extractions).toBe(0);
 await page.getByRole('textbox',{name:'Job description',exact:true}).fill('A Data Engineer builds data pipelines. Python is required.');
 await page.getByRole('button',{name:'Extract career goal'}).click();
 await expect(page).toHaveURL(/\/career-goal\/chat\?source=jd$/);
 await expectGoalFindings(page.getByRole('log'),'Data Engineer');
 await page.getByRole('button',{name:'← Career Goal',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Data Engineer',exact:true})).toBeVisible();
 expect(extractions).toBe(1);
 await page.reload();await expect(page.getByRole('heading',{name:'Data Engineer',exact:true})).toBeVisible();
 await expect(page.locator('.evaluate-banner')).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Evaluate skills'})).toHaveCount(0);
 await page.goto('/cv');
 await expect(page).toHaveURL(/\/cv$/);
 await expect(page.getByRole('heading',{name:'Skills Profile',exact:true})).toBeVisible();
 await expect(page.getByRole('heading',{name:'Upload your CV'})).toBeVisible();
 await expect(page.getByRole('textbox',{name:'Message Pip'})).toHaveCount(0);
 await expect(page.getByLabel('CV document',{exact:true})).toBeEnabled();
});

test('the grouped skill list supports keyboard disclosure, long lists, confirmed layout and small screens',async({page})=>{
 await page.addInitScript(()=>{localStorage.setItem('elo.access-epoch','1');sessionStorage.setItem('elo.session',JSON.stringify({marker:'synthetic-session',epoch:'1'}));});
 await page.route('**/api/v1/profile**',route=>{
  const path=new URL(route.request().url()).pathname;
  const value=path.endsWith('/auth-config')?{mode:'email',google_enabled:false}:path.endsWith('/auth/session')?{id:'synthetic-account',name:'Synthetic User',email_verified:true,provider:'email'}:{version:1,onboarding_complete:true,occupational_status:'employed',education:{}};
  return route.fulfill({json:careerFixture(route.request().url(),value)});
 });
 let count=9;
 const longTitle='Ability to learn quickly, investigate failure modes, and iterate based on evidence and user feedback';
 const researchedSkill={
  competence_target:{level:8,basis:'research',explanation:'Interviews test how candidates assess research evidence.',source_urls:[]},
  sub_skills:[
   {item_id:'interviews',name:'User interviews',importance:'essential',canonical_skill_id:null,competence_target:{level:8}},
   {item_id:'synthesis',name:'Feedback synthesis',importance:'important',canonical_skill_id:null,competence_target:{level:8}},
  ],
  expectation:{
   depth:'Use qualitative evidence to guide product decisions.',
   examples:[{name:'Run focused user interviews'},{name:'Identify patterns in feedback'},{name:'Plan diary studies'}],
   research_id:'111111111111111111111112',written_at:'2026-12-01T00:00:00Z',
  },
 };
 await page.route('**/api/v1/career/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.includes('/v2/'))return route.fulfill({json:{status:'missing',brief:null}});
  if(path.endsWith('/context/assessment'))return route.fulfill({json:{status:'not_evaluated',cv_uploaded:true,skills_evaluated:false}});
  if(path.endsWith('/cv-confirmation'))return route.fulfill({json:{goal_id:'111111111111111111111111',goal_version:1,selection_version:1,confirmed:true,context:{id:'111111111111111111111111',version:1,selection_version:1,confirmed:true},reason:null}});
  const goal={_id:'111111111111111111111111',version:1,role:'Product Manager',field:'Product',target_type:'specific_job',skills:Array.from({length:count},(_,i)=>({item_id:`skill-${i}`,name:i===0?longTitle:`Product skill ${i}`,category:i%2?'AI':'Product Management',priority:i<6?'required':'preferred',origin:'employer',context:'Investigate product outcomes using evidence.',evidence:'Learn from user feedback.',...(i===0?researchedSkill:{})}))};
  return route.fulfill({json:careerFixture(route.request().url(),{phase:'ready',current:{selection_version:1,goal}})});
 });
 await page.setViewportSize({width:1440,height:1000});await page.goto('/career-goal');
 await expect(page.locator('#priorities-title')).toHaveText('Skills needed');
 const rows=page.locator('.ws-skill');
 await expect(rows).toHaveCount(9);
 await expect(page.locator('.ws-cat')).toHaveText(['Product Management','AI']);
 await expect(page.locator('.ws-sk-name > span',{hasText:'Essential'})).toHaveCount(0);
 await expect(page.getByRole('img',{name:'9 skills: 9 essential'})).toBeVisible();
 const first=await rows.nth(0).boundingBox(),second=await rows.nth(1).boundingBox();
 expect(second!.x).toBe(first!.x);expect(second!.y).toBeGreaterThan(first!.y);
 const chips=rows.first().getByRole('list',{name:`${longTitle} sub-skills`});
 await expect(chips.getByRole('listitem')).toHaveCount(2);
 const chip=await chips.getByRole('listitem').last().boundingBox();
 expect(second!.y-(chip!.y+chip!.height)).toBeGreaterThanOrEqual(8);
 await page.screenshot({path:test.info().outputPath('learning-focus-desktop.png'),fullPage:true});
 const toggle=page.getByRole('button',{name:new RegExp('^'+longTitle)});await toggle.focus();await page.keyboard.press('Enter');
 await expect(toggle).toHaveAttribute('aria-expanded','true');
 await expect(page.locator(`#${await toggle.getAttribute('aria-controls')}`)).toBeVisible();
 const expanded=rows.first();
 const table=expanded.getByRole('table',{name:`${longTitle} sub-skill levels`});
 const importanceHeading=table.getByRole('columnheader',{name:'Importance to goal'});
 await expect(importanceHeading).toBeVisible();
 const expectations=expanded.getByRole('list').filter({hasText:researchedSkill.expectation.depth});
 await expect(expectations.getByRole('listitem')).toHaveText([
  researchedSkill.expectation.depth,'Run focused user interviews','Identify patterns in feedback',
 ]);
 await expect(expectations).toHaveCSS('list-style-type','disc');
 const expectationsCard=expanded.getByText('What the role expects you to understand',{exact:true}).locator('..');
 const targetCard=expanded.getByText('Why the target is 8 / 10',{exact:true}).locator('..');
 const desktopExpectations=await expectationsCard.boundingBox(),desktopTarget=await targetCard.boundingBox();
 expect(desktopExpectations!.width).toBeLessThan(desktopTarget!.width);
 expect(desktopExpectations!.y).toBe(desktopTarget!.y);
 expect((await rows.nth(1).boundingBox())!.height).toBe(second!.height);
 await expanded.screenshot({path:test.info().outputPath('skill-details-desktop.png')});
 await page.setViewportSize({width:360,height:844});
 await expect(table).toBeVisible();
 expect(await table.evaluate(element=>element.clientWidth<=element.parentElement!.clientWidth)).toBe(true);
 const mobileImportance=await importanceHeading.boundingBox();
 expect(mobileImportance!.x+mobileImportance!.width).toBeLessThanOrEqual(360);
 await expect(expectations).toBeVisible();
 const mobileExpectations=await expectationsCard.boundingBox(),mobileTarget=await targetCard.boundingBox();
 expect(mobileTarget!.y).toBeGreaterThanOrEqual(mobileExpectations!.y+mobileExpectations!.height);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await expanded.screenshot({path:test.info().outputPath('skill-details-mobile.png')});
 await page.keyboard.press('Space');await expect(toggle).toHaveAttribute('aria-expanded','false');
 for(const width of [360,390,768]){
  await page.setViewportSize({width,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 }
 await page.setViewportSize({width:360,height:844});
 expect((await rows.nth(1).boundingBox())!.y).toBeGreaterThan((await rows.nth(0).boundingBox())!.y);
 await page.screenshot({path:test.info().outputPath('learning-focus-mobile.png'),fullPage:true});
 count=30;await page.reload();
 await expect(rows).toHaveCount(30);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
