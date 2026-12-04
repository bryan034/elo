import {expect,type Page} from '@playwright/test';
import {careerFixture,test} from './career-fixture';
import {roleGoal,roleResearch,roleResearchSources} from '../fixtures/role-research';
import {interviewResearch,interviewResearchSources,interviewStory} from '../fixtures/interview-research';

const goal={_id:'0'.repeat(24),version:1,target_type:'specific_job',role:'GenAI Delivery Intern',field:'Health technology',company:'Example Health',location:'Singapore',employment_type:'internship',seniority_level:null,job_url:null,skills:[],non_skill_requirements:roleGoal.requirements.map((description,index)=>({requirement_id:`r${index}`,category:'qualification',description,priority:'required',evidence:description,group_id:null,group_operator:'all',origin:'employer'})),responsibilities:roleGoal.duties,summary:'Coordinate GenAI projects with delivery teams.'};

async function mockCareer(page:Page,requests:{researchWrites?:number;summaryCalls?:number}){
 const interview=structuredClone(interviewResearch);
 for(const finding of interview.findings)if(finding.round_number===2)finding.round_name='Technical interview with the hiring manager';
 await page.addInitScript(()=>{localStorage.setItem('elo.access-epoch','1');sessionStorage.setItem('elo.session',JSON.stringify({marker:'synthetic-session',epoch:'1'}));});
 await page.route('**/api/v1/profile**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/auth-config'))return route.fulfill({json:careerFixture(route.request().url(),{mode:'email',google_enabled:false})});
  if(path.endsWith('/auth/session'))return route.fulfill({json:careerFixture(route.request().url(),{id:'synthetic-account',name:'Synthetic User',email_verified:true,provider:'email'})});
  return route.fulfill({json:careerFixture(route.request().url(),{version:1,onboarding_complete:true,occupational_status:'employed',education:{}})});
 });
 await page.route('**/api/v1/career/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.includes('/v2/')||path.endsWith('/interview-prep')||path.endsWith('/role-summary')){requests.summaryCalls=(requests.summaryCalls||0)+1;return route.fulfill({status:503,json:{detail:'No research summary should be requested.'}});}
  if(path.endsWith('/context/assessment'))return route.fulfill({json:careerFixture(route.request().url(),{status:'evaluated',cv_uploaded:true,skills_evaluated:true})});
  if(path.endsWith('/opportunity-research/progress'))return route.fulfill({json:{status:'completed',finished:true,result_version:'v1',categories:{}}});
  if(path.endsWith('/opportunity-research')){
   if(route.request().method()==='POST')requests.researchWrites=(requests.researchWrites||0)+1;
   return route.fulfill({json:{available:true,status:'completed',finished:true,job_id:'job',career_target_id:goal._id,research_id:'research',sources:[...interviewResearchSources,...roleResearchSources],error_code:null,updated_at:'2026-11-21T08:00:00Z',
    interview_story:{...interviewStory,overview:'HR call · Moderate',overview_ids:[interviewResearch.findings[0].finding_id,interviewResearch.findings[3].finding_id],rounds:interviewStory.rounds.map(round=>round.number===2?{...round,summary:'Online call · hiring manager',tags:['Video','45 min']}:round)},round_titles:{'1':'HR call','2':'Technical interview','3':'Final interview'},categories:{interview_intelligence:interview,...roleResearch}}});
  }
  return route.fulfill({json:careerFixture(route.request().url(),{phase:'ready',review:{review_id:'1'.repeat(24),version:1,target_type:'specific_job',extraction:goal,requirements_need_review:false},current:{selection_version:1,goal},research:null,coverage:[],error:null,retry_after:null})});
 });
}

async function expandAll(page:Page){
 const brief=page.locator('.brief');
 for(;;){
  const closed=brief.locator('button.brief-toggle[aria-expanded="false"]');
  if(!await closed.count())break;
  await closed.first().click();
 }
}

async function noHorizontalScroll(page:Page){
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
}

async function citationsResolve(page:Page,prefix:string,titles:string[]){
 const chips=page.locator('.brief a.brief-cite:visible');
 const count=await chips.count();
 expect(count).toBeGreaterThan(0);
 for(let i=0;i<count;i++){
  const chip=chips.nth(i);
  const n=Number(await chip.textContent());
  await expect(chip).toHaveAttribute('href',`#${prefix}-src-${n}`);
  await expect(page.locator(`#${prefix}-src-${n}`)).toContainText(titles[n-1]);
 }
}

async function capture(page:Page,name:string){
 for(const width of [1280,390]){
  await page.setViewportSize({width,height:900});
  await noHorizontalScroll(page);
  await page.screenshot({path:test.info().outputPath(`${name}-${width}.png`),fullPage:true,animations:'disabled'});
 }
 await page.setViewportSize({width:1280,height:900});
}

test('About the role displays saved findings, goal details and citations without a summary on desktop and phone',async({page})=>{
 const requests:{researchWrites?:number;summaryCalls?:number}={};
 await mockCareer(page,requests);
 await page.setViewportSize({width:1280,height:900});
 await page.goto('/career-goal/role');
 await expect(page.getByRole('region',{name:'The people around you'})).toContainText(roleResearch.internship_insights!.findings[2].value);
 await expect(page.getByRole('region',{name:'Getting in'})).toContainText(roleGoal.requirements[0]);
 await expect(page.getByRole('region',{name:'Your day-to-day'})).toContainText(roleGoal.duties[0]);
 await expect(page.getByRole('region',{name:'What it pays'}).locator('.role-stat-value')).toHaveText('S$1,799/mo');
 await expect(page.getByRole('note')).toContainText('7 public sources');
 await expect(page.getByRole('note')).toContainText('Pip can get details wrong');
 await expect(page.getByRole('navigation',{name:'Sections'}).getByRole('link')).toHaveText(['Getting in','Your day-to-day','The people around you','The pace','What it pays','What comes next']);
 await capture(page,'about-role-findings');

 const pace=page.getByRole('region',{name:'The pace'});
 await pace.getByRole('link',{name:/^Source 7: /}).first().click();
 await expect(page.locator('#role-src-7')).toHaveClass(/is-flash/);
 await expect(page.locator('#role-src-7')).toBeInViewport();
 await expect(page.locator('#role-src-7 a')).toBeFocused();
 const toggle=page.getByRole('button',{name:'Show fewer sources'});
 await toggle.focus();await page.keyboard.press('Enter');
 await expect(page.locator('#role-src-6')).toHaveCount(0);

 await expandAll(page);
 await expect(page.getByRole('region',{name:'Your day-to-day'}).locator('ol.role-duties > li')).toHaveCount(6);
 await expect(page.getByText(/limited time to mentor/)).toBeVisible();
 await citationsResolve(page,'role',[1,3,4,5,6,7,2].map(n=>roleResearchSources[n-1].title!));
 await capture(page,'about-role-expanded');

 await expect(page.getByRole('button',{name:/Refresh research|Research opportunity/})).toHaveCount(0);
 await page.reload();
 await expect(page.getByRole('region',{name:'The people around you'})).toContainText(roleResearch.internship_insights!.findings[2].value);
 expect(requests.summaryCalls||0).toBe(0);
 expect(requests.researchWrites||0).toBe(0);
});

test('Interview preparation tells the rounds as a numbered story with a growing vine on desktop and phone',async({page})=>{
 const requests:{researchWrites?:number;summaryCalls?:number}={};
 await mockCareer(page,requests);
 await page.setViewportSize({width:1280,height:900});
 await page.goto('/career-goal/interview');
 const technical=page.getByRole('region',{name:'2. Technical interview'});
 await expect(technical).toContainText(interviewResearch.findings[4].value);
 await expect(technical.getByRole('heading',{level:4})).toHaveText(['What happens','What they ask','How to prepare']);
 await expect(technical).toContainText('SQL joins');
 await expect(page.getByRole('region',{name:'1. HR call'})).toContainText(interviewResearch.findings[8].value);
 await expect(page.getByRole('region',{name:'3. Final interview'})).toContainText('Nothing specific reported for this round.');
 await expect(page.getByRole('region',{name:'4. How it felt'})).toContainText(interviewResearch.findings[6].value);
 await expect(page.getByRole('region',{name:'5. Sources'})).toBeVisible();
 await expect(page.getByRole('note')).toContainText('Researched 21 Nov 2026 from 7 public sources.');
 await expect(page.getByRole('note')).toContainText('Pip can get details wrong');
 const rounds=page.getByRole('navigation',{name:'Interview rounds'}).getByRole('link');
 await expect(rounds).toHaveCount(3);
 await expect(rounds.nth(1)).toContainText('Online call · hiring manager');
 await expect(rounds.nth(1).locator('.story-round-tags > span')).toHaveText(['Video','45 min']);
 await expect(page.getByRole('heading',{name:'What to expect'}).locator('xpath=following-sibling::p[1]')).toContainText('3 reported interview rounds · HR call · Moderate');
 expect(await technical.locator('.story-beat h4').evaluateAll(items=>items.map(item=>getComputedStyle(item,'::before').content))).toEqual(['counter(beat)','counter(beat)','counter(beat)']);
 await expect(rounds.nth(0)).toContainText(interviewResearch.findings[7].value);
 await expect(page.getByRole('navigation',{name:'Sections'}).getByRole('link')).toHaveText(['1HR call','2Technical interview','3Final interview','4How it felt','5Sources']);
 const nodes=await page.locator('.story-node').evaluateAll(items=>items.map(item=>getComputedStyle(item).backgroundColor));
 expect(nodes).toHaveLength(5);
 expect(new Set(nodes).size).toBe(1);

 const vine=page.locator('.story-vine');
 await expect(vine).toHaveAttribute('aria-hidden','true');
 const tip=async()=>vine.locator('[data-vine-tip]').evaluateAll(items=>items.map(item=>item.getAttribute('transform')));
 const before=await tip();
 await rounds.nth(2).click();
 await expect(page.getByRole('navigation',{name:'Sections'}).getByRole('link',{name:'Final interview',exact:true})).toHaveAttribute('aria-current','location');
 await expect.poll(tip).not.toEqual(before);
 await capture(page,'interview-story');

 const tipDistance=async(pointerY:number)=>vine.evaluate((svg,pointerY)=>{
  const {top,height}=svg.getBoundingClientRect();
  const tip=svg.querySelector('[data-vine-tip]');
  const match=tip?.getAttribute('transform')?.match(/ ([\d.]+)\)$/);
  const expectedLength=Math.max(0,Math.min(height,pointerY-top));
  return match?Math.abs(Number(match[1])-expectedLength):Infinity;
 },pointerY);
 for(const width of [390,1280]){
  await page.setViewportSize({width,height:900});
  await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
  await expect.poll(()=>vine.evaluate(svg=>svg.getBoundingClientRect().bottom)).toBeLessThan(899);
  await page.mouse.move(width/2,899);
  await expect.poll(()=>tipDistance(899)).toBeLessThan(1);
 }

 await page.getByRole('region',{name:'4. How it felt'}).getByRole('link',{name:'Source 7: Interview report 7'}).click();
 await expect(page.locator('#interview-src-7')).toHaveClass(/is-flash/);
 await expect(page.locator('#interview-src-7 a')).toBeFocused();
 await citationsResolve(page,'interview',[0,3,1,2,4,5,6].map(index=>interviewResearchSources[index].title!));
 await page.evaluate(()=>scrollTo(0,document.querySelector('.story-vine')!.getBoundingClientRect().top+scrollY-700));
 await page.mouse.move(640,760);
 await expect.poll(()=>tipDistance(760)).toBeLessThan(1);
 await page.mouse.move(640,830);
 await expect.poll(()=>tipDistance(830)).toBeLessThan(1);
 await page.evaluate(()=>scrollBy(0,80));
 await expect.poll(()=>tipDistance(830)).toBeLessThan(1);
 await page.evaluate(()=>window.dispatchEvent(new PointerEvent('pointermove',{pointerType:'touch'})));
 await expect.poll(()=>tipDistance(900)).toBeLessThan(1);

 await expect(page.getByRole('button',{name:/Refresh research|Research opportunity/})).toHaveCount(0);
 await page.reload();
 await expect(page.getByRole('region',{name:'2. Technical interview'})).toContainText(interviewResearch.findings[4].value);
 expect(requests.summaryCalls||0).toBe(0);
 expect(requests.researchWrites||0).toBe(0);
});
