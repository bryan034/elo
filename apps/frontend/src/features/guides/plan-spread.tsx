import type { StudyExample } from './types';

const labels = { match: 'Demonstrated', partial: 'Partial', gap: 'No evidence yet' };

export function PlanSpread({ example }: { example: StudyExample }) {
 return <div className="plan-spread">
  <div className="plan-evidence">
   <h3>What {example.name}’s CV shows</h3>
   <dl>{example.skills.map(({ name, status, evidence }) => <div key={name}>
    <dt>{name} <span className={`plan-${status}`}>{labels[status]}</span></dt>
    <dd>{evidence}</dd>
   </div>)}</dl>
  </div>
  <div className="plan-week">
   <h3>{example.name}’s study roadmap</h3>
   <ol>{example.week.map(({ day, minutes, task, instruction }) => <li key={day}>
    <span>{day} · {minutes} min</span><strong>{task}</strong>{instruction}
   </li>)}</ol>
  </div>
 </div>;
}
