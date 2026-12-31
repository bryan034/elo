"use client";
import { checkAdminAccess } from '@/lib/api/admin';
import { BrandLogo } from '@/components/ui/brand-logo';
import { featureFlags } from '@/lib/feature-flags';
import { BannerProvider, useBanner } from '@/components/ui/banner';
import { WorkspaceLink } from '@/components/ui/workspace-link';
import { usePathname } from 'next/navigation';
import Image from 'next/image';
import { openPipChat } from './pip-chat-events';
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { Icon } from '@/components/ui/icon';
import { WorkspaceGuard } from '@/features/auth/workspace-guard';
import { DevTools } from '@/features/dev/dev-tools';
import { useGoalActivity, type GoalActivity } from '@/features/career/goal-activity';
import { useProfile } from '@/features/profile/profile-provider';
import { statuses, studyYearLabel } from '@/features/profile/types';
import { MoreSheet } from './more-sheet';
import { PipChats } from './pip-chats';
import { ActivityContext, useBackgroundActivity } from './workspace-activity';
import { useBarTitle } from './use-bar-title';
import { NotificationsPanel } from '@/features/notifications/notifications-panel';
import { UnreadAnnouncer } from '@/features/notifications/unread-announcer';
import { useUnreadCount } from '@/features/notifications/use-unread-count';
import { AccountAvatar, useAccountPhoto } from '@/features/profile/account-photo';
import { PlanChip } from '@/features/settings/plan-chip';
import { settingsSections } from '@/features/settings/sections';
type NavItem = { href: string; label: string; tab?: string; icon: string };
const nav: NavItem[] = [
 { href: '/dashboard', label: 'Home', icon: 'home' },
 { href: '/career-goal', label: 'Career Goal', tab: 'Goal', icon: 'target' },
 { href: '/cv', label: 'Skills Profile', tab: 'Skills', icon: 'doc' },
 { href: '/roadmap', label: 'Roadmap', icon: 'road' },
 ...(featureFlags.jobs ? [{ href: '/jobs', label: 'Search Jobs', tab: 'Jobs', icon: 'search' }] : []),
];
const more: NavItem[] = [
 { href: '/chats-socials', label: 'Network', icon: 'people' },
 ...(featureFlags.eventDiscovery || featureFlags.eventHosting ? [{ href: '/events', label: 'Events', icon: 'compass' }] : []),
 { href: '/calendar', label: 'Calendar', icon: 'cal' },
];
const sections = [...nav, ...more];
const tabs = nav.slice(0, 4);
const overflow = [...nav.slice(tabs.length), ...more];
const inMore = [...overflow.map(item => item.href), '/settings', '/profile'];
const matches = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);
const inSettings = (pathname: string) => featureFlags.settings && matches(pathname, '/settings');

function SettingsNav({ pathname }: { pathname: string }) {
 return settingsSections.map(({ href, label, icon }) => {
  const active = pathname === href;
  return <WorkspaceLink key={href} href={href} className={active ? 'on' : ''} aria-current={active ? 'page' : undefined}><Icon name={icon}/>{label}</WorkspaceLink>;
 });
}
const section = (pathname: string) => sections.find(item => matches(pathname, item.href));

function NavLinks({ items, pathname, activity, working, compact }: {
 items: NavItem[]; pathname: string; activity?: GoalActivity; working?: string[]; compact?: boolean;
}) {
 return items.map(({ href, label, tab, icon }) => {
  const active = matches(pathname, href);
  return <WorkspaceLink key={href} href={href} className={active ? 'on' : ''} aria-current={active ? 'page' : undefined}>
   <Icon name={icon}/>{compact ? tab ?? label : label}<NavStatus status={working?.includes(href) ? 'working' : href === '/career-goal' ? activity ?? null : null}/>
  </WorkspaceLink>;
 });
}

function NavStatus({ status }: { status: GoalActivity }) {
 if (!status) return null;
 return <span className={`nav-status is-${status}`}><span className="visually-hidden">{status === 'working' ? ': Pip is working' : ': ready to view'}</span></span>;
}
export function pageTitle(pathname: string) {
 if (pathname.startsWith('/settings/')) return settingsSections.find(item => item.href === pathname)?.label ?? 'Settings';
 if (pathname === '/settings') return 'Settings';
 if (pathname === '/profile/edit') return 'Edit profile';
 if (pathname === '/reviews') return 'Progress reviews';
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
const widthKey = 'elo-sidebar-width';
const minSide = 232;
const maxSide = 360;
const clampSide = (value: number) => Math.min(maxSide, Math.max(minSide, Math.round(value)));
function useSidebarWidth() {
 const [width, setWidth] = useState<number | null>(null);
 useEffect(() => {
  try {
   const stored = Number(window.localStorage.getItem(widthKey));
   if (Number.isFinite(stored) && stored > 0) setWidth(clampSide(stored));
  } catch {}
 }, []);
 const commit = (value: number | null) => {
  setWidth(value);
  try {
   if (value === null) window.localStorage.removeItem(widthKey);
   else window.localStorage.setItem(widthKey, String(value));
  } catch {}
 };
 return [width, setWidth, commit] as const;
}
function SideResizer({ width, onPreview, onCommit }: { width: number | null; onPreview: (value: number) => void; onCommit: (value: number | null) => void }) {
 const current = width ?? minSide;
 const drag = useRef<{ x: number; start: number } | null>(null);
 const down = (event: PointerEvent<HTMLDivElement>) => {
  if (event.button !== 0) return;
  event.currentTarget.setPointerCapture(event.pointerId);
  drag.current = { x: event.clientX, start: current };
 };
 const move = (event: PointerEvent<HTMLDivElement>) => {
  if (drag.current) onPreview(clampSide(drag.current.start + event.clientX - drag.current.x));
 };
 const up = (event: PointerEvent<HTMLDivElement>) => {
  if (!drag.current) return;
  const next = clampSide(drag.current.start + event.clientX - drag.current.x);
  drag.current = null;
  onCommit(next === minSide ? null : next);
 };
 const key = (event: KeyboardEvent<HTMLDivElement>) => {
  const step = event.key === 'ArrowRight' ? 16 : event.key === 'ArrowLeft' ? -16 : 0;
  if (!step) return;
  event.preventDefault();
  const next = clampSide(current + step);
  onCommit(next === minSide ? null : next);
 };
 return <div className="side-resizer" role="separator" aria-orientation="vertical" aria-label="Resize sidebar" aria-valuemin={minSide} aria-valuemax={maxSide} aria-valuenow={current} tabIndex={0}
  onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key} onDoubleClick={() => onCommit(null)}/>;
}
function WorkspaceStatus({ activity }: { activity: GoalActivity }) {
 const [, show] = useBanner();
 const previous = useRef(activity);
 useEffect(() => {
  if (previous.current === 'working' && activity === 'done') show('Your Career Goal is ready to view.', 'success', '/career-goal');
  previous.current = activity;
 }, [activity, show]);
 return null;
}

export function WorkspaceShell({ children }: { children: ReactNode }) {
 const { token } = useProfile();
 const [hadSession, setHadSession] = useState(false);
 useEffect(() => { if (token) setHadSession(true); }, [token]);
 return <BannerProvider key={token}><Shell>
  <WorkspaceGuard inShell hadSession={hadSession}>{children}</WorkspaceGuard>
 </Shell></BannerProvider>;
}

function Shell({ children }: { children: ReactNode }) {
 const pathname = usePathname();
 const [moreOpen, setMoreOpen] = useState(false);
 const moreButton = useRef<HTMLButtonElement>(null);
 const sidebar = useRef<HTMLElement>(null);
 const bar = useRef<HTMLDivElement>(null);
 const [notifOpen, setNotifOpen] = useState(false);
 const [sideWidth, setSideWidth, commitSideWidth] = useSidebarWidth();
 const notifOpener = useRef<HTMLElement | null>(null);
 useEffect(() => setMoreOpen(false), [pathname]);
 useEffect(() => {
  if (!moreOpen) return;
  const desktop = window.matchMedia('(min-width: 821px)');
  const switchToSidebar = () => {
   if (!desktop.matches) return;
   setMoreOpen(false);
   sidebar.current?.querySelector<HTMLElement>('[aria-current="page"]')?.focus();
  };
  desktop.addEventListener('change', switchToSidebar);
  return () => desktop.removeEventListener('change', switchToSidebar);
 }, [moreOpen]);
 useEffect(() => setNotifOpen(false), [pathname]);
 const closeMore = () => { moreButton.current?.focus(); setMoreOpen(false); };
 const isActive = (href: string) => matches(pathname, href);
 const home = sectionHome(pathname);
 const jobsPage = featureFlags.jobs && isActive('/jobs');
 const eventsPage = (featureFlags.eventHosting || featureFlags.eventDiscovery) && isActive('/events');
 const goHome = (event: MouseEvent<HTMLAnchorElement>) => {
  if (pathname !== home || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (window.location.search || window.location.hash) { window.history.pushState(null, '', home); window.dispatchEvent(new PopStateEvent('popstate')); }
  window.scrollTo?.({ top: 0 });
 };
 const { profile, account, mode, token, adminEnabled, signOut, loading, configError, loadError, sessionChecking, sessionError } = useProfile();
 const locked = Boolean(sessionChecking || sessionError);
 const gated = !!account?.legal_acceptance_required;
 const notifications = !locked && !gated && !!token;
 const [adminSession, setAdminSession] = useState<string>();
 useEffect(() => {
  setAdminSession(undefined);
  if (!adminEnabled || !notifications || !token) return;
  let previous: AbortController | undefined;
  let refresh: number | undefined;
  const check = () => {
   window.clearTimeout(refresh);
   previous?.abort();
   const controller = new AbortController();
   previous = controller;
   void checkAdminAccess(token, controller.signal).then(allowed => {
    if (controller.signal.aborted) return;
    setAdminSession(allowed ? token : undefined);
    if (allowed) refresh = window.setTimeout(check, 60_000);
   }).catch(() => { if (!controller.signal.aborted) setAdminSession(undefined); });
  };
  check();
  window.addEventListener('focus', check);
  return () => {
   window.clearTimeout(refresh);
   previous?.abort();
   window.removeEventListener('focus', check);
  };
 }, [adminEnabled, notifications, token]);
 const adminLink = adminEnabled && notifications && token && adminSession === token && <a href="/admin/" target="_blank" rel="noopener noreferrer"><Icon name="lock"/>Admin</a>;
 const [unread, setUnread] = useUnreadCount(token, notifications, notifOpen);
 const closeNotifications = () => { setNotifOpen(false); notifOpener.current?.focus(); };
 const toggleNotifications = (event: MouseEvent<HTMLButtonElement>) => {
  notifOpener.current = event.currentTarget;
  setNotifOpen(open => !open);
 };
 const bellLabel = unread > 0 ? `Notifications, ${unread} unread` : 'Notifications';
 const titleShown = useBarTitle(bar, gated ? '' : pathname);
 const { track, working } = useBackgroundActivity(notifications ? token : undefined, pathname);
 const goalActivity = useGoalActivity(account?.id, locked || gated ? null : token, pathname);
 const chatRoute = pathname.startsWith('/career-goal/chat') || pathname.startsWith('/career-goal/discovery');
 const status = statuses.find(s => s.id === profile?.occupational_status)?.label;
 const year = profile?.current_study_year && profile.school_category ? studyYearLabel(profile.school_category, profile.current_study_year) : null;
 const detail = loading ? 'Loading your background…' : configError || loadError ? 'Profile unavailable' : mode === 'google' && !token ? 'Sign in to get started' : [year || status, profile?.education.institution?.name].filter(Boolean).join(' · ') || 'Add your background';
 const profileLabel = account?.name ? `Open profile for ${account.name}` : 'Open your profile';
 const photo = useAccountPhoto(locked || gated ? null : token);
 const settingsMode = inSettings(pathname);
 const settingsLink = featureFlags.settings && <nav className="nav nav-settings" aria-label="Settings"><WorkspaceLink href="/settings" className={isActive('/settings') ? 'on' : ''} aria-current={isActive('/settings') ? 'page' : undefined}><Icon name="settings"/>Settings</WorkspaceLink></nav>;
 const profileRow = <><WorkspaceLink href="/profile" className="me" aria-current={isActive('/profile') ? 'page' : undefined} aria-label={profileLabel}>
   <AccountAvatar name={account?.name} photo={photo}/>
   <div><strong>{account?.name || 'Your workspace'}</strong><div className="small">{detail}</div></div>
  </WorkspaceLink>
  <button type="button" className="btn ghost sm" onClick={signOut}>Sign out</button></>;
 if (gated) return <>{children}</>;
 return <div className="app" style={sideWidth ? { '--sidebar-custom': `${sideWidth}px` } as CSSProperties : undefined}>
  <a href="#main-content" className="skip-link">Skip to content</a>
  <div ref={bar} className="workspace-topbar" hidden={locked} data-title={titleShown ? 'shown' : 'hidden'}>
   <WorkspaceLink href={home} className="brand" aria-label={`elo: back to ${pageTitle(home)}`} onClick={goHome}><BrandLogo compact decorative/></WorkspaceLink>
   <strong>{(jobsPage && section(pathname)?.tab) || pageTitle(pathname)}</strong>
   {(jobsPage || eventsPage || settingsMode || isActive('/roadmap')) &&
    <button type="button" className="phone-pip" aria-label="Open Pip" aria-haspopup="dialog" onClick={() => openPipChat(null)}>
     <Image src="/brand/pip-the-sprout.svg" alt="" width={44} height={44} unoptimized/>
    </button>}
   {notifications && <button type="button" className="workspace-topbar-bell" aria-label={bellLabel} aria-haspopup="dialog" aria-expanded={notifOpen} onClick={toggleNotifications}>
    <Icon name="bell"/>{unread > 0 && <span className="notif-dot" aria-hidden="true"/>}
   </button>}
   <WorkspaceLink href="/profile" className="workspace-topbar-me" aria-current={isActive('/profile') ? 'page' : undefined} aria-label={profileLabel}><AccountAvatar name={account?.name} photo={photo}/></WorkspaceLink>
  </div>
  <aside ref={sidebar} hidden={locked} inert={locked} className="side" aria-label="Workspace">
   <WorkspaceLink href={home} className="brand" aria-label={`elo: back to ${pageTitle(home)}`} onClick={goHome}><BrandLogo/></WorkspaceLink>
   {settingsMode ? <>
    <WorkspaceLink href="/dashboard" className="settings-back"><Icon name="chevronLeft"/>Back to app</WorkspaceLink>
    <p className="settings-side-title">Settings</p>
    <nav className="nav" aria-label="Settings sections"><SettingsNav pathname={pathname}/></nav>
    <div className="side-bottom"><PlanChip/>{profileRow}</div>
   </> : <>
    <nav className="nav" aria-label="Main navigation"><NavLinks pathname={pathname} items={nav} activity={goalActivity} working={working}/></nav>
    <nav className="nav nav-more" aria-label="More"><NavLinks pathname={pathname} items={more}/><PipChats/>{adminLink}</nav>
    <div className="side-bottom"><div className="side-foot">
     {notifications && <div className="nav nav-notifications"><button type="button" className="notif-toggle" aria-label={bellLabel} aria-haspopup="dialog" aria-expanded={notifOpen} onClick={toggleNotifications}>
     <Icon name="bell"/>Notifications{unread > 0 && <span className="notif-badge" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
    </button></div>}
     {settingsLink}</div>
     {profileRow}</div>
   </>}
   {!locked && <SideResizer width={sideWidth} onPreview={setSideWidth} onCommit={commitSideWidth}/>}
  </aside>
  <main id="main-content" tabIndex={-1}>{process.env.NEXT_PUBLIC_ELO_PRODUCTION !== '1' && <DevTools/>}<ActivityContext.Provider value={track}>{children}</ActivityContext.Provider></main>
  <nav className="workspace-tabbar" hidden={locked || chatRoute} aria-label="Main sections">
   <NavLinks pathname={pathname} items={tabs} activity={goalActivity} working={working} compact/>
   <button ref={moreButton} type="button" className={inMore.some(isActive) ? 'on' : ''} aria-current={inMore.some(isActive) ? 'true' : undefined} aria-haspopup="dialog" aria-expanded={moreOpen} data-tour="more" onClick={() => setMoreOpen(true)}><Icon name="more"/>More</button>
  </nav>
  {moreOpen && !locked && <MoreSheet onClose={closeMore}>
   <nav className="nav workspace-more-nav" aria-label="More pages"><NavLinks pathname={pathname} items={overflow}/><PipChats onOpen={closeMore}/>{adminLink}</nav>
   {settingsLink}
   <div className="workspace-more-account">{profileRow}</div>
  </MoreSheet>}
  {notifications && <><WorkspaceStatus activity={goalActivity}/><UnreadAnnouncer count={unread}/></>}
  {notifications && notifOpen && token && <NotificationsPanel token={token} onClose={closeNotifications} setUnread={setUnread}/>}
 </div>;
}
