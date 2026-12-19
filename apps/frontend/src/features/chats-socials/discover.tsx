import { useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { ChatDialog } from './chat-controls';
import { useNetwork } from './network-context';
import { Recommendations } from './recommendations';
import { ExpertRow, MemberRow } from './network-people';

type Filters = { field: string; skill: string };
const empty = { field: '', skill: '' };

function FilterDialog({ filters, apply, close }: { filters: Filters; apply: (value: Filters) => void; close: () => void }) {
 const { data } = useNetwork();
 const experts = data.experts.filter(item => item.accepting);
 const [selection, setSelection] = useState(filters);
 const fields = Array.from(new Set(experts.map(item => item.field))).sort();
 const skills = Array.from(new Map(experts.flatMap(item => item.skills.map(skill => [skill.id, skill.name] as const)))).sort((a, b) => a[1].localeCompare(b[1]));
 return <ChatDialog title="Filter experts" busy={false} close={close}>
  <form className="socials-form network-filters" onSubmit={event => { event.preventDefault(); apply(selection); }}>
   <label>Field<select value={selection.field} onChange={event => setSelection({ ...selection, field: event.target.value })}>
    <option value="">All fields</option>{fields.map(item => <option key={item}>{item}</option>)}
   </select></label>
   <label>Skill<select value={selection.skill} onChange={event => setSelection({ ...selection, skill: event.target.value })}>
    <option value="">All skills</option>{skills.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
   </select></label>
   <div className="network-split">
    <button type="button" className="btn ghost" onClick={() => apply(empty)}>Clear filters</button>
    <button type="submit" className="btn pri">Show results</button>
   </div>
  </form>
 </ChatDialog>;
}

export function Discover() {
 const { data } = useNetwork();
 const experts = data.experts.filter(item => item.accepting);
 const [query, setQuery] = useState('');
 const [filters, setFilters] = useState(empty);
 const [filtering, setFiltering] = useState(false);
 const { field, skill } = filters;
 const text = query.trim().toLowerCase();
 const count = Number(!!field) + Number(!!skill);
 const active = Boolean(text || count);
 const recommended = new Set(active ? [] : data.recommendations.map(item => item.expert_id));
 const filtered = experts.filter(item => !recommended.has(item.id)
  && (!field || item.field === field) && (!skill || item.skills.some(topic => topic.id === skill))
  && [item.name, item.role, item.organisation, item.field, ...item.skills.map(topic => topic.name)].join(' ').toLowerCase().includes(text));
 const allRecommended = !active && experts.length > 0 && !filtered.length;

 return <>
  {!active && <Recommendations/>}
  <section aria-labelledby={allRecommended ? undefined : 'socials-browse'} aria-label={allRecommended ? 'Search experts' : undefined}>
   <div className="network-split">
    {!allRecommended && <h2 id="socials-browse">{active ? 'Search results' : recommended.size ? 'More experts' : 'All experts'}</h2>}
    <div className="network-search">
     <label><Icon name="search"/><input type="search" aria-label="Search experts" placeholder="Search by name, role or skill" value={query} onChange={event => setQuery(event.target.value)}/></label>
     <button type="button" className="btn ghost" onClick={() => setFiltering(true)}><Icon name="filter"/>Filters{count ? ` (${count})` : ''}</button>
    </div>
   </div>
   {active && <div className="network-actions network-results">
    <span role="status">{filtered.length} {filtered.length === 1 ? 'expert' : 'experts'}{field && ' · ' + field}{skill && ' · ' + experts.flatMap(item => item.skills).find(item => item.id === skill)?.name}</span>
    <button type="button" className="text-link" onClick={() => { setFilters(empty); setQuery(''); }}>Clear filters</button>
   </div>}
   {filtered.length ? <div className="network-rows">{filtered.map(item => <ExpertRow key={item.id} expert={item} mode="browse"/>)}</div>
    : !allRecommended && <div className="network-empty">{active ? 'No experts match those filters.' : 'No experts are listed here yet.'}</div>}
   {filtering && <FilterDialog filters={filters} close={() => setFiltering(false)} apply={value => { setFilters(value); setFiltering(false); }}/>}
  </section>
  {!active && data.goal_available && (data.goal_role || data.goal_company) && <section aria-labelledby="member-matches">
   <h2 id="member-matches">People with relevant experience</h2>
   <p className="small">Members who worked in your target role or at your target company.</p>
   {data.members.length ? <div className="network-rows">{data.members.map(member => <MemberRow member={member} key={member.id}/>)}</div>
    : <p className="network-empty">No members have shared matching experience yet.</p>}
  </section>}
 </>;
}
