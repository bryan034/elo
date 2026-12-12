import {afterEach,expect,it,vi} from 'vitest';
import {roadmapApi,type TaskAnswer,type TaskCheckQuestions} from './roadmap';
afterEach(()=>vi.unstubAllGlobals());
it('returns quiz replies, which carry no workspace version',async()=>{
 const reply={task_id:'t1',questions:['A?','B?','C?'],allowance:{monthly_limit:3,used:1,resets_at:'2030-01-31T16:00:00Z'}};
 const fetch=vi.fn(async()=>new Response(JSON.stringify(reply),{status:200}));vi.stubGlobal('fetch',fetch);
 await expect(roadmapApi<TaskCheckQuestions>('/planner/tasks/check/questions','synthetic',{task_id:'t1',avoid:[]})).resolves.toEqual(reply);
 expect(fetch.mock.calls[0]).toEqual(['/api/v1/roadmaps/planner/tasks/check/questions',expect.objectContaining({method:'POST',body:JSON.stringify({task_id:'t1',avoid:[]})})]);
});
it('surfaces a quiz model failure with its code',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({detail:'The adviser could not produce a valid response.',code:'model_output'}),{status:502})));
 await expect(roadmapApi('/planner/tasks/check/grade','synthetic',{task_id:'t1',answers:[]})).rejects.toMatchObject({status:502,code:'model_output'});
});
it('accepts a task chat reply without a saved workspace',async()=>{
 const reply={task_id:'t1',reply:'Start by reading the routing guide.'};
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json(reply)));
 await expect(roadmapApi<TaskAnswer>('/planner/tasks/ask','synthetic',{task_id:'t1',messages:[{role:'user',content:'Where do I start?'}]})).resolves.toEqual(reply);
});
it('rejects a successful task chat response that has no reply',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({task_id:'t1'})));
 await expect(roadmapApi<TaskAnswer>('/planner/tasks/ask','synthetic',{task_id:'t1',messages:[{role:'user',content:'Where do I start?'}]})).rejects.toMatchObject({status:502,code:'invalid_response'});
});
