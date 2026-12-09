vi.mock('@/lib/api/assessment', async original => ({...await original<typeof import('@/lib/api/assessment')>(), assessmentApi: vi.fn(async (path: string) => path === '/context' ? {ready:false,model_available:true,issues:[]} : {version:0,stale:false,result:null,operation:null,ready:false,issues:[]})}));
import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {ResumePreview} from './resume-preview';
import {cvApi} from '@/lib/api/cv';
import {PREMIUM_REQUIRED_EVENT} from '@/lib/api/premium';
import {billingRedirect} from '@/lib/api/billing';
import {emptySkillList,policy,savedCv,emptyDeclarations,clarificationState} from '../../../tests/fixtures/cv';
import careerWorkspace from '../../../tests/fixtures/career-workspace.json';
import type {CvDetail,SkillsProfile} from './types';

const session=vi.hoisted(()=>({account:{id:'synthetic-owner'} as {id:string;account_type?:'free'|'premium'}}));
vi.mock('@/features/profile/profile-provider',()=>({useProfile:()=>({token:'synthetic-token',account:session.account})}));
vi.mock('@/lib/api/cv',async original=>{const actual=await original<typeof import('@/lib/api/cv')>();return {...actual,cvApi:Object.fromEntries(Object.keys(actual.cvApi).map(key=>[key,vi.fn()]))};});
vi.mock('@/lib/api/billing',()=>({billingRedirect:vi.fn()}));

const empty:SkillsProfile={version:0,status:'empty',saved_at:null,areas:{},entries:[]};
const reviewed=(id:string,file_name:string,changes:Partial<CvDetail>={}):CvDetail=>({...savedCv(id),file_name,profile_reviewed_effective_version:1,...changes});
const active=reviewed('active','Active.pdf',{created_at:'2026-11-01T00:00:00Z'});
const other=reviewed('other','Other.pdf',{created_at:'2026-10-01T00:00:00Z',items:[
 {...savedCv('other').items[0],id:'pipeline',kind:'experience',title:'Data pipeline intern',description:'Moved weekly reports to SQL.',start_date:'2025-05',end_date:'2025-08',skill_ids:['sql']},
],skills:[{...savedCv('other').skills[0],skill_id:'sql',name:'SQL',item_ids:['pipeline']}]});
const resetsNextJanuary='2026-12-31T16:00:00Z';

beforeEach(()=>{
 window.history.replaceState(null,'','/cv');vi.clearAllMocks();session.account={id:'synthetic-owner'};
 vi.mocked(cvApi.skills).mockImplementation(async (_token,_signal,id)=>({...emptySkillList,cv_id:id??null,cv_version:id?1:null}));
 vi.mocked(cvApi.policy).mockResolvedValue(policy);
 vi.mocked(cvApi.list).mockResolvedValue({cvs:[],selection:{cv_id:null,version:0}});
 vi.mocked(cvApi.declarations).mockResolvedValue(emptyDeclarations);
 vi.mocked(cvApi.skillsProfile).mockResolvedValue(empty);
 vi.mocked(cvApi.get).mockImplementation(async id=>id===other.id?other:id===active.id?active:savedCv(id));
 vi.mocked(cvApi.questions).mockResolvedValue(clarificationState(savedCv()));
 vi.mocked(cvApi.select).mockImplementation(async body=>({cv_id:body.cv_id,version:body.expected_version+1}));
});
afterEach(()=>vi.unstubAllGlobals());

it('previews a non-active CV in the CV panel and evidence while analysis keeps the active CV until it is made active',async()=>{
 let selection={cv_id:active.id,version:1};
 vi.mocked(cvApi.list).mockImplementation(async()=>({cvs:[active,other],selection}));
 vi.mocked(cvApi.select).mockImplementation(async body=>{selection={cv_id:body.cv_id,version:body.expected_version+1};return selection;});
 render(<ResumePreview/>);
 const panel=await screen.findByRole('region',{name:'Your CV'});
 const evidence=screen.getByRole('region',{name:'Experience behind your skills'});
 await waitFor(()=>expect(within(evidence).getByText('Team dashboard')).toBeVisible());
 expect(within(panel).queryByText(/previewing this CV/)).toBeNull();
 fireEvent.click(within(panel).getByRole('button',{name:/Switch CV/}));
 fireEvent.click(within(panel).getByRole('menuitemradio',{name:/Other\.pdf/}));
 expect(await within(evidence).findByText('Data pipeline intern')).toBeVisible();
 expect(within(evidence).queryByText('Team dashboard')).toBeNull();
 expect(within(panel).getByRole('button',{name:/Switch CV/})).toHaveTextContent('Other.pdfReviewed');
 expect(within(panel).getByText(/You’re previewing this CV\. Pip keeps using your active CV/)).toBeVisible();
 expect(screen.getByLabelText('Selected CV')).toHaveTextContent('Active.pdf');
 expect(cvApi.skills).not.toHaveBeenCalledWith('synthetic-token',expect.any(AbortSignal),other.id);
 expect(cvApi.select).not.toHaveBeenCalled();
 fireEvent.click(within(panel).getByRole('button',{name:'Make active'}));
 await waitFor(()=>expect(cvApi.select).toHaveBeenCalledWith(expect.objectContaining({cv_id:other.id}),'synthetic-token',expect.any(AbortSignal)));
 await waitFor(()=>expect(within(screen.getByRole('region',{name:'Your CV'})).getByRole('button',{name:/Switch CV/})).toHaveTextContent('Other.pdfActive'));
 expect(within(screen.getByRole('region',{name:'Your CV'})).queryByText(/previewing this CV/)).toBeNull();
});

it('summarises what Pip read: counts, goal coverage, categories, strongest evidence and missing goal skills',async()=>{
 const cv=reviewed('read','Read.pdf',{items:[{...other.items[0],id:'role'}],skills:[
  {...other.skills[0],skill_id:'sql',name:'SQL',item_ids:['role'],skill_level:{level:7,status:'rated',rationale:'',source:'cv',evidence:[]}},
  {...other.skills[0],skill_id:'excel',name:'Excel',item_ids:['role'],skill_level:{level:5,status:'rated',rationale:'',source:'cv',evidence:[]}},
 ],skill_groups:{SQL:'Data & analytics',Excel:'Data & analytics'}});
 vi.mocked(cvApi.list).mockResolvedValue({cvs:[cv],selection:{cv_id:cv.id,version:1}});vi.mocked(cvApi.get).mockResolvedValue(cv);
 vi.mocked(cvApi.skills).mockImplementation(async (_token,_signal,id)=>({...emptySkillList,cv_id:id??null,cv_version:1,skills:[{key:'sql',name:'SQL',basis:'level',sources:[]}]}));
 const sql=careerWorkspace.current.goal.skills[0];
 const goal={...careerWorkspace.current,goal:{...careerWorkspace.current.goal,skills:[sql,{...sql,canonical_skill_id:null,skill_id:'ab',name:'A/B testing'},{...sql,canonical_skill_id:null,skill_id:'politics',name:'Politics',priority:'conflicting'}]}};
 const fetchGoal=vi.spyOn(globalThis,'fetch').mockImplementation(async()=>Response.json({...careerWorkspace,phase:'ready',current:goal}));
 try{
  render(<ResumePreview/>);
  const panel=await screen.findByRole('region',{name:'Your CV'});
  expect(screen.queryByRole('button',{name:/Switch CV/})).toBeNull();
  await waitFor(()=>expect(within(panel).getByText('goal skills covered')).toBeVisible());
  expect(within(panel).getByText('1/2')).toBeVisible();
  expect(within(panel).getByText('experience').nextSibling).toHaveTextContent('1');
  expect(within(panel).getByText('skills found').nextSibling).toHaveTextContent('2');
  expect(within(panel).getByText(/^Mostly/).closest('li')).toHaveTextContent('Mostly data & analytics skills.');
  expect(within(panel).getByText(/^Strongest evidence/).closest('li')).toHaveTextContent('Strongest evidence: SQL and Excel from Data pipeline intern.');
  expect(within(panel).getByText(/^Not found in your CV/).closest('li')).toHaveTextContent('Not found in your CV: A/B testing.');
  const evidence=screen.getByRole('region',{name:'Experience behind your skills'});
  const tags=within(evidence).getByRole('list',{name:'Skills used'});
  expect(within(tags).getByText('SQL')).toHaveClass('is-goal');
  expect(within(tags).getByText('Excel')).not.toHaveClass('is-goal');
 }finally{fetchGoal.mockRestore();}
});

it('filters the flat evidence list by kind and hides empty filters',async()=>{
 const cv=reviewed('mixed','Mixed.pdf',{items:[
  {...other.items[0],id:'job',kind:'experience',title:'Analyst intern'},
  {...other.items[0],id:'thesis',kind:'project',title:'Price tracker',start_date:null,end_date:null},
  {...other.items[0],id:'removed',kind:'project',title:'Removed project',removed:true},
 ],clarifications:[{id:'q',item_id:'thesis',kind:'project',question:'What did you build?',uncertainty_key:'scope',status:'answered',answer:'A scraper.',career_target_id:null,career_target_version:null,interpretation_status:'failed'}]});
 vi.mocked(cvApi.list).mockResolvedValue({cvs:[cv],selection:{cv_id:cv.id,version:1}});vi.mocked(cvApi.get).mockResolvedValue(cv);
 vi.mocked(cvApi.skillsProfile).mockResolvedValue({...empty,version:2,status:'saved',saved_at:'2026-11-02T00:00:00Z',entries:[{id:'degree',kind:'education',title:'BSc Analytics',fields:{subject:{status:'answered',value:'Statistics modules',evidence:[]}},skills:[]}]});
 render(<ResumePreview/>);
 const evidence=await screen.findByRole('region',{name:'Experience behind your skills'});
 const filters=within(evidence).getByRole('group',{name:'Filter experience'});
 expect(within(filters).getAllByRole('button').map(button=>button.textContent)).toEqual(['All 3','Work and internships 1','Projects 1','Education 1']);
 expect(within(filters).getByRole('button',{name:'Work and internships 1'})).toHaveAttribute('aria-pressed','true');
 const rows=()=>within(evidence).getAllByRole('heading',{level:3}).map(heading=>heading.textContent);
 expect(rows()).toEqual(['Analyst intern']);
 expect(within(evidence).getByText('May – Aug 2025 · 4 months')).toBeVisible();
 fireEvent.click(within(filters).getByRole('button',{name:'All 3'}));
 expect(rows()).toEqual(['Analyst intern','Price tracker','BSc Analytics']);
 expect(within(evidence).getByText('An answer could not be summarised into skills yet. Retry it from Refine CV.')).toBeVisible();
 expect(within(evidence).queryByRole('link')).toBeNull();
 expect(evidence.querySelector('details,summary')).toBeNull();
 fireEvent.click(within(filters).getByRole('button',{name:'Projects 1'}));
 expect(rows()).toEqual(['Price tracker']);
 fireEvent.click(within(filters).getByRole('button',{name:'Education 1'}));
 expect(rows()).toEqual(['BSc Analytics']);
 expect(within(evidence).getByText('Statistics modules')).toBeVisible();
});

it('shows the free monthly upload allowance with its meter and reset month',async()=>{
 vi.mocked(cvApi.policy).mockResolvedValue({...policy,upload_allowance:{monthly_limit:1,used:0,resets_at:resetsNextJanuary}});
 render(<ResumePreview/>);
 const input=await screen.findByLabelText('CV document');
 expect(input).toBeEnabled();
 expect(screen.getByText('Free plan: 1 CV upload per month.')).toBeVisible();
 expect(screen.getByText(/0 of 1 used · resets 1 Jan\. Deleting a CV doesn’t restore it\./)).toBeVisible();
 expect(document.querySelector('.cv-quota-meter>i')).toHaveStyle({width:'0%'});
 expect(screen.getByText('Drag a PDF or DOCX here')).toBeVisible();
});

it('shows the Premium dialog instead of uploading once this month’s free upload is used',async()=>{
 vi.mocked(cvApi.policy).mockResolvedValue({...policy,upload_allowance:{monthly_limit:1,used:1,resets_at:resetsNextJanuary}});
 const shown=vi.fn();window.addEventListener(PREMIUM_REQUIRED_EVENT,shown);
 render(<ResumePreview/>);
 const choose=await screen.findByRole('button',{name:'Choose CV file'});
 expect(screen.queryByLabelText('CV document')).toBeNull();
 fireEvent.click(choose);
 expect((shown.mock.calls[0][0] as CustomEvent).detail).toEqual({feature:'cv'});
 expect(screen.getByText('Next upload available 1 Jan')).toBeVisible();
 expect(screen.getByText('You’ve used this month’s free upload')).toBeVisible();
 expect(screen.getByText(/1 of 1 used · resets 1 Jan\./)).toBeVisible();
 expect(document.querySelector('.cv-quota-meter>i')).toHaveStyle({width:'100%'});
 expect(screen.queryByRole('button',{name:'Analyse CV'})).toBeNull();
 fireEvent.drop(screen.getByText('Next upload available 1 Jan').parentElement!,{dataTransfer:{files:[new File(['synthetic'],'cv.pdf')]}});
 expect(screen.queryByText('cv.pdf')).toBeNull();
 expect(shown).toHaveBeenCalledTimes(2);
 window.removeEventListener(PREMIUM_REQUIRED_EVENT,shown);
 expect(cvApi.upload).not.toHaveBeenCalled();
});

it('shows the free upload rule without a counter when the allowance is missing',async()=>{
 render(<ResumePreview/>);
 expect(await screen.findByText('Free plan: 1 CV upload per month.')).toBeVisible();
 expect(screen.queryByText(/ used · resets/)).toBeNull();
 expect(document.querySelector('.cv-quota-meter')).toBeNull();
 expect(screen.getByLabelText('CV document')).toBeEnabled();
});

it('hides the free quota note for Premium accounts',async()=>{
 session.account={id:'synthetic-owner',account_type:'premium'};
 vi.mocked(cvApi.policy).mockResolvedValue({...policy,upload_allowance:null});
 render(<ResumePreview/>);
 expect(await screen.findByText('You can save up to 3 CVs (0 saved).')).toBeVisible();
 expect(screen.queryByText(/Free plan/)).toBeNull();
 expect(screen.queryByRole('button',{name:'Upgrade to Premium'})).toBeNull();
});

it('starts Stripe checkout from Upgrade to Premium with a busy state',async()=>{
 const assign=vi.fn();vi.stubGlobal('location',{...window.location,assign});
 let open!:(url:string)=>void;
 vi.mocked(billingRedirect).mockImplementationOnce(()=>new Promise(resolve=>{open=resolve;}));
 render(<ResumePreview/>);
 fireEvent.click(await screen.findByRole('button',{name:'Upgrade to Premium'}));
 expect(billingRedirect).toHaveBeenCalledWith('checkout','synthetic-token',expect.any(AbortSignal));
 expect(screen.getByRole('button',{name:'Opening checkout…'})).toBeDisabled();
 await act(async()=>open('https://checkout.stripe.com/c/synthetic'));
 expect(assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/synthetic');
});

it('shows an inline error when checkout cannot start',async()=>{
 vi.mocked(billingRedirect).mockRejectedValueOnce(new Error('The Stripe link could not be opened. Try again.'));
 render(<ResumePreview/>);
 fireEvent.click(await screen.findByRole('button',{name:'Upgrade to Premium'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('The Stripe link could not be opened. Try again.');
 expect(screen.getByRole('button',{name:'Upgrade to Premium'})).toBeEnabled();
});
