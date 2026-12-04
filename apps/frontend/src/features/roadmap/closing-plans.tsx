"use client";
import type { SkillLevel } from '@/lib/api/assessment';
import { shortLength } from './roadmap-day';
import type { ClosingPlan, ClosingStep, PlanGap, PlannedRoadmap } from './types';

type RoadmapTask = NonNullable<PlannedRoadmap['editable_tasks']>[number];

export const formatLevel = (level: number | null | undefined) => typeof level === 'number' ? String(Math.round(level * 10) / 10) : 'unrated';
export const levelRange = (plan: ClosingPlan) => `Baseline ${formatLevel(plan.baseline.level)} → target ${formatLevel(plan.target.level)}`;

export type TaskOrigin = { plan: ClosingPlan; step: ClosingStep; number: number; total: number };
/** The closing-plan step a roadmap task works on, from the task's `plan_ref` and `step_id`. */
export function taskOrigin(roadmap: PlannedRoadmap, taskId: string): TaskOrigin | null {
 const task = roadmap.editable_tasks?.find(item => item.id === taskId);
 if (!task?.plan_ref || !task.step_id) return null;
 const plan = roadmap.closing_plans?.find(item => item.ref === task.plan_ref);
 const index = plan ? plan.steps.findIndex(step => step.id === task.step_id) : -1;
 return plan && index >= 0 ? { plan, step: plan.steps[index], number: index + 1, total: plan.steps.length } : null;
}
export const originText = ({ plan, step, number, total }: TaskOrigin) => `${plan.name} · Step ${number} of ${total}, ${step.title}`;

const stepTasks = (roadmap: PlannedRoadmap, plan: ClosingPlan, step: ClosingStep): RoadmapTask[] =>
 (roadmap.editable_tasks || []).filter(task => !task.removed && task.plan_ref === plan.ref && task.step_id === step.id);
const stepFinished = (tasks: RoadmapTask[]) => tasks.length > 0 && tasks.every(task => task.status === 'completed');

function currentLevel(plan: ClosingPlan, levels: SkillLevel[] | null | undefined) {
 if (plan.kind !== 'job_skill' || !levels) return null;
 const name = plan.name.trim().toLowerCase();
 const match = levels.find(item => plan.canonical_skill_id ? item.canonical_skill_id === plan.canonical_skill_id : item.name.trim().toLowerCase() === name);
 return typeof match?.level === 'number' ? match.level : null;
}

/** Closing plans for the given gaps, matched by `plan.ref === gap.requirement_ref`, in gap order. */
export function plansForGaps(roadmap: PlannedRoadmap, gaps: PlanGap[]): ClosingPlan[] {
 const plans: ClosingPlan[] = [];
 for (const gap of gaps) {
  const plan = gap.requirement_ref ? roadmap.closing_plans?.find(item => item.ref === gap.requirement_ref) : undefined;
  if (plan && !plans.includes(plan)) plans.push(plan);
 }
 return plans;
}

export function ClosingPlans({ roadmap, gaps, levels }: { roadmap: PlannedRoadmap; gaps: PlanGap[]; levels?: SkillLevel[] | null }) {
 const plans = plansForGaps(roadmap, gaps);
 if (!plans.length) return null;
 return <div className="rv-plans">{plans.map(plan => <ClosingPlanView key={plan.ref} roadmap={roadmap} plan={plan} now={currentLevel(plan, levels)} />)}</div>;
}

function ClosingPlanView({ roadmap, plan, now }: { roadmap: PlannedRoadmap; plan: ClosingPlan; now: number | null }) {
 const steps = plan.steps.map(step => { const tasks = stepTasks(roadmap, plan, step); return { step, tasks, finished: stepFinished(tasks) }; });
 const current = steps.findIndex(entry => !entry.finished);
 const finished = steps.filter(entry => entry.finished).length;
 const interview = plan.kind === 'interview_preparation';
 return <section className="rv-plan" aria-label={`How to close ${plan.name}`}>
  <div className="rv-plan-head">
   <h3>{plan.name}</h3><span className={`rv-tag${interview ? ' am' : ' sk'}`}>{interview ? 'Interview prep' : 'Job skill'}</span>
   <p className="rv-plan-levels">{levelRange(plan)}{now !== null ? ` · now ${formatLevel(now)}` : ''}</p>
  </div>
  <div className="rv-bar thin" role="progressbar" aria-label={`${plan.name}: ${finished} of ${steps.length} steps done`} aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={finished}><i style={{ width: `${finished / steps.length * 100}%` }} /></div>
  <div className="rv-plan-sides">
   <div className="rv-plan-box"><p className="rv-lab">Where you start</p><p>{plan.baseline.summary}</p></div>
   <div className="rv-plan-box"><p className="rv-lab">{interview ? 'What the round expects' : 'What the role expects'}</p><p>{plan.target.summary}</p></div>
  </div>
  <ol className="rv-plan-steps">{steps.map(({ step, tasks, finished: done }, index) => <li key={step.id} className={`rv-plan-step${index === current ? ' current' : ''}${done ? ' done' : ''}`} aria-current={index === current ? 'step' : undefined}>
   <div className="rv-plan-step-head"><strong>Step {index + 1}: {step.title}</strong>{step.level_after !== null && <span className="rv-tag">→ L{step.level_after}</span>}</div>
   <p className="rv-note">Done when: {step.done_when}</p>
   <ul className="rv-plan-tasks" aria-label={`Tasks for step ${index + 1}`}>
    {tasks.length ? tasks.map(task => { const complete = task.status === 'completed';
     return <li key={task.id} className={complete ? 'done' : undefined}><span aria-hidden="true">{complete ? '●' : '○'}</span><span>{task.title}<span className="rv-vh">{complete ? ', done' : ', not done'}</span></span></li>; })
     : step.tasks.map(task => <li key={task.id}><span aria-hidden="true">○</span><span>{task.title}<small>{shortLength(task.est_minutes)} · not scheduled yet</small></span></li>)}
   </ul>
   {step.proves_example && <span className="rv-tag sk rv-proves">Proves: {step.proves_example}</span>}
  </li>)}</ol>
 </section>;
}
