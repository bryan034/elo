import { test, expect } from '@playwright/test';
import { careerFixture } from './career-fixture';

test('Home sends the person to Career Goal to compare and then to the roadmap, without changing anything', async ({ page }, testInfo) => {
 let offline = true;
 let compared = false; const commands: string[] = [];
 await page.addInitScript(() => { localStorage.setItem('elo.access-epoch','1'); sessionStorage.setItem('elo.session',JSON.stringify({marker:'synthetic-session',epoch:'1'})); });
 await page.route('**/api/v1/**', route => {
  const path = new URL(route.request().url()).pathname;
  const method = route.request().method();
  if (method !== 'GET') commands.push(path);
  const respond = (json: Parameters<typeof careerFixture>[1]) => route.fulfill({json: careerFixture(route.request().url(),json)});
  if (path.endsWith('/auth-config')) return respond({mode:'email',google_enabled:false});
  if (path.endsWith('/auth/session')) return respond({id:'synthetic-account',name:'Synthetic User',email_verified:true,provider:'email'});
  if (path.endsWith('/school-categories')) return respond([]);
  if (path === '/api/v1/profile') return respond({version:1,onboarding_complete:true,occupational_status:'employed',education:{},education_review_required:false});
  if (path.endsWith('/profile/skills-profile')) return respond({version:1,status:'saved',saved_at:'2026-11-10T00:00:00Z',areas:{},entries:[]});
  if (path.endsWith('/profile/capabilities')) return respond({version:1,declarations:[],limits:{name:120,description:2000}});
  if (path.endsWith('/cv/skills')) return respond({cv_id:null,cv_version:null,profile_version:1,declarations_version:1,skills:[{key:'python',name:'Python',basis:'declared',sources:[]}],skill_groups:{Python:'Technical coding'},skill_subgroups:{}});
  if (path === '/api/v1/cv') return respond({cvs:[],selection:{cv_id:null,version:0}});
  if (path.endsWith('/career/goals/current')) return respond({goal:{_id:'012345678901234567890123',version:1,field:'Software',company:null,location:null,seniority_level:null,job_url:null,interests:[],preferences:[],readiness:'ready',exploration_draft_id:null,exploration_draft_version:null,role:'Synthetic Developer',target_type:'specific_job',skills:[{item_id:'python',name:'Python',category:'Technical coding',priority:'required',origin:'employer'}]},selection_version:1});
  if (path.endsWith('/assessments/context')) return respond({ready:true,model_available:true,research_coverage:'unavailable',input_hash:'synthetic-inputs',goal:{role:'Synthetic Developer'}});
  if (path === '/api/v1/assessments' && method === 'POST') {compared=true; return respond({version:2,operation:{id:'synthetic-operation',status:'succeeded'}});}
  if (path.endsWith('/assessments/current') && offline) return route.fulfill({status:503, json:{detail:'Unavailable'}});
  if (path.endsWith('/assessments/current')) return respond({version:compared?2:0,stale:false,ready:true,issues:[],operation:null,result:compared?{id:'comparison',input_hash:'synthetic-inputs',role:'Synthetic Developer',research_coverage:'unavailable',groups:[],priorities:['job:python'],job_skill_gaps:[{ref:'job:python',name:'Python',match_status:'confirmed_shortfall',components:[{status:'confirmed_shortfall',explanation:'Synthetic declared limitation.',evidence_refs:[]}]}]}:null});
  if (path.includes('/roadmaps/workspace')) return respond({version:0,messages:[],operation:null,context:{ready:true},planner:{config:{},runway:{resolved:{},calendar:null},active:null,candidate:null}});
  if (path.endsWith('/roadmaps/learning')) return respond({has_roadmap:false,steps:[]});
  if (path.endsWith('/jobs/applications')) return respond({items:[]});
  return respond({});
 });
 await page.goto('/dashboard');
 await expect(page.getByRole('heading',{name:'Welcome back, Synthetic.'})).toBeVisible();
 expect(await page.evaluate(() => { const hero = document.querySelector('.ws-hero')!; return Math.round(hero.nextElementSibling!.getBoundingClientRect().top - hero.getBoundingClientRect().bottom); })).toBe(18);
 const hero = page.locator('.ws-hero');
 await expect(hero.getByRole('button', { name: 'Retry comparison' })).toBeVisible();
 await expect(hero.locator('[aria-current=step]')).toHaveCount(0);
 offline = false;
 await hero.getByRole('button', { name: 'Retry comparison' }).click();
 await expect(hero.locator('[aria-current=step]')).toHaveAttribute('href', '/career-goal');
 await expect(hero.getByRole('heading',{name:'Compare your skills with your career goal'})).toBeVisible();
 await expect(hero.getByRole('link',{name:'Compare my skills'})).toHaveAttribute('href','/career-goal');
 await expect(page.getByRole('article',{name:/Today/}).getByRole('heading',{name:'Your daily tasks appear here'})).toBeVisible();
 compared = true;
 await page.reload();
 await expect(hero.getByRole('link',{name:'Generate roadmap'})).toHaveAttribute('href','/roadmap');
 await expect(hero.locator('[aria-current=step]')).toHaveAttribute('href', '/roadmap');
 expect(commands).toEqual([]);
 for (const width of [1440,390]) {
  await page.setViewportSize({width,height:1000});
  await page.screenshot({path:testInfo.outputPath(`home-${width}.png`),fullPage:true});
 }
});
