import { validMeetingUrl, type CommunityEvent, type EventCategory, type EventFields, type EventFormat } from '@/lib/api/community-events';
import { formatDate } from '@/lib/format';

const zone = 'Asia/Singapore';
const singaporeTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});
const clock = new Intl.DateTimeFormat('en-SG', { timeZone: zone, hour: 'numeric', minute: '2-digit', hour12: true });

export function localField(iso: string | null | undefined) {
  if (!iso) return '';
  const date = Object.fromEntries(singaporeTime.formatToParts(new Date(iso)).map(part => [part.type, part.value]));
  return date.year + '-' + date.month + '-' + date.day + 'T' + date.hour + ':' + date.minute;
}

export function sgtTime(iso: string) {
  return clock.format(new Date(iso)).toLowerCase();
}

export function eventDate(iso: string) {
  return formatDate(localField(iso).slice(0, 10));
}

export function eventWhen(start: string | null, end: string | null = null) {
  if (!start) return 'Date to be confirmed';
  let label = eventDate(start) + ', ' + sgtTime(start);
  if (end) label += ' to ' + (eventDate(start) === eventDate(end) ? '' : eventDate(end) + ', ') + sgtTime(end);
  return label + ' SGT';
}

export function eventLocation(event: CommunityEvent) {
  return event.format === 'online' ? 'Online' : event.venue || 'Venue to be confirmed';
}

export function eventStatus(event: CommunityEvent) {
  if (event.status === 'draft') return 'Draft';
  if (event.status === 'cancelled') return 'Cancelled';
  if (event.status === 'completed') return 'Completed';
  if (event.started) return 'In progress';
  if (event.viewer === 'attendee') return 'Registered';
  if (event.status === 'closed') return 'Registration closed';
  return event.remaining_seats === 0 ? 'Full' : 'Registration open';
}

export function editable(event: CommunityEvent) {
  return event.viewer === 'organiser' && (event.status === 'draft'
    || (!event.started && event.status !== 'cancelled' && event.status !== 'completed'));
}

export type EventForm = {
  title: string;
  description: string;
  category: EventCategory | '';
  industries: string;
  skills: string;
  starts_at: string;
  ends_at: string;
  registration_deadline: string;
  format: EventFormat;
  venue: string;
  meeting_url: string;
  capacity: string;
};

export function initialFields(event?: CommunityEvent): EventForm {
  return {
    title: event?.title ?? '', description: event?.description ?? '', category: event?.category ?? '',
    industries: event?.industries.join(', ') ?? '', skills: event?.skills.join(', ') ?? '',
    starts_at: localField(event?.starts_at), ends_at: localField(event?.ends_at),
    registration_deadline: localField(event?.registration_deadline), format: event?.format ?? 'in_person',
    venue: event?.venue ?? '', meeting_url: event?.meeting_url ?? '', capacity: event?.capacity?.toString() ?? '',
  };
}

const tags = (text: string) => text.split(',').map(label => label.trim()).filter(Boolean);
const asInstant = (value: string, previous?: string | null) => {
  if (!value) return null;
  if (previous && localField(previous) === value) return previous;
  return value + (value.length === 16 ? ':00' : '') + '+08:00';
};

export function eventFields(fields: EventForm, event?: CommunityEvent): EventFields {
  return {
    title: fields.title.trim(), description: fields.description.trim(), category: fields.category || null,
    industries: tags(fields.industries), skills: tags(fields.skills), capacity: fields.capacity ? Number(fields.capacity) : null,
    starts_at: asInstant(fields.starts_at, event?.starts_at), ends_at: asInstant(fields.ends_at, event?.ends_at),
    registration_deadline: asInstant(fields.registration_deadline, event?.registration_deadline), format: fields.format,
    venue: fields.format === 'in_person' ? fields.venue.trim() || null : null,
    meeting_url: fields.format === 'online' ? fields.meeting_url.trim() || null : null,
  };
}

export type FieldErrors = Partial<Record<keyof EventForm, string>>;

export function validateEvent(fields: EventFields, publish: boolean, event?: CommunityEvent): FieldErrors {
  const errors: FieldErrors = {};
  if (!fields.title) errors.title = 'Enter a title to save your event.';
  if (publish && !fields.description) errors.description = 'Describe what people will do or learn.';
  if (publish && !fields.category) errors.category = 'Choose a category.';
  for (const field of ['industries', 'skills'] as const) {
    const labels = fields[field];
    if (labels.length > 10 || labels.some(label => label.length > 60)) errors[field] = 'Use up to 10 names of 60 characters each.';
    else if (new Set(labels.map(label => label.toLowerCase())).size !== labels.length) errors[field] = 'List each name once.';
  }
  for (const field of ['title', 'description', 'industries', 'skills', 'venue'] as const) {
    if (String(fields[field]).includes('://')) errors[field] = 'Keep links out of public event details.';
  }
  const now = Date.now();
  const start = Date.parse(fields.starts_at ?? '');
  const end = Date.parse(fields.ends_at ?? '');
  const deadline = Date.parse(fields.registration_deadline ?? '');
  if (publish && !(start > now)) errors.starts_at = 'Choose a future start time.';
  if (publish && !Number.isFinite(end)) errors.ends_at = 'Choose an end time.';
  if (end <= start) errors.ends_at = 'Choose an end time after the start.';
  if (end - start > 7 * 86_400_000) errors.ends_at = 'One-off events can last up to seven days.';
  if (publish && !(deadline > now) && !(event && event.status !== 'draft' && fields.registration_deadline === event.registration_deadline)) {
    errors.registration_deadline = 'Choose a future closing time.';
  }
  if (deadline > start) errors.registration_deadline = 'Close registration by the start time.';
  if (publish && fields.format === 'in_person' && !fields.venue) errors.venue = 'Enter the venue or meeting point.';
  if ((publish && fields.format === 'online' && !fields.meeting_url) || (fields.meeting_url && !validMeetingUrl(fields.meeting_url))) {
    errors.meeting_url = 'Enter a private HTTPS meeting link without embedded login details.';
  }
  if (publish || fields.capacity !== null) {
    const minimum = Math.max(1, (event?.capacity ?? 0) - (event?.remaining_seats ?? 0));
    if (!fields.capacity || !Number.isInteger(fields.capacity) || fields.capacity < minimum || fields.capacity > 1000) {
      errors.capacity = minimum > 1 ? 'Keep at least ' + minimum + ' seats for confirmed attendees. The limit is 1,000.'
        : 'Enter a whole number of seats from 1 to 1,000.';
    }
  }
  return errors;
}
