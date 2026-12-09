import type { ReactNode } from 'react';

const icons = {
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  calendar: <><rect x="4" y="5" width="16" height="15" rx="3" /><path d="M8 3v4M16 3v4M4 10h16" /></>,
  repeat: <><path d="M17 3l3 3-3 3" /><path d="M4 11V9a3 3 0 0 1 3-3h13" /><path d="M7 21l-3-3 3-3" /><path d="M20 13v2a3 3 0 0 1-3 3H4" /></>,
};

export type ScheduleIcon = keyof typeof icons;

export function ScheduleField({ label, icon, suffix, hint, span, children }: { label: string; icon?: ScheduleIcon; suffix?: ReactNode; hint?: ReactNode; span?: boolean; children: ReactNode }) {
  return <div className={span ? 'schedule-field schedule-span' : 'schedule-field'}>
    <span className="schedule-label">{label}</span>
    {icon ? <span className="schedule-box">
      <svg className="schedule-icon" viewBox="0 0 24 24" aria-hidden="true">{icons[icon]}</svg>
      {children}
      {suffix}
    </span> : children}
    {hint}
  </div>;
}
