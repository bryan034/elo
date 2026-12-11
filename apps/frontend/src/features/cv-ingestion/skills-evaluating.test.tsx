import {render,screen,waitFor,within} from '@testing-library/react';
import {beforeEach,expect,it,vi} from 'vitest';
import {SkillsProfileSummary} from './skills-profile-summary';
import {cvApi} from '@/lib/api/cv';
import {careerApi} from '@/lib/api/career';
import type {Comparison} from '@/features/assessment/comparison';
import {emptySkillList,emptyDeclarations,savedCv} from '../../../tests/fixtures/cv';
import careerWorkspace from '../../../tests/fixtures/career-workspace.json';
import type {CvDetail,SkillsProfile} from './types';

vi.mock('@/lib/api/cv',async original=>{const actual=await original<typeof import('@/lib/api/cv')>();return {...actual,cvApi:Object.fromEntries(Object.keys(actual.cvApi).map(key=>[key,vi.fn()]))};});
vi.mock('@/lib/api/career',async original=>({...await original<typeof import('@/lib/api/career')>(),careerApi:vi.fn()}));

const profile:SkillsProfile={version:1,status:'saved',saved_at:'2026-11-02T00:00:00Z',areas:{},entries:[]};
const cv:CvDetail={...savedCv('reviewed'),profile_reviewed_effective_version:1};
const comparison=(processing:'idle'|'evaluating',stage='skills_1')=>({
 phase:processing==='evaluating'?'updating':'current',
 current:{evaluation:{freshness:processing==='evaluating'?'outdated':'current',processing,reasons:[]},version:2,operation:processing==='evaluating'?{id:'op',status:'running',stage,tasks:[{id:'evidence',label:'Gather your evidence',status:'done'},{id:'score',label:'Score your skills',status:'running'},{id:'link',label:'Link your skills to your goal',status:'pending'}]}:null,result:null,stale:false,ready:true,issues:[]},
 context:{ready:true,model_available:true,goal:{role:'Data analyst'}},result:null,matches:null,outcomes:null,saved:{result:null,skill_levels:null},awaitingRevision:false,error:'',busy:false,
 compare:vi.fn(),refreshRequirements:vi.fn(),retry:vi.fn(),
}) as unknown as Comparison;
const page=(value:Comparison)=>render(<SkillsProfileSummary token="synthetic-token" title={<h1>Skills Profile</h1>} profile={profile} cv={cv} declarations={emptyDeclarations} comparison={value} error=""
 review={vi.fn()} retry={vi.fn()} save={vi.fn()} saving={false} saveCv={vi.fn()} savingCv={false} pending={false}/>);

beforeEach(()=>{
 vi.clearAllMocks();
 window.history.replaceState(null,'','/cv');
 vi.mocked(careerApi).mockResolvedValue({...careerWorkspace,phase:'empty',current:{...careerWorkspace.current,goal:null}});
 vi.mocked(cvApi.skills).mockResolvedValue({...emptySkillList,cv_id:'reviewed',cv_version:1,profile_version:1,skills:[{key:'sql',name:'SQL',basis:'level',sources:[]}]});
});

it('shows the Pip loading page instead of skill levels while the evaluation runs',async()=>{
 page(comparison('evaluating'));
 const card=screen.getByRole('region',{name:'Pip is evaluating your skills'});
 expect(card).toHaveClass('dark');
 expect(card).toHaveAttribute('aria-busy','true');
 expect(within(card).getByText('Estimated time about 4 min')).toBeVisible();
 expect(within(card).getByText('Score your skills').closest('li')).toHaveAttribute('aria-current','step');
 expect(within(card).getByText('Gather your evidence').closest('li')).toHaveClass('is-done');
 expect(await screen.findByRole('heading',{name:'Skills Profile'})).toBeInTheDocument();
 await waitFor(()=>expect(cvApi.skills).toHaveBeenCalled());
 expect(screen.queryByText('SQL')).not.toBeInTheDocument();
});

it('shows the skills overview once the evaluation is idle',async()=>{
 page(comparison('idle'));
 expect(await screen.findAllByText('SQL')).not.toHaveLength(0);
 expect(screen.queryByRole('region',{name:'Pip is evaluating your skills'})).not.toBeInTheDocument();
});

const layeredGoal = {...careerWorkspace.current,goal:{...careerWorkspace.current.goal,skills:[{
 ...careerWorkspace.current.goal.skills[0], item_id:'sql', sub_skills:[{
  item_id:'query-plans',name:'Query plans',canonical_skill_id:'sql-query-plans',importance:'essential',competence_target:{level:7},
 }],
}]}};

it('shows the processing screen while the goal is prepared, then the skills once it is ready',async()=>{
 const tasks=[{id:'research',label:'Research the role',status:'running'}];
 vi.mocked(careerApi).mockResolvedValueOnce({...careerWorkspace,phase:'researching',tasks,current:layeredGoal})
  .mockResolvedValue({...careerWorkspace,phase:'ready',tasks:[],current:layeredGoal});
 page(comparison('idle'));
 const card=await screen.findByRole('region',{name:'Pip is preparing your Career Goal'});
 expect(within(card).getByText('Research the role')).toBeVisible();
 expect(screen.queryByRole('region',{name:'Your skills'})).not.toBeInTheDocument();
 expect(await screen.findByRole('button',{name:'Rate SQL'},{timeout:4000})).toBeVisible();
 expect(screen.queryByRole('region',{name:'Pip is preparing your Career Goal'})).not.toBeInTheDocument();
},10000);

it('gates the goal comparison when goal setup failed',async()=>{
 const tasks=[{id:'research',label:'Research the role',status:'done',subtasks:[{id:'category',label:'Role expectations',status:'failed'}]}];
 vi.mocked(careerApi).mockResolvedValue({...careerWorkspace,phase:'ready',tasks,current:layeredGoal});
 window.history.replaceState(null,'','/cv?rate=sub%3Asql%3Aquery-plans#your-skills');
 page(comparison('evaluating'));
 const skills=await screen.findByRole('region',{name:'Your skills'});
 expect(within(skills).getByText(/Career Goal needs attention/)).toBeVisible();
 expect(within(skills).getByRole('link',{name:'Open Career Goal'})).toHaveAttribute('href','/career-goal');
 expect(within(skills).queryByRole('button',{name:/Rate SQL/})).not.toBeInTheDocument();
 expect(screen.queryByRole('region',{name:/Chat with Pip about/})).not.toBeInTheDocument();
 expect(screen.getByRole('region',{name:'Your CV'})).toBeVisible();
 expect(screen.getByRole('region',{name:'Experience behind your skills'})).toBeVisible();
 expect(careerApi).toHaveBeenCalledExactlyOnceWith('/workspace','synthetic-token',{signal:expect.any(AbortSignal)});
});

it('keeps the current goal comparison while a new direction is being explored',async()=>{
 vi.mocked(careerApi).mockResolvedValue({...careerWorkspace,phase:'exploring',tasks:[],current:layeredGoal});
 page(comparison('idle'));
 expect(await screen.findByRole('button',{name:'Rate SQL'})).toBeVisible();
});

it.each([
 {key:'skill%3Asql',name:'SQL'},
 {key:'sub%3Asql%3Aquery-plans',name:'Query plans'},
 {key:'sub%3Asql%3Aretired-sub-skill',name:'SQL'},
])('opens and consumes the rating link for $name once the goal is ready',async({key,name})=>{
 vi.mocked(careerApi).mockResolvedValue({...careerWorkspace,phase:'ready',tasks:[],current:layeredGoal});
 window.history.replaceState(null,'',`/cv?rate=${key}&source=career#your-skills`);
 const scrollIntoView=vi.fn();
 const prototype=HTMLElement.prototype;
 const previous=Object.getOwnPropertyDescriptor(prototype,'scrollIntoView');
 Object.defineProperty(prototype,'scrollIntoView',{value:scrollIntoView,configurable:true});
 try {
  const view=page(comparison('idle'));
  expect(screen.queryByRole('region',{name:/Chat with Pip about/})).not.toBeInTheDocument();
  expect(await screen.findByRole('region',{name:`Chat with Pip about ${name}`})).toBeVisible();
  const chip=screen.getByRole('button',{name:/^Query plans, .*target 7/});
  expect(chip).toBeVisible();
  const target=name==='SQL' ? screen.getByRole('button',{name:'Rate SQL'}).closest('.ws-profile-skill-row') : chip.closest('li');
  expect(scrollIntoView.mock.contexts).toEqual([target]);
  expect(window.location.search).toBe('?source=career');
  expect(window.location.hash).toBe('#your-skills');
  view.unmount();
  page(comparison('idle'));
  await screen.findByRole('button',{name:'Rate SQL'});
  expect(screen.queryByRole('region',{name:/Chat with Pip about/})).not.toBeInTheDocument();
 } finally {
  if (previous) Object.defineProperty(prototype,'scrollIntoView',previous);
  else Reflect.deleteProperty(prototype,'scrollIntoView');
 }
});

it('shows one loading placeholder, not the Pip loading page or a partial profile, until the saved evaluation is read',async()=>{
 const view=page({...comparison('idle'),phase:'loading'} as Comparison);
 await waitFor(()=>expect(cvApi.skills).toHaveBeenCalled());
 expect(screen.getByText('Loading your skills profile…')).toBeInTheDocument();
 expect(screen.queryByRole('region',{name:'Pip is evaluating your skills'})).not.toBeInTheDocument();
 expect(screen.queryByText('SQL')).not.toBeInTheDocument();
 view.rerender(<SkillsProfileSummary token="synthetic-token" title={<h1>Skills Profile</h1>} profile={profile} cv={cv} declarations={emptyDeclarations} comparison={comparison('idle')} error=""
  review={vi.fn()} retry={vi.fn()} save={vi.fn()} saving={false} saveCv={vi.fn()} savingCv={false} pending={false}/>);
 expect(await screen.findAllByText('SQL')).not.toHaveLength(0);
 expect(screen.queryByText('Loading your skills profile…')).not.toBeInTheDocument();
});

const settled=(freshness:'current'|'outdated'|'missing',processing:'idle'|'failed',context:Record<string,unknown>={})=>({
 phase:processing==='failed'||context.ready===false?'blocked':'updating',
 current:{evaluation:{freshness,processing,reasons:[]},version:2,blocked_by:context.research_pending?'research_pending':null,operation:processing==='failed'?{id:'op',status:'failed',error:{code:'model_unavailable'}}:null,result:null,stale:freshness!=='current',ready:true,issues:[]},
 context:{ready:true,model_available:true,cv_reviewed:true,goal:{role:'Data analyst'},...context},result:null,matches:null,outcomes:null,saved:{result:null,skill_levels:null},awaitingRevision:false,error:'',busy:false,
 compare:vi.fn(),refreshRequirements:vi.fn(),retry:vi.fn(),
}) as unknown as Comparison;

it('shows the Pip loading page while the active CV is not yet compared with the goal',async()=>{
 page(settled('outdated','idle'));
 expect(screen.getByRole('region',{name:'Pip is evaluating your skills'})).toBeInTheDocument();
 expect(screen.getByText('Gather your evidence')).toBeInTheDocument();
 await waitFor(()=>expect(cvApi.skills).toHaveBeenCalled());
 expect(screen.queryByText('SQL')).not.toBeInTheDocument();
});

it('says it is waiting for goal research before the evaluation can start',()=>{
 page(settled('missing','idle',{research_pending:true}));
 expect(screen.getByText('Waiting for your Career Goal research')).toBeInTheDocument();
});

it('shows skills without the loading page when no comparison can run yet',async()=>{
 page(settled('outdated','idle',{ready:false}));
 expect(await screen.findAllByText('SQL')).not.toHaveLength(0);
 expect(screen.queryByRole('region',{name:'Pip is evaluating your skills'})).not.toBeInTheDocument();
});

it('offers to evaluate again when the evaluation failed',async()=>{
 const value=settled('outdated','failed');
 page(value);
 expect(screen.queryByRole('region',{name:'Pip is evaluating your skills'})).not.toBeInTheDocument();
 (await screen.findByRole('button',{name:'Evaluate again'})).click();
 expect(value.compare).toHaveBeenCalled();
});

const savedResult={input_hash:'old',groups:[],priorities:[],job_skill_gaps:[]};
const updatingFor=(reasons:string[],current:Record<string,unknown>={})=>({
 phase:'updating',
 current:{evaluation:{freshness:'outdated',processing:'evaluating',reasons},version:2,updating:true,operation:{id:'op',status:'running',tasks:[]},result:savedResult,stale:false,ready:true,issues:[],...current},
 context:{ready:true,model_available:true,cv_reviewed:true,goal:{role:'Data analyst'},skill_levels:null},result:null,matches:null,outcomes:null,
 saved:{result:savedResult,skill_levels:[{name:'SQL',canonical_skill_id:null,level:6}]},awaitingRevision:false,error:'',busy:false,
 compare:vi.fn(),refreshRequirements:vi.fn(),retry:vi.fn(),
}) as unknown as Comparison;

it('keeps the saved profile in place while a goal change is evaluated',async()=>{
 page(updatingFor(['goal_changed']));
 expect(await screen.findAllByText('SQL')).not.toHaveLength(0);
 expect(screen.queryByRole('region',{name:'Pip is evaluating your skills'})).not.toBeInTheDocument();
});

it('shows the Pip loading page while a CV change is evaluated',()=>{
 page(updatingFor(['cv_changed']));
 expect(screen.getByRole('region',{name:'Pip is evaluating your skills'})).toBeInTheDocument();
});

it('keeps the saved profile in place while one skill is refreshed',async()=>{
 page(updatingFor(['evidence_changed'],{skill_refreshing:true}));
 expect(await screen.findAllByText('SQL')).not.toHaveLength(0);
 expect(screen.queryByRole('region',{name:'Pip is evaluating your skills'})).not.toBeInTheDocument();
});
