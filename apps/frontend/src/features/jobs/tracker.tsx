import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Icon } from '@/components/ui/icon';
import { removeApplication, saveJobLink, updateApplication, updateApplicationDetails,
  type Application, type ApplicationStatus, type JobLink, type JobType } from '@/lib/api/jobs';
import { formatDate, formatDateTime } from '@/lib/format';
import { employerLink, explain, jobTypes, statuses } from './job-labels';
import { EmployerApply } from './job-postings';
import type { JobsActions } from './search-jobs';

const stages = Object.keys(statuses) as ApplicationStatus[];
const pipeline = stages.filter(stage => stage !== 'saved');
type TrackerProps = { items: Application[]; saved: boolean; actions: JobsActions; removed: (item: Application) => void };
type RowProps = Pick<TrackerProps, 'actions' | 'removed'> & { item: Application; change: (item: Application, status: ApplicationStatus) => Promise<void> };

function followUp(item: Application) {
  return ['withdrawn', 'rejected'].includes(item.status) ? null : item.follow_up_at;
}

function nextDate(item: Application) {
  return (item.status === 'saved' ? item.deadline : followUp(item)) || '9999-12-31';
}

export function Tracker({ items, saved, actions, removed }: TrackerProps) {
  const [stage, setStage] = useState<ApplicationStatus | 'all'>('all');
  const [adding, setAdding] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const list = items.filter(item => stage === 'all' || item.status === stage)
    .sort((a, b) => nextDate(a).localeCompare(nextDate(b)));
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Singapore' }).format(new Date());
  const next = saved
    ? list.find(item => item.deadline && item.deadline >= today) ?? list.findLast(item => item.deadline)
    : list.find(item => followUp(item));
  const overdue = next && nextDate(next) < today;

  async function change(item: Application, status: ApplicationStatus) {
    if (item.status === status) return;
    try {
      const row = await updateApplication(actions.token, item, status);
      actions.remember(row, row.status === 'saved' ? `Moved ${item.snapshot.title} to Saved.`
        : `${item.snapshot.title} is now in Applications under ${statuses[row.status]}.`);
      setStage('all');
    } catch (problem) { actions.recover(problem); }
  }

  function close() {
    setAdding(false);
    opener.current?.focus();
  }

  return <section className="jobs-tracker">
    <div className="jobs-section-heading">
      <div><h2>{saved ? 'Saved jobs' : 'Your applications'}</h2>
        <p>{saved ? 'Prepare your application and keep deadlines in Calendar.' : 'Track the next step and set a follow-up date in Calendar.'}</p>
      </div>
      {saved && <button type="button" ref={opener} className="btn pri" aria-expanded={adding} onClick={() => setAdding(!adding)}>
        <Icon name="link" />Save a job from a link
      </button>}
    </div>
    {adding && <SaveLink actions={actions} close={close} />}
    {!saved && <div className="jobs-stages" role="group" aria-label="Filter by application status">
      <button type="button" aria-pressed={stage === 'all'} onClick={() => setStage('all')}>All <span>{items.length}</span></button>
      {pipeline.map(value => <button key={value} type="button" aria-pressed={stage === value} onClick={() => setStage(value)}
        onDragOver={event => event.preventDefault()} onDrop={event => {
          event.preventDefault();
          const id = event.dataTransfer.getData('application/x-elo-job');
          const item = items.find(row => row.id === id);
          if (item) void change(item, value);
        }}>
        {statuses[value]} <span>{items.filter(item => item.status === value).length}</span>
      </button>)}
    </div>}
    {next && <div className="jobs-next">
      <Icon name="cal" /><p><strong>{saved ? (overdue ? 'Deadline passed' : 'Next deadline') : (overdue ? 'Follow-up overdue' : 'Next follow-up')}</strong> {formatDate(nextDate(next))} for {next.snapshot.title} at {next.snapshot.company}</p>
      <Link href="/calendar">View Calendar</Link>
    </div>}
    {list.length > 0 ? <ul className="jobs-list" aria-label={saved ? 'Shortlist' : 'Applications'}>
      {list.map(item => <TrackedRole key={item.id} item={item} actions={actions} removed={removed} change={change} />)}
    </ul> : <div className="jobs-empty">
      <h3>{stage !== 'all' ? `No applications in ${statuses[stage]}` : saved ? 'Your shortlist is empty' : 'No applications yet'}</h3>
      <p>{stage !== 'all' ? 'Choose another stage to see more roles.' : saved ? 'Save a role from search or paste a link above.' : 'Apply from Saved or confirm an application after visiting the employer’s site.'}</p>
      {stage !== 'all' ? <button className="btn ghost" type="button" onClick={() => setStage('all')}>Show all applications</button>
        : <button type="button" className="btn ghost" onClick={() => actions.goTo(saved ? 'find-jobs' : 'saved-jobs')}>{saved ? 'Browse jobs' : 'View saved jobs'}</button>}
    </div>}
  </section>;
}

function TrackedRole({ item, actions, removed, change }: RowProps) {
  const { snapshot, delivery } = item;
  const [busy, setBusy] = useState(false);
  const { confirm, dialog } = useConfirm();
  const saved = item.status === 'saved';
  const test = item.source === 'test';
  const link = employerLink(snapshot.listing_url);
  const ended = ['closed', 'removed'].includes(item.posting_status);
  const history = item.history ?? [];

  async function remove() {
    const yes = await confirm({
      title: `Remove ${snapshot.title}?`, body: test && delivery && delivery.state !== 'failed'
        ? 'This removes the local test record, notes and history. Duplicate protection stays in place until you reset Jobs or delete your account.'
        : 'This removes the job, its notes and its history from your tracker. It cannot withdraw an application.',
      confirmLabel: 'Remove job', cancelLabel: 'Cancel', tone: 'danger'
    });
    if (!yes) return;
    setBusy(true);
    try { await removeApplication(actions.token, item); removed(item); }
    catch (problem) { actions.recover(problem); }
    finally { setBusy(false); }
  }

  return <li className="jobs-row" draggable={!saved && !busy}
    onDragStart={event => event.dataTransfer.setData('application/x-elo-job', item.id)}>
    <div className="jobs-row-main">
      <h3>{snapshot.title}</h3>
      <p className="jobs-company">{snapshot.company}{snapshot.location && <span> / {snapshot.location}</span>}</p>
      <div className="jobs-meta">
        {snapshot.job_type !== 'unknown' && <span>{jobTypes[snapshot.job_type]}</span>}
        {item.source === 'link' && <span>Added from a link</span>}
        {ended && <span>No longer listed</span>}
        {!test && item.posting_status === 'unknown' && saved && <span>Check availability on the employer’s site</span>}
        {!test && !saved && <span>Self-reported</span>}
        {test && <span className="jobs-test-label">Local test only</span>}
      </div>
      {delivery?.state === 'received' && <p className="jobs-receipt">Test receipt <strong>{delivery.receipt_id}</strong> · {formatDateTime(delivery.recorded_at)}. Later status changes are self-reported.</p>}
      {delivery?.state === 'uncertain' && <p className="jobs-warning">Test delivery uncertain. Do not submit again.</p>}
      {delivery?.state === 'failed' && <p className="jobs-warning">The test employer declined the submission. No receipt was issued.</p>}
      <dl className="jobs-dates">
        {item.deadline && <div><dt>Deadline</dt><dd>{formatDate(item.deadline)}</dd></div>}
        {item.applied_at && <div><dt>Applied</dt><dd>{formatDate(item.applied_at)}</dd></div>}
        {item.follow_up_at && <div><dt>{followUp(item) ? 'Follow up' : 'Past reminder'}</dt><dd>{formatDate(item.follow_up_at)}</dd></div>}
      </dl>
      {item.notes && <p className="jobs-note">{item.notes}</p>}
    </div>
    <div className="jobs-actions">
      {saved && !ended && (test ? delivery?.state !== 'uncertain' && <button className="btn pri" type="button" onClick={() => actions.apply(item.posting_id)}>Apply with elo</button>
        : <EmployerApply accountId={actions.accountId} id={item.posting_id} title={snapshot.title} company={snapshot.company} item={item} url={snapshot.apply_url} />)}
      {(!test || !saved) && <label className="jobs-status">Status
        <select disabled={busy} value={item.status} onChange={async event => {
          setBusy(true);
          try { await change(item, event.target.value as ApplicationStatus); } finally { setBusy(false); }
        }}>
          {(test ? pipeline : stages).map(value => <option key={value} value={value}>{statuses[value]}</option>)}
        </select>
      </label>}
    </div>
    <div className="jobs-record">
      <details>
        <summary>{saved ? 'Prepare application' : 'Dates and notes'}</summary>
        <Details key={item.version} item={item} actions={actions} />
      </details>
      <details>
        <summary>Status history</summary>
        <ol className="jobs-history">
          {history.map(({ status, at }, index) => <li key={index}><span>{statuses[status]}</span><time dateTime={at}>{formatDateTime(at)}</time></li>)}
          {!history.length && <li>{statuses[item.status]} as of {formatDate(item.updated_at)}</li>}
        </ol>
      </details>
      <div className="jobs-inline">
        {link && <a className="jobs-text" href={link} target="_blank" rel="noopener noreferrer">View job <span aria-hidden="true">↗</span></a>}
        <button className="jobs-text jobs-remove" type="button" aria-label={`Remove ${snapshot.title}`} disabled={busy} onClick={remove}>Remove</button>
      </div>
    </div>
    {dialog}
  </li>;
}

function Details({ item, actions }: { item: Application; actions: JobsActions }) {
  const [fields, setFields] = useState({
    applied_at: item.applied_at ?? null, deadline: item.deadline ?? null, follow_up_at: item.follow_up_at ?? null, notes: item.notes ?? ''
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      actions.remember(await updateApplicationDetails(actions.token, item, fields), 'Dates and notes saved.');
    } catch (problem) { setError(explain(problem)); actions.recover(problem); }
    finally { setBusy(false); }
  }
  return <form className="jobs-fields jobs-edit" onSubmit={save}>
    {item.status === 'saved' && <p>Check the requirements, choose a CV in <Link href="/cv">Skills Profile</Link> and note anything else you need.</p>}
    <div className="jobs-field-grid">
      {(['deadline', 'applied_at', 'follow_up_at'] as const).map(key =>
        key === 'applied_at' && item.status === 'saved' && !item.applied_at ? null :
          <label key={key}>{{ applied_at: 'Applied date', deadline: 'Deadline', follow_up_at: 'Follow-up date' }[key]}
            <input type="date" value={fields[key] ?? ''} onChange={event => setFields({ ...fields, [key]: event.target.value || null })} />
          </label>)}
    </div>
    <label>Notes<textarea rows={3} maxLength={4000} value={fields.notes} onChange={event => setFields({ ...fields, notes: event.target.value })} /></label>
    {error && <p role="alert">{error}</p>}
    <button type="submit" className="btn pri" disabled={busy}>{busy ? 'Saving…' : 'Save details'}</button>
  </form>;
}

function SaveLink({ actions, close }: { actions: JobsActions; close: () => void }) {
  const [link, setLink] = useState<JobLink>({ url: '', title: '', company: '', location: '', job_type: 'unknown' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const item = await saveJobLink(actions.token, link);
      actions.remember(item, actions.tracked.has(item.posting_id) ? 'This job is already in your tracker.' : `Saved ${item.snapshot.title}.`);
      close();
    } catch (problem) { setError(explain(problem)); setBusy(false); }
  }
  return <form className="jobs-fields jobs-edit" aria-label="Save a job from a link" onSubmit={submit}>
    <label>Job link<input type="url" autoFocus required maxLength={2000} placeholder="https://" value={link.url} onChange={event => setLink({ ...link, url: event.target.value })} /></label>
    <p className="small">elo saves the link without opening it. Enter the details from the posting.</p>
    <div className="jobs-field-grid">
      <label>Job title<input required maxLength={200} value={link.title} onChange={event => setLink({ ...link, title: event.target.value })} /></label>
      <label>Employer<input required maxLength={120} value={link.company} onChange={event => setLink({ ...link, company: event.target.value })} /></label>
      <label>Location (optional)<input maxLength={120} value={link.location} onChange={event => setLink({ ...link, location: event.target.value })} /></label>
      <label>Job type<select value={link.job_type} onChange={event => setLink({ ...link, job_type: event.target.value as JobType })}>
        {Object.entries(jobTypes).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select></label>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="jobs-inline"><button className="btn pri" disabled={busy}>{busy ? 'Saving…' : 'Save job'}</button>
      <button type="button" className="btn ghost" disabled={busy} onClick={close}>Cancel</button></div>
  </form>;
}
