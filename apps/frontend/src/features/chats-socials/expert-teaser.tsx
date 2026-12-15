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

function TeaserWindow({ experts, className }: { experts: TeaserExpert[]; className: string }) {
 return <div className={className} aria-hidden="true" inert>
  <div className="teaser-track">
   {[...experts, ...experts].map((expert, i) => <TeaserCard key={i} expert={expert}/>)}
  </div>
 </div>;
}

export function ExpertTeaser({ children }: { children: React.ReactNode }) {
 return <div className="network-stage">
  <TeaserWindow className="teaser-row" experts={TEASER_EXPERTS}/>
  <TeaserWindow className="teaser-column" experts={TEASER_EXPERTS.filter((_, i) => i % 2 === 0)}/>
  {children}
  <TeaserWindow className="teaser-column reverse" experts={TEASER_EXPERTS.filter((_, i) => i % 2 === 1)}/>
 </div>;
}
