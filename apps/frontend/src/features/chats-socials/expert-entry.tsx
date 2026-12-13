"use client";

import Link from 'next/link';
import { Icon } from '@/components/ui/icon';
import { loadExpertStatus, type ApplicationStatus } from '@/lib/api/socials';
import { useSection } from '@/lib/api/workspace-summary';

const inbox = '/chats-socials#expert-inbox';
const apply = '/chats-socials/apply';

const entries = {
 none: { title: 'Host a coffee chat', action: 'Apply to be an expert', note: 'Share what you’ve learned with someone exploring your field.' },
 draft: { title: 'Finish your expert application', action: 'Continue application', note: 'Your draft is saved. Pick up where you left off.' },
 submitted: { title: 'Application under review', action: 'View application', note: 'The elo team is reviewing your experience and work email.' },
 declined: { title: 'Your application needs changes', action: 'Revise application', note: 'See the team’s feedback and update your details.' },
 approved: { title: 'Expert application approved', action: 'Open expert inbox', note: 'Manage coffee chat requests from members.' },
 listed: { title: 'Expert inbox', action: 'Open expert inbox', note: 'Manage coffee chat requests from members.' },
 inactive: { title: 'Expert listing paused', action: 'Open expert inbox', note: 'You can still manage existing bookings.' },
};

export function hasExpertListing(status: ApplicationStatus) {
 return status === 'approved' || status === 'listed' || status === 'inactive';
}

export function ApplyLink({ status }: { status: ApplicationStatus }) {
 if (hasExpertListing(status)) return null;
 return <Link className="btn ghost network-apply" href={apply}><Icon name="cap"/>{status === 'none' ? 'Become an expert' : entries[status].action}</Link>;
}

export function ExpertInvitation({ status }: { status: ApplicationStatus }) {
 if (hasExpertListing(status)) return null;
 const entry = entries[status];
 return <section className="socials-invitation" aria-labelledby="host-heading">
  <span className="socials-cup" aria-hidden="true"><Icon name="chat"/></span>
  <div>
   <h2 id="host-heading">{entry.title}</h2>
   <p>{entry.note}{status === 'none' && ' You can apply on any plan.'}</p>
  </div>
  <Link className="btn pri" href={apply}>{entry.action}<span aria-hidden="true">→</span></Link>
 </section>;
}

export function ExpertTile({ token }: { token: string }) {
 const { state, retry } = useSection(loadExpertStatus, token);
 const icon = <span className="profile-tile-icon" aria-hidden="true"><Icon name="chat"/></span>;
 if (state.status === 'error') return <button type="button" className="profile-tile profile-tile-expert" onClick={retry}>
  {icon}<b>Expert application</b><small>Couldn’t load status. Try again</small>
 </button>;
 if (state.status === 'loading') return <div className="profile-tile profile-tile-expert" aria-busy="true">
  {icon}<b>Expert application</b><small>Checking status…</small>
 </div>;
 const status = state.data.status;
 const entry = entries[status];
 return <Link className="profile-tile profile-tile-expert" href={hasExpertListing(status) ? inbox : apply}>
  {icon}<b>{status === 'submitted' ? entry.title : entry.action}</b>
  <small>{entry.note}</small><span className="profile-tile-arrow" aria-hidden="true">→</span>
 </Link>;
}
