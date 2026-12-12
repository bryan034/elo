import type { Expert } from '@/lib/api/socials';

type Identity = Pick<Expert, 'name' | 'role' | 'field' | 'organisation' | 'years_experience' | 'skills'>;

export function ExpertIdentity({ person, verified = false }: { person: Identity; verified?: boolean }) {
 const initials = person.name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
 const years = person.years_experience;
 return <>
  <header>
   <span className="socials-initials" aria-hidden="true">{initials || '…'}</span>
   <div><h3>{person.name || 'Your name'}</h3><p>{person.role || 'Your role'}{person.organisation && <> at {person.organisation}</>}</p></div>
  </header>
  {verified && <span className="socials-proof"><span aria-hidden="true">✓</span> Work email verified</span>}
  <p className="small">{person.field || 'Your field'}{years !== null && <> · {years === 0 ? 'Under 1 year' : `${years} ${years === 1 ? 'year' : 'years'}`} of experience</>}</p>
  {person.skills.length > 0 && <ul className="socials-skills" aria-label="Discussion skills">
   {person.skills.map(skill => <li key={skill.id}>{skill.name}</li>)}
  </ul>}
 </>;
}
