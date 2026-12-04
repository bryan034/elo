import {fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {beforeEach,expect,it,vi} from 'vitest';
import {OpportunityIntelligence} from './opportunity-intelligence';
import {careerApi,type OpportunityView} from '@/lib/api/career';
import {roleGoal,roleResearch,roleResearchSources} from '../../../tests/fixtures/role-research';
import {interviewResearch,interviewResearchSources,interviewStory} from '../../../tests/fixtures/interview-research';
vi.mock('@/features/profile/profile-provider',()=>({useProfile:()=>({token:'synthetic-token'})}));
vi.mock('@/lib/api/career',()=>({careerApi:vi.fn()}));
vi.mock('./story-vine',()=>({StoryVine:()=><svg aria-hidden="true" data-testid="story-vine"/>}));

const base={status:'completed' as const,findings:[],missing_fields:[],warnings:[],error_code:null,researched_at:'2026-11-21T08:00:00Z',expires_at:null,searches:1,model_calls:1,latency_ms:100,estimated_cost_usd:null};
let research:OpportunityView;
const scrolled=vi.fn();
function mockApi(overrides:{fail?:boolean}={}){
 vi.mocked(careerApi).mockImplementation(async(path:string,_token,init)=>{
  if(path.endsWith('/progress'))return {result_version:'v1',finished:true} as never;
  if(path.includes('/v2/')||path.endsWith('/role-summary')||path.endsWith('/interview-prep'))throw new Error('No summary should be requested.');
  if(overrides.fail)throw new Error('unavailable');
  return research as never;
 });
}
beforeEach(()=>{
 vi.resetAllMocks();
 Element.prototype.scrollIntoView=scrolled;
 research={available:true,status:'completed',finished:true,job_id:'job',career_target_id:'goal',research_id:'research',error_code:null,
  sources:structuredClone([...interviewResearchSources,...roleResearchSources]),categories:{interview_intelligence:structuredClone(interviewResearch),...structuredClone(roleResearch)},interview_story:structuredClone(interviewStory)};
 mockApi();
});
const renderRole=()=>render(<OpportunityIntelligence section="role" goalId="goal" goal={roleGoal}/>);
const renderInterview=()=>render(<OpportunityIntelligence section="interview" goalId="goal"/>);
const panel=(name:string)=>screen.getByRole('region',{name});
const section=(name:string)=>within(panel(name));
const found=async(name:string)=>within(await screen.findByRole('region',{name}));
const beat=(scope:ReturnType<typeof within>,name:string)=>within(scope.getByRole('heading',{name}).parentElement!);

const chapterOf:Record<string,string>={projects:'Your day-to-day',mentorship:'The people around you',team_culture:'The people around you',management:'The people around you',company_culture:'The people around you',
 work_life_balance:'The pace',benefits:'The pace',compensation:'What it pays',conversion_salary:'What it pays',conversion_rate:'What comes next',historical_cohort:'What comes next',full_time_role:'What comes next',career_path:'What comes next',offer_acceptance:'What comes next'};

it('tells every role finding verbatim in its chapter without requesting a summary',async()=>{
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

it('keeps the saved eligibility and duties verbatim, numbering duties from 1',async()=>{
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

it('sets conflicting reports side by side and keeps bold terms, estimates and qualifiers inline',async()=>{
 renderRole();
 const people=within(await screen.findByRole('region',{name:'The people around you'}));
 expect(people.getAllByText('Conflicting reports')).toHaveLength(1);
 expect(people.getByText('One report').parentElement).toHaveTextContent(roleResearch.internship_insights!.findings[2].value);
 expect(people.getByText('Another report').parentElement).toHaveTextContent(roleResearch.internship_insights!.findings[3].value);
 expect(people.getByText('Estimated')).toBeVisible();
 expect(within(panel('The pace')).getByText('paid leave').tagName).toBe('STRONG');
});

it('shows a bolded figure as a large number above its full finding',async()=>{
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

it('hides missing role findings and names each absent topic without inventing values',async()=>{
 for(const key of ['career_progression','conversion_outcomes'] as const)research.categories[key]!.findings=[];
 research.categories.internship_insights!.findings=research.categories.internship_insights!.findings.filter(finding=>!['benefits','compensation'].includes(finding.field));
 renderRole();
 await screen.findByRole('region',{name:'The people around you'});
 expect(screen.queryByRole('region',{name:'What it pays'})).toBeNull();
 expect(screen.queryByRole('region',{name:'What comes next'})).toBeNull();
 const gaps=within(panel('Not found yet'));
 expect(gaps.getByText('Benefits')).toBeVisible();
 expect(gaps.getByText('Intern pay')).toBeVisible();
 expect(gaps.getByText('Conversion rate')).toBeVisible();
 expect(screen.queryByText('S$1,799/mo')).toBeNull();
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
 expect(alert).toHaveTextContent('Opportunity research could not be loaded');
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
 expect(vi.mocked(careerApi).mock.calls.some(call=>call[0].includes('/v2/')||call[0].endsWith('/interview-prep'))).toBe(false);
 expect(vi.mocked(careerApi).mock.calls.every(call=>call[2]?.method!=='POST')).toBe(true);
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
 expect(rounds.getAllByRole('link')[1]).toHaveTextContent('2Technical interviewVideo45 min');
 expect(rounds.getAllByRole('link')[0].querySelector('.story-round-tags')).toBeNull();
 expect(screen.queryByText(/Across all rounds/)).toBeNull();
});

it('numbers rounds, How it felt and Sources in chronological order on the pole and in the side list',async()=>{
 renderInterview();
 await screen.findByRole('region',{name:'1. HR call'});
 const titles=['HR call','Technical interview','Final interview','How it felt','Sources'];
 expect([...document.querySelectorAll('.story-section')].map(item=>item.querySelector('.story-node')!.textContent+item.querySelector('h3')!.textContent)).toEqual(titles.map((title,index)=>`${index+1}${title}`));
 expect(within(screen.getByRole('navigation',{name:'Sections'})).getAllByRole('link').map(link=>link.textContent)).toEqual(titles.map((title,index)=>`${index+1}${title}`));
 expect(screen.getByTestId('story-vine')).toHaveAttribute('aria-hidden','true');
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

it('shows related context, limited evidence, conflicts and estimates without rewriting findings',async()=>{
 const result=research.categories.interview_intelligence!;
 result.findings[4]={...result.findings[4],scope:'related_role',confidence:'low',conflict_group:'question-reports',evidence_type:'inferred'};
 renderInterview();
 const asks=beat(await found('2. Technical interview'),'What they ask');
 expect(asks.getByText('Related role · Limited evidence')).toBeVisible();
 expect(asks.getByText('Conflicting reports')).toBeVisible();
 expect(asks.getByText('Estimated')).toBeVisible();
 expect(asks.getByText(interviewResearch.findings[4].value)).toBeVisible();
});

it('shows empty interview topics as gaps and preserves available partial research',async()=>{
 const result=research.categories.interview_intelligence!;
 result.status='partial';result.error_code='unavailable';result.findings=result.findings.filter(finding=>finding.field==='interview_questions');
 research.interview_story={rounds:[{number:2,title:'Technical interview',summary:null,happens:[],asks:[result.findings[0].finding_id],prepare:[]}],general:{happens:[],asks:[],prepare:[]},experience:[]};
 renderInterview();
 expect(await screen.findByText(interviewResearch.findings[4].value)).toBeVisible();
 expect(screen.queryByRole('region',{name:/How it felt/})).toBeNull();
 expect(screen.getByRole('region',{name:'2. Sources'})).toBeVisible();
 expect(within(screen.getByText('Not found yet').parentElement!).getByText('How to prepare')).toBeVisible();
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
