import Link from 'next/link';
import type { Comparison } from '@/features/assessment/comparison';
import { ReadyBanner } from '@/features/assessment/ready-banner';
import { friendlyOperationError } from '@/lib/errors';
import type { Planner } from './types';

const messages = {
 goal: ['Your career goal has changed', 'This roadmap was designed for a different career goal.'],
 cv: ['Your CV has changed', 'This roadmap was based on an earlier CV.'],
 skills: ['Your skills have changed', 'This roadmap doesn’t include your latest skills.'],
};

export function RoadmapBanner({ evaluation, outdated, planner, frozen, canRefresh, regenerate, refresh }: {
 evaluation: Comparison; outdated: Planner['outdated']; planner: Planner; frozen: boolean; canRefresh: boolean;
 regenerate: () => void; refresh: () => void;
}) {
 const { current, context, phase, error } = evaluation;
 const status = current?.evaluation;
 const refined = planner.goal_alignment?.status === 'refined';
 if (error || status?.freshness === 'unavailable') {
  if (!outdated && !refined && !status) return null;
  return <ReadyBanner pose="thinking" title="Unable to verify your skill evaluation" description={error}
   action={<button className="go" onClick={evaluation.retry}>Check evaluation</button>}/>;
 }
 if (phase === 'updating' || status?.processing === 'evaluating') {
  return <ReadyBanner pose="thinking" title="Pip is evaluating your skills" description="You can leave this page and come back later."
   action={<span className="ws-ready-spinner" role="status" aria-label="Evaluating skills"/>}/>;
 }
 if (!status || phase === 'loading') return null;
 const changes = status.goal_changes ?? [];
 const first = status.freshness === 'missing';
 const failed = status.processing === 'failed';
 const needsEvaluation = first || status.freshness === 'outdated' || changes.length > 0;
 if (needsEvaluation && context?.cv_reviewed === false) {
  return <ReadyBanner pose="outdated" title="Finish your CV review" description="Review your CV before evaluating your skills."
   action={<Link className="go" href="/cv">Finish CV review</Link>}/>;
 }
 if (needsEvaluation) {
  const partial = !first && changes.length > 0 && changes.filter(change => change.change !== 'removed').length <= 8;
  const [title, description] = first ? ['Your skills are ready to evaluate', undefined]
   : outdated ? messages[outdated] : ['Your skill evaluation is outdated', 'Update your evaluation to include the latest changes.'];
  const disabled = frozen || evaluation.busy || !context?.ready || context.research_pending || !context.model_available || !!current?.operation?.retry_after;
  return <ReadyBanner pose={first ? 'thumbs-up' : 'outdated'} title={title}
   description={failed ? <span role="alert">{friendlyOperationError(current?.operation?.error, 'Your evaluation did not finish. Please try again.')}</span> : description}
   action={<button className="go" disabled={disabled} onClick={() => void (partial ? evaluation.refreshRequirements() : evaluation.compare())}>
    {first ? 'Evaluate skills' : partial ? 'Update changed skills' : 'Update evaluation'}
   </button>}/>;
 }
 if (outdated) {
  const [title, description] = messages[outdated];
  return <ReadyBanner label="Roadmap out of date" pose="outdated" title={title} description={description}
   action={<button className="go" disabled={frozen} onClick={regenerate}>Regenerate roadmap</button>}/>;
 }
 if (!refined) return null;
 return <ReadyBanner pose="outdated" title="Your career goal skills have changed"
  description={planner.goal_alignment?.changes.map(change => `${change.name} ${change.change === 'edited' ? 'changed' : change.change}`).join(' · ')}
  action={!!planner.refreshable_sessions && <button className="go" disabled={frozen || !canRefresh} onClick={refresh}>Update upcoming sessions</button>}/>;
}
