"use client";
import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { openPipChat } from '@/components/layout/pip-chat-events';
import { Icon } from '@/components/ui/icon';
import { longWeekday } from '@/features/roadmap/roadmap-calendar';
import { startSessionTimer } from '@/features/roadmap/task-timer';
import type { Planner } from '@/features/roadmap/types';
import { pipShown, usePreference } from '@/lib/preferences';
import { duration, longDay, planWeek, shortDate, type HomeSession, type todayPlan } from './home-data';

export const sessionHref = (item: HomeSession) => `/roadmap?view=day&date=${item.date}&task=${encodeURIComponent(item.id)}`;
export function sessionTime(time: string | null, format: Planner['config']['time_format']) {
 if (!time) return 'Anytime';
 if (format === '24h') return time;
 const [hour, minute] = time.split(':').map(Number);
 return `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'am' : 'pm'}`;
}

export function PhoneToday({ planner, day, firstName, children }: {
 planner: Planner; day: ReturnType<typeof todayPlan>; firstName?: string; children: ReactNode;
}) {
 const showPip = usePreference(pipShown, false);
 const today = planner.runway.resolved.today;
 const hour = new Date().getHours();
 const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
 const session = day.items.find(item => !item.done);
 const plan = planner.active!;
 const weeks = planner.runway.calendar?.weeks;
 const week = planWeek(plan.first_planning_week ?? planner.runway.resolved.start_date, today, weeks);
 const milestone = plan.milestones.find(item => item.key === session?.milestoneKey)
  ?? plan.milestones.find(item => item.projected_start <= today && today <= item.projected_end);
 const total = day.items.length;
 return <article className="phone-today" aria-labelledby="home-hi" data-tour="home-today">
  <header>
   <time dateTime={today}>{longWeekday(today)}, {longDay(today)}</time>
   <h1 id="home-hi">{greeting}{firstName && `, ${firstName}`}</h1>
  </header>
  <section className="phone-next" aria-labelledby="phone-next-title">
   <div className="phone-next-copy">
    <span className="phone-next-label">{session ? 'Up next' : 'Today'}</span>
    <h2 id="phone-next-title">{session?.title ?? (total ? 'You’re done for today' : 'Rest day')}</h2>
    {session ? <>
     <div className="phone-next-time">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
      {sessionTime(session.startTime, planner.config.time_format)}<span>{duration(session.minutes)}</span>
     </div>
     <Link className="phone-start" href={sessionHref(session)} onNavigate={() => startSessionTimer(session.id)}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3 2a1 1 0 0 1 1.5-.85l10 6a1 1 0 0 1 0 1.7l-10 6A1 1 0 0 1 3 14Z"/></svg>
      Start session
     </Link>
    </> : <>
     <p role="status">{total ? `${duration(day.doneMinutes)} studied` : 'Nothing is planned for today.'}</p>
     {day.next && <Link className="phone-following" href={sessionHref(day.next)}>Next on {shortDate(day.next.date)}: {day.next.title}</Link>}
    </>}
   </div>
   {showPip && <button className="phone-pip" type="button" aria-label="Open Pip" aria-haspopup="dialog" onClick={() => openPipChat(null)}>
    <Icon name="spark"/>
    <Image src="/brand/pip-the-sprout.svg" alt="" width={132} height={132} unoptimized />
   </button>}
  </section>
  {total > 0 && <div className="phone-plan-heading">
   <h2>Today’s plan</h2>
   <span><svg width="20" height="20" viewBox="0 0 24 24" fill="none" strokeWidth="3.5" aria-hidden="true">
    <circle cx="12" cy="12" r="9" stroke="var(--line)"/>
    <circle cx="12" cy="12" r="9" stroke="var(--mint)" pathLength={total} strokeDasharray={`${day.done} ${total}`} transform="rotate(-90 12 12)"/>
   </svg>{day.done} of {total} done</span>
  </div>}
  {children}
  <Link href="/roadmap?view=milestones" className="phone-milestone">
   <Icon name="road"/>
   <span><strong>{milestone?.title.trim() || 'Roadmap'}</strong>{week && weeks ? `Week ${week} of ${weeks} on your roadmap` : 'View milestones'}</span>
   <Icon name="chevron"/>
  </Link>
 </article>;
}
