import { useState } from 'react';
import Link from 'next/link';
import { Icon } from '@/components/ui/icon';
import { ChatDialog } from './chat-controls';
import { useNetwork } from './network-context';
import { ExpertCard, ExpertRow } from './network-people';

type Filters = { field: string; skill: string };
const empty = { field: '', skill: '' };

function FilterDialog({ filters, apply, close }: { filters: Filters; apply: (value: Filters) => void; close: () => void }) {
 const { data } = useNetwork();
 const [selection, setSelection] = useState(filters);
 const fields = Array.from(new Set(data.experts.map(item => item.field))).sort();
 const skills = Array.from(new Map(data.experts.flatMap(item => item.skills.map(skill => [skill.id, skill.name] as const)))).sort((a, b) => a[1].localeCompare(b[1]));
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
 const [query, setQuery] = useState('');
 const [filters, setFilters] = useState(empty);
 const [filtering, setFiltering] = useState(false);
 const { field, skill } = filters;
 const text = query.trim().toLowerCase();
 const count = Number(!!field) + Number(!!skill);
 const active = Boolean(text || count);
 const recommendation = data.recommendation;
 const recommended = !active && data.experts.find(item => item.id === recommendation?.expert_id);
 const matched = recommendation?.matched_skills.map(item => item.name) ?? [];
 const filtered = data.experts.filter(item => (!recommended || item.id !== recommended.id)
  && (!field || item.field === field) && (!skill || item.skills.some(topic => topic.id === skill))
  && [item.name, item.role, item.organisation, item.field, ...item.skills.map(topic => topic.name)].join(' ').toLowerCase().includes(text));

 return <>
  {recommended && recommendation && <section aria-labelledby="socials-recommended">
   <div className="network-split">
    <h2 id="socials-recommended"><Icon name="spark"/>Recommended for you</h2>
    <Link className="network-goal" href="/career-goal"><Icon name="brief"/>{recommendation.role}<Icon name="arrow"/></Link>
   </div>
   <div className="network-cards">
    <ExpertCard expert={recommended} reason={matched.length ? `${recommended.name.split(' ')[0]} can discuss ${new Intl.ListFormat('en-SG').format(matched)}.` : `Based on your ${recommendation.role} career goal.`}/>
   </div>
  </section>}
  <section aria-labelledby="socials-browse">
   <div className="network-split">
    <h2 id="socials-browse">{active ? 'Search results' : recommended ? 'More experts' : 'All experts'}</h2>
    <div className="network-search">
     <label><Icon name="search"/><input type="search" aria-label="Search experts" placeholder="Search by name, role or skill" value={query} onChange={event => setQuery(event.target.value)}/></label>
     <button type="button" className="btn ghost" onClick={() => setFiltering(true)}><Icon name="filter"/>Filters{count ? ` (${count})` : ''}</button>
    </div>
   </div>
   {active && <div className="network-actions network-results">
    <span role="status">{filtered.length} {filtered.length === 1 ? 'expert' : 'experts'}{field && ' · ' + field}{skill && ' · ' + data.experts.flatMap(item => item.skills).find(item => item.id === skill)?.name}</span>
    <button type="button" className="text-link" onClick={() => { setFilters(empty); setQuery(''); }}>Clear filters</button>
   </div>}
   {filtered.length ? <div className="network-rows">{filtered.map(item => <ExpertRow key={item.id} expert={item} mode="browse"/>)}</div>
    : <div className="network-empty">{active ? 'No experts match those filters.' : recommended ? 'Your recommended expert is the only listing for now.' : 'No experts are listed here yet.'}</div>}
   {filtering && <FilterDialog filters={filters} close={() => setFiltering(false)} apply={value => { setFilters(value); setFiltering(false); }}/>}
  </section>
 </>;
}
