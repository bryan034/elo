import {fireEvent,render,screen,within} from '@testing-library/react';
import {describe,expect,it} from 'vitest';
import type {IntelligenceCategory,IntelligenceFinding,IntelligenceResult,OpportunityView,SavedGoal} from '@/lib/api/career';
import {FINDINGS_CLOSING,FindingsClosing,GoalFindings,hasResearchFindings} from './goal-findings';

let next=0;
function finding(field:string,value:string,extra:Partial<IntelligenceFinding>={}):IntelligenceFinding{
 return {finding_id:'f'+(next++).toString(16).padStart(16,'0'),field,value,confidence:'medium',evidence_type:'third_party',source_ids:['s1'],scope:'exact',conflict_group:null,last_verified_at:'2026-01-01T00:00:00Z',...extra};
}
function category(findings:IntelligenceFinding[],status:IntelligenceResult['status']='completed'):IntelligenceResult{
 return {status,findings,missing_fields:[],warnings:[],error_code:null,researched_at:null,expires_at:null,searches:1,model_calls:1,latency_ms:1,estimated_cost_usd:null};
}
function view(categories:Partial<Record<IntelligenceCategory,IntelligenceResult>>,status:OpportunityView['status']='completed'):OpportunityView{
 return {available:true,job_id:'job',career_target_id:'g1',research_id:'r1',status,finished:true,error_code:null,categories,
  sources:[{source_id:'s1',platform:'other',url:'https://www.example.test/report',title:'Report',published_date:null,reported_date:null,role_match:'unknown',reliability:'anecdotal',report_group:null}]};
}
const goal:SavedGoal={_id:'g1',version:1,target_type:'specific_job',role:'Data Science Intern',field:'Data science',company:'Synthetic Bank',location:'Singapore',seniority_level:null,job_url:null,
 responsibilities:['Analyse data','Build models','Write reports','Present findings','Clean datasets','Attend stand-ups'],
 skills:[
  {name:'SQL',category:'Technical',priority:'required',expectation:{depth:'Join and aggregate tables to answer questions.',examples:[],research_id:'r1',written_at:'2026-01-01T00:00:00Z'}},
  {name:'Communication',category:'Soft',priority:'required'},
  {name:'Tableau',category:'Technical',priority:'preferred'},
 ] as SavedGoal['skills'],
 interests:[],preferences:[],readiness:'ready',exploration_draft_id:null,exploration_draft_version:null};

const section=(name:string)=>screen.getByRole('button',{name:new RegExp(name)});
const body=(name:string)=>document.getElementById(section(name).getAttribute('aria-controls')!)!;

describe('GoalFindings',()=>{
 it('shows only sections backed by data, in order, with the first three expanded',()=>{
  render(<GoalFindings goal={goal} research={view({
   interview_intelligence:category([finding('recruitment_stages','Online test',{round_number:1,round_name:'Online test'}),finding('round_format','**60-minute** SQL test',{round_number:1}),finding('recruitment_stages','Panel interview',{round_number:2}),finding('difficulty','Reported as **average**')]),
   internship_insights:category([finding('compensation','**SGD 1k–2k** per month',{confidence:'low',scope:'general'})]),
   company_intelligence:category([finding('work_life_balance','**Hybrid** work')]),
   career_progression:category([],'completed'),
   conversion_outcomes:category([],'not_applicable'),
  })}/>);
  expect(screen.getByRole('heading',{level:2,name:'Data Science Intern'})).toBeVisible();
  const titles=screen.getAllByRole('heading',{level:3}).map(heading=>heading.textContent?.replace(/\d.*$/,''));
  expect(titles).toEqual(['What you’ll do','Skills required','Interview process','Company culture','Pay','General sentiment']);
  for(const name of ['What you’ll do','Skills required','Interview process'])expect(section(name)).toHaveAttribute('aria-expanded','true');
  for(const name of ['Company culture','Pay','General sentiment']){expect(section(name)).toHaveAttribute('aria-expanded','false');expect(body(name)).not.toBeVisible();}
 });

 it('limits duties to five, separates detailed skills and links to the skills page',()=>{
  render(<GoalFindings goal={goal} research={view({company_intelligence:category([finding('company_culture','Flat teams')])})}/>);
  const duties=within(body('What you’ll do')).getAllByRole('listitem');
  expect(duties).toHaveLength(5);
  expect(body('What you’ll do')).not.toHaveTextContent('Attend stand-ups');
  const skills=body('Skills required');
  expect(skills).toHaveTextContent('Join and aggregate tables');
  expect(within(skills).getByRole('list',{name:'Other required skills'})).toHaveTextContent('Communication');
  expect(skills).not.toHaveTextContent('Tableau');
  expect(within(skills).getByRole('link',{name:'View skills →'})).toHaveAttribute('href','/career-goal');
 });

 it('orders interview stages, drops confidence labels and keeps scope tags',()=>{
  render(<GoalFindings goal={goal} research={view({interview_intelligence:category([
   finding('recruitment_stages','Panel interview',{round_number:2,scope:'related_role'}),
   finding('recruitment_stages','Online test',{round_number:1,confidence:'low'}),
  ])})}/>);
  const stages=within(screen.getByRole('list',{name:'Interview stages'})).getAllByRole('listitem');
  expect(stages.map(stage=>stage.querySelector('strong')?.textContent)).toEqual(['Online test','Panel interview']);
  expect(stages[1]).toHaveTextContent('Related role');
  expect(screen.queryByText(/confidence/i)).toBeNull();
  expect(within(stages[0]).getByRole('link',{name:'example.test'})).toHaveAttribute('href','https://www.example.test/report');
  expect(within(body('Interview process')).getByRole('link',{name:'Interview preparation →'})).toHaveAttribute('href','/career-goal/interview');
 });

 it('prefers role-specific conversion findings and labels company-wide ones otherwise',()=>{
  const {unmount}=render(<GoalFindings goal={goal} research={view({conversion_outcomes:category([finding('historical_cohort','400 interns bank-wide',{scope:'related_role'}),finding('conversion_rate','**60%** of data interns converted')])})}/>);
  fireEvent.click(section('Intake & conversion'));
  expect(body('Intake & conversion')).toHaveTextContent('60% of data interns converted');
  expect(body('Intake & conversion')).not.toHaveTextContent('400 interns');
  unmount();
  render(<GoalFindings goal={goal} research={view({conversion_outcomes:category([finding('historical_cohort','400 interns bank-wide',{scope:'related_role'})])})}/>);
  expect(body('Intake & conversion')).toHaveTextContent('Company-wide');
  expect(body('Intake & conversion')).not.toHaveTextContent('Related role');
 });

 it('opens and closes side-by-side sections together',()=>{
  render(<GoalFindings goal={goal} research={view({
   company_intelligence:category([finding('company_culture','Flat teams')]),
   career_progression:category([finding('career_path','Analyst after graduation')]),
  })}/>);
  fireEvent.click(section('Company culture'));
  expect(section('Career progression')).toHaveAttribute('aria-expanded','true');
  fireEvent.click(section('Career progression'));
  expect(section('Company culture')).toHaveAttribute('aria-expanded','false');
 });

 it('detects displayable research and shows the closing message',()=>{
  expect(hasResearchFindings(view({company_intelligence:category([finding('company_culture','Flat')])}))).toBe(true);
  expect(hasResearchFindings(view({company_intelligence:category([finding('company_culture','Flat')])},'failed'))).toBe(false);
  expect(hasResearchFindings(view({company_intelligence:category([])}))).toBe(false);
  expect(hasResearchFindings(view({interview_intelligence:category([finding('preparation_topics','Practise SQL')])}))).toBe(false);
  render(<FindingsClosing/>);
  expect(screen.getByText(FINDINGS_CLOSING)).toBeVisible();
  expect(screen.getByRole('link',{name:'Open Career Goal →'})).toHaveAttribute('href','/career-goal');
 });
});
