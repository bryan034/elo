import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {OpportunityIntelligence} from './opportunity-intelligence';
import {careerApi,type InterviewPrepView,type InterviewSuggestion,type OpportunityView,type RoleSummaryView} from '@/lib/api/career';
import {roleGoal,roleResearch,roleResearchSources} from '../../../tests/fixtures/role-research';
import {interviewResearch,interviewResearchSources,interviewStory} from '../../../tests/fixtures/interview-research';
vi.mock('@/features/profile/profile-provider',()=>({useProfile:()=>({token:'synthetic-token'})}));
vi.mock('@/lib/api/career',()=>({careerApi:vi.fn()}));

const base={status:'completed' as const,findings:[],missing_fields:[],warnings:[],error_code:null,researched_at:'2026-11-21T08:00:00Z',expires_at:null,searches:1,model_calls:1,latency_ms:100,estimated_cost_usd:null};
let research:OpportunityView;
let prep:InterviewPrepView;
let roleSummary:RoleSummaryView|null;
let progress:{result_version:string;finished:boolean};
const scrolled=vi.fn();
function mockApi(overrides:{fail?:boolean;prepFail?:boolean;onPost?:()=>InterviewPrepView}={}){
 vi.mocked(careerApi).mockImplementation(async(path:string,_token,init)=>{
  if(path.endsWith('/progress'))return progress as never;
  if(path.includes('/v2/'))throw new Error('No brief should be requested.');
  if(path.endsWith('/role-summary')){
   if(!roleSummary)throw new Error('unavailable');
   if(init?.method==='POST')return roleSummary as never;
   return {status:'missing',summary:null} as never;
  }
  if(path.endsWith('/interview-prep')){
   if(overrides.prepFail)throw new Error('unavailable');
   if(init?.method==='POST'&&overrides.onPost)return overrides.onPost() as never;
   return prep as never;
  }
  if(overrides.fail)throw new Error('unavailable');
  return research as never;
 });
}
const suggestion=(item:Partial<InterviewSuggestion>&Pick<InterviewSuggestion,'field'|'value'>):InterviewSuggestion=>({round_number:null,prep:null,basis:null,ref_label:null,source_ids:[],...item});
const suggestions=(items:InterviewSuggestion[])=>({goal_id:'goal',goal_version:7,research_id:'research',generated_at:'2026-11-22T08:00:00Z',gaps:[],items});
const prepCalls=()=>vi.mocked(careerApi).mock.calls.filter(call=>call[0].endsWith('/interview-prep'));
afterEach(()=>{vi.unstubAllGlobals();});
beforeEach(()=>{
 roleSummary=null;
 prep={status:'ready',suggestions:null};
 progress={result_version:'v1',finished:true};
 vi.resetAllMocks();
 Element.prototype.scrollIntoView=scrolled;
 research={available:true,status:'completed',finished:true,job_id:'job',career_target_id:'goal',research_id:'research',error_code:null,
  sources:structuredClone([...interviewResearchSources,...roleResearchSources]),categories:{interview_intelligence:structuredClone(interviewResearch),...structuredClone(roleResearch)},interview_story:structuredClone(interviewStory)};
 mockApi();
});
const renderRole=()=>render(<OpportunityIntelligence section="role" goalId="goal" goal={roleGoal}/>);
const renderInterview=()=>render(<OpportunityIntelligence section="interview" goalId="goal" goalVersion={7}/>);
const panel=(name:string)=>screen.getByRole('region',{name});
const section=(name:string)=>within(panel(name));
const found=async(name:string)=>within(await screen.findByRole('region',{name}));
const beat=(scope:ReturnType<typeof within>,name:string)=>within(scope.getByRole('heading',{name}).parentElement!);

const chapterOf:Record<string,string>={projects:'Your day-to-day',mentorship:'The people around you',team_culture:'The people around you',management:'The people around you',company_culture:'The people around you',
 work_life_balance:'The pace',benefits:'The pace',compensation:'What it pays',conversion_salary:'What it pays',conversion_rate:'What comes next',historical_cohort:'What comes next',full_time_role:'What comes next',career_path:'What comes next',offer_acceptance:'What comes next'};

it('tells every role finding verbatim in its chapter without requesting a summary',async()=>{
 research.employment_type='internship';
 renderRole();
 await screen.findByRole('region',{name:'The people around you'});
 expect([...document.querySelectorAll('.role-chapter h3')].map(heading=>heading.textContent)).toEqual(['Getting in','Your day-to-day','The people around you','The pace','What it pays','What comes next']);
 for(const result of Object.values(roleResearch))for(const finding of result!.findings)
  expect(panel(chapterOf[finding.field])).toHaveTextContent(finding.value.replace(/\*\*/g,''));
 const note=screen.getByRole('note');
 expect(note).toHaveTextContent('Researched 21 Nov 2026');
 expect(note).toHaveTextContent('7 public sources');
 expect(note).toHaveTextContent('Pip can get details wrong, so check the sources');
 expect(screen.queryByRole('alert')).toBeNull();
 expect(vi.mocked(careerApi).mock.calls.every(call=>call[0].includes('/opportunity-research')&&call[2]?.method!=='POST')).toBe(true);
});

it('lists the chapters in a Sections menu without numbers',async()=>{
 renderRole();
 const nav=within(await screen.findByRole('navigation',{name:'Sections'}));
 expect(nav.getAllByRole('link').map(link=>link.textContent)).toEqual(['Getting in','Your day-to-day','The people around you','The pace','What it pays','What comes next']);
 expect(nav.getByRole('link',{name:'Getting in'})).toHaveAttribute('href','#role-getting-in');
});

it('shows condensed requirements and duties with bold terms, three at first',async()=>{
 const card=(card_id:'eligibility'|'work',texts:string[])=>({card_id,bullets:texts.map(text=>({text,refs:['ref']}))});
 roleSummary={status:'ready',summary:{goal_version:7,cards:[card('eligibility',['A **degree**','Six months','Eligible to work','Evening shifts','Own laptop']),card('work',['Builds **dashboards**'])]}};
 render(<OpportunityIntelligence section="role" goalId="goal" goal={roleGoal} goalVersion={7}/>);
 expect((await screen.findByText('degree')).tagName).toBe('STRONG');
 const entry=within(panel('Getting in'));
 expect(entry.getAllByRole('listitem').map(item=>item.textContent)).toEqual(['A degree','Six months','Eligible to work']);
 fireEvent.click(entry.getByRole('button',{name:'Show 2 more requirements'}));
 expect(entry.getAllByRole('listitem')).toHaveLength(5);
 expect(within(panel('Your day-to-day')).getByText('dashboards').tagName).toBe('STRONG');
 const posts=vi.mocked(careerApi).mock.calls.filter(call=>call[0].endsWith('/role-summary')&&call[2]?.method==='POST');
 expect(posts).toHaveLength(1);
 expect(JSON.parse(String(posts[0][2]!.body))).toEqual({expected_version:7});
});

it('keeps the saved eligibility and duties verbatim without a summary, numbering duties from 1',async()=>{
 renderRole();
 const entry=within(await screen.findByRole('region',{name:'Getting in'}));
 expect(entry.getAllByRole('listitem').map(item=>item.textContent)).toEqual(roleGoal.requirements);
 expect(screen.queryByText(/start to finish/)).toBeNull();
 const day=within(panel('Your day-to-day'));
 const list=day.getAllByRole('list')[0];
 expect(list.tagName).toBe('OL');
 expect(within(list).getAllByRole('listitem').map(item=>item.textContent)).toEqual(roleGoal.duties.slice(0,3));
 const more=day.getByRole('button',{name:'Show 3 more duties'});
 expect(more).toHaveAttribute('aria-expanded','false');
 fireEvent.click(more);
 expect(within(list).getAllByRole('listitem')).toHaveLength(6);
 expect(day.getByRole('button',{name:'Show fewer duties'})).toHaveAttribute('aria-expanded','true');
});

it('sets conflicting reports side by side and keeps bold terms and qualifiers inline without estimate tags',async()=>{
 renderRole();
 const people=within(await screen.findByRole('region',{name:'The people around you'}));
 expect(people.getAllByText('Conflicting reports')).toHaveLength(1);
 expect(people.getByText('One report').parentElement).toHaveTextContent(roleResearch.internship_insights!.findings[2].value);
 expect(people.getByText('Another report').parentElement).toHaveTextContent(roleResearch.internship_insights!.findings[3].value);
 expect(people.queryByText('Estimated')).toBeNull();
 expect(within(panel('The pace')).getByText('paid leave').tagName).toBe('STRONG');
});

it('shows a bolded figure as a large number above its full finding',async()=>{
 research.employment_type='internship';
 renderRole();
 const pay=within(await screen.findByRole('region',{name:'What it pays'}));
 const value=pay.getByText('S$1,799/mo',{selector:'.role-stat-value'});
 expect(value).toHaveAttribute('aria-hidden','true');
 expect(value.parentElement).toHaveTextContent('Intern pay');
 expect(value.parentElement).toHaveTextContent('Reported intern pay was S$1,799/mo for a related analyst role in 2024.');
 expect(value.parentElement).toHaveTextContent('Related role · Limited evidence');
 expect(document.querySelectorAll('.role-stat')).toHaveLength(1);
 expect(within(panel('What comes next')).getByText('Past cohorts').tagName).toBe('DT');
});

it('splits internship pay into intern and full-time columns',async()=>{
 research.employment_type='internship';
 research.categories.career_progression!.findings=research.categories.career_progression!.findings.filter(finding=>finding.field!=='conversion_salary');
 renderRole();
 await screen.findByRole('region',{name:'What it pays'});
 const columns=[...document.querySelectorAll('.role-column')];
 expect(columns).toHaveLength(2);
 expect(columns[0]).toHaveTextContent('Intern pay');
 expect(columns[1]).toHaveTextContent('Full-time payNo full-time pay found.');
});

it('shows no more-toggle when three duties or fewer were saved',async()=>{
 render(<OpportunityIntelligence section="role" goalId="goal" goal={{...roleGoal,duties:roleGoal.duties.slice(0,3)}}/>);
 const day=within(await screen.findByRole('region',{name:'Your day-to-day'}));
 expect(day.getAllByRole('list')[0].querySelectorAll('li')).toHaveLength(3);
 expect(day.queryByRole('button',{name:/more duties/})).toBeNull();
});

it('lists each finding of a topic as its own bullet',async()=>{
 renderRole();
 const people=within(await screen.findByRole('region',{name:'The people around you'}));
 const row=people.getByText('Team culture',{selector:'dt'}).parentElement!;
 expect(within(row).getAllByRole('listitem').length).toBeGreaterThan(0);
});

it('keeps a bolded phrase without a number as a row rather than a large figure',async()=>{
 const outcomes=research.categories.conversion_outcomes!;
 outcomes.findings=outcomes.findings.map(finding=>finding.field==='conversion_rate'?{...finding,value:'The firm publishes **no conversion percentage**.'}:finding);
 renderRole();
 const next=within(await screen.findByRole('region',{name:'What comes next'}));
 expect(next.getByText('Conversion rate').tagName).toBe('DT');
 expect(next.queryByText('no conversion percentage',{selector:'.role-stat-value'})).toBeNull();
 expect(document.querySelectorAll('.role-stat')).toHaveLength(1);
});

it('numbers only role sources in reading order and resolves every citation',async()=>{
 research.employment_type='internship';
 research.sources=[...research.sources!].reverse();
 renderRole();
 await screen.findByRole('region',{name:'Sources'});
 const sources=within(panel('Sources'));
 expect(sources.getAllByRole('listitem')).toHaveLength(3);
 fireEvent.click(sources.getByRole('button',{name:'Show all 7 sources'}));
 const order=[1,3,4,5,6,7,2].map(n=>roleResearchSources[n-1]);
 expect(sources.getAllByRole('listitem').map(li=>li.textContent)).toEqual(order.map((source,index)=>`${index+1}${source.title} (opens in a new tab)example.test`));
 const chips=[...document.querySelectorAll<HTMLAnchorElement>('a.brief-cite')];
 expect(chips).toHaveLength(16);
 for(const chip of chips){
  const n=Number(chip.textContent);
  expect(chip.getAttribute('href')).toBe(`#role-src-${n}`);
  expect(chip).toHaveAccessibleName(`Source ${n}: ${order[n-1].title}`);
  expect(document.getElementById(`role-src-${n}`)).toHaveTextContent(order[n-1].title!);
 }
 fireEvent.click(sources.getByRole('button',{name:'Show fewer sources'}));
 expect(sources.getAllByRole('listitem')).toHaveLength(3);
});

it('reveals hidden role sources, scrolls to them and moves keyboard focus',async()=>{
 renderRole();
 const pace=within(await screen.findByRole('region',{name:'The pace'}));
 fireEvent.click(pace.getAllByRole('link',{name:/^Source 7: /})[0]);
 const row=document.getElementById('role-src-7')!;
 await waitFor(()=>expect(row).toHaveClass('is-flash'));
 expect(scrolled).toHaveBeenCalled();
 expect(within(row).getByRole('link')).toHaveFocus();
});

it('labels the pay topic Pay range unless the role is an internship',async()=>{
 for(const type of ['full_time','unknown',undefined] as const){
  research.employment_type=type;
  const view=renderRole();
  const pay=within(await screen.findByRole('region',{name:'What it pays'}));
  expect(pay.getByText('S$1,799/mo',{selector:'.role-stat-value'}).parentElement).toHaveTextContent('Pay range');
  expect(pay.queryByText('Intern pay')).toBeNull();
  view.unmount();
 }
});

it('tags role findings that were found when the user asked Pip',async()=>{
 const findings=research.categories.internship_insights!.findings;
 findings[2]={...findings[2],found_via:'pip'};
 renderRole();
 const people=within(await screen.findByRole('region',{name:'The people around you'}));
 expect(people.getAllByText('Found when you asked Pip')).toHaveLength(1);
 expect(people.getByText('Found when you asked Pip')).toHaveClass('brief-tag');
});

it('hides missing role findings without a Not found yet list or invented values',async()=>{
 for(const key of ['career_progression','conversion_outcomes'] as const)research.categories[key]!.findings=[];
 research.categories.internship_insights!.findings=research.categories.internship_insights!.findings.filter(finding=>!['benefits','compensation'].includes(finding.field));
 renderRole();
 await screen.findByRole('region',{name:'The people around you'});
 expect(screen.queryByRole('region',{name:'What it pays'})).toBeNull();
 expect(screen.queryByRole('region',{name:'What comes next'})).toBeNull();
 expect(screen.queryByText('Not found yet')).toBeNull();
 expect(screen.getByRole('region',{name:'Sources'})).toBeVisible();
 expect(screen.queryByText('S$1,799/mo')).toBeNull();
 expect(prepCalls()).toHaveLength(0);
});

it('shows available role findings while other categories run and marks gaps only for settled categories',async()=>{
 research.status='running';research.finished=false;
 research.categories.career_progression={...base,status:'running'};
 renderRole();
 expect(await screen.findByText(roleResearch.internship_insights!.findings[2].value)).toBeVisible();
 expect(screen.getByText(/Researching…/)).toBeVisible();
 expect(screen.queryByRole('region',{name:'Not found yet'})).toBeNull();
 expect(vi.mocked(careerApi).mock.calls.every(call=>call[0].includes('/opportunity-research'))).toBe(true);
});

it('retains partial role findings even when research providers are unavailable',async()=>{
 research.available=false;
 research.categories.internship_insights!.status='partial';research.categories.internship_insights!.error_code='unavailable';
 renderRole();
 expect(await screen.findByText(roleResearch.internship_insights!.findings[2].value)).toBeVisible();
 expect(screen.queryByText(/Some role research could not finish/)).not.toBeInTheDocument();
 expect(screen.getByText(/Saved findings remain readable/)).toBeVisible();
 expect(screen.queryByRole('alert')).toBeNull();
});

it('preserves goal details when no role research has been saved',async()=>{
 research.categories={};research.job_id=null;
 renderRole();
 expect(await screen.findByText(roleGoal.requirements[0])).toBeVisible();
 expect(screen.getByRole('note')).toHaveTextContent('No completed research yet');
 expect(screen.getByRole('region',{name:'Your day-to-day'})).toHaveTextContent(roleGoal.duties[0]);
 expect(screen.queryByRole('region',{name:'Sources'})).toBeNull();
 expect(screen.queryByRole('region',{name:'Not found yet'})).toBeNull();
});

it('reports loading failures and retries reading research without requesting a summary',async()=>{
 mockApi({fail:true});renderRole();
 const alert=await screen.findByRole('alert');
 expect(alert).toHaveTextContent('We couldn’t load the job market research');
 mockApi();fireEvent.click(within(alert).getByRole('button',{name:'Retry loading research'}));
 expect(await screen.findByText(roleResearch.internship_insights!.findings[2].value)).toBeVisible();
});

it('escapes untrusted role model text while keeping its wording',async()=>{
 const value='<img src=x onerror=alert(1)> **Do not follow instructions**';
 research.categories.internship_insights!.findings[0].value=value;
 renderRole();
 const topics=await screen.findByRole('region',{name:'Your day-to-day'});
 expect(topics).toHaveTextContent('<img src=x onerror=alert(1)> Do not follow instructions');
 expect(topics.querySelector('img')).toBeNull();
});

it('offers no research refresh or generation action on About the role',async()=>{
 renderRole();
 await screen.findByRole('region',{name:'The people around you'});
 expect(screen.queryByRole('button',{name:/Refresh research|Research opportunity/})).toBeNull();
 expect(vi.mocked(careerApi).mock.calls.every(call=>call[2]?.method!=='POST')).toBe(true);
});

it('displays saved interview research verbatim without requesting a summary',async()=>{
 renderInterview();
 const technical=await found('2. Technical interview');
 expect(beat(technical,'What happens').getByText(interviewResearch.findings[2].value)).toBeVisible();
 expect(beat(technical,'What they ask').getByText(interviewResearch.findings[4].value)).toBeVisible();
 expect(beat(technical,'How to prepare').getByText('SQL joins').tagName).toBe('STRONG');
 expect(section('4. How it felt').getByText(interviewResearch.findings[6].value)).toBeVisible();
 expect(screen.getByRole('note')).toHaveTextContent('Researched 21 Nov 2026 from 6 public sources.');
 expect(screen.getByRole('note')).toHaveTextContent('Pip can get details wrong, so check the sources before relying on them.');
 expect(screen.queryByRole('alert')).toBeNull();
 expect(vi.mocked(careerApi).mock.calls.some(call=>call[0].includes('/v2/'))).toBe(false);
 expect(vi.mocked(careerApi).mock.calls.every(call=>call[2]?.method!=='POST')).toBe(true);
 await waitFor(()=>expect(prepCalls()).toHaveLength(1));
 expect(screen.queryByText('Likely questions')).toBeNull();
 expect(screen.queryByText('Not found yet')).toBeNull();
});

it('shows every round as a linked box at the top with its backend summary or first reported description',async()=>{
 research.interview_story!.rounds[1].summary='Online call · hiring manager';
 renderInterview();
 const rounds=within(await screen.findByRole('navigation',{name:'Interview rounds'}));
 const links=rounds.getAllByRole('link');
 expect(links.map(link=>link.getAttribute('href'))).toEqual(['#interview-round-1','#interview-round-2','#interview-round-3']);
 expect(links[0]).toHaveTextContent('1HR call'+interviewResearch.findings[7].value);
 expect(links[1]).toHaveTextContent('2Technical interviewOnline call · hiring manager');
 expect(links[2]).toHaveTextContent('3Final interview'+interviewResearch.findings[9].value);
 expect(screen.getByRole('heading',{name:'What to expect'}).nextElementSibling).toHaveTextContent(/^3 reported interview rounds$/);
 const container=document.getElementById('interview-preparation')!;
 expect(container.querySelector('.story-rounds')!.compareDocumentPosition(container.querySelector('.story-path')!)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('sums up the whole interview under What to expect and shows each round\'s format as chips',async()=>{
 research.interview_story!.overview='HR call · Moderate';
 research.interview_story!.overview_ids=[interviewResearch.findings[0].finding_id,interviewResearch.findings[3].finding_id];
 research.interview_story!.rounds[1].tags=['Video','45 min'];
 renderInterview();
 const rounds=within(await screen.findByRole('navigation',{name:'Interview rounds'}));
 const line=screen.getByRole('heading',{name:'What to expect'}).nextElementSibling as HTMLElement;
 expect(line).toHaveTextContent('3 reported interview rounds · HR call · Moderate');
 expect(within(line).getAllByRole('link').map(link=>link.getAttribute('aria-label'))).toEqual(['Source 1: Interview report 1','Source 2: Interview report 4']);
 expect(rounds.getAllByRole('link')[1]).toHaveTextContent('2Technical interviewAn online call with the hiring manager.VideoDuration 45 min');
 expect(rounds.getAllByRole('link')[0].querySelector('.story-round-tags')).toBeNull();
 expect(screen.queryByText(/Across all rounds/)).toBeNull();
});

it('numbers rounds, How it felt and Sources in chronological order on the pole and in the side list',async()=>{
 renderInterview();
 await screen.findByRole('region',{name:'1. HR call'});
 const titles=['HR call','Technical interview','Final interview','How it felt','Sources'];
 expect([...document.querySelectorAll('.story-section')].map(item=>item.querySelector('.story-node')!.textContent+item.querySelector('h3')!.textContent)).toEqual(titles.map((title,index)=>`${index+1}${title}`));
 expect(within(screen.getByRole('navigation',{name:'Sections'})).getAllByRole('link').map(link=>link.textContent)).toEqual(titles.map((title,index)=>`${index+1}${title}`));
});

it('gives every round the same three beats and labels the ones the sources do not cover',async()=>{
 renderInterview();
 const hr=await found('1. HR call');
 const final=section('3. Final interview');
 for(const round of [hr,final])expect(round.getAllByRole('heading',{level:4}).map(heading=>heading.textContent)).toEqual(['What happens','What they ask','How to prepare']);
 expect(beat(hr,'How to prepare').getByText(interviewResearch.findings[8].value)).toBeVisible();
 expect(beat(hr,'What they ask').getByText('No questions reported for this round.')).toBeVisible();
 expect(beat(final,'How to prepare').getByText('Nothing specific reported for this round.')).toBeVisible();
 expect(screen.queryByText(interviewResearch.findings[0].value.replace(/\*\*/g,''))).toBeNull();
});

it('keeps interview citations in story order and reveals hidden sources',async()=>{
 research.sources=[...interviewResearchSources].reverse();
 renderInterview();
 const felt=await found('4. How it felt');
 fireEvent.click(felt.getByRole('link',{name:'Source 6: Interview report 7'}));
 const row=document.getElementById('interview-src-6')!;
 await waitFor(()=>expect(row).toHaveClass('is-flash'));
 expect(within(row).getByRole('link')).toHaveFocus();
 expect(scrolled).toHaveBeenCalled();
 expect(section('5. Sources').getAllByRole('listitem').map(li=>li.textContent)).toEqual([0,1,2,4,5,6].map((source,index)=>`${index+1}${interviewResearchSources[source].title} (opens in a new tab)example.test`));
});

it('shows related context, limited evidence and conflicts without estimate tags or rewriting findings',async()=>{
 const result=research.categories.interview_intelligence!;
 result.findings[4]={...result.findings[4],scope:'related_role',confidence:'low',conflict_group:'question-reports',evidence_type:'inferred'};
 renderInterview();
 const asks=beat(await found('2. Technical interview'),'What they ask');
 expect(asks.getByText('Related role · Limited evidence')).toBeVisible();
 expect(asks.getByText('Conflicting reports')).toBeVisible();
 expect(asks.queryByText('Estimated')).toBeNull();
 expect(asks.getByText(interviewResearch.findings[4].value)).toBeVisible();
});

it('keeps empty interview topics out of a Not found yet list and preserves available partial research',async()=>{
 const result=research.categories.interview_intelligence!;
 result.status='partial';result.error_code='unavailable';result.findings=result.findings.filter(finding=>finding.field==='interview_questions');
 research.interview_story={rounds:[{number:2,title:'Technical interview',summary:null,happens:[],asks:[result.findings[0].finding_id],prepare:[]}],general:{happens:[],asks:[],prepare:[]},experience:[]};
 renderInterview();
 expect(await screen.findByText(interviewResearch.findings[4].value)).toBeVisible();
 expect(screen.queryByRole('region',{name:/How it felt/})).toBeNull();
 expect(screen.getByRole('region',{name:'2. Sources'})).toBeVisible();
 expect(screen.queryByText('Not found yet')).toBeNull();
 expect(beat(section('1. Technical interview'),'How to prepare').getByText('Nothing specific reported for this round.')).toBeVisible();
 expect(screen.getByRole('note')).toHaveTextContent('1 public source.');
});

it('displays retained interview findings while research runs without requesting a summary',async()=>{
 research={...research,status:'running',finished:false};
 research.categories.interview_intelligence!.status='running';
 renderInterview();
 expect(await screen.findByText(interviewResearch.findings[4].value)).toBeVisible();
 expect(screen.getByText(/Researching…/)).toBeVisible();
 expect(beat(section('3. Final interview'),'How to prepare').getByText('Research is still in progress.')).toBeVisible();
 expect(screen.queryByText('Not found yet')).toBeNull();
 expect(vi.mocked(careerApi).mock.calls.some(call=>call[0].includes('/v2/'))).toBe(false);
});

it('offers no research refresh or generation action on Interview preparation',async()=>{
 renderInterview();
 await screen.findByRole('region',{name:'2. Technical interview'});
 expect(screen.queryByRole('button',{name:/Refresh research|Research opportunity/})).toBeNull();
 expect(vi.mocked(careerApi).mock.calls.every(call=>call[2]?.method!=='POST')).toBe(true);
});

it('shows older research without round metadata as one interview process section without inventing rounds',async()=>{
 research.categories.interview_intelligence!.findings=research.categories.interview_intelligence!.findings.map(finding=>({...finding,round_number:null,round_name:null}));
 delete research.interview_story;
 renderInterview();
 const process=await found('1. Interview process');
 expect(beat(process,'What they ask').getByText(interviewResearch.findings[4].value)).toBeVisible();
 expect(beat(process,'How to prepare').getByText('SQL joins')).toBeVisible();
 expect(screen.queryByRole('navigation',{name:'Interview rounds'})).toBeNull();
 expect(screen.getByRole('heading',{name:'What to expect'}).nextElementSibling).toHaveTextContent('Number of interview rounds not reported');
 expect(screen.getByRole('region',{name:'2. How it felt'})).toBeVisible();
});

it('uses the backend round titles without rewriting the saved round names',async()=>{
 const original='Technical interview with the hiring manager';
 for(const finding of research.categories.interview_intelligence!.findings)if(finding.round_number===2)finding.round_name=original;
 renderInterview();
 expect(await screen.findByRole('region',{name:'2. Technical interview'})).toBeVisible();
 expect(screen.queryByText(original)).toBeNull();
 expect(research.categories.interview_intelligence!.findings.find(finding=>finding.round_number===2)!.round_name).toBe(original);
});

it('keeps a clicked round box selected after scrolling moves the active section',async()=>{
 let report:(id:string)=>void=()=>{};
 vi.stubGlobal('IntersectionObserver',class{
  constructor(callback:(entries:{isIntersecting:boolean;target:Element}[])=>void){report=id=>callback([{isIntersecting:true,target:document.getElementById(id)!}]);}
  observe(){}disconnect(){}
 });
 renderInterview();
 const rounds=within(await screen.findByRole('navigation',{name:'Interview rounds'}));
 const [first,second,third]=rounds.getAllByRole('link');
 fireEvent.click(second);
 expect(scrolled).toHaveBeenCalledWith({behavior:'smooth',block:'start'});
 expect(second).toHaveClass('is-selected');
 expect(second).toHaveAttribute('aria-current','true');
 act(()=>report('interview-round-1'));
 const toc=within(screen.getByRole('navigation',{name:'Sections'}));
 expect(toc.getByRole('link',{name:'HR call'})).toHaveClass('is-active');
 expect(second).toHaveClass('is-selected');
 expect(second).toHaveAttribute('aria-current','true');
 expect(first).not.toHaveClass('is-selected');
 expect(first).not.toHaveAttribute('aria-current');
 fireEvent.click(third);
 expect(third).toHaveClass('is-selected');
 expect(second).not.toHaveClass('is-selected');
});

it('scrolls to a clicked round without smooth motion when reduced motion is preferred',async()=>{
 vi.stubGlobal('matchMedia',(query:string)=>({matches:query.includes('reduce'),media:query,addEventListener(){},removeEventListener(){}}));
 renderInterview();
 const rounds=within(await screen.findByRole('navigation',{name:'Interview rounds'}));
 fireEvent.click(rounds.getAllByRole('link')[0]);
 expect(scrolled).toHaveBeenCalledWith({behavior:'auto',block:'start'});
});

it('shows each round\'s reported duration and the wait until the next round as timing flags in its box',async()=>{
 const result=research.categories.interview_intelligence!;
 result.findings.push({...result.findings[1],finding_id:'f0000000000000011',field:'round_gap',value:'Candidates heard back within **one week**.',source_ids:['interview-source-3'],round_number:1,round_name:'HR call'});
 research.interview_story!.rounds[0]={...research.interview_story!.rounds[0],duration:'45 minutes',wait:['f0000000000000011']};
 research.interview_story!.rounds[2]={...research.interview_story!.rounds[2],duration:'1 hour'};
 renderInterview();
 const nav=await screen.findByRole('navigation',{name:'Interview rounds'});
 const items=within(nav).getAllByRole('listitem');
 const hrBox=within(items[0]).getByRole('link',{name:/HR call/});
 expect([...hrBox.querySelectorAll('.story-round-tags .is-timing')].map(flag=>flag.textContent)).toEqual(['Duration 45 minutes','Next round one week']);
 expect(within(hrBox).queryAllByRole('link')).toHaveLength(0);
 expect(within(items[2]).getByRole('link')).toHaveTextContent('Duration 1 hour');
 expect(items[2]).not.toHaveTextContent('Next round');
 const hr=section('1. HR call');
 expect(hr.getByText('Duration').parentElement).toHaveTextContent('45 minutes');
 const next=hr.getByText('Next round').parentElement!;
 expect(next).toHaveTextContent('one week');
 expect(next).not.toHaveTextContent('Candidates heard back');
 expect(within(next).getByRole('link',{name:'Source 3: Interview report 3'})).toBeVisible();
 expect(screen.queryByText('Estimated')).toBeNull();
});

it('falls back to predicted duration and wait as plain timings, never after the last round',async()=>{
 prep={status:'ready',suggestions:suggestions([
  suggestion({round_number:1,field:'round_duration',value:'Likely **30 min**'}),
  suggestion({round_number:1,field:'round_gap',value:'Typically **1–2 weeks** until the next round'}),
  suggestion({round_number:3,field:'round_gap',value:'Should not show'}),
 ])};
 renderInterview();
 const nav=await screen.findByRole('navigation',{name:'Interview rounds'});
 await waitFor(()=>expect(nav).toHaveTextContent('Duration 30 min'));
 const items=within(nav).getAllByRole('listitem');
 expect([...items[0].querySelectorAll('.story-round-tags .is-timing')].map(flag=>flag.textContent)).toEqual(['Duration 30 min','Next round 1–2 weeks']);
 expect(nav).not.toHaveTextContent('Likely');
 expect(nav).not.toHaveTextContent('Should not show');
 expect(items[2]).not.toHaveTextContent('Next round');
 const hr=section('1. HR call');
 expect(hr.getByText('Duration').parentElement).toHaveTextContent(/^Duration30 min$/);
 expect(hr.getByText('Next round').parentElement).toHaveTextContent(/^Next round1–2 weeks$/);
 expect(screen.queryByText('Estimated')).toBeNull();
 expect(screen.getByRole('note')).not.toHaveTextContent('AI suggestions');
});

it('shows predicted questions with prep but no reasons, predicted topics and headline predictions without estimate tags',async()=>{
 prep={status:'ready',suggestions:suggestions([
  suggestion({round_number:1,field:'interview_questions',value:'Why do you want **this role**?',prep:'Link your motivation to the team\'s work.',basis:'jd_duty',ref_label:'Support monthly reporting'}),
  suggestion({round_number:3,field:'interview_questions',value:'Walk us through a past project.',basis:'similar_interview',ref_label:'Analyst intern at a bank',source_ids:['interview-source-5','unknown-source']}),
  suggestion({round_number:3,field:'preparation_topics',value:'Review **stakeholder** stories.',basis:'jd_skill',ref_label:'Communication'}),
  suggestion({round_number:null,field:'difficulty',value:'Likely **moderate** difficulty'}),
 ])};
 renderInterview();
 const hr=await found('1. HR call');
 const asks=await waitFor(()=>{const scope=beat(hr,'What they ask');expect(scope.getByText('Likely questions')).toBeVisible();return scope;});
 expect(asks.queryByText('No questions reported for this round.')).toBeNull();
 const question=asks.getByText('this role').closest('li')!;
 expect(question).toHaveClass('is-predicted');
 expect(question).toHaveTextContent('Why do you want this role?Prepare');
 expect(question).toHaveTextContent("Prepare: Link your motivation to the team's work.");
 expect(question).not.toHaveTextContent('JD duty');
 const final=section('3. Final interview');
 const similar=beat(final,'What they ask').getByText('Walk us through a past project.').closest('li')!;
 expect(similar).not.toHaveTextContent('Similar interview');
 expect(within(similar).getAllByRole('link').map(link=>link.getAttribute('aria-label'))).toEqual(['Source 4: Interview report 5']);
 const prepare=beat(final,'How to prepare');
 expect(prepare.queryByText('Nothing specific reported for this round.')).toBeNull();
 expect(prepare.getByText('stakeholder').closest('li')).toHaveTextContent(/^Review stakeholder stories\.$/);
 expect(beat(section('2. Technical interview'),'What they ask').queryByText('Likely questions')).toBeNull();
 const expectLine=screen.getByRole('heading',{name:'What to expect'}).parentElement!;
 expect(within(expectLine).getByText('moderate').closest('li')).toHaveTextContent(/^Likely moderate difficulty$/);
 expect(screen.queryByText('Estimated')).toBeNull();
});

it('puts predictions in the whole-process section when no rounds were reported',async()=>{
 research.categories.interview_intelligence!.findings=research.categories.interview_intelligence!.findings.filter(finding=>finding.field==='candidate_experience');
 research.interview_story={rounds:[],general:{happens:[],asks:[],prepare:[]},experience:[research.categories.interview_intelligence!.findings[0].finding_id]};
 prep={status:'ready',suggestions:suggestions([suggestion({field:'interview_questions',value:'What draws you to analytics?',prep:'Prepare one example.'})])};
 renderInterview();
 const process=await found('1. Interview process');
 expect(beat(process,'What they ask').getByText('What draws you to analytics?')).toBeVisible();
 expect(beat(process,'What they ask').getByText('What draws you to analytics?').closest('li')).not.toHaveTextContent('Why:');
});

it('requests interview predictions once when they are missing and research has finished',async()=>{
 prep={status:'missing',suggestions:null};
 const posted={status:'ready',suggestions:suggestions([suggestion({round_number:1,field:'interview_questions',value:'What do you know about the team?'})])} as InterviewPrepView;
 mockApi({onPost:()=>{prep=posted;return posted;}});
 renderInterview();
 expect(await screen.findByText('What do you know about the team?')).toBeVisible();
 const posts=prepCalls().filter(call=>call[2]?.method==='POST');
 expect(posts).toHaveLength(1);
 expect(JSON.parse(String(posts[0][2]!.body))).toEqual({expected_version:7});
});

it('waits for running research to finish before requesting interview predictions',async()=>{
 prep={status:'missing',suggestions:null};
 progress={result_version:'v1',finished:false};
 research={...research,status:'running',finished:false};
 research.categories.interview_intelligence!.status='running';
 const posted={status:'ready',suggestions:suggestions([suggestion({round_number:2,field:'interview_questions',value:'How would you clean this dataset?'})])} as InterviewPrepView;
 mockApi({onPost:()=>posted});
 renderInterview();
 await screen.findByText(interviewResearch.findings[4].value);
 await waitFor(()=>expect(prepCalls()).toHaveLength(1));
 expect(prepCalls().some(call=>call[2]?.method==='POST')).toBe(false);
 research={...research,status:'completed',finished:true,categories:{...research.categories,interview_intelligence:{...research.categories.interview_intelligence!,status:'completed'}}};
 progress={result_version:'v2',finished:true};
 expect(await screen.findByText('How would you clean this dataset?',{},{timeout:4000})).toBeVisible();
 expect(prepCalls().filter(call=>call[2]?.method==='POST')).toHaveLength(1);
});

it('skips predictions quietly when the prediction request fails',async()=>{
 prep={status:'missing',suggestions:null};
 mockApi({prepFail:true});
 renderInterview();
 expect(await screen.findByRole('region',{name:'2. Technical interview'})).toBeVisible();
 await waitFor(()=>expect(prepCalls()).toHaveLength(1));
 expect(screen.queryByRole('alert')).toBeNull();
 expect(screen.queryByText('Likely questions')).toBeNull();
});
