import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RoadmapPlanner } from './roadmap-planner';
import { emptyPlanFields } from './plan-fields';
import type { PlanOverview, PlannerConfig, Runway, Workspace } from './types';
import { blankConfig, config, planner, review, roadmap, runway, workspace } from '../../../tests/fixtures/roadmap-workspace';

const api = vi.hoisted(() => vi.fn());
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => ({ account: { id: 'owner' }, token: 'synthetic' }) }));
vi.mock('@/lib/api/roadmap', () => ({ roadmapApi: api, RoadmapError: class extends Error { status = 503; } }));
vi.mock('@/lib/api/assessment', async original => ({ ...await original<typeof import('@/lib/api/assessment')>(), assessmentApi: vi.fn(async path => path === '/context' ? { ready: true, model_available: true, cv_reviewed: true } : { version: 0, stale: false, ready: true, result: null, operation: null, issues: [], evaluation: { freshness: 'current', processing: 'idle', completeness: 'complete', evaluated_at: null, reasons: [] } }) }));
vi.mock('@/lib/api/workspace-summary', async original => ({ ...await original<typeof import('@/lib/api/workspace-summary')>(), loadSkills: vi.fn(async () => ({ total: 0, experiences: 0, groups: [] })) }));
vi.mock('@/features/profile/planning-preferences', async importOriginal => ({ ...await importOriginal<typeof import('@/features/profile/planning-preferences')>(), deviceTimeZone: () => 'Asia/Singapore' }));

const shortRunway = () => runway({ study: { preferred_minutes: 690, backup_extra_minutes: 120, usable_minutes: 690, shortfall_minutes: 60 } });
const overview = (): PlanOverview => ({
 target_date: '2030-01-27', summary: '', achievable_by_target: [], beyond_deadline: [], readiness: 0.72, interview_date: null, milestones: [], expectations: [], syllabus: [],
 time: { budget_minutes_per_week: 1470, budget_minutes_per_day: 210, recommended_minutes_per_day: 290, needed_minutes: 600, available_minutes: 480, blocked_minutes: 0, shortfall_minutes: 120, extra_minutes_per_week: 560, recommended_minutes_per_week: 2030, short_gap_names: [], recommendation: null },
 weeks: [{ week_start: '2030-01-07', start_date: '2030-01-07', end_date: '2030-01-13', objective: 'Start', expected_outcome: 'Done', topic: 'Start', minutes: 90, planned: true, status: 'planned', milestone_key: 'm1', milestone_name: null, gap_names: [], covers: [], locked: false, tasks_total: 0, tasks_completed: 0 }],
});
const served = (state: Workspace, nextRunway: (config: PlannerConfig) => Runway = () => runway()) => api.mockImplementation(async (path: string, _token: string, body: { config: PlannerConfig }) => {
 if (path === '/planner/runway') return nextRunway(body.config);
 if (path === '/planner/config') return { ...state, version: state.version + 1, planner: { ...state.planner, config: body.config, config_saved: true } };
 return state;
});
const calls = (path: string) => api.mock.calls.filter(call => call[0] === path);
const lastRunwayConfig = () => calls('/planner/runway').at(-1)![2].config as PlannerConfig;
const stop = async (name: string) => (await screen.findByRole('group', { name })).closest('li')!;

beforeEach(() => { api.mockReset(); window.history.replaceState({}, '', '/roadmap?view=overview'); window.localStorage.clear(); });
afterEach(cleanup);

const activeWithOverview = (plannerRunway: Runway = runway()) => {
 const plan = roadmap();
 return workspace({ planner: planner({ active: plan, active_review: review(plan), overview: overview(), runway: plannerRunway, first_week: { week_start: '2030-01-07', status: 'planned', attempts: 1, outline_id: 'o1' } }) });
};

const shortBlocks = (): PlannerConfig => config({ weekly_minutes: 290 * 7, blocks: [{ day: 0, start_time: '19:00', duration_minutes: 300, kind: 'preferred' }, { day: 1, start_time: '19:00', duration_minutes: 60, kind: 'preferred' }, { day: 2, start_time: '19:00', duration_minutes: 300, kind: 'preferred' }, { day: 3, start_time: '19:00', duration_minutes: 120, kind: 'preferred' }], blackouts: [] });
const withBlocks = (state: Workspace, planned: PlannerConfig): Workspace => ({ ...state, planner: { ...state.planner, config: planned } });

it('opens the planner on Change study time with the recommended hours a day, a notice and yellow suggestions naming the short days', async () => {
 const state = withBlocks(activeWithOverview(), shortBlocks());
 served(state);
 render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Change study time' }));
 expect(await screen.findByRole('heading', { name: 'Your runway' })).toBeVisible();
 expect(screen.getByRole('textbox', { name: 'Daily study hours' })).toHaveValue('4.83');
 await waitFor(() => expect(calls('/planner/config').at(-1)![2].config.weekly_minutes).toBe(290 * 7));
 expect(await screen.findByText('Your daily study time is now 4 hours 50 minutes. You can still generate your roadmap as is.')).toBeVisible();
 const daily = await stop('Daily study time');
 const blocks = await stop('Recurring study blocks');
 await waitFor(() => expect(daily).toHaveClass('flagged'));
 expect(blocks).toHaveClass('flagged');
 expect(within(daily).getByText('Suggestion.')).toBeVisible();
 expect(within(daily).getByText('Add study time on Tue and Thu to fit these hours.')).toBeVisible();
 expect(within(blocks).getByText('Add study times on Tue and Thu so the extra hours fit.')).toBeVisible();
 expect(within(blocks).getByText('3 hours 50 minutes short')).toBeVisible();
 expect(within(blocks).getByText('2 hours 50 minutes short')).toBeVisible();
 expect(screen.queryByText('Needs a change.')).toBeNull();
 expect((await stop('Session length'))).not.toHaveClass('flagged');
});

it('does not flag a fully blocked day, and clears the suggestions once every day has enough time', async () => {
 const state = withBlocks(activeWithOverview(), config({ weekly_minutes: 290 * 7, blocks: [{ day: 0, start_time: '19:00', duration_minutes: 300, kind: 'preferred' }, { day: 1, start_time: '19:00', duration_minutes: 60, kind: 'preferred' }], blackouts: [{ frequency: 'weekly', start_date: '2030-01-09', end_date: null, interval: 1, weekdays: [1], start_time: null, end_time: null }] }));
 served(state);
 render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Change study time' }));
 await screen.findByText(/Your daily study time is now/);
 const daily = await stop('Daily study time');
 expect(daily).not.toHaveClass('flagged');
 expect(screen.queryByText(/short$/)).toBeNull();
 fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
 expect(screen.queryByText(/Your daily study time is now/)).toBeNull();
});

it('does not flag anything or show the notice when settings open from Plan settings', async () => {
 const state = withBlocks(activeWithOverview(), shortBlocks());
 served(state);
 render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: /Plan settings/ }));
 await screen.findByRole('heading', { name: 'Your runway' });
 expect(screen.queryByText(/Your daily study time is now/)).toBeNull();
 expect(screen.queryByText('Suggestion.')).toBeNull();
});

it('adds an interview date stop after the dates and saves a chosen date', async () => {
 const state = workspace();
 served(state);
 render(<RoadmapPlanner />);
 const interview = await stop('Interview date');
 const names = screen.getAllByRole('group').map(group => group.getAttribute('aria-label'));
 expect(names.indexOf('Interview date')).toBe(names.indexOf('Finish') + 1);
 expect(within(interview).getByText(/My interview is on/)).toBeVisible();
 fireEvent.change(screen.getByLabelText('Interview date', { selector: 'input' }), { target: { value: '2030-01-20' } });
 await waitFor(() => expect(lastRunwayConfig()).toMatchObject({ interview_date: '2030-01-20', interview_date_unsure: false }));
 await waitFor(() => expect(calls('/planner/config').at(-1)![2].config.interview_date).toBe('2030-01-20'));
});

it('plans to the end of the roadmap when Not confirmed is chosen and clears the date', async () => {
 const state = workspace({ planner: planner({ config: config({ interview_date: '2030-01-20' }) }) });
 served(state, input => runway({ resolved: { today: '2030-01-09', start_date: '2030-01-09', target_date: '2030-01-27', matched_duration: null, interview_date: input.interview_date ?? '2030-01-27' } }));
 render(<RoadmapPlanner />);
 const interview = await stop('Interview date');
 fireEvent.click(within(interview).getByRole('checkbox', { name: 'Not confirmed' }));
 await waitFor(() => expect(lastRunwayConfig()).toMatchObject({ interview_date: null, interview_date_unsure: true }));
 expect(await within(interview).findByText('Interview will be assumed to be on the last week of the roadmap plan.')).toBeVisible();
 expect(within(interview).getByText('My interview date isn’t confirmed.')).toBeVisible();
 fireEvent.click(within(interview).getByRole('checkbox', { name: 'Not confirmed' }));
 await waitFor(() => expect(lastRunwayConfig().interview_date_unsure).toBe(false));
 expect(within(interview).queryByText(/Interview will be assumed/)).toBeNull();
});

it('shows an interview date outside the runway inline', async () => {
 const state = workspace({ planner: planner({ config: config({ interview_date: '2031-01-01' }), runway: runway({ can_generate: false, issues: [{ code: 'interview_outside_runway', message: 'Choose an interview date inside your roadmap.' }] }) }) });
 served(state, () => runway({ can_generate: false, issues: [{ code: 'interview_outside_runway', message: 'Choose an interview date inside your roadmap.' }] }));
 render(<RoadmapPlanner />);
 const interview = await stop('Interview date');
 expect(within(interview).getByRole('alert')).toHaveTextContent('Choose an interview date inside your roadmap.');
});

it('lists the interview date as empty only until a date or Not confirmed is chosen, and never requires it', () => {
 expect(emptyPlanFields(blankConfig(), null)).toContain('interview_date');
 expect(emptyPlanFields(config(), null)).toContain('interview_date');
 expect(emptyPlanFields(config({ interview_date: '2030-01-20' }), null)).not.toContain('interview_date');
 expect(emptyPlanFields(config({ interview_date_unsure: true }), null)).not.toContain('interview_date');
});

it('lets the roadmap be created without an interview date', async () => {
 served(workspace());
 render(<RoadmapPlanner />);
 await screen.findByRole('heading', { name: 'Your runway' });
 expect(screen.getByRole('button', { name: 'Create roadmap' })).toBeEnabled();
});

it('asks for 7 days of interview focus by default in its own stop, capped at the roadmap length', async () => {
 served(workspace());
 render(<RoadmapPlanner />);
 const focus = await stop('Interview focus');
 const names = screen.getAllByRole('group').map(group => group.getAttribute('aria-label'));
 expect(names.indexOf('Interview focus')).toBe(names.indexOf('Interview date') + 1);
 expect(within(focus).getByText('Other tasks get lighter in that window.')).toBeVisible();
 const days = within(focus).getByRole('textbox', { name: 'Interview focus days' });
 expect(days).toHaveValue('7');
 fireEvent.change(days, { target: { value: '40' } });
 expect(days).toHaveValue('19');
 expect(within(focus).getByRole('button', { name: 'Increase interview focus days' })).toBeDisabled();
 fireEvent.click(within(focus).getByRole('button', { name: 'Decrease interview focus days' }));
 await waitFor(() => expect(lastRunwayConfig().interview_focus_days).toBe(18));
 fireEvent.change(days, { target: { value: '0' } });
 expect(within(focus).getByRole('button', { name: 'Decrease interview focus days' })).toBeDisabled();
});

it('shows an interview focus longer than the roadmap inline', async () => {
 const tooLong = () => runway({ can_generate: false, issues: [{ code: 'interview_focus_too_long', message: 'Choose fewer interview focus days.' }] });
 served(workspace({ planner: planner({ config: config({ interview_focus_days: 30 }), runway: tooLong() }) }), tooLong);
 render(<RoadmapPlanner />);
 expect(within(await stop('Interview focus')).getByRole('alert')).toHaveTextContent('Choose fewer interview focus days.');
});

it('disables sessions longer than the daily hours and snaps the session down when the hours drop', async () => {
 served(workspace({ planner: planner({ config: config({ weekly_minutes: 120 * 7, preferred_session_minutes: 90 }) }) }));
 render(<RoadmapPlanner />);
 const sessions = await screen.findByRole('radiogroup', { name: 'Preferred session in minutes' });
 const hint = 'Sessions can’t be longer than your daily hours.';
 expect(screen.queryByText(hint)).toBeNull();
 const daily = screen.getByRole('textbox', { name: 'Daily study hours' });
 fireEvent.change(daily, { target: { value: '1.25' } });
 await waitFor(() => expect(lastRunwayConfig().preferred_session_minutes).toBe(60));
 expect(within(sessions).getByRole('radio', { name: '90' })).toBeDisabled();
 expect(within(sessions).getByRole('radio', { name: '60' })).toBeEnabled();
 expect(screen.getByText(hint)).toBeVisible();
 fireEvent.click(within(sessions).getByRole('radio', { name: 'Custom' }));
 const custom = within(sessions).getByRole('spinbutton', { name: 'Custom session minutes' });
 expect(custom).toHaveAttribute('max', '75');
 fireEvent.change(custom, { target: { value: '200' } });
 expect(custom).toHaveValue(75);
 fireEvent.change(daily, { target: { value: '0.35' } });
 await waitFor(() => expect(lastRunwayConfig().preferred_session_minutes).toBe(21));
});

it('restores the chosen session once typed hours make room again', async () => {
 served(workspace({ planner: planner({ config: config({ weekly_minutes: 120 * 7, preferred_session_minutes: 90 }) }) }));
 render(<RoadmapPlanner />);
 const daily = await screen.findByRole('textbox', { name: 'Daily study hours' });
 fireEvent.change(daily, { target: { value: '1' } });
 await waitFor(() => expect(lastRunwayConfig().preferred_session_minutes).toBe(60));
 fireEvent.change(daily, { target: { value: '12' } });
 await waitFor(() => expect(lastRunwayConfig().preferred_session_minutes).toBe(90));
});

it.each([[1260, 'up to 3 hours a day'], [630, 'up to 1h 30m a day'], [315, 'up to 45m a day']])('states the daily limit for %i weekly minutes in the study blocks hint', async (weekly_minutes, limit) => {
 served(workspace({ planner: planner({ config: config({ weekly_minutes }) }) }));
 render(<RoadmapPlanner />);
 expect(within(await stop('Recurring study blocks')).getByText(new RegExp(`Pip only schedules sessions inside these times, ${limit}, and still skips anything busy in your synced calendars\\. It doesn’t need to fill them all\\. If your plan needs more, the Overview suggests more study time\\.`))).toBeVisible();
});
