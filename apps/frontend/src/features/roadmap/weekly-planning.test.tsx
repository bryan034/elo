import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { RoadmapError } from '@/lib/api/roadmap';
import { RoadmapPlanner } from './roadmap-planner';
import { PREMIUM_REQUIRED_EVENT } from '@/lib/api/premium';
import type { Outline, WeekAllowance, WeekPreview, Workspace } from './types';
import { planner, review, roadmap, workspace } from '../../../tests/fixtures/roadmap-workspace';
const api = vi.hoisted(() => vi.fn());
const profile = vi.hoisted(() => ({account:{id:'owner'} as {id:string;account_type?:'free'|'premium'}, token:'synthetic'}));
vi.mock('@/features/profile/profile-provider', () => ({useProfile: () => profile}));
vi.mock('@/features/profile/planning-preferences', async original => ({...await original<typeof import('@/features/profile/planning-preferences')>(),deviceTimeZone:() => 'Asia/Singapore'}));
vi.mock('@/lib/api/roadmap', () => ({roadmapApi:api, RoadmapError:class extends Error {status=409;}}));
vi.mock('@/lib/api/assessment', async original => ({...await original<typeof import('@/lib/api/assessment')>(),assessmentApi:vi.fn(async path => path === '/context' ? {ready:true,model_available:true} : {version:0,stale:false,ready:true,result:null,operation:null,evaluation:{freshness:'current',processing:'idle',reasons:[]}})}));
vi.mock('@/lib/api/workspace-summary', async original => ({...await original<typeof import('@/lib/api/workspace-summary')>(),loadSkills:vi.fn(async () => ({total:0,experiences:0,groups:[]}))}));
function outline(): Outline {const p=roadmap();return {id:'outline',revision:1,summary:p.summary,gaps:p.gaps,milestones:p.milestones,routine_rules:[],deadline_outcome:p.deadline_outcome,beyond_deadline:[],exclusions:[],config:p.config,weeks:[{week_start:'2030-01-07',start_date:'2030-01-09',end_date:'2030-01-13',objective:'Build an endpoint',expected_outcome:'A test passes',estimated_minutes:60,milestone_key:'m1',gap_ids:['python']},{week_start:'2030-01-14',start_date:'2030-01-14',end_date:'2030-01-20',objective:'Test edge cases',expected_outcome:'Error cases covered',estimated_minutes:180,milestone_key:'m1',gap_ids:['python']}]};}
function week(): WeekPreview {return {id:'week',week_start:'2030-01-07',start_date:'2030-01-09',end_exclusive:'2030-01-14',summary:'Begin with one endpoint.',target:{weekly_minutes:300,target_minutes:60,shortfall_minutes:240,reasons:[{code:'partial_week',message:'Only part of this week remains.'}]},tasks:[{id:'task',title:'Write an endpoint',instructions:'Implement and test it.',completion_outcome:'The test passes.',schedule:[{date:'2030-01-09',start_time:'19:00',duration_minutes:60}]}],carryover:[],objective_changes:[]};}
function serve(initial: Workspace, generated = outline()) {let state=initial;api.mockImplementation(async (path:string,_token:string,body:Record<string,unknown>) => {
 if(path.startsWith('/workspace')) return state;
 if(path==='/planner/outlines/generate') {const plan=roadmap();state={...state,planner:planner({active:plan,active_review:review(plan),outline_active:generated,weeks:generated.weeks})};return {version:1,operation:null};}
 if(path==='/planner/config') return {...state,planner:{...state.planner,config:body.config}};
 if(path==='/planner/runway') return state.planner.runway;
 return state;
});}
beforeEach(()=>{api.mockReset();profile.account={id:'owner'};window.history.replaceState({},'','/roadmap');});
it('creates and displays the active tasks without an outline timeline or acceptance step',async()=>{
 serve(workspace());render(<RoadmapPlanner/>);fireEvent.click(await screen.findByRole('button',{name:'Create roadmap'}));
 await screen.findByRole('navigation',{name:'Roadmap views'});
 expect(screen.queryByRole('dialog',{name:'Roadmap planned!'})).toBeNull();
 expect(api.mock.calls.find(c=>c[0]==='/planner/outlines/generate')?.[2]).toMatchObject({auto_accept:true});
 expect(api.mock.calls.some(c=>c[0].endsWith('/accept'))).toBe(false);
 expect(screen.queryByRole('region',{name:'Review roadmap preview'})).toBeNull();
 for(const view of ['Week','Month','Progress','Backlog, 0 items','Open milestones']) {
  if(view==='Open milestones') fireEvent.click(screen.getByRole('button',{name:'Month'}));
  fireEvent.click(screen.getByRole('button',{name:view}));
  expect(screen.queryByText('Test edge cases')).toBeNull();
  expect(screen.queryByText('Build an endpoint')).toBeNull();
  expect(screen.queryByText(/Detailed tasks not generated/)).toBeNull();
 }
 expect(api.mock.calls.some(c=>/months|roll-forward|planner\/generate$/.test(c[0]))).toBe(false);
});
it('confirms a partially planned roadmap once per generated outline',async()=>{
 const generated = { ...outline(), id: 'partial-outline', partial_review: {
  omitted_items: [{ kind: 'brief_item', id: 'task', title: 'Practise code review', reason: 'Unknown closing-plan step' }],
  uncovered_requirements: ['job:sql'],
  uncovered_requirement_names: ['SQL'],
  unresolved: [{ code: 'brief_task_uncovered', message: "Brief item 'i1' has no task." }],
 } };
 serve(workspace(),generated);
 const { unmount } = render(<RoadmapPlanner/>);
 fireEvent.click(await screen.findByRole('button',{name:'Create roadmap'}));
 const dialog = within(await screen.findByRole('dialog',{name:'Roadmap planned!'}));
 expect(dialog.getByText('Overviews can be found in their respective tabs')).toBeVisible();
 expect(dialog.queryAllByRole('listitem')).toHaveLength(0);
 fireEvent.click(dialog.getByRole('button',{name:'Got it'}));
 expect(screen.queryByRole('dialog',{name:'Roadmap planned!'})).toBeNull();
 unmount();
 render(<RoadmapPlanner/>);
 await screen.findByRole('navigation',{name:'Roadmap views'});
 expect(screen.queryByRole('dialog',{name:'Roadmap planned!'})).toBeNull();
});
it('does not reopen the planning confirmation after a reload or a later outline revision of the same generation',async()=>{
 const generated = { ...outline(), id: 'reloaded-outline', partial_review: { omitted_items: [], uncovered_requirements: ['job:sql'], uncovered_requirement_names: ['SQL'] } };
 const plan=roadmap();
 serve(workspace({planner:planner({active:plan,active_review:review(plan),outline_active:generated,weeks:generated.weeks})}));
 const { unmount } = render(<RoadmapPlanner/>);
 expect(await screen.findByRole('dialog',{name:'Roadmap planned!'})).toBeVisible();
 unmount();
 const revised = { ...generated, revision: 2 };
 serve(workspace({planner:planner({active:plan,active_review:review(plan),outline_active:revised,weeks:revised.weeks})}));
 render(<RoadmapPlanner/>);
 await screen.findByRole('navigation',{name:'Roadmap views'});
 await waitFor(()=>expect(api.mock.calls.some(c=>c[0].startsWith('/workspace'))).toBe(true));
 await new Promise(resolve=>setTimeout(resolve,50));
 expect(screen.queryByRole('dialog',{name:'Roadmap planned!'})).toBeNull();
});
it('returns from settings to tasks after updating the roadmap',async()=>{
 const plan=roadmap();serve(workspace({planner:planner({active:{...plan,id:'old'},active_review:review(plan),outline_active:outline()})}));
 render(<RoadmapPlanner/>);fireEvent.click(await screen.findByRole('button',{name:'Plan settings'}));
 fireEvent.click(await screen.findByRole('button',{name:'Update roadmap'}));
 await screen.findByRole('navigation',{name:'Roadmap views'});
 expect(screen.queryByRole('button',{name:'Update roadmap'})).toBeNull();
});
const reviewControls=['Accept roadmap and first week','Accept week','Discard','Edit outline'];
it('renders no review card or accept controls for a legacy outline or week candidate',async()=>{
 const plan=roadmap();
 serve(workspace({planner:planner({active:plan,active_review:review(plan),outline_active:outline(),outline_candidate:outline(),week_candidate:week()})}));render(<RoadmapPlanner/>);
 await screen.findByRole('navigation',{name:'Roadmap views'});
 expect(screen.queryByRole('region',{name:'Review roadmap preview'})).toBeNull();
 expect(screen.queryByRole('heading',{name:/Review your (roadmap|week)/})).toBeNull();
 for(const name of reviewControls) expect(screen.queryByRole('button',{name})).toBeNull();
 expect(screen.queryByText(/Update the evaluation and generate/)).toBeNull();
});
it('keeps a legacy candidate from hiding the planner settings when there is no roadmap',async()=>{
 serve(workspace({planner:planner({outline_candidate:outline(),week_candidate:week()})}));render(<RoadmapPlanner/>);
 await screen.findByRole('button',{name:'Create roadmap'});
 for(const name of reviewControls) expect(screen.queryByRole('button',{name})).toBeNull();
});
it('sends auto_accept when regenerating over an active roadmap',async()=>{
 const plan=roadmap();serve(workspace({planner:planner({active:{...plan,id:'old'},active_review:review(plan),outline_active:outline(),outdated:'goal'})}));render(<RoadmapPlanner/>);
 fireEvent.click(await screen.findByRole('button',{name:'Regenerate roadmap'}));
 fireEvent.click(await screen.findByRole('button',{name:'Update roadmap'}));
 await waitFor(()=>expect(api.mock.calls.find(c=>c[0]==='/planner/outlines/generate')?.[2]).toMatchObject({auto_accept:true}));
 expect(api.mock.calls.some(c=>c[0].endsWith('/accept'))).toBe(false);
});
async function checkInAndPlan() {
 fireEvent.click(await screen.findByRole('button',{name:'Plan next week'}));
 fireEvent.click(screen.getByRole('button',{name:/Create plan|Use 1 token & plan/}));
}
it('submits the check-in before the configured day with unfinished tasks',async()=>{
 const p=roadmap();serve(workspace({planner:planner({active:p,active_review:review(p),outline_active:outline(),week_planning:{action:'plan_next',week_start:'2030-01-14',available:true,plan_day:'2030-01-13',week_done:false,unfinished_count:1}})}));render(<RoadmapPlanner/>);
 fireEvent.click(await screen.findByRole('button',{name:'Plan next week'}));
 expect(api.mock.calls.some(c=>c[0]==='/planner/weeks/generate')).toBe(false);
 fireEvent.click(screen.getByRole('radio',{name:'Too hard'}));
 fireEvent.click(screen.getByRole('radio',{name:'Less'}));
 fireEvent.change(screen.getByLabelText('Anything specific to focus on?'),{target:{value:'More examples please'}});
 fireEvent.click(screen.getByRole('button',{name:'Create plan'}));
 await waitFor(()=>expect(api.mock.calls.find(c=>c[0]==='/planner/weeks/generate')?.[2]).toMatchObject({week_start:'2030-01-14',feedback:{time_available:'busier',difficulty:'too_hard',note:'More examples please'}}));
});
it('explains a failed weekly generation without a retry button',async()=>{
 const retry={expected_version:0,mutation_id:'saved-week-request',week_start:'2030-01-14',feedback:{workload:'too_much',note:'More time'}};
 serve(workspace({operation:{id:'saved-week-request',status:'failed',stage:'writing',error:{code:'model_provider',detail:'Provider unavailable.'}},planner:planner({outline_active:outline(),retry_week:retry})}));render(<RoadmapPlanner/>);
 expect(await screen.findByText(/could not be planned|unavailable/i)).toBeVisible();
 expect(screen.queryByRole('button',{name:/try again|retry/i})).toBeNull();
 expect(api.mock.calls.some(c=>c[0]==='/planner/weeks/generate')).toBe(false);
});
const thirdWeekAllowance: WeekAllowance = { week_tokens: 0, premium_acc_access: null, next_token_at: '2030-01-31T16:00:00Z', needs_token: true };
const coveredThirdWeek = { ...thirdWeekAllowance, premium_acc_access: '2030-01-22', needs_token: false };
function thirdWeek(): Workspace {const p=roadmap();const o=outline();return workspace({planner:planner({active:p,active_review:review(p),outline_active:{...o,weeks:[...o.weeks!,{week_start:'2030-01-21',start_date:'2030-01-21',end_date:'2030-01-27',objective:'Ship the service',expected_outcome:'It runs',estimated_minutes:180,milestone_key:'m1',gap_ids:['python']}]},week_allowance:thirdWeekAllowance,week_planning:{action:'plan_next',week_start:'2030-01-21',available:true,plan_day:'2030-01-20',week_done:false,unfinished_count:0}})});}
it('offers a token or Premium when a later week needs a token and none are left',async()=>{
 const shown=vi.fn();window.addEventListener(PREMIUM_REQUIRED_EVENT,shown);
 serve(thirdWeek());render(<RoadmapPlanner/>);
 const card=within(await screen.findByRole('region',{name:'Weekly planning'}));
 fireEvent.click(card.getByRole('button',{name:'Plan next week'}));
 expect(card.getByText(/You’re out of week tokens/)).toBeVisible();
 expect(card.getByText(/0 week tokens left/)).toBeVisible();
 expect(card.getByRole('button',{name:'Buy a week token'})).toHaveAccessibleDescription('Next free week token on 1 Feb.');
 expect(card.queryByRole('form')).toBeNull();
 fireEvent.click(card.getByRole('button',{name:'See Premium'}));
 window.removeEventListener(PREMIUM_REQUIRED_EVENT,shown);
 expect((shown.mock.calls[0][0] as CustomEvent).detail).toEqual({feature:'plan'});
 expect(api.mock.calls.some(c=>c[0]==='/planner/weeks/generate')).toBe(false);
});
it('honours unavailable planning state without generating',async()=>{
 const state=thirdWeek();
 serve({...state,planner:{...state.planner,week_planning:{...state.planner.week_planning!,available:false}}});
 render(<RoadmapPlanner/>);
 expect(await screen.findByRole('button',{name:'Week tokens · 0'})).toBeEnabled();
 const card=within(screen.getByRole('region',{name:'Weekly planning'}));
 expect(card.queryByRole('dialog')).toBeNull();
 expect(card.queryByRole('button',{name:'Buy a week token'})).toBeNull();
 const button=card.getByRole('button',{name:'Plan next week'});
 expect(button).toHaveAttribute('aria-disabled','true');
 expect(button).toHaveAccessibleDescription('You can plan next week from Sunday, 20 Jan, the replan day in Plan settings, or as soon as you finish all of this week’s tasks.');
 fireEvent.click(button);
 expect(card.queryByRole('dialog')).toBeNull();
});
it('keeps the picker available without inventing a missing balance',async()=>{
 const state=thirdWeek();
 serve({...state,planner:{...state.planner,week_allowance:null,week_tokens:undefined}});
 render(<RoadmapPlanner/>);
 expect(await screen.findByRole('button',{name:'Week tokens'})).toBeEnabled();
 expect(screen.queryByRole('button',{name:'Week tokens · 0'})).toBeNull();
});
it('opens the accepted week from View next week',async()=>{
 const before=thirdWeek();const p=roadmap();
 const after=workspace({planner:planner({active:p,active_review:review(p),outline_active:outline(),week_blocks:[{id:'block',week_start:'2030-01-21',task_ids:[]}],week_planning:{action:null,week_start:null,available:false,plan_day:'2030-01-20',week_done:false,unfinished_count:0}})});
 let planned=false;
 api.mockImplementation(async(path:string)=>{if(path==='/planner/weeks/generate'){planned=true;return after;}return path.startsWith('/workspace')?(planned?after:{...before,planner:{...before.planner,week_allowance:coveredThirdWeek}}):before;});
 render(<RoadmapPlanner/>);
 await checkInAndPlan();
 const card=within(await screen.findByRole('region',{name:'Weekly planning'}));
 await card.findByRole('button',{name:'View next week'});
 for(const name of reviewControls) expect(screen.queryByRole('button',{name})).toBeNull();
 fireEvent.click(card.getByRole('button',{name:'View next week'}));
 await waitFor(()=>expect(screen.queryByRole('form',{name:'Weekly check-in'})).toBeNull());
 expect(window.location.search).toContain('view=week');expect(window.location.search).toContain('date=2030-01-21');
 fireEvent.click(screen.getByRole('button',{name:'Update week'}));
 expect(screen.getByRole('dialog')).toHaveTextContent('Updating replaces');
 fireEvent.click(screen.getByRole('button',{name:'Create plan'}));
 await waitFor(()=>expect(api.mock.calls.filter(c=>c[0]==='/planner/weeks/generate').at(-1)?.[2]).toMatchObject({week_start:'2030-01-21',revision:true}));
 expect(api.mock.calls.filter(c=>c[0]==='/planner/weeks/generate').at(-1)?.[2]).not.toHaveProperty('confirm_token');
});
it('shows a failed week inline in the plan box without a retry',async()=>{
 const p=roadmap();const retry={expected_version:0,mutation_id:'saved-week-request',week_start:'2030-01-14'};
 serve(workspace({operation:{id:'saved-week-request',status:'failed',stage:'writing',error:{code:'model_provider',detail:'Provider unavailable.'}},planner:planner({active:p,active_review:review(p),outline_active:outline(),retry_week:retry,week_planning:{action:'plan_next',week_start:'2030-01-14',available:true,plan_day:'2030-01-13',week_done:false,unfinished_count:1}})}));render(<RoadmapPlanner/>);
 const card=within(await screen.findByRole('region',{name:'Weekly planning'}));
 expect(card.getByRole('alert')).toBeVisible();
 expect(screen.queryByRole('button',{name:/try again|retry/i})).toBeNull();
 expect(document.querySelector('.roadmap-notice')).toBeNull();
});
it('lets Free accounts plan a later week covered by existing access without spending a token',async()=>{
 const state=thirdWeek();
 serve({...state,planner:{...state.planner,week_allowance:coveredThirdWeek}});render(<RoadmapPlanner/>);
 await checkInAndPlan();
 await waitFor(()=>expect(api.mock.calls.find(c=>c[0]==='/planner/weeks/generate')?.[2]).toMatchObject({week_start:'2030-01-21'}));
});
it('lets Free accounts plan a week starting on the access end date by spending a token',async()=>{
 const state=thirdWeek();
 serve({...state,planner:{...state.planner,week_allowance:{...thirdWeekAllowance,week_tokens:1,premium_acc_access:'2030-01-21'}}});render(<RoadmapPlanner/>);
 fireEvent.click(await screen.findByRole('button',{name:'Plan next week'}));
 const confirm=screen.getByRole('button',{name:'Use 1 token & plan'});
 expect(confirm).toHaveAccessibleDescription(/1 week token.*0 left/);
 expect(api.mock.calls.some(c=>c[0]==='/planner/weeks/generate')).toBe(false);
 fireEvent.click(confirm);
 await waitFor(()=>expect(api.mock.calls.find(c=>c[0]==='/planner/weeks/generate')?.[2]).toMatchObject({week_start:'2030-01-21',confirm_token:true}));
});
it('shows the locked task breakdown beside a later week in the week view only',async()=>{
 serve(thirdWeek());render(<RoadmapPlanner/>);
 fireEvent.click(await screen.findByRole('button',{name:'Week'}));
 expect(screen.queryAllByRole('group',{name:/Task breakdown for the week of/})).toHaveLength(0);
 fireEvent.click(screen.getByRole('button',{name:'Next week'}));
 expect(screen.queryAllByRole('group',{name:/Task breakdown for the week of/})).toHaveLength(0);
 fireEvent.click(screen.getByRole('button',{name:'Next week'}));
 expect(screen.getAllByRole('group',{name:/Task breakdown for the week of/})).toHaveLength(1);
});
it('keeps the Roadmap title above any notice on the roadmap page',async()=>{
 const p=roadmap();
 serve(workspace({planner:planner({active:p,active_review:review(p),outline_active:outline(),goal_alignment:{status:'misaligned',changes:[]}})}));render(<RoadmapPlanner/>);
 const title=await screen.findByRole('heading',{name:'Roadmap',level:1});
 const notice=await screen.findByRole('region',{name:'Roadmap out of date'});
 expect(title.compareDocumentPosition(notice)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
it('lets premium accounts plan any later week',async()=>{
 profile.account={id:'owner',account_type:'premium'};serve(thirdWeek());render(<RoadmapPlanner/>);
 await screen.findByRole('button',{name:'Plan next week'});
 expect(screen.queryByRole('button',{name:/Week tokens|Buy a week token/})).toBeNull();
 await checkInAndPlan();
 await waitFor(()=>expect(api.mock.calls.find(c=>c[0]==='/planner/weeks/generate')?.[2]).toMatchObject({week_start:'2030-01-21'}));
 expect(screen.queryByRole('button',{name:'Unlock task breakdown'})).toBeNull();
});
it('opens the premium dialog without a request when a free account already generated its roadmap',async()=>{
 profile.account={id:'owner',account_type:'free'};serve(workspace({planner:planner({outline_generated:true})}));
 const heard=vi.fn();window.addEventListener('elo:premium-required',heard);render(<RoadmapPlanner/>);
 const create=await screen.findByRole('button',{name:'Create roadmap'});const calls=api.mock.calls.length;
 fireEvent.click(create);
 expect(heard.mock.calls[0][0].detail).toEqual({feature:'roadmap_outline'});
 expect(api.mock.calls).toHaveLength(calls);
 window.removeEventListener('elo:premium-required',heard);
});
it('lets a premium account generate another roadmap',async()=>{
 profile.account={id:'owner',account_type:'premium'};serve(workspace({planner:planner({outline_generated:true})}));render(<RoadmapPlanner/>);
 fireEvent.click(await screen.findByRole('button',{name:'Create roadmap'}));
 await waitFor(()=>expect(api.mock.calls.some(c=>c[0]==='/planner/outlines/generate')).toBe(true));
});
it.each([false, true])('shows one confirmation for a partial week (outline also partial: %s)',async(partialOutline)=>{
 localStorage.clear();
 const p=roadmap();
 const state=workspace({planner:planner({active:p,active_review:review(p),outline_active:outline(),week_blocks:[{id:'block',week_start:'2030-01-07',task_ids:[],revision:1,left_out:['Stray work']}],week_planning:{action:null,week_start:null,available:false,plan_day:'2030-01-13',week_done:false,unfinished_count:0}})});
 const generated = { ...outline(), id: 'partial-outline-and-week', partial_review: { omitted_items: [], uncovered_requirements: ['job:sql'], uncovered_requirement_names: ['SQL'] } };
 if (partialOutline) state.planner.outline_active = generated;
 serve(state);const view=render(<RoadmapPlanner/>);
 const dialog=await screen.findByRole('dialog',{name:'Roadmap planned!'});
 expect(dialog).toHaveAccessibleDescription('Overviews can be found in their respective tabs');
 expect(within(dialog).queryByRole('list')).toBeNull();
 fireEvent.click(within(dialog).getByRole('button',{name:'Got it'}));
 expect(screen.queryByRole('dialog')).toBeNull();
 view.unmount();serve(state);render(<RoadmapPlanner/>);
 await screen.findByRole('navigation',{name:'Roadmap views'});
 expect(screen.queryByRole('dialog')).toBeNull();
});

it('refreshes a stale allowance and asks again without replaying a spend',async()=>{
 const state=thirdWeek();
 let allowance=coveredThirdWeek;
 api.mockImplementation(async(path:string)=>{
  if(path==='/planner/weeks/generate'){
   allowance={...thirdWeekAllowance,week_tokens:1,premium_acc_access:'2030-01-21'};
   throw Object.assign(new RoadmapError('Confirm token',409,'week_token_confirmation_required'),{code:'week_token_confirmation_required'});
  }
  return {...state,planner:{...state.planner,week_allowance:allowance}};
 });
 render(<RoadmapPlanner/>);
 await checkInAndPlan();
 expect(await screen.findByRole('button',{name:'Use 1 token & plan'})).toBeVisible();
 expect(api.mock.calls.filter(c=>c[0]==='/planner/weeks/generate')).toHaveLength(1);
 fireEvent.click(screen.getByRole('button',{name:'Cancel'}));
 expect(screen.queryByRole('dialog')).toBeNull();
});
