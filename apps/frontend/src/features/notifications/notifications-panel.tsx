'use client';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Banner, useBanner } from '@/components/ui/banner';
import { CardSkeleton } from '@/components/ui/workspace-ui';
import { Icon } from '@/components/ui/icon';
import {
 clearAllNotifications, clearNotificationSection, deleteNotification, listNotifications, markAllNotificationsRead, markNotificationRead,
 type AppNotification, type NotificationSection,
} from '@/lib/api/notifications';
import { groupNotifications, inAppPath, relativeTime, sectionIcons, sectionNames, type Stack } from './grouping';
import { useSwipeClose } from '@/components/ui/use-swipe-close';
import '@/styles/notifications.css';

const UNDO_MS = 5000;

function XMark() {
 return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>;
}

function Tile({ section, count }: { section: NotificationSection; count?: number }) {
 const icon = sectionIcons[section];
 return <span className="notif-tile" aria-hidden="true">
  {icon ? <Icon name={icon}/> : <Image src="/brand/pip-avatar.webp" alt="" width={42} height={42} unoptimized/>}
  {count ? <span className="notif-count">{count}</span> : null}
 </span>;
}

type BubbleProps = {
 item: AppNotification; count?: number; disabled: boolean; clearLabel: string;
 onPress: () => void; onClear: () => void; showAction: boolean; onAction: () => void;
};

function Bubble({ item, count, disabled, clearLabel, onPress, onClear, showAction, onAction }: BubbleProps) {
 const unread = !item.read_at;
 return <div className={`notif-it${count ? ' is-stack' : ''}`}>
  <div className="notif-inner">
   <button type="button" className="notif-x" disabled={disabled} aria-label={clearLabel} onClick={onClear}><XMark/></button>
   <div className={`notif-b${unread ? ' is-unread' : ''}`}>
    <Tile section={item.section} count={count}/>
    <div className="notif-text">
     <button type="button" className="notif-main" aria-expanded={count ? false : undefined} onClick={onPress}>
      <span className="notif-top">
       <strong>{unread && <span className="visually-hidden">Unread: </span>}{item.title}</strong>
       <time dateTime={item.created_at}>{relativeTime(item.created_at)}</time>
      </span>
      {item.body && <span className="notif-body">{item.body}</span>}
      {count ? <span className="visually-hidden">{`, ${count} ${sectionNames[item.section]} notifications. Press to expand.`}</span> : null}
     </button>
     {showAction && item.action_label && <button type="button" className="notif-act" onClick={onAction}>{item.action_label}</button>}
    </div>
   </div>
  </div>
 </div>;
}

export function NotificationsPanel({ token, onClose, setUnread }: {
 token: string; onClose: () => void; setUnread: Dispatch<SetStateAction<number>>;
}) {
 const router = useRouter();
 const titleId = useId();
 const panel = useRef<HTMLDivElement>(null);
 useSwipeClose(panel, close);
 const [items, setItems] = useState<AppNotification[] | null>(null);
 const [unavailable, setUnavailable] = useState(false);
 const [attempt, setAttempt] = useState(0);
 const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
 const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
 const [marking, setMarking] = useState(false);
 const [banner, show] = useBanner();
 const [clearing, setClearing] = useState(false);
 const staged = useRef<{ timer: number; commit: () => void } | null>(null);
 const removing = leaving.size > 0;
 function close() {
  staged.current?.commit();
  onClose();
 }
 useEffect(() => () => window.clearTimeout(staged.current?.timer), []);
 const groups = useMemo(() => groupNotifications((items ?? []).filter(item => !leaving.has(item.id))), [items, leaving]);

 useEffect(() => {
  const abort = new AbortController();
  setUnavailable(false);
  setItems(null);
  listNotifications(token, abort.signal).then(
   list => { if (!abort.signal.aborted) { setItems(list.items); setUnread(list.unread_count); } },
   () => { if (!abort.signal.aborted) { setUnavailable(true); } },
  );
  return () => abort.abort();
 }, [token, setUnread, attempt]);

 useEffect(() => panel.current?.focus(), []);

 function remove(targets: AppNotification[], call: () => Promise<void>) {
  if (!targets.length || removing || marking || staged.current) return;
  const ids = new Set(targets.map(target => target.id));
  const unread = targets.filter(target => !target.read_at).length;
  setLeaving(ids);
  panel.current?.focus();
  const commit = async () => {
   if (!staged.current) return;
   window.clearTimeout(staged.current.timer);
   staged.current = null;
   setClearing(true);
   try {
    await call();
    setItems(current => current && current.filter(item => !ids.has(item.id)));
    setUnread(count => Math.max(0, count - unread));
   } catch {
    show('Couldn’t clear notifications. Try again.', 'error');
   } finally {
    setLeaving(new Set());
    setClearing(false);
   }
  };
  staged.current = { timer: window.setTimeout(commit, UNDO_MS), commit };
 }

 function undo() {
  if (!staged.current) return;
  window.clearTimeout(staged.current.timer);
  staged.current = null;
  setLeaving(new Set());
  panel.current?.focus();
 }

 const removeOne = (item: AppNotification) => remove([item], () => deleteNotification(item.id, token));
 const removeSection = (section: NotificationSection) => remove((items ?? []).filter(item => item.section === section), () => clearNotificationSection(section, token));
 const removeAll = () => remove(items ?? [], () => clearAllNotifications(token));

 async function markAll() {
  setMarking(true);
  try {
   await markAllNotificationsRead(token);
   const read_at = new Date().toISOString();
   setItems(current => current?.map(item => item.read_at ? item : { ...item, read_at }) ?? null);
   setUnread(0);
   show('All notifications marked as read');
  } catch {
   show('Could not mark notifications as read. Try again.', 'error');
  } finally {
   setMarking(false);
  }
 }

 function open(item: AppNotification) {
  if (!item.read_at) {
   setItems(current => current && current.map(entry => entry.id === item.id ? { ...entry, read_at: new Date().toISOString() } : entry));
   setUnread(count => Math.max(0, count - 1));
   markNotificationRead(item.id, token).catch(() => {
    setUnread(count => count + 1);
    setItems(current => current && current.map(entry => entry.id === item.id ? { ...entry, read_at: null } : entry));
    show('Couldn’t mark this notification as read.', 'error');
   });
  }
  const path = inAppPath(item.link);
  close();
  if (path) router.push(path);
 }

 const toggle = (key: string, on: boolean) => setExpanded(current => {
  const next = new Set(current);
  if (on) next.add(key); else next.delete(key);
  return next;
 });

 function renderStack(stack: Stack) {
  const { section } = stack;
  const first = stack.items[0];
  if (stack.items.length === 1) {
   return <Bubble key={stack.key} item={first} disabled={removing} clearLabel={`Clear notification: ${first.title}`}
    onPress={() => open(first)} onClear={() => removeOne(first)} showAction onAction={() => open(first)}/>;
  }
  if (!expanded.has(stack.key)) {
   return <Bubble key={stack.key} item={first} count={stack.items.length} disabled={removing}
    clearLabel={`Clear all ${sectionNames[section]} notifications`} onPress={() => toggle(stack.key, true)}
    onClear={() => removeSection(section)} showAction={false} onAction={() => open(first)}/>;
  }
  return <div key={stack.key} className="notif-stack">
   <div className="notif-sech">
    <b>{sectionNames[section]}</b>
    <button type="button" className="notif-less" onClick={() => toggle(stack.key, false)}>Show less</button>
    <button type="button" className="notif-round" disabled={removing} aria-label={`Clear all ${sectionNames[section]} notifications`} onClick={() => removeSection(section)}><XMark/></button>
   </div>
   {stack.items.map(item => <Bubble key={item.id} item={item} disabled={removing} clearLabel={`Clear notification: ${item.title}`}
    onPress={() => open(item)} onClear={() => removeOne(item)} showAction onAction={() => open(item)}/>)}
  </div>;
 }

 function keys(event: React.KeyboardEvent) {
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
  if (event.key !== 'Tab') return;
  const focusable = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []);
  if (!focusable.length) { event.preventDefault(); return; }
  const index = focusable.indexOf(document.activeElement as HTMLElement);
  if (index === -1 || (event.shiftKey && index === 0) || (!event.shiftKey && index === focusable.length - 1)) {
   event.preventDefault();
   focusable[event.shiftKey ? focusable.length - 1 : 0].focus();
  }
 }

 const empty = items !== null && items.length === 0;
 return <div className="notif-veil" onClick={event => { if (event.target === event.currentTarget) close(); }}>
  <div ref={panel} className="notif-panel" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={keys}>
   <div className="notif-head">
    <h2 id={titleId}>Notifications</h2>
    {!empty && items !== null && <button type="button" className="notif-clear" aria-label="Clear all notifications" disabled={removing || marking} onClick={removeAll}><XMark/><span>Clear all</span></button>}
    <button type="button" className="notif-close" aria-label="Close notifications" onClick={close}><Icon name="chevron"/></button>
   </div>
   {unavailable && <div className="notif-empty" role="alert">
    <p>Notifications could not be loaded.</p>
    <button type="button" className="notif-act" onClick={() => setAttempt(value => value + 1)}>Retry</button>
   </div>}
   {banner}
   {removing && <Banner tone="info" message={clearing ? 'Clearing notifications…' : leaving.size === 1 ? 'Notification hidden' : 'Notifications hidden'}>
    {!clearing && <button type="button" onClick={undo}>Undo</button>}
   </Banner>}
   {!unavailable && items === null && <div className="notif-list"><CardSkeleton label="Loading notifications" lines={5}/></div>}
   {empty && <div className="notif-empty">
    <Image src="/brand/pip-avatar.webp" alt="" width={60} height={60} unoptimized/>
    <strong>You're all caught up</strong>
    <p>Pip will tell you here when a week is ready or someone replies.</p>
   </div>}
   {items !== null && !empty && <div className="notif-list" inert={marking}>
    {items.some(item => !leaving.has(item.id) && !item.read_at) && <button className="notif-clear" type="button" aria-busy={marking} disabled={marking || removing} onClick={() => void markAll()}>Mark all as read</button>}
    {groups.map(group => <div key={group.label} className="notif-group" role="group" aria-label={group.label}>
     <h3 className="notif-grp">{group.label}</h3>
     {group.stacks.map(renderStack)}
    </div>)}
   </div>}
  </div>
 </div>;
}
