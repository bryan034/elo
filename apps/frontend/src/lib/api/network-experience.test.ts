import { afterEach, expect, it, vi } from 'vitest';
import { loadNetworkExperience } from './network-experience';

afterEach(() => vi.unstubAllGlobals());

const experience = { role: 'Analyst', company: 'Example', dates: '2020 – 2022', description: 'Prepared reports.' };
function respond(value: unknown) {
 vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(value)));
}

it('loads the signed-in owner’s experience suggestions without a CV identifier', async () => {
 respond({experiences:[experience]});
 expect(await loadNetworkExperience('marker')).toEqual({experiences:[experience]});
 expect(fetch).toHaveBeenCalledWith('/api/v1/cv/network-experience', expect.objectContaining({
  cache:'no-store', headers:{'x-elo-browser':'1','x-elo-session':'marker'},
 }));
 respond({experiences:[]});
 expect(await loadNetworkExperience('marker')).toEqual({experiences:[]});
});

it('rejects malformed or oversized experience suggestions', async () => {
 for (const patch of [{email:'private@example.test'}, {role:''}, {role:'x'.repeat(121)}, {company:null}, {dates:'x'.repeat(81)}, {description:'x'.repeat(1001)}]) {
  respond({experiences:[{...experience,...patch}]});
  await expect(loadNetworkExperience('marker')).rejects.toThrow();
 }
});
