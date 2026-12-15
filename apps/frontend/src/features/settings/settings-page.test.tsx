import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SettingsPage, RoadmapSettingsPage } from './settings-page';
import { workspace } from '../../../tests/fixtures/roadmap-workspace';
const api=vi.hoisted(()=>vi.fn());
const startTour=vi.hoisted(()=>vi.fn());
vi.mock('@/features/tour/tour-provider',()=>({useTour:()=>({startTour})}));
vi.mock('@/features/profile/profile-provider',()=>({useProfile:()=>({token:'synthetic',account:profile.account})}));
const profile=vi.hoisted(()=>({account:null as null|{account_type:'free'|'premium'}}));
const billing=vi.hoisted(()=>vi.fn());
vi.mock('@/features/profile/plan-usage',()=>({PlanUsage:()=><p>Monthly usage</p>}));
vi.mock('@/lib/api/billing',async importOriginal=>({...await importOriginal<object>(),billingStatus:billing}));
vi.mock('@/lib/api/roadmap',()=>({roadmapApi:api}));
vi.mock('./analytics-setting',()=>({AnalyticsSetting:()=>null}));
beforeEach(()=>{api.mockReset();startTour.mockReset();billing.mockReset();profile.account=null;delete document.documentElement.dataset.theme;document.cookie='elo-theme=; Path=/; Max-Age=0';});
it('saves roadmap defaults with a workspace version and preserves dates and blocks',async()=>{
 const state=workspace({version:7});api.mockResolvedValue(state);render(<RoadmapSettingsPage/>);
 expect(await screen.findByLabelText('Break minutes per hour')).toHaveValue(10);
 expect(screen.getByLabelText('Week starts on')).toHaveValue('0');
 fireEvent.change(screen.getByLabelText('End my study week on'),{target:{value:'5'}});
 fireEvent.click(screen.getByRole('button',{name:'Save settings'}));
 await screen.findByRole('status');await waitFor(()=>expect(api.mock.calls[1][2]).toMatchObject({expected_version:7,config:{...state.planner.config,plan_day:5}}));
});
it('keeps unsaved settings when a concurrent save is rejected',async()=>{
 api.mockResolvedValueOnce(workspace()).mockRejectedValueOnce(new Error('Your roadmap changed. Reload settings.'));render(<RoadmapSettingsPage/>);
 fireEvent.change(await screen.findByLabelText('Break minutes per hour'),{target:{value:'15'}});fireEvent.click(screen.getByRole('button',{name:'Save settings'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('Your roadmap changed');expect(screen.getByLabelText('Break minutes per hour')).toHaveValue(15);
});
it('offers a light theme by default and switches to dark with a saved preference',()=>{
 render(<SettingsPage/>);
 expect(screen.getByRole('heading',{name:'Settings'})).toBeVisible();
 expect(screen.getByRole('radio',{name:/Light/})).toBeChecked();
 fireEvent.click(screen.getByRole('radio',{name:/Dark/}));
 expect(screen.getByRole('radio',{name:/Dark/})).toBeChecked();
 expect(document.documentElement.dataset.theme).toBe('dark');
 expect(document.cookie).toContain('elo-theme=dark');
 fireEvent.click(screen.getByRole('radio',{name:/Light/}));
 expect(document.documentElement.dataset.theme).toBe('light');
 expect(document.cookie).toContain('elo-theme=light');
});
it('shows the theme already applied to the page',()=>{
 document.documentElement.dataset.theme='dark';
 render(<SettingsPage/>);
 expect(screen.getByRole('radio',{name:/Dark/})).toBeChecked();
});
it('replays Pip’s tour from settings',()=>{
 render(<SettingsPage/>);
 expect(screen.getByRole('heading',{name:'Take Pip’s tour'})).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:'Give me a tour'}));
 expect(startTour).toHaveBeenCalledExactlyOnceWith('settings');
});
it('ends Settings with the legal links in new tabs',()=>{
 render(<SettingsPage/>);
 for(const [name,href] of [['Privacy Policy','/privacy'],['Terms of Service','/terms']]){
  const link=screen.getByRole('link',{name});
  expect(link).toHaveAttribute('href',href);
  expect(link).toHaveAttribute('target','_blank');
 }
 expect(screen.getByRole('link',{name:'Contact'})).toHaveAttribute('href','mailto:elosupportsg@gmail.com');
});
it('keeps roadmap settings hidden while that page is not enabled',()=>{
 render(<SettingsPage/>);
 expect(screen.queryByRole('link',{name:/Roadmap/})).toBeNull();
});
it('offers Free accounts an upgrade and their monthly usage',()=>{
 profile.account={account_type:'free'};render(<SettingsPage/>);
 expect(screen.getByText('Monthly usage')).toBeVisible();
 expect(screen.getByRole('button',{name:'Upgrade to Premium'})).toBeVisible();
 expect(billing).not.toHaveBeenCalled();
});
it.each([[false,'Next bill: $7.99 on 5 Jan 2030'],[true,'Premium ends 5 Jan 2030. No further charges.']])('shows Premium accounts their renewal, cancelled %s',async(cancelled,text)=>{
 profile.account={account_type:'premium'};
 billing.mockResolvedValue({subscription:{unit_amount:799,currency:'sgd',interval:'month',period_end:'2030-01-05T00:00:00Z',cancel_at_period_end:cancelled}});
 render(<SettingsPage/>);
 expect(await screen.findByText(text)).toBeVisible();
 expect(screen.getByRole('link',{name:'Manage billing'})).toHaveAttribute('href','/profile/billing');
 expect(screen.queryByText('Monthly usage')).toBeNull();
});
