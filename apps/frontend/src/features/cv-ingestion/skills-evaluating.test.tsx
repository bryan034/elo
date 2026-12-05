import {render,screen,waitFor,within} from '@testing-library/react';
import {beforeEach,expect,it,vi} from 'vitest';
import {SkillsProfileSummary} from './skills-profile-summary';
import {evaluationProgress} from '@/features/assessment/evaluation-progress';
import {cvApi} from '@/lib/api/cv';
import type {Comparison} from '@/features/assessment/comparison';
import {emptySkillList,emptyDeclarations,savedCv} from '../../../tests/fixtures/cv';
import type {CvDetail,SkillsProfile} from './types';

vi.mock('@/lib/api/cv',async original=>{const actual=await original<typeof import('@/lib/api/cv')>();return {...actual,cvApi:Object.fromEntries(Object.keys(actual.cvApi).map(key=>[key,vi.fn()]))};});
vi.mock('@/lib/api/career',async original=>({...await original<typeof import('@/lib/api/career')>(),careerApi:vi.fn(async()=>({goal:null}))}));

const profile:SkillsProfile={version:1,status:'saved',saved_at:'2026-11-02T00:00:00Z',areas:{},entries:[]};
const cv:CvDetail={...savedCv('reviewed'),profile_reviewed_effective_version:1};
const comparison=(processing:'idle'|'evaluating',stage='skills_1')=>({
 phase:processing==='evaluating'?'updating':'current',
 current:{evaluation:{freshness:processing==='evaluating'?'outdated':'current',processing,reasons:[]},version:2,operation:processing==='evaluating'?{id:'op',status:'running',stage}:null,result:null,stale:false,ready:true,issues:[]},
 context:{ready:true,model_available:true,goal:{role:'Data analyst'}},result:null,matches:null,outcomes:null,error:'',busy:false,
 compare:vi.fn(),refreshRequirements:vi.fn(),retry:vi.fn(),
}) as unknown as Comparison;
const page=(value:Comparison)=>render(<SkillsProfileSummary token="synthetic-token" title={<h1>Skills Profile</h1>} profile={profile} cv={cv} declarations={emptyDeclarations} comparison={value} error=""
 upload={vi.fn()} review={vi.fn()} retry={vi.fn()} save={vi.fn()} saving={false} saveCv={vi.fn()} savingCv={false} pending={false}/>);

beforeEach(()=>{
 vi.clearAllMocks();
 vi.mocked(cvApi.skills).mockResolvedValue({...emptySkillList,cv_id:'reviewed',cv_version:1,profile_version:1,skills:[{key:'sql',name:'SQL',basis:'level',sources:[]}]});
});

it('shows the Pip loading page instead of skill levels while the evaluation runs',async()=>{
 page(comparison('evaluating'));
 const card=screen.getByRole('region',{name:'Pip is evaluating your skills'});
 expect(card).toHaveAttribute('aria-busy','true');
 expect(within(card).getByRole('progressbar')).toHaveAttribute('aria-valuenow','60');
 expect(within(card).getByText('Scoring your skills')).toBeInTheDocument();
 expect(await screen.findByRole('heading',{name:'Skills Profile'})).toBeInTheDocument();
 await waitFor(()=>expect(cvApi.skills).toHaveBeenCalled());
 expect(screen.queryByText('SQL')).not.toBeInTheDocument();
 expect(screen.queryByText(/Your CV review is complete/)).not.toBeInTheDocument();
});

it('shows the skills overview once the evaluation is idle',async()=>{
 page(comparison('idle'));
 expect(await screen.findAllByText('SQL')).not.toHaveLength(0);
 expect(screen.queryByRole('region',{name:'Pip is evaluating your skills'})).not.toBeInTheDocument();
});

it('shows the Pip loading page while the first evaluation read is in flight',()=>{
 page({...comparison('idle'),phase:'loading'} as Comparison);
 const card=screen.getByRole('region',{name:'Pip is evaluating your skills'});
 expect(within(card).getByText('Checking your skills evaluation')).toBeInTheDocument();
 expect(screen.queryByText('SQL')).not.toBeInTheDocument();
});

it('maps evaluation stages to a rising floor',()=>{
 const floors=['preparing','assessed_0','assessed_30','skills_0','skills_9','links_0','links_9'].map(stage=>evaluationProgress(stage).percent);
 expect(floors).toEqual([5,15,50,55,75,80,88]);
 expect(floors).toEqual([...floors].sort((a,b)=>a-b));
});

const settled=(freshness:'current'|'outdated'|'missing',processing:'idle'|'failed',context:Record<string,unknown>={})=>({
 phase:processing==='failed'||context.ready===false?'blocked':'updating',waitingForResearch:!!context.research_pending,
 current:{evaluation:{freshness,processing,reasons:[]},version:2,operation:processing==='failed'?{id:'op',status:'failed',error:{code:'model_unavailable'}}:null,result:null,stale:freshness!=='current',ready:true,issues:[]},
 context:{ready:true,model_available:true,cv_reviewed:true,goal:{role:'Data analyst'},...context},result:null,matches:null,outcomes:null,error:'',busy:false,
 compare:vi.fn(),refreshRequirements:vi.fn(),retry:vi.fn(),
}) as unknown as Comparison;

it('shows the Pip loading page while the active CV is not yet compared with the goal',async()=>{
 page(settled('outdated','idle'));
 expect(screen.getByRole('region',{name:'Pip is evaluating your skills'})).toBeInTheDocument();
 expect(screen.getByText('Getting your evidence ready')).toBeInTheDocument();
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
 screen.getByRole('button',{name:'Evaluate again'}).click();
 expect(value.compare).toHaveBeenCalled();
});
