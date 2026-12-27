import type { ReactNode } from 'react';
import type { Expert } from '@/lib/api/socials';
import { ExpertReviewLabel } from './expert-review-label';
import { Avatar, Tags } from './network-people';

type Identity = Pick<Expert, 'name' | 'role' | 'field' | 'organisation' | 'years_experience' | 'skills' | 'bio' | 'linkedin_url' | 'verified' | 'photo'>;

export const expertPhotoSharing = 'Your photo appears on your expert listing only when Network discovery is on.';

export function ExpertIdentity({ person, children }: { person: Identity; children?: ReactNode }) {
 const years = person.years_experience;
 return <>
  <div className="network-cover" aria-hidden="true"/>
  <div className="network-card-body">
   <div className="network-split"><Avatar name={person.name} photo={person.photo}/></div>
   <div>
    <h3>{person.name || 'Your name'}</h3>
    <p>{person.role || 'Your role'}{person.organisation && <> at {person.organisation}</>}</p>
    <p className="small">{person.field || 'Your field'}{years !== null && <> · {years === 0 ? 'Under 1 year' : `${years} ${years === 1 ? 'year' : 'years'}`} of experience</>}</p>
   </div>
   <ExpertReviewLabel verified={person.verified}/>
   <Tags expert={person}/>
   {person.bio && <p className="network-bio">{person.bio}</p>}
   {person.linkedin_url && <a className="text-link expert-linkedin" href={person.linkedin_url} target="_blank" rel="noreferrer">{person.linkedin_url}</a>}
   {children}
  </div>
 </>;
}
