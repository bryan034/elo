import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { ApiError } from '@/lib/api/profile';
import { AccessScreen, EntryPage } from './access-screen';

const access = vi.hoisted(()=>({
 mode: 'email', googleEnabled: false, verification: null, account: null, profile: null,
 loading: false, configError: '', loadError: '', logoutError: '',
 beginAccess: vi.fn(), completeAccess: vi.fn(), cancelAccess: vi.fn(),
 reload: vi.fn(), signOut: vi.fn(), retryLogout: vi.fn(),
}));
const navigation = vi.hoisted(()=>({pathname:'/login',push:vi.fn()}));
vi.mock('@/features/profile/profile-provider',()=>({useProfile:()=>access}));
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
 const password=screen.getByLabelText('Password');
 expect(password).toHaveAttribute('minlength','8');
 expect(password).toHaveAttribute('maxlength','128');
 for (const value of ['Test12!','test123!','Test1234']) {
  fireEvent.change(password,{target:{value}});
  expect(screen.getByRole('button',{name:/^Create account/})).toBeDisabled();
 }
 expect(screen.getByText('1 special character')).not.toHaveClass('met');
 fireEvent.change(password,{target:{value:'Test123!'}});
 for (const rule of ['At least 8 characters','1 capital letter','1 special character']) expect(screen.getByText(rule)).toHaveClass('met');
 await waitFor(()=>expect(screen.getByRole('button',{name:/^Create account/})).toBeEnabled());
 fireEvent.click(screen.getByRole('button',{name:/^Create account/}));
 await waitFor(()=>expect(access.completeAccess).toHaveBeenCalledWith({name:'',email:'synthetic@example.test',password:'Test123!'}));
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
