import { Cover } from './network-art';
import { TEASER_EXPERTS, type TeaserExpert } from './teaser-experts';

function TeaserCard({ expert }: { expert: TeaserExpert }) {
 return <article className="network-card">
  <Cover/>
  <div className="network-card-body">
   <div className="network-split">
    <span className="network-avatar teaser-blur">{expert.initials}</span>
    <div className="member-tags"><span className="member-expert">✦ Expert</span></div>
   </div>
   <div>
    <h3 className="teaser-blur">Firstname Lastname</h3>
    <p>{expert.role} at {expert.organisation}</p>
    <p className="small">{expert.years} years of experience</p>
   </div>
   <ul className="socials-skills">{expert.skills.map(skill => <li key={skill}>{skill}</li>)}</ul>
  </div>
 </article>;
}

function TeaserColumn({ experts, reverse }: { experts: TeaserExpert[]; reverse?: boolean }) {
 return <div className={reverse ? 'teaser-column reverse' : 'teaser-column'} aria-hidden="true" inert>
  <div className="teaser-track">
   {[...experts, ...experts].map((expert, i) => <TeaserCard key={i} expert={expert}/>)}
  </div>
 </div>;
}

export function ExpertTeaser({ children }: { children: React.ReactNode }) {
 return <div className="network-stage">
  <TeaserColumn experts={TEASER_EXPERTS.filter((_, i) => i % 2 === 0)}/>
  {children}
  <TeaserColumn experts={TEASER_EXPERTS.filter((_, i) => i % 2 === 1)} reverse/>
 </div>;
}
