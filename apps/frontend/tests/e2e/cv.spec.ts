import { chooseCv, expectActiveCv, openCvMenu, openCvPanel, openCvUploadPanel, mockEmptyConversation } from '../fixtures/cv-ui';
import {test,expect,type Page} from '@playwright/test';
import {policy,savedCv,emptyDeclarations,clarificationState} from '../fixtures/cv';
import {careerFixture} from './career-fixture';
import type {CvDetail,Declarations} from '../../src/features/cv-ingestion/types';
async function workspace(page:Page){
 await mockEmptyConversation(page);
 await page.addInitScript(()=>{localStorage.setItem('elo.access-epoch','1');sessionStorage.setItem('elo.session',JSON.stringify({marker:'synthetic-session',epoch:'1'}));});
 await page.route('**/api/v1/profile**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/skills-profile'))return route.fulfill({json:{version:0,status:'empty',saved_at:null,areas:{},entries:[]}});
  if(path.endsWith('/auth-config'))return route.fulfill({json:{mode:'email',google_enabled:false}});
  if(path.endsWith('/auth/session'))return route.fulfill({json:{id:'synthetic-account',name:'Synthetic User',email_verified:true,provider:'email'}});
  if(path.endsWith('/school-categories'))return route.fulfill({json:[]});
  return route.fulfill({json:{version:1,onboarding_complete:true,occupational_status:'employed',education:{},education_review_required:false}});
 });
}
test('saved CV upload, explicit selection and reload',async({page},testInfo)=>{
 await workspace(page);let cvs:CvDetail[]=[savedCv('cv-one')],selection={cv_id:'cv-one',version:1};const declarations:Declarations=structuredClone(emptyDeclarations);
 await page.route('**/api/v1/profile/capabilities',route=>route.fulfill({json:declarations}));
 await page.route('**/api/v1/cv{,/**}',route=>{
  const request=route.request(),path=new URL(request.url()).pathname;if(path.includes('/conversations'))return route.fallback();expect(request.headers()['x-elo-session']).toBe('synthetic-session');
  if(path.endsWith('/policy'))return route.fulfill({json:policy});
  if (path === '/api/v1/cv/skills') return route.fallback();
  if(path==='/api/v1/cv')return route.fulfill({json:{cvs,selection}});
  if(path.endsWith('/uploads')){expect(request.headers()['content-type']).toContain('multipart/form-data');const value=savedCv('cv-two');cvs=[...cvs,value];return route.fulfill({status:202,json:value});}
  if(path.endsWith('/selection')){const body=request.postDataJSON();expect(body.expected_version).toBe(selection.version);selection={cv_id:body.cv_id,version:selection.version+1};return route.fulfill({json:selection});}
  if(path.endsWith('/clarifications'))return route.fulfill({json:clarificationState(cvs.find(cv=>cv.id===path.split('/')[4])!)});
  return route.fulfill({json:cvs.find(c=>c.id===path.split('/')[4])!});
 });
 await page.goto('/cv');await openCvUploadPanel(page);await expectActiveCv(page,'cv-one');
 await page.getByLabel('CV document',{exact:true}).setInputFiles({name:'resume.pdf',mimeType:'application/pdf',buffer:Buffer.from('synthetic fixture; API mocked')});await page.getByRole('button',{name:'Analyse CV',exact:true}).click();
 await expect(page.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();await page.getByRole('button',{name:'Save and review later'}).click();
 await chooseCv(page,'cv-two');await page.locator('.cv-pick').getByRole('button',{name:'View details',exact:true}).click();await expect(page.getByRole('heading',{name:'Extracted results',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Skills Profile',exact:true}).click();await expect(page.locator('.cv-pick')).toHaveAttribute('data-shown-cv','cv-two');await expectActiveCv(page,'cv-one');
 await page.locator('.cv-pick-links').getByRole('button',{name:'Make active',exact:true}).click();await expect(page.getByRole('alertdialog')).toContainText('Pip may infer skills or experience levels you don’t have');await page.getByRole('alertdialog').getByRole('button',{name:'Review first',exact:true}).click();await expectActiveCv(page,'cv-one');
 await page.locator('.cv-pick-links').getByRole('button',{name:'Make active',exact:true}).click();await page.getByRole('alertdialog').getByRole('button',{name:'Make active anyway',exact:true}).click();await expectActiveCv(page,'cv-two');
 await page.reload();await openCvUploadPanel(page);await expectActiveCv(page,'cv-two');
 await page.setViewportSize({width:1440,height:1000});
 await page.screenshot({path:testInfo.outputPath('cv-desktop.png'),fullPage:true});
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.getByRole('button',{name:'About Skills Profile'}).focus();await expect(page.getByRole('button',{name:'About Skills Profile'})).toBeFocused();
 await page.screenshot({path:testInfo.outputPath('cv-mobile.png'),fullPage:true});
 const stored=await page.evaluate(()=>JSON.stringify([Object.entries(localStorage),Object.entries(sessionStorage)]));expect(stored).not.toContain('synthetic fixture');
});

test('jumps to the upload panel from the Skills Profile banner and keeps its coverage tied to the active CV', async ({page}) => {
 await workspace(page);
 await page.setViewportSize({width:390,height:680});
 await page.emulateMedia({reducedMotion:'reduce'});
 const active = {...savedCv('active'), profile_reviewed_effective_version:1};
 const other = {...savedCv('other'), display_name:'Other CV', skills:[], profile_reviewed_effective_version:1};
 await page.route('**/api/v1/profile/capabilities', route => route.fulfill({json:emptyDeclarations}));
 await page.route('**/api/v1/career/workspace', route => route.fulfill({json:careerFixture(route.request().url(), {
  phase:'ready', current:{goal:{
   _id:'synthetic-goal',version:1,target_type:'career_exploration',role:'Data analyst',field:'Analytics',readiness:'ready',
   skills:[
    {item_id:'python',name:'Python',category:'Technical',priority:'required',origin:'employer'},
    {item_id:'sql',name:'SQL',category:'Technical',priority:'required',origin:'employer'},
   ],
  }},
 })}));
 await page.route('**/api/v1/cv{,/**}', route => {
  const path = new URL(route.request().url()).pathname;
  if (path.endsWith('/policy')) return route.fulfill({json:policy});
  if (path === '/api/v1/cv') return route.fulfill({json:{cvs:[active,other],selection:{cv_id:active.id,version:1}}});
  if (path.endsWith('/active')) return route.fulfill({json:active});
  if (path.endsWith('/other')) return route.fulfill({json:other});
  return route.fallback();
 });

 await page.goto('/cv');
 const banner = page.locator('header').filter({has:page.getByRole('heading',{name:'Skills Profile',exact:true})});
 await expect(banner.getByRole('link',{name:'Data analyst'})).toBeVisible();
 await expect(banner).toContainText('1 of 2 Goal skills covered by your active CV');
 const upload = page.getByRole('region',{name:'Upload your CV'});
 const uploadHeading = upload.getByRole('heading',{name:'Upload a new CV'});
 await expect(uploadHeading).not.toBeInViewport();
 await banner.getByRole('button',{name:'Upload new CV'}).press('Enter');
 await expect(upload).toBeFocused();
 await expect(uploadHeading).toBeInViewport();
 await expect(upload.getByLabel('CV document')).toBeEnabled();

 await chooseCv(page,other.id);
 const cv = page.getByRole('region',{name:'Your CV',exact:true});
 await expect(cv.getByText('0/2')).toBeVisible();
 await expect(banner).toContainText('1 of 2 Goal skills covered by your active CV');
 for (const name of ['View details','Refine CV','Rename','Delete CV']) {
  await expect(cv.getByRole('button',{name,exact:true})).toHaveCSS('border-radius','999px');
 }
});

test('failed pending replacement preserves the selected source and offers processing retry',async({page})=>{
 await workspace(page);await page.route('**/api/v1/profile/capabilities',route=>route.fulfill({json:emptyDeclarations}));const first=savedCv('cv-one'),failed={...savedCv('cv-failed'),status:'failed' as const,error:{code:'provider_timeout',message:'Extraction timed out. Retry this file.',retryable:true}};
 await page.route('**/api/v1/cv{,/**}',route=>{const path=new URL(route.request().url()).pathname;if(path.includes('/conversations'))return route.fallback();if(path.endsWith('/policy'))return route.fulfill({json:policy});if (path === '/api/v1/cv/skills') return route.fallback();
  if(path==='/api/v1/cv')return route.fulfill({json:{cvs:[first,failed],selection:{cv_id:first.id,version:1}}});if(path.endsWith('/clarifications'))return route.fulfill({json:clarificationState(path.includes(first.id)?first:failed)});return route.fulfill({json:path.endsWith(first.id)?first:failed});});
 await page.goto('/cv');await openCvUploadPanel(page);await chooseCv(page,'cv-failed');await page.locator('.cv-pick').getByRole('button',{name:'View processing status'}).click();await expect(page.getByRole('heading',{name:'Processing failed: resume.pdf'})).toBeVisible();await expect(page.getByRole('button',{name:'Retry: Process your CV'})).toBeEnabled();await page.getByRole('button',{name:'Back to Skills Profile',exact:true}).click();await expectActiveCv(page,'cv-one');await expect((await openCvMenu(page)).getByRole('menuitem',{name:/^Make active/})).toHaveCount(0);
});


test('upload opens the review and save for later restores the same question after reload',async({page},testInfo)=>{
 await workspace(page);
 await page.route('**/api/v1/profile/capabilities',route=>route.fulfill({json:emptyDeclarations}));
 let source:CvDetail|null=null,opens=0,reviewStarts=0,answers=0;
 const firstQuestion='Which parts of the dashboard did you personally build?';
 const nextQuestion='How did you check that the dashboard was accurate?';
 const answer='I wrote the data import script and checked the totals.';
 const conversation={id:'explicit-review',cv_id:'uploaded-profile-cv',purpose:'skills_profile',revision:1,read_only:false,previous_conversation_id:null,active_question:null as null|{id:string;item_id:string;title:string;question:string;reason?:string},context:null,messages:[] as object[],next_before:null,limits:{max_message_chars:4000,max_messages:500}};
 const addMessage=(role:'user'|'assistant',text:string,questionId?:string)=>{
  const sequence=conversation.messages.length+1;
  conversation.messages.push({id:`message-${sequence}`,sequence,role,text,created_at:'2026-11-02T00:00:00Z',actions:[],question_id:questionId});
 };
 await page.route('**/api/v1/cv{,/**}',route=>{
  const request=route.request(),path=new URL(request.url()).pathname;
  if(path.includes('/conversations')){
   if(request.method()==='POST'&&path.endsWith('/conversations')){opens++;expect(request.postDataJSON().purpose).toBe('skills_profile');return route.fulfill({json:conversation});}
   if(request.method()==='POST'&&path.endsWith('/messages')){
    const body=request.postDataJSON();
    expect(body.expected_revision).toBe(conversation.revision);
    conversation.revision++;
    addMessage('user',body.text);
    if(body.command==='review'){
     reviewStarts++;
     addMessage('assistant',firstQuestion,'personal-work');
     conversation.active_question={id:'personal-work',item_id:source!.items[0].id,title:'Team dashboard',question:firstQuestion,reason:'This clarifies what you personally did in Team dashboard.'};
    }else{
     expect(body.text).toBe(answer);
     answers++;
     addMessage('assistant',nextQuestion,'verification');
     conversation.active_question={id:'verification',item_id:source!.items[0].id,title:'Team dashboard',question:nextQuestion};
    }
   }
   return route.fulfill({json:conversation});
  }
  if(path.endsWith('/policy'))return route.fulfill({json:policy});
  if (path === '/api/v1/cv/skills') return route.fallback();
  if(path==='/api/v1/cv')return route.fulfill({json:{cvs:source?[source]:[],selection:source?.status==='ready'?{cv_id:source.id,version:1}:{cv_id:null,version:0}}});
  if(path.endsWith('/uploads')){
   source={...savedCv('uploaded-profile-cv'),file_name:'synthetic-profile.pdf',status:'processing',tasks:[
    {id:'read_file',label:'Read your saved file',status:'running',detail:null,subtasks:[]},
    {id:'extract',label:'Identify your experience and skills',status:'pending',detail:null,subtasks:[]},
    {id:'check',label:'Check facts against your CV',status:'pending',detail:null,subtasks:[]},
    {id:'save',label:'Save your CV review',status:'pending',detail:null,subtasks:[]},
   ]};
   return route.fulfill({status:202,json:source});
  }
  if(path.endsWith('/clarifications'))return route.fulfill({json:clarificationState(source!)});
  return route.fulfill({json:source});
 });
 await page.goto('/cv');
 await expect(page.getByRole('heading',{name:'Upload your CV'})).toBeVisible();
 await expect(page.getByRole('button',{name:'Add skills by chat'})).toHaveCount(0);
 await expect(page.getByRole('textbox',{name:'Message Pip'})).toHaveCount(0);
 expect(opens).toBe(0);
 await page.screenshot({path:testInfo.outputPath('skills-summary-desktop.png'),fullPage:true});
 await page.getByLabel('CV document',{exact:true}).setInputFiles({name:'synthetic-profile.pdf',mimeType:'application/pdf',buffer:Buffer.from('Synthetic CV; extraction APIs mocked.')});
 await page.getByRole('button',{name:'Analyse CV',exact:true}).click();
 await expect(page).toHaveURL(/review=uploaded-profile-cv/);
 const cvRegion=page.getByRole('region',{name:'synthetic-profile.pdf'});
 const progress=cvRegion.getByRole('region',{name:'Reading your CV'});
 const step=progress.getByRole('status');
 const checklist=progress.getByRole('list',{name:'Reading your CV tasks'});
 await expect(step).toHaveText('Step 1 of 4: Read your saved file');
 await expect(checklist.getByRole('listitem')).toHaveCount(4);
 await expect(checklist.getByText('Read your saved file')).toBeVisible();
 await progress.screenshot({path:testInfo.outputPath('cv-reading-desktop.png')});
 expect(opens).toBe(0);expect(reviewStarts).toBe(0);
 await expect(step).toHaveText('Step 1 of 4: Read your saved file');
 await page.reload();
 await expect(step).toHaveText('Step 1 of 4: Read your saved file');
 expect(opens).toBe(0);expect(reviewStarts).toBe(0);
 await page.setViewportSize({width:390,height:844});
 await expect(checklist.getByText('Save your CV review')).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await progress.screenshot({path:testInfo.outputPath('cv-reading-mobile.png')});
 source={...source!,status:'ready',tasks:source!.tasks?.map(task=>({...task,status:'done'}))};
 await expect(page.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
 await expect(page.getByRole('list',{name:'Saved conversation messages'}).getByText(firstQuestion,{exact:true})).toBeVisible();
 expect(opens).toBe(1);expect(reviewStarts).toBe(1);
 await expect(page.getByRole('button',{name:'Why this question?'})).toHaveCount(0);
 await expect(page.getByRole('list',{name:'Saved conversation messages'})).toContainText('Team dashboard');
 await page.getByRole('textbox',{name:'Message Pip'}).fill(answer);
 await page.getByRole('button',{name:'Send message'}).click();
 await expect(page.getByText(nextQuestion,{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Save and review later'}).click();
 await expect(page).not.toHaveURL(/review=/);
 await page.reload();
 await openCvPanel(page);
 await expectActiveCv(page,'uploaded-profile-cv');
 await page.locator('.cv-pick').getByRole('button',{name:'View details',exact:true}).click();
 await expect(page).toHaveURL(/\?cv=uploaded-profile-cv$/);
 await expect(page.getByRole('heading',{name:'Extracted results',exact:true})).toBeVisible();
 const opensBeforeResultsReload=opens;
 await page.reload();
 await expect(page.getByRole('heading',{name:'Extracted results',exact:true})).toBeVisible();
 expect(opens).toBe(opensBeforeResultsReload);expect(reviewStarts).toBe(1);
 await page.getByRole('button',{name:'Skills Profile',exact:true}).click();
 await openCvPanel(page);
 await page.locator('.cv-pick').getByRole('button',{name:'Review CV',exact:true}).click();
 await expect(page.getByText(answer,{exact:true})).toBeVisible();
 await expect(page.getByText(nextQuestion,{exact:true})).toBeVisible();
 expect(reviewStarts).toBe(1);expect(answers).toBe(1);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('the CV panel sits beside the upload panel and stacks on mobile once the review is finished',async({page},testInfo)=>{
 await workspace(page);
 await page.route('**/api/v1/profile/capabilities',route=>route.fulfill({json:emptyDeclarations}));
 const source={...savedCv('reviewed-cv'),display_name:'Reviewed CV'};source.profile_reviewed_effective_version=source.effective_version;
 await page.route('**/api/v1/cv{,/**}',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.includes('/conversations'))return route.fallback();
  if(path.endsWith('/policy'))return route.fulfill({json:policy});
  if (path === '/api/v1/cv/skills') return route.fallback();
  if(path==='/api/v1/cv')return route.fulfill({json:{cvs:[source],selection:{cv_id:source.id,version:1}}});
  if(path.endsWith('/clarifications'))return route.fulfill({json:clarificationState(source)});
  return route.fulfill({json:source});
 });
 await page.setViewportSize({width:1280,height:900});
 await page.goto('/cv');
 await openCvPanel(page);
 const panel=page.getByRole('region',{name:'Your CV',exact:true}),upload=page.getByRole('region',{name:'Upload your CV',exact:true});
 await expect(panel.getByText('Reviewed CV',{exact:true})).toBeVisible();await expect(panel.getByRole('button',{name:/Switch CV/})).toHaveCount(0);
 const left=await panel.boundingBox(),right=await upload.boundingBox();
 expect(right!.x).toBeGreaterThan(left!.x+left!.width-1);expect(Math.abs(right!.y-left!.y)).toBeLessThan(2);
 await page.screenshot({path:testInfo.outputPath('cv-panel-desktop.png'),fullPage:true});
 await page.setViewportSize({width:390,height:844});
 const stackedPanel=await panel.boundingBox(),stackedUpload=await upload.boundingBox();
 expect(stackedUpload!.y).toBeGreaterThan(stackedPanel!.y+stackedPanel!.height-1);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:testInfo.outputPath('cv-panel-mobile.png'),fullPage:true});
 await page.setViewportSize({width:320,height:844});
 const info = page.getByRole('button',{name:'About Skills Profile'});
 await info.focus();
 await expect(page.getByRole('tooltip')).toBeInViewport({ratio:1});

});

test('CV selector switches between saved CVs, persists renamed titles and opens full-page review',async({page},testInfo)=>{
 await workspace(page);
 await page.route('**/api/v1/profile/capabilities',route=>route.fulfill({json:emptyDeclarations}));
 const sources=Array.from({length:14},(_,index)=>({...savedCv(`library-${index}`),display_name:`Application CV ${index+1}`,created_at:`2026-10-${String(25-index).padStart(2,'0')}T00:00:00Z`}));
 await page.route('**/api/v1/cv{,/**}',route=>{
  const request=route.request(),path=new URL(request.url()).pathname;
  if(path.includes('/conversations'))return route.fallback();
  if(path.endsWith('/policy'))return route.fulfill({json:policy});
  if (path === '/api/v1/cv/skills') return route.fallback();
  if(path==='/api/v1/cv')return route.fulfill({json:{cvs:sources,selection:{cv_id:sources[0].id,version:1}}});
  const source=sources.find(cv=>cv.id===path.split('/')[4])!;
  if(path.endsWith('/title')){source.display_name=request.postDataJSON().display_name;source.version++;}
  if(path.endsWith('/clarifications'))return route.fulfill({json:clarificationState(source)});
  return route.fulfill({json:source});
 });
 await page.goto('/cv');
 await openCvPanel(page);
 const trigger=page.getByRole('button',{name:/Switch CV/});
 await expect(trigger).toHaveAttribute('aria-expanded','false');await expect(trigger).toContainText('Application CV 1');
 const menu=await openCvMenu(page);
 await expect(menu.getByRole('menuitemradio')).toHaveCount(14);await expect(menu.getByRole('menuitemradio',{name:/Application CV 1\b/})).toBeFocused();
 await page.keyboard.press('Escape');await expect(menu).toBeHidden();await expect(trigger).toBeFocused();
 await openCvMenu(page);await page.mouse.click(5,5);await expect(page.getByRole('menu',{name:'Saved CVs'})).toBeHidden();
 await page.locator('.cv-pick-links').getByRole('button',{name:'Rename',exact:true}).click();await page.getByRole('textbox',{name:'CV title'}).fill('Software engineering CV');await page.getByRole('button',{name:'Save title'}).click();await expect(trigger).toContainText('Software engineering CV');
 await page.reload();await openCvPanel(page);await expect(trigger).toContainText('Software engineering CV');
 await page.screenshot({path:testInfo.outputPath('cv-selector-desktop.png'),fullPage:true});
 await page.locator('.cv-pick-links').getByRole('button',{name:'Review CV',exact:true}).click();await expect(page.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();await expect(page.getByRole('navigation',{name:'Main navigation'})).toBeHidden();
 await expect(page).toHaveURL(/review=library-0/);
 for(const viewport of [{width:1280,height:800},{width:390,height:844}]){
  await page.setViewportSize(viewport);
  expect(await page.locator('.cv-chat').evaluate(el=>Math.abs(el.getBoundingClientRect().height-innerHeight)<2)).toBe(true);
  await expect(page.getByRole('textbox',{name:'Message Pip'})).toBeInViewport();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:testInfo.outputPath(`cv-review-${viewport.width}.png`),fullPage:true});
 }
 await page.goBack();await openCvPanel(page);
 await page.goto('/cv?review=library-0&uploaded=1');
 await expect(page.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();
 await expect(page).toHaveURL(/review=library-0&uploaded=1$/);
 await page.goBack();await openCvPanel(page);
 await chooseCv(page,'library-3');await expect(trigger).toContainText('Application CV 4');
 await page.locator('.cv-pick-links').getByRole('button',{name:'Review CV',exact:true}).click();await page.reload();await expect(page.getByRole('textbox',{name:'Message Pip'})).toBeEnabled();await expect(page.getByRole('navigation',{name:'Main navigation'})).toBeHidden();await expect(page.locator('.cv-chat-header')).toContainText('Application CV 4');
 await page.getByRole('button',{name:'Save and review later'}).click();await openCvPanel(page);
 await page.getByRole('navigation',{name:'Main sections'}).getByRole('button',{name:'More'}).click();
 await expect(page.getByRole('dialog',{name:'More'})).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(page.getByRole('dialog',{name:'More'})).toHaveCount(0);
 await page.screenshot({path:testInfo.outputPath('cv-selector-mobile.png'),fullPage:true});
});

test('Skills Profile downloads the shown original and keeps unavailable CVs readable', async ({page}) => {
 await workspace(page);
 const active = {...savedCv('legacy'), source_available:false};
 const shown = {...savedCv('stored'), file_name:'upload.pdf', display_name:'My edited title'};
 const original = Buffer.from('%PDF-1.7\nsynthetic original');
 await page.route('**/api/v1/profile/capabilities', route => route.fulfill({json:emptyDeclarations}));
 await page.route('**/api/v1/cv{,/**}', route => {
  const request = route.request(), path = new URL(request.url()).pathname;
  if (path.endsWith('/policy')) return route.fulfill({json:policy});
  if (path === '/api/v1/cv') return route.fulfill({json:{cvs:[active,shown],selection:{cv_id:active.id,version:1}}});
  if (path.endsWith('/legacy')) return route.fulfill({json:active});
  if (path.endsWith('/stored')) return route.fulfill({json:shown});
  if (path.endsWith('/stored/download')) {
   expect(request.headers()['x-elo-session']).toBe('synthetic-session');
   return route.fulfill({body:original,contentType:'application/pdf'});
  }
  return route.fallback();
 });
 await page.goto('/cv');
 await openCvPanel(page);
 await expect(page.getByText('Original file unavailable')).toBeVisible();
 await expect(page.getByRole('button',{name:'Download CV'})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'View details',exact:true})).toBeEnabled();
 await chooseCv(page,shown.id);
 const pending = page.waitForEvent('download');
 await page.getByRole('button',{name:'Download CV'}).click();
 const download = await pending;
 expect(download.suggestedFilename()).toBe('CV.pdf');
 const chunks = [];
 for await (const chunk of await download.createReadStream()) chunks.push(chunk);
 expect(Buffer.concat(chunks)).toEqual(original);
 await expectActiveCv(page,active.id);
});
