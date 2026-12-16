import type { AppNotification, NotificationSection } from '@/lib/api/notifications';

export type Stack = { key: string; section: NotificationSection; items: AppNotification[] };
export type Group = { label: 'Today' | 'Earlier'; stacks: Stack[] };

export const sectionNames: Record<NotificationSection, string> = {
 roadmap: 'Roadmap', network: 'Network', pip_chats: 'Pip chats', calendar: 'Calendar', skills_profile: 'Skills Profile', career_goal: 'Career Goal',
};
export const sectionIcons: Record<NotificationSection, string | null> = {
 roadmap: 'road', network: 'people', pip_chats: null, calendar: 'cal', skills_profile: 'doc', career_goal: 'target',
};

const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' });
const older = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Singapore', weekday: 'short', hour: 'numeric', minute: '2-digit' });
const oldest = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const WEEK = 6 * 86_400_000;

export function groupNotifications(items: AppNotification[], now = Date.now()): Group[] {
 const today = day.format(now);
 const groups: Group[] = [];
 for (const item of items) {
  const time = Date.parse(item.created_at);
  const label = !Number.isNaN(time) && day.format(time) === today ? 'Today' : 'Earlier';
  let group = groups.find(entry => entry.label === label);
  if (!group) { group = { label, stacks: [] }; groups.push(group); }
  const last = group.stacks[group.stacks.length - 1];
  if (last && last.section === item.section) last.items.push(item);
  else group.stacks.push({ key: item.id, section: item.section, items: [item] });
 }
 return groups.sort((a, b) => (a.label === 'Today' ? -1 : 1) - (b.label === 'Today' ? -1 : 1));
}

export function relativeTime(value: string, now = Date.now()) {
 const time = Date.parse(value);
 if (Number.isNaN(time)) return '';
 const diff = now - time;
 if (diff < 60_000) return 'Just now';
 if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
 if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
 const text = (diff < WEEK ? older : oldest).format(time);
 return text.replace(/\s(AM|PM)$/i, ' $1').replace(/^(\w{3}),?\s/, '$1, ');
}

export function inAppPath(link: string) {
 if (!link.startsWith('/') || link.startsWith('//') || /[\\\s]/.test(link)) return null;
 return [...link].some(char => char.charCodeAt(0) < 32) ? null : link;
}
