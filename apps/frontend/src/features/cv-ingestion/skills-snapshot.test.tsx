import {render,screen,waitFor} from '@testing-library/react';
import {beforeEach,expect,it,vi} from 'vitest';
import {SkillsProfileSummary} from './skills-profile-summary';
import {useComparison} from '@/features/assessment/comparison';
import {assessmentApi} from '@/lib/api/assessment';
import {cvApi} from '@/lib/api/cv';
import {emptySkillList,emptyDeclarations,savedCv} from '../../../tests/fixtures/cv';
import type {CvDetail,SkillsProfile} from './types';

vi.mock('@/lib/api/assessment',async original=>({...await original<typeof import('@/lib/api/assessment')>(),assessmentApi:vi.fn()}));
vi.mock('@/lib/api/cv',async original=>{const actual=await original<typeof import('@/lib/api/cv')>();return {...actual,cvApi:Object.fromEntries(Object.keys(actual.cvApi).map(key=>[key,vi.fn()]))};});
vi.mock('@/lib/api/career',async original=>({...await original<typeof import('@/lib/api/career')>(),careerApi:vi.fn(async()=>({phase:'empty',current:{goal:null}}))}));

const profile:SkillsProfile={version:1,status:'saved',saved_at:'2026-11-02T00:00:00Z',areas:{},entries:[]};
const cv:CvDetail={...savedCv('reviewed'),profile_reviewed_effective_version:1};
const result={role:'Data analyst',input_hash:'h1',planning_hash:'p1',groups:[],priorities:[],job_skill_gaps:[]};
const snapshot={
 current:{version:3,stale:false,updating:false,result,operation:null,tasks:[],ready:true,issues:[],blocked_by:null,evaluation:{freshness:'current',processing:'idle',reasons:[]}},
 context:{ready:true,model_available:true,cv_reviewed:true,research_pending:false,input_hash:'h1',planning_hash:'p1',goal:{role:'Data analyst'},inputs:{cv_id:'reviewed',goal_id:'g',goal_version:1},
  skill_levels:[{name:'SQL',canonical_skill_id:null,level:7,assessed_level:7}],evaluation:{freshness:'current',processing:'idle',reasons:[]}},
 saved_at:'2026-12-01T00:00:00Z'};

function Page(){
 const comparison=useComparison('synthetic-token');
 return <SkillsProfileSummary token="synthetic-token" title={<h1>Skills Profile</h1>} profile={profile} cv={cv} declarations={emptyDeclarations} comparison={comparison} error=""
  review={vi.fn()} retry={vi.fn()} save={vi.fn()} saving={false} saveCv={vi.fn()} savingCv={false} pending={false}/>;
}

beforeEach(()=>{
 vi.clearAllMocks();
 vi.mocked(cvApi.skills).mockResolvedValue({...emptySkillList,cv_id:'reviewed',cv_version:1,profile_version:1,skills:[{key:'sql',name:'SQL',basis:'level',sources:[]}]});
 vi.mocked(assessmentApi).mockImplementation(async path=>path==='/snapshot'?snapshot:new Promise(()=>{}));
});

it('opens the Skills Profile on the evaluated levels from the snapshot while the live reads are pending',async()=>{
 render(<Page/>);
 expect(screen.getByText('Loading your skills profile…')).toBeInTheDocument();
 await waitFor(()=>expect(screen.queryByText('Loading your skills profile…')).not.toBeInTheDocument());
 expect(screen.getByRole('button',{name:/^SQL, Level 7 out of 10/})).toBeInTheDocument();
 expect(screen.queryByRole('region',{name:'Pip is evaluating your skills'})).not.toBeInTheDocument();
 expect(vi.mocked(assessmentApi).mock.calls.map(call=>call[0])).toEqual(expect.arrayContaining(['/snapshot','/current','/context']));
});
