import {careerFixture,expectGoalFindings,jdTasks,test} from './career-fixture';
import {expect,type Page} from '@playwright/test';
import {featureFlags} from '../../src/lib/feature-flags';
import {assessment} from '../fixtures/roadmap-workspace';
async function workspace(page:Page){
 let sessionChecks=0;
 await page.addInitScript(()=>{localStorage.setItem('elo.access-epoch','1');sessionStorage.setItem('elo.session',JSON.stringify({marker:'synthetic-session',epoch:'1'}));});
 await page.route('**/api/v1/profile**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/auth-config'))return route.fulfill({json:careerFixture(route.request().url(),{mode:'email',google_enabled:false})});
  if(path.endsWith('/auth/session')){sessionChecks++;return route.fulfill({json:careerFixture(route.request().url(),{id:'synthetic-account',name:'Synthetic User',email_verified:true,provider:'email'})});}
  if(path.endsWith('/school-categories'))return route.fulfill({json:careerFixture(route.request().url(),[])});
  return route.fulfill({json:careerFixture(route.request().url(),{version:1,onboarding_complete:true,occupational_status:'employed',education:{},education_review_required:false})});
 });
 await page.route('**/api/v1/career/workspace',route=>route.fulfill({json:careerFixture(route.request().url(),{phase:'empty',review:null,current:{goal:null},exploration_id:null})}));
 return {checks:()=>sessionChecks};
}
test('Career Goal supports three temporary inputs, recovery and responsive navigation',async({page})=>{
 await workspace(page);const calls:string[]=[];
 await page.route('**/api/v1/career/**',route=>{
  const path=new URL(route.request().url()).pathname;if(route.request().method()==='GET')return route.fulfill({json:careerFixture(route.request().url(),path.endsWith('/workspace')?{phase:'empty',current:{goal:null}}:{goals:[],reviews:[]})});calls.push(path);
  expect(route.request().headers()['x-elo-session']).toBe('synthetic-session');
  if(path.endsWith('/url')){
   const {url}=route.request().postDataJSON();
   if(url.includes('blocked'))return route.fulfill({status:422,json:careerFixture(route.request().url(),{detail:'The information could not be extracted from this website. Copy and paste the job description instead.'})});
   return route.fulfill({json:careerFixture(route.request().url(),{kind:'url',text:'Imported analyst\n• SQL',source_name:'example.test',source_url:url,notices:['Review this temporary preview.']})});
  }
  return route.fulfill({json:careerFixture(route.request().url(),{kind:'document',text:'Document analyst\n• Communication',source_name:'role.txt',notices:[]})});
 });
 await page.goto('/career-goal/job-description');
 await expect(page.getByRole('heading',{level:1,name:'Bring the opportunity into focus.',exact:true})).toBeVisible();
 const labels=await page.getByRole('navigation').getByRole('link').allTextContents();expect(labels.slice(0,4)).toEqual(['Home','Career Goal','Skills Profile','Roadmap']);expect(labels.includes('Search Jobs')).toBe(featureFlags.jobs);
 await expect(page.getByRole('navigation').getByRole('link',{name:'Career Goal',exact:true})).toHaveAttribute('aria-current','page');
 const pasted='Analyst 🧭\n\n• Research & SQL\n';
 await page.getByRole('textbox',{name:'Job description',exact:true}).fill(pasted);
 expect(calls).toHaveLength(0);
 await page.getByRole('tab',{name:'Job URL'}).click();
 await page.getByLabel('Job description URL',{exact:true}).fill('https://example.test/job');
 await page.getByRole('button',{name:'Import job page'}).click();
 await expect(page.getByRole('textbox',{name:'Review and edit the preview'})).toHaveValue('Imported analyst\n• SQL');
 await expect(page.getByText('Imported page',{exact:true})).toHaveCount(0);
 await page.getByRole('textbox',{name:'Review and edit the preview'}).fill('Edited preview');
 await page.getByLabel('Job description URL',{exact:true}).fill('https://example.test/blocked');
 await page.getByRole('button',{name:'Import job page'}).click();
 await page.getByRole('alertdialog').getByRole('button',{name:'Replace',exact:true}).click();
 await expect(page.getByRole('tabpanel').getByRole('alert')).toContainText('Oops! URL does not work, try pasting the job description or uploading it as a document!');
 await expect(page.getByRole('textbox',{name:'Review and edit the preview'})).toHaveValue('Edited preview');
 await page.getByRole('tab',{name:'Upload document'}).click();
 await page.getByLabel('Job description document',{exact:true}).setInputFiles({name:'role.txt',mimeType:'text/plain',buffer:Buffer.from('Document analyst\n• Communication')});
 await expect(page.getByRole('textbox',{name:'Review and edit the preview'})).toHaveValue('Document analyst\n• Communication');
 await expect(page.getByRole('button',{name:'Read document',exact:true})).toHaveCount(0);
 await page.getByRole('tab',{name:'Paste description'}).click();
 await expect(page.getByRole('textbox',{name:'Job description',exact:true})).toHaveValue(pasted);
 const stored=await page.evaluate(()=>JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)]));
 expect(stored).not.toContain('Research');expect(stored).not.toContain('Edited preview');
 await page.getByRole('navigation').getByRole('link',{name:'Home',exact:true}).click();await page.getByRole('alertdialog').getByRole('button',{name:'Stay',exact:true}).click();
 await expect(page).toHaveURL(/\/career-goal\/job-description$/);
 await page.setViewportSize({width:390,height:844});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.getByRole('tab',{name:'Job URL'}).focus();await page.keyboard.press('ArrowRight');
 await expect(page.getByRole('tab',{name:'Upload document'})).toBeFocused();
 page.once('dialog',dialog=>dialog.accept());await page.reload();
 await expect(page.getByRole('textbox',{name:'Job description',exact:true})).toHaveValue('');
 expect(calls).toEqual(['/api/v1/career/imports/url','/api/v1/career/imports/url','/api/v1/career/imports/document']);
});

test('URL imports keep running in the background and land in the Job URL tab',async({page})=>{
 await workspace(page);
 let release!:(value:unknown)=>void;
 const held=new Promise(resolve=>{release=resolve;});
 await page.route('**/api/v1/career/imports/url',async route=>{await held;await route.fulfill({json:careerFixture(route.request().url(),{kind:'url',text:'Old private source',source_name:'old.test',notices:[]})}).catch(()=>{});});
 await page.goto('/career-goal/job-description');
 await page.getByRole('tab',{name:'Job URL'}).click();await page.getByLabel('Job description URL',{exact:true}).fill('https://example.test/job');
 await page.getByRole('button',{name:'Import job page'}).click();
 await expect(page.getByText('Importing the job page…')).toBeVisible();
 await page.getByRole('tab',{name:'Paste description'}).click();release(null);
 await expect(page.getByRole('textbox',{name:'Job description',exact:true})).toHaveValue('');
 await page.getByRole('tab',{name:'Job URL'}).click();await expect(page.getByRole('textbox',{name:'Review and edit the preview'})).toHaveValue(/Old private source/);
});

function prepared(){
 const extraction={role:'Analyst',field:'Data',company:null,location:'Singapore',seniority_level:null,job_url:null,summary:'Interpret data for decisions.',responsibilities:['Analyse data'],skills:[{item_id:'sql',name:'SQL',category:'Technical',priority:'required',origin:'employer',evidence:'SQL required.'}],non_skill_requirements:[]};
 return {session_id:'000000000000000000000071',revision:1,kind:'jd',phase:'ready',review:{review_id:'000000000000000000000081',version:1,target_type:'specific_job',extraction,metadata_origins:{},requirements_need_review:false,is_confirmed:false,generation:{}},current:{selection_version:1,goal:null,dependent_results_need_review:false},research:{_id:'000000000000000000000091',version:1,research_status:'succeeded',last_researched_at:'2026-01-01T00:00:00Z',process:{round_count:null,stages:[{name:'Technical interview',assessment_type:'SQL exercise'}]},skills:[{name:'SQL',category:'Technical',skill_id:null,interview_stage:'Technical interview',assessment_type:'SQL exercise',source_ids:['s1'],question_patterns:[],independent_report_count:0}],sources:[{source_id:'s1',platform:'reddit',title:'Public interview report',url:'https://example.test/report',evidence:'Reported SQL exercise',reliability:'anecdotal',role_match:'related',published_date:null}]},coverage:[{platform:'web',status:'succeeded'},{platform:'reddit',status:'succeeded'}],error:null,retry_after:null,expires_at:null,exploration_id:null};
}

test('Evaluation waits for a reviewed CV and the Evaluate skills click, then hands off to Roadmap',async({page})=>{
 await workspace(page);
 await page.route('**/api/v1/career/workspace',route=>route.fulfill({json:careerFixture(route.request().url(),prepared())}));
 let reviewed=false, complete=false, starts=0;
 const tasks=[{id:'evidence',label:'Gather your evidence',status:'running',detail:null}];
 const operation={id:'evaluation-run',status:'pending',tasks};
 const evaluation=()=>({freshness:complete?'current':'missing',processing:starts&&!complete?'evaluating':'idle',
  completeness:complete?'complete':null,evaluated_at:null,reasons:[],goal_changes:[]});
 await page.route(url=>url.pathname==='/api/v1/assessments/context',route=>route.fulfill({json:{
  ready:true,model_available:true,cv_reviewed:reviewed,research_pending:false,input_hash:'hash1',
  inputs:{cv_id:'cv-one',goal_id:prepared().review.review_id,goal_version:1},evaluation:evaluation(),
 }}));
 await page.route(url=>url.pathname==='/api/v1/assessments/current',route=>route.fulfill({json:{
  version:starts,stale:false,ready:true,issues:[],evaluation:evaluation(),
  blocked_by:reviewed?null:'cv_review_required',updating:!!starts&&!complete,
  tasks:starts&&!complete?tasks:[],operation:starts&&!complete?operation:null,result:complete?assessment():null,
 }}));
 await page.route(url=>url.pathname==='/api/v1/assessments',async route=>{
  expect(route.request().method()).toBe('POST');
  expect(route.request().postDataJSON()).toMatchObject({expected_version:0,allow_partial:true});
  starts++;
  await route.fulfill({status:202,json:{version:1,operation}});
 });
 const ready=page.getByRole('region',{name:'Your skills are ready to evaluate'});
 const processing=page.getByRole('region',{name:'Pip is evaluating your skills'});
 await page.goto('/career-goal');
 await expect(page.getByRole('heading',{name:'Analyst',exact:true})).toBeVisible();
 await expect(ready).toHaveCount(0);
 await expect(processing).toHaveCount(0);
 reviewed=true;
 await page.reload();
 const evaluate=ready.getByRole('button',{name:'Evaluate skills',exact:true});
 await expect(evaluate).toHaveText('Evaluate skills');
 await expect(ready.getByRole('button')).toHaveCount(1);
 await expect(processing).toHaveCount(0);
 expect(starts).toBe(0);
 await evaluate.click();
 await expect(processing.getByRole('listitem').filter({hasText:'Gather your evidence'})).toBeVisible();
 await expect(ready).toHaveCount(0);
 await page.reload();
 await expect(processing).toBeVisible();
 expect(starts).toBe(1);
 complete=true;
 const roadmap=page.getByRole('region',{name:'Your roadmap is ready to be generated'});
 await expect(roadmap.getByRole('link',{name:'Generate roadmap'})).toHaveAttribute('href','/roadmap');
 await expect(roadmap.getByRole('button')).toHaveCount(0);
 await expect(processing).toHaveCount(0);
});

test('a paused JD extraction shows the processing screen at once, survives navigation and reaches the saved goal without a 409 loop',async({page})=>{
 await workspace(page);let complete=false;const keys:string[]=[];let reads=0;
 const operation={operation_id:'e'.repeat(32),status:'waiting_quota',retry_after:1,result:null,tasks:jdTasks('read_jd')};
 await page.route('**/api/v1/career/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/workspace/jd')){
   const key=route.request().headers()['idempotency-key'];keys.push(key);
   if(keys.length>1&&key!==keys[0])return route.fulfill({status:409,json:careerFixture(route.request().url(),{code:'operation_in_progress',detail:'An operation is already running.'})});
   return route.fulfill({status:202,json:careerFixture(route.request().url(),operation)});
  }
  if(path.includes('/workspace/operations/')){
   expect(path).toBe('/api/v1/career/workspace/operations/'+operation.operation_id);
   expect(route.request().method()).toBe('GET');
   reads++;
   return route.fulfill({json:careerFixture(route.request().url(),complete?{...operation,status:'succeeded',retry_after:null,result:prepared()}:operation)});
  }
  if(path.endsWith('/context/assessment'))return route.fulfill({json:careerFixture(route.request().url(),{status:'no_cv',cv_uploaded:false,skills_evaluated:false})});
  return route.fulfill({json:careerFixture(route.request().url(),complete?prepared():{phase:'empty',review:null,current:{goal:null},exploration_id:null})});
 });
 await page.goto('/career-goal/job-description');
 await page.getByRole('textbox',{name:'Job description',exact:true}).fill('Synthetic analyst position. SQL is required.');
 await page.getByRole('button',{name:'Extract career goal'}).click();
 const card=page.getByRole('region',{name:'Skills needed'});
 const activeTask=card.getByRole('listitem').filter({hasText:'Read the job description, in progress'});
 await expect(card).toBeVisible();
 await expect(card.getByText('Estimated time about 5 min')).toBeVisible();
 await expect(page.getByRole('heading',{name:'Working out your career goal'})).toBeVisible();
 await expect(activeTask).toHaveAttribute('aria-current','step');
 await expect(card).toContainText('You can leave this page while Pip keeps working.');
 await expect(card).not.toContainText(/quota|waiting for the research service/i);
 await expect(page).toHaveURL(/\/career-goal\/job-description$/);
 await page.getByRole('navigation').getByRole('link',{name:'Career Goal',exact:true}).click();
 await expect(page.getByRole('region',{name:'Skills needed'})).toBeVisible();
 await expect(activeTask).toHaveAttribute('aria-current','step');
 await expect.poll(()=>reads).toBeGreaterThan(0);
 expect(keys).toHaveLength(1);
 const stored=await page.evaluate(()=>JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)]));
 expect(stored).not.toContain('Synthetic analyst position');
 expect(stored).toContain(operation.operation_id);
 const previousReads=reads;
 page.on('dialog',dialog=>{throw new Error(`Unexpected dialog: ${dialog.message()}`);});
 await page.goto('/profile');
 await page.goto('/career-goal');
 await expect(page.getByRole('region',{name:'Skills needed'})).toBeVisible();
 await expect(activeTask).toHaveAttribute('aria-current','step');
 expect(reads).toBeGreaterThan(previousReads);expect(keys).toHaveLength(1);
 await page.setViewportSize({width:390,height:844});
 await page.screenshot({path:test.info().outputPath('paused-extraction-mobile.png'),fullPage:true});
 complete=true;
 await expect(page).toHaveURL(/\/career-goal\/chat\?source=jd$/);
 await expectGoalFindings(page.getByRole('log'),'Analyst');
 await expect(page.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
 expect(keys).toHaveLength(1);
 expect(await page.evaluate(()=>sessionStorage.getItem('elo.career.operation'))).toBeNull();
 await page.getByRole('button',{name:'← Career Goal',exact:true}).click();
 await expect(page).toHaveURL(/\/career-goal$/);
 await expect(page.getByRole('heading',{name:'Analyst',exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Retry',exact:true})).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('one exploration conversation chooses a role without a confirmation step',async({page})=>{
 await workspace(page);let chosen=false,turns=0;
 const draft={_id:'000000000000000000000001',version:1,answers:{},turns:[] as unknown[],cv:{mode:'none',filename:null,cv_id:null},interests:['Data'],preferences:[],suggestions:[] as unknown[],next_question:'aspirations' as string|null,question_text:'What would you like to achieve?' as string|null,context_complete:false};
 await page.route('**/api/v1/career/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/workspace'))return route.fulfill({json:careerFixture(route.request().url(),chosen?prepared():{phase:'empty',review:null,exploration_id:null})});
  if(path.endsWith('/direction')){expect(route.request().postDataJSON().index).toBe(0);chosen=true;return route.fulfill({json:careerFixture(route.request().url(),prepared())});}
  if(path.endsWith('/context'))return route.fulfill({json:careerFixture(route.request().url(),{cvs:[],cv_service_available:true,ai_available:true})});
  if(path.endsWith('/goals/current'))return route.fulfill({json:careerFixture(route.request().url(),{selection_version:0,goal:null})});
  if(path.endsWith('/explorations'))return route.fulfill({json:careerFixture(route.request().url(),draft)});
  if(path.endsWith('/messages')){turns++;const input=route.request().postDataJSON();draft.version++;draft.context_complete=true;draft.next_question=null;draft.suggestions=[{role:'Analyst',field:'Data',rationale:'Based on your interests.',uncertainty:'Capabilities need review.'}];draft.turns.push({answer:{value:input.answer},reply:'Analytics is a direction to explore.'});return route.fulfill({json:careerFixture(route.request().url(),draft)});}
  return route.fulfill({json:careerFixture(route.request().url(),draft)});
 });
 await page.goto('/career-goal/chat');await page.getByRole('checkbox',{name:/Allow Pip/}).check();await page.getByRole('textbox',{name:'Message Pip'}).fill('I enjoy working with data');await page.getByRole('button',{name:'Send message'}).click();
 await page.getByRole('button',{name:'Explore this direction'}).click();
 await expectGoalFindings(page.getByRole('log'),'Analyst');
 await expect(page.getByRole('button',{name:/Confirm.*goal/})).toHaveCount(0);
 await page.reload();await expect(page.getByRole('log')).toContainText('SQL exercise');expect(turns).toBe(1);
});

test('switching tabs and healthy revalidation preserve JD drafts after five minutes',async({page,context})=>{
 await page.clock.install();
 const session=await workspace(page);await page.goto('/career-goal/job-description');
 const input=page.getByRole('textbox',{name:'Job description',exact:true});
 await input.fill('Unsaved synthetic requirements: SQL.');
 const other=await context.newPage();await other.goto('about:blank');await other.bringToFront();
 await page.bringToFront();
 await expect(input).toHaveValue('Unsaved synthetic requirements: SQL.');
 const checks=session.checks();
 await page.evaluate(()=>{
  Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
  document.dispatchEvent(new Event('visibilitychange'));
 });
 await page.clock.fastForward(5*60*1000+1000);
 expect(session.checks()).toBe(checks);
 await expect(input).toHaveValue('Unsaved synthetic requirements: SQL.');
 await expect(page.getByRole('button',{name:'Refresh application'})).toHaveCount(0);
 await page.evaluate(()=>{
  Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});
  document.dispatchEvent(new Event('visibilitychange'));
 });
 await expect.poll(()=>session.checks()).toBeGreaterThan(checks);
 await expect(input).toBeEditable();
 await expect(input).toHaveValue('Unsaved synthetic requirements: SQL.');
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await expect(page.getByRole('alertdialog')).toHaveCount(0);
 expect(await input.evaluate(el=>!!el.closest('[inert]'))).toBe(false);
 await input.fill('Unsaved synthetic requirements: SQL and Python.');
 await expect(input).toHaveValue('Unsaved synthetic requirements: SQL and Python.');
 await other.close();
});

test('JD extraction shows Pip and progress before opening the goal chat',async({page})=>{
 await workspace(page);let complete=false;
 const withoutFindings=()=>({...prepared(),research:{skills:[],sources:[]}});
 const operation={operation_id:'f'.repeat(32),status:'running',retry_after:null,result:null,tasks:jdTasks('skills'),activities:['identifying_job','extracting_requirements','searching_interviews','PRIVATE search tool output']};
 await page.route('**/api/v1/career/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/workspace/jd'))return route.fulfill({status:202,json:careerFixture(route.request().url(),operation)});
  if(path.includes('/workspace/operations/'))return route.fulfill({json:careerFixture(route.request().url(),complete?{...operation,status:'succeeded',result:withoutFindings()}:operation)});
  if(path.endsWith('/workspace/messages'))return route.fulfill({json:careerFixture(route.request().url(),{reply:'SQL is required for the saved Analyst goal.',proposed_skills:null})});
  if(path.endsWith('/context/assessment'))return route.fulfill({json:careerFixture(route.request().url(),{status:'no_cv',cv_uploaded:false,skills_evaluated:false})});
  return route.fulfill({json:careerFixture(route.request().url(),complete?withoutFindings():{phase:'empty',review:null,current:{goal:null},exploration_id:null})});
 });
 await page.setViewportSize({width:390,height:844});
 await page.goto('/career-goal/job-description');
 await page.getByRole('textbox',{name:'Job description',exact:true}).fill('Analyst in Singapore. SQL is required.');
 await page.getByRole('button',{name:'Extract career goal'}).click();
 const card=page.getByRole('region',{name:'Skills needed'});
 await expect(card.getByRole('listitem').filter({hasText:'Read the job description, done'})).toBeVisible();
 await expect(card.getByRole('listitem').filter({hasText:'Work out the skills needed, in progress'})).toHaveAttribute('aria-current','step');
 await expect(card.getByRole('listitem').filter({hasText:'Research the role, not started'})).toBeVisible();
 const pip=card.locator('img[src$="#working"]');
 await expect(pip).toBeVisible();
 await expect.poll(()=>pip.evaluate(element=>element instanceof HTMLImageElement&&element.naturalWidth>0)).toBe(true);
 await expect(card).toContainText('You can leave this page while Pip keeps working.');
 await expect(card).not.toContainText(/API|PRIVATE/);
 await page.screenshot({path:test.info().outputPath('jd-chat-progress-mobile.png'),fullPage:true});
 await page.emulateMedia({reducedMotion:'reduce'});
 await expect.poll(()=>pip.evaluate(element=>element instanceof HTMLImageElement&&element.currentSrc.endsWith('#working-still'))).toBe(true);
 await page.emulateMedia({reducedMotion:'no-preference'});
 complete=true;
 await expect(page.getByRole('heading',{name:'Your career goal',exact:true})).toBeVisible();
 expect(await page.locator('.agent-reply[aria-busy="true"]').count()).toBeGreaterThan(0);
 await expect(page).toHaveURL(/\/career-goal\/chat\?source=jd$/);
 await expect(page.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
 await page.getByRole('textbox',{name:'Message Pip'}).fill('Which skills are needed for this goal?');
 await page.getByRole('button',{name:'Send message'}).click();
 await expect(page.getByRole('log')).toContainText('SQL is required for the saved Analyst goal.');
 await page.screenshot({path:test.info().outputPath('jd-chat-summary-mobile.png'),fullPage:true});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.getByRole('button',{name:'← Career Goal',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Analyst',exact:true})).toBeVisible();
});

test('malformed extraction JSON keeps the draft and retries without crashing or changing the request key',async({page})=>{
 await workspace(page);let submissions=0;const keys:string[]=[];const pageErrors:string[]=[];
 page.on('pageerror',error=>pageErrors.push(error.message));
 await page.route('**/api/v1/career/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/workspace/jd')){
   submissions++;keys.push(route.request().headers()['idempotency-key']);
   return route.fulfill({status:202,json:{operation_id:'d'.repeat(32),status:'running',result:null,retry_after:null}});
  }
  if(path.includes('/workspace/operations/'))return route.fulfill({json:{operation_id:'d'.repeat(32),status:'succeeded',result:submissions===1?{current:{goal:{skills:{name:'PRIVATE malformed result'}}}}:careerFixture('http://fixture.test/api/v1/career/workspace',prepared())}});
  return route.fulfill({json:careerFixture(route.request().url(),submissions>1?prepared():{phase:'empty',current:{goal:null}})});
 });
 await page.goto('/career-goal/job-description');
 const input=page.getByRole('textbox',{name:'Job description',exact:true});
 await input.fill('Synthetic analyst position. SQL is required.');
 await page.getByRole('button',{name:'Extract career goal'}).click();
 await expect(page.getByRole('tabpanel').getByRole('alert')).toContainText('We couldn’t read a career goal from this description');
 await expect(page.locator('main')).not.toContainText('PRIVATE');
 await expect(page).toHaveURL(/\/career-goal\/job-description$/);
 await expect(input).toHaveValue('Synthetic analyst position. SQL is required.');
 await page.getByRole('button',{name:'Retry extraction',exact:true}).click();
 await expect(page).toHaveURL(/\/career-goal\/chat\?source=jd$/);
 await expectGoalFindings(page.getByRole('log'),'Analyst');
 expect(submissions).toBe(2);expect(keys[1]).toBe(keys[0]);expect(pageErrors).toEqual([]);
 await expect(page.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
});
