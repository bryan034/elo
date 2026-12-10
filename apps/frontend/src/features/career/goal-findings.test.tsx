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
 it('shows only sections backed by data, in order, with interview and duties expanded',()=>{
  render(<GoalFindings goal={goal} research={view({
   interview_intelligence:category([finding('recruitment_stages','Online test',{round_number:1,round_name:'Online test'}),finding('round_format','**60-minute** SQL test',{round_number:1}),finding('recruitment_stages','Panel interview',{round_number:2}),finding('difficulty','Reported as **average**')]),
   internship_insights:category([finding('compensation','**SGD 1k–2k** per month',{confidence:'low',scope:'general'})]),
   company_intelligence:category([finding('work_life_balance','**Hybrid** work'),finding('company_culture','Flat teams')]),
   career_progression:category([],'completed'),
   conversion_outcomes:category([],'not_applicable'),
  })}/>);
  expect(screen.getByRole('heading',{level:2,name:'Data Science Intern'})).toBeVisible();
  const titles=screen.getAllByRole('heading',{level:3}).map(heading=>heading.textContent);
  expect(titles).toEqual(['What you’ll do','Interview process','Company culture','Pay','General sentiment']);
  for(const name of ['What you’ll do','Interview process'])expect(section(name)).toHaveAttribute('aria-expanded','true');
  for(const name of ['Company culture','Pay','General sentiment']){expect(section(name)).toHaveAttribute('aria-expanded','false');expect(body(name)).not.toBeVisible();}
 });

 it('hides work-life balance findings',()=>{
  render(<GoalFindings goal={goal} research={view({company_intelligence:category([finding('work_life_balance','**Hybrid** work'),finding('company_culture','Flat teams')])})}/>);
  expect(screen.queryByText(/Hybrid/)).toBeNull();
  expect(screen.queryByText(/Work-life/)).toBeNull();
  fireEvent.click(section('Company culture'));
  expect(body('Company culture')).toHaveTextContent('Flat teams');
 });

 it('summarises a section in three points spread across its topics',()=>{
  render(<GoalFindings goal={goal} research={view({company_intelligence:category([
   finding('company_culture','Culture one'),finding('company_culture','Culture two'),finding('company_culture','Culture three'),
   finding('team_culture','Team one'),finding('management','Manager one'),
  ])})}/>);
  expect(section('Company culture')).not.toHaveTextContent(/\d/);
  fireEvent.click(section('Company culture'));
  const points=within(body('Company culture')).getAllByRole('listitem');
  expect(points.map(point=>point.querySelector('.findings-text')?.textContent)).toEqual(['Culture one','Team one','Manager one']);
 });

 it('shows intern and full-time pay for internships and marks uncertain figures as estimates',()=>{
  render(<GoalFindings goal={{...goal,employment_type:'internship'}} research={view({
   internship_insights:category([finding('compensation','**SGD 1,500** per month',{confidence:'high'}),finding('benefits','Free lunch')]),
   career_progression:category([finding('conversion_salary','**SGD 5,000** per month',{scope:'general'}),finding('career_path','Analyst after graduation')]),
  })}/>);
  const tiles=document.querySelector('.findings-tiles')!;
  expect(tiles).toHaveTextContent('Intern pay / monthSGD 1,500');
  expect(tiles).toHaveTextContent('Full-time pay / monthSGD 5,000Estimate');
  fireEvent.click(section('Pay'));
  const pay=body('Pay');
  expect(pay).toHaveTextContent('Intern pay');
  expect(pay).toHaveTextContent('Full-time pay (estimate)');
  expect(pay).not.toHaveTextContent('Free lunch');
  expect(body('Career progression')).not.toHaveTextContent('SGD 5,000');
 });

 it('lists intern pay first and says when it was not found',()=>{
  render(<GoalFindings goal={{...goal,employment_type:'internship'}} research={view({
   career_progression:category([finding('conversion_salary','**SGD 5,000** per month')]),
  })}/>);
  fireEvent.click(section('Pay'));
  const rows=within(body('Pay')).getAllByRole('listitem');
  expect(rows[0]).toHaveTextContent('Intern payNo intern pay found.');
  expect(rows[1]).toHaveTextContent('Full-time pay');
  expect(document.querySelector('.findings-tiles')).not.toHaveTextContent('Intern pay');
 });

 it('shows only the full-time figure for full-time roles',()=>{
  render(<GoalFindings goal={{...goal,employment_type:'full_time'}} research={view({
   internship_insights:category([finding('compensation','**SGD 6,000** per month',{confidence:'high'})]),
   career_progression:category([finding('conversion_salary','**SGD 9,000** per month',{confidence:'high'})]),
  })}/>);
  const tiles=document.querySelector('.findings-tiles')!;
  expect(tiles).toHaveTextContent('Pay / monthSGD 6,000');
  expect(tiles).not.toHaveTextContent('Estimate');
  expect(screen.queryByText(/SGD 9,000/)).toBeNull();
 });

 it('limits duties to five and leaves skills to the Career Goal page',()=>{
  render(<GoalFindings goal={goal} research={view({company_intelligence:category([finding('company_culture','Flat teams')])})}/>);
  const duties=within(body('What you’ll do')).getAllByRole('listitem');
  expect(duties).toHaveLength(5);
  expect(body('What you’ll do')).not.toHaveTextContent('Attend stand-ups');
  expect(screen.queryByRole('button',{name:/Skills required/})).toBeNull();
  expect(screen.queryByRole('list',{name:'Required skills'})).toBeNull();
 });

 it('orders interview stages, drops confidence labels and keeps scope tags',()=>{
  render(<GoalFindings goal={goal} research={view({interview_intelligence:category([
   finding('recruitment_stages','Panel interview',{round_number:2,scope:'related_role'}),
   finding('recruitment_stages','Online test',{round_number:1,confidence:'low'}),
  ])})}/>);
  const stages=within(screen.getByRole('list',{name:'Interview stages'})).getAllByRole('listitem');
  expect(stages.map(stage=>stage.querySelector('.findings-stage-name')?.textContent)).toEqual(['Online test','Panel interview']);
  expect(stages[1]).toHaveTextContent('Related role');
  expect(screen.queryByText(/confidence/i)).toBeNull();
  expect(within(stages[0]).getByRole('link',{name:'Source 1'})).toHaveAttribute('href','#findings-source-1');
  expect(within(body('Interview process')).getByRole('link',{name:'Interview preparation →'})).toHaveAttribute('href','/career-goal/interview');
 });

 it('numbers each source once, lists them at the bottom and keeps the scope tag beside the text',()=>{
  const research=view({
   company_intelligence:category([finding('company_culture','Flat teams',{scope:'related_role'}),finding('team_culture','Small teams',{source_ids:['s1','s2']})]),
   career_progression:category([finding('career_path','Analyst after graduation',{source_ids:['s2']})]),
  });
  research.sources=[...research.sources!,{...research.sources![0],source_id:'s2',url:'https://careers.example.org/path',title:'Path'}];
  render(<GoalFindings goal={goal} research={research}/>);
  fireEvent.click(section('Company culture'));
  const [flat,small]=within(body('Company culture')).getAllByRole('listitem');
  expect(flat.querySelector('.findings-text')).toHaveTextContent('Flat teams');
  expect(within(flat).getByRole('link',{name:'Source 1'})).toHaveAttribute('href','#findings-source-1');
  expect(flat.querySelector('.findings-tag')).toHaveTextContent('Related role');
  expect(within(small).getAllByRole('link').map(link=>link.textContent)).toEqual(['1','2']);
  expect(within(body('Career progression')).getByRole('link',{name:'Source 2'})).toBeInTheDocument();
  expect(screen.queryByRole('link',{name:'example.test'})).toBeVisible();
  const list=within(screen.getByText('Sources').closest('details')!).getAllByRole('listitem');
  expect(list.map(item=>item.textContent)).toEqual(['example.test','careers.example.org']);
  expect(within(list[1]).getByRole('link')).toHaveAttribute('href','https://careers.example.org/path');
  expect(list[1]).toHaveAttribute('id','findings-source-2');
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
