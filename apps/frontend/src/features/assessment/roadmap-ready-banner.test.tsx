import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {RoadmapReadyBanner} from './roadmap-ready-banner';
import type {Comparison} from './comparison';
import {roadmapApi} from '@/lib/api/roadmap';

vi.mock('@/lib/api/roadmap',()=>({roadmapApi:vi.fn()}));

const evaluation=(id:string,phase='current')=>({phase,result:{id}}) as unknown as Comparison;
const roadmap=(planner:object={})=>vi.mocked(roadmapApi).mockResolvedValue({planner} as never);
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
