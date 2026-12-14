import type { Expert } from '@/lib/api/socials';
import { Avatar, Tags } from './network-people';

type Identity = Pick<Expert, 'name' | 'role' | 'field' | 'organisation' | 'years_experience' | 'discussion_topics' | 'skills' | 'bio'>;

export function ExpertIdentity({ person }: { person: Identity }) {
 const years = person.years_experience;
 return <article className="network-card">
  <div className="network-cover" aria-hidden="true"/>
  <div className="network-card-body">
   <div className="network-split"><Avatar name={person.name}/></div>
   <div>
    <h3>{person.name || 'Your name'}</h3>
    <p>{person.role || 'Your role'}{person.organisation && <> at {person.organisation}</>}</p>
    <p className="small">{person.field || 'Your field'}{years !== null && <> · {years === 0 ? 'Under 1 year' : `${years} ${years === 1 ? 'year' : 'years'}`} of experience</>}</p>
   </div>
   <Tags expert={person}/>
   {person.bio && <p className="network-bio">{person.bio}</p>}
  </div>
 </article>;
}
