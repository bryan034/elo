import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AnalyticsSetting } from './analytics-setting';
const read=vi.hoisted(()=>vi.fn());
const save=vi.hoisted(()=>vi.fn());
vi.mock('@/features/profile/profile-provider',()=>({useProfile:()=>({token:'synthetic'})}));
vi.mock('@/lib/api/privacy',()=>({privacySettings:read,savePrivacySettings:save}));
beforeEach(()=>{read.mockReset();save.mockReset();});
const saved=(analytics_enabled:boolean,marketing_emails:boolean)=>({analytics_enabled,analytics_chosen:true,marketing_emails});
it.each([true,false])('shows the saved choices %s',async enabled=>{
 read.mockResolvedValue(saved(enabled,!enabled));render(<AnalyticsSetting/>);
 const analytics=await screen.findByRole('switch',{name:'Share usage analytics'});
 const marketing=screen.getByRole('switch',{name:'Email me elo news and offers'});
 expect(screen.getByRole('heading',{name:'Privacy and email'})).toBeInTheDocument();
 expect(analytics).toHaveAccessibleDescription('Pages you view, what you click and time on each page, kept on elo’s own server in Singapore. No cookies. Never used for ads.');
 expect(marketing).toHaveAccessibleDescription('Account and sign-in emails always send.');
 expect((analytics as HTMLInputElement).checked).toBe(enabled);
 expect((marketing as HTMLInputElement).checked).toBe(!enabled);
});
it('saves only the switch that changed',async()=>{
 read.mockResolvedValue(saved(true,false));
 save.mockResolvedValueOnce(saved(true,true)).mockResolvedValueOnce(saved(false,true));
 render(<AnalyticsSetting/>);
 const marketing=await screen.findByRole('switch',{name:'Email me elo news and offers'});
 fireEvent.click(marketing);
 await waitFor(()=>expect(marketing).toBeChecked());
 expect(save).toHaveBeenLastCalledWith('synthetic',{marketing_emails:true});
 const analytics=screen.getByRole('switch',{name:'Share usage analytics'});
 fireEvent.click(analytics);
 await waitFor(()=>expect(analytics).not.toBeChecked());
 expect(save).toHaveBeenLastCalledWith('synthetic',{analytics_enabled:false});
});
it('keeps the old choice when saving fails',async()=>{
 read.mockResolvedValue(saved(true,false));
 save.mockRejectedValue(new Error('Part of elo isn’t responding right now.'));
 render(<AnalyticsSetting/>);
 const box=await screen.findByRole('switch',{name:'Share usage analytics'});
 fireEvent.click(box);
 expect(await screen.findByRole('alert')).toHaveTextContent('responding');
 expect(box).toBeChecked();
});
it('reports a failed load without showing switches',async()=>{
 read.mockRejectedValue(new Error('Synthetic outage'));
 render(<AnalyticsSetting/>);
 expect(await screen.findByRole('alert')).toHaveTextContent('Synthetic outage');
 expect(screen.queryByRole('switch')).not.toBeInTheDocument();
});
