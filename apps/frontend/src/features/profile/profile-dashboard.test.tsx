import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import { ProfileDashboard } from './profile-dashboard';
import type { Profile } from './types';
let profile: Profile; let developmentToolsEnabled = false; let fail = false; let accountType: 'free' | 'premium' = 'free';
let weekAllowance: Record<string, unknown> | null = null; let cvFails = false; let memberPhoto: string | null = null;
const resetsAt = '2030-01-31T16:00:00+00:00';
const policy = { max_file_bytes: 2097152, formats: ['pdf', 'docx'], max_answer_chars: 2000, max_item_chars: 500, extraction_configured: true, max_saved_cvs: 1, max_stored_original_bytes: 2097152, upload_allowance: { monthly_limit: 1, used: 0, resets_at: resetsAt } };
vi.mock('./profile-provider', () => ({ useProfile: () => ({ profile, developmentToolsEnabled, mode: 'email', token: 'synthetic-session', categories: [{id:'university',label:'University'}], loading: false, configError: '', loadError: '', setProfile: (next: Profile) => { profile=next; return true; }, account: { name: 'Synthetic user', email: 'synthetic@example.test', account_type: accountType } }) }));
const usageReads = () => vi.mocked(fetch).mock.calls.filter(([url]) => !String(url).includes('/profile') && !String(url).endsWith('/socials/expert-application/status'));
beforeEach(() => {
  developmentToolsEnabled = false; fail = false; accountType = 'free'; cvFails = false; memberPhoto = null;
  weekAllowance = { week_tokens: 0, premium_acc_access: null, next_token_at: resetsAt, needs_token: true };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url);
    if (path.endsWith('/socials/expert-application/status')) return Response.json({ status: 'none' });
    if (path.endsWith('/socials/profile')) return Response.json({ id: 'member_1', name: 'Synthetic user', headline: '', photo: memberPhoto, version: 1, discoverable: false, experiences: [] });
    if (path.endsWith('/career/goals/current')) return Response.json({ goal: null, selection_version: 0, dependent_results_need_review: false, goal_allowance: { monthly_limit: 1, used: 1, resets_at: resetsAt } });
    if (path.endsWith('/cv/policy')) return cvFails ? Response.json({ detail: 'Synthetic outage' }, { status: 503 }) : Response.json(policy);
    if (path.endsWith('/roadmaps/learning')) return Response.json({ has_roadmap: true, roadmap_id: 'r1', skills_total: 0, skills_started: 0, skills_done: 0, steps: [], week_allowance: weekAllowance });
    if (fail) return Response.json({ detail: 'Synthetic storage outage' }, { status: 503 });
    const fields = JSON.parse(String(init?.body));
    return Response.json({ ...profile, ...fields, version: profile.version + 1, education: { ...profile.education, ...fields.education } });
  }));
  profile = { version: 1, occupational_status: 'student', school_category: 'university', education_context: 'current', education_review_required: false,
    education: { institution: { kind: 'custom', id: null, name: 'Synthetic school', country_code: 'SG' }, course: 'Synthetic course', study_year: 3 }, current_study_year: 3 };
});
test('expert status can fail and retry without blocking a Premium profile or loading the directory', async () => {
  accountType = 'premium';
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ detail: 'Synthetic outage' }, { status: 503 }));
  render(<ProfileDashboard />);
  expect(screen.getByText('Synthetic school')).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: /Expert application.*Try again/ }));
  expect(await screen.findByRole('link', { name: /Apply to be an expert/ })).toHaveAttribute('href', '/chats-socials/apply');
  expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toEqual([
    '/api/v1/socials/expert-application/status', '/api/v1/socials/profile', '/api/v1/socials/expert-application/status',
  ]);
});

test('summary shows saved education and active student year without the edit form', () => {
  render(<ProfileDashboard />);
  expect(screen.getByText('Synthetic school')).toBeInTheDocument(); expect(screen.getByText('Synthetic course')).toBeInTheDocument();
  expect(screen.getByText('Year 3')).toBeInTheDocument(); expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Edit profile/ })).toBeEnabled();
  expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /Preview onboarding/ })).not.toBeInTheDocument();
});
test('employed users see last education, employer and role but no retained study year', () => {
  profile.occupational_status = 'employed'; profile.employment = { employer: 'Synthetic company', role: 'Synthetic analyst' };
  render(<ProfileDashboard />);
  expect(screen.getByText('Place of last education')).toBeInTheDocument();
  expect(screen.getByText('Synthetic company')).toBeInTheDocument(); expect(screen.getByText('Synthetic analyst')).toBeInTheDocument();
  expect(screen.queryByText('Year of study')).not.toBeInTheDocument(); expect(screen.queryByText('Year 3')).not.toBeInTheDocument();
});
test('non-students do not display historical employment, and no-education choice hides preserved education', () => {
  profile.occupational_status = 'unemployed'; profile.no_previous_education = true; profile.school_category = null;
  profile.employment = { employer: 'Historical company', role: 'Historical role' };
  render(<ProfileDashboard />);
  expect(screen.getByText('No previous education')).toBeInTheDocument();
  expect(screen.queryByText('Historical company')).not.toBeInTheDocument(); expect(screen.queryByText('Synthetic school')).not.toBeInTheDocument();
});
test('development offers a non-destructive onboarding preview', () => {
  developmentToolsEnabled = true; render(<ProfileDashboard />);
  expect(screen.getByRole('link', { name: /Preview onboarding/ })).toHaveAttribute('href', '/onboarding/preview');
});

test('edit opens on the same page and cancel discards unsaved changes', async () => {
  render(<ProfileDashboard />);
  fireEvent.click(screen.getByRole('button', { name: /Edit profile/ }));
  const course = await screen.findByRole('textbox', { name: 'What course are you studying?' });
  fireEvent.change(course, { target: { value: 'Unsaved course' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByText('Synthetic course')).toBeInTheDocument(); expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: /Edit profile/ }));
  expect(await screen.findByRole('textbox', { name: 'What course are you studying?' })).toHaveValue('Synthetic course');
});

test('failed inline save retains edits; retry saves and refreshes the summary', async () => {
  render(<ProfileDashboard />);
  fireEvent.click(screen.getByRole('button', { name: /Edit profile/ }));
  const course = await screen.findByRole('textbox', { name: 'What course are you studying?' });
  fireEvent.change(course, { target: { value: 'Updated course' } });
  fail = true; fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('That didn’t save. Your changes are still here — try again.');
  expect(course).toHaveValue('Updated course'); expect(profile.education.course).toBe('Synthetic course');
  fail = false; fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Changes saved'));
  expect(screen.getByText('Updated course')).toBeInTheDocument(); expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  expect(profile.education.course).toBe('Updated course');
});

test('confirmed previous work shows company, role and industry as previous employment', () => {
  profile.occupational_status = 'unemployed'; profile.previously_employed = true;
  profile.employment = { employer: 'Synthetic previous company', role: 'Synthetic previous role', industry: 'Synthetic industry' };
  render(<ProfileDashboard />);
  expect(screen.getByRole('heading', { name: 'Previous employment' })).toBeInTheDocument();
  expect(screen.getByText('Synthetic previous company')).toBeInTheDocument();
  expect(screen.getByText('Synthetic previous role')).toBeInTheDocument();
  expect(screen.getByText('Synthetic industry')).toBeInTheDocument();
  expect(screen.queryByText('Current employment')).not.toBeInTheDocument();
});

test('never-employed profile displays graduation and allows editing it', async () => {
  profile.occupational_status = 'unemployed'; profile.previously_employed = false;
  profile.education.graduation_year = 2024;
  render(<ProfileDashboard />);
  expect(screen.getByText('Year of graduation')).toBeInTheDocument();
  expect(screen.getByText('2024')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Edit profile/ }));
  fireEvent.change(await screen.findByRole('spinbutton', { name: 'Year of graduation' }), { target: { value: '2023' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(await screen.findByText('2023')).toBeInTheDocument();
  expect(profile.education.graduation_year).toBe(2023);
});

test('a Free account opens the upgrade dialog from its plan and sees this month’s usage', async () => {
  const heard: unknown[] = []; const listen = (event: Event) => heard.push((event as CustomEvent).detail);
  window.addEventListener('elo:premium-required', listen);
  render(<ProfileDashboard />);
  const plan = within(screen.getByRole('complementary', { name: 'Your plan' }));
  expect(plan.getByText('Free')).toBeInTheDocument();
  fireEvent.click(plan.getByRole('button', { name: /Upgrade to Premium/ }));
  fireEvent.click(screen.getByRole('button', { name: /Plan and billing/ }));
  expect(heard).toEqual([{ feature: 'plan' }, { feature: 'plan' }]);
  window.removeEventListener('elo:premium-required', listen);
  const usage = within(screen.getByRole('region', { name: 'This month' }));
  expect(await usage.findByText('1 of 1 used')).toBeInTheDocument();
  expect(usage.getByText('0 of 1 used')).toBeInTheDocument();
  expect(usage.getAllByText('Resets 1 Feb')).toHaveLength(2);
  expect(usage.getByText('0 week tokens')).toBeInTheDocument();
  expect(usage.getByRole('button', { name: '+ Buy a week' })).toBeEnabled();
  expect(screen.getByRole('link', { name: /Change password/ })).toHaveAttribute('href', '/forgot-password');
  expect(screen.queryByText('Planning preferences')).not.toBeInTheDocument();
});

test('usage shows the next free week token date and keeps other counts when one service fails', async () => {
  weekAllowance = { week_tokens: 1, premium_acc_access: null, next_token_at: resetsAt, needs_token: false }; cvFails = true;
  render(<ProfileDashboard />);
  const usage = within(screen.getByRole('region', { name: 'This month' }));
  expect(await usage.findByText('1 week token')).toBeInTheDocument();
  expect(usage.getByText('Next free week token on 1 Feb')).toBeInTheDocument();
  expect(usage.getByText('Not available right now')).toBeInTheDocument();
  expect(usage.getByText('1 of 1 used')).toBeInTheDocument();
});

test('usage shows the token balance and the last day of full task details', async () => {
  weekAllowance = { week_tokens: 2, premium_acc_access: '2030-02-01', next_token_at: resetsAt, needs_token: false };
  render(<ProfileDashboard />);
  const usage = within(screen.getByRole('region', { name: 'This month' }));
  expect(await usage.findByText('2 week tokens')).toBeInTheDocument();
  expect(usage.getByText('Full task details through Thu, 31 Jan 2030')).toBeInTheDocument();
});

test('a checkout return checks billing before Roadmap, keeps the last balance on failure and can be refreshed', async () => {
  let tokens = 0;
  let offline = false;
  const calls: string[] = [];
  const baseline = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith('/billing')) {
      calls.push('billing');
      if (offline) throw Error('Synthetic outage');
      return Response.json({ enabled: true, account_type: 'free', can_manage: false, subscription_state: 'none', week_tokens: tokens, premium_acc_access: null, subscription: null, week_price: null });
    }
    if (url.endsWith('/learning')) {
      calls.push('roadmap');
      if (offline) throw Error('Synthetic outage');
      weekAllowance = { ...weekAllowance, week_tokens: tokens };
    }
    return baseline(input, init);
  });
  render(<ProfileDashboard checkoutReturn />);
  expect(screen.getByRole('link', { name: 'Back to Roadmap' })).toHaveAttribute('href', '/roadmap');
  expect(screen.queryByText(/Payment received/)).toBeNull();
  await screen.findByText('Balance checked.');
  expect(calls).toEqual(['billing', 'roadmap']);
  expect(screen.getByText('0 week tokens')).toBeVisible();
  const refresh = screen.getByRole('button', { name: 'Refresh balance' });
  tokens = 1;
  fireEvent.click(refresh);
  await screen.findByText('1 week token');
  await waitFor(() => expect(refresh).toBeEnabled());
  offline = true;
  fireEvent.click(refresh);
  await screen.findByText('Couldn’t check with billing.');
  expect(screen.getByText('1 week token')).toBeVisible();
  expect(calls).toEqual(['billing', 'roadmap', 'billing', 'roadmap', 'billing', 'roadmap']);
  expect(screen.queryByText(/Payment received/)).toBeNull();
});

test('usage says when there is no roadmap yet', async () => {
  weekAllowance = null;
  render(<ProfileDashboard />);
  expect(await within(screen.getByRole('region', { name: 'This month' })).findByText('No roadmap yet')).toBeInTheDocument();
});

test('a Premium account manages billing and loads no Free usage', () => {
  accountType = 'premium';
  render(<ProfileDashboard />);
  const plan = within(screen.getByRole('complementary', { name: 'Your plan' }));
  expect(plan.getByText('Premium')).toBeInTheDocument();
  expect(plan.getByRole('link', { name: /Manage billing/ })).toHaveAttribute('href', '/profile/billing');
  expect(plan.queryByRole('button', { name: /Upgrade/ })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Plan and billing/ })).toHaveAttribute('href', '/profile/billing');
  expect(screen.queryByRole('region', { name: 'This month' })).not.toBeInTheDocument();
  expect(usageReads()).toHaveLength(0);
});

test('points to deletion in Settings and tells the user how to request a copy of their data', () => {
  render(<ProfileDashboard />);
  const link = screen.getByRole('link', { name: 'elosupportsg@gmail.com' });
  expect(link).toHaveAttribute('href', 'mailto:elosupportsg@gmail.com');
  expect(screen.getByRole('link', { name: 'Delete your account in Settings' })).toHaveAttribute('href', '/settings/account');
  expect(link.parentElement).toHaveTextContent('Delete your account in Settings. For a copy of your data, email elosupportsg@gmail.com from your account’s email address. We reply within 30 days.');
});

test('the profile header shows the saved Network photo beside the display name and falls back to the initial', async () => {
  memberPhoto = 'data:image/jpeg;base64,AAAA';
  const { container, unmount } = render(<ProfileDashboard />);
  await waitFor(() => expect(container.querySelector('.profile-hero-person img.network-avatar')).toHaveAttribute('src', memberPhoto));
  unmount();
  memberPhoto = null;
  const empty = render(<ProfileDashboard />);
  await waitFor(() => expect(empty.container.querySelector('.profile-hero-person span.network-avatar')).toHaveTextContent('SU'));
  expect(empty.container.querySelector('.profile-hero-person img')).toBeNull();
});
