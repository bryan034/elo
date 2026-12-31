import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CardSkeleton } from '@/components/ui/workspace-ui';
import { cvApi } from '@/lib/api/cv';
import { loadSample } from '@/lib/api/dev-tools';
import { applicationForm, JobsError, reviewApplication, submitApplication, type Application,
  type ApplicationForm, type ApplicationQuestion, type ApplicationReview, type CvChoice } from '@/lib/api/jobs';
import { formatDateTime } from '@/lib/format';
import { explain } from './job-labels';

type Props = {
  token: string; postingId: string; close: () => void; refresh: () => void;
  onResult: (item: Application) => void; view: (item: Application) => void;
};
type Step = 'form' | 'review' | 'result';
const uncertain = 'Delivery is uncertain. Check your tracker and do not submit again.';
const name = (cv: CvChoice) => cv.display_name ? `${cv.display_name} (${cv.file_name})` : cv.file_name;

export function ApplicationDialog({ token, postingId, close: dismiss, refresh, onResult, view }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [step, setStep] = useState<Step>('form');
  const [form, setForm] = useState<ApplicationForm>();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [cvId, setCvId] = useState('');
  const [synthetic, setSynthetic] = useState(false);
  const [review, setReview] = useState<ApplicationReview>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Application>();
  const [canRecheck, setCanRecheck] = useState(false);
  const [sampleId, setSampleId] = useState('');
  const [sampleChecks, setSampleChecks] = useState(0);
  const [reload, setReload] = useState(0);
  const sending = useRef(false);
  const pending = useRef<AbortController | null>(null);
  const available = form?.cvs.some(cv => cv.source_available);
  const cv = form?.cvs.find(value => value.id === cvId && value.source_available);
  const posting = review?.posting ?? form?.posting;

  function close() {
    dialog.current?.close();
    dismiss();
  }

  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => { pending.current?.abort(); node.close(); };
  }, []);

  useEffect(() => {
    if (step === 'form') {
      const controller = new AbortController();
      const request = controller.signal;
      setError('');
      applicationForm(token, postingId, request).then(data => {
        if (request.aborted) return;
        setForm(data);
        setAnswers(previous => Object.keys(previous).length ? previous : {
          first_name: data.prefill.first_name ?? '', last_name: data.prefill.last_name ?? '', email: data.prefill.email ?? ''
        });
      }).catch(problem => {
        if (request.aborted) return;
        setForm(undefined);
        setError(explain(problem));
      });
      return () => controller.abort();
    }
  }, [step, token, postingId, reload]);

  useEffect(() => {
    if (!sampleId || !form || available || sampleChecks >= 5 || step !== 'form') return;
    const timeout = window.setTimeout(() => {
      setSampleChecks(n => n + 1);
      setReload(n => n + 1);
    }, 2000);
    return () => window.clearTimeout(timeout);
  }, [form, sampleId, available, sampleChecks, step]);

  useEffect(() => {
    heading.current?.focus();
    if (dialog.current) dialog.current.scrollTop = 0;
  }, [step]);

  async function sample() {
    setBusy(true);
    setError('');
    try {
      const loaded = await loadSample(token, 'cv');
      if (!loaded.cv_id) throw new Error('The sample CV could not be added.');
      setSampleId(loaded.cv_id);
      setReload(n => n + 1);
    } catch (problem) { setError(problem instanceof Error ? problem.message : 'Check Skills Profile for your upload allowance.'); }
    finally { setBusy(false); }
  }

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!cv || !synthetic || busy) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    try {
      const draft = { cv_id: cv.id, cv_version: cv.version, answers, synthetic_data_only: synthetic };
      const data = await reviewApplication(token, postingId, draft, controller.signal);
      if (controller.signal.aborted) return;
      sending.current = false;
      setReview(data);
      setConfirmed(false);
      setStep('review');
    } catch (problem) {
      if (!controller.signal.aborted) setError(explain(problem));
    } finally { setBusy(false); }
  }

  async function submit() {
    if (!review || !confirmed || sending.current) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      const application = await submitApplication(token, review, confirmed);
      setResult(application);
      onResult(application);
    } catch (problem) {
      const cvRefusal = problem instanceof JobsError && (
        (problem.status === 409 && ['cv_changed', 'cv_unavailable'].includes(problem.code))
        || ([413, 422].includes(problem.status) && problem.code === 'invalid_cv')
        || (problem.status === 503 && problem.code === 'cv_service')
      );
      const accountRefusal = problem instanceof JobsError && problem.status === 503 && ['upstream', 'session'].includes(problem.code);
      setCanRecheck(cvRefusal || accountRefusal || (problem instanceof JobsError && problem.status === 409 && problem.code === 'review_changed'));
      if (cvRefusal) {
        setCvId('');
        setForm(undefined);
        setError(problem.message + ' No application was sent.');
      } else if (accountRefusal) {
        setError('We couldn’t check your account. No application was sent. Check your answers again when your account is available.');
      } else {
        setError(problem instanceof JobsError && problem.status < 500 ? problem.message : uncertain);
      }
      refresh();
    } finally {
      setConfirmed(false);
      setBusy(false);
      setStep('result');
    }
  }

  return <dialog ref={dialog} className="jobs-dialog" data-analytics-ignore aria-labelledby="apply-heading" onCancel={event => {
    event.preventDefault();
    if (!busy) close();
  }}>
    <header>
      <h2 id="apply-heading" tabIndex={-1} ref={heading}>{step === 'form' ? 'Apply with elo' : step === 'review' ? 'Review your application' : 'Test application'}</h2>
      <button type="button" className="jobs-close" aria-label="Close application" disabled={busy} onClick={close}>×</button>
    </header>
    <div className="jobs-dialog-body">
      <div className="jobs-test-notice">
        <strong>Local test only</strong>
        <p>Use a fictional applicant and a sample CV. Nothing goes to a real employer.</p>
      </div>
      {posting && <div className="jobs-recipient"><h3>{posting.title}</h3><p>{posting.company} / {posting.location}</p></div>}
      {step === 'form' && <>
        {!form && !error && <CardSkeleton label="Checking the test employer’s requirements" />}
        {!form && error && <button className="btn ghost" type="button" onClick={() => setReload(n => n + 1)}>Check form again</button>}
        {form && <form className="jobs-fields" aria-label="Test application" autoComplete="off" onSubmit={prepare}>
          <label>Saved CV<select required value={cvId} onChange={event => setCvId(event.target.value)}>
            <option value="">Choose a CV</option>
            {form.cvs.map(row => <option key={row.id} value={row.id} disabled={!row.source_available}>{name(row)}{!row.source_available ? ' (original unavailable)' : ''}</option>)}
          </select></label>
          {!available && <div className="jobs-cv-help">
            {sampleId ? <p role="status">{sampleChecks < 5 ? 'Waiting for your sample CV to finish processing…' :
              <>Your sample CV is not ready yet. Check again or view its progress in <Link href="/cv">Skills Profile</Link>.</>}</p> : <>
              <p>No ready CV has an available original. Add the development sample or check <Link href="/cv">Skills Profile</Link>.</p>
              <p>On Free, adding the sample uses your monthly CV upload.</p>
              <button type="button" className="btn ghost" disabled={busy} onClick={sample}>Load sample CV</button>
            </>}
          </div>}
          <button type="button" className="jobs-text" disabled={busy} onClick={() => setReload(n => n + 1)}>Check saved CVs again</button>
          <p className="jobs-copy">Check the order of your names. Use a test address such as alex@example.test.</p>
          {form.questions.map(question => <Question key={question.name} question={question} value={answers[question.name] ?? ''}
            change={value => setAnswers(current => ({ ...current, [question.name]: value }))} />)}
          <label className="jobs-check"><input type="checkbox" required checked={synthetic} onChange={event => setSynthetic(event.target.checked)} />
            I’m using only synthetic details and a test CV.
          </label>
          <button className="btn pri" type="submit" disabled={busy || !cv || !synthetic}>{busy ? 'Checking…' : 'Review application'}</button>
        </form>}
      </>}
      {step === 'review' && review && <>
        <Review review={review} token={token} />
        <p className="jobs-copy">The local receiver checks the original file and answers. Jobs keeps the outcome and any receipt, without retaining a copy of the file or answers.</p>
        <label className="jobs-check"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />
          I confirm these answers and this CV can be sent to {review.posting.company} for this local test.
        </label>
        <div className="jobs-inline">
          <button className="btn ghost" type="button" disabled={busy} onClick={() => { setConfirmed(false); setReview(undefined); setStep('form'); }}>Edit application</button>
          <button className="btn pri" type="button" disabled={!confirmed || busy} onClick={submit}>{busy ? 'Submitting…' : 'Submit test application'}</button>
        </div>
      </>}
      {step === 'result' && result && <>
        <div role="status">
          {result.delivery?.state === 'received' && <>
            <h3>Test application received</h3>
            <p className="jobs-receipt">Test receipt <strong>{result.delivery.receipt_id}</strong></p>
            <p>Recorded in Applications. Later status changes are self-reported.</p>
          </>}
          {result.delivery?.state === 'failed' && <p>The test employer declined this submission. The role remains in Saved with no application receipt.</p>}
          {result.delivery?.state === 'uncertain' && <p>{uncertain} The role remains in Saved.</p>}
        </div>
        <button className="btn pri" type="button" onClick={() => { dialog.current?.close(); view(result); }}>{result.status === 'saved' ? 'View saved jobs' : 'View applications'}</button>
      </>}
      {error && <p role="alert" className="jobs-feedback">{error}</p>}
      {step === 'result' && !result && <div className="jobs-inline">
        {canRecheck && <button type="button" className="btn pri" onClick={() => {
          setReview(undefined);
          setCanRecheck(false);
          setStep('form');
        }}>Check answers again</button>}
        <button type="button" className="btn ghost" onClick={close}>Close</button>
      </div>}
    </div>
  </dialog>;
}

function Question({ question, value, change }: { question: ApplicationQuestion; value: string; change: (value: string) => void }) {
  const input = { value, required: question.required, name: question.name };
  if (question.kind === 'select' && question.options.length === 1) {
    const yes = String(question.options[0].value);
    return <label className="jobs-check"><input type="checkbox" name={question.name} required={question.required}
      checked={value === yes} onChange={event => change(event.target.checked ? yes : '')} />{question.label}</label>;
  }
  return <label>{question.label}
    {question.kind === 'select' ? <select {...input} onChange={event => change(event.target.value)}>
      <option value="">Choose an answer</option>
      {question.options.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
    </select> : question.kind === 'textarea'
      ? <textarea {...input} rows={3} maxLength={question.max_length} onChange={event => change(event.target.value)} />
      : <input {...input} type={question.kind} maxLength={question.max_length} onChange={event => change(event.target.value)} />}
  </label>;
}

function Review({ review, token }: { review: ApplicationReview; token: string }) {
  const file = review.document;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function download() {
    setBusy(true);
    setError('');
    const controller = new AbortController();
    request.current = controller;
    try {
      const blob = await cvApi.download(file.id, file.file_type, token, controller.signal);
      const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
      const hex = Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('');
      if (hex !== file.sha256) throw new Error();
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.attachment_name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      if (!controller.signal.aborted) setError('This original could not be verified. Edit the application and check your CV.');
    } finally { setBusy(false); }
  }
  return <>
    <dl className="jobs-review">
      <div><dt>Original CV</dt><dd>{name(file)}<br />Sent as {file.attachment_name} ({file.size.toLocaleString('en-SG')} bytes)
        <button type="button" className="jobs-text" disabled={busy} onClick={download}>Download reviewed CV</button>
        {error && <p role="alert">{error}</p>}
      </dd></div>
      {review.questions.map(question => {
        const answer = review.draft.answers[question.name];
        const label = question.options.find(option => String(option.value) === answer)?.label;
        return <div key={question.name}><dt>{question.label}</dt><dd>{label ?? (answer || 'Left blank')}</dd></div>;
      })}
    </dl>
    <p className="small">Review expires {formatDateTime(review.expires_at)}.</p>
  </>;
}
