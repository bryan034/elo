"use client";
import type { ReactNode } from 'react';
import { isDone } from './roadmap-day';
import { Expand, type FullScreen } from './task-timing';
import type { TaskEditor, ViewContext } from './day-list';

const Chevron = ({ left }: { left?: boolean }) => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={left ? 'm15 5-7 7 7 7' : 'm9 5 7 7-7 7'} /></svg>;

export function TaskNav({ position, total, step }: { position: number; total: number; step: (delta: 1 | -1) => void }) {
 return <div className="tm-nav" role="group" aria-label="Move between tasks">
  <button type="button" disabled={position <= 0} aria-label="Previous task" onClick={() => step(-1)}><Chevron left /><span>Previous</span></button>
  <span className="tm-nav-pos" role="status">{position >= total ? 'End' : `${position + 1} of ${total}`}</span>
  <button type="button" disabled={position >= total} aria-label="Next task" onClick={() => step(1)}><span>Next</span><Chevron /></button>
 </div>;
}

export function EndBar({ fullScreen, nav, onClose }: { fullScreen: FullScreen; nav: ReactNode; onClose: () => void }) {
 return <div className="tm-head"><div className="tm-bar">
  <span className="tm-lead">No more tasks</span>
  <span className="tm-end">
   {nav}
   <button className="rv-ico tm-expand" type="button" aria-label={fullScreen.on ? 'Exit full screen' : 'Full screen'} onClick={fullScreen.toggle}><Expand on={fullScreen.on} /></button>
   <button className="rv-ico tm-x" type="button" aria-label="Close" onClick={onClose}>×</button>
  </span>
 </div></div>;
}

export function EndOfTasks({ context, editor }: { context: ViewContext; editor: Pick<TaskEditor, 'close' | 'startNew'> }) {
 const { sessions, today, frozen, addFrozen, weekAction } = context;
 const finished = sessions.filter(isDone).length;
 const share = sessions.length ? Math.round(finished / sessions.length * 100) : 0;
 const planDisabled = !weekAction || weekAction.blocked;
 return <>
  <img src="/brand/pip-avatar.webp" width={72} height={72} alt="" />
  <h2>No more tasks after this</h2>
  <p>You’ve reached the end of your planned work. Add a task of your own, or plan the next stretch with Pip.</p>
  <div className="tm-end-meter" role="img" aria-label={`${finished} of ${sessions.length} planned tasks done`}><i style={{ width: `${share}%` }} /></div>
  <span className="tm-end-count">{finished} of {sessions.length} tasks done</span>
  <div className="tm-end-actions">
   <button type="button" className="rv-btn" disabled={addFrozen ?? frozen} onClick={() => editor.startNew(today)}>+ Add a task</button>
   {weekAction && <button type="button" className="rv-btn pri" disabled={planDisabled} aria-describedby={weekAction.reason ? 'tm-end-reason' : undefined} onClick={() => { editor.close(); weekAction.request(); }}>{weekAction.title}</button>}
  </div>
  {weekAction?.blocked && weekAction.reason && <p id="tm-end-reason">{weekAction.reason}</p>}
 </>;
}
