"use client";
import Link from 'next/link';
import {useEffect, useState, type ReactNode} from 'react';
import {cvApi} from '@/lib/api/cv';
import type {InterviewProgress, InterviewTopic} from './types';

type InterviewStatus = InterviewProgress['status'];
import { Icon } from '@/components/ui/icon';
import { PipWorking } from '@/components/ui/pip-chat';
import { ProcessingCard } from '@/components/ui/processing-card';
import { formatDate } from '@/lib/format';
import { useComparison, type Comparison } from '@/features/assessment/comparison';
import { useProcessingPercent } from './cv-processing-progress';
import type { CvDetail, CvSummary } from './types';

const Tick = ({size = 11, color = 'currentColor'}: {size?: number; color?: string}) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>;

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
 const {progress, percent, active, message, retrying} = useProcessingPercent(cv);
 const name = cv.display_name ?? cv.file_name;
 return <div className="skills-home skills-run">
  <header className="skills-hero skills-hero-compact"><div className="skills-hero-copy is-stacked">{title}
   <p className="skills-hero-line">Pip is reading your CV. Your skills will be compared with {goalRole ? <Link href="/career-goal">{goalRole}</Link> : 'your Career Goal'} once it’s done.</p>
  </div></header>
  <section className="card skills-run-card" aria-labelledby="skills-read-title" aria-busy={active}>
   <div className="skills-run-file">
    <Icon name="doc"/>
    <div><h2 id="skills-read-title">{name}</h2><p>Uploaded {formatDate(cv.created_at)}</p></div>
    <span className="skills-run-actions">{review && <button type="button" className="btn sm" disabled={busy} onClick={review}>Open review</button>}{later && <button type="button" className="btn sm" disabled={busy} onClick={later}>Save and review later</button>}<button type="button" className="btn sm" disabled={busy} onClick={cancel}>Cancel upload</button></span>
   </div>
   <div className="skills-run-body">
    <div className="skills-run-meter">
     <div><p id="skills-read-label">Reading your CV</p><p className="skills-run-percent">{progress ? <>{percent}%<span> complete</span></> : <span>In progress</span>}</p></div>
     <div className={`skills-run-track${progress ? '' : ' is-indeterminate'}`} role="progressbar" aria-labelledby="skills-read-label" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress ? percent : undefined} aria-valuetext={progress ? `${percent}% complete` : 'In progress'}><span style={{width: progress ? `${percent}%` : '35%'}}/></div>
    </div>
    <div className="skills-run-pip">
     <PipWorking paused={cv.status === 'queued' && retrying}/>
     <p role="status" className={retrying ? undefined : 'cv-visually-hidden'}>{message}</p>
     <p className="skills-run-note">You can leave this page. {cv.status === 'queued' && retrying ? 'Pip will try again automatically.' : 'Pip keeps reading your CV, and your Skills Profile will be here when it’s done.'}</p>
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
   <div className="skills-run-meter">
    <div><p id="skills-finishing-label">Finishing your review</p><p className="skills-run-percent"><span>In progress</span></p></div>
    <div className="skills-run-track is-indeterminate" role="progressbar" aria-labelledby="skills-finishing-label" aria-valuemin={0} aria-valuemax={100} aria-valuetext="In progress"><span style={{width: '35%'}}/></div>
   </div>
   <div className="skills-run-pip">
    <PipWorking/>
    <p role="status" className="skills-run-note">{slow ? 'This is taking longer than usual. An answer may need attention. You can leave this page and return to check your review.' : 'You can leave this page. Pip keeps applying your answers, and your skills will be here when it’s done.'}</p>
    {slow && <button type="button" className="btn ghost sm" onClick={review}>Open review</button>}
   </div>
  </div>
 </section>;
}

export function ReviewNotFinished({cv, topics, goalRole, review, saveCv, savingCv, pending, upload, uploadLocked = false}: {cv: CvDetail; topics: InterviewTopic[] | null; goalRole?: string; review: () => void; saveCv: () => void; savingCv: boolean; pending: boolean; upload: () => void; uploadLocked?: boolean}) {
 const covered = coveredTopic;
 const list = topics ?? [];
 const done = list.filter(topic => covered(topic.status)).length;
 const skipped = list.filter(topic => topic.status === 'deferred').length;
 const next = list.find(topic => topic.status === 'current') ?? list.find(topic => !covered(topic.status));
 const left = list.length - done;
 const started = done > 0 || list.some(topic => topic.status === 'current');
 return <div className="skills-home skills-unfinished">
  <section className="card skills-unfinished-hero" aria-labelledby="skills-unfinished-title">
   <div className="skills-unfinished-top">
    <p><span className="skills-unfinished-badge"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 8v5M12 16.5v.01M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18"/></svg>Review not finished</span></p>
    <h2 id="skills-unfinished-title">Finish your CV review to build your profile</h2>
    <p className="skills-unfinished-copy">Pip has read your CV, but your skills aren’t added until you’ve reviewed each topic, or skipped the ones you want to accept as written. Roadmap and Search Jobs unlock when you’re done.</p>
    <div className="skills-unfinished-actions">
     <button type="button" className="skills-unfinished-cta" onClick={review}>{started ? 'Continue review' : 'Start review'}</button>
     {list.length > 0 && <span><strong>{left} {left === 1 ? 'topic' : 'topics'} left.</strong>{next ? ` Next up: ${next.title}` : ''}</span>}
    </div>
   </div>
   {list.length > 0 && <div className="skills-unfinished-progress">
    <div className="skills-unfinished-count"><p>{done} of {list.length} topics covered</p><p>{done - skipped} reviewed, {skipped} skipped</p></div>
    <div className="skills-unfinished-segs" role="progressbar" aria-label="CV review progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(100 * done / list.length)} aria-valuetext={`${done} of ${list.length} topics covered`} style={{gridTemplateColumns: `repeat(${list.length},minmax(0,1fr))`}}>
     {list.map(topic => <span key={topic.id} className={topic.status === 'deferred' ? 'is-skipped' : covered(topic.status) ? 'is-done' : topic === next ? 'is-next' : ''}/>)}
    </div>
    <ol className="skills-unfinished-topics" aria-label="Review topics">{list.map(topic => {
     const skippedTopic = topic.status === 'deferred', doneTopic = covered(topic.status) && !skippedTopic, now = topic === next;
     return <li key={topic.id} className={now ? 'is-next' : undefined} aria-current={now ? 'step' : undefined}>
      <span className={`skills-unfinished-mark${skippedTopic ? ' is-skipped' : doneTopic ? ' is-done' : now ? ' is-next' : ''}`} aria-hidden="true">{doneTopic && <Tick/>}{skippedTopic && <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" aria-hidden="true"><path d="M6 12h12"/></svg>}</span>
      <span><strong className={doneTopic || skippedTopic ? 'is-quiet' : undefined}>{topic.title}</strong><small>{skippedTopic ? 'Skipped, CV used as written' : doneTopic ? 'Reviewed' : now ? 'Next up' : 'Not started'}</small></span>
     </li>;
    })}</ol>
   </div>}
   <div className="skills-unfinished-foot">
    <button type="button" className="btn ghost sm" disabled={uploadLocked} onClick={upload}>Upload new CV</button>
    <button type="button" className="btn ghost sm" disabled={savingCv || pending} onClick={saveCv}>{savingCv ? 'Saving…' : 'Use my CV as written'}</button>
   </div>
  </section>
  <section className="card skills-locked" aria-labelledby="skills-locked-title">
   <h2 id="skills-locked-title">Waiting for your review</h2>
   <p>These unlock when your CV review is finished.</p>
   <ul>{[['Goal match', `See how your skills compare with ${goalRole ?? 'your Career Goal'}.`], ['Roadmap', 'Plan what to learn first, around your week.'], ['Search Jobs', 'See which roles match the skills you already have.']].map(([name, text]) => <li key={name}><span aria-hidden="true">{lockIcon}</span><span><strong>{name}</strong><span>{text}</span></span></li>)}</ul>
  </section>
 </div>;
}

const evaluationStages = {
 assessed: { label: 'Comparing your evidence with your goal', start: 15, step: 2, end: 50, ceiling: 55 },
 skills: { label: 'Scoring your skills', start: 55, step: 5, end: 75, ceiling: 80 },
 links: { label: 'Linking your skills to your goal', start: 80, step: 2, end: 88, ceiling: 90 },
};

export function evaluationProgress(stage?: string | null) {
 const [, kind, count] = /^(assessed|skills|links)_(\d+)$/.exec(stage ?? '') ?? [];
 const known = evaluationStages[kind as keyof typeof evaluationStages];
 if (!known) return { label: 'Getting your evidence ready', percent: 5, ceiling: 15 };
 return { label: known.label, percent: Math.min(known.start + known.step * Number(count), known.end), ceiling: known.ceiling };
}

export function awaitingEvaluation({current, context, error}: Pick<Comparison, 'current' | 'context' | 'error'>) {
 const status = current?.evaluation;
 if (!status || error) return false;
 if (status.processing === 'evaluating') return true;
 return status.processing === 'idle' && (status.freshness === 'missing' || status.freshness === 'outdated')
  && !!context?.ready && context.cv_reviewed !== false && context.model_available && !current?.operation?.retry_after;
}

export function SkillsEvaluating({stage, waitingForResearch = false}: {stage?: string | null; waitingForResearch?: boolean}) {
 const progress = evaluationProgress(stage);
 const {percent, ceiling} = progress;
 const label = waitingForResearch && !stage ? 'Waiting for your Career Goal research' : progress.label;
 return <ProcessingCard title="Pip is evaluating your skills" progressLabel={label} percent={percent} ceiling={ceiling}
  footer={<p>You can leave this page and come back. Your skill levels will be here when Pip is done.</p>}/>;
}
