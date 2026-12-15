import { Icon } from '@/components/ui/icon';
import { openPremium } from '@/lib/api/premium';
import type { ApplicationStatus } from '@/lib/api/socials';
import { ApplyLink, hasExpertListing } from './expert-entry';
import { ExpertTeaser } from './expert-teaser';
import '@/styles/expert-network.css';

export function NetworkUpgrade({ status, paused }: { status: ApplicationStatus; paused: boolean }) {
 if (paused) return <section className="card socials-panel">
  <h2>Networking access paused</h2>
  <p>Contact the elo team about your access. Your Premium plan is unchanged.</p>
  <ApplyLink status={status}/>
 </section>;
 return <ExpertTeaser><section className="network-upgrade" aria-labelledby="network-offer">
  <div className="network-offer">
   <div className="network-cover" aria-hidden="true"/>
   <div className="network-offer-body">
    <span className="network-lock"><Icon name="lock"/></span>
    <span className="network-plan"><Icon name="crown"/> Premium members only</span>
    <h2 id="network-offer">Meet someone who’s already doing the job.</h2>
    <p>Meet members who have worked in your target role or company, and book one-on-one coffee chats with experts.</p>
    <button type="button" className="btn pri" onClick={() => openPremium('network')}>Upgrade to Premium <Icon name="arrow"/></button>
   </div>
  </div>
  {!hasExpertListing(status) && <div className="network-offer-foot">
   {status === 'none' && <span>Want to share your own experience? You can apply for free.</span>}
   <ApplyLink status={status}/>
  </div>}
 </section></ExpertTeaser>;
}
