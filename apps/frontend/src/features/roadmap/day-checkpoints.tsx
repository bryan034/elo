"use client";
import { Tick, type ViewContext } from './day-list';
import { orderedMilestones } from './roadmap-day';

export const Flag = ({ size = 11 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d="M5 22V3h11l-2 4 2 4H5" fill="currentColor" /></svg>;

export function checkpointsOn(context: ViewContext, day: string) {
 if (context.lockedWeek(day) !== null) return [];
 return orderedMilestones(context.plan).flatMap(milestone => (milestone.checkpoints || []).filter(item => item.date === day && item.title.trim()).map(checkpoint => ({ milestone, checkpoint })));
}

export function DayCheckpoints({ context, day }: { context: ViewContext; day: string }) {
 const { actions, frozen } = context;
 const items = checkpointsOn(context, day);
 if (!items.length) return null;
 return <ul className="rv-list rv-day-cps" aria-label="Checkpoints">
  {items.map(({ milestone, checkpoint }) => {
   const reached = !!checkpoint.reached_at;
   return <li key={`${milestone.id}:${checkpoint.key}`} className={`rv-task rv-cp-task${reached ? ' done' : ''}`}>
    <button type="button" className="rv-ck" aria-pressed={reached} aria-label={`${reached ? 'Mark not reached' : 'Mark reached'}: ${checkpoint.title}`} disabled={frozen} onClick={() => actions.reachCheckpoint(milestone, checkpoint.key, !reached)}>{reached && <Tick />}</button>
    <div className="rv-task-body">
     <div className="rv-ttl">{checkpoint.title}</div>
     <div className="rv-task-meta"><span className="rv-tag rv-cp-tag"><Flag size={12} />Checkpoint</span><span>{milestone.title}</span></div>
    </div>
   </li>;
  })}
 </ul>;
}
