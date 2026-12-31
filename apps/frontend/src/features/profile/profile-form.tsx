"use client";
import { useEffect, useState, useRef, type FormEvent } from 'react';
import { ApiError, profileApi, saveProfile } from '@/lib/api/profile';
import { PlanningPreferences } from './planning-preferences';
import { useProfile } from './profile-provider';
import { PageSkeleton, PageTitle } from '@/components/ui/workspace-ui';
import { EmploymentSuggestions } from './employment-suggestions';
import { SchoolBrowser } from './school-browser';
import { EducationFields, editorFrom, educationPayload, type EducationEditor } from './education-fields';
import type { EducationDraft, Institution } from './types';
import { statuses, type Category, type OccupationalStatus, type Profile, type SchoolCategory } from './types';
import { useDraftGuard } from '@/components/ui/use-draft-guard';
import { useBanner } from '@/components/ui/banner';
import { errorText } from '@/lib/errors';
import { AgeReminder, DisplayName, MemberProfileFields, PreviewCardButton, useMemberProfileEdit } from '@/features/chats-socials/member-profile';
import '@/styles/settings.css';
import '@/styles/profile-editor.css';

type FormProps = {
  initialSetup?: boolean; onSaved?: () => void; onCancel?: () => void;
};

function backgroundMatches(saved: Profile, change: {
  occupational_status: OccupationalStatus; school_category: SchoolCategory | null; no_previous_education: boolean;
  previously_employed?: boolean | null; employment?: Profile['employment']; education?: EducationDraft; confirm_education_context?: boolean;
}) {
  const school = change.education?.institution;
  const current = saved.education.institution;
  if (school?.kind === 'custom' && (current?.kind !== 'custom' || school.name.trim() !== current.name)) return false;
  if (school?.kind === 'catalogue' && school.id !== current?.id) return false;
  return change.occupational_status === saved.occupational_status && change.school_category === (saved.school_category ?? null)
    && change.no_previous_education === !!saved.no_previous_education
    && (change.previously_employed === undefined || change.previously_employed === saved.previously_employed)
    && (!change.confirm_education_context || !saved.education_review_required)
    && (!change.employment || (['employer', 'role', 'industry'] as const).every(key => (change.employment?.[key] ?? null) === (saved.employment?.[key] ?? null)))
    && (['graduation_year', 'course', 'study_year'] as const).every(key => change.education?.[key] === undefined || change.education[key] === (saved.education[key] ?? null));
}

export function ProfileForm(props: FormProps) {
  const { account, token } = useProfile();
  return <ProfileEditor key={`${account?.id}:${token}`} {...props}/>;
}

function ProfileEditor({ initialSetup = false, onSaved, onCancel }: FormProps) {
  const preserveDraft = useRef(false);
  const pending = useRef<{signature:string;key:string}|null>(null);
  const { mode: authMode, token, account, profile, categories, loading, configError, loadError, reload, setProfile } = useProfile();
  const [noPrevious, setNoPrevious] = useState(false);
  const [employer, setEmployer] = useState('');
  const [role, setRole] = useState('');
  const [industry, setIndustry] = useState('');
  const [previouslyEmployed, setPreviouslyEmployed] = useState<boolean | null>(null);
  const [status, setStatus] = useState<OccupationalStatus | ''>('');
  const [category, setCategory] = useState<SchoolCategory | ''>('');
  const [editor, setEditor] = useState<EducationEditor>(() => editorFrom({}));
  const [institutionDirty, setInstitutionDirty] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [expanded, setExpanded] = useState<SchoolCategory | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [banner, show] = useBanner();
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const net = useMemberProfileEdit(initialSetup ? undefined : token);
  const checkBackground = useRef(false);
  const [initializedSource, setInitializedSource] = useState<string | null>(null);
  const educationSource = JSON.stringify([profile?.occupational_status, profile?.school_category, profile?.education, profile?.education_review_required, profile?.no_previous_education, profile?.employment, profile?.previously_employed]);
  useEffect(() => {
    setInitializedSource(educationSource);
    if (preserveDraft.current) { preserveDraft.current=false; return; }
    setIndustry(profile?.employment?.industry || ''); setPreviouslyEmployed(profile?.previously_employed ?? null);
    setEmployer(profile?.employment?.employer || ''); setRole(profile?.employment?.role || '');
    setNoPrevious(profile?.no_previous_education || false);
    setStatus(profile?.occupational_status || ''); setCategory(profile?.school_category || '');
    setEditor(editorFrom(profile?.education || {})); setInstitutionDirty(false); setConfirmed(false);
    setConflict(false); setError('');
  }, [educationSource]);
  const dirty = net.dirty || (!!profile && initializedSource === educationSource && (
    status !== (profile.occupational_status ?? '') || category !== (profile.school_category ?? '') ||
    noPrevious !== !!profile.no_previous_education || previouslyEmployed !== (profile.previously_employed ?? null) ||
    employer !== (profile.employment?.employer ?? '') || role !== (profile.employment?.role ?? '') ||
    industry !== (profile.employment?.industry ?? '') || confirmed || JSON.stringify(editor) !== JSON.stringify(editorFrom(profile.education))
  ));
  const guard = useDraftGuard(dirty);
  const validation = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error && !saving) validation.current?.focus(); }, [error, saving]);
  const needsSignIn = !token;
  const contextChanged = !!profile?.occupational_status && (status !== profile.occupational_status || (category || null) !== profile.school_category);
  function chooseInstitution(institution: Institution, selectedCategory: Category['id']) {
    setNoPrevious(false); setCategory(selectedCategory); setExpanded(null); setInstitutionDirty(true); setMessage('');
    setEditor(previous => ({ ...previous, institution: { kind: 'catalogue', id: institution.id }, institutionName: institution.name, custom: false }));
  }
  async function reconcile() {
    try {
      const latest=await profileApi<Profile>('',{},token);
      preserveDraft.current=true;
      if(!setProfile(latest)) { preserveDraft.current=false; return; }
      setConflict(false);setMessage('Latest saved values loaded. Your draft is retained; review it before saving.');
    } catch(e) {setError((e as Error).message);}
  }
  async function save(event?: FormEvent, finish = initialSetup) {
    event?.preventDefault(); setError(''); setMessage('');
    if (!status) { setError('Choose your occupational status.'); return; }
    if (status === 'unemployed' && previouslyEmployed === null) { setError('Tell us whether you were previously employed.'); return; }
    if (status === 'student' && !category) { setError('Choose a school category.'); return; }
    if (!token || !profile) { setError('Sign in and load your profile before saving.'); return; }
    if (net.needsAge || net.recovery || net.busy || conflict || saving) return;
    if (!initialSetup && account && !net.name.trim()) { setError('Enter a display name.'); return; }
    setSaving(true);
    try {
      const education = noPrevious && status !== 'student' ? {} : educationPayload({ ...editor, graduationDirty: status === 'unemployed' && previouslyEmployed === false && editor.graduationDirty }, institutionDirty, status);
      const body = {expected_version:profile.version, occupational_status:status, school_category:category || null,
        no_previous_education:noPrevious&&status!=='student',
        ...(status==='unemployed'?{previously_employed:previouslyEmployed}:{}),
        ...((status==='employed'||(status==='unemployed'&&previouslyEmployed===true))?{employment:{employer:employer.trim()||null,role:role.trim()||null,industry:industry.trim()||null}}:{}),
        ...(Object.keys(education).length?{education}:{}),...(confirmed?{confirm_education_context:true}:{})};
      let backgroundSaved = false;
      if (checkBackground.current) {
        const latest = await profileApi<Profile>('', {}, token);
        checkBackground.current = false;
        if (latest.version !== profile.version) {
          if (!backgroundMatches(latest, body)) {
            setConflict(true);
            setError('Your saved background changed. Load the latest values before trying again.');
            return;
          }
          if (!setProfile(latest)) return;
          backgroundSaved = true;
        }
      }
      if (!backgroundSaved && (initialSetup || !backgroundMatches(profile, body))) {
        const signature=JSON.stringify(body);
        if(!pending.current||pending.current.signature!==signature)pending.current={signature,key:crypto.randomUUID()};
        checkBackground.current = !finish;
        const mode = finish ? 'complete' : initialSetup ? 'draft' : 'edit';
        const updated = await saveProfile<Profile>(token, signature, mode, pending.current.key);
        checkBackground.current = false;
        if(!setProfile(updated))return;
        pending.current=null;setEditor(editorFrom(updated.education));setInstitutionDirty(false);setConfirmed(false);setConflict(false);
        backgroundSaved = true;
      }
      if (!finish) {
        if (net.dirty && !(await net.save())) {
          if (backgroundSaved) setMessage('Background saved. Your other edits are still here.');
          return;
        }
        onSaved?.();
      }
      if (!onSaved) show(finish ? 'Setup complete.' : 'Profile saved.');
    } catch(e) {
      if (e instanceof ApiError && e.status < 500) checkBackground.current = false;
      if(finish&&(!(e instanceof ApiError)||e.status>=500)) {
        try {const latest=await profileApi<Profile>('',{},token);if(latest.onboarding_complete&&setProfile(latest)){return;}}catch{}
      }
      setConflict(e instanceof ApiError&&e.status===409);
      setError(errorText(e, 'That didn’t save. Your changes are still here — try again.'));
    } finally {setSaving(false);}
  }
  const disabled = saving || net.busy || loading || initializedSource !== educationSource || !authMode || needsSignIn || !profile || !!configError;
  function changeCategory(value: string) {
    setNoPrevious(value === 'none'); setCategory(value === 'none' ? '' : value as SchoolCategory);
    setExpanded(value && value !== 'none' && value !== category ? value as SchoolCategory : null); setConfirmed(false); setMessage('');
  }
  return <section className="profile-shell profile-editor page on">
    {guard}
    <header className="profile-editor-hero">
      <PageTitle title={initialSetup ? "Finish your setup" : "Edit profile"} />
      <p className="profile-editor-description">Keep your background up to date. Make your changes below, then save when you’re ready.</p>
    </header>
    {(configError || loadError) && <p role="alert" className="error">{configError || loadError}</p>}
    {loading && <PageSkeleton label="Loading your profile…"/>}
    <form onSubmit={event => void save(event)}>
      <div className="profile-editor-card">
      <fieldset className="profile-editor-section" disabled={disabled}>
        <legend>About you</legend>
        <p className="profile-editor-section-desc">Your current situation helps tailor your plan.</p>
        <div className="profile-editor-fields">
        {!initialSetup && account && <DisplayName edit={net} className="profile-editor-label"/>}
        <label className="profile-editor-label">Occupational status<select value={status} onChange={e => {
          if (e.target.value === 'unemployed' && status !== 'unemployed') setPreviouslyEmployed(null);
          setStatus(e.target.value as OccupationalStatus | ''); if (e.target.value === 'student') setNoPrevious(false); setConfirmed(false); setMessage('');
        }}><option value="">Choose your status</option>{statuses.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
        {status === 'unemployed' && <label className="profile-editor-label">Were you previously employed?<select value={previouslyEmployed === null ? '' : String(previouslyEmployed)} onChange={e => setPreviouslyEmployed(e.target.value === '' ? null : e.target.value === 'true')}><option value="">Choose an answer</option><option value="true">Yes</option><option value="false">No</option></select></label>}
        {(status === 'employed' || (status === 'unemployed' && previouslyEmployed === true)) && <>
          <EmploymentSuggestions id="profile-employer" kind="companies" label={status === 'unemployed' ? 'Previous employer' : 'Place of employment'} value={employer} onChange={setEmployer} />
          <label className="profile-editor-label">Role<input type="text" maxLength={300} value={role} placeholder={status === 'unemployed' ? 'Your previous role' : 'Your current role'} onChange={e => setRole(e.target.value)} /></label>
          <EmploymentSuggestions id="profile-industry" kind="industries" label="Industry" value={industry} onChange={setIndustry} />
        </>}
        </div>
      </fieldset>
      {status && <fieldset className="profile-editor-section" disabled={disabled}>
        <legend>{status === 'student' ? 'Current education' : 'Last education'}</legend>
        <p className="profile-editor-section-desc">{status === 'student' ? 'Where and what you’re studying right now.' : 'Your most recent education.'}</p>
        <div className="profile-editor-fields">
        <label className="profile-editor-label">Education path<select value={noPrevious ? 'none' : category} onChange={e => changeCategory(e.target.value)}>
          <option value="">Choose your education path</option>{categories.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
          {status !== 'student' && <option value="none">No applicable previous education</option>}
        </select></label>
        {!noPrevious && <>
          <div className={expanded ? 'profile-editor-school wide' : 'profile-editor-school'}>
            <div className="profile-editor-school-heading"><span>School or institution</span>
              {category && <button type="button" className="profile-inline-link" onClick={() => setExpanded(expanded ? null : category)}>{expanded ? 'Close school search' : editor.institutionName ? 'Change school' : 'Find your school'}</button>}
            </div>
            {editor.custom ? <input type="text" aria-label="Institution name" maxLength={300} value={editor.institutionName} onChange={e => { setEditor(previous => ({ ...previous, institutionName: e.target.value })); setInstitutionDirty(true); setMessage(''); }} /> : <p className="profile-editor-school-value">{editor.institutionName || 'No school selected'}</p>}
            {expanded && category && <div className="profile-editor-search">
              <SchoolBrowser key={category} category={category} onSelect={institution => chooseInstitution(institution, category)} />
              <button type="button" className="profile-inline-link" onClick={() => {
                setEditor(previous => ({ ...previous, custom: true, institution: undefined, institutionName: previous.custom ? previous.institutionName : '' }));
                setInstitutionDirty(true); setExpanded(null); setMessage('');
              }}>My institution is not listed</button>
            </div>}
          </div>
          {status === 'unemployed' && previouslyEmployed === false && <label className="profile-editor-label">Year of graduation<input type="number" min="1900" step="1" value={editor.graduation} onChange={e => setEditor({ ...editor, graduation: e.target.value, graduationDirty: true })} /></label>}
          <EducationFields status={status} category={category} editor={editor} setEditor={setEditor} />
        </>}
        </div>
      </fieldset>}
      </div>
      {(!noPrevious && (contextChanged || profile?.education_review_required)) && <div className="profile-editor-review">
        <p className="notice">Please review your education details for this status and category. Your previously saved details are retained.</p>
        <label className="review-confirm"><input type="checkbox" disabled={disabled} checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />I have reviewed the education details for this status and category.</label>
      </div>}
      {!initialSetup && net.profile && <section className="profile-network" aria-labelledby="profile-network-title">
        <div className="profile-network-head">
          <div><h2 id="profile-network-title">Network profile</h2><p>How other members see you in Network. Saved separately from your background.</p></div>
          <PreviewCardButton edit={net} />
        </div>
        <div className="profile-editor-card"><MemberProfileFields edit={net} variant="rows" disabled={saving} /></div>
      </section>}
      {!initialSetup && !net.profile && net.error && <p role="alert" className="error">{net.error}</p>}
      {!initialSetup && !net.profile && net.status === 'error' && <button className="btn ghost" type="button" onClick={net.retry}>Retry loading Network profile</button>}
      {error && <p ref={validation} tabIndex={-1} role="alert" className="error form-error">{error}</p>}
      {banner}
      {message && <p role="status" className="success">{message}</p>}
      {(conflict || (!configError && !loadError && token && !profile && !loading)) && <button type="button" className="btn ghost" disabled={saving} onClick={conflict ? reconcile : reload}>
        {conflict ? 'Load latest saved values (keep draft)' : 'Retry loading'}</button>}
      <div className="profile-editor-actions">
        {net.needsAge ? <AgeReminder/> : <span className="muted">{net.base?.photo ? 'Removing your saved photo takes effect immediately. Save to apply other edits.' : 'Save to apply your changes.'}</span>}
        <div>{onCancel && <button type="button" className="btn ghost" disabled={saving || net.busy} onClick={onCancel}>Cancel</button>}
          <button aria-busy={saving || net.busy} className="btn pri" type="submit" disabled={disabled || conflict || net.needsAge || !!net.recovery || categories.length === 0}>{initialSetup ? 'Finish setup' : onSaved || net.dirty ? 'Save changes' : 'Save background'}</button>
          {initialSetup && <button type="button" className="btn ghost" disabled={disabled || conflict} onClick={() => void save(undefined, false)}>Save progress</button>}
        </div>
      </div>
    </form>
    {!initialSetup && !onCancel && <PlanningPreferences />}
    <footer>School suggestions: <a href="https://data.gov.sg/datasets/d_688b934f82c1059ed0a6993d2a829089/view">MOE / data.gov.sg</a> (accessed 24 October 2026, <a href="https://data.gov.sg/open-data-licence">Singapore Open Data Licence</a>) and <a href="https://github.com/Hipo/university-domains-list">Hipo university directory (MIT)</a>. Unlisted schools can be entered manually.</footer>
  </section>;
}
