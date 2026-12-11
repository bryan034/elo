import { addDays, shortDate, weekdayName } from './roadmap-calendar';
import { isDone, listOrder, shortLength, timeRange } from './roadmap-day';
import type { Session } from './types';
import './next-study-day.css';

type Props = { sessions: Session[]; day: string; today: string; lockedWeek: (date: string) => number | null; onDay: (date: string) => void; onTask: (session: Session) => void };

export function NextStudyDay({ sessions, day, today, lockedWeek, onDay, onTask }: Props) {
 const after = day > today ? day : today;
 const ahead = sessions.filter(item => item.date > after && !isDone(item) && lockedWeek(item.date) === null).sort((a, b) => a.date.localeCompare(b.date) || listOrder(a, b));
 const date = ahead[0]?.date;
 return <section className="next-day" aria-label="Next study day">
  <h2>Next study day</h2>
  {date ? <>
   <button type="button" className="next-day-date" onClick={() => onDay(date)}>{date === addDays(today, 1) ? 'Tomorrow' : weekdayName(date)}, {shortDate(date)}</button>
   <ul>{ahead.filter(item => item.date === date).map(item => <li key={item.id}><button type="button" onClick={() => onTask(item)}>
    <strong>{item.title}</strong>{' '}<span>{item.start_time ? timeRange(item) : 'Anytime'} · {shortLength(item.duration_minutes)}</span>
   </button></li>)}</ul>
  </> : <p>Nothing else is scheduled.</p>}
 </section>;
}
