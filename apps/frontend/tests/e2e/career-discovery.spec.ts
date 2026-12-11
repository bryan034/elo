import {careerFixture,test} from './career-fixture';
import {expect,type Page} from '@playwright/test';

type Json=Record<string,any>;
const introduction='Hi, I’m Pip. This chat helps you choose a career direction.\n\nTell me a field or role you’re interested in, or describe the kind of work you enjoy.';
const bundle=['Is there a specific role or kind of work you want to explore within this field? You can keep it broad.','What interests you about this field? You can say unsure.','What other interests do you have, related or unrelated to this field? You can say unsure.','What activities do you strongly want to avoid? You can say unsure.','What work preferences or constraints matter to you? You can say unsure.','Where would you like to work? You can name more than one place, or say unsure.'].map((question,index)=>`${index+1}. ${question}`).join('\n\n');
const answer=(value:string|null,status='known')=>({status,value,evidence:value??'unsure'});
const unanswered={status:'unanswered',value:null,evidence:null};
const partial={field:answer('Software Engineering'),role_family_or_work:unanswered,interest:answer('Building things'),other_interests:unanswered,avoided_activities:unanswered,work_preferences:unanswered,location:unanswered,skill_ambiguity:unanswered};
const complete={...partial,role_family_or_work:answer('Backend'),other_interests:answer('Music'),avoided_activities:answer('Sales'),work_preferences:answer(null,'unsure'),location:answer('Singapore; Remote APAC')};
const first=[
 {area:'Backend Engineer',explanation:'Builds the services behind products.',typical_work:'APIs and databases.',difference:'Server-side focus.'},
 {area:'Platform Engineer',explanation:'Keeps engineering teams shipping.',typical_work:'Tooling and infrastructure.',difference:'Internal customers.'},
 {area:'Data Engineer',explanation:'Moves and shapes data for analysis.',typical_work:'Pipelines and warehouses.',difference:'Data focus.'},
];
const second=[
 {area:'QA Engineer',explanation:'Finds problems before users do.',typical_work:'Test automation.',difference:'Quality focus.'},
 {area:'Solutions Engineer',explanation:'Helps customers adopt software.',typical_work:'Demos and integrations.',difference:'Customer facing.'},
 {area:'Site Reliability Engineer',explanation:'Keeps systems available.',typical_work:'Monitoring and incidents.',difference:'Operations focus.'},
];
const profileMessage='Backend. I enjoy building applications. Other interests: music. Avoid sales. Not sure about preferences. Singapore or remote APAC.';

async function signIn(page:Page){
 await page.addInitScript(()=>{localStorage.setItem('elo.access-epoch','1');sessionStorage.setItem('elo.session',JSON.stringify({marker:'synthetic-session',epoch:'1'}));});
 await page.route('**/api/v1/profile**',route=>{const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/auth-config'))return route.fulfill({json:careerFixture(route.request().url(),{mode:'email',google_enabled:false})});
  if(path.endsWith('/auth/session'))return route.fulfill({json:careerFixture(route.request().url(),{id:'synthetic-account',name:'Synthetic User',email_verified:true,provider:'email'})});
  return route.fulfill({json:careerFixture(route.request().url(),{version:1,onboarding_complete:true,occupational_status:'employed',education:{},education_review_required:false})});
 });
}

test('discovery suggests three directions, resumes the one saved chat, researches a chosen direction and starts over',async({page},testInfo)=>{
 await signIn(page);
 const requests:string[]=[];const restarts:Json[]=[];const confirms:Json[]=[];
 let session:Json|null=null,polls=0;
 const base={id:'000000000000000000000001',version:1,status:'conversation',stage:null,scope:null,decision:null,messages:[] as Json[],directions:[] as Json[],selected_direction:null,location_coverage:[] as Json[],related_roles:[],sources:[],stats:[],warnings:[],listings_analysed:0,employers_analysed:0,coverage:null,error_code:null,limit_scope:null,provider:null,retry_after:null};
 const view=(value:Json|null)=>({available:true,session:value,...(!value?.messages?.length?{introduction}:{})});
 const update=(changes:Json)=>{session={...session!,...changes,version:session!.version+1};return view(session);};
 await page.route('**/api/v1/career/**',route=>{
  const request=route.request(),url=new URL(request.url()),path=url.pathname.replace('/api/v1/career','');
  requests.push(`${request.method()} ${path}`);
  if(path==='/discoveries/current')return route.fulfill({json:view(session)});
  if(path==='/discoveries'&&request.method()==='POST'){session??={...base};return route.fulfill({json:view(session)});}
  if(path==='/discoveries/restart'){restarts.push(request.postDataJSON());session={...base,id:'000000000000000000000002'};return route.fulfill({json:view(session)});}
  if(path==='/goals/current')return route.fulfill({json:careerFixture(request.url(),{goal:null,selection_version:3})});
  if(path.endsWith('/messages')){
   const {expected_version,message}=request.postDataJSON();expect(expected_version).toBe(session!.version);
   const messages=[...session!.messages,{role:'user',content:message}];
   if(message==='Software engineering')return route.fulfill({json:update({messages:[...messages,{role:'assistant',content:bundle}],decision:{action:'ASK_CLARIFICATION',scope:null,question:null,reply:bundle,recommendations:[],understanding:partial}})});
   if(message==="I'm not sure which role fits")return route.fulfill({json:update({messages:[...messages,{role:'assistant',content:'We can compare the roles before you decide.'}]})});
   return route.fulfill({json:update({stage:'awaiting_direction',directions:first,directions_message_index:messages.length,messages:[...messages,{role:'assistant',content:'Thanks, that covers everything. These three fit what you told me. Pick one and I will research it properly.'}],decision:{action:'SUGGEST_ROLES',scope:null,question:null,reply:'',recommendations:first,understanding:complete}})});
  }
  if(path.endsWith('/directions/more')){
   expect(request.postDataJSON()).toEqual({expected_version:session!.version});
   return route.fulfill({json:update({directions:second,directions_message_index:session!.messages.length,messages:[...session!.messages,{role:'assistant',content:'Here are three different directions.'}]})});
  }
  if(path.endsWith('/directions/confirm')){
   confirms.push(request.postDataJSON());
   return route.fulfill({status:202,json:update({status:'researching',stage:'search_job_listings',selected_direction:request.postDataJSON().area,location_coverage:[{location:'Singapore',listings_analysed:14},{location:'Remote APAC',listings_analysed:6}],messages:[...session!.messages,{role:'user',content:`Let's go with ${request.postDataJSON().area}.`},{role:'assistant',content:'Great choice. I am reading listings in each place you named.'}]})});
  }
  if(path===`/discoveries/${session?.id}`){
   if(++polls>1&&session!.status==='researching')return route.fulfill({json:update({status:'confirmed',stage:null})});
   return route.fulfill({json:view(session)});
  }
  return route.fulfill({json:careerFixture(request.url(),{phase:'empty',review:null,current:{goal:null},exploration_id:null})});
 });

 await page.goto('/career-goal/discovery');
 await expect(page.getByRole('log')).toContainText('This chat helps you choose a career direction');
 const rail=page.getByRole('complementary',{name:'What Pip knows'});
 await expect(rail).toContainText('0 of 6 topics');
 await expect(rail.getByText('asking next')).toHaveCount(1);
 for(const name of ['New chat','Previous sessions','Conversation details'])await expect(page.getByRole('button',{name})).toHaveCount(0);

 await page.getByRole('textbox',{name:'Message Pip'}).fill('Software engineering');
 await page.getByRole('button',{name:'Send message'}).click();
 await expect(page.getByRole('log').getByRole('listitem')).toHaveCount(6);
 await expect(rail).toContainText('1 of 6 topics');
 await expect(rail.locator('.discovery-topic.next')).toContainText('Field / role');

 await page.getByRole('textbox',{name:'Message Pip'}).fill(profileMessage);
 await page.getByRole('button',{name:'Send message'}).click();
 const directions=page.getByRole('region',{name:'Suggested directions'});
 await expect(directions.locator('.discovery-direction')).toHaveCount(3);
 await expect(rail).toContainText('6 of 6 topics');
 await expect(rail).toContainText('No research yet');
 await expect(rail).toContainText('Singapore; Remote APAC');
 await page.screenshot({path:testInfo.outputPath('discovery-directions-desktop.png'),fullPage:true});

 await page.getByRole('button',{name:'None of these fit. Suggest 3 more'}).click();
 await expect(directions.getByRole('heading',{name:'QA Engineer'})).toBeVisible();
 await expect(directions.getByRole('heading',{name:'Backend Engineer'})).toHaveCount(0);

 await page.getByRole('textbox',{name:'Message Pip'}).fill("I'm not sure which role fits");
 await page.getByRole('button',{name:'Send message'}).click();
 const followUp=page.getByRole('log').locator('.agent-message').filter({hasText:"I'm not sure which role fits"});
 await expect(followUp).toBeVisible();
 await expect(page.getByRole('log').locator('.agent-message').last()).toContainText('We can compare the roles before you decide.');
 expect(await directions.evaluate((cards)=>cards.nextElementSibling?.textContent)).toContain("I'm not sure which role fits");

 await page.reload();
 const resume=page.getByRole('region',{name:'Pick up where you left off?'});
 await expect(resume).toContainText('We can compare the roles before you decide.');
 await expect(resume).toContainText('6 of 6 topics');
 await expect(resume).toContainText('Directions suggested');
 await page.screenshot({path:testInfo.outputPath('discovery-resume-desktop.png'),fullPage:true});
 await resume.getByRole('button',{name:'Continue chat'}).click();

 await directions.locator('.discovery-direction').filter({hasText:'Solutions Engineer'}).getByRole('button',{name:'Research this'}).click();
 const progress=page.getByRole('region',{name:'Researching · Solutions Engineer'});
 await expect(progress).toContainText('Find job listings');
 await progress.locator('.task-row').filter({hasText:'Find job listings'}).getByRole('button',{expanded:false}).click();
 await expect(progress).toContainText('Search Singapore');
 await expect(progress).toContainText('14 listings analysed');
 await expect(directions.locator('.discovery-direction').filter({hasText:'Solutions Engineer'})).toContainText('Selected');
 await expect(directions.locator('.discovery-direction').filter({hasText:'QA Engineer'})).toHaveClass(/is-dimmed/);
 expect(confirms).toEqual([{expected_version:5,area:'Solutions Engineer'}]);
 await expect(rail).toContainText('Saved as your goal',{timeout:10_000});
 await expect(rail.getByRole('link',{name:'Open Career Goal'})).toHaveAttribute('href','/career-goal');

 await page.setViewportSize({width:390,height:844});
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:testInfo.outputPath('discovery-research-mobile.png'),fullPage:true});
 await page.setViewportSize({width:1280,height:900});

 await page.getByRole('button',{name:'Start over'}).click();
 const dialog=page.getByRole('alertdialog',{name:'Start over?'});
 await expect(dialog).toContainText('current saved career goal');
 await dialog.getByRole('button',{name:'Delete and start over'}).click();
 await expect(dialog).toHaveCount(0);
 await expect(page.getByRole('log').locator('.agent-message')).toHaveCount(1);
 await expect(rail).toContainText('0 of 6 topics');
 expect(restarts).toEqual([{confirmed:true,goal_id:null,expected_selection_version:null}]);

 await page.getByRole('link',{name:/I have a job opening/}).click();
 await expect(page).toHaveURL(/\/career-goal\/job-description$/);
 await expect(page.getByRole('heading',{level:1,name:'Bring the opportunity into focus.'})).toBeVisible();
 expect(requests.filter(item=>/\/research$|\/publish$/.test(item)||item==='GET /discoveries')).toEqual([]);
});

test('the chooser opens each route from a card when there is no goal',async({page},testInfo)=>{
 await signIn(page);
 await page.route('**/api/v1/career/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/discoveries/current'))return route.fulfill({json:{available:true,session:null,introduction}});
  return route.fulfill({json:careerFixture(route.request().url(),{phase:'empty',review:null,current:{goal:null},exploration_id:null})});
 });
 await page.goto('/career-goal');
 await expect(page.getByRole('heading',{level:1,name:'Where are you headed?'})).toBeVisible();
 const opening=page.getByRole('link',{name:'I have a specific job to apply for'}),explore=page.getByRole('link',{name:'I’m still exploring'});
 const [a,b]=[await opening.boundingBox(),await explore.boundingBox()];
 expect(Math.round(a!.height)).toBe(Math.round(b!.height));expect(Math.round(a!.y)).toBe(Math.round(b!.y));
 await opening.hover();
 await expect.poll(()=>opening.evaluate(el=>getComputedStyle(el).transform)).not.toBe('none');
 await page.screenshot({path:testInfo.outputPath('chooser-desktop.png'),fullPage:true});
 await opening.focus();await page.keyboard.press('Enter');
 await expect(page).toHaveURL(/\/career-goal\/job-description$/);
 await page.setViewportSize({width:1440,height:900});
 await page.screenshot({path:testInfo.outputPath('job-description-desktop.png'),fullPage:true});
 const [intake,aside]=[await page.locator('.goal-editor').boundingBox(),await page.locator('.jd-route-aside').boundingBox()];
 expect(Math.round(intake!.y)).toBe(Math.round(aside!.y));expect(Math.round(intake!.y+intake!.height)).toBe(Math.round(aside!.y+aside!.height));
 await page.setViewportSize({width:390,height:844});
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.getByRole('link',{name:'Back to Career Goal'}).click();
 await expect(page).toHaveURL(/\/career-goal$/);
 await expect(explore).toBeVisible();
 await page.screenshot({path:testInfo.outputPath('chooser-mobile.png'),fullPage:true});
 await page.setViewportSize({width:1280,height:720});
 await explore.click();
 await expect(page).toHaveURL(/\/career-goal\/discovery$/);
 await expect(page.getByRole('heading',{level:1,name:'Find your direction'})).toBeVisible();
});

test.describe('reduced motion',()=>{
 test.use({reducedMotion:'reduce'});
 test('route cards do not scale',async({page})=>{
  await signIn(page);
  await page.route('**/api/v1/career/**',route=>route.fulfill({json:careerFixture(route.request().url(),{phase:'empty',review:null,current:{goal:null},exploration_id:null})}));
  await page.goto('/career-goal');
  const opening=page.getByRole('link',{name:'I have a specific job to apply for'});
  await opening.hover();
  await expect(opening).toHaveCSS('border-color',await opening.evaluate(el=>getComputedStyle(el).color));
  expect(await opening.evaluate(el=>getComputedStyle(el).transform)).toBe('none');
 });
});
