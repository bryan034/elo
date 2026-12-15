import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AnalyticsSetting } from './analytics-setting';
const read=vi.hoisted(()=>vi.fn());
const save=vi.hoisted(()=>vi.fn());
vi.mock('@/features/profile/profile-provider',()=>({useProfile:()=>({token:'synthetic'})}));
vi.mock('@/lib/api/privacy',()=>({privacySettings:read,savePrivacySettings:save}));
beforeEach(()=>{read.mockReset();save.mockReset();});
it.each([true,false])('shows the saved analytics default %s',async enabled=>{
 read.mockResolvedValue({analytics_enabled:enabled,analytics_chosen:false});render(<AnalyticsSetting/>);
 const box=await screen.findByRole('checkbox',{name:'Share usage analytics'});
 if(enabled) expect(box).toBeChecked(); else expect(box).not.toBeChecked();
});
it('saves a new choice and keeps the old one when saving fails',async()=>{
 read.mockResolvedValue({analytics_enabled:true,analytics_chosen:false});
 save.mockResolvedValueOnce({analytics_enabled:false,analytics_chosen:true}).mockRejectedValueOnce(new Error('Part of elo isn’t responding right now.'));
 render(<AnalyticsSetting/>);
 const box=await screen.findByRole('checkbox',{name:'Share usage analytics'});
 fireEvent.click(box);
 await waitFor(()=>expect(box).not.toBeChecked());
 expect(save).toHaveBeenCalledWith('synthetic',false);
 fireEvent.click(box);
 expect(await screen.findByRole('alert')).toHaveTextContent('responding');
 expect(box).not.toBeChecked();
});
