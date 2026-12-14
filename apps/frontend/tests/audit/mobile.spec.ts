import { test } from '@playwright/test';
import { workspace, roadmap, review, planner } from '../fixtures/roadmap-workspace';
import { policy, emptyDeclarations } from '../fixtures/cv';
const out = process.env.AUDIT_OUT!;
const routes = (process.env.AUDIT_ROUTES ?? '/dashboard,/career-goal,/cv,/roadmap,/jobs,/chats-socials,/calendar,/profile,/settings,/settings/roadmap,/profile/billing,/career-goal/role,/career-goal/chat').split(',');
const socialSkills = [{id:'language.sql',name:'SQL'},{id:'language.python',name:'Python'},{id:'tool.power_bi',name:'Power BI'},{id:'tool.tableau',name:'Tableau'}];
const expertOf = (id:string,name:string) => ({id,name,bio:'I help people move into data roles and review portfolios.',accepting:true,role:'Senior Data Analyst',field:'Data',organisation:'Synthetic Studio',linkedin_url:null,open_slots:2,skills:socialSkills.slice(0,3),verified:true,years_experience:6,slots:[{id:'d06ecfbd-0405-4445-b6f9-8c6d0dd7b3d4',version:1,starts_at:'2030-01-08T11:00:00Z',durations:[30,60]}]});
const socials = (premium:boolean) => ({operator:false,goal_role:'Data Analyst',goal_available:true,access:premium?'enabled':'locked',credits:premium?3:0,expert_inbox:false,expert_application_status:'none',
 experts: premium ? [expertOf('analyst','Synthetic Analyst'),expertOf('mentor','Synthetic Mentor'),expertOf('lead','Synthetic Lead With A Long Name')] : [],
 recommendations: premium ? [{expert_id:'analyst',role_match:true,field_match:true,matched_skills:socialSkills.slice(0,1)}] : [], saved_expert_ids:[], connections:[], incoming:[], recommendation:null,
 bookings: premium ? [{id:'08f07748-08a4-4e0b-8492-17536d96d9e5',version:2,expert_id:'mentor',expert_name:'Synthetic Mentor',starts_at:'2030-01-08T11:00:00Z',duration_minutes:30,status:'accepted',question:'What do you work on each week?',meeting_url:'https://meet.example.test/x',credits:1,prep_done:false,notes:'',member_name:'Synthetic User'}] : []});
for (const path of routes) test(`audit ${path}`, async ({ page }) => {
 test.setTimeout(90_000);
 const pathname = path.split('?')[0];
 const signedOut = ['/', '/login', '/register', '/forgot-password'].includes(pathname);
 const onboarding = pathname === '/onboarding';
 const premium = process.env.AUDIT_PREMIUM === '1';
 if (process.env.AUDIT_VISIT === '1') await page.addInitScript(() => localStorage.setItem('elo.job-apply-visits.synthetic', JSON.stringify([{id:'0'.repeat(32),title:'Synthetic Data Intern',company:'Synthetic Pay'}])));
 if (!signedOut) await page.addInitScript(() => { localStorage.setItem('elo.access-epoch','1'); sessionStorage.setItem('elo.session',JSON.stringify({marker:'synthetic-token',epoch:'1'})); });
 const plan = roadmap();
 await page.route('**/api/**', async route => {
  const p = new URL(route.request().url()).pathname;
  if (p.endsWith('/auth/session')) return signedOut ? route.fulfill({status:401,json:{detail:'Signed out'}}) : route.fulfill({json:{id:'synthetic',name:'Synthetic User',email:'synthetic.user@example.test',provider:'local_test',onboarding_complete:!onboarding,email_verified:true,account_type:premium?'premium':'free',week_tokens:1}});
  if (p.endsWith('/auth-config')) return route.fulfill({json:{mode:'local_test',google_enabled:false,email_password_enabled:true}});
  if (onboarding && p === '/api/v1/profile') return route.fulfill({json:{version:0,onboarding_complete:false,onboarding_state:'new',education:{},occupational_status:null}});
  if (p === '/api/v1/profile/billing') return route.fulfill({json:{enabled:true,can_manage:premium,account_type:premium?'premium':'free',subscription_state:premium?'active':'none',subscription:premium?{cancel_at_period_end:false,period_end:'2027-01-05T00:00:00Z',unit_amount:799,currency:'sgd',interval:'month'}:null,week_tokens:1,premium_acc_access:null,week_price:{unit_amount:199,currency:'sgd'}}});
  if (p === '/api/v1/socials/experts/analyst/slots' || p === '/api/v1/socials/experts/mentor/slots') return route.fulfill({json:socials(true).experts[0].slots});
  if (p === '/api/v1/socials/workspace') return route.fulfill({json:socials(premium)});
  if (p === '/api/v1/socials/conversations') return route.fulfill({json:[]});
  if (p === '/api/v1/socials/expert-application/status') return route.fulfill({json:{status:'none'}});
  if (p === '/api/v1/socials/expert-application') return route.fulfill({json:{status:'none',version:0,details:null,email_verified:false,challenge:null,reason:null,skills:socialSkills}});
  if (p.startsWith('/api/v1/assessments/')) return route.fulfill({json:{version:0,stale:false,ready:false,model_available:true,result:null,operation:null,issues:[]}});
  if (p === '/api/v1/career/workspace/progress') return route.fulfill({json:{phase:'empty',session_id:null,revision:0,goal_id:null,selection_version:0,result_version:null,research_id:null,activities:[],error:null}});
  if (p === '/api/v1/career/discoveries/current') return route.fulfill({json:{session:null}});
  if (p.endsWith('/cv/policy')) return route.fulfill({json:policy});
  if (p === '/api/v1/cv') return route.fulfill({json:{cvs:[],selection:{cv_id:null,version:0}}});
  if (p.endsWith('/profile/skills-profile')) return route.fulfill({json:{version:0,status:'empty',saved_at:null,areas:{},entries:[]}});
  if (p.endsWith('/profile/capabilities')) return route.fulfill({json:emptyDeclarations});
  if (p === '/api/v1/jobs/filters') return route.fulfill({json:{job_types:[{value:'internship',count:1}],industries:[{value:'fintech',count:1}],workplaces:[{value:'hybrid',count:1}],companies:[{value:'Synthetic Pay',count:1}],last_synced_at:'2026-11-05T04:00:00Z'}});
  if (p === '/api/v1/jobs/applications') return route.fulfill({json:{items:[]}});
  if (p === '/api/v1/jobs/search') return route.fulfill({json:{items:[{id:'0'.repeat(32),title:'Synthetic Data Intern',company:'Synthetic Pay',industry:'fintech',location:'Singapore',department:null,job_type:'internship',workplace:'hybrid',posted_at:'2026-11-01T00:00:00Z',posted_at_estimated:false,application_deadline:null,excerpt:'Support synthetic payments analysis.',listing_url:'https://jobs.example.test/1',apply_url:'https://jobs.example.test/1/apply',provider:'lever',status:'open'}],total:1,next_cursor:null}});
  if (p === '/api/v1/jobs/external-searches') return route.fulfill({json:{items:[]}});
  if (p.startsWith('/api/v1/socials/')) return route.fulfill({json: p.endsWith('agenda') ? [] : {items:[]}});
  if (p === '/api/v1/roadmaps/calendars') return route.fulfill({json:{available:[],connections:[],busy:[],workspace_version:0}});
  if (p === '/api/v1/roadmaps/dashboard-source') return route.fulfill({json:{version:1,active:plan,active_review:review(plan),task_readiness:{}}});
  if (p === '/api/v1/roadmaps/learning') return route.fulfill({json:{has_roadmap:false,roadmap_id:null,skills_total:0,skills_started:0,skills_done:0,steps:[]}});
  if (p === '/api/v1/roadmaps/workspace') return route.fulfill({json:workspace({planner:planner({active:plan as never,active_review:review(plan)}),active:plan as never})});
  if (p === '/api/v1/career/goals/current') return route.fulfill({json:{goal:null,selection_version:0,dependent_results_need_review:false}});
  if (p === '/api/v1/career/workspace') return route.fulfill({json:{phase:'empty',current:{goal:null,selection_version:0,dependent_results_need_review:false},session_id:null,revision:0,kind:null,research_id:null,research_version:null,coverage:[],error:null,expires_at:null,exploration_id:null}});
  if (p.endsWith('/planning-inputs')) return route.fulfill({json:{profile_version:1,planning_revision:0,ready:false,issues:[],availability_periods:[]}});
  if (p.endsWith('/school-categories')) return route.fulfill({json:[]});
  if (p.startsWith('/api/v1/profile')) return route.fulfill({json:{version:2,onboarding_complete:true,occupational_status:'student',school_category:'university',education_review_required:false,education:{institution:{kind:'custom',name:'Synthetic University'},course:'Computing',study_year:3},current_study_year:3}});
  return route.fulfill({status:404,json:{detail:'not mocked'}});
 });
 if (process.env.AUDIT_WIDTH) await page.setViewportSize({ width: Number(process.env.AUDIT_WIDTH), height: 900 });
 await page.goto(path);
 await page.waitForTimeout(3500);
 for (const button of process.env.AUDIT_CLICK?.split(',') ?? []) { await page.getByRole('button', { name: button }).first().click(); await page.waitForTimeout(800); }
 const name = path.replace(/[\/?=&]/g,'_');
 const m = await page.evaluate(() => { const vw = innerWidth; const wide = [...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect(); return r.right > vw + 1 && r.width > 0 && getComputedStyle(e).position !== 'fixed'; }).slice(0,8).map(e => `${e.tagName.toLowerCase()}.${[...e.classList].join('.')} r=${Math.round(e.getBoundingClientRect().right)}`); return { sw: document.documentElement.scrollWidth, vw, h: document.documentElement.scrollHeight, wide }; });
 console.log(`AUDIT ${path} ${JSON.stringify(m)}`);
 await page.screenshot({ path: `${out}/${name}.png`, fullPage: true });
});
