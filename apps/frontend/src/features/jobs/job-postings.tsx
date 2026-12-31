import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { CardSkeleton } from '@/components/ui/workspace-ui';
import { upgradeInstead } from '@/features/career/goal-limit';
import { JobsError, readPosting, testPostings, type Application, type Posting, type TestPosting } from '@/lib/api/jobs';
import { formatDate } from '@/lib/format';
import { noteApplyVisit } from './application-check';
import { closed, employerLink, explain, industries, jobTypes, providers, statuses, workplaces } from './job-labels';
import type { JobsActions } from './search-jobs';

function SaveJob({ actions, posting }: { actions: JobsActions; posting: Posting | TestPosting }) {
  const [busy, setBusy] = useState(false);
  const item = actions.tracked.get(posting.id);
  if (item) return <button type="button" className="jobs-text" onClick={() => actions.goTo(item.status === 'saved' ? 'saved-jobs' : 'applications')}>
    <Icon name="bookmark" />{statuses[item.status]}
  </button>;
  return <button type="button" className="btn ghost" disabled={busy} onClick={async () => {
    setBusy(true);
    try { await actions.save(posting); } finally { setBusy(false); }
  }}><Icon name="bookmark" />{busy ? 'Saving…' : 'Save job'}</button>;
}

export function EmployerApply({ url, id, title, company, accountId, item }: {
  url: string; id: string; title: string; company: string; accountId: string; item?: Application
}) {
  const href = employerLink(url);
  if (!href) return null;
  function visit() {
    if (!item || item.status === 'saved') noteApplyVisit(accountId, { id, title, company }, item?.id);
  }
  return <a href={href} className="btn pri" target="_blank" rel="noopener noreferrer" onClick={visit}
    onAuxClick={event => { if (event.button === 1) visit(); }}>
    Apply on employer site <span aria-hidden="true">↗</span><span className="visually-hidden"> in a new tab</span>
  </a>;
}

export function LiveRole({ actions, posting, limited }: { actions: JobsActions; posting: Posting; limited: boolean }) {
  const [open, setOpen] = useState(false);
  const [fresh, setFresh] = useState<Posting>();
  const [problem, setProblem] = useState('');
  const [removed, setRemoved] = useState(false);

  useEffect(() => {
    if (!open || fresh || removed) return;
    const request = new AbortController();
    setProblem('');
    readPosting(actions.token, posting.id, request.signal).then(value => {
      if (!request.signal.aborted) setFresh(value);
    }).catch(error => {
      if (request.signal.aborted) return;
      if (error instanceof JobsError && error.status === 404) setRemoved(true);
      else setProblem('Could not refresh this posting. Check the employer’s site for current details.');
    });
    return () => request.abort();
  }, [actions.token, open, posting.id, fresh, removed]);

  const role = fresh ?? posting;
  const listing = employerLink(role.listing_url);
  const ended = removed || role.status === 'closed' || closed(role.application_deadline);
  const matches = posting.matched_skills;
  return <li className="jobs-row">
    <div className="jobs-row-main">
      <h3>{role.title}</h3>
      <p className="jobs-company">{role.company}{role.department && <span> / {role.department}</span>}</p>
      <div className="jobs-meta">
        <span>{role.location}</span><span>{jobTypes[role.job_type]}</span><span>{workplaces[role.workplace]}</span>
        {role.application_deadline && <span className="jobs-date">Closes {formatDate(role.application_deadline)}</span>}
      </div>
      {matches && matches.length > 0 && <div className="jobs-matches" aria-label="Skills from your profile">
        <span>In your Skills Profile</span>{matches.map(skill => <span key={skill}>{skill}</span>)}
      </div>}
      <button type="button" className="jobs-text" aria-expanded={open} aria-controls={'details-' + role.id}
        onClick={() => setOpen(value => !value)}>{open ? 'Hide details' : 'Job details'} <span aria-hidden="true">{open ? '−' : '+'}</span></button>
    </div>
    <div className="jobs-actions">
      {ended ? <span className="jobs-warning">No longer open</span> : <>
        <SaveJob actions={actions} posting={role} />
        <EmployerApply url={role.apply_url} id={role.id} title={role.title} company={role.company}
          accountId={actions.accountId} item={actions.tracked.get(role.id)} />
      </>}
    </div>
    <div className="jobs-expanded" id={'details-' + role.id} hidden={!open}>
      {open && <>
        {role.excerpt && <p>{role.excerpt}</p>}
        <div className="jobs-meta">
          <span>{industries[role.industry]}</span><span>Listed via {providers[role.provider]}</span>
          <span>{role.posted_at_estimated ? 'Posting date not supplied' : 'Posted ' + formatDate(role.posted_at)}</span>
        </div>
        {matches && <p className="small">{matches.length ? 'The listing mentions these skills. This is not a rating of your ability.' : 'No profile skill names matched the listing.'}</p>}
        {problem && <p role="status">{problem}</p>}
        {listing && <div className="jobs-inline">
          <a className="jobs-text" href={listing} target="_blank" rel="noopener noreferrer">Full posting <span aria-hidden="true">↗</span></a>
          <Link className="jobs-text" href={`/career-goal/job-description?new=1&job_url=${encodeURIComponent(listing)}`} onClick={upgradeInstead(limited)}>Use as career goal</Link>
        </div>}
      </>}
    </div>
  </li>;
}

export function TestOpenings({ actions }: { actions: JobsActions }) {
  const [open, setOpen] = useState(false);
  const [roles, setRoles] = useState<TestPosting[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    const request = new AbortController();
    setError('');
    testPostings(actions.token, request.signal).then(data => {
      if (!request.signal.aborted) setRoles(data);
    }).catch(problem => { if (!request.signal.aborted) setError(explain(problem)); });
    return () => request.abort();
  }, [actions.token, open]);

  return <section className="jobs-pilot" aria-label="Local application test">
    <div className="jobs-section-heading">
      <div><h2>Try a test application</h2>
        <p>Use synthetic data only. The test employer runs locally and never contacts a real employer.</p></div>
      <button type="button" className="btn ghost" aria-controls="local-openings" aria-expanded={open}
        onClick={() => setOpen(!open)}>{open ? 'Hide test jobs' : 'Show test jobs'}</button>
    </div>
    <div id="local-openings" hidden={!open}>
      {error && <p role="alert">{error}</p>}
      {open && !roles && !error && <CardSkeleton label="Loading test jobs" />}
      {roles?.length === 0 && <p className="jobs-copy">There are no open test roles.</p>}
      <ul className="jobs-list" aria-label="Test jobs">
        {roles?.map(role => {
          const item = actions.tracked.get(role.id);
          return <li key={role.id} className="jobs-row">
            <div className="jobs-row-main">
              <h3>{role.title}</h3><p className="jobs-company">{role.company}</p>
              <p className="jobs-copy">{role.excerpt}</p>
            </div>
            <div className="jobs-actions">
              <SaveJob actions={actions} posting={role} />
              {item?.delivery?.state === 'uncertain' ? <span className="jobs-warning">Delivery uncertain</span>
                : (!item || item.status === 'saved') && <button type="button" className="btn pri"
                  onClick={() => actions.apply(role.id)}>Apply with elo</button>}
            </div>
          </li>;
        })}
      </ul>
    </div>
  </section>;
}
