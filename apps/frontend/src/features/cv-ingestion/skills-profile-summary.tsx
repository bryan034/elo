"use client";
import { researchPending } from '@/features/career/research-pending';
import { announceInputsChanged, readyToEvaluate, skillsEvaluationPending, withSavedEvaluation, type Comparison } from '@/features/assessment/comparison';
import { EvaluationHandoff } from '@/features/assessment/evaluation-progress';
import { skillOutcomes } from '@/lib/api/assessment';
import {skillCardGroups, skillCards} from './skill-cards';
import {activeGoalSkills, SkillsOverview} from './skills-overview';
import {cvGoalCoverage, CvReadPanel, ExperienceEvidence, experienceItems} from './skills-profile-sections';
import {cvApi} from '@/lib/api/cv';
import {careerApi, type CareerWorkspace} from '@/lib/api/career';
import {useSection} from '@/lib/api/workspace-summary';
import {hasFailedTask, ProcessingCard} from '@/components/ui/processing-card';
import {PageFlow} from '@/components/ui/page-flow';
import '@/styles/skills.css';
import '@/styles/workspace-pages.css';
import type { CvDetail, CvSummary, Declarations, SkillsProfile } from './types';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { CardSkeleton } from '@/components/ui/workspace-ui';
import { RoadmapReadyBanner } from '@/features/assessment/roadmap-ready-banner';
import { EvaluationReadyBanner } from '@/features/assessment/ready-banner';
import { ReviewFinishing, ReviewNotFinished, reviewFinishing, useReviewTopics } from './skills-states';
import { friendlyOperationError } from '@/lib/errors';

const labels: Record<string, string> = {education:'Education',work:'Work and internships',project:'Projects',interest:'Interests'};
const readable = (value: string) => value.replaceAll('_', ' ');
const loadCareerWorkspace = (token: string, signal: AbortSignal) => careerApi<CareerWorkspace>('/workspace', token, { signal });

function useCareerSetup(token: string | undefined) {
 const {state: career} = useSection(loadCareerWorkspace, token);
 const [polled, setPolled] = useState<CareerWorkspace | null>(null);
 const [attempt, setAttempt] = useState(0);
 const workspace = polled ?? (career.status === 'ready' ? career.data : null);
 const failedSetup = Boolean(workspace && (workspace.phase === 'research_failed' || hasFailedTask(workspace.tasks ?? [])));
 const preparing = Boolean(workspace?.current.goal && researchPending(workspace) && !failedSetup);
 useEffect(() => {
  if (!token || !preparing) return;
  const controller = new AbortController();
  const timer = setTimeout(() => {
   loadCareerWorkspace(token, controller.signal).then(next => {
    if (controller.signal.aborted) return;
    setPolled(next);
    if (!researchPending(next)) announceInputsChanged();
   }).catch(() => {}).finally(() => { if (!controller.signal.aborted) setAttempt(value => value + 1); });
  }, 2000);
  return () => { controller.abort(); clearTimeout(timer); };
 }, [token, preparing, attempt]);
 return {career, workspace, failedSetup, preparing};
}

export function SkillsProfileSummary({token, title, profile, cv, recentReview, declarations, comparison: evaluation, error, review, retry, save, saving, saveCv, savingCv, pending, firstUpload=false, activeCvId=null, cvPicker, shownCv, uploadPanel, activeCv, onJumpToUpload, onSkillsChanged}: {
 activeCv?: CvDetail | null; onJumpToUpload?: () => void;
 uploadPanel?: ReactNode; cvPicker?: ReactNode; shownCv?: CvDetail | null; onSkillsChanged?: () => void;
 firstUpload?: boolean; activeCvId?: string|null; token?: string; title?: ReactNode; profile: SkillsProfile | null; cv: CvDetail | null; declarations: Declarations | null; error: string;
 recentReview?: CvSummary; comparison: Comparison;
 review: (id: string) => void; retry: () => void;
 save: () => void; saving: boolean;
 saveCv: () => void; savingCv: boolean;
 pending: boolean;
}) {
 const evaluating = skillsEvaluationPending(evaluation);
 const comparison = evaluating ? evaluation : withSavedEvaluation(evaluation);
 const {career, workspace, failedSetup, preparing} = useCareerSetup(token);
 const goal = workspace?.current.goal;
 const comparisonUnavailable = career.status === 'error' || preparing || Boolean(goal && failedSetup);
 const cvId = cv?.id;
 const cvVersion = cv?.status === 'ready' ? cv.version : undefined;
 const profileVersion = profile?.version;
 const declarationsVersion = declarations?.version;
 const loadSkills = useCallback((session: string, signal: AbortSignal) =>
  cvApi.skills(session, signal, cvId).then(result => {
   if ((cvId && cvVersion !== undefined && (result.cv_id !== cvId || result.cv_version == null || result.cv_version < cvVersion))
    || (result.profile_version != null && profileVersion != null && result.profile_version < profileVersion)
    || (result.declarations_version != null && declarationsVersion != null && result.declarations_version < declarationsVersion)) {
    throw new Error('Your skills changed while loading. Retry to see the latest skills.');
   }
   return result;
  }), [cvId, cvVersion, profileVersion, declarationsVersion]);
 const skillSection = useSection(loadSkills, token);
 const skillList = skillSection.state.status === 'ready' && (!cvId || skillSection.state.data.cv_id === cvId)
  ? skillSection.state.data : null;
 const skills = skillCards(skillList);
 const categories = skillCardGroups(skillList);
 const evidenceCv = shownCv === undefined ? cv : shownCv;
 const areas = profile ? Object.entries(labels).filter(([kind]) => !profile.entries.some(entry => entry.kind === kind)) : [];
 const unexplored = areas.filter(([kind]) => !profile?.areas[kind as keyof typeof profile.areas] && !evidenceCv?.items.some(item => !item.removed && item.kind === (kind === 'work' ? 'experience' : kind))).map(([, label]) => label);
 const answered = areas.flatMap(([kind, label]) => { const status = profile?.areas[kind as keyof typeof profile.areas]; return status ? [`${label}: ${readable(status)}`] : []; });
 const experience = experienceItems(cv);
 const experiences = experience.length + (profile?.entries.length ?? 0);
 const goalRole = goal?.role ?? comparison.context?.goal?.role;
 const otherCv = (source: { inputs?: { cv_id: string | null } | null } | null) => Boolean(source?.inputs?.cv_id && source.inputs.cv_id !== cv?.id);
 const skillLevels = otherCv(comparison.context) ? null : comparison.context?.skill_levels;
 const hasPractisedSkill = skillLevels?.some(skill => skill.level != null && (skill.practice_points ?? 0) > 0);
 const goalSkills = goal && !comparisonUnavailable && !readyToEvaluate(comparison) ? activeGoalSkills(goal.skills) : null;
 const hasOverview = skills.length > 0 || hasPractisedSkill || Boolean(goalSkills?.length);
 const reviewed = cv ? cv.profile_reviewed_effective_version === cv.effective_version : false;
 const notFinished = Boolean(cv && cv.status === 'ready' && !reviewed && !firstUpload);
 const reviewTopics = useReviewTopics(token, notFinished ? cv!.id : null, `${cv?.effective_version}:${cv?.updated_at}:${pending}`);
 const finishing = notFinished && reviewFinishing(reviewTopics);
 const reload = useRef(onSkillsChanged);
 useEffect(() => { reload.current = onSkillsChanged; }, [onSkillsChanged]);
 useEffect(() => {
  if (!finishing) return;
  const timer = setInterval(() => reload.current?.(), 3000);
  return () => clearInterval(timer);
 }, [finishing]);
 const reviewedKey = reviewed ? `${cv?.id}:${cv?.effective_version}` : '';
 useEffect(() => { if (reviewedKey) announceInputsChanged(); }, [reviewedKey]);
 if (finishing && cv) return <div className="skills-home skills-run"><header className="skills-hero skills-hero-compact"><div className="skills-hero-copy is-stacked">{title}<p className="skills-hero-line">Your CV review is done. Pip is adding your skills now.</p></div></header>
  <ReviewFinishing cv={cv} review={() => review(cv.id)}/></div>;
 if (notFinished && cv) return <div className="skills-home skills-unfinished-page"><header className="skills-hero skills-hero-compact"><div className="skills-hero-copy is-stacked">{title}<p className="skills-hero-line">Your skills appear here once your CV review is finished.</p></div></header>
  {error && <div role="alert" className="cv-error"><p>{error}</p><button type="button" className="btn ghost sm" onClick={retry}>Retry skills profile</button></div>}
  <ReviewNotFinished reviewTopics={reviewTopics} goalRole={goalRole} review={() => review(cv.id)} saveCv={saveCv} savingCv={savingCv} pending={pending}/></div>;
 if (firstUpload) return <div className="skills-home"><header className="skills-hero skills-hero-compact"><div className="skills-hero-copy is-stacked">{title}
  <p className="skills-hero-line">Upload your CV to see your skills and how they match {goalRole ? <Link href="/career-goal">{goalRole}</Link> : 'your Career Goal'}.</p>
 </div></header></div>;
 if (preparing && workspace) return <div className="skills-home skills-run"><header className="skills-hero skills-hero-compact"><div className="skills-hero-copy is-stacked">{title}</div></header>
  <ProcessingCard dark title="Pip is preparing your Career Goal" tasks={workspace.tasks ?? []} estimateMinutes={5} footer={<p>Your skills will appear here when Pip finishes preparing <Link href="/career-goal">your Career Goal</Link>. You can leave this page and come back.</p>}/></div>;
 if (evaluating && !comparisonUnavailable) return <div className="skills-home skills-run"><header className="skills-hero skills-hero-compact"><div className="skills-hero-copy is-stacked">{title}</div></header>
  <EvaluationHandoff dark comparison={comparison} title="Pip is evaluating your skills" footer={<p>Your skill levels will be ready when Pip finishes comparing them with {goalRole ? <Link href="/career-goal">{goalRole}</Link> : 'your Career Goal'}. You can leave this page and come back.</p>}/></div>;
 if (token && !error && (!profile || (!comparisonUnavailable && evaluation.phase === 'loading') || skillSection.state.status === 'loading' || career.status === 'loading')) return <div className="ws-page">
  <div className="ws-head"><div>{title}</div></div>
  <PageFlow current="/cv">Your skills are measured against your Career Goal. Anything below its target becomes a task in your Roadmap, and finishing tasks raises your levels here.</PageFlow>
  <CardSkeleton label="Loading your skills profile…"/>
 </div>;
 const evaluationFailed = comparison.phase === 'blocked' && comparison.current?.evaluation?.processing === 'failed';
 const saveDraft = profile?.status === 'draft';
 const assessment = otherCv(comparison.result) ? null : comparison.result;
 const evidenceOutcomes = assessment && evidenceCv?.id === cv?.id ? skillOutcomes(assessment) : {};
 const coverage = activeCv?.status === 'ready' ? cvGoalCoverage(
  activeCv, goalSkills, comparison.result?.inputs?.cv_id === activeCv.id ? skillOutcomes(comparison.result) : {},
 ) : null;
 const covered = coverage ? coverage.total - coverage.missing.length : 0;
 const panelCvId = shownCv === undefined ? cv?.id : shownCv?.id;
 const evidenceNote = [unexplored.length ? `Not yet explored: ${unexplored.join(', ')}.` : '', answered.length ? `${answered.join('; ')}.` : ''].filter(Boolean).join(' ');
 return <div className="ws-page">
  {!comparisonUnavailable && <EvaluationReadyBanner comparison={comparison}/>}
  <RoadmapReadyBanner token={token} comparison={comparison}/>
  <header className="ws-hero ws-goal ws-skills-hero">
   <div>
    <p className="ws-eyebrow">CV and skill evidence</p>
    {activeCv && <a href="#your-cvs" className="phone-active-cv">Active CV · {activeCv.display_name ?? activeCv.file_name}</a>}
    {title}
    {goalRole && <p className="ws-skills-hero-meta">Working towards <Link href="/career-goal">{goalRole}</Link></p>}
    {skills.length > 0 && <p className="ws-skills-hero-meta"><b>{skills.length} {skills.length === 1 ? 'skill' : 'skills'}</b> from <b>{experiences} {experiences === 1 ? 'experience' : 'experiences'}</b></p>}
    {profile && profile.status !== 'empty' && <p className="ws-skills-hero-meta">{profile.status === 'saved' ? 'Saved profile' : 'Draft saved'}</p>}
    {onJumpToUpload && <div className="ws-actions">
     {activeCv?.status === 'ready' && <button type="button" className="ws-btn ghost primary phone-review" disabled={pending} onClick={() => review(activeCv.id)}>Review CV</button>}
     <button type="button" className="ws-btn ghost" onClick={onJumpToUpload}>Upload new CV <span aria-hidden="true">↓</span></button>
    </div>}
   </div>
   {coverage && coverage.total > 0 && <div className="ws-ring-box">
    <svg className="ws-skills-coverage" width="132" height="132" viewBox="0 0 132 132" aria-hidden="true">
     <circle cx="66" cy="66" r="54" fill="none" stroke="rgba(255,255,255,.12)" strokeWidth="12"/>
     {covered > 0 && <circle cx="66" cy="66" r="54" fill="none" stroke="var(--mint)" strokeWidth="12" pathLength="100" strokeDasharray={`${covered / coverage.total * 100} 100`} transform="rotate(-90 66 66)"/>}
     <text x="66" y="66" dy=".35em" textAnchor="middle" fill="currentColor">{covered}/{coverage.total}</text>
    </svg>
    <p className="ws-skills-coverage-label"><span className="cv-visually-hidden">{covered} of {coverage.total} </span>Goal skills covered by your active CV</p>
   </div>}
  </header>
  <PageFlow current="/cv">Your skills are measured against your Career Goal. Anything below its target becomes a task in your Roadmap, and finishing tasks raises your levels here.</PageFlow>
  {error && <div role="alert" className="ws-error"><p>{error}</p><button type="button" className="ws-mini" onClick={retry}>Retry skills profile</button></div>}
  {comparison.error && !comparisonUnavailable && <div role="alert" className="ws-error"><p>{comparison.error}</p><button type="button" className="ws-mini" onClick={comparison.retry}>Reload evaluation</button></div>}
  {evaluationFailed && !comparisonUnavailable && <div role="alert" className="ws-error"><p>{friendlyOperationError(comparison.current?.operation?.error, 'Pip couldn’t finish evaluating your skills.')}</p><button type="button" className="ws-mini" disabled={comparison.busy || !!comparison.current?.operation?.retry_after} onClick={() => void comparison.compare()}>{comparison.busy ? 'Starting evaluation…' : 'Evaluate again'}</button></div>}
  {skillSection.state.status === 'error' && <div role="alert" className="ws-error"><p>{skillSection.state.message}</p><button type="button" className="ws-mini" onClick={skillSection.retry}>Retry skills</button></div>}
  {!!skillList?.unavailable?.length && <div role="alert" className="ws-error"><p>Some skill sources are temporarily unavailable.</p><button type="button" className="ws-mini" onClick={skillSection.retry}>Retry skills</button></div>}
  {pending && <p role="status" className="ws-sub">Finish or cancel the pending conversation updates before saving your profile. You can review your current saved draft below.</p>}
  {!profile && !error && <CardSkeleton label="Loading your skills profile…"/>}
  {profile && skillList && !skillList.unavailable?.length && !hasOverview && !cv && !comparisonUnavailable && <p className="ws-empty">Start with your CV or a conversation. Your experience and skills will appear here as you build your profile.</p>}
  {saveDraft && <div className="ws-status"><p><b>Draft saved.</b> Review the details below. You can save a partial profile; unknown details stay uncertain.</p><button className="go" type="button" disabled={saving || pending} onClick={save}>{saving ? 'Saving profile…' : 'Save profile'}</button></div>}
  {comparisonUnavailable ? <section className="ws-panel" id="your-skills" aria-labelledby="skills-title">
   <p className="ws-section-eyebrow">01 · Skills you need</p>
   <h2 id="skills-title">Your skills</h2>
   <p className="ws-lead">{career.status === 'error' ? 'Pip couldn’t check whether your Career Goal is ready.' : 'Your Career Goal needs attention before Pip can compare your skills.'}</p>
   <Link className="ws-mini" href="/career-goal">Open Career Goal</Link>
  </section> : workspace && hasOverview && <SkillsOverview token={token} skills={skills} categories={categories} assessment={assessment} comparison={comparison} skillLevels={skillLevels} goal={workspace.current} onChanged={onSkillsChanged}/>}
  {skillList && !skillList.unavailable?.length && !hasOverview && cv && !comparisonUnavailable && <p className="ws-empty">No skills have been saved from this CV yet. They will appear here once they are available.</p>}
  <div className="ws-cv" id="your-cvs">
   <CvReadPanel cv={evidenceCv} picker={cvPicker} previewing={Boolean(panelCvId && panelCvId !== activeCvId)} activeCvId={activeCvId} goalSkills={goalSkills} outcomes={evidenceOutcomes} categories={categories}/>
   {uploadPanel}
  </div>
  {(shownCv === null || experienceItems(evidenceCv).length > 0 || Boolean(profile?.entries.length) || answered.length > 0) && <ExperienceEvidence cv={evidenceCv} profile={profile} goalSkills={goalSkills} outcomes={evidenceOutcomes} note={evidenceNote ? `${evidenceNote} You can add more through chat.` : ''}/>}
  <div className="ws-actions" hidden={!(recentReview && recentReview.id !== cv?.id)}>{recentReview && recentReview.id !== cv?.id && <button type="button" className="ws-mini" onClick={() => review(recentReview.id)}>Review {recentReview.display_name ?? recentReview.file_name}</button>}</div>
 </div>;
}
