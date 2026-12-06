"use client";
import Link from 'next/link';
import {useEffect, useState, type ReactNode} from 'react';
import {cvApi} from '@/lib/api/cv';
import type {InterviewProgress, InterviewTopic} from './types';

type InterviewStatus = InterviewProgress['status'];
import { Icon } from '@/components/ui/icon';
import { PipWorking } from '@/components/ui/pip-chat';
import { Skeleton, SkeletonLine } from '@/components/ui/workspace-ui';
import { formatDate } from '@/lib/format';
import { useComparison } from '@/features/assessment/comparison';
import { currentTask, TaskChecklist } from '@/components/ui/processing-card';
import type { CvDetail, CvSummary } from './types';

export function FirstUploadNextSteps() {
 const steps: [string, string][] = [
  ['Pip reads your CV', 'Usually takes a minute or two. You can leave this page while Pip works.'],
  ['You see what it found', 'Your experiences and skills are listed in one place.'],
  ['You answer a few questions', 'Short questions about what you did yourself, so your skills are accurate.'],
 ];
 return <aside className="skills-first-side">
  <section className="card" aria-labelledby="skills-next-title">
   <h2 id="skills-next-title">What happens next</h2>
   <ol className="skills-next-steps">{steps.map(([title, text], index) => <li key={title}><span className="skills-next-num" aria-hidden="true">{index + 1}</span><span><strong>{title}</strong><span>{text}</span></span></li>)}</ol>
  </section>
  <p className="skills-first-note"><Icon name="warn"/><span>Until you add a CV, Pip can’t generate a roadmap, and job matches won’t show which skills you already have.</span></p>
 </aside>;
}

export function SkillsProcessing({token, title, cv, busy, cancel, review, later}: {token?: string; title: ReactNode; cv: CvSummary; busy: boolean; cancel: () => void; review?: () => void; later?: () => void}) {
 const comparison = useComparison(token, `processing:${cv.id}`);
 const goalRole = comparison.context?.goal?.role;
 const step = currentTask(cv.tasks ?? []);
 const name = cv.display_name ?? cv.file_name;
 return <div className="skills-home skills-run">
  <header className="skills-hero skills-hero-compact"><div className="skills-hero-copy is-stacked">{title}
   <p className="skills-hero-line">Pip is reading your CV. Your skills will be compared with {goalRole ? <Link href="/career-goal">{goalRole}</Link> : 'your Career Goal'} once it’s done.</p>
  </div></header>
  <section className="card skills-run-card" aria-labelledby="skills-read-title" aria-busy={cv.status === 'queued' || cv.status === 'processing'}>
   <div className="skills-run-file">
    <Icon name="doc"/>
    <div><h2 id="skills-read-title">{name}</h2><p>Uploaded {formatDate(cv.created_at)}</p></div>
    <span className="skills-run-actions">{review && <button type="button" className="btn sm" disabled={busy} onClick={review}>Open review</button>}{later && <button type="button" className="btn sm" disabled={busy} onClick={later}>Save and review later</button>}<button type="button" className="btn sm" disabled={busy} onClick={cancel}>Cancel upload</button></span>
   </div>
   <div className="skills-run-body">
    <p role="status">{step ? `Step ${step.step} of ${step.total} · ${step.task.label}` : 'Reading your CV'}</p>
    <div className="skills-run-pip">
     <PipWorking/>
     <p className="skills-run-note">You can leave this page. Pip keeps reading your CV, and your Skills Profile will be here when it’s done.</p>
    </div>
   </div>
  </section>
 </div>;
}

export function ReviewComplete({cv}: {cv: CvDetail | null}) {
 if (!cv) return null;
 const summary = cv.review_summary;
 const answered = summary?.answered_questions ?? 0, experiences = summary?.experiences ?? 0;
 const changes = summary ? [[summary.skills_added, 'added'], [summary.skills_corrected, 'corrected'], [summary.skills_removed, 'removed']]
  .filter(([count]) => Number(count) > 0).map(([count, verb]) => verb === 'added' ? `added ${count} ${count === 1 ? 'skill' : 'skills'}` : `${verb} ${count}`) : [];
 const joined = changes.length > 1 ? `${changes.slice(0, -1).join(', ')} and ${changes[changes.length - 1]}` : changes[0];
 return <section className="ws-status ok" aria-labelledby="skills-complete-title">
  <span className="ws-okdot" aria-hidden="true">✓</span>
  <p><b><span id="skills-complete-title">Your CV review is complete</span>.</b> {answered ? `You answered ${answered} ${answered === 1 ? 'question' : 'questions'} across ${experiences} ${experiences === 1 ? 'experience' : 'experiences'}.${joined ? ` From your answers, Pip ${joined}.` : ' Your skills reflect your answers.'}` : 'Your skills reflect the review you completed with Pip.'}</p>
  <Link className="go" href="/roadmap">Generate roadmap</Link><Link className="lnk" href="/jobs">Search jobs</Link>
 </section>;
}

export function useReviewTopics(token: string | undefined, cvId: string | null, version: string) {
 const [state, setState] = useState<{key: string; topics: InterviewTopic[] | null; status: InterviewStatus | null; failed: boolean} | null>(null);
 const key = `${cvId}:${version}`;
 useEffect(() => {
  if (!token || !cvId) return;
  const controller = new AbortController();
  (async () => {
   try {
    const {conversations} = await cvApi.conversations(cvId, token, controller.signal);
    const current = [...conversations].sort((a, b) => Number(a.read_only) - Number(b.read_only) || b.updated_at.localeCompare(a.updated_at))[0];
    const interview = current ? (await cvApi.conversation(current.id, token, controller.signal)).interview ?? null : null;
    if (!controller.signal.aborted) setState({key, topics: interview?.topics ?? null, status: interview?.status ?? null, failed: false});
   } catch { if (!controller.signal.aborted) setState({key, topics: null, status: null, failed: true}); }
  })();
  return () => controller.abort();
 }, [token, cvId, key]);
 return state?.key === key ? state : null;
}

const lockIcon = <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3"/></svg>;

const coveredTopic = (status: string) => ['reviewed', 'reviewed_with_gaps', 'deferred'].includes(status);

export function reviewFinishing(review: {topics: InterviewTopic[] | null; status: InterviewStatus | null} | null) {
 if (!review) return false;
 if (review.status === 'reviewed' || review.status === 'reviewed_with_gaps') return true;
 return Boolean(review.topics?.length && review.topics.every(topic => coveredTopic(topic.status)));
}

export function ReviewFinishing({cv, review}: {cv: CvDetail; review: () => void}) {
 const [slow, setSlow] = useState(false);
 useEffect(() => { const timer = setTimeout(() => setSlow(true), 30000); return () => clearTimeout(timer); }, []);
 return <section className="card skills-run-card" aria-labelledby="skills-finishing-title" aria-busy="true">
  <div className="skills-run-file">
   <Icon name="doc"/>
   <div><h2 id="skills-finishing-title">{cv.display_name ?? cv.file_name}</h2><p>Every topic is reviewed or skipped</p></div>
  </div>
  <div className="skills-run-body">
   <TaskChecklist label="Review progress" tasks={[{id: 'apply', label: 'Finishing your review', detail: 'Applying your answers', status: 'running'}]}/>
   <div className="skills-run-pip">
    <PipWorking/>
    <p role="status" className="skills-run-note">{slow ? 'This is taking longer than usual. An answer may need attention. You can leave this page and return to check your review.' : 'You can leave this page. Pip keeps applying your answers, and your skills will be here when it’s done.'}</p>
    {slow && <button type="button" className="btn ghost sm" onClick={review}>Open review</button>}
   </div>
  </div>
 </section>;
}

export function ReviewNotFinished({reviewTopics, goalRole, review, saveCv, savingCv, pending}: {
 reviewTopics: ReturnType<typeof useReviewTopics>; goalRole?: string; review: () => void;
 saveCv: () => void; savingCv: boolean; pending: boolean;
}) {
 const topics = reviewTopics?.topics ?? [];
 const remaining = topics.filter(topic => !coveredTopic(topic.status));
 const done = topics.length - remaining.length;
 const skipped = topics.filter(topic => topic.status === 'deferred').length;
 const current = remaining.find(topic => topic.status === 'current');
 const upcoming = current ? [current, ...remaining.filter(topic => topic !== current)] : remaining;
 const started = done > 0 || Boolean(current);
 return <div className="skills-home skills-unfinished">
  <section className="card skills-unfinished-hero" aria-labelledby="skills-unfinished-title">
   <div className="skills-unfinished-top">
    <p><span className="skills-unfinished-badge"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 8v5M12 16.5v.01M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18"/></svg>Review not finished</span></p>
    <h2 id="skills-unfinished-title">Finish your CV review to build your profile</h2>
    <p className="skills-unfinished-copy">Pip has read your CV, but your skills aren’t added until you’ve reviewed each topic, or skipped the ones you want to accept as written. Roadmap and Search Jobs unlock when you’re done.</p>
    <div className="skills-unfinished-actions">
     <button type="button" className="btn pri" onClick={review}>{started ? 'Continue review' : 'Start review'}</button>
     <button type="button" className="btn ghost" disabled={savingCv || pending} onClick={saveCv}>{savingCv ? 'Saving…' : 'Use my CV as written'}</button>
    </div>
   </div>
   <section className="skills-unfinished-progress" aria-labelledby="skills-review-title">
    <h3 id="skills-review-title">Your review</h3>
    {topics.length > 0 ? <>
     <div className="skills-unfinished-count"><p>{done} of {topics.length} topics covered</p><p>About {remaining.length * 1.5} min left</p></div>
     <div className="skills-unfinished-segs" role="progressbar" aria-label="CV review progress" aria-valuemin={0} aria-valuemax={topics.length} aria-valuenow={done} aria-valuetext={`${done} of ${topics.length} topics covered`} style={{gridTemplateColumns: `repeat(${topics.length},minmax(0,1fr))`}}>
      {topics.map(topic => <span key={topic.id} className={topic.status === 'deferred' ? 'is-skipped' : coveredTopic(topic.status) ? 'is-done' : topic === upcoming[0] ? 'is-next' : ''}/>)}
     </div>
     <p className="skills-unfinished-breakdown">{done - skipped} reviewed, {skipped} skipped</p>
     <ol className="skills-unfinished-topics" aria-label="Upcoming review topics">{upcoming.slice(0, 3).map((topic, index) =>
      <li key={topic.id} className={index === 0 ? 'is-next' : undefined} aria-current={index === 0 ? 'step' : undefined}>
       <span className="skills-unfinished-mark" aria-hidden="true"/>
       <span><strong>{topic.title}</strong><small>{index === 0 ? 'Next up' : 'Not started'}</small></span>
      </li>
     )}</ol>
    </> : reviewTopics ? <p className="skills-unfinished-breakdown">{reviewTopics.failed ? 'Review progress is unavailable.' : 'Your topics appear here once you start the review.'}</p> :
     <Skeleton label="Loading review topics…">
      <SkeletonLine height={8}/>
      <SkeletonLine width="75%"/>
      <SkeletonLine width="60%"/>
      <SkeletonLine width="68%"/>
     </Skeleton>}
   </section>
  </section>
  <section className="card skills-locked" aria-labelledby="skills-locked-title">
   <h2 id="skills-locked-title">Waiting for your review</h2>
   <p>These unlock when your CV review is finished.</p>
   <ul>{[['Goal match', `See how your skills compare with ${goalRole ?? 'your Career Goal'}.`], ['Roadmap', 'Plan what to learn first, around your week.'], ['Search Jobs', 'See which roles match the skills you already have.']].map(([name, text]) => <li key={name}><span aria-hidden="true">{lockIcon}</span><span><strong>{name}</strong><span>{text}</span></span></li>)}</ul>
  </section>
 </div>;
}
