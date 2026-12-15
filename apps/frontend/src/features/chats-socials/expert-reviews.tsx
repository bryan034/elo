import { useCallback, useState } from 'react';
import { Icon } from '@/components/ui/icon';
import { CardSkeleton } from '@/components/ui/workspace-ui';
import { loadQueue, loadReview, reviewApplication, type ApplicationReview, type ReviewDecision } from '@/lib/api/expert-listings';
import { useSection } from '@/lib/api/workspace-summary';
import { ChatDialog, chatTime, useChatCommand } from './chat-controls';
import { useNetwork } from './network-context';
import { Avatar, Tags } from './network-people';

type DecisionResult = Awaited<ReturnType<typeof reviewApplication>>;

function Review({ application, done }: { application: ApplicationReview; done: (result: DecisionResult) => void }) {
 const { token } = useNetwork();
 const { details, version, status } = application;
 const [reason, setReason] = useState('');
 const [declining, setDeclining] = useState(false);
 const { run, error, busy } = useChatCommand<ReviewDecision, DecisionResult>(body => reviewApplication(token, application.account_id, body));
 return <article className="network-review-box">
  <div className="network-split">
   <div className="network-person"><Avatar name={details.name}/><div><h3>{details.name}</h3><p>{details.role} at {details.organisation}</p></div></div>
   <span className={status === 'submitted' ? 'socials-state is-requested' : 'socials-state'}>{status === 'submitted' ? 'Under review' : 'Reviewed'}</span>
  </div>
  <section><h3>How I can help</h3><p>{details.bio || 'No introduction provided.'}</p><Tags expert={application}/></section>
  <section className="network-review-details"><h3><Icon name="lock"/>Application details</h3>
   <dl>
    <div><dt>Work email</dt><dd>{details.work_email}<span className="socials-proof"><Icon name="check"/>Verified</span></dd></div>
    <div><dt>Verified on</dt><dd>{chatTime(application.email_verified_at)}</dd></div>
    <div><dt>Organisation</dt><dd>{details.organisation}</dd></div>
    <div><dt>Job title</dt><dd>{details.role}</dd></div>
    <div><dt>Field</dt><dd>{details.field}</dd></div>
    <div><dt>Experience</dt><dd>{details.years_experience} {details.years_experience === 1 ? 'year' : 'years'}</dd></div>
    <div><dt>Qualifications</dt><dd>{details.qualification || 'Not provided'}</dd></div>
    <div><dt>LinkedIn</dt><dd>{details.linkedin_url ? <a target="_blank" rel="noreferrer" href={details.linkedin_url}>Open profile ↗</a> : 'Not provided'}</dd></div>
    <div><dt>Mobile</dt><dd>{details.mobile || 'Not provided'}</dd></div>
    <div><dt>Submitted</dt><dd>{chatTime(application.submitted_at)}</dd></div>
   </dl>
  </section>
  {status === 'submitted' ? <div className="network-actions">
   <button type="button" className="btn ghost" disabled={busy} onClick={() => setDeclining(true)}>Decline</button>
   <button type="button" className="btn pri" disabled={busy} onClick={() => run({ expected_version: version, decision: 'approve' }, done)}><Icon name="check"/>Approve application</button>
  </div> : <p>This application has already been reviewed. Refresh the queue to continue.</p>}
  {!declining && error && <p role="alert" className="socials-error">{error}</p>}
  {declining && <ChatDialog title="Decline application" close={() => setDeclining(false)} busy={busy}>
   <form className="socials-form" onSubmit={event => {
    event.preventDefault();
    if (reason.trim()) run({ expected_version: version, decision: 'decline', reason: reason.trim() }, done);
   }}>
    <label>Feedback for the applicant<textarea required maxLength={500} value={reason} rows={5} onChange={event => setReason(event.target.value)}
     placeholder="Explain what needs to change before they reapply."/></label>
    {error && <p role="alert" className="socials-error">{error}</p>}
    <button type="submit" className="btn pri" disabled={!reason.trim() || busy}>Decline and send feedback</button>
   </form>
  </ChatDialog>}
 </article>;
}

function ReviewLoader({ actor, done }: { actor: string; done: (result: DecisionResult) => void }) {
 const { token } = useNetwork();
 const load = useCallback((marker: string, signal: AbortSignal) => loadReview(marker, actor, signal), [actor]);
 const { state, retry } = useSection(load, token);
 if (state.status === 'loading') return <CardSkeleton label="Loading application"/>;
 if (state.status === 'error') return <div role="alert">{state.message} <button type="button" className="btn ghost sm" onClick={retry}>Try again</button></div>;
 return <Review application={state.data} done={done}/>;
}

export function ExpertReviews() {
 const { token } = useNetwork();
 const { state, retry } = useSection(loadQueue, token);
 const [selected, setSelected] = useState<string>();
 const [notice, setNotice] = useState('');
 const [reviewed, setReviewed] = useState<string[]>([]);
 const items = state.status === 'ready' ? state.data.filter(item => !reviewed.includes(item.account_id)) : [];
 const current = items.find(item => item.account_id === selected) ?? items[0];
 function refreshQueue() {
  setNotice('');
  setReviewed([]);
  retry();
 }
 return <section className="network-stack" aria-labelledby="expert-reviews">
  <div className="network-split">
   <h2 id="expert-reviews">Expert applications</h2>
   <div className="network-actions">
    <span className="network-plan"><Icon name="lock"/>Team access</span>
    <button type="button" className="btn ghost sm" onClick={refreshQueue}><Icon name="refresh"/>Refresh queue</button>
   </div>
  </div>
  {notice && <p className="socials-notice" role="status">{notice}</p>}
  {state.status === 'loading' && <CardSkeleton label="Loading queue"/>}
  {state.status === 'error' && <p role="alert">{state.message}</p>}
  {state.status === 'ready' && (current ? <div className="network-review">
   <div className="network-review-list" role="group" aria-labelledby="pending-reviews">
    <h3 id="pending-reviews">Pending review ({items.length})</h3>
    {items.map(item => <button type="button" className="network-person" key={item.account_id} aria-pressed={item.account_id === current.account_id}
     onClick={() => { setSelected(item.account_id); setNotice(''); }}>
     <Avatar name={item.name}/><span><strong>{item.name}</strong><small>{item.role} at {item.organisation}</small></span>
    </button>)}
   </div>
   <ReviewLoader key={`${current.account_id}/${current.version}`} actor={current.account_id} done={result => {
    setReviewed(list => [...list, result.account_id]);
    setNotice(result.status === 'approved' ? `${current.name} is now listed as an expert.` : `${current.name} can now review your feedback and reapply.`);
    retry();
   }}/>
  </div> : <p className="network-empty">No applications to review.</p>)}
 </section>;
}
