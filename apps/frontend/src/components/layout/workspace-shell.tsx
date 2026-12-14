"use client";
import { BrandLogo } from '@/components/ui/brand-logo';
import { featureFlags } from '@/lib/feature-flags';
import { WorkspaceLink } from '@/components/ui/workspace-link';
import { usePathname } from 'next/navigation';
import { useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Icon } from '@/components/ui/icon';
import { DevTools } from '@/features/dev/dev-tools';
import { useGoalActivity, type GoalActivity } from '@/features/career/goal-activity';
import { useProfile } from '@/features/profile/profile-provider';
import { statuses, studyYearLabel } from '@/features/profile/types';
import { PipChats } from './pip-chats';
type NavItem = { href: string; label: string; tab?: string; icon: string };
const nav: NavItem[] = [
 { href: '/dashboard', label: 'Home', icon: 'home' },
 { href: '/career-goal', label: 'Career Goal', tab: 'Goal', icon: 'brief' },
 { href: '/cv', label: 'Skills Profile', tab: 'Skills', icon: 'doc' },
 { href: '/roadmap', label: 'Roadmap', icon: 'road' },
 ...(featureFlags.jobs ? [{ href: '/jobs', label: 'Search Jobs', tab: 'Jobs', icon: 'search' }] : []),
];
const more = [
 { href: '/chats-socials', label: 'Network with an Expert', icon: 'people' },
 { href: '/calendar', label: 'Calendar', icon: 'cal' },
];
const sections = [...nav, ...more];
const matches = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);
const section = (pathname: string) => sections.find(item => matches(pathname, item.href));

function NavLinks({ items, pathname, activity, compact }: {
 items: NavItem[]; pathname: string; activity?: GoalActivity; compact?: boolean;
}) {
 return items.map(({ href, label, tab, icon }) => {
  const active = matches(pathname, href);
  return <WorkspaceLink key={href} href={href} className={active ? 'on' : ''} aria-current={active ? 'page' : undefined}>
   <Icon name={icon}/>{compact ? tab ?? label : label}{href === '/career-goal' && <NavStatus status={activity ?? null}/>}
  </WorkspaceLink>;
 });
}

function NavStatus({ status }: { status: GoalActivity }) {
 if (!status) return null;
 return <span className={`nav-status is-${status}`}><span className="visually-hidden">{status === 'working' ? ': Pip is working' : ': ready to view'}</span></span>;
}
export function pageTitle(pathname: string) {
 if (pathname.startsWith('/settings')) return 'Settings';
 if (pathname === '/profile/billing') return 'Plan and billing';
 if (pathname === '/profile/buy-week') return 'Buy a week';
 if (pathname === '/profile' || pathname.startsWith('/profile/')) return 'My profile';
 if (pathname.startsWith('/chats-socials')) return 'Network';
 return section(pathname)?.label ?? 'elo';
}
export function sectionHome(pathname: string) {
 if (pathname.startsWith('/settings')) return '/settings';
 if (pathname === '/profile' || pathname.startsWith('/profile/')) return '/profile';
 return section(pathname)?.href ?? '/dashboard';
}
export function WorkspaceShell({ children }: { children: ReactNode }) {
 const pathname = usePathname();
 const [menuOpen, setMenuOpen] = useState(false);
 const menuButton = useRef<HTMLButtonElement>(null);
 const isActive = (href: string) => matches(pathname, href);
 const home = sectionHome(pathname);
 const goHome = (event: MouseEvent<HTMLAnchorElement>) => {
  if (pathname !== home || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (window.location.search || window.location.hash) { window.history.pushState(null, '', home); window.dispatchEvent(new PopStateEvent('popstate')); }
  window.scrollTo?.({ top: 0 });
 };
 const { profile, account, mode, token, signOut, loading, configError, loadError, sessionChecking, sessionError } = useProfile();
 const locked = Boolean(sessionChecking || sessionError);
 const goalActivity = useGoalActivity(account?.id, locked ? null : token, pathname);
 const chatRoute = pathname.startsWith('/career-goal/chat') || pathname.startsWith('/career-goal/discovery');
 const status = statuses.find(s => s.id === profile?.occupational_status)?.label;
 const year = profile?.current_study_year && profile.school_category ? studyYearLabel(profile.school_category, profile.current_study_year) : null;
 const detail = loading ? 'Loading your background…' : configError || loadError ? 'Profile unavailable' : mode === 'google' && !token ? 'Sign in to get started' : [year || status, profile?.education.institution?.name].filter(Boolean).join(' · ') || 'Add your background';
 return <div className="app">
  <a href="#main-content" className="skip-link">Skip to content</a>
  <div className="workspace-topbar" hidden={locked}>
   <div className="workspace-topbar-title"><WorkspaceLink href={home} className="brand" aria-label={`elo: back to ${pageTitle(home)}`} onClick={goHome}><BrandLogo/></WorkspaceLink><span aria-hidden="true"/><strong>{pageTitle(pathname)}</strong></div>
   <button ref={menuButton} type="button" className="workspace-menu btn ghost sm" aria-expanded={menuOpen} aria-controls="workspace-sidebar" onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? 'Close navigation' : 'Menu'}</button>
  </div>
  <aside id="workspace-sidebar" hidden={locked} inert={locked} className={`side${menuOpen ? ' is-open' : ''}`} aria-label="Workspace" onKeyDown={event => { if (event.key === 'Escape') { setMenuOpen(false); menuButton.current?.focus(); } }} onClick={event => { if ((event.target as HTMLElement).closest('a')) setMenuOpen(false); }}>
   <WorkspaceLink href={home} className="brand" aria-label={`elo: back to ${pageTitle(home)}`} onClick={goHome}><BrandLogo/></WorkspaceLink>
   <nav className="nav" aria-label="Main navigation"><NavLinks pathname={pathname} items={nav} activity={goalActivity}/></nav>
   <nav className="nav nav-more" aria-label="More"><NavLinks pathname={pathname} items={more}/><PipChats onOpen={() => setMenuOpen(false)}/></nav>
   <div className="side-bottom">{featureFlags.settings && <nav className="nav nav-settings" aria-label="Settings"><WorkspaceLink href="/settings" className={isActive('/settings') ? 'on' : ''} aria-current={isActive('/settings') ? 'page' : undefined}><Icon name="settings"/>Settings</WorkspaceLink></nav>}
    <WorkspaceLink href="/profile" className="me" aria-current={isActive('/profile') ? 'page' : undefined} aria-label={account?.name ? `Open profile for ${account.name}` : 'Open your profile'}>
     <div className="avatar" aria-hidden="true"><Icon name="user"/></div>
     <div><strong>{account?.name || 'Your workspace'}</strong><div className="small">{detail}</div></div>
    </WorkspaceLink>
   <button type="button" className="btn ghost sm" onClick={signOut}>Sign out</button></div>
  </aside>
  <main id="main-content" tabIndex={-1}>{process.env.NEXT_PUBLIC_ELO_PRODUCTION !== '1' && <DevTools/>}{children}</main>
  <nav className="workspace-tabbar" hidden={locked || chatRoute} aria-label="Main sections"><NavLinks pathname={pathname} items={nav} activity={goalActivity} compact/></nav>
 </div>;
}
