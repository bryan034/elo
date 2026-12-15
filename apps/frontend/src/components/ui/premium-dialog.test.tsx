import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {PremiumDialog} from './premium-dialog';
import {openPremium} from '@/lib/api/premium';
const profile=vi.hoisted(()=>({account:null as null|{account_type:string},token:'session-token' as string|undefined}));
vi.mock('@/features/profile/profile-provider',()=>({useProfile:()=>profile}));
const billing={enabled:true,can_manage:false,account_type:'free',subscription_state:'none',week_tokens:0,premium_acc_access:null,subscription:null,week_price:{unit_amount:249,currency:'sgd'}};
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();profile.token='session-token';});

it('compares Free with Premium, highlights the blocked feature and returns focus when closed',()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
 render(<><button>Upload CV</button><PremiumDialog/></>);
 expect(screen.queryByRole('dialog')).toBeNull();
 const trigger=screen.getByRole('button',{name:'Upload CV'});trigger.focus();
 act(()=>openPremium('cv'));
 const dialog=screen.getByRole('dialog',{name:'Plan your career without the waiting.'});
 expect(dialog).toHaveAttribute('aria-modal','true');
 expect(dialog).toHaveTextContent('Re-uploading a CV is Premium');
 const free=within(screen.getByRole('region',{name:'Free'}));
 const premium=within(screen.getByRole('region',{name:'Premium'}));
 expect(free.getByText('1 CV upload a month').closest('li')).toHaveClass('hit');
 expect(premium.getByText('3 CVs, re-upload anytime').closest('li')).toHaveClass('hit');
 expect(premium.getByText('Switch goals anytime').closest('li')).not.toHaveClass('hit');
 expect(premium.getByText('Plus everything in Free')).toBeVisible();
 const close=screen.getByRole('button',{name:'Close'});
 const later=screen.getByRole('button',{name:'Not now'});
 const upgrade=screen.getByRole('button',{name:'Upgrade to Premium'});
 expect(close).toHaveFocus();
 fireEvent.keyDown(dialog,{key:'Tab'});expect(later).toHaveFocus();
 fireEvent.keyDown(dialog,{key:'Tab'});expect(upgrade).toHaveFocus();
 fireEvent.keyDown(dialog,{key:'Tab'});expect(close).toHaveFocus();
 fireEvent.keyDown(dialog,{key:'Tab',shiftKey:true});expect(upgrade).toHaveFocus();
 fireEvent.click(later);
 expect(screen.queryByRole('dialog')).toBeNull();expect(trigger).toHaveFocus();
 act(()=>openPremium('roadmap_outline'));
 expect(screen.getByText('Generating another roadmap is Premium')).toBeVisible();
 fireEvent.keyDown(screen.getByRole('dialog'),{key:'Escape'});
 expect(screen.queryByRole('dialog')).toBeNull();
 act(()=>window.dispatchEvent(new CustomEvent('elo:premium-required',{detail:{feature:'billing'}})));
 expect(screen.queryByRole('dialog')).toBeNull();
 expect(fetch).not.toHaveBeenCalled();
});

it('opens Stripe Checkout when the user upgrades',async()=>{
 const checkout='https://checkout.stripe.com/c/pay/cs_test_synthetic';
 const fetch=vi.fn().mockResolvedValue(new Response(JSON.stringify({url:checkout}),{status:200,headers:{'content-type':'application/json'}}));
 vi.stubGlobal('fetch',fetch);
 const assign=vi.fn();vi.stubGlobal('location',{...window.location,assign});
 render(<PremiumDialog/>);
 act(()=>openPremium('career'));
 fireEvent.click(screen.getByRole('button',{name:'Upgrade to Premium'}));
 expect(screen.getByRole('button',{name:'Opening Stripe…'})).toBeDisabled();
 await waitFor(()=>expect(assign).toHaveBeenCalledWith(checkout));
 expect(fetch).toHaveBeenCalledTimes(1);
 const [url,init]=fetch.mock.calls[0];
 expect(String(url)).toMatch(/\/billing\/checkout$/);
 expect(init.method).toBe('POST');
});

it('shows an error and allows a retry when Stripe Checkout cannot be opened',async()=>{
 const fetch=vi.fn(async(url:RequestInfo|URL)=>String(url).endsWith('/billing')?new Response(JSON.stringify(billing),{status:200,headers:{'content-type':'application/json'}}):new Response(JSON.stringify({url:'https://example.com/pay'}),{status:200,headers:{'content-type':'application/json'}}));
 vi.stubGlobal('fetch',fetch);
 const assign=vi.fn();vi.stubGlobal('location',{...window.location,assign});
 render(<PremiumDialog/>);
 act(()=>openPremium('plan'));
 fireEvent.click(screen.getByRole('button',{name:'Upgrade to Premium'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('The Stripe link could not be opened. Try again.');
 expect(screen.getByRole('button',{name:'Upgrade to Premium'})).toBeEnabled();
 expect(assign).not.toHaveBeenCalled();
});

it('disables upgrading without a session',()=>{
 profile.token=undefined;
 render(<PremiumDialog/>);
 act(()=>openPremium('career'));
 expect(screen.getByRole('button',{name:'Upgrade to Premium'})).toBeDisabled();
});

it('opens from My profile without a locked feature or a highlighted row',()=>{
 vi.stubGlobal('fetch',vi.fn());
 render(<PremiumDialog/>);
 act(()=>openPremium('plan'));
 const dialog=screen.getByRole('dialog',{name:'Plan your career without the waiting.'});
 expect(dialog).toHaveTextContent('elo Premium');
 expect(dialog).not.toHaveTextContent('is Premium');
 expect(dialog.querySelectorAll('li.hit')).toHaveLength(0);
});

it('highlights the quiz allowance and unlimited Premium quizzes',()=>{
 render(<PremiumDialog/>);
 act(()=>openPremium('quiz'));
 const free=within(screen.getByRole('region',{name:'Free'}));
 const premium=within(screen.getByRole('region',{name:'Premium'}));
 expect(free.getByText('3 quizzes a month').closest('li')).toHaveClass('hit');
 expect(premium.getByText('Unlimited Check yourself quizzes').closest('li')).toHaveClass('hit');
});

it('does not offer an extra week below the plan comparison from My profile',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify(billing),{status:200,headers:{'content-type':'application/json'}})));
 render(<PremiumDialog/>);
 act(()=>openPremium('plan'));
 await waitFor(()=>expect(screen.getByRole('dialog')).toBeVisible());
 expect(screen.queryByText('One extra week')).toBeNull();
 expect(screen.queryByRole('link',{name:/Buy a week/})).toBeNull();
});

it('does not offer an extra week for features that are not roadmap weeks',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify(billing),{status:200,headers:{'content-type':'application/json'}})));
 render(<PremiumDialog/>);
 act(()=>openPremium('cv'));
 await waitFor(()=>expect(screen.getByRole('dialog')).toBeVisible());
 expect(screen.queryByRole('link',{name:/Buy a week/})).toBeNull();
});

it('opens the week token purchase instead of the Premium comparison when a free account has no token for a week',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({...billing,week_tokens:0}),{status:200,headers:{'content-type':'application/json'}})));
 HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','')};
 HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');this.dispatchEvent(new Event('close'))};
 render(<PremiumDialog/>);
 act(()=>openPremium('roadmap'));
 expect(await screen.findByRole('heading',{name:'Buy week tokens'})).toBeVisible();
 expect(screen.queryByRole('region',{name:'Premium'})).toBeNull();
 expect(await screen.findByText('You have 0 week tokens.')).toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:'Not now'}));
 expect(screen.queryByRole('heading',{name:'Buy week tokens'})).toBeNull();
});

it('with payments off, links to the waitlist form and records the click',()=>{
 Object.assign(profile,{paymentsEnabled:false});
 const fetch=vi.fn(async()=>new Response('{"ok":true}',{status:200,headers:{'content-type':'application/json'}}));
 vi.stubGlobal('fetch',fetch);
 render(<PremiumDialog/>);
 act(()=>openPremium('plan'));
 const link=screen.getByRole('link',{name:'Upgrade to Premium'});
 expect(link).toHaveAttribute('href','https://forms.gle/Pc9BjouMPQhyDkLcA');
 expect(link).toHaveAttribute('target','_blank');
 expect(screen.queryByRole('button',{name:'Upgrade to Premium'})).toBeNull();
 fireEvent.click(link);
 expect(fetch).toHaveBeenCalledTimes(1);
 const [url,init]=fetch.mock.calls[0] as unknown as [string,RequestInit];
 expect(String(url)).toMatch(/\/billing\/interest$/);
 expect(JSON.parse(String(init.body))).toEqual({kind:'premium_waitlist'});
 Object.assign(profile,{paymentsEnabled:true});
});
