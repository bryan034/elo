import {afterEach,expect,it,vi} from 'vitest';
import {careerApi,importCareer} from './career';
import {cvApi} from './cv';
import {roadmapApi} from './roadmap';
import {PREMIUM_REQUIRED_EVENT,allowanceUsed} from './premium';
import {errorText} from '@/lib/errors';
afterEach(()=>vi.unstubAllGlobals());
function respond(value:unknown,status:number){vi.stubGlobal('fetch',vi.fn().mockImplementation(async()=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}})));}
function listen(){const heard=vi.fn();window.addEventListener(PREMIUM_REQUIRED_EVENT,heard);return {heard,stop:()=>window.removeEventListener(PREMIUM_REQUIRED_EVENT,heard)};}
const premium={detail:'This is part of elo Premium.',code:'premium_required'};
const calls:[string,()=>Promise<unknown>][]=[
 ['career',()=>careerApi('/explorations','token',{method:'POST',body:'{}'})],
 ['career',()=>importCareer('url',JSON.stringify({url:'https://example.test/job'}),'token',new AbortController().signal)],
 ['cv',()=>cvApi.upload(new FormData(),'token',new AbortController().signal)],
 ['roadmap',()=>roadmapApi('/planner/weeks/generate','token',{week_start:'2030-01-21'})],
 ['roadmap_outline',()=>roadmapApi('/planner/outlines/generate','token',{auto_accept:true})],
];
it.each(calls)('announces a %s premium limit and still rejects with its status and code',async(feature,call)=>{
 respond(premium,402);const {heard,stop}=listen();
 const failure=await call().catch(error=>error);
 expect(failure).toMatchObject({status:402,code:'premium_required'});
 expect(errorText(failure,'Generic failure')).toBe('');
 expect(heard).toHaveBeenCalledTimes(1);expect(heard.mock.calls[0][0].detail).toEqual({feature});stop();
});
it.each(calls)('does not announce premium for other %s failures',async(_feature,call)=>{
 const {heard,stop}=listen();
 respond({detail:'Payment details are not used here.'},402);await call().catch(()=>null);
 respond({detail:'Conflict',code:'premium_required'},409);await call().catch(()=>null);
 expect(heard).not.toHaveBeenCalled();stop();
});
const allowances:[string,string,()=>Promise<unknown>][]=[
 ['career','career_monthly_allowance',()=>careerApi('/workspace/jd','token',{method:'POST',body:'{}'})],
 ['career','career_monthly_allowance',()=>importCareer('url',JSON.stringify({url:'https://example.test/job'}),'token',new AbortController().signal)],
 ['cv','cv_monthly_allowance',()=>cvApi.upload(new FormData(),'token',new AbortController().signal)],
 ['roadmap','roadmap_monthly_allowance',()=>roadmapApi('/planner/tasks/replan','token',{task_id:'t1'})],
];
it.each(allowances)('announces a used %s monthly allowance and still rejects with its status and code',async(feature,code,call)=>{
 respond({detail:'Try again next month.',code},429);const {heard,stop}=listen();
 const failure=await call().catch(error=>error);
 expect(failure).toMatchObject({status:429,code});
 expect(heard).toHaveBeenCalledTimes(1);expect(heard.mock.calls[0][0].detail).toEqual({feature});stop();
});
it.each(allowances)('does not announce premium for other %s rate limits',async(_feature,_code,call)=>{
 const {heard,stop}=listen();
 respond({detail:'Slow down.',code:'rate_limited'},429);await call().catch(()=>null);
 expect(heard).not.toHaveBeenCalled();stop();
});
it('leaves a used week allowance on next-week planning to the planning check-in',async()=>{
 respond({detail:'Try again next month.',code:'roadmap_monthly_allowance'},429);const {heard,stop}=listen();
 const failure=await roadmapApi('/planner/weeks/generate','token',{week_start:'2030-01-21'}).catch(error=>error);
 expect(failure).toMatchObject({status:429,code:'roadmap_monthly_allowance'});
 expect(heard).not.toHaveBeenCalled();stop();
});
it('treats an allowance as used once it reaches the monthly limit',()=>{
 expect(allowanceUsed({monthly_limit:1,used:1,resets_at:'2030-02-01T00:00:00+08:00'})).toBe(true);
 expect(allowanceUsed({monthly_limit:1,used:0,resets_at:'2030-02-01T00:00:00+08:00'})).toBe(false);
 expect(allowanceUsed(null)).toBe(false);
});
