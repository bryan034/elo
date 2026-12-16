"use client";
import Link from 'next/link';
import { useState } from 'react';
import { useBanner } from '@/components/ui/banner';
import { ExpertTile } from '@/features/chats-socials/expert-entry';
import { Avatar } from '@/features/chats-socials/network-art';
import { loadMemberProfile } from '@/lib/api/socials';
import { useSection } from '@/lib/api/workspace-summary';
import { Icon } from '@/components/ui/icon';
import { openPremium } from '@/lib/api/premium';
import { useProfile } from './profile-provider';
import { PlanUsage } from './plan-usage';
import { statuses, studyYearLabel } from './types';
import { ProfileForm } from './profile-form';
import '@/styles/settings.css';
import { LEGAL_CONTACT } from '@/features/legal/documents';

function NameLines({ name }: { name: string }) {
 const words = name.trim().split(/\s+/);
 if (words.length < 2) return <>{name}</>;
 return <>{words.slice(0, -1).join(' ')} <span>{words.at(-1)}</span></>;
}

export function ProfileDashboard({ openBuyWeek = false, checkoutReturn = false }: { openBuyWeek?: boolean; checkoutReturn?: boolean }) {
  const { account, profile, token, developmentToolsEnabled } = useProfile();
  const [editing, setEditing] = useState(false);
  const [banner, showBanner] = useBanner();
  const photo = useSection(loadMemberProfile, token);
  function edit() { setEditing(true); }
  if (!profile) return null;
  if (editing) return <>{banner}<ProfileForm onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); photo.retry(); showBanner('Changes saved'); }} /></>;
  const premium = account?.account_type === 'premium';
  const student = profile.occupational_status === 'student';
  const employed = profile.occupational_status === 'employed';
  const previousWork = profile.occupational_status === 'unemployed' && profile.previously_employed === true;
  const noEducation = profile.no_previous_education && !student && !profile.school_category;
  const occupation = statuses.find(s => s.id === profile.occupational_status)?.label || 'Not added';
  const year = student && !profile.education_review_required && profile.current_study_year && profile.school_category
    ? studyYearLabel(profile.school_category, profile.current_study_year) : null;
  const billingTile = <>
    <span className="profile-tile-icon" aria-hidden="true">$</span>
    <b>Plan and billing</b>
    <small>{premium ? 'Premium · renewal and cancellation' : 'Free plan · see Premium upgrade options'}</small>
    <span className="profile-tile-arrow" aria-hidden="true">→</span>
  </>;
  return <section className="page on profile-dashboard">
    {banner}
    {(checkoutReturn || openBuyWeek) && <p className="notice">
      {checkoutReturn && 'Week tokens appear once Stripe confirms a purchase. '}
      <Link className="text-link" href="/roadmap">Back to Roadmap</Link>
    </p>}
    <div className="profile-hero">
      <div className="profile-hero-identity">
        <div className="profile-hero-top"><h1 className="k">My profile</h1><div className="profile-hero-actions"><button type="button" className="btn ghost sm" onClick={edit}>Edit profile</button></div></div>
        <div className="profile-hero-person">
          <Avatar name={account?.name || ''} photo={photo.state.status === 'ready' ? photo.state.data.photo : null} />
          <h2 className="profile-hero-name"><NameLines name={account?.name || 'Your profile'} /></h2>
        </div>
        <div className="profile-hero-meta"><span className="profile-occupation-pill">{occupation}</span>{account?.email && <span>{account.email}</span>}</div>
      </div>
      <aside className="profile-plan" aria-labelledby="profile-plan-title">
        <p className="k" id="profile-plan-title">Your plan</p>
        <b>{premium ? 'Premium' : 'Free'}</b>
        <p>{premium ? 'Switch goals, re-upload CVs and plan every week whenever you need to.' : '1 goal, 1 CV upload and 1 extra roadmap week a month.'}</p>
        {premium
          ? <Link className="profile-plan-action" href="/profile/billing">Manage billing<span aria-hidden="true">→</span></Link>
          : <button type="button" className="profile-plan-action" onClick={() => openPremium('plan')}>Upgrade to Premium<span aria-hidden="true">→</span></button>}
      </aside>
    </div>
    {!premium && token && <PlanUsage key={token} checkoutReturn={checkoutReturn} token={token} openBuyWeek={openBuyWeek} account={account} />}
    <div className="profile-details">
      <section className="profile-detail" aria-labelledby="profile-background-title">
        <p className="k">Background</p><h2 id="profile-background-title">Your education</h2>
        <dl>
          <div><dt>Occupation</dt><dd>{occupation}</dd></div>
          <div><dt>{student ? 'Current place of education' : 'Place of last education'}</dt><dd>{noEducation ? 'No previous education' : profile.education.institution?.name || 'Not added'}</dd></div>
          <div><dt>{student ? 'Course of study' : 'Course studied'}</dt><dd>{noEducation ? 'Not applicable' : profile.education.course || 'No named course'}</dd></div>
          {!noEducation && profile.occupational_status === 'unemployed' && profile.previously_employed === false && <div><dt>Year of graduation</dt><dd>{profile.education.graduation_year || 'Not added'}{profile.education_review_required && profile.education.graduation_year ? ' · Needs review' : ''}</dd></div>}
          {student && <div><dt>Year of study</dt><dd>{year || 'Needs review'}</dd></div>}
        </dl>
        {profile.education_review_required && !noEducation && <p className="notice">Your saved education needs review for your current status. <button type="button" className="text-link profile-inline-link" onClick={edit}>Review details</button></p>}
      </section>
      {(employed || previousWork) && <section className="profile-detail" aria-labelledby="profile-employment-title">
        <p className="k">Work</p><h2 id="profile-employment-title">{previousWork ? 'Previous employment' : 'Current employment'}</h2>
        <dl><div><dt>{previousWork ? 'Previous employer' : 'Place of employment'}</dt><dd>{profile.employment?.employer || 'Not added'}</dd></div><div><dt>Role</dt><dd>{profile.employment?.role || 'Not added'}</dd></div><div><dt>Industry</dt><dd>{profile.employment?.industry || 'Not added'}</dd></div></dl>
        {(!profile.employment?.employer || !profile.employment?.role || !profile.employment?.industry) && <button type="button" className="text-link profile-add-work profile-inline-link" onClick={edit}>Add your employment details →</button>}
      </section>}
    </div>
    <nav className="profile-tiles" aria-label="Account settings">
      {premium
        ? <Link className="profile-tile profile-tile-billing" href="/profile/billing">{billingTile}</Link>
        : <button type="button" className="profile-tile profile-tile-billing" onClick={() => openPremium('plan')}>{billingTile}</button>}
      <Link className="profile-tile profile-tile-password" href="/forgot-password">
        <span className="profile-tile-icon"><Icon name="lock" /></span>
        <b>Change password</b>
        <small>Reset with an emailed verification code</small>
        <span className="profile-tile-arrow" aria-hidden="true">→</span>
      </Link>
      {token && <ExpertTile key={token} token={token} />}
    </nav>
    <p className="profile-footnote"><Link className="text-link" href="/settings/account">Delete your account in Settings</Link>. For a copy of your data, email <a className="text-link" href={`mailto:${LEGAL_CONTACT}`}>{LEGAL_CONTACT}</a> from your account’s email address. We reply within 30 days.</p>
    {developmentToolsEnabled && <section className="profile-development" aria-label="Development tools"><div><span className="chip">Development</span><h3>Walk through the welcome experience.</h3><p>Preview every question again. Preview answers won’t change your saved profile.</p></div><Link className="btn ghost" href="/onboarding/preview">Preview onboarding</Link></section>}
  </section>;
}
