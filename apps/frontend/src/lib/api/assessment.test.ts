import {afterEach,expect,it,vi} from 'vitest';
import {skillChat,skillChatHistory} from './assessment';
const serve=(body:unknown,status=200)=>vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify(body),{status})));
afterEach(()=>vi.unstubAllGlobals());
it('keeps the service reason when a request fails',async()=>{
 serve({detail:'Model usage could not be reserved. Retry when the service is available.',code:'model_budget_unavailable'},503);
 await expect(skillChat('token',{name:'SQL',canonical_skill_id:null,message:'I have used this before'}))
  .rejects.toMatchObject({message:'Model usage could not be reserved. Retry when the service is available.',code:'model_budget_unavailable',status:503});
 serve({},500);
 await expect(skillChat('token',{name:'SQL',canonical_skill_id:null,message:'Why?'})).rejects.toThrow('We couldn’t compare your skills this time. Try again.');
});
it('reads one skill\'s saved conversation by its name and registry identity',async()=>{
 serve({turns:[]});
 await skillChatHistory('token',{name:'SQL & NoSQL',canonical_skill_id:'database.sql'});
 await skillChatHistory('token',{name:'Excel',canonical_skill_id:null});
 const [[first,init],[second]]=vi.mocked(fetch).mock.calls;
 expect(first).toBe('/api/v1/assessments/skills/chat?name=SQL+%26+NoSQL&canonical_skill_id=database.sql');
 expect(second).toBe('/api/v1/assessments/skills/chat?name=Excel');expect(init?.method).toBe('GET');
});
