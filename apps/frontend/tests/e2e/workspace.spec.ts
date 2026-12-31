import { test, expect } from '@playwright/test';
import { blankPlanner } from '../fixtures/roadmap-workspace';
import { mockEmptyConversation } from '../fixtures/cv-ui';
import { policy, emptyDeclarations } from '../fixtures/cv';
import { featureFlags } from '../../src/lib/feature-flags';

const jobsPages: string[][] = featureFlags.jobs ? [['Search Jobs','Search Jobs']] : [];

const categories = [{ id: 'university', label: 'University' }, { id: 'secondary', label: 'Secondary School' }];
test('workspace uses saved profile data, preserves navigation and leaves missing services disconnected', async ({ page },testInfo) => {
 await mockEmptyConversation(page);
 await page.addInitScript(() => { localStorage.setItem('elo.access-epoch','1'); sessionStorage.setItem('elo.session',JSON.stringify({marker:'synthetic-token',epoch:'1'})); });
 const apiCalls: string[] = [];
 let saved = { version: 0, onboarding_complete:true, occupational_status: null as string | null, school_category: null as string | null, education_context: null as string | null, education_review_required: false, education: {} as Record<string, unknown>, current_study_year: null as number | null };
 await page.route('**/api/**', async route => {
  const url = new URL(route.request().url());
  if(url.pathname.startsWith('/api/v1/assessments/')) return route.fulfill({json:{version:0,stale:false,ready:false,model_available:true,result:null,operation:null,issues:[]}});
  if (url.pathname.includes('/cv/conversations')) return route.fallback();
    if (url.pathname.endsWith('/auth/session')) return route.fulfill({json:{id:'synthetic',name:'Synthetic',provider:'local_test',onboarding_complete:false}});
    if (url.pathname.endsWith('/auth/logout')) return route.fulfill({json:{ok:true}});
  if (url.pathname === '/api/v1/career/workspace/progress') return route.fulfill({json:{phase:'empty',session_id:null,revision:0,goal_id:null,selection_version:0,result_version:null,research_id:null,activities:[],error:null}});
  if (url.pathname === '/api/v1/career/discoveries/current') return route.fulfill({json:{session:null}});
  if (url.pathname.startsWith('/api/v1/notifications')) return route.fulfill({json:{items:[],unread_count:0}});
  apiCalls.push(url.pathname);
  if(url.pathname.endsWith('/cv/policy'))return route.fulfill({json:policy});
  if (url.pathname === '/api/v1/cv/skills') return route.fallback();
  if(url.pathname === '/api/v1/cv')return route.fulfill({json:{cvs:[],selection:{cv_id:null,version:0}}});
  if(url.pathname === '/api/v1/jobs/filters')return route.fulfill({json:{job_types:[{value:'internship',count:1}],industries:[{value:'fintech',count:1}],workplaces:[{value:'hybrid',count:1}],companies:[{value:'Synthetic Pay',count:1}],last_synced_at:'2026-11-05T04:00:00Z'}});
  if(url.pathname === '/api/v1/jobs/applications')return route.fulfill({json:{items:[]}});
  if(url.pathname === '/api/v1/cv/network-experience')return route.fulfill({status:503,json:{detail:'Service unavailable'}});
  if(url.pathname === '/api/v1/socials/profile')return route.fulfill({status:503,json:{detail:'Service unavailable'}});
  if(url.pathname === '/api/v1/socials/agenda')return route.fulfill({json:[]});
  if(featureFlags.eventHosting && url.pathname === '/api/v1/socials/events/community/calendar')return route.fulfill({json:{items:[]}});
  if(url.pathname === '/api/v1/jobs/search')return route.fulfill({json:{items:[{id:'0'.repeat(32),title:'Synthetic Data Intern',company:'Synthetic Pay',industry:'fintech',location:'Singapore',department:null,job_type:'internship',workplace:'hybrid',posted_at:'2026-11-01T00:00:00Z',posted_at_estimated:false,application_deadline:null,excerpt:'Support synthetic payments analysis.',listing_url:'https://jobs.example.test/1',apply_url:'https://jobs.example.test/1/apply',provider:'lever',status:'open'}],total:1,next_cursor:null}});
  if(url.pathname.endsWith('/profile/skills-profile'))return route.fulfill({json:{version:0,status:'empty',saved_at:null,areas:{},entries:[]}});
  if(url.pathname.endsWith('/profile/capabilities'))return route.fulfill({json:emptyDeclarations});
  if(url.pathname === '/api/v1/roadmaps/calendars') {
   expect(route.request().method()).toBe('GET');
   return route.fulfill({json:{available:[],connections:[],busy:[],workspace_version:0}});
  }
  if(url.pathname === '/api/v1/roadmaps/dashboard-source')return route.fulfill({json:{version:0,active:null,active_review:null,task_readiness:{}}});
  if(url.pathname === '/api/v1/roadmaps/learning')return route.fulfill({json:{has_roadmap:false,roadmap_id:null,skills_total:0,skills_started:0,skills_done:0,steps:[]}});
  if(url.pathname === '/api/v1/jobs/external-searches')return route.fulfill({json:{items:[{name:'LinkedIn',url:`https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(url.searchParams.get('q')!).replaceAll('%20','+')}&location=Singapore`},{name:'Indeed',url:'https://sg.indeed.com/jobs?q=x&l=Singapore'}]}});
  if(url.pathname === '/api/v1/career/goals/current')return route.fulfill({json:{goal:null,selection_version:0,dependent_results_need_review:false}});
  if(url.pathname === '/api/v1/career/workspace')return route.fulfill({json:{phase:'empty',current:{goal:null,selection_version:0,dependent_results_need_review:false},session_id:null,revision:0,kind:null,research_id:null,research_version:null,coverage:[],error:null,expires_at:null,exploration_id:null}});
  if(url.pathname === '/api/v1/roadmaps/workspace') {
   expect(route.request().method()).toBe('GET');
   return route.fulfill({json:{planner:blankPlanner(),version:0,messages:[],operation:null,active:null,draft:null,assessment:null,stale:false,context:{ready:false,model_available:true,issues:[{source:'cv',message:'Upload, extract and select a CV before planning.',href:'/cv'},{source:'career',message:'Extract a Career goal before planning.',href:'/career-goal'}],planning_defaults:{application_date:null,weekly_hours:null,availability_periods:[]}}}});
  }
  expect(url.pathname.startsWith('/api/v1/profile'),`unexpected request ${url.pathname}`).toBe(true);
  if (url.pathname.endsWith('/planning-inputs')) return route.fulfill({json:{profile_version:saved.version,planning_revision:0,ready:false,issues:[],availability_periods:[]}});
  if(url.pathname.endsWith('/auth-config')) return route.fulfill({json:{mode:'local_test'}});
  if(url.pathname.endsWith('/school-categories')) return route.fulfill({json:categories});
  if(url.pathname.endsWith('/institutions')) return route.fulfill({json:{items:[],total:0,offset:0,limit:25,snapshot_date:'2026-10-24',coverage_note:'Test fixture'}});
  if(url.pathname.endsWith('/school-countries')) return route.fulfill({json:[]});
  if(route.request().method()==='PATCH') {
   const input=route.request().postDataJSON();
   expect(input.expected_version).toBe(saved.version);
   saved={...saved,...input,education:input.education,version:saved.version+1,current_study_year:input.education.study_year};
  }
  return route.fulfill({json:saved});
 });
 await page.goto('/profile/edit');
 await expect(page).toHaveTitle('Edit profile · elo');
 const navStyles = () => page.locator('.side a[href="/calendar"], .side .me, .side .pip-chats-toggle, .side .notif-toggle').evaluateAll(items => items.map(item => {
  const style = getComputedStyle(item);
  return [style.fontSize, style.color, style.padding, style.borderRadius, style.minHeight];
 }));
 await expect(page.locator('.side .notif-toggle')).toBeVisible();
 const initialStyles = await navStyles();
 const pip = page.getByRole('button', { name: 'Open Pip' });
 await expect(pip).toBeVisible();
 const bell = page.getByRole('button', { name: 'Notifications' });
 await bell.click();
 const notifications = page.getByRole('dialog', { name: 'Notifications' });
 await expect(notifications).toHaveCSS('backdrop-filter', /blur/);
 const partialSwipe = await notifications.evaluate(panel => {
  const left = panel.getBoundingClientRect().left;
  panel.dispatchEvent(new WheelEvent('wheel', { deltaX: -32, bubbles: true, cancelable: true }));
  return panel.getBoundingClientRect().left - left;
 });
 expect(partialSwipe).toBeCloseTo(32);
 await expect(notifications).toHaveCSS('transform', 'none');

 const animated = await notifications.evaluate(panel => new Promise<boolean>(resolve => {
  const observer = new MutationObserver(() => {
   if (!panel.getAnimations().length) return;
   observer.disconnect();
   window.clearTimeout(timeout);
   resolve(panel.isConnected);
  });
  const timeout = window.setTimeout(() => {
   observer.disconnect();
   resolve(false);
  }, 2000);
  observer.observe(panel, { attributes: true, attributeFilter: ['style'] });
  panel.dispatchEvent(new WheelEvent('wheel', { deltaX: -40, bubbles: true, cancelable: true }));
  panel.parentElement?.dispatchEvent(new WheelEvent('wheel', { deltaX: -40, bubbles: true, cancelable: true }));
 }));
 expect(animated).toBe(true);
 await expect(notifications).toBeHidden();
 await expect(bell).toBeFocused();
 await pip.click();
 const pipPanel = page.getByRole('region', { name: 'Ask Pip for help' });
 await expect(pipPanel.getByText('What do you need help with?')).toBeVisible();
 await expect(pipPanel.getByRole('button', { name: 'Discuss my career goal' })).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(pipPanel).toBeHidden();
 await expect(pip).toBeFocused();

 await expect(page.getByRole('button',{name:'Save background'})).toBeEnabled();
 await page.getByRole('combobox',{name:'Occupational status'}).selectOption('student');
 await page.getByRole('combobox',{name:'Education path'}).selectOption('university');
 await page.getByRole('button',{name:'My institution is not listed'}).click();
 await page.getByRole('textbox',{name:'Institution name'}).fill('Synthetic College');
 await page.getByRole('textbox',{name:'What course are you studying?'}).fill('Design & Computing');
 await page.getByRole('spinbutton',{name:/Current study level/}).fill('3');
 await page.getByRole('button',{name:'Save background'}).click();
 await expect(page.getByText('Profile saved.')).toBeVisible();
 await page.getByRole('link',{name:'Home',exact:true}).first().click();
 await expect(page.locator('.side-bottom .me')).toContainText('Synthetic College');
 await expect(page).toHaveURL(/\/dashboard$/);
 await page.reload();
 await expect(page).toHaveTitle('Home · elo');
 await expect(page.getByRole('list', { name: 'Setup steps' })).toBeVisible();
 expect(await navStyles()).toEqual(initialStyles);
 await expect(page.locator('.side-bottom .me')).toContainText('Synthetic College');
 await page.screenshot({path:testInfo.outputPath('home-desktop.png'),fullPage:true});
 for (const [label,heading] of [['Roadmap','Roadmap'],['Skills Profile','Skills Profile'],...jobsPages,['Calendar','Calendar']]) {
  const link=page.getByRole('complementary',{name:'Workspace'}).getByRole('link',{name:label,exact:true});
  await link.click();
  await expect(link).toHaveAttribute('aria-current','page');
  await expect(page).toHaveTitle(heading + ' · elo');
  await expect(page.getByRole('heading',{level:1,name:heading})).toBeVisible();
  if(label==='Skills Profile'){await page.screenshot({path:testInfo.outputPath('skills-desktop.png'),fullPage:true});await expect(page.getByRole('heading',{name:'Upload your CV'})).toBeVisible();await expect(page.getByRole('textbox',{name:'Message Pip'})).toHaveCount(0);}
  else if(label==='Search Jobs'){
   await expect(page.getByRole('textbox',{name:'Job title or keywords'})).toBeVisible();
   await page.getByRole('textbox',{name:'Job title or keywords'}).fill('Data analyst');
   await page.getByRole('button',{name:'Find jobs',exact:true}).click();
   await expect(page.getByRole('link',{name:/LinkedIn/})).toHaveAttribute('href',/keywords=Data\+analyst/);
   await expect(page.getByRole('link',{name:/LinkedIn/})).toHaveAttribute('target','_blank');
   await expect(page.getByRole('heading',{name:'Synthetic Data Intern'})).toBeVisible();
   await expect(page.getByRole('link',{name:/Apply on employer site/})).toHaveAttribute('href','https://jobs.example.test/1/apply');
   await expect(page.getByRole('link',{name:'Skills Profile',exact:true})).toHaveAttribute('href','/cv');
   await page.screenshot({path:testInfo.outputPath('jobs-desktop.png'),fullPage:true});
   const [employer]=await Promise.all([page.waitForEvent('popup'),page.getByRole('link',{name:/Apply on employer site/}).click()]);
   const applicationCheck=page.getByRole('region',{name:'Application check'});
   await expect(applicationCheck).toHaveCount(0);
   await employer.close();
   await page.bringToFront();
   await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await expect(applicationCheck).toContainText('Did you apply to Synthetic Data Intern at Synthetic Pay?');
   await page.screenshot({path:testInfo.outputPath('jobs-application-check.png')});
   await applicationCheck.getByRole('button',{name:'No',exact:true}).click();
   await expect(applicationCheck).toHaveCount(0);
   await expect(page.getByText('0 tracked')).toBeVisible();
  }
  else if(label==='Roadmap') {
   await expect(page.getByRole('heading',{name:/before your road begins/})).toBeVisible();
   await expect(page.getByRole('link',{name:'Open Skills Profile'})).toHaveAttribute('href','/cv');
   await expect(page.getByRole('link',{name:'Open Career Goal'})).toHaveAttribute('href','/career-goal');
   await expect(page.getByRole('button',{name:'Generate roadmap'})).toHaveCount(0);
   await expect(page.getByRole('list', { name: 'Steps before your roadmap' }).locator('[aria-current=step] a')).toHaveAttribute('href', '/career-goal');
  } else await expect(page.getByRole('group',{name:'Calendar view'})).toBeVisible();
 }
 await page.getByRole('button',{name:'Month',exact:true}).click();
 await expect(page.getByRole('button',{name:'Month',exact:true})).toHaveAttribute('aria-pressed','true');
 await expect(page.locator('[aria-label="Month calendar"] .rv-month-head span')).toHaveCount(7);
 await expect(page.getByRole('button',{name:'+ Add',exact:true})).toHaveCount(0);
 await page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Skills Profile'}).click();
 await expect(pip).toBeVisible();
 await expect(page.getByRole('button',{name:'Analyse CV',exact:true})).toBeDisabled();
 await page.getByRole('navigation',{name:'Main navigation'}).getByRole('link',{name:'Roadmap',exact:true}).click();
 await expect(page.getByRole('heading',{name:/before your road begins/})).toBeVisible();
 await expect(page.locator('.roadmap-prerequisites a[href="/cv"]')).toBeVisible();
 await expect(page.locator('.roadmap-prerequisites a[href="/career-goal"]')).toBeVisible();
 await expect(page.getByRole('tab')).toHaveCount(0);
 expect(apiCalls.every(p=>p.startsWith('/api/v1/profile')||p==='/api/v1/roadmaps/calendars'||p==='/api/v1/roadmaps/workspace'||p==='/api/v1/career/goals/current'||p==='/api/v1/career/workspace'||p==='/api/v1/roadmaps/learning'||p==='/api/v1/roadmaps/dashboard-source'||p.startsWith('/api/v1/jobs/')||p==='/api/v1/socials/agenda'||p==='/api/v1/socials/profile'||(featureFlags.eventHosting&&p==='/api/v1/socials/events/community/calendar')||(p==='/api/v1/cv'||p.startsWith('/api/v1/cv/')))).toBe(true);
 expect(apiCalls).toContain('/api/v1/cv/policy');
 const sidebar = await page.locator('.side').boundingBox();
 const main = await page.locator('main').boundingBox();
 expect(sidebar!.x + sidebar!.width).toBeLessThanOrEqual(main!.x);
 await expect(page.locator('.journey-visual, .path-mark')).toHaveCount(0);
 await expect(page.getByRole('button', {name:'Sign out'})).toBeInViewport({ratio:1});
 await page.screenshot({path:testInfo.outputPath('sidebar-desktop.png'),fullPage:true});
 await page.setViewportSize({width:390,height:844});
 await expect(page.getByRole('navigation',{name:'Main navigation'})).toBeHidden();
 await expect(page.getByRole('link', {name:'Open Career Goal'})).toBeInViewport();
 const phonePip = page.locator('.workspace-topbar').getByRole('button', { name:'Open Pip' });
 await expect(phonePip).toBeVisible();
 await expect(pip).toHaveCount(1);
 await page.screenshot({path:testInfo.outputPath('roadmap-setup-mobile.png')});
 await phonePip.click();
 await expect(page.getByRole('dialog', {name:'Ask Pip for help'})).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(phonePip).toBeFocused();
 const tabs=page.getByRole('navigation',{name:'Main sections'});
 const more=tabs.getByRole('button',{name:'More'});
 const sheet=page.getByRole('dialog',{name:'More'});
 await more.click();
 await page.screenshot({path:testInfo.outputPath('more-mobile.png')});
 await page.keyboard.press('Escape');
 await expect(more).toBeFocused();
 for(const label of ['Home','Skills Profile',...jobsPages.map(([label])=>label),'Calendar']) {
  const tab=label==='Home'?'Home':label==='Skills Profile'?'Skills':null;
  if(tab){
   await tabs.getByRole('link',{name:tab,exact:true}).click();
   await expect(tabs.locator('a[aria-current=page]')).toHaveText(tab);
  }else{
   await more.click();
   await sheet.getByRole('link',{name:label,exact:true}).click();
   await expect(more).toHaveAttribute('aria-current','true');
  }
  await expect(sheet).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  if(label==='Search Jobs'){
   await page.getByRole('textbox',{name:'Job title or keywords'}).fill('Data analyst');
   await page.getByRole('button',{name:'Find jobs',exact:true}).click();
   await expect(page.getByRole('link',{name:/Indeed/})).toBeVisible();
   await page.screenshot({path:testInfo.outputPath('jobs-mobile.png'),fullPage:true});
  }
 }
});

test('profile connection errors offer retry without enabling writes', async ({page})=>{
 await page.route('**/api/v1/profile**',route=>route.fulfill({status:503,json:{detail:'Unavailable'}}));
 await page.goto('/profile');
 await expect(page.getByRole('main').getByRole('alert')).toContainText('We couldn’t reach your account');
 await expect(page.getByRole('button',{name:'Save background'})).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Retry connection'})).toBeEnabled();
});
