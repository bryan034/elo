import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/profile';
import { requestPasswordCode } from '@/lib/api/account';
import { authorizeLinkedIn, SignInCancelled } from '@/lib/auth/linkedin-sign-in';
import { AccessScreen } from './access-screen';
import { EntryPage } from '@/features/landing/entry-page';
import { PasswordRecovery } from './password-recovery';

const access = vi.hoisted(()=>({
 mode: 'email', googleEnabled: false, verification: null as null | { verification_required: true; challenge_id: string; masked_email: string; expires_at: string; resend_at: string }, account: null, profile: null,
 loading: false, configError: '', loadError: '', logoutError: '',
 legalVersions: { terms_version: '2026-12-15-beta-network', privacy_version: '2026-12-17-beta-analytics' },
 beginAccess: vi.fn(), completeAccess: vi.fn(), cancelAccess: vi.fn(), verifyEmail: vi.fn(), resendVerification: vi.fn(),
 reload: vi.fn(), signOut: vi.fn(), retryLogout: vi.fn(),
}));
const navigation = vi.hoisted(()=>({pathname:'/login',push:vi.fn()}));
vi.mock('@/features/profile/profile-provider',()=>({useProfile:()=>access}));
vi.mock('@/lib/api/account',()=>({requestPasswordCode:vi.fn(),resetPassword:vi.fn()}));
vi.mock('@/lib/auth/linkedin-sign-in',()=>({authorizeLinkedIn:vi.fn().mockResolvedValue({code:'synthetic-code',state:'synthetic-state'}),SignInCancelled:class extends Error{}}));
vi.mock('next/navigation',()=>({usePathname:()=>navigation.pathname,useRouter:()=>({replace:vi.fn(),push:navigation.push})}));

beforeEach(()=>{
 vi.clearAllMocks();
 navigation.pathname='/login';
 sessionStorage.clear();
 access.beginAccess.mockResolvedValue({nonce:'synthetic-nonce'});
});

async function signIn() {
 render(<AccessScreen intent="login"/>);
 fireEvent.change(screen.getByLabelText('Email address'),{target:{value:'new@example.test'}});
 fireEvent.change(screen.getByLabelText('Password'),{target:{value:'Test1234'}});
 await waitFor(()=>expect(screen.getByRole('button',{name:/^Sign in/})).toBeEnabled());
 fireEvent.click(screen.getByRole('button',{name:/^Sign in/}));
}

function acceptDocuments() {
 for (const [title, box] of [['Terms of Service', /13 or older/], ['Privacy Policy', /I have read the Privacy Policy/]] as const) {
  fireEvent.click(screen.getByRole('button',{name:title}));
  fireEvent.click(screen.getByRole('button',{name:'Done'}));
  fireEvent.click(screen.getByRole('checkbox',{name:box}));
 }
}
const versions = { terms_version: '2026-12-15-beta-network', privacy_version: '2026-12-17-beta-analytics' };

test('an unknown email moves to create account and carries the email across',async()=>{
 access.completeAccess.mockRejectedValue(new ApiError('No account was found for this email address. Create a new account to get started.',404));
 await signIn();
 await waitFor(()=>expect(navigation.push).toHaveBeenCalledWith('/register'));
 expect(access.cancelAccess).toHaveBeenCalled();
 cleanup();
 navigation.pathname='/register';
 render(<AccessScreen intent="register"/>);
 expect(screen.getByLabelText('Email address')).toHaveValue('new@example.test');
 expect(screen.getByText('You’re new here.')).toBeInTheDocument();
 expect(screen.getByLabelText('Password')).toHaveFocus();
 expect(sessionStorage.getItem('elo.access-email')).toBeNull();
});

test('a wrong password says only that the combination is wrong',async()=>{
 access.completeAccess.mockRejectedValue(new ApiError('Email or password is incorrect.',401));
 await signIn();
 expect(await screen.findByRole('alert')).toHaveTextContent('Wrong email address or password.');
 expect(screen.queryByRole('button',{name:'Try again'})).not.toBeInTheDocument();
 expect(navigation.push).not.toHaveBeenCalled();
});

test('an expired attempt is renewed and retried without an error',async()=>{
 access.completeAccess.mockRejectedValueOnce(new ApiError('That sign-in attempt has expired. Start again.',409)).mockResolvedValue(true);
 await signIn();
 await waitFor(()=>expect(access.completeAccess).toHaveBeenCalledTimes(2));
 expect(access.beginAccess).toHaveBeenCalledTimes(2);
 expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('an email that is already registered offers sign-in with the email kept',async()=>{
 navigation.pathname='/register';
 access.completeAccess.mockRejectedValue(new ApiError('An account already exists for this email address. Sign in or use Forgot password.',409));
 render(<AccessScreen intent="register"/>);
 fireEvent.change(screen.getByLabelText('Email address'),{target:{value:'synthetic@example.test'}});
 fireEvent.change(screen.getByLabelText('Password'),{target:{value:'Test123!'}});
 fireEvent.change(screen.getByLabelText('Confirm password'),{target:{value:'Test123!'}});
 acceptDocuments();
 await waitFor(()=>expect(screen.getByRole('button',{name:/^Create account/})).toBeEnabled());
 fireEvent.click(screen.getByRole('button',{name:/^Create account/}));
 const link=within(await screen.findByRole('alert')).getByRole('link',{name:'Sign in instead'});
 expect(access.completeAccess).toHaveBeenCalledTimes(1);
 link.addEventListener('click',event=>event.preventDefault());
 fireEvent.click(link);
 expect(sessionStorage.getItem('elo.access-email')).toBeNull();
 cleanup();
 navigation.pathname='/login';
 render(<AccessScreen intent="login"/>);
 expect(screen.getByLabelText('Email address')).toHaveValue('synthetic@example.test');
});

test('registration blocks a password until every rule is met',async()=>{
 navigation.pathname='/register';
 access.completeAccess.mockResolvedValue(false);
 render(<AccessScreen intent="register"/>);
 fireEvent.change(screen.getByLabelText('Email address'),{target:{value:'synthetic@example.test'}});
 acceptDocuments();
 const password=screen.getByLabelText('Password');
 expect(password).toHaveAttribute('minlength','8');
 expect(password).toHaveAttribute('maxlength','128');
 for (const value of ['Test12!','test123!','Test1234']) {
  fireEvent.change(password,{target:{value}});
  fireEvent.change(screen.getByLabelText('Confirm password'),{target:{value}});
  expect(screen.getByRole('button',{name:/^Create account/})).toBeDisabled();
 }
 expect(screen.getByText('1 special character')).not.toHaveClass('met');
 fireEvent.change(password,{target:{value:'Test123!'}});
 fireEvent.change(screen.getByLabelText('Confirm password'),{target:{value:'Test123!'}});
 for (const rule of ['At least 8 characters','1 capital letter','1 special character']) expect(screen.getByText(rule)).toHaveClass('met');
 await waitFor(()=>expect(screen.getByRole('button',{name:/^Create account/})).toBeEnabled());
 fireEvent.click(screen.getByRole('button',{name:/^Create account/}));
 await waitFor(()=>expect(access.completeAccess).toHaveBeenCalledWith({name:'',email:'synthetic@example.test',password:'Test123!',legal:{...versions,marketing_emails:false}}));
});

test('the header offers the other way in instead of repeating the page’s own action',()=>{
 const view=render(<AccessScreen intent="login"/>);
 const header=view.container.querySelector('.access-header') as HTMLElement;
 expect(within(header).queryByRole('link',{name:'Sign in'})).not.toBeInTheDocument();
 expect(within(header).getByRole('link',{name:'Create account'})).toHaveAttribute('href','/register');
 view.unmount();
 navigation.pathname='/register';
 const register=render(<AccessScreen intent="register"/>);
 expect(within(register.container.querySelector('.access-header') as HTMLElement).getByRole('link',{name:'Sign in'})).toHaveAttribute('href','/login');
});

test('home welcomes with a waving Pip and offers sign-in only in the page body',()=>{
 navigation.pathname='/';
 const view=render(<EntryPage/>);
 const header=view.container.querySelector('.access-header') as HTMLElement;
 expect(within(header).queryByRole('link',{name:'Sign in'})).not.toBeInTheDocument();
 expect(screen.getByRole('link',{name:'Sign in'})).toHaveAttribute('href','/login');
 expect(view.container.querySelector('.access-welcome-pip')?.getAttribute('src')).toContain('#wave');
});

test('the sign-in card shows a waving Pip and the register card does not',()=>{
 const login=render(<AccessScreen intent="login"/>);
 expect(login.container.querySelector('.access-card-pip')?.getAttribute('src')).toContain('#wave');
 login.unmount();
 navigation.pathname='/register';
 const register=render(<AccessScreen intent="register"/>);
 expect(register.container.querySelector('.access-card-pip')).toBeNull();
});

test('registration stays blocked until both documents are ticked, then sends what was chosen',async()=>{
 navigation.pathname='/register';
 access.completeAccess.mockResolvedValue(false);
 render(<AccessScreen intent="register"/>);
 fireEvent.change(screen.getByLabelText('Email address'),{target:{value:'synthetic@example.test'}});
 fireEvent.change(screen.getByLabelText('Password'),{target:{value:'Test123!'}});
 fireEvent.change(screen.getByLabelText('Confirm password'),{target:{value:'Test123!'}});
 const create=screen.getByRole('button',{name:/^Create account/});
 const terms=screen.getByRole('checkbox',{name:/13 or older/});
 const privacy=screen.getByRole('checkbox',{name:/I have read the Privacy Policy/});
 await waitFor(()=>expect(access.beginAccess).toHaveBeenCalled());
 expect(create).toBeDisabled();
 expect(terms).toBeEnabled();
 expect(privacy).toBeEnabled();
 fireEvent.click(terms);
 expect(create).toBeDisabled();
 fireEvent.click(privacy);
 fireEvent.click(screen.getByRole('checkbox',{name:/news and offers/}));
 await waitFor(()=>expect(create).toBeEnabled());
 fireEvent.click(create);
 await waitFor(()=>expect(access.completeAccess).toHaveBeenCalledWith({name:'',email:'synthetic@example.test',password:'Test123!',legal:{...versions,marketing_emails:true}}));
});

test('LinkedIn registration needs no consent boxes and sends no acceptance',async()=>{
 Object.assign(access,{linkedinEnabled:true,beginLinkedIn:vi.fn()});
 access.completeAccess.mockResolvedValue(true);
 navigation.pathname='/register';
 try {
  render(<AccessScreen intent="register"/>);
  const linkedin=await screen.findByRole('button',{name:'Continue with LinkedIn'});
  expect(linkedin).toBeEnabled();
  fireEvent.click(linkedin);
  await waitFor(()=>expect(access.completeAccess).toHaveBeenCalledWith({linkedin:{code:'synthetic-code',state:'synthetic-state'}}));
 } finally { Object.assign(access,{linkedinEnabled:false}); }
});

test('cancelling LinkedIn sign-in clears the waiting card and shows no error',async()=>{
 Object.assign(access,{linkedinEnabled:true,beginLinkedIn:vi.fn()});
 vi.mocked(authorizeLinkedIn).mockRejectedValueOnce(new SignInCancelled());
 navigation.pathname='/register';
 try {
  render(<AccessScreen intent="register"/>);
  fireEvent.click(await screen.findByRole('button',{name:'Continue with LinkedIn'}));
  await waitFor(()=>expect(authorizeLinkedIn).toHaveBeenCalled());
  await waitFor(()=>expect(screen.queryByText('Finishing account access…')).not.toBeInTheDocument());
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(access.completeAccess).not.toHaveBeenCalled();
  expect(screen.getByRole('button',{name:'Continue with LinkedIn'})).toBeEnabled();
 } finally { Object.assign(access,{linkedinEnabled:false}); }
});

test('sign-in shows no consent boxes and sends no acceptance',async()=>{
 access.completeAccess.mockResolvedValue(true);
 await signIn();
 expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
 await waitFor(()=>expect(access.completeAccess).toHaveBeenCalledWith({email:'new@example.test',password:'Test1234'}));
});

test('a signed-in visitor sees no interstitial while being sent on',()=>{
 Object.assign(access,{account:{id:'a1'},profile:{onboarding_complete:true}});
 try {
  const { container } = render(<AccessScreen intent="login"/>);
  expect(container).toBeEmptyDOMElement();
 } finally { Object.assign(access,{account:null,profile:null}); }
});

test('a signed-in visitor whose profile fails to load can retry or sign out',()=>{
 Object.assign(access,{account:{id:'a1'},profile:null,loadError:'Profile unavailable'});
 try {
  render(<AccessScreen intent="login"/>);
  expect(screen.getByText('Profile unavailable')).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Retry profile'})).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Sign out'})).toBeInTheDocument();
 } finally { Object.assign(access,{account:null,loadError:''}); }
});

test('forgot password sits beside the password field on sign in only',async()=>{
 render(<AccessScreen intent="login"/>);
 const link = await screen.findByRole('link',{name:'Forgot password?'});
 expect(link).toHaveAttribute('href','/forgot-password');
 expect(link.parentElement).toContainElement(screen.getByText('Password'));
 cleanup();
 navigation.pathname='/register';
 render(<AccessScreen intent="register"/>);
 await screen.findByLabelText('Password');
 expect(screen.queryByRole('link',{name:'Forgot password?'})).not.toBeInTheDocument();
});

test('registration needs the password typed twice and says when they differ',async()=>{
 navigation.pathname='/register';
 access.completeAccess.mockResolvedValue(false);
 render(<AccessScreen intent="register"/>);
 fireEvent.change(screen.getByLabelText('Email address'),{target:{value:'synthetic@example.test'}});
 fireEvent.change(screen.getByLabelText('Password'),{target:{value:'Test123!'}});
 acceptDocuments();
 const confirm=screen.getByLabelText('Confirm password');
 fireEvent.change(confirm,{target:{value:'Test123'}});
 expect(screen.getByText('Passwords don’t match.')).toBeInTheDocument();
 expect(confirm).toHaveAttribute('aria-invalid','true');
 expect(screen.getByRole('button',{name:/^Create account/})).toBeDisabled();
 fireEvent.change(confirm,{target:{value:'Test123!'}});
 expect(screen.queryByText('Passwords don’t match.')).not.toBeInTheDocument();
 await waitFor(()=>expect(screen.getByRole('button',{name:/^Create account/})).toBeEnabled());
});

test('sign-in has no confirm password field',async()=>{
 render(<AccessScreen intent="login"/>);
 await screen.findByLabelText('Password');
 expect(screen.queryByLabelText('Confirm password')).not.toBeInTheDocument();
});

test('signup surfaces backend 503 email delivery errors and does not retry already-verified 409',async()=>{
 navigation.pathname='/register';
 access.completeAccess.mockRejectedValueOnce(new ApiError('We couldn’t send your email right now. Try again in a few minutes.',503));
 render(<AccessScreen intent="register"/>);
 fireEvent.change(screen.getByLabelText('Email address'),{target:{value:'synthetic@example.test'}});
 fireEvent.change(screen.getByLabelText('Password'),{target:{value:'Test123!'}});
 fireEvent.change(screen.getByLabelText('Confirm password'),{target:{value:'Test123!'}});
 acceptDocuments();
 await waitFor(()=>expect(screen.getByRole('button',{name:/^Create account/})).toBeEnabled());
 fireEvent.click(screen.getByRole('button',{name:/^Create account/}));
 expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t send your email right now. Try again in a few minutes.');

 access.completeAccess.mockRejectedValueOnce(new ApiError('This email is already verified. Sign in instead.',409));
 fireEvent.click(screen.getByRole('button',{name:/^Create account/}));
 expect(await screen.findByRole('alert')).toHaveTextContent('This email is already verified. Sign in instead.');
 expect(access.completeAccess).toHaveBeenCalledTimes(2);
});

test('verification resend clears stale success text on failure and ignores stale attempts',async()=>{
 navigation.pathname='/register';
 Object.assign(access,{
  verification:{
   verification_required:true as const,
   challenge_id:'synthetic-challenge',
   masked_email:'s***@example.test',
   expires_at:new Date(Date.now()+600_000).toISOString(),
   resend_at:new Date(Date.now()-1_000).toISOString(),
  },
 });
 access.resendVerification
  .mockResolvedValueOnce(true)
  .mockRejectedValueOnce(new ApiError('We couldn’t send your email right now. Try again in a few minutes.',503))
  .mockResolvedValueOnce(false);
 try {
  render(<AccessScreen intent="register"/>);
  const resend=screen.getByRole('button',{name:'Resend code'});
  fireEvent.click(resend);
  expect(await screen.findByRole('status')).toHaveTextContent('A new code was sent. Use the latest email.');

  fireEvent.click(resend);
  expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t send your email right now. Try again in a few minutes.');
  expect(screen.queryByText('A new code was sent. Use the latest email.')).not.toBeInTheDocument();

  fireEvent.click(resend);
  await waitFor(()=>expect(access.resendVerification).toHaveBeenCalledTimes(3));
  expect(screen.queryByText('A new code was sent. Use the latest email.')).not.toBeInTheDocument();
 } finally {
  Object.assign(access,{verification:null});
 }
});

test('password recovery surfaces backend 503 email delivery errors',async()=>{
 vi.mocked(requestPasswordCode).mockRejectedValueOnce(new ApiError('We couldn’t send your email right now. Try again in a few minutes.',503));
 render(<PasswordRecovery/>);
 fireEvent.change(screen.getByLabelText('Email address'),{target:{value:'synthetic@example.test'}});
 fireEvent.click(screen.getByRole('button',{name:'Send reset code'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t send your email right now. Try again in a few minutes.');
});
