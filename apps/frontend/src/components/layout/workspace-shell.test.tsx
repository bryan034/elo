import { render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';
import { WorkspaceShell, pageTitle, sectionHome } from './workspace-shell';

const path = vi.hoisted(() => ({ current: '/cv' }));
const session = vi.hoisted(() => ({ checking: false, gated: false }));
vi.mock('next/navigation', () => ({ usePathname: () => path.current, useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ profile: null, account: { name: 'Synthetic Student', legal_acceptance_required: session.gated }, mode: 'local', token: 't', signOut: vi.fn(), loading: false, configError: '', loadError: '', sessionChecking: session.checking, sessionError: '' }) }));

beforeEach(() => { path.current = '/cv'; session.checking = false; session.gated = false; });

it('orders the sidebar by the journey and puts supporting pages below a divider', () => {
 render(<WorkspaceShell><p>Page</p></WorkspaceShell>);
 const main = within(screen.getByRole('navigation', { name: 'Main navigation' })).getAllByRole('link').map(link => link.textContent);
 expect(main).toEqual(['Home', 'Career Goal', 'Skills Profile', 'Roadmap']);
 const more = within(screen.getByRole('navigation', { name: 'More' })).getAllByRole('link').map(link => link.textContent);
 expect(more).toEqual(['Network with an Expert', 'Calendar']);
 expect(screen.queryByRole('separator')).toBeNull();
 expect(within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('link', { name: 'Skills Profile' })).toHaveAttribute('aria-current', 'page');
});

it('shows Settings at the foot of the sidebar as an icon link styled like the nav items', () => {
 path.current = '/settings';
 render(<WorkspaceShell><p>Page</p></WorkspaceShell>);
 const settings = within(screen.getByRole('navigation', { name: 'Settings' })).getByRole('link', { name: 'Settings' });
 expect(settings).toHaveAttribute('href', '/settings');
 expect(settings).toHaveClass('on');
 expect(settings).toHaveAttribute('aria-current', 'page');
 expect(settings.querySelector('svg')).toBeInTheDocument();
 expect(settings.parentElement).toHaveClass('nav', 'nav-settings');
 expect(settings.closest('.side-bottom')).toBeInTheDocument();
});

it('leaves Settings unmarked outside its page', () => {
 render(<WorkspaceShell><p>Page</p></WorkspaceShell>);
 const settings = within(screen.getByRole('navigation', { name: 'Settings' })).getByRole('link', { name: 'Settings' });
 expect(settings).not.toHaveClass('on');
 expect(settings).not.toHaveAttribute('aria-current');
 expect(settings.querySelector('svg')).toBeInTheDocument();
});

it('names the current page in the phone top bar beside a profile link', () => {
 path.current = '/roadmap';
 const { container } = render(<WorkspaceShell><p>Page</p></WorkspaceShell>);
 const bar = container.querySelector('.workspace-topbar') as HTMLElement;
 expect(bar).toHaveTextContent('Roadmap');
 expect(bar).toHaveAttribute('data-title', 'shown');
 expect(within(bar).getByRole('link', { name: 'Open profile for Synthetic Student' })).toHaveAttribute('href', '/profile');
 expect(within(bar).queryByRole('button')).toBeNull();
 expect(pageTitle('/profile/edit')).toBe('My profile');
 expect(pageTitle('/career-goal/chat')).toBe('Career Goal');
});

it('hides navigation while the session is being rechecked', () => {
 session.checking = true;
 render(<WorkspaceShell><p>Page</p></WorkspaceShell>);
 expect(screen.queryByRole('link', { name: 'Career Goal' })).not.toBeInTheDocument();
});

it('gives phones a tab bar with the journey pages in sidebar order', () => {
 path.current = '/career-goal/interview';
 render(<WorkspaceShell><p>Page</p></WorkspaceShell>);
 const tabs = within(screen.getByRole('navigation', { name: 'Main sections' })).getAllByRole('link');
 expect(tabs.map(link => link.textContent)).toEqual(['Home', 'Goal', 'Skills', 'Roadmap']);
 expect(tabs[1]).toHaveAttribute('aria-current', 'page');
 expect(within(screen.getByRole('navigation', { name: 'Main sections' })).getByRole('button', { name: 'More' })).not.toHaveAttribute('aria-current');
});

const moreTab = () => within(screen.getByRole('navigation', { name: 'Main sections' })).getByRole('button', { name: 'More' });

it('opens a More sheet with the remaining pages and account actions', () => {
 path.current = '/calendar';
 render(<WorkspaceShell><p>Page</p></WorkspaceShell>);
 expect(moreTab()).toHaveAttribute('aria-current', 'true');
 fireEvent.click(moreTab());
 const sheet = screen.getByRole('dialog', { name: 'More' });
 expect(sheet).toHaveAttribute('aria-modal', 'true');
 expect(moreTab()).toHaveAttribute('aria-expanded', 'true');
 expect(within(sheet).getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(['/chats-socials', '/calendar', '/settings', '/privacy', '/terms', 'mailto:elosupportsg@gmail.com', '/profile']);
 expect(within(sheet).getByRole('button', { name: 'Pip chats' })).toBeInTheDocument();
 expect(within(sheet).getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
 expect(within(sheet).getByRole('button', { name: 'Close' })).toHaveFocus();
});

it('traps focus in the More sheet and returns it to the More tab on Escape or a backdrop tap', () => {
 const { container } = render(<WorkspaceShell><p>Page</p></WorkspaceShell>);
 fireEvent.click(moreTab());
 const sheet = screen.getByRole('dialog', { name: 'More' });
 fireEvent.keyDown(within(sheet).getByRole('button', { name: 'Close' }), { key: 'Tab', shiftKey: true });
 expect(within(sheet).getByRole('button', { name: 'Sign out' })).toHaveFocus();
 fireEvent.keyDown(within(sheet).getByRole('button', { name: 'Sign out' }), { key: 'Tab' });
 expect(within(sheet).getByRole('button', { name: 'Close' })).toHaveFocus();
 fireEvent.keyDown(sheet, { key: 'Escape' });
 expect(screen.queryByRole('dialog')).toBeNull();
 expect(moreTab()).toHaveFocus();
 fireEvent.click(moreTab());
 fireEvent.click(container.querySelector('.workspace-more-veil')!);
 expect(screen.queryByRole('dialog')).toBeNull();
 expect(moreTab()).toHaveFocus();
});

it('closes the More sheet once the page changes', () => {
 const view = render(<WorkspaceShell><p>Page</p></WorkspaceShell>);
 fireEvent.click(moreTab());
 path.current = '/calendar';
 view.rerender(<WorkspaceShell><p>Page</p></WorkspaceShell>);
 expect(screen.queryByRole('dialog')).toBeNull();
});

it('steps the tab bar aside on full-screen chats so the composer stays reachable', () => {
 path.current = '/career-goal/chat';
 const { container } = render(<WorkspaceShell><p>Page</p></WorkspaceShell>);
 expect(container.querySelector('.workspace-tabbar')).toHaveAttribute('hidden');
});

it('sends the logo to the top page of the current section', () => {
 path.current = '/career-goal/interview';
 render(<WorkspaceShell><p>Page</p></WorkspaceShell>);
 for (const logo of screen.getAllByRole('link', { name: 'elo: back to Career Goal' })) expect(logo).toHaveAttribute('href', '/career-goal');
 expect(sectionHome('/profile/edit')).toBe('/profile');
 expect(sectionHome('/unknown')).toBe('/dashboard');
});

it('clears an in-page view such as a CV review when the logo is pressed on its section page', () => {
 window.history.replaceState(null, '', '/cv?review=cv-1');
 const restored = vi.fn();
 window.addEventListener('popstate', restored);
 render(<WorkspaceShell><p>Page</p></WorkspaceShell>);
 fireEvent.click(screen.getAllByRole('link', { name: 'elo: back to Skills Profile' })[0]);
 expect(window.location.pathname + window.location.search).toBe('/cv');
 expect(restored).toHaveBeenCalledTimes(1);
 window.removeEventListener('popstate', restored);
});

it('links the legal documents in new tabs under Settings and in the More sheet', () => {
 render(<WorkspaceShell><p>Page</p></WorkspaceShell>);
 fireEvent.click(moreTab());
 for (const scope of [screen.getByRole('complementary', { name: 'Workspace' }), screen.getByRole('dialog', { name: 'More' })]) {
  for (const [name, href] of [['Privacy Policy', '/privacy'], ['Terms of Service', '/terms']]) {
   const link = within(scope).getByRole('link', { name });
   expect(link).toHaveAttribute('href', href);
   expect(link).toHaveAttribute('target', '_blank');
  }
  expect(within(scope).getByRole('link', { name: 'Contact' })).toHaveAttribute('href', 'mailto:elosupportsg@gmail.com');
 }
});

it('drops the workspace navigation while the terms still need accepting', () => {
 session.gated = true;
 render(<WorkspaceShell><p>Page</p></WorkspaceShell>);
 expect(screen.getByText('Page')).toBeInTheDocument();
 expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
});
