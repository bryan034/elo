import { useRef, useState, type FormEvent } from 'react';
import { useProfile } from '@/features/profile/profile-provider';
import { feedbackAreas, sendProductFeedback, type FeedbackInput } from '@/lib/api/product-feedback';
import { ApiError } from '@/lib/api/profile';

export function ProductFeedback() {
  const { account, token, productFeedbackEnabled } = useProfile();
  if (productFeedbackEnabled !== true || !token || account?.provider !== 'local_test'
    || !account.email_verified || account.legal_acceptance_required) return null;
  return <FeedbackForm key={account.id} token={token} />;
}

function submissionError(reason: unknown) {
  if (reason instanceof ApiError) {
    if (reason.status === 429) return 'Too many reports. Wait a minute, then retry.';
    if (reason.status === 409) return 'That submission ID is already in use. Edit the report before sending it again.';
    if (reason.status === 413 || reason.status === 422) return 'Check the product area and shorten the report before sending it again.';
    if ([401, 403, 404].includes(reason.status)) return 'Feedback is unavailable for this session. Reload Settings to check access.';
  }
  return 'We couldn’t confirm receipt. Retry to check the same submission.';
}

function FeedbackForm({ token }: { token: string }) {
  const [area, setArea] = useState<FeedbackInput['area']>('other');
  const [kind, setKind] = useState<FeedbackInput['kind']>();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState('');
  const pending = useRef<FeedbackInput | null>(null);
  const sending = useRef(false);
  const count = Array.from(text.trim()).length;
  const valid = count > 0 && count <= 2000;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || sending.current) return;
    const previous = pending.current;
    const input = previous && previous.area === area && previous.kind === kind && previous.text === text.trim()
      ? previous : { area, kind, text: text.trim(), mutation_id: crypto.randomUUID() };
    sending.current = true;
    pending.current = input;
    setBusy(true);
    setError('');
    try {
      const result = await sendProductFeedback(token, input);
      pending.current = null;
      setReceipt(result.receipt_id);
      setText('');
    } catch (reason) {
      setError(submissionError(reason));
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  function edited() {
    setError('');
    setReceipt('');
  }

  return <section className="card settings-card product-feedback" aria-labelledby="feedback-title" data-analytics-ignore>
    <div className="settings-card-copy">
      <h2 id="feedback-title">Send product feedback</h2>
      <p id="feedback-purpose"><strong>Synthetic test data only.</strong> A local reviewer will check your report to improve elo.
        Leave out personal details, CVs and chats. No message will be sent back.</p>
    </div>
    <form onSubmit={submit} autoComplete="off">
      <fieldset disabled={busy} aria-busy={busy}>
        <label>Product area<select value={area} onChange={event => { setArea(event.target.value as FeedbackInput['area']); edited(); }}>
          {Object.entries(feedbackAreas).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
        </select></label>
        <label>Type (optional)<select value={kind ?? ''} onChange={event => { setKind(event.target.value as FeedbackInput['kind'] || undefined); edited(); }}>
          <option value="">No preference</option>
          <option value="problem">Problem</option><option value="question">Question</option><option value="idea">Idea</option>
        </select></label>
        <label>What happened?<textarea rows={3} required value={text} spellCheck={false}
          aria-describedby="feedback-purpose feedback-count" aria-invalid={count > 2000}
          onChange={event => { setText(event.target.value); edited(); }} /></label>
        <span className="small" id="feedback-count">{count.toLocaleString('en-SG')} / 2,000 characters</span>
        <button className="btn pri" disabled={!valid || busy}>{busy ? 'Sending…' : error ? 'Retry feedback' : 'Send feedback'}</button>
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
      <p role="status">{busy ? 'Sending feedback…' : receipt ? 'Feedback received. Receipt ' + receipt : ''}</p>
    </form>
  </section>;
}
