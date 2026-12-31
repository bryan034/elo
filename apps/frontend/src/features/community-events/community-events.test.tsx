import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { type CommunityEvent, type EventSave } from '@/lib/api/community-events';
import { CommunityEvents } from './community-events';
import { eventFields, eventWhen, initialFields, validateEvent } from './event-fields';

const { replace, flags, session } = vi.hoisted(() => ({
  replace: vi.fn(), flags: { eventHosting: true, eventDiscovery: true },
  session: { token: 'member-marker', account: { id: 'member', name: 'Min', account_type: 'free' } },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => session }));
vi.mock('@/lib/feature-flags', () => ({ featureFlags: flags }));

const id = 'c50f19a6-b320-43ff-86f0-e92c1fac9533';
const url = 'https://meet.example.test/synthetic-only';
const root = '/api/v1/socials/events/community';
const path = root + '/' + id;
const visitor: CommunityEvent = {
  id, title: 'Career switch workshop', description: 'Practise a short introduction.', category: 'Workshop',
  industries: ['Technology'], skills: ['Interviewing'], starts_at: '2035-03-24T15:30:00Z', ends_at: '2035-03-24T16:30:00Z',
  registration_deadline: '2035-03-24T10:00:00Z', capacity: 5, remaining_seats: 1,
  format: 'online', venue: null, meeting_url: null, organiser_name: 'Amir',
  version: 7, status: 'published', viewer: 'visitor', registration_open: true, started: false,
};
const host: CommunityEvent = { ...visitor, viewer: 'organiser', meeting_url: url };
const attendee: CommunityEvent = { ...visitor, viewer: 'attendee', meeting_url: url, version: 8, remaining_seats: 0, registration_open: false };
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const button = (name: string) => screen.getByRole('button', { name });
const enter = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const dialogButton = (name: string) => within(screen.getByRole('alertdialog')).getByRole('button', { name });
const submitted = (index: number) => JSON.parse(String(fetchMock.mock.calls[index][1].body));

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  flags.eventHosting = true;
  flags.eventDiscovery = true;
  session.account.id = 'member';
  session.token = 'member-marker';
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  replace.mockReset();
});

it('converts Singapore wall times independently of browser timezone and checks the deadline before saving', () => {
  const form = initialFields(host);
  expect(form.starts_at).toBe('2035-03-24T23:30');
  expect(form.ends_at).toBe('2035-03-25T00:30');
  expect(eventWhen(host.starts_at, host.ends_at)).toMatch(/24 Mar 2035.*25 Mar 2035.*SGT/);
  expect(eventFields(form).starts_at).toBe('2035-03-24T23:30:00+08:00');
  expect(eventFields({ ...form, starts_at: '2035-03-24T23:30:15' }).starts_at).toBe('2035-03-24T23:30:15+08:00');
  expect(validateEvent(eventFields(form), true)).toEqual({});
  expect(validateEvent(eventFields({ ...form, ends_at: '2035-03-31T23:30' }), true)).toEqual({});
  expect(validateEvent(eventFields({ ...form, ends_at: '2035-03-31T23:31' }), true).ends_at).toMatch(/seven days/);
  const invalid = eventFields({ ...form, ends_at: form.starts_at, registration_deadline: form.ends_at,
    capacity: '3', meeting_url: 'http://insecure.example.test', industries: 'Tech, tech' });
  expect(Object.keys(validateEvent(invalid, true, host)).sort()).toEqual(
    ['capacity', 'ends_at', 'industries', 'meeting_url', 'registration_deadline']);
});

it('keeps the creation UI and data requests off when disabled', () => {
  flags.eventHosting = false;
  const page = render(<CommunityEvents page="new"/>);
  expect(screen.queryByRole('textbox')).toBeNull();
  page.rerender(<CommunityEvents page="details" id={id}/>);
  page.rerender(<CommunityEvents page="going"/>);
  page.rerender(<CommunityEvents page="hosting"/>);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('avoids a link back to Going when hosting is enabled on its own', async () => {
  flags.eventDiscovery = false;
  fetchMock.mockResolvedValueOnce(response({ items: [] }));
  render(<CommunityEvents page="going"/>);
  expect(await screen.findByText(/Open an event link from an organiser/)).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Browse events' })).toBeNull();
  expect(fetchMock).toHaveBeenCalledOnce();
});

it('requires a title for a private draft and reuses the same mutation after a lost response', async () => {
  fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(response({
    ...host, status: 'draft', registration_open: false, starts_at: null, ends_at: null, registration_deadline: null,
    category: null, capacity: null, remaining_seats: null, description: '', meeting_url: null,
  }));
  render(<CommunityEvents page="new"/>);
  fireEvent.click(button('Save draft'));
  expect(screen.getByLabelText('Event title')).toHaveAttribute('aria-invalid', 'true');
  expect(fetchMock).not.toHaveBeenCalled();
  enter('Event title', visitor.title);
  fireEvent.click(button('Save draft'));
  expect(await screen.findByRole('alert')).toHaveTextContent(/connection/);
  fireEvent.click(button('Save draft'));
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/events/community/' + id));
  expect(submitted(0)).toMatchObject({ expected_version: 0, publish: false, details: { title: visitor.title } });
  expect(submitted(1)).toEqual(submitted(0));
  expect(fetchMock.mock.calls[0][0]).toBe(root);
  expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', cache: 'no-store', credentials: 'same-origin' });
  expect(new Headers(fetchMock.mock.calls[0][1].headers).get('x-elo-session')).toBe(session.token);
});

it('validates and reviews the public details without echoing the private meeting link', async () => {
  fetchMock.mockResolvedValueOnce(response(host));
  render(<CommunityEvents page="new"/>);
  enter('Event title', visitor.title);
  fireEvent.click(button('Publish event'));
  expect(screen.getByLabelText('Description')).toHaveAccessibleDescription(/Describe what people/);
  enter('Description', visitor.description);
  enter('Category', 'Workshop');
  enter('Industries (optional)', 'Technology, Finance');
  enter('Skills (optional)', 'Interviewing');
  enter('Start (SGT)', '2035-03-24T23:30');
  enter('End (SGT)', '2035-03-25T00:30');
  enter('Registration closes (SGT)', '2035-03-24T18:00');
  enter('Number of seats', '5');
  enter('Venue', 'Example Hall');
  fireEvent.click(screen.getByLabelText('Online'));
  enter('Private meeting link', url);
  fireEvent.click(button('Publish event'));
  expect(screen.getByRole('alertdialog')).not.toHaveTextContent(url);
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(dialogButton('Publish event'));
  await waitFor(() => expect(replace).toHaveBeenCalledOnce());
  const command: EventSave = submitted(0);
  expect(command).toMatchObject({ publish: true, expected_version: 0, details: {
    title: visitor.title, starts_at: '2035-03-24T23:30:00+08:00', ends_at: '2035-03-25T00:30:00+08:00',
    venue: null, meeting_url: url, industries: ['Technology', 'Finance'], skills: ['Interviewing'], capacity: 5,
  } });
  expect(command.mutation_id).toBeTruthy();
});

it('only sends edits for the organiser and rejects capacity below existing confirmations', async () => {
  fetchMock.mockResolvedValueOnce(response(visitor)).mockResolvedValueOnce(response(host)).mockResolvedValueOnce(response(host));
  const page = render(<CommunityEvents page="edit" id={id}/>);
  expect(await screen.findByRole('alert')).toHaveTextContent('isn’t available to edit');
  expect(screen.queryByLabelText('Event title')).toBeNull();
  session.account.id = 'host';
  session.token = 'host-marker';
  page.rerender(<CommunityEvents page="edit" id={id}/>);
  expect(await screen.findByLabelText('Private meeting link')).toHaveValue(url);
  enter('Number of seats', '3');
  fireEvent.click(button('Save changes'));
  expect(screen.getByLabelText('Number of seats')).toHaveAccessibleDescription(/at least 4/);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  enter('Number of seats', '4');
  fireEvent.click(button('Save changes'));
  await waitFor(() => expect(replace).toHaveBeenCalledOnce());
  expect(fetchMock.mock.calls[2][0]).toBe(path);
  expect(fetchMock.mock.calls[2][1].method).toBe('PUT');
  expect(submitted(2)).toMatchObject({ expected_version: 7, details: { capacity: 4, starts_at: host.starts_at } });
});

it('requires confirmation, handles Escape, retries once with the same ID and removes private access on withdrawal', async () => {
  fetchMock.mockResolvedValueOnce(response(visitor)).mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(response(attendee)).mockResolvedValueOnce(response({ ...visitor, version: 9 }));
  render(<CommunityEvents page="details" id={id}/>);
  await screen.findByRole('heading', { name: visitor.title });
  expect(screen.queryByRole('link', { name: /Join online/ })).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Attendees' })).toBeNull();
  const register = button('Register for free');
  register.focus();
  fireEvent.click(register);
  expect(dialogButton('Confirm registration')).toHaveFocus();
  fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
  expect(register).toHaveFocus();
  expect(fetchMock).toHaveBeenCalledOnce();
  fireEvent.click(register);
  fireEvent.click(dialogButton('Confirm registration'));
  await screen.findByRole('alert');
  fireEvent.click(dialogButton('Confirm registration'));
  expect(await screen.findByRole('link', { name: /Join online/ })).toHaveAttribute('href', url);
  expect(submitted(1)).toEqual(submitted(2));
  expect(submitted(1)).toMatchObject({ expected_version: 7, action: 'register' });
  expect(fetchMock.mock.calls[1][0]).toBe(path + '/registration');
  fireEvent.click(button('Withdraw registration'));
  expect(dialogButton('Keep my seat')).toHaveFocus();
  fireEvent.click(dialogButton('Withdraw registration'));
  await screen.findByText(/Registration withdrawn/);
  expect(submitted(3)).toMatchObject({ expected_version: 8, action: 'withdraw' });
  expect(screen.queryByRole('link', { name: /Join online/ })).toBeNull();
  expect(button('Register for free')).toBeEnabled();
});

it('keeps stale edits from overwriting a registration and reloads the latest saved details', async () => {
  fetchMock.mockResolvedValueOnce(response(host))
    .mockResolvedValueOnce(response({ code: 'event_changed', detail: 'This event has changed.' }, 409))
    .mockResolvedValueOnce(response({ ...host, version: 8, title: 'Updated event', remaining_seats: 0 }));
  render(<CommunityEvents page="edit" id={id}/>);
  await screen.findByLabelText('Event title');
  enter('Event title', 'Stale title');
  fireEvent.click(button('Save changes'));
  await screen.findByRole('alert');
  expect(screen.getByLabelText('Event title')).toBeDisabled();
  expect(button('Save changes')).toBeDisabled();
  fireEvent.click(button('Reload saved details'));
  expect(await screen.findByDisplayValue('Updated event')).toBeEnabled();
  expect(button('Save changes')).toBeEnabled();
  fireEvent.click(button('Restore my conflicting edits'));
  expect(screen.getByLabelText('Event title')).toHaveValue('Stale title');
  expect(fetchMock.mock.calls.map(([, init]) => init.method ?? 'GET')).toEqual(['GET', 'PUT', 'GET']);
});

it('refreshes the organiser’s attendee list and count together after another member registers', async () => {
  fetchMock.mockResolvedValueOnce(response({ ...host, remaining_seats: 5 })).mockResolvedValueOnce(response({ items: [] }))
    .mockResolvedValueOnce(response({ ...host, version: 8, remaining_seats: 4 }))
    .mockResolvedValueOnce(response({ items: [{ name: 'Ming', registered_at: '2035-03-20T12:25:00Z' }] }));
  render(<CommunityEvents page="details" id={id}/>);
  await screen.findByText('No one has registered yet.');
  expect(screen.getByText('0 of 5 registered')).toBeVisible();
  fireEvent.click(button('Refresh attendees'));
  expect(await screen.findByText('Ming')).toBeVisible();
  expect(screen.getByText('1 of 5 registered')).toBeVisible();
});

it('refreshes the last seat conflict and offers no register button when full', async () => {
  fetchMock.mockResolvedValueOnce(response(visitor))
    .mockResolvedValueOnce(response({ code: 'event_changed', detail: 'This event has changed.' }, 409))
    .mockResolvedValueOnce(response({ ...visitor, version: 8, registration_open: false, remaining_seats: 0 }));
  render(<CommunityEvents page="details" id={id}/>);
  fireEvent.click(await screen.findByRole('button', { name: 'Register for free' }));
  fireEvent.click(dialogButton('Confirm registration'));
  expect(await screen.findByText('Full')).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('This event has changed.');
  expect(screen.queryByRole('button', { name: 'Register for free' })).toBeNull();
  expect(screen.queryByRole('link', { name: /Join online/ })).toBeNull();
});

it('keeps the current confirmation and keyboard focus when the same registration is refreshed', async () => {
  fetchMock.mockResolvedValueOnce(response(visitor)).mockResolvedValueOnce(response(attendee))
    .mockResolvedValueOnce(response({ ...attendee, description: 'Latest description' }));
  render(<CommunityEvents page="details" id={id}/>);
  fireEvent.click(await screen.findByRole('button', { name: 'Register for free' }));
  fireEvent.click(dialogButton('Confirm registration'));
  const withdraw = await screen.findByRole('button', { name: 'Withdraw registration' });
  withdraw.focus();
  fireEvent(document, new Event('visibilitychange'));
  expect(await screen.findByText('Latest description')).toBeVisible();
  expect(screen.getByText(/Registration confirmed\./)).toBeVisible();
  expect(withdraw).toHaveFocus();
});

it('shows the organiser a private attendee list, a share link without meeting data, closure and cancellation', async () => {
  const closed = { ...host, status: 'closed', registration_open: false, version: 8 };
  fetchMock.mockResolvedValueOnce(response(host))
    .mockResolvedValueOnce(response({ items: [{ name: 'Ming', registered_at: '2035-03-20T12:25:00Z' }] }))
    .mockResolvedValueOnce(response(closed))
    .mockResolvedValueOnce(response({ ...closed, status: 'cancelled', meeting_url: null, version: 9 }));
  render(<CommunityEvents page="details" id={id}/>);
  expect(await screen.findByText('Ming')).toBeVisible();
  expect(fetchMock.mock.calls[1][0]).toBe(path + '/attendees');
  fireEvent.click(button('Copy event link'));
  expect(await screen.findByLabelText('Event link')).toHaveValue(window.location.origin + '/events/community/' + id);
  fireEvent.click(button('Close registration'));
  fireEvent.click(dialogButton('Close registration'));
  await screen.findByText('Registration closed');
  expect(submitted(2)).toMatchObject({ expected_version: 7, action: 'close' });
  fireEvent.click(button('Cancel event'));
  fireEvent.click(dialogButton('Cancel event'));
  await screen.findByText('Cancelled');
  expect(submitted(3)).toMatchObject({ expected_version: 8, action: 'cancel' });
  expect(screen.queryByRole('link', { name: /Join online/ })).toBeNull();
  expect(screen.queryByRole('link', { name: /Edit event/ })).toBeNull();
});

it('shows an empty dashboard, recovers from load failures and groups active, past and cancelled registrations', async () => {
  const current = { ...attendee, meeting_url: null };
  fetchMock.mockResolvedValueOnce(response({ items: [] }))
    .mockResolvedValueOnce(response({ code: 'storage', detail: 'Unavailable' }, 503))
    .mockResolvedValueOnce(response({ items: [current,
      { ...current, title: 'Past event', id: 'a50f19a6-b320-43ff-86f0-e92c1fac9533', status: 'completed' },
      { ...current, title: 'Offsite', id: 'b50f19a6-b320-43ff-86f0-e92c1fac9533', status: 'cancelled' },
    ] }));
  const page = render(<CommunityEvents page="hosting"/>);
  expect(await screen.findByRole('link', { name: 'Create event' })).toHaveAttribute('href', '/events/hosting/new');
  expect(screen.getByText('Host your first event')).toBeVisible();
  page.rerender(<CommunityEvents page="going"/>);
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  await screen.findByRole('heading', { name: 'Upcoming' });
  for (const group of ['Past', 'Cancelled']) expect(screen.getByRole('heading', { name: group })).toBeVisible();
  expect(screen.getByRole('link', { name: visitor.title })).toHaveAttribute('href', '/events/community/' + id);
  expect(fetchMock.mock.calls.map(call => call[0])).toEqual([root + '/hosting', root + '/going', root + '/going']);
});

it('keeps typed details when new signups require a capacity change before saving', async () => {
  fetchMock.mockResolvedValueOnce(response({ ...host, remaining_seats: 4 }))
    .mockResolvedValueOnce(response({ code: 'event_capacity', detail: 'Capacity is too low.' }, 409))
    .mockResolvedValueOnce(response({ ...host, version: 9, remaining_seats: 1 }))
    .mockResolvedValueOnce(response({ ...host, version: 10, description: 'My updated plan' }));
  render(<CommunityEvents page="edit" id={id}/>);
  await screen.findByLabelText('Description');
  enter('Description', 'My updated plan');
  enter('Number of seats', '2');
  fireEvent.click(button('Save changes'));
  await screen.findByRole('alert');
  fireEvent.click(button('Reload saved details'));
  await waitFor(() => expect(screen.getByLabelText('Description')).toBeEnabled());
  expect(screen.getByLabelText('Description')).toHaveValue('My updated plan');
  fireEvent.click(button('Save changes'));
  expect(screen.getByText(/Keep at least 4/)).toBeVisible();
  enter('Number of seats', '5');
  fireEvent.click(button('Save changes'));
  await waitFor(() => expect(replace).toHaveBeenCalled());
  expect(submitted(3)).toMatchObject({ expected_version: 9, details: { description: 'My updated plan', capacity: 5 } });
});

it('lets a host confirm or back out of discarding a private draft', async () => {
  fetchMock.mockResolvedValueOnce(response({ ...host, status: 'draft', registration_open: false }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  render(<CommunityEvents page="details" id={id}/>);
  fireEvent.click(await screen.findByRole('button', { name: 'Discard draft' }));
  expect(dialogButton('Keep draft')).toHaveFocus();
  fireEvent.click(dialogButton('Keep draft'));
  expect(fetchMock).toHaveBeenCalledOnce();
  fireEvent.click(button('Discard draft'));
  fireEvent.click(dialogButton('Discard draft'));
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/events/hosting'));
  expect(fetchMock.mock.calls[1][0]).toBe(path + '?expected_version=7');
  expect(fetchMock.mock.calls[1][1].method).toBe('DELETE');
});

it('keeps the creation ID when a host edits after a lost reply and can copy the unsaved changes', async () => {
  fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(response({ detail: 'This request ID has already been used.', code: 'mutation_reused' }, 409));
  render(<CommunityEvents page="new"/>);
  enter('Event title', 'Portfolio review');
  fireEvent.click(button('Save draft'));
  await screen.findByRole('alert');
  enter('Event title', 'Portfolio review with mentors');
  fireEvent.click(button('Save draft'));
  await screen.findByRole('alert');
  expect(submitted(1).mutation_id).toBe(submitted(0).mutation_id);
  expect(submitted(1).details.title).toBe('Portfolio review with mentors');
  const recovery = screen.getByRole('textbox', { name: 'Your unsaved details' });
  expect(recovery).toBeEnabled();
  expect(recovery).toHaveAttribute('readonly');
  expect(recovery).toHaveValue('Portfolio review with mentors');
  expect(screen.getByRole('link', { name: 'Open Hosting' })).toHaveAttribute('href', '/events/hosting');
  expect(button('Save draft')).toBeDisabled();
});

it('keeps unsaved changes available for keyboard copying if the event is cancelled while editing', async () => {
  fetchMock.mockResolvedValueOnce(response(host))
    .mockResolvedValueOnce(response({ code: 'event_changed', detail: 'This event has changed.' }, 409))
    .mockResolvedValueOnce(response({ ...host, status: 'cancelled', registration_open: false, meeting_url: null, version: 8 }));
  render(<CommunityEvents page="edit" id={id}/>);
  await screen.findByLabelText('Event title');
  enter('Description', 'Bring your Figma prototype.');
  fireEvent.click(button('Save changes'));
  fireEvent.click(await screen.findByRole('button', { name: 'Reload saved details' }));
  await screen.findByText(/no longer editable/);
  const recovery = screen.getByRole('textbox', { name: 'Your unsaved details' }) as HTMLTextAreaElement;
  recovery.focus();
  expect(recovery).toHaveFocus();
  expect(recovery.value).toContain('Bring your Figma prototype.');
  expect(button('Save changes')).toBeDisabled();
});

it('keeps details through a temporary refresh failure, then clears them when access is denied', async () => {
  fetchMock.mockResolvedValueOnce(response(attendee)).mockResolvedValueOnce(response({}, 503))
    .mockResolvedValueOnce(response({ ...attendee, title: 'Updated event', version: 9 }))
    .mockResolvedValueOnce(response({ detail: 'This event is unavailable.', code: 'event_unavailable' }, 403));
  render(<CommunityEvents page="details" id={id}/>);
  await screen.findByText(attendee.title);
  fireEvent(document, new Event('visibilitychange'));
  await screen.findByText(/couldn’t refresh this event/);
  expect(screen.getByText(attendee.title)).toBeVisible();
  expect(screen.queryByRole('link', { name: /Join online/ })).toBeNull();
  fireEvent(document, new Event('visibilitychange'));
  await screen.findByText('Updated event');
  expect(screen.getByRole('link', { name: /Join online/ })).toHaveAttribute('href', url);
  fireEvent(document, new Event('visibilitychange'));
  await screen.findByRole('alert');
  expect(screen.queryByText('Updated event')).toBeNull();
  expect(screen.queryByRole('link', { name: /Join online/ })).toBeNull();
});

it('gives malformed shared links an event-specific message without a request', () => {
  render(<CommunityEvents page="details" id="not-a-uuid"/>);
  expect(screen.getByRole('alert')).toHaveTextContent('This event is unavailable.');
  expect(fetchMock).not.toHaveBeenCalled();
});
