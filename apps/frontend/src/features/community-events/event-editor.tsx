'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import {
  communityPath, eventCategories, loadCommunityEvent, saveCommunityEvent, type CommunityEvent, type EventCategory, type EventSave,
} from '@/lib/api/community-events';
import { SocialsError } from '@/lib/api/socials';
import { errorText } from '@/lib/errors';
import { editable, eventFields, eventWhen, initialFields, validateEvent, type EventForm, type FieldErrors } from './event-fields';

type Field = Exclude<keyof EventForm, 'format'>;
const limits = { title: 120, description: 4000, venue: 240, meeting_url: 2048, industries: 620, skills: 620 };

function unsavedDetails(fields: EventForm) {
  return [
    fields.title, fields.description, fields.category, fields.industries, fields.skills,
    fields.starts_at && 'Starts ' + fields.starts_at + ' SGT', fields.ends_at && 'Ends ' + fields.ends_at + ' SGT',
    fields.format === 'online' ? fields.meeting_url : fields.venue, fields.capacity && fields.capacity + ' seats',
    fields.registration_deadline && 'Registration closes ' + fields.registration_deadline + ' SGT',
  ].filter(Boolean).join('\n');
}

export function EventEditor({ token, initial }: { token: string; initial?: CommunityEvent }) {
  const router = useRouter();
  const [event, setEvent] = useState(initial);
  const [overlap, setOverlap] = useState<Partial<EventForm> | null>(null);
  const [fields, setFields] = useState(() => initialFields(event));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<EventSave | null>(null);
  const operation = useRef<AbortController | null>(null);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const draft = !event || event.status === 'draft';
  const form = useRef<HTMLFormElement>(null);
  const returnPath = event ? communityPath(event.id) : '/events/hosting';

  useEffect(() => () => operation.current?.abort(), []);

  function update<K extends keyof EventForm>(key: K, value: EventForm[K]) {
    setFields(previous => ({ ...previous, [key]: value }));
    if (overlap && key in overlap) {
      const remaining = { ...overlap };
      delete remaining[key];
      setOverlap(Object.keys(remaining).length ? remaining : null);
    }
    setErrors(previous => ({ ...previous, [key]: undefined }));
    setError('');
  }

  function field(name: Field, label: string, type = 'text', hint?: string) {
    const id = 'community-' + name;
    const issue = errors[name];
    const help = [hint ? id + '-help' : '', issue ? id + '-error' : ''].filter(Boolean).join(' ');
    const props = {
      name, id, value: fields[name], 'aria-invalid': !!issue, 'aria-describedby': help || undefined,
      'aria-required': name !== 'industries' && name !== 'skills',
    };
    return <div className="community-field">
      <label htmlFor={id}>{label}</label>
      {name === 'description' ? <textarea {...props} rows={5} maxLength={limits.description} onChange={action => update(name, action.target.value)}/>
        : name === 'category' ? <select {...props} onChange={action => update(name, action.target.value as EventCategory | '')}>
          <option value="">Choose a category</option>
          {eventCategories.map(category => <option key={category}>{category}</option>)}
        </select> : <input {...props} type={type} autoComplete="off" maxLength={name in limits ? limits[name as keyof typeof limits] : undefined}
          min={name === 'capacity' ? 1 : undefined} max={name === 'capacity' ? 1000 : undefined}
          onChange={action => update(name, action.target.value)}/>}
      {hint && <small id={id + '-help'}>{hint}</small>}
      {issue && <small id={id + '-error'} className="community-error">{issue}</small>}
    </div>;
  }

  async function reload() {
    if (!event || operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    try {
      const latest = await loadCommunityEvent(token, event.id, controller.signal);
      if (controller.signal.aborted) return;
      if (!editable(latest)) {
        setError('This event is no longer editable. You can still copy your draft before leaving.');
        return;
      }
      const original = initialFields(event);
      const fetched = initialFields(latest);
      const merged = { ...fetched };
      const conflicts: Partial<EventForm> = {};
      for (const key of Object.keys(fields) as (keyof EventForm)[]) {
        if (fields[key] === original[key] || fields[key] === fetched[key]) continue;
        if (fetched[key] === original[key]) Object.assign(merged, { [key]: fields[key] });
        else Object.assign(conflicts, { [key]: fields[key] });
      }
      setFields(merged);
      setOverlap(Object.keys(conflicts).length ? conflicts : null);
      setEvent(latest);
      setErrors({});
      setError('');
      setConflict(false);
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorText(cause, 'We couldn’t reload your event. Try again.'));
    } finally {
      operation.current = null;
      setBusy(false);
    }
  }

  async function save(command: EventSave) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setBusy(true);
    setError('');
    try {
      const result = await saveCommunityEvent(token, event?.id ?? null, command, controller.signal);
      if (!controller.signal.aborted) router.replace(communityPath(result.id));
    } catch (cause) {
      if (controller.signal.aborted) return;
      operation.current = null;
      setBusy(false);
      if (cause instanceof SocialsError && cause.status === 409 && (event || cause.code === 'mutation_reused')) {
        setConflict(true);
        setReview(null);
        setError(event ? cause.message : 'Your earlier save reached elo. Copy your changes, then open the event in Hosting.');
      } else {
        setError(errorText(cause, 'We couldn’t confirm that your event was saved. Try again.'));
      }
    }
  }

  function submit(action: FormEvent<HTMLFormElement>) {
    action.preventDefault();
    if (operation.current || conflict) return;
    const button = (action.nativeEvent as SubmitEvent).submitter;
    const publish = !draft || button?.getAttribute('value') === 'publish';
    const details = eventFields(fields, event);
    const issues = validateEvent(details, publish, event);
    setErrors(issues);
    setError('');
    if (Object.keys(issues).length) {
      requestAnimationFrame(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    const command = { details, publish, expected_version: event?.version ?? 0 };
    const key = JSON.stringify(command);
    if (!attempt.current || (event && attempt.current.key !== key)) attempt.current = { key, id: crypto.randomUUID() };
    const body = { ...command, mutation_id: attempt.current.id };
    if (publish && draft) setReview(body);
    else void save(body);
  }

  return <section className="community-editor">
    <h2>{event ? draft ? 'Edit draft' : 'Edit event' : 'Create event'}</h2>
    <p>{draft ? 'Save a private draft with just a title. Complete the details to publish a free, one-off event.'
      : 'Your changes apply to everyone registered for this event.'}</p>
    <form ref={form} onSubmit={submit} noValidate aria-busy={busy}>
      <fieldset disabled={busy || conflict}>
        <legend>About the event</legend>
        <div className="community-fields">
          {field('title', 'Event title')}
          {field('description', 'Description', 'text', 'Tell members what to expect and how to prepare. Keep links out of public details.')}
          {field('category', 'Category')}
          <div className="community-pair">
            {field('industries', 'Industries (optional)', 'text', 'Separate up to 10 industries with commas.')}
            {field('skills', 'Skills (optional)', 'text', 'Separate up to 10 skills with commas.')}
          </div>
        </div>
      </fieldset>
      <fieldset disabled={busy || conflict}>
        <legend>Time and place</legend>
        <div className="community-fields">
          <p>All times are in Singapore time (SGT).</p>
          <div className="community-pair">
            {field('starts_at', 'Start (SGT)', 'datetime-local')}
            {field('ends_at', 'End (SGT)', 'datetime-local')}
          </div>
          <fieldset className="community-format">
            <legend>Format</legend>
            {(['in_person', 'online'] as const).map(format => <label key={format}>
              <input type="radio" name="format" value={format} checked={fields.format === format} onChange={() => update('format', format)}/>
              {format === 'online' ? 'Online' : 'In person'}
            </label>)}
          </fieldset>
          {fields.format === 'online'
            ? field('meeting_url', 'Private meeting link', 'url', 'Use HTTPS. Only you and confirmed attendees can see this link.')
            : field('venue', 'Venue', 'text', 'Give the building, room and address members will need.')}
        </div>
      </fieldset>
      <fieldset disabled={busy || conflict}>
        <legend>Registration</legend>
        <div className="community-fields">
          <div className="community-pair">
            {field('capacity', 'Number of seats', 'number', 'Up to 1,000 attendees, excluding you.')}
            {field('registration_deadline', 'Registration closes (SGT)', 'datetime-local', 'Choose a time no later than the start.')}
          </div>
          {event?.status === 'closed' && <p>Registration will stay closed after you save.</p>}
        </div>
      </fieldset>
      {!review && error && <div className="community-feedback" role="alert">
        <p className="community-error">{error}</p>
        {conflict && (event
          ? <button type="button" className="btn ghost" disabled={busy} onClick={reload}>Reload saved details</button>
          : <Link href="/events/hosting" className="btn ghost">Open Hosting</Link>)}
      </div>}
      {conflict && <div className="community-field">
        <label htmlFor="community-unsaved">Your unsaved details</label>
        <textarea id="community-unsaved" rows={5} readOnly value={unsavedDetails(fields)}
          onFocus={action => action.currentTarget.select()}/>
        {fields.format === 'online' && fields.meeting_url && <small>This copy includes your private meeting link.</small>}
      </div>}
      {overlap && <div className="community-feedback" role="status">
        <p>Some fields also changed elsewhere. We kept the saved values for those fields and your other edits.</p>
        <button type="button" className="btn ghost" disabled={busy || conflict}
          onClick={() => { setFields(previous => ({ ...previous, ...overlap })); setOverlap(null); }}>Restore my conflicting edits</button>
      </div>}
      {Object.values(errors).some(Boolean) && <p className="community-error" role="alert">Check the highlighted fields before saving.</p>}
      <div className="community-actions">
        <Link href={returnPath} className="community-text-button">Back without saving</Link>
        {draft && <button type="submit" value="draft" className="btn ghost" disabled={busy || conflict}>Save draft</button>}
        <button type="submit" value="publish" className="btn pri" disabled={busy || conflict}>
          {busy ? 'Saving…' : draft ? 'Publish event' : 'Save changes'}
        </button>
      </div>
    </form>
    {review && createPortal(<ConfirmDialog title="Publish this event?" body="elo members will see your name and the public event details."
      confirmLabel={busy ? 'Publishing…' : 'Publish event'} cancelLabel="Back to editing" busy={busy} error={error}
      onConfirm={() => void save(review)} onCancel={() => { setReview(null); setError(''); }}>
      <p className="community-confirmation"><strong>{review.details.title}</strong><br/>
        {eventWhen(review.details.starts_at, review.details.ends_at)}<br/>
        {review.details.venue || 'Online'}<br/>{review.details.capacity} {review.details.capacity === 1 ? 'seat' : 'seats'}
      </p>
    </ConfirmDialog>, document.body)}
  </section>;
}
