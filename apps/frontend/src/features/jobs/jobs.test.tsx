import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { delivered, example, form, listing, review, saved } from '../../../tests/fixtures/jobs';
import { reviewApplication, type Application, type ApplicationDraft } from '@/lib/api/jobs';
import { emitWorkspaceChanged } from '@/lib/workspace-events';
import { JobApplicationCheck } from './application-check';
import { SearchJobs } from './search-jobs';

vi.mock('@/lib/feature-flags', () => ({ featureFlags: { jobs: true } }));
vi.mock('@/features/profile/profile-provider', () => ({
  useProfile: () => ({ token: 'test-marker', account: { id: 'owner', account_type: 'free' } })
}));
vi.mock('@/lib/api/workspace-summary', () => ({
  loadGoal: vi.fn(), useSection: () => ({ state: { status: 'ready', data: { goal: null } } })
}));

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const tab = (name: string) => screen.getByRole('tab', { name });
const select = (label: string | RegExp, value: string) => fireEvent.change(screen.getByRole('combobox', { name: label }), { target: { value } });
const input = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const json = (value: unknown, status = 200) => Response.json(value, { status });
const requests: { method: string; path: string; body: unknown }[] = [];
let items: Application[];
let response: () => Response;
let cvs: typeof form.cvs;
let stale: boolean;

beforeEach(() => {
  window.history.replaceState({}, '', '/jobs');
  requests.length = 0;
  items = [];
  stale = false;
  cvs = form.cvs;
  response = () => json(delivered('received'));
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : null;
    const path = url.replace('/api/v1/jobs', '');
    requests.push({ method, path, body });
    expect(new Headers(init.headers).get('X-Elo-Session')).toBe('test-marker');
    expect(init.credentials).toBe('same-origin');
    if (path === '/applications' && method === 'GET') return json({ items });
    if (path === '/applications' && method === 'POST') {
      items = [saved(body.posting_id === example.id ? example : listing)];
      return json(items[0]);
    }
    if (path === '/applications/link') {
      items = [{ ...saved(), source: 'link', snapshot: { ...saved().snapshot, ...body, listing_url: body.url, apply_url: body.url } }];
      return json(items[0]);
    }
    if (path.startsWith('/applications/') && method === 'PATCH') {
      if (stale) return json({ detail: 'Refresh to see the latest change.', code: 'conflict' }, 409);
      const item = items[0];
      expect(body.expected_version).toBe(item.version);
      items = [{ ...item, ...body, version: item.version + 1 }];
      return json(items[0]);
    }
    if (path === '/filters') return json({ job_types: [{ value: 'full_time', count: 2 }], industries: [], companies: [], workplaces: [] });
    if (path.startsWith('/search?')) return json({ items: [listing], total: 1, next_cursor: null });
    if (path === '/postings/' + listing.id) return json(listing);
    if (path.startsWith('/external-searches?')) return json({ items: [{ name: 'LinkedIn', url: 'https://example.test/find' }] });
    if (path === '/pilot/postings') return json([example]);
    if (path.endsWith('/form')) return json({ ...form, cvs });
    if (path === '/api/v1/cv/dev/sample') {
      cvs = form.cvs;
      return json({ cv_id: cvs[0].id });
    }
    if (path.endsWith('/review')) return json(review(body));
    if (path.endsWith('/submit')) return response();
    throw new Error('Unexpected request: ' + path);
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/jobs');
});

async function openTestApplication() {
  render(<SearchJobs />);
  click('Show test jobs');
  fireEvent.click(await screen.findByRole('button', { name: 'Apply with elo' }));
  await screen.findByRole('combobox', { name: 'Saved CV' });
}

async function fillTestForm() {
  select('Saved CV', form.cvs[0].id);
  select(/authorised to work/, '1');
  select(/sponsorship/, '0');
  input(/like to learn/, 'Build reports with SQL.');
  fireEvent.click(screen.getByRole('checkbox', { name: /I consent/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /only synthetic/ }));
  click('Review application');
  await screen.findByRole('heading', { name: 'Review your application' });
}

it('searches only on submit with the chosen filters, refreshes details and tracks saved notes across tab changes', async () => {
  render(<SearchJobs />);
  await screen.findByText('0 tracked');
  expect(requests.map(r => r.path)).toEqual(['/applications']);
  click('Filters');
  fireEvent.click(await screen.findByRole('checkbox', { name: /Full-time/ }));
  select('Date posted', 'custom');
  input('Posted from', '2026-11-01');
  select('Sort results', 'newest');
  input('Job title or keywords', ' Analyst ');
  expect(requests.some(r => r.path.startsWith('/search'))).toBe(false);
  click('Find jobs');
  await screen.findByRole('heading', { name: listing.title });
  expect(requests.find(r => r.path.startsWith('/search'))?.path).toBe('/search?q=Analyst&sort=newest&job_type=full_time&posted_from=2026-11-01');
  expect(screen.getByRole('link', { name: /Apply on employer site/ })).toHaveAttribute('href', listing.apply_url);
  expect(screen.getByText('SQL')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Apply with elo' })).toBeNull();
  click('Job details');
  expect(await screen.findByText(listing.excerpt)).toBeVisible();
  click('Save job');
  await screen.findByText('1 tracked');
  fireEvent.keyDown(tab('Find jobs'), { key: 'ArrowRight' });
  expect(tab('Saved')).toHaveFocus();
  expect(location.hash).toBe('#saved-jobs');
  fireEvent.click(screen.getByText('Prepare application'));
  input('Deadline', '2027-02-12');
  input('Notes', 'Prepare an example.');
  click('Save details');
  await screen.findByText('Dates and notes saved.');
  select('Status', 'applied');
  await screen.findByText('Your shortlist is empty');
  fireEvent.click(tab('Applications'));
  expect(screen.getByText('Self-reported')).toBeVisible();
  expect(screen.getByText('Prepare an example.', { selector: 'p' })).toBeVisible();
  expect(items[0].applied_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  fireEvent.click(tab('Find jobs'));
  expect(screen.getByLabelText('Job title or keywords')).toHaveValue(' Analyst ');
  expect(requests.filter(r => r.path.startsWith('/search'))).toHaveLength(1);
});

it('opens the saved anchor, preserves legacy records and reloads conflicts or changes from Pip without overwriting them', async () => {
  items = [saved()];
  window.history.replaceState({}, '', '/jobs#saved-jobs');
  render(<SearchJobs />);
  await screen.findByText('Prepare application');
  stale = true;
  items = [{ ...items[0], version: 2, notes: 'Saved elsewhere' }];
  select('Status', 'offer');
  expect(await screen.findByRole('alert')).toHaveTextContent('Refresh to see the latest');
  expect(await screen.findByText('Saved elsewhere', { selector: 'p' })).toBeVisible();
  expect(requests.filter(r => r.method === 'PATCH')).toHaveLength(1);
  items = [{ ...items[0], version: 3, status: 'interviewing' }];
  act(() => emitWorkspaceChanged('jobs'));
  await screen.findByText('Your shortlist is empty');
  fireEvent.click(tab('Applications'));
  expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('interviewing');
});

it('confirms a pasted link only after an employer visit and updates the original record without a listing lookup', async () => {
  render(<><SearchJobs /><JobApplicationCheck /></>);
  await screen.findByText('0 tracked');
  fireEvent.click(tab('Saved'));
  click('Save a job from a link');
  input('Job link', 'https://employer.example.test/role');
  input('Job title', 'Sample writer');
  input('Employer', 'Sample Press');
  click('Save job');
  const apply = await screen.findByRole('link', { name: /Apply on employer site/ });
  apply.addEventListener('click', event => event.preventDefault());
  fireEvent.click(apply);
  expect(requests.some(r => r.method === 'PATCH')).toBe(false);
  fireEvent.focus(window);
  const prompt = await screen.findByRole('region', { name: 'Application check' });
  fireEvent.click(within(prompt).getByRole('button', { name: 'Yes, I applied' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Application check' })).toBeNull());
  expect(requests.filter(r => r.method === 'POST')).toHaveLength(1);
  expect(requests.filter(r => r.method === 'PATCH')).toHaveLength(1);
  expect(items[0].status).toBe('applied');
  expect(sessionStorage.getItem('elo.job-apply-visits.owner')).toBeNull();
});

it('loads the Free development sample and reviews the original and every answer before sending once', async () => {
  cvs = [];
  await openTestApplication();
  expect(button('Review application')).toBeDisabled();
  expect(screen.getByText(/monthly CV upload/)).toBeVisible();
  click('Load sample CV');
  await screen.findByRole('option', { name: 'elo-sample-cv.docx' });
  expect(screen.getByLabelText('First name')).toHaveValue('Alex');
  expect(screen.getByRole('combobox', { name: /authorised to work/ })).toHaveValue('');
  expect(screen.getByRole('combobox', { name: /sponsorship/ })).toHaveValue('');
  expect(screen.getByRole('checkbox', { name: /I consent/ })).not.toBeChecked();
  await fillTestForm();
  expect(screen.getByText('Build reports with SQL.')).toBeVisible();
  expect(screen.getByText(/Sent as CV.docx/)).toBeVisible();
  expect(button('Submit test application')).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /I confirm/ }));
  click('Edit application');
  expect(screen.getByLabelText(/like to learn/)).toHaveValue('Build reports with SQL.');
  input(/like to learn/, 'Check data quality.');
  click('Review application');
  await screen.findByRole('heading', { name: 'Review your application' });
  expect(button('Submit test application')).toBeDisabled();
  expect(requests.some(r => r.path.endsWith('/submit'))).toBe(false);
  fireEvent.click(screen.getByRole('checkbox', { name: /I confirm/ }));
  click('Submit test application');
  await screen.findByText('Test application received');
  const submitted = requests.filter(r => r.path.endsWith('/submit'));
  expect(submitted).toHaveLength(1);
  const draft = requests.filter(r => r.path.endsWith('/review')).at(-1)?.body as ApplicationDraft;
  expect(submitted[0].body).toEqual({ review_id: review(draft).review_id, draft, confirmed: true });
  expect(draft.answers.question_3).toBe('Check data quality.');
  expect(requests.some(r => r.path.startsWith('/search') || r.path.startsWith('/filters'))).toBe(false);
  click('View applications');
  expect(screen.getByText('test-' + '1'.repeat(32))).toBeVisible();
  expect(screen.queryByText('Self-reported')).toBeNull();
  expect(sessionStorage.length).toBe(1);
});

it.each(['failed', 'uncertain', 'network', 'malformed'] as const)('keeps %s outcomes out of confirmed applications', async state => {
  response = () => {
    if (state === 'network') throw new TypeError('Network Error');
    if (state === 'malformed') return json({ ...delivered('received'), delivery: { state: 'received', recorded_at: 'now' } });
    return json(delivered(state));
  };
  await openTestApplication();
  await fillTestForm();
  fireEvent.click(screen.getByRole('checkbox', { name: /I confirm/ }));
  click('Submit test application');
  await screen.findByText(state === 'failed' ? /test employer declined/ : /Delivery is uncertain/);
  expect(screen.queryByRole('button', { name: 'Submit test application' })).toBeNull();
  expect(requests.filter(r => r.path.endsWith('/submit'))).toHaveLength(1);
  expect(screen.queryByText('Test application received')).toBeNull();
  if (state === 'uncertain') {
    click('View saved jobs');
    expect(screen.queryByRole('button', { name: 'Apply with elo' })).toBeNull();
    expect(screen.getByText(/Test delivery uncertain/)).toBeVisible();
  }
});

it('rejects an altered review, an unlisted answer or a different original before confirmation', async () => {
  const draft = { cv_id: form.cvs[0].id, cv_version: form.cvs[0].version, synthetic_data_only: true,
    answers: { ...form.prefill, question_1: '1', question_2: '0', question_3: 'Check data quality.', question_4: '1' } };
  const expected = review(draft);
  for (const replacement of [
    { posting: { ...expected.posting, id: listing.id } },
    { questions: expected.questions.slice(0, -1) },
    { draft: { ...draft, answers: { ...draft.answers, question_2: '1' } } },
    { draft: { ...draft, answers: { ...draft.answers, hidden: 'extra' } } },
    { document: { ...expected.document, source_available: false } },
    { document: { ...expected.document, version: 9 } },
    { document: { ...expected.document, attachment_name: 'another-file.docx' } }
  ]) {
    vi.mocked(fetch).mockResolvedValueOnce(json({ ...expected, ...replacement }));
    await expect(reviewApplication('test-marker', example.id, draft, new AbortController().signal))
      .rejects.toMatchObject({ code: 'invalid_response' });
  }
});

it('disables expired originals and handles a posting closed while choosing the CV', async () => {
  cvs = [{ ...form.cvs[0], source_available: false }];
  await openTestApplication();
  expect(screen.getByRole('option', { name: /original unavailable/ })).toBeDisabled();
  expect(button('Review application')).toBeDisabled();
  vi.mocked(fetch).mockResolvedValueOnce(json({ code: 'posting_closed', detail: 'This posting is closed.' }, 409));
  click('Check saved CVs again');
  expect(await screen.findByRole('alert')).toHaveTextContent('This posting is closed.');
  expect(requests.some(r => r.path.endsWith('/submit') || r.path.endsWith('/review'))).toBe(false);
});

it('keeps an explicit Saved selection when only applications arrive after the click', async () => {
  const pending = Promise.withResolvers<Response>();
  const fetch = window.fetch;
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) =>
    url.endsWith('/jobs/applications') ? pending.promise : fetch(url, init)));
  render(<SearchJobs />);
  fireEvent.click(tab('Saved'));
  expect(tab('Saved')).toHaveFocus();
  expect(tab('Saved')).toHaveAttribute('aria-selected', 'true');
  await act(async () => pending.resolve(json({ items: [{ ...saved(), status: 'applied' }] })));
  expect(await screen.findByText('1 tracked')).toBeVisible();
  expect(tab('Saved')).toHaveAttribute('aria-selected', 'true');
  expect(button('Save a job from a link')).toBeEnabled();
  expect(location.hash).toBe('#saved-jobs');
});

it('opens the legacy saved link on Applications when all tracked roles have left Saved', async () => {
  items = [{ ...saved(), status: 'applied' }];
  window.history.replaceState({}, '', '/jobs#saved-jobs');
  render(<SearchJobs />);
  await screen.findByText('1 tracked');
  await waitFor(() => expect(tab('Applications')).toHaveAttribute('aria-selected', 'true'));
  expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('applied');
  expect(location.hash).toBe('#applications');
  fireEvent.click(tab('Saved'));
  expect(button('Save a job from a link')).toBeEnabled();
});

it('shows the upcoming Singapore deadline before a missed one on the shortlist', async () => {
  items = [{ ...saved(), deadline: '2020-11-11' }, {
    ...saved(), id: '2'.repeat(32), posting_id: '2'.repeat(32), deadline: '2040-12-07',
    snapshot: { ...saved().snapshot, title: 'Upcoming role' },
  }];
  render(<SearchJobs />);
  await screen.findByText('2 tracked');
  fireEvent.click(tab('Saved'));
  expect(screen.getByText('Next deadline').parentElement).toHaveTextContent('Upcoming role');
});

it.each([
  ['review_changed', 409, 'Review your application again.'],
  ['upstream', 503, 'No application was sent.'],
  ['session', 503, 'No application was sent.'],
] as const)('keeps answers for %s before delivery and requires a fresh confirmation', async (code, status, message) => {
  response = () => json({ detail: status === 503 ? 'A source service is unavailable.' : 'Review your application again.', code }, status);
  await openTestApplication();
  await fillTestForm();
  fireEvent.click(screen.getByRole('checkbox', { name: /I confirm/ }));
  click('Submit test application');
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
  expect(screen.queryByText(/Delivery is uncertain/)).toBeNull();
  click('Check answers again');
  expect(screen.getByLabelText(/like to learn/)).toHaveValue('Build reports with SQL.');
  expect(screen.getByRole('combobox', { name: 'Saved CV' })).toHaveValue(form.cvs[0].id);
  click('Review application');
  await screen.findByRole('heading', { name: 'Review your application' });
  expect(button('Submit test application')).toBeDisabled();
  expect(requests.filter(r => r.path.endsWith('/review'))).toHaveLength(2);
  expect(requests.filter(r => r.path.endsWith('/submit'))).toHaveLength(1);
  response = () => json(delivered('received'));
  fireEvent.click(screen.getByRole('checkbox', { name: /I confirm/ }));
  click('Submit test application');
  await screen.findByText('Test application received');
  expect(requests.filter(r => r.path.endsWith('/submit'))).toHaveLength(2);
});

it.each([
  ['cv_changed', 409], ['cv_unavailable', 409], ['invalid_cv', 422], ['cv_service', 503],
] as const)('keeps answers after a %s refusal and requires a fresh choice of CV', async (code, status) => {
  response = () => json({ detail: 'Check the selected CV.', code }, status);
  await openTestApplication();
  await fillTestForm();
  fireEvent.click(screen.getByRole('checkbox', { name: /I confirm/ }));
  click('Submit test application');
  expect(await screen.findByRole('alert')).toHaveTextContent(/No application was sent/);
  expect(screen.queryByText(/Delivery is uncertain/)).toBeNull();
  click('Check answers again');
  expect(await screen.findByLabelText(/like to learn/)).toHaveValue('Build reports with SQL.');
  expect(screen.getByLabelText('Saved CV')).toHaveValue('');
  expect(button('Review application')).toBeDisabled();
  select('Saved CV', form.cvs[0].id);
  click('Review application');
  await screen.findByRole('heading', { name: 'Review your application' });
  expect(button('Submit test application')).toBeDisabled();
  expect(requests.filter(r => r.path.endsWith('/review'))).toHaveLength(2);
  expect(requests.filter(r => r.path.endsWith('/submit'))).toHaveLength(1);
});

it('does not offer a retry after a server failure with unknown delivery', async () => {
  response = () => json({ detail: 'Storage offline.', code: 'storage' }, 503);
  await openTestApplication();
  await fillTestForm();
  fireEvent.click(screen.getByRole('checkbox', { name: /I confirm/ }));
  click('Submit test application');
  expect(await screen.findByRole('alert')).toHaveTextContent(/Delivery is uncertain/);
  expect(screen.queryByRole('button', { name: 'Check answers again' })).toBeNull();
  expect(requests.filter(r => r.path.endsWith('/submit'))).toHaveLength(1);
});
