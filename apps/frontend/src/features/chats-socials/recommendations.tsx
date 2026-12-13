import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import type { Expert, ExpertMatch } from '@/lib/api/socials';
import { useNetwork } from './network-context';
import { ExpertCard } from './network-people';

export function matchReason(expert: Expert, match: ExpertMatch) {
 const name = expert.name.split(' ')[0];
 const skills = match.matched_skills.map(item => item.name);
 if (skills.length) return `${name} can discuss ${new Intl.ListFormat('en-SG').format(skills)}.`;
 return match.role_match ? `${name} has experience in your target role.` : `${name} works in your chosen field, ${expert.field}.`;
}

function MatchCards({ matches }: { matches: { expert: Expert; match: ExpertMatch }[] }) {
 const track = useRef<HTMLDivElement>(null);
 const [edges, setEdges] = useState({ start: true, end: true });
 function measure() {
  const row = track.current;
  if (row) setEdges({ start: row.scrollLeft <= 2, end: row.scrollLeft + row.clientWidth >= row.scrollWidth - 2 });
 }
 useEffect(() => {
  if (!track.current) return;
  const observer = new ResizeObserver(measure);
  observer.observe(track.current);
  return () => observer.disconnect();
 }, [matches.length]);
 function move(direction: number) {
  const row = track.current;
  if (!row || row.children.length < 2) return;
  const distance = row.children[1].getBoundingClientRect().left - row.children[0].getBoundingClientRect().left;
  row.scrollBy({ left: direction * distance, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
 }
 return <>
  {!(edges.start && edges.end) && <div className="network-pager">
   <button type="button" className="btn ghost sm" aria-label="Previous expert" disabled={edges.start} onClick={() => move(-1)}><Icon name="chevronLeft"/></button>
   <button type="button" className="btn ghost sm" aria-label="Next expert" disabled={edges.end} onClick={() => move(1)}><Icon name="chevronLeft"/></button>
  </div>}
  <div className="network-cards" ref={track} onScroll={measure}>
   {matches.map(({ expert, match }) => <ExpertCard key={expert.id} expert={expert} reason={matchReason(expert, match)}/>)}
  </div>
 </>;
}

export function Recommendations() {
 const { data, refresh } = useNetwork();
 const byId = new Map(data.experts.map(expert => [expert.id, expert]));
 const matches = data.recommendations.flatMap(match => {
  const expert = byId.get(match.expert_id);
  return expert ? [{ expert, match }] : [];
 });
 return <section className="network-matches" aria-labelledby="socials-recommended">
  <h2 id="socials-recommended"><Icon name="spark"/>Recommended for you</h2>
  {data.goal_role && <div className="network-goal-line">Career goal
   <Link className="network-goal" href="/career-goal"><Icon name="brief"/>{data.goal_role}<Icon name="arrow"/></Link>
  </div>}
  {matches.length ? <MatchCards key={data.goal_role} matches={matches}/> : <div className="network-empty">
   {!data.goal_available ? <>
    <p>We couldn’t load your career goal. You can still browse experts below.</p>
    <button type="button" className="btn ghost sm" onClick={refresh}>Retry recommendations</button>
   </> : data.goal_role ? <p>No experts match this goal yet. Browse all experts below.</p> : <>
    <h3>What role are you working towards?</h3>
    <p>Set a career goal to find experts who work in that role or share your target skills.</p>
    <Link className="btn ghost sm" href="/career-goal">Set a career goal<Icon name="arrow"/></Link>
   </>}
  </div>}
 </section>;
}
