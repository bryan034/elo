import {cleanup,act,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {CareerGoalHome,CareerGoalOverview,SkillsNeeded,goalSkillLevel} from './career-overview';
import type {Requirement, SubSkillOutcome} from '@/lib/api/assessment';
import {CareerSessionProvider} from './career-session';
import {careerApi,deleteCareerGoal,refreshWorkspace,type CareerWorkspace} from '@/lib/api/career';
const push=vi.fn(),params=new URLSearchParams();
vi.mock('next/navigation',()=>({useRouter:vi.fn(),useSearchParams:()=>params}));
import {useRouter} from 'next/navigation';
vi.mock('@/features/profile/profile-provider',()=>({useProfile:()=>({token:'synthetic-token'})}));
vi.mock('@/lib/api/career',()=>({careerApi:vi.fn(),deleteCareerGoal:vi.fn(),importCareer:vi.fn(),refreshWorkspace:vi.fn()}));
const extraction={role:'Backend Software Engineer',field:'Software Engineering',company:'Example',location:'Singapore',seniority_level:'Entry level',job_url:null,summary:'Build backend services.',responsibilities:['Build APIs'],skills:[{item_id:'sql',name:'SQL',category:'Technical',priority:'required' as const,origin:'employer' as const},{item_id:'team',name:'Teamwork',category:'Transferable',priority:'preferred' as const,origin:'employer' as const}],non_skill_requirements:[{requirement_id:'degree',category:'Qualifications',description:'A relevant degree',priority:'preferred',evidence:'A relevant degree is preferred.',group_id:null,group_operator:'all' as const}]};
const workspace:CareerWorkspace={session_id:'session',revision:1,kind:'jd',phase:'ready',current:{selection_version:1,skill_groups:{SQL:'Data & analytics',Teamwork:'Communication & leadership'},goal:{...extraction,_id:'goal',version:1,target_type:'specific_job',interests:[],preferences:[],readiness:'pending',exploration_draft_id:null,exploration_draft_version:null},dependent_results_need_review:false},research_id:'research',research_version:1,coverage:[],error:null,retry_after:null,expires_at:null,exploration_id:null};

function overview(value=workspace){return render(<CareerSessionProvider><CareerGoalOverview workspace={value} onReload={vi.fn()}/></CareerSessionProvider>);}
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
beforeEach(()=>{vi.resetAllMocks();vi.mocked(refreshWorkspace).mockImplementation(async(_previous,token,signal)=>careerApi('/workspace',token,{signal}));[...params.keys()].forEach(key=>params.delete(key));vi.mocked(useRouter).mockReturnValue({push,replace:vi.fn()} as never);vi.mocked(careerApi).mockImplementation(async(path)=>path==='/workspace'?workspace as never:{status:'no_cv',cv_uploaded:false,skills_evaluated:false} as never);});
const serve=(context:object,current:object={})=>vi.stubGlobal('fetch',vi.fn(async(url:string,init?:RequestInit)=>new Response(JSON.stringify(init?.method==='POST'?{version:1,operation:{id:'op',status:'pending'}}:String(url).endsWith('/context')?{ready:true,model_available:true,cv_reviewed:true,research_pending:false,goal:{role:'Backend Software Engineer'},...context}:{version:0,ready:true,operation:null,stale:false,result:null,issues:[],...current}),{status:init?.method==='POST'?202:200})));
const settled=()=>waitFor(()=>expect(screen.queryByRole('region',{name:'Updating your skills evaluation'})).not.toBeInTheDocument());
beforeEach(()=>serve({ready:false}));
const outcome=(extra:object={})=>({ref:'job:sql',name:'SQL',match_status:'partial' as const,components:[],...extra});
const sql={...extraction.skills[0],competence_target:{level:8,basis:'job_description' as const,explanation:'Write joins and window queries unaided.',source_urls:[]}};
const row=(name:string)=>screen.getByRole('button',{name:new RegExp(`^${name}`)}).closest('li')!;
it('shows the role header, skills under their category, and keeps refinement and replacement',async()=>{
 overview();await settled();expect(screen.getByRole('heading',{name:'Backend Software Engineer'})).toBeVisible();
 expect(screen.getByRole('heading',{name:'Skills needed'})).toBeVisible();
 expect(screen.getByRole('link',{name:'Refine goal'})).toHaveAttribute('href','/career-goal/chat?refine=1');
 fireEvent.click(screen.getByRole('button',{name:/Set a new goal/}));expect(push).toHaveBeenCalledWith('/career-goal?new=1');
 expect(row('SQL').closest('section')!.querySelector('h3')).toHaveTextContent('Data & analytics');expect(within(row('SQL')).queryByText('Essential')).not.toBeInTheDocument();
 expect(row('Teamwork').closest('section')!.querySelector('h3')).toHaveTextContent('Communication & leadership');expect(within(row('Teamwork')).queryByText('Essential')).not.toBeInTheDocument();
 expect(screen.getByRole('navigation',{name:'How the pages connect'})).toHaveTextContent('Career Goal→Skills Profile→Roadmap');
 expect(vi.mocked(careerApi).mock.calls.every(call=>!call[2]?.method)).toBe(true);
});
it('shows goal facts as plain chips, separate from the real actions',()=>{
 overview();
 const meta=screen.getByRole('region',{name:'Your target role'}).querySelector('.ws-meta')!;
 expect(within(meta as HTMLElement).queryByRole('button')).toBeNull();
 expect(meta).toHaveTextContent('Example');expect(meta).toHaveTextContent('Singapore');
});
it('shows each skill’s level against the role target from the saved comparison and filters by it',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({version:0,ready:true,model_available:true,input_hash:'h',operation:null,stale:false,result:{input_hash:'h',groups:[],job_skill_gaps:[{ref:'job:sql',match_status:'supported',demonstrated_score:9,required_score:8,competence_score:10,score_explanation:'elo estimates level 9/10 from your evidence; this role targets 8/10. Your CV review rated this skill 9/10, so elo kept that level.'},{ref:'job:team',match_status:'confirmed_shortfall',demonstrated_score:2,required_score:6,competence_score:3.3}]}}))));
 overview();await settled();
 expect(await within(row('SQL')).findByText('9')).toBeVisible();
 expect(within(row('SQL')).getByText('/ 8')).toBeVisible();
 expect(within(row('Teamwork')).getByText('2')).toBeVisible();
 fireEvent.click(within(row('SQL')).getByRole('button',{name:/^SQL/}));
 expect(within(row('SQL')).getByText('Pip estimates level 9/10 from your evidence; this role targets 8/10. Your CV review rated this skill 9/10, so Pip kept that level.')).toBeVisible();
 expect(screen.getByRole('button',{name:/1 Ready/})).toBeVisible();expect(screen.getByRole('button',{name:/1 To build/})).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:/1 To build/}));
 expect(screen.queryByRole('button',{name:/^SQL/})).not.toBeInTheDocument();expect(screen.getByRole('button',{name:/^Teamwork/})).toBeVisible();
 vi.unstubAllGlobals();
});
it('shows no evaluation, CV confirmation or failed-research banners',async()=>{
 serve({ready:false});
 render(<CareerSessionProvider><CareerGoalOverview workspace={{...workspace,phase:'research_failed'}} onReload={vi.fn()}/></CareerSessionProvider>);
 await settled();
 expect(await within(row('SQL')).findByRole('button',{name:/^SQL/})).toBeVisible();
 expect(screen.queryByRole('button',{name:'Evaluate skills'})).not.toBeInTheDocument();
 expect(screen.queryByText('Use this goal in your CV review?')).not.toBeInTheDocument();
 expect(screen.queryByRole('button',{name:'Retry research'})).not.toBeInTheDocument();
 expect(screen.queryByText(/Opportunity research could not finish/)).not.toBeInTheDocument();
 vi.unstubAllGlobals();
});
it('shows levels with roadmap points from the live context while the saved evaluation is out of date and cannot update',async()=>{
 const step={level:6,message:'Explain how indexes speed up a query.'};
 serve({model_available:false,skill_levels:[{name:'SQL',canonical_skill_id:null,level:5.7,assessed_level:5.5,practice_points:0.2,next_step:step,target:8}]},{result:{groups:[],job_skill_gaps:[{ref:'job:sql',match_status:'supported',demonstrated_score:9,required_score:8}]},stale:true});
 overview();
 await waitFor(()=>expect(row('SQL').querySelector('.ws-score')).toHaveTextContent('5.7'));
 fireEvent.click(within(row('SQL')).getByRole('button',{name:/^SQL/}));
 fireEvent.click(within(row('SQL')).getByRole('button',{name:'Chat with Pip'}));
 const dialog=await screen.findByRole('region',{name:'Chat with Pip about SQL'});
 expect(within(dialog).getByRole('heading',{name:'Why is SQL rated 5.7 out of 10?'})).toBeVisible();
 expect(within(dialog).getByText('To reach 6:').closest('p')).toHaveTextContent(step.message);
 expect(within(dialog).getByText('+0.2 from completed roadmap tasks')).toBeVisible();
 vi.unstubAllGlobals();
});
const updating=(reasons:string[],current:object={})=>serve({input_hash:'new',evaluation:{freshness:'outdated',processing:'evaluating',completeness:null,evaluated_at:null,reasons},skill_levels:[{name:'SQL',canonical_skill_id:null,level:9,assessed_level:9,target:8}]},{updating:true,result:{input_hash:'old',groups:[],job_skill_gaps:[{ref:'job:sql',match_status:'supported',demonstrated_score:9,required_score:8}]},...current});
const contextReads=()=>vi.mocked(fetch).mock.calls.filter(call=>String(call[0]).endsWith('/context')).length;
it('shows the Pip loading page instead of the old outcomes while a goal change is evaluated',async()=>{
 updating(['goal_changed']);
 overview();
 await waitFor(()=>expect(contextReads()).toBeGreaterThan(0));
 const card=await screen.findByRole('region',{name:'Updating your skills evaluation'});
 expect(within(card).getByRole('list',{name:'Updating your skills evaluation tasks'})).toBeVisible();
 expect(screen.queryByRole('button',{name:/^SQL/})).not.toBeInTheDocument();
 expect(screen.queryByRole('img',{name:/2 skills:/})).not.toBeInTheDocument();
 expect(screen.queryByText('9')).not.toBeInTheDocument();
});
it('keeps the saved levels in place while a CV change is evaluated',async()=>{
 updating(['cv_changed']);
 overview();await settled();
 await waitFor(()=>expect(row('SQL').querySelector('.ws-score')).toHaveTextContent('9'));
 expect(within(row('SQL')).getByText('/ 8')).toBeVisible();
 expect(screen.queryByRole('region',{name:'Updating your skills evaluation'})).not.toBeInTheDocument();
});
it('keeps the saved levels in place while one skill is refreshed',async()=>{
 updating(['goal_changed'],{skill_refreshing:true});
 overview();await settled();
 await waitFor(()=>expect(row('SQL').querySelector('.ws-score')).toHaveTextContent('9'));
 expect(screen.queryByRole('region',{name:'Updating your skills evaluation'})).not.toBeInTheDocument();
});
it('keeps the saved levels while a new CV waits for review',async()=>{
 serve({input_hash:'new',evaluation:{freshness:'outdated',processing:'idle',completeness:null,evaluated_at:null,reasons:['cv_changed']},skill_levels:[{name:'SQL',canonical_skill_id:null,level:9,assessed_level:9,target:8}]},{blocked_by:'cv_review_required',result:{input_hash:'old',groups:[],job_skill_gaps:[]}});
 overview();await settled();
 await waitFor(()=>expect(row('SQL').querySelector('.ws-score')).toHaveTextContent('9'));
 expect(screen.queryByText(/Finish CV review/)).not.toBeInTheDocument();
});
it('keeps provenance and safe sources, and shows the job’s own words only as evidence the person opens',async()=>{
 const goal={...workspace.current.goal!,skills:[{...sql,group_id:'alternatives',group_operator:'any' as const,context:'Maintain relational data.',evidence:'SQL or another query language.',source_urls:['https://example.test/job','javascript:alert(1)']},{...extraction.skills[1],origin:'generated_guidance' as const,priority:'suggested' as const}]};
 overview({...workspace,current:{...workspace.current,goal}});await settled();
 fireEvent.click(within(row('SQL')).getByRole('button',{name:/^SQL/}));
 expect(within(row('SQL')).getByText('Why the target is')).toHaveTextContent('Why the target is 8 / 10');
 expect(within(row('SQL')).getByText(/Write joins and window queries unaided\./)).toBeVisible();
 fireEvent.click(within(row('SQL')).getByRole('button',{name:'See evidence'}));
 expect(screen.getByText('Maintain relational data.')).toBeVisible();
 expect(screen.queryByText('SQL or another query language.')).not.toBeInTheDocument();
 expect(screen.getByText(/Alternative requirement/)).toBeVisible();
 expect(screen.getByRole('link',{name:/example\.test/})).toHaveAttribute('href','https://example.test/job');
 expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:/^Teamwork/}));
 fireEvent.click(within(row('Teamwork')).getByRole('button',{name:'See evidence'}));
 expect(within(row('Teamwork')).getByText('Nice to have. The job description doesn’t say, so Pip inferred this from the description and research.')).toBeVisible();
});
it('handles a goal with no skills',async()=>{
 overview({...workspace,current:{...workspace.current,goal:{...workspace.current.goal!,skills:[],responsibilities:[],non_skill_requirements:[],summary:null}}});await settled();
 expect(screen.getByText(/No skills are listed/)).toBeVisible();
 expect(screen.queryByRole('button',{name:/1 Ready/})).not.toBeInTheDocument();
});
it('labels advisory or unknown importance without relabelling it as required',()=>{
 render(<SkillsNeeded skills={[{...extraction.skills[0],priority:'suggested'},{...extraction.skills[1],priority:'conflicting'}]}/>);
 for(const name of ['SQL','Teamwork']){
  fireEvent.click(screen.getByRole('button',{name:new RegExp(`^${name}`)}));
  fireEvent.click(within(row(name)).getByRole('button',{name:'See evidence'}));
 }
 expect(within(row('SQL')).getByText(/^Nice to have\./)).toBeVisible();
 expect(within(row('Teamwork')).getByText(/^Conflicting requirements\./)).toBeVisible();
 expect(screen.queryByText(/^Essential\./)).not.toBeInTheDocument();
});
it('groups by the categories the backend sent, most important first, with Other last',()=>{
 const skills=[{...extraction.skills[1],name:'Docker',item_id:'docker',priority:'unspecified' as const},{...extraction.skills[0],name:'Python',item_id:'python'},{...extraction.skills[0],name:'Mystery',item_id:'mystery'}];
 render(<SkillsNeeded skills={skills} categories={{Docker:'Technical coding',Python:'Technical coding'}}/>);
 expect(screen.getAllByRole('heading',{level:3}).map(h=>h.textContent)).toEqual(['Technical coding','Other skills']);
 expect(Array.from(document.querySelectorAll('.ws-sk-name b')).map(node=>node.textContent)).toEqual(['Python','Docker','Mystery']);
});
it('counts skills as ready, getting there, to build or not rated against each target',()=>{
 const skills=['a','b','c','d'].map(id=>({...extraction.skills[0],name:id.toUpperCase(),item_id:id,priority:'required' as const}));
 const levels:Record<string,[number,number]>={a:[8,8],b:[6,8],c:[2,8],d:[0,0]};
 const outcomes=Object.fromEntries(['a','b','c'].map(id=>[id,outcome({ref:`job:${id}`,demonstrated_score:levels[id][0],required_score:levels[id][1]})]));
 render(<SkillsNeeded skills={skills} outcomes={outcomes}/>);
 for(const label of ['4 All','1 Ready','1 Getting there','1 To build','1 Not rated'])expect(screen.getByRole('button',{name:label})).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:'1 Not rated'}));
 expect(screen.getByRole('button',{name:/^D/})).toBeVisible();expect(screen.queryByRole('button',{name:/^A/})).not.toBeInTheDocument();
});
it('shows the goal’s target beside a skill that is not rated yet',()=>{
 const target={level:7,basis:'inferred' as const,explanation:'Research hasn’t rated this skill yet, so elo weighed it from the role.',source_urls:[]};
 render(<SkillsNeeded skills={[{...sql,competence_target:target}]}/>);
 expect(row('SQL').querySelector('.ws-score')).toHaveTextContent('Not rated / 7');
 fireEvent.click(within(row('SQL')).getByRole('button',{name:/^SQL/}));
 expect(within(row('SQL')).getByText('Why Pip rated it 7.')).toBeVisible();
 expect(within(row('SQL')).getByText('Research hasn’t rated this skill yet, so Pip weighed it from the role.')).toBeVisible();
});
it('explains a researched target by the employer’s demand, what people report and Pip’s reason',()=>{
 const target={level:8,basis:'research' as const,explanation:'Interviews probe SQL hard.',rating_reason:'Interviews probe SQL hard, so Pip set 8.',employer_demand:'Write the team’s reporting queries.',
  reported_examples:[{text:'Candidates wrote a window query live.',source_url:'https://www.example.test/post'},{text:'Asked to explain joins.',source_url:'javascript:alert(1)'}],source_urls:[]};
 render(<SkillsNeeded skills={[{...sql,competence_target:target}]}/>);
 fireEvent.click(screen.getByRole('button',{name:/^SQL/}));
 const why=within(row('SQL'));
 expect(why.getByText('Write the team’s reporting queries.')).toBeVisible();
 expect(why.getByText('What people report.')).toBeVisible();
 expect(why.getByRole('link',{name:/example\.test/})).toHaveAttribute('href','https://www.example.test/post');
 expect(why.getByText('Asked to explain joins.')).toBeVisible();
 expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
 expect(why.getByText('Interviews probe SQL hard, so Pip set 8.')).toBeVisible();
 expect(why.getByText('From role research')).toBeVisible();
});
it('lists depth first and up to two examples, linking only safe sources',()=>{
 const expectation={depth:'Explain joins and weigh query trade-offs for reporting.',research_id:'0123456789abcdef01234567',written_at:'2026-12-01T00:00:00Z',
  examples:[{name:'Window functions',source_url:'https://www.example.test/post'},{name:'Query plans',source_url:'javascript:alert(1)'},{name:'Indexes',source_url:null}]};
 render(<SkillsNeeded skills={[{...sql,expectation}]}/>);
 fireEvent.click(screen.getByRole('button',{name:/^SQL/}));
 const card=within(row('SQL'));
 expect(card.getByText('What the role expects you to understand')).toBeVisible();
 const bullets=within(card.getByRole('list')).getAllByRole('listitem');
 expect(bullets.map(bullet=>bullet.textContent)).toEqual(['Explain joins and weigh query trade-offs for reporting.','Window functions ↗','Query plans']);
 expect(card.getByRole('link',{name:'Window functions ↗'})).toHaveAttribute('href','https://www.example.test/post');
 expect(card.getByText('Query plans')).toBeVisible();
 expect(card.queryByText('Indexes')).not.toBeInTheDocument();
 expect(document.querySelector('a[href^="javascript:"]')).toBeNull();
});
it('leaves the expectation out when research has not written one',()=>{
 render(<SkillsNeeded skills={[{...sql,expectation:null}]}/>);
 fireEvent.click(screen.getByRole('button',{name:/^SQL/}));
 expect(within(row('SQL')).queryByText('What the role expects you to understand')).toBeNull();
});
it('explains the target and the person’s level when a skill is opened',()=>{
 const skill={...sql,item_id:'sql'};
 const {rerender}=render(<SkillsNeeded skills={[skill]} outcomes={{sql:outcome({demonstrated_score:6,required_score:8,score_explanation:'Wrote reporting queries in one internship.'})}}/>);
 fireEvent.click(screen.getByRole('button',{name:/^SQL/}));
 expect(within(row('SQL')).getByText('Why the target is')).toHaveTextContent('Why the target is 8 / 10');
 expect(within(row('SQL')).getByText('From the job description')).toBeVisible();
 expect(within(row('SQL')).getByText('Why you’re at 6 / 10')).toBeVisible();
 expect(within(row('SQL')).getByText('Wrote reporting queries in one internship.')).toBeVisible();
 fireEvent.click(within(row('SQL')).getByRole('button',{name:'See evidence'}));
 expect(screen.getAllByText('Wrote reporting queries in one internship.')).toHaveLength(1);
 rerender(<SkillsNeeded skills={[skill]} outcomes={{sql:outcome({demonstrated_score:6,required_score:7})}}/>);
 expect(within(row('SQL')).queryByText(/Why the target/)).not.toBeInTheDocument();
});
it('reads a level from the skill’s own score, or from progress towards the target on older evaluations',()=>{
 expect(goalSkillLevel(sql,outcome({demonstrated_score:6,required_score:7}))).toEqual({level:6,target:7});
 expect(goalSkillLevel(sql,outcome({competence_score:5,required_score:8}))).toEqual({level:4,target:8});
 expect(goalSkillLevel(sql,undefined)).toEqual({level:null,target:8});
 expect(goalSkillLevel(sql,undefined,[{name:' sql ',level:4}])).toEqual({level:4,target:8});
 expect(goalSkillLevel(sql,outcome({demonstrated_score:6,required_score:7}),[{name:sql.name,level:4}])).toEqual({level:6,target:7});
 expect(goalSkillLevel(sql,undefined,[{name:'Python',level:4}])).toEqual({level:null,target:8});
});
it('prefers the evaluation, then the live level, then the CV level for a goal skill',()=>{
 const live=[{name:'SQL',canonical_skill_id:null,level:5.85,practice_points:0.35,next_step:{level:6,message:'Explain how indexes speed up a query.'}}];
 expect(goalSkillLevel(sql,undefined,[{name:'SQL',level:5.5}],live)).toEqual({level:5.85,target:8,nextStep:live[0].next_step,practicePoints:0.35});
 expect(goalSkillLevel(sql,outcome({demonstrated_score:6.2,required_score:8}),[{name:'SQL',level:5.5}],live)).toMatchObject({level:6.2});
 const fromCv={level:6,message:'Explain joins and why they work.'};
 expect(goalSkillLevel(sql,undefined,[{name:'SQL',level:5.5,nextStep:fromCv}],[{name:'SQL',canonical_skill_id:null,level:null}])).toEqual({level:5.5,target:8,nextStep:fromCv});
});
it('says what the next level expects and what finished roadmap tasks added',()=>{
 const step={level:7,message:'Explain the core concepts clearly and how they connect to each other.'};
 render(<SkillsNeeded skills={[sql]} outcomes={{sql:outcome({demonstrated_score:6.25,assessed_score:6,practice_points:0.25,required_score:8,next_step:step,score_explanation:'You explained joins.'})}}/>);
 fireEvent.click(screen.getByRole('button',{name:/^SQL/}));
 const item=within(row('SQL'));
 expect(item.getByRole('img',{name:'6.25 out of 10, target 8'})).toBeVisible();
 expect(row('SQL').querySelector('.ws-score')).toHaveTextContent('6.25 / 8');
 expect(item.getByText(/1\.75 more to reach the target of 8/)).toBeVisible();
 expect(item.getByText('Assessed at 6 / 10')).toBeVisible();
 expect(item.getByText('To reach 7:').closest('p')).toHaveTextContent('To reach 7: Explain the core concepts clearly and how they connect to each other.');
 expect(item.getByText('+0.25 from completed roadmap tasks')).toBeVisible();
});
it('shows no next step or practice line when the service sends none',()=>{
 render(<SkillsNeeded skills={[sql]} outcomes={{sql:outcome({demonstrated_score:6,required_score:8,practice_points:0,next_step:null})}}/>);
 fireEvent.click(screen.getByRole('button',{name:/^SQL/}));
 expect(screen.queryByText(/To reach 7|from completed roadmap tasks/)).not.toBeInTheDocument();
});
it('lists the person’s skills that count towards a goal skill and the smaller skills it breaks down into',()=>{
 const python={...extraction.skills[0],name:'Python',item_id:'python',canonical_skill_id:'python',learning_items:[
  {item_id:'l1',name:'pytest',importance:'high' as const,importance_origin:'inferred' as const,reason:'Tests show reliable code.',source_urls:[]},
  {item_id:'l2',name:'Type hints',importance:'medium' as const,importance_origin:'inferred' as const,reason:'Readable interfaces.',source_urls:[]},
  {item_id:'l3',name:'SQL',importance:'low' as const,importance_origin:'inferred' as const,reason:'Repeats a goal skill.',source_urls:[]}]};
 const outcomes={python:outcome({ref:'job:python',name:'Python',profile_skills:[{name:'Pandas',competence_score:6,required_score:8}]})};
 render(<SkillsNeeded skills={[python,sql]} outcomes={outcomes} profileSkills={[{name:'Python',canonicalId:'python',level:5},{name:'Pandas',level:null},{name:'pytest',level:null},{name:'Docker',level:3}]}/>);
 const counted=screen.getByRole('list',{name:'Your skills that count towards Python'});
 expect(within(counted).getAllByRole('listitem').map(item=>item.textContent)).toEqual(['Python5/10','Pandas6/10','pytest']);
 const parts=screen.getByRole('list',{name:'Python breaks down into'});
 expect(within(parts).getAllByRole('listitem').map(item=>item.textContent)).toEqual(['In your skills: pytest','Type hints']);
 expect(screen.queryByRole('list',{name:/towards SQL/})).not.toBeInTheDocument();
});
it('opens Pip for a skill while it waits for a reviewed Skills Profile',()=>{
 render(<CareerSessionProvider><SkillsNeeded skills={[sql]} talk={vi.fn()} awaitingProfile/></CareerSessionProvider>);
 fireEvent.click(screen.getByRole('button',{name:/^SQL/}));
 expect(screen.getByRole('button',{name:'Rate with Pip'})).toBeVisible();
 expect(screen.getByText(/hasn’t been compared with your Skills Profile yet/)).toBeVisible();
 expect(screen.getByRole('button',{name:'See evidence'})).toHaveAttribute('aria-expanded','false');
});
it('opens the drawer from a skill row on the Career Goal page',async()=>{
 overview();await settled();
 fireEvent.click(row('SQL').querySelector('button')!);
 fireEvent.click(within(row('SQL')).getByRole('button',{name:'Rate with Pip'}));
 const dialog=await screen.findByRole('region',{name:'Chat with Pip about SQL'});
 expect(within(dialog).getByText('Ask me why')).toBeVisible();
 expect(within(dialog).queryByText(/assumes you had guidance/)).not.toBeInTheDocument();
 fireEvent.click(within(dialog).getByRole('button',{name:'Close chat with Pip'}));
 await waitFor(()=>expect(screen.queryByRole('region',{name:'Chat with Pip about SQL'})).not.toBeInTheDocument());
});
it('links the three goal pages as tabs and keeps eligibility on About the role',async()=>{
 overview();
 const tabs=screen.getByRole('navigation',{name:'Career goal pages'});
 expect(within(tabs).getAllByRole('link').map(link=>[link.textContent,link.getAttribute('href')])).toEqual([['Skills needed','/career-goal'],['Interview preparation','/career-goal/interview'],['About the role','/career-goal/role']]);
 expect(within(tabs).getByRole('link',{name:'Skills needed'})).toHaveAttribute('aria-current','page');
 cleanup();
 render(<CareerSessionProvider><CareerGoalOverview view="role" workspace={workspace} onReload={vi.fn()}/></CareerSessionProvider>);
 expect(within(screen.getByRole('navigation',{name:'Career goal pages'})).getByRole('link',{name:'About the role'})).toHaveAttribute('aria-current','page');
 expect(screen.queryByRole('heading',{name:'Skills needed'})).not.toBeInTheDocument();
 expect(within(screen.getByRole('region',{name:'Getting in'})).getByText('A relevant degree')).toBeVisible();
 expect(screen.getByRole('heading',{name:'About the role'})).toBeInTheDocument();
});
it('shows unretrieved information when research finishes and remembers dismissal per run',async()=>{
 const unretrieved=[{title:'Conversion rates',items:['Return offer rate']},{title:'Internship experience',items:['Pay','Mentorship']}];
 const finished={...workspace,unretrieved};
 const view=overview({...finished,phase:'researching'});
 const dialog=()=>screen.queryByRole('dialog',{name:'Pip missed out these fields!'});
 expect(dialog()).toBeNull();
 view.rerender(<CareerSessionProvider><CareerGoalOverview workspace={finished} onReload={vi.fn()}/></CareerSessionProvider>);
 const notice=await screen.findByRole('dialog',{name:'Pip missed out these fields!'});
 expect(within(notice).getByRole('region',{name:'Conversion rates'})).toHaveTextContent('Return offer rate');
 const internship=within(notice).getByRole('region',{name:'Internship experience'});
 expect(within(internship).getAllByRole('listitem').map(item=>item.textContent)).toEqual(['Pay','Mentorship']);
 fireEvent.click(within(notice).getByRole('button',{name:'Got it'}));
 expect(dialog()).toBeNull();

 view.unmount();
 const revisited=overview(finished);
 expect(dialog()).toBeNull();
 revisited.rerender(<CareerSessionProvider><CareerGoalOverview workspace={{...finished,research_id:'new-research'}} onReload={vi.fn()}/></CareerSessionProvider>);
 expect(await screen.findByRole('dialog',{name:'Pip missed out these fields!'})).toBeVisible();
});

it('does not show a notice for an empty list after research finishes',()=>{
 overview({...workspace,unretrieved:[]});
 expect(screen.queryByRole('dialog',{name:'Pip missed out these fields!'})).toBeNull();
});

it('shows the skills and filters only after research finishes',async()=>{
 const {rerender}=overview({...workspace,phase:'researching',research_id:null,tasks:[{id:'research',label:'Research the role',status:'running'}]});
 expect(screen.getByRole('list',{name:'Skills needed tasks'})).toHaveTextContent('Research the role, in progress');
 expect(screen.getByText(/You can leave this page while Pip keeps working/)).toBeVisible();
 expect(screen.getByRole('heading',{name:'Backend Software Engineer'})).toBeVisible();
 expect(screen.queryByRole('button',{name:/^SQL/})).not.toBeInTheDocument();
 expect(screen.queryByRole('group',{name:'Filter skills'})).not.toBeInTheDocument();
 expect(screen.queryByRole('img',{name:/2 skills:/})).not.toBeInTheDocument();
 rerender(<CareerSessionProvider><CareerGoalOverview workspace={workspace} onReload={vi.fn()}/></CareerSessionProvider>);
 expect(await screen.findByRole('button',{name:/^SQL/})).toBeVisible();
 expect(screen.getByRole('group',{name:'Filter skills'})).toBeVisible();
 expect(screen.getByRole('img',{name:/2 skills:/})).toBeVisible();
 expect(screen.queryByRole('list',{name:'Skills needed tasks'})).not.toBeInTheDocument();
});
it('retries failed setup tasks from the skills overview',async()=>{
 const result={...workspace,phase:'research_failed',tasks:[{
  id:'research',label:'Research the role',status:'failed' as const,subtasks:[
   {id:'company_intelligence',label:'Company culture',status:'failed' as const},
  ],
 }]};
 const api=vi.mocked(careerApi);
 api.mockResolvedValueOnce({...workspace,phase:'research_pending'} as never);
 overview(result);
 const card=screen.getByRole('region',{name:'Skills needed'});
 expect(card).toHaveTextContent('Pip kept the finished work.');
 expect(screen.queryByRole('button',{name:/^SQL/})).not.toBeInTheDocument();
 fireEvent.click(within(card).getByRole('button',{name:'Retry: Research the role'}));
 await waitFor(()=>expect(api).toHaveBeenCalledWith('/workspace/retry','synthetic-token',{method:'POST'}));
});
it('restores the overview after reload instead of showing a new input form',async()=>{
 render(<CareerSessionProvider><CareerGoalHome/></CareerSessionProvider>);
 expect(await screen.findByRole('heading',{name:'Backend Software Engineer'})).toBeVisible();
 expect(screen.queryByRole('textbox',{name:'Job description'})).not.toBeInTheDocument();
});
it('new-goal mode keeps the saved goal untouched and opens the route chooser',()=>{
 params.set('new','1');render(<CareerSessionProvider><CareerGoalHome/></CareerSessionProvider>);
 expect(screen.getByRole('heading',{level:1,name:'Where are you headed?'})).toBeVisible();expect(careerApi).not.toHaveBeenCalled();
 expect(screen.getByRole('link',{name:'← Back to saved goal'})).toHaveAttribute('href','/career-goal');
 expect(screen.getByRole('link',{name:'I have a job opening in mind'})).toHaveAttribute('href','/career-goal/job-description?new=1');
 expect(screen.getByRole('link',{name:'I want to explore career options'})).toHaveAttribute('href','/career-goal/discovery');
 expect(screen.queryByRole('textbox',{name:'Job description'})).not.toBeInTheDocument();
});
it('shows the route chooser when the account has no goal',async()=>{
 vi.mocked(careerApi).mockImplementation(async()=>({...workspace,phase:'empty',current:{...workspace.current,goal:null}}) as never);
 render(<CareerSessionProvider><CareerGoalHome/></CareerSessionProvider>);
 expect(await screen.findByRole('heading',{level:1,name:'Where are you headed?'})).toBeVisible();
 const opening=screen.getByRole('link',{name:'I have a job opening in mind'}),explore=screen.getByRole('link',{name:'I want to explore career options'});
 expect(opening).toHaveAttribute('href','/career-goal/job-description');
 expect(opening).toHaveAccessibleDescription(/Bring one job description/);
 expect(explore).toHaveAttribute('href','/career-goal/discovery');
 expect(explore).toHaveAccessibleDescription(/Chat with Pip/);
 expect(screen.queryByRole('link',{name:'← Back to saved goal'})).not.toBeInTheDocument();
 expect(screen.queryByRole('textbox',{name:'Job description'})).not.toBeInTheDocument();
});
it('sends legacy job links to the job description route without loading the goal',()=>{
 params.set('new','1');params.set('job_url','https://jobs.example.test/1');
 const replace=vi.fn();
 vi.mocked(useRouter).mockReturnValue({push,replace} as never);
 render(<CareerSessionProvider><CareerGoalHome/></CareerSessionProvider>);
 expect(replace).toHaveBeenCalledWith('/career-goal/job-description?new=1&job_url=https%3A%2F%2Fjobs.example.test%2F1');
 expect(careerApi).not.toHaveBeenCalled();
});

it('refreshes automatically when returning to a goal page updated by discovery',async()=>{
 const mounted=render(<CareerSessionProvider><CareerGoalHome/></CareerSessionProvider>);
 await screen.findByRole('heading',{name:'Backend Software Engineer'});
 const changed={...workspace,current:{...workspace.current,selection_version:2,goal:{...workspace.current.goal!,role:'Data Engineer',version:2}}};
 vi.mocked(careerApi).mockImplementation(async(path)=>path==='/workspace'?changed as never:{status:'no_cv',cv_uploaded:false,skills_evaluated:false} as never);
 fireEvent.focus(window);
 expect(await screen.findByRole('heading',{name:'Data Engineer'})).toBeInTheDocument();
 mounted.unmount();
});


it('refreshes a ready goal when Discovery completes in the background',async()=>{
 vi.useFakeTimers();
 render(<CareerSessionProvider><CareerGoalHome/></CareerSessionProvider>);
 await act(async()=>{});
 expect(screen.getByRole('heading',{name:'Backend Software Engineer'})).toBeInTheDocument();
 const changed={...workspace,current:{...workspace.current,selection_version:2,goal:{...workspace.current.goal!,role:'Data Engineer',version:2}}};
 vi.mocked(careerApi).mockImplementation(async(path)=>path==='/workspace'?changed as never:{status:'no_cv',cv_uploaded:false,skills_evaluated:false} as never);
 await act(async()=>{vi.advanceTimersByTime(5000);});
 expect(screen.getByRole('heading',{name:'Data Engineer'})).toBeInTheDocument();
 expect(refreshWorkspace).toHaveBeenCalled();
});


it('warns Free users before deleting the current goal',async()=>{
 const onDeleted=vi.fn();
 vi.mocked(deleteCareerGoal).mockResolvedValue({...workspace.current,goal:null});
 render(<CareerSessionProvider><CareerGoalOverview workspace={workspace} onReload={vi.fn()} onDeleted={onDeleted}/></CareerSessionProvider>);
 fireEvent.click(screen.getByRole('button',{name:'Delete goal'}));
 const dialog=await screen.findByRole('alertdialog',{name:'Delete your career goal?'});
 expect(dialog).toHaveTextContent('wait until next month');
 fireEvent.click(within(dialog).getByRole('button',{name:'Keep goal'}));
 expect(screen.queryByRole('alertdialog')).toBeNull();
 expect(deleteCareerGoal).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Delete goal'}));
 fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button',{name:'Delete goal'}));
 await waitFor(()=>expect(onDeleted).toHaveBeenCalledOnce());
 expect(deleteCareerGoal).toHaveBeenCalledWith('synthetic-token','goal',1,expect.any(String));
});

const querySubSkills: SubSkillOutcome[] = [
 {item_id:'joins',ref:'job:sql:joins',name:'Joins',canonical_skill_id:'joins',importance:'essential',demonstrated_score:8,required_score:8,weight:.375,gap_priority:0,profile_skills:[]},
 {item_id:'windows',ref:'job:sql:windows',name:'Window functions',canonical_skill_id:null,importance:'important',demonstrated_score:6,required_score:8,weight:.375,gap_priority:1,profile_skills:[]},
 {item_id:'indexes',ref:'job:sql:indexes',name:'Indexes',canonical_skill_id:null,importance:'supporting',demonstrated_score:3,required_score:6,weight:.125,gap_priority:2,profile_skills:[]},
 {item_id:'plans',ref:'job:sql:plans',name:'Query plans',canonical_skill_id:null,importance:'supporting',demonstrated_score:null,required_score:5,weight:.125,gap_priority:3,profile_skills:[]},
];
const layeredSql = {...sql,sub_skills:querySubSkills.map(item=>({
 item_id:item.item_id,name:item.name,canonical_skill_id:item.canonical_skill_id,importance:item.importance,
 competence_target:item.required_score==null?null:{level:item.required_score},
}))};

it('shows the rolled-up score, group share and collapsed sub-skill status chips',()=>{
 const outcomes: Record<string, Requirement> = {
  sql:{...outcome(),importance_points:3,demonstrated_score:6,required_score:8,sub_skills:querySubSkills,
   profile_skills:[{name:'MySQL',competence_score:8,required_score:8}]},
  team:{...outcome(),ref:'job:team',name:'Teamwork',importance_points:1,demonstrated_score:8,required_score:8},
 };
 render(<SkillsNeeded skills={[layeredSql,extraction.skills[1],{...sql,name:'Legacy',item_id:'legacy'}]} categories={{SQL:'Data',Teamwork:'Data',Legacy:'Data'}} outcomes={outcomes} profileSkills={[{name:'MySQL',level:8}]}/>);
 expect(within(row('SQL')).getByText('75% of Data')).toBeVisible();
 expect(within(row('Teamwork')).getByText('25% of Data')).toBeVisible();
 expect(within(row('Legacy')).queryByText(/% of Data/)).not.toBeInTheDocument();
 expect(within(screen.getByRole('button',{name:/^SQL/})).queryByText('Essential')).not.toBeInTheDocument();
 expect(screen.queryByRole('list',{name:'Your skills that count towards SQL'})).not.toBeInTheDocument();
 const chips=within(screen.getByRole('list',{name:'SQL sub-skills'})).getAllByRole('listitem');
 expect(chips.map(chip=>chip.textContent)).toEqual(['Joins8/8','Window functions6/8','Indexes3/6','Query plans']);
 expect(chips[0]).toHaveClass('ready');
 expect(chips[1]).toHaveClass('getting');
 expect(chips[2]).toHaveClass('build');
 expect(chips[3]).toHaveClass('unrated');
 expect(row('SQL').querySelector('.ws-score')).toHaveTextContent('6 / 8');
 fireEvent.click(screen.getByRole('button',{name:/1 Getting there/}));
 expect(within(row('SQL')).getByText('75% of Data')).toBeVisible();
});

it('opens the sub-skill table in outcome order and keeps rating reasons',()=>{
 const outcomes: Record<string, Requirement> = {
  sql:{...outcome(),demonstrated_score:6,required_score:8,sub_skills:querySubSkills,score_explanation:'You use joins independently.'},
 };
 render(<SkillsNeeded skills={[{...layeredSql,context:'Write production reporting queries.'}]} outcomes={outcomes}/>);
 fireEvent.click(screen.getByRole('button',{name:/^SQL/}));
 const table=within(screen.getByRole('table',{name:'SQL sub-skill levels'}));
 expect(table.getAllByRole('columnheader').map(cell=>cell.textContent)).toEqual(['Sub-skill','Level vs target','Level / target','Importance to goal']);
 expect(table.getAllByRole('rowheader').map(cell=>cell.textContent)).toEqual(['Joins','Window functions','Indexes','Query plans']);
 const joins=within(table.getByRole('row',{name:/Joins/}));
 expect(joins.getByRole('cell',{name:'Essential · 37.5%'})).toBeVisible();
 expect(table.getByRole('cell',{name:'Important · 37.5%'})).toBeVisible();
 expect(table.getAllByRole('cell',{name:'Supporting · 12.5%'})).toHaveLength(2);
 expect(joins.getByText('8 / 8')).toBeVisible();
 expect(joins.getByRole('img').querySelector('.target')).toHaveStyle({left:'80%'});
 const unrated=table.getByRole('button',{name:/isn’t rated$/});
 expect(unrated.closest('td')).toHaveTextContent(/^Not rated/);
 fireEvent.mouseEnter(unrated.parentElement!);
 expect(screen.getByRole('tooltip')).toHaveTextContent('Pip didn’t find enough in your CV to rate this yet.');
 const link=within(screen.getByRole('tooltip')).getByRole('link',{name:'Rate on Skills Profile'});
 vi.useFakeTimers();
 try {
  fireEvent.mouseLeave(unrated.parentElement!);
  expect(link).toBeVisible();
  fireEvent.mouseEnter(link);
  act(()=>vi.advanceTimersByTime(200));
  expect(link).toBeVisible();
  expect(link).toHaveAttribute('href','/cv?rate=sub%3Asql%3Aplans#your-skills');
  fireEvent.mouseLeave(unrated.parentElement!);
  act(()=>vi.advanceTimersByTime(200));
  expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
 } finally {
  vi.useRealTimers();
 }
 expect(screen.queryByRole('list',{name:'SQL sub-skills'})).not.toBeInTheDocument();
 expect(screen.queryByRole('button',{name:/Chat with Pip|See evidence|Plan practice with Pip/})).not.toBeInTheDocument();
 expect(screen.queryByText(/weighted average|how.*weight/i)).not.toBeInTheDocument();
 expect(screen.getByText('What the role expects')).toBeVisible();
 expect(screen.getByText('Write production reporting queries.')).toBeVisible();
 expect(screen.getByText('Why the target is')).toHaveTextContent('Why the target is 8 / 10');
 expect(screen.getByText('You use joins independently.')).toBeVisible();
});

it('uses goal weights, group shares and targets before any comparison',()=>{
 const goalSkill={...layeredSql,importance_points:3,sub_skills:layeredSql.sub_skills.map((sub,index)=>({
  ...sub,weight:[.4286,.2857,.1429,.1429][index],
 }))};
 const teammate={...extraction.skills[1],importance_points:2};
 render(<SkillsNeeded skills={[goalSkill,teammate]} categories={{SQL:'Data',Teamwork:'Data'}}/>);
 const skillRow=row('SQL');
 expect(within(skillRow).getByText('60% of Data')).toBeVisible();
 expect(within(row('Teamwork')).getByText('40% of Data')).toBeVisible();
 expect(skillRow.querySelector('.ws-score')).toHaveTextContent('Not rated / 8');
 const hint=within(skillRow.querySelector('.ws-score') as HTMLElement).getByRole('button',{name:'Why SQL isn’t rated'});
 fireEvent.focus(hint);
 const link=screen.getByRole('link',{name:'Rate on Skills Profile'});
 expect(link).toHaveAttribute('href','/cv?rate=skill%3Asql#your-skills');
 fireEvent.blur(hint,{relatedTarget:link});
 fireEvent.focus(link);
 fireEvent.keyDown(link,{key:'Escape'});
 expect(hint).toHaveFocus();
 expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
 expect(skillRow.querySelector('.ws-lvlbar')).toHaveClass('unrated');
 expect(skillRow.querySelector('.target')).toHaveStyle({left:'80%'});
 expect(screen.getByText('Not rated',{selector:'.ws-key span'})).toBeVisible();
 expect(screen.queryByText('Getting there',{selector:'.ws-key span'})).not.toBeInTheDocument();
 const chips=within(screen.getByRole('list',{name:'SQL sub-skills'})).getAllByRole('listitem');
 expect(chips.map(chip=>chip.textContent)).toEqual(['Joins','Window functions','Indexes','Query plans']);
 for(const chip of chips)expect(chip).toHaveClass('unrated');
 fireEvent.click(screen.getByRole('button',{name:/^SQL/}));
 const joins=within(screen.getByRole('row',{name:/Joins/}));
 expect(joins.getByRole('button',{name:'Why Joins isn’t rated'}).closest('td')).toHaveTextContent('Not rated / 8');
 expect(joins.getByRole('cell',{name:'Essential · 42.86%'})).toBeVisible();
});
