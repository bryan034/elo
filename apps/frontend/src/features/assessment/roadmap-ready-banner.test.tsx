import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {RoadmapReadyBanner} from './roadmap-ready-banner';
import type {Comparison} from './comparison';
import {roadmapApi} from '@/lib/api/roadmap';

vi.mock('@/lib/api/roadmap',()=>({roadmapApi:vi.fn()}));

const evaluation=(id:string,phase='current')=>({phase,result:{id}}) as unknown as Comparison;
const roadmap=(planner:object={},workspace:object={})=>vi.mocked(roadmapApi).mockResolvedValue({planner,...workspace});
const banner=()=>screen.queryByRole('region',{name:'Your roadmap is ready to be generated'});
const view=(comparison:Comparison)=>render(<RoadmapReadyBanner token="synthetic-token" comparison={comparison}/>);

beforeEach(()=>{vi.resetAllMocks();localStorage.clear();roadmap();});
afterEach(cleanup);

it('links to the roadmap once the skills are evaluated',async()=>{
 view(evaluation('one'));
 expect(await screen.findByRole('link',{name:'Generate roadmap'})).toHaveAttribute('href','/roadmap');
 expect(banner()).toBeInTheDocument();
});

it.each(['loading','updating','blocked','error','empty'])('stays hidden while the evaluation is %s',phase=>{
 view(evaluation('one',phase));
 expect(banner()).not.toBeInTheDocument();
 expect(roadmapApi).not.toHaveBeenCalled();
});

it.each(['active','candidate','outline_active','outline_candidate','outline_generated'])('stays hidden when the roadmap has %s',async key=>{
 roadmap({[key]:true});
 view(evaluation('one'));
 await waitFor(()=>expect(roadmapApi).toHaveBeenCalled());
 await Promise.resolve();
 expect(banner()).not.toBeInTheDocument();
});

it.each(['pending','running'])('stays hidden when outline generation is %s',async status=>{
 roadmap({}, {operation:{kind:'outline_generate',status}});
 await act(async()=>{view(evaluation('one'));});
 expect(roadmapApi).toHaveBeenCalled();
 expect(banner()).not.toBeInTheDocument();
});

it.each(['queued','running'])('stays hidden when first-week generation is %s',async status=>{
 roadmap({first_week:{status}});
 await act(async()=>{view(evaluation('one'));});
 expect(roadmapApi).toHaveBeenCalled();
 expect(banner()).not.toBeInTheDocument();
});

it('stays hidden when the first-week task is running',async()=>{
 roadmap({}, {operation:{kind:'week_generate',status:'running'},tasks:[{id:'first_week',status:'running'}]});
 await act(async()=>{view(evaluation('one'));});
 expect(roadmapApi).toHaveBeenCalled();
 expect(banner()).not.toBeInTheDocument();
});

it('stays hidden while a failed first week is queued for retry',async()=>{
 roadmap({first_week:{status:'failed'}}, {operation:{kind:'week_generate',status:'pending'},tasks:[{id:'first_week',status:'pending'}]});
 await act(async()=>{view(evaluation('one'));});
 expect(roadmapApi).toHaveBeenCalled();
 expect(banner()).not.toBeInTheDocument();
});

it.each([
 ['failed outline generation',{kind:'outline_generate',status:'failed'}],
 ['a running adviser message',{kind:'message',status:'running'}],
])('still links to the roadmap after seeing %s',async (_description,operation)=>{
 roadmap({}, {operation});
 view(evaluation('one'));
 expect(await screen.findByRole('link',{name:'Generate roadmap'})).toBeVisible();
});

it('stays dismissed until there is a new evaluation',async()=>{
 const first=view(evaluation('one'));
 fireEvent.click(await screen.findByRole('button',{name:'Dismiss'}));
 expect(banner()).not.toBeInTheDocument();
 first.unmount();
 const again=view(evaluation('one'));
 expect(banner()).not.toBeInTheDocument();
 again.rerender(<RoadmapReadyBanner token="synthetic-token" comparison={evaluation('two')}/>);
 expect(await screen.findByRole('region',{name:'Your roadmap is ready to be generated'})).toBeInTheDocument();
});
