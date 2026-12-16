import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RoadmapPlanner } from './roadmap-planner';
import type { PlannedRoadmap, Workspace, PlannerConfig } from './types';
import { blankPlanner, blockedRunway, config, planner, review, roadmap, runway, workspace } from '../../../tests/fixtures/roadmap-workspace';
import { PREMIUM_REQUIRED_EVENT } from '@/lib/api/premium';

vi.mock('next/navigation', async original => {
 const { useSyncExternalStore } = await import('react');
 const subscribe = (notify: () => void) => { window.addEventListener('popstate', notify); return () => window.removeEventListener('popstate', notify); };
 return { ...await original<typeof import('next/navigation')>(), useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)) };
});
const session = vi.hoisted(() => ({ account: { id: 'owner-one' }, token: 'synthetic-token' }));
const api = vi.hoisted(() => vi.fn());
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => session }));
vi.mock('@/lib/api/roadmap', () => ({ roadmapApi: api, RoadmapError: class extends Error { status = 503; } }));
const evaluationApi = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/assessment', async original => ({ ...await original<typeof import('@/lib/api/assessment')>(), assessmentApi: evaluationApi }));
const evaluationStatus = { freshness: 'current', processing: 'idle', completeness: 'complete', evaluated_at: '2030-01-09T00:00:00Z', reasons: [] } as const;
beforeEach(() => evaluationApi.mockImplementation(async path => path === '/context' ? { ready: true, model_available: true, cv_reviewed: true, input_hash: 'hash1' } : { version: 0, stale: false, ready: true, result: null, operation: null, issues: [], evaluation: evaluationStatus }));
const device = vi.hoisted(() => ({ zone: 'Asia/Singapore' }));
vi.mock('@/features/profile/planning-preferences', async importOriginal => ({ ...await importOriginal<typeof import('@/features/profile/planning-preferences')>(), deviceTimeZone: () => device.zone }));
beforeEach(() => { device.zone = 'Asia/Singapore'; });

function serve(state: Workspace, handlers: Record<string, (body: never) => unknown> = {}) {
 api.mockImplementation((path: string, _token: string, body: never) => {
  const route = path.split('?')[0];
  if (handlers[route]) return Promise.resolve(handlers[route](body));
  if (route === '/planner/runway') return Promise.resolve(runway());
  if (route === '/planner/config') return Promise.resolve({ ...state, version: state.version + 1, planner: { ...state.planner, config: (body as { config: PlannerConfig }).config, config_saved: true } });
  return Promise.resolve(state);
 });
}
const openMilestones = async () => { fireEvent.click(await screen.findByRole('button', { name: 'Month' })); fireEvent.click(screen.getByRole('button', { name: 'Open milestones' })); };
const calls = (path: string) => api.mock.calls.filter(call => call[0] === path);
const withActive = (plan: PlannedRoadmap = roadmap(), overrides = {}) => workspace({ planner: planner({ active: plan, active_review: review(plan), ...overrides }) });
const openHelper = async () => { await screen.findByRole('heading', { name: 'Roadmap' }); const settings = screen.queryByRole('button', { name: /Plan settings/ }); if (settings) fireEvent.click(settings); act(() => { window.history.pushState({}, '', '/roadmap?chat=1'); window.dispatchEvent(new PopStateEvent('popstate')); }); };
beforeEach(() => { api.mockReset(); window.history.replaceState({}, '', '/roadmap'); session.account = { id: 'owner-one' }; });
const asPremium = () => { session.account = { id: 'owner-one', account_type: 'premium' } as typeof session.account; };
afterEach(() => vi.useRealTimers());

it('asks for the device time zone so unsaved settings use local dates', async () => {
 serve(workspace()); render(<RoadmapPlanner />); await screen.findByRole('heading', { name: 'Your runway' });
 expect(api.mock.calls[0][0]).toMatch(/^\/workspace\?time_zone=/);
});

it('shows the career goal and active CV as tiles before any generation', async () => {
 serve(workspace({ planner: planner({ inputs: { ...planner().inputs, goal: { role: 'Backend developer', company: 'Synthetic Labs', target_type: 'specific_job' } } }) })); render(<RoadmapPlanner />);
 const inputs = await screen.findByRole('region', { name: 'Roadmap inputs' });
 expect(within(inputs).getByRole('heading', { name: 'Career goal' })).toBeVisible();
 expect(within(inputs).getByText('Backend developer')).toBeVisible();
 expect(within(inputs).getByText('Synthetic Labs')).toBeVisible();
 expect(within(inputs).getByRole('link', { name: 'Change career goal' })).toHaveAttribute('href', '/career');
 expect(within(inputs).getByRole('heading', { name: 'Active CV' })).toBeVisible();
 expect(within(inputs).getByText('synthetic.docx')).toBeVisible();
 expect(await within(inputs).findByText('Reviewed')).toBeVisible();
 expect(within(inputs).getByText('Used for this roadmap’s skill analysis')).toBeVisible();
 expect(within(inputs).getByRole('link', { name: 'Change active CV' })).toHaveAttribute('href', '/cv');
 expect(calls('/planner/outlines/generate')).toHaveLength(0);
 expect(calls('/planner/months/generate')).toHaveLength(0);
 expect(calls('/planner/roll-forward')).toHaveLength(0);
});

it('shows empty tiles and no review pill when the goal, CV and review state are unknown', async () => {
 evaluationApi.mockImplementation(async path => path === '/context' ? { ready: true, model_available: true, cv_reviewed: null } : { version: 0, stale: false, ready: true, result: null, operation: null, issues: [], evaluation: evaluationStatus });
 serve(workspace({ planner: planner({ inputs: { goal: null, cv: null, skills: [], experience: [], skill_groups: {} } }) })); render(<RoadmapPlanner />);
 const inputs = await screen.findByRole('region', { name: 'Roadmap inputs' });
 expect(within(inputs).getByText('No career goal yet')).toBeVisible();
 expect(within(inputs).getByText('No CV selected')).toBeVisible();
 await waitFor(() => expect(evaluationApi).toHaveBeenCalled());
 expect(within(inputs).queryByText('Reviewed')).toBeNull();
 expect(within(inputs).queryByText('Not reviewed')).toBeNull();
 expect(screen.queryByRole('region', { name: 'CV review' })).toBeNull();
});

it('warns only when the active CV has not completed review', async () => {
 evaluationApi.mockImplementation(async path => path === '/context' ? { ready: true, model_available: true, cv_reviewed: false, cv: { name: 'Synthetic CV.pdf' } } : { version: 0, stale: false, ready: true, result: null, operation: null, issues: [], evaluation: evaluationStatus });
 serve(workspace()); const first = render(<RoadmapPlanner />);
 const banner = await screen.findByRole('region', { name: 'CV review' });
 expect(banner).toHaveTextContent('Synthetic CV.pdf hasn’t completed review. Complete review for a more accurate analysis.');
 expect(within(banner).getByText('Synthetic CV.pdf').tagName).toBe('STRONG');
 expect(within(banner).getByRole('link', { name: 'Complete review' })).toHaveAttribute('href', '/cv');
 expect(within(screen.getByRole('region', { name: 'Roadmap inputs' })).getByText('Not reviewed')).toBeVisible();
 first.unmount();
 evaluationApi.mockImplementation(async path => path === '/context' ? { ready: true, model_available: true, cv_reviewed: false } : { version: 0, stale: false, ready: true, result: null, operation: null, issues: [], evaluation: evaluationStatus });
 const second = render(<RoadmapPlanner />);
 expect(await screen.findByRole('region', { name: 'CV review' })).toHaveTextContent('Your active CV hasn’t completed review.');
 second.unmount();
 evaluationApi.mockImplementation(async path => path === '/context' ? { ready: true, model_available: true, cv_reviewed: true } : { version: 0, stale: false, ready: true, result: null, operation: null, issues: [], evaluation: evaluationStatus });
 render(<RoadmapPlanner />);
 expect(await within(await screen.findByRole('region', { name: 'Roadmap inputs' })).findByText('Reviewed')).toBeVisible();
 expect(screen.queryByRole('region', { name: 'CV review' })).toBeNull();
 expect(screen.queryByRole('region', { name: 'Skill evaluation status' })).toBeNull();
});

const generationTasks = [{ id: 'check', label: 'Check your evaluation', status: 'done' }, { id: 'outline', label: 'Plan each week at a high level', status: 'running' }] as const;
const running = { id: 'g', kind: 'outline_generate', status: 'running', stage: 'writing' } as const;
const failedOutline = { id: 'g', kind: 'outline_generate', status: 'failed', stage: 'writing', error: { code: 'model_provider', detail: 'Provider unavailable.' } } as const;
const retryOutline = { expected_version: 0, mutation_id: 'saved-outline-request', allow_partial_assessment: true };

it('shows only the heading and the processing view while the roadmap is generating', async () => {
 const state = withActive(roadmap(), { outdated: 'goal', week_planning: { action: 'plan_next', week_start: '2030-01-14', available: true, plan_day: '2030-01-13', week_done: false, unfinished_count: 0 }, signals: [{ kind: 'settings', message: 'Your study settings changed.' }] });
 serve({ ...state, operation: running, tasks: [...generationTasks] }); render(<RoadmapPlanner />);
 expect(await screen.findByRole('heading', { name: 'What Pip is using' })).toBeVisible();
 const processing = screen.getByRole('region', { name: 'Generating your roadmap' });
 expect(within(processing).getByText('Estimated time about 11 min')).toBeVisible();
 expect(screen.getByRole('heading', { name: 'Roadmap', level: 1 })).toBeVisible();
 expect(screen.queryByRole('region', { name: 'Roadmap inputs' })).toBeNull();
 expect(screen.queryByRole('heading', { name: 'Your plan' })).toBeNull();
 expect(screen.queryByRole('heading', { name: 'Your runway' })).toBeNull();
 expect(screen.queryByRole('navigation', { name: 'Roadmap views' })).toBeNull();
 expect(screen.queryByRole('region', { name: 'Weekly planning' })).toBeNull();
 expect(screen.queryByRole('region', { name: 'Roadmap out of date' })).toBeNull();
 expect(screen.queryByRole('region', { name: 'Skill evaluation status' })).toBeNull();
 expect(screen.queryByText(/Skill evaluation:/)).toBeNull();
 expect(screen.queryByRole('region', { name: 'CV review' })).toBeNull();
 expect(screen.queryByRole('button', { name: /Plan settings/ })).toBeNull();
});

it('leaves the processing view after a failed generation and explains it without a retry', async () => {
 const tasks = [{ id: 'check', label: 'Check your evaluation', status: 'done' }, { id: 'outline', label: 'Plan each week at a high level', status: 'failed' }] as const;
 const state = withActive(roadmap(), { outdated: 'goal', retry_outline: retryOutline });
 serve({ ...state, operation: failedOutline, tasks: [...tasks] }, { '/planner/outlines/generate': () => ({ version: 1, operation: null }) });
 render(<RoadmapPlanner />);
 expect((await screen.findByText('Pip is unavailable right now. Try again in a moment.')).closest('.roadmap-notice')).not.toBeNull();
 expect(screen.queryByRole('region', { name: 'Generating your roadmap' })).toBeNull();
 expect(screen.queryByRole('button', { name: /retry/i })).toBeNull();
 expect(calls('/planner/outlines/generate')).toHaveLength(0);
});

it('keeps the page heading to its title when there is no plan yet', async () => {
 serve(workspace()); render(<RoadmapPlanner />);
 await screen.findByRole('heading', { name: 'Your runway' });
 expect(screen.getByRole('heading', { name: 'Roadmap', level: 1 }).closest('header')!.querySelector('p')).toBeNull();
 expect(screen.queryByRole('button', { name: 'Chat with Pip' })).toBeNull();
 expect(screen.getByText('Tap any highlighted part to change it.')).toBeVisible();
});

it('converts daily study hours to the weekly budget and back', async () => {
 serve(workspace()); render(<RoadmapPlanner />);
 const hoursInput = await screen.findByRole('textbox', { name: 'Daily study hours' });
 expect(hoursInput).toHaveValue('0.71');
 expect(hoursInput).toHaveAttribute('inputmode', 'decimal');
 fireEvent.change(hoursInput, { target: { value: '1.5' } });
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.weekly_minutes).toBe(630));
 expect(hoursInput).toHaveValue('1.5');
 fireEvent.click(screen.getByRole('button', { name: 'Increase daily hours' }));
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.weekly_minutes).toBe(840));
 expect(hoursInput).toHaveValue('2');
 fireEvent.click(screen.getByRole('button', { name: 'Decrease daily hours' }));
 fireEvent.click(screen.getByRole('button', { name: 'Decrease daily hours' }));
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.weekly_minutes).toBe(420));
 fireEvent.change(hoursInput, { target: { value: '' } });
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.weekly_minutes).toBeNull());
 expect(await screen.findByRole('button', { name: 'Use saved 0.86 hours a day' })).toBeVisible();
 expect(screen.getByRole('button', { name: 'Decrease daily hours' })).toBeDisabled();
});

it('steps from a weekly budget that is not on the half-hour grid', async () => {
 serve(workspace()); render(<RoadmapPlanner />);
 await screen.findByRole('textbox', { name: 'Daily study hours' });
 fireEvent.click(screen.getByRole('button', { name: 'Decrease daily hours' }));
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.weekly_minutes).toBe(210));
});

it('chooses session and break lengths from presets or a custom value', async () => {
 serve(workspace({ planner: planner({ config: config({ weekly_minutes: 480 * 7 }) }) })); render(<RoadmapPlanner />);
 const session = await screen.findByRole('radiogroup', { name: 'Preferred session in minutes' });
 expect(within(session).getAllByRole('radio').map(radio => radio.closest('label')!.textContent)).toEqual(['30', '45', '60', '90', '120', 'Custom']);
 expect(within(session).getByRole('radio', { name: '60' })).toBeChecked();
 fireEvent.click(within(session).getByRole('radio', { name: '90' }));
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.preferred_session_minutes).toBe(90));
 expect(screen.queryByRole('spinbutton', { name: 'Custom session minutes' })).toBeNull();
 fireEvent.click(within(session).getByRole('radio', { name: 'Custom' }));
 const customSession = within(session).getByRole('spinbutton', { name: 'Custom session minutes' });
 expect(customSession).toHaveAttribute('min', '15'); expect(customSession).toHaveAttribute('max', '480'); expect(customSession).toHaveAttribute('step', '5');
 fireEvent.change(customSession, { target: { value: '75' } });
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.preferred_session_minutes).toBe(75));
 expect(within(session).getByRole('radio', { name: 'Custom' })).toBeChecked();
 const breaks = screen.getByRole('radiogroup', { name: 'Break minutes each hour' });
 expect(within(breaks).getAllByRole('radio').map(radio => radio.closest('label')!.textContent)).toEqual(['0', '5', '10', '15', 'Custom']);
 expect(within(breaks).getByRole('radio', { name: '10' })).toBeChecked();
 expect(screen.getByText('Breaks don’t count towards study hours.')).toBeVisible();
 fireEvent.click(within(breaks).getByRole('radio', { name: '0' }));
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.break_minutes_per_hour).toBe(0));
 fireEvent.click(within(breaks).getByRole('radio', { name: 'Custom' }));
 const customBreak = within(breaks).getByRole('spinbutton', { name: 'Custom break minutes' });
 expect(customBreak).toHaveAttribute('min', '0'); expect(customBreak).toHaveAttribute('max', '30');
 fireEvent.change(customBreak, { target: { value: '20' } });
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.break_minutes_per_hour).toBe(20));
});

it('clamps negative custom lengths to zero', async () => {
 serve(workspace()); render(<RoadmapPlanner />);
 const breaks = await screen.findByRole('radiogroup', { name: 'Break minutes each hour' });
 fireEvent.click(within(breaks).getByRole('radio', { name: 'Custom' }));
 const customBreak = within(breaks).getByRole('spinbutton', { name: 'Custom break minutes' });
 fireEvent.change(customBreak, { target: { value: '-5' } });
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.break_minutes_per_hour).toBe(0));
 expect(customBreak).toHaveValue(0);
 expect(fireEvent.keyDown(customBreak, { key: '-' })).toBe(false);
 const session = screen.getByRole('radiogroup', { name: 'Preferred session in minutes' });
 fireEvent.click(within(session).getByRole('radio', { name: 'Custom' }));
 const customSession = within(session).getByRole('spinbutton', { name: 'Custom session minutes' });
 fireEvent.change(customSession, { target: { value: '-30' } });
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.preferred_session_minutes).toBe(0));
 expect(customSession).toHaveValue(0);
});

it('opens a saved length that is not a preset as Custom', async () => {
 serve(workspace({ planner: planner({ config: config({ preferred_session_minutes: 50, break_minutes_per_hour: 7 }) }) })); render(<RoadmapPlanner />);
 const session = await screen.findByRole('radiogroup', { name: 'Preferred session in minutes' });
 expect(within(session).getByRole('radio', { name: 'Custom' })).toBeChecked();
 expect(within(session).getByRole('spinbutton', { name: 'Custom session minutes' })).toHaveValue(50);
 const breaks = screen.getByRole('radiogroup', { name: 'Break minutes each hour' });
 expect(within(breaks).getByRole('radio', { name: 'Custom' })).toBeChecked();
 expect(within(breaks).getByRole('spinbutton', { name: 'Custom break minutes' })).toHaveValue(7);
});

it('highlights the last day of the week for planning until a day is chosen', async () => {
 asPremium();
 serve(workspace({ planner: planner({ config: config({ plan_day: null, week_start_day: 2 }) }) })); render(<RoadmapPlanner />);
 const daysGroup = await screen.findByRole('group', { name: 'Planning day' });
 expect(within(daysGroup).getAllByRole('button').map(day => day.textContent)).toEqual(['M', 'T', 'W', 'T', 'F', 'S', 'S']);
 expect(within(daysGroup).getByRole('button', { name: 'Tuesday' })).toHaveAttribute('aria-pressed', 'true');
 expect(within(daysGroup).getAllByRole('button', { pressed: true })).toHaveLength(1);
 expect(screen.getByText(/Pip plans automatically on this day if you haven’t already. You can plan next week at any time\./)).toBeVisible();
 await new Promise(resolve => setTimeout(resolve, 350));
 expect(calls('/planner/runway')).toHaveLength(0);
 fireEvent.click(within(daysGroup).getByRole('button', { name: 'Friday' }));
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.plan_day).toBe(4));
 expect(within(daysGroup).getByRole('button', { name: 'Friday' })).toHaveAttribute('aria-pressed', 'true');
 expect(within(daysGroup).getByRole('button', { name: 'Tuesday' })).toHaveAttribute('aria-pressed', 'false');
});

it('shows custom week boundaries as a Premium feature to Free accounts and opens Premium when it is clicked', async () => {
 serve(workspace({ planner: planner({ config: config({ plan_day: null, week_start_day: 2 }) }) })); render(<RoadmapPlanner />);
 const stop = await screen.findByRole('group', { name: 'Next week planning' });
 expect(within(stop).queryByRole('group', { name: 'Planning day' })).toBeNull();
 expect(within(stop).getByText(/Free weeks last seven days. You can plan next week at any time. Premium lets you choose when each week ends\./)).toBeVisible();
 const opened = vi.fn();
 window.addEventListener(PREMIUM_REQUIRED_EVENT, opened);
 try { fireEvent.click(within(stop).getByRole('button', { name: 'Choose when your study week ends with Premium' })); }
 finally { window.removeEventListener(PREMIUM_REQUIRED_EVENT, opened); }
 expect(opened).toHaveBeenCalledTimes(1);
 expect((opened.mock.calls[0][0] as CustomEvent).detail).toEqual({ feature: 'plan' });
 await new Promise(resolve => setTimeout(resolve, 350));
 expect(calls('/planner/runway')).toHaveLength(0);
});

it('never sends the retired extra-time fields, even from an older saved config', async () => {
 const retired = Object.fromEntries([['allow_', '', true], ['', '_start', '09:00'], ['', '_end', '23:00']].map(([before, after, value]) => [`${before}overflow${after}`, value]));
 serve(workspace({ planner: planner({ config: { ...config(), ...retired } }) })); render(<RoadmapPlanner />);
 expect(screen.queryByRole('checkbox', { name: /extra time/ })).toBeNull();
 expect(await screen.findByText(/Pip only schedules sessions inside these times, up to 43m a day, and still skips anything busy in your synced calendars\. It doesn’t need to fill them all\. If your plan needs more, the Overview suggests more study time\./)).toBeVisible();
 fireEvent.click(within(await screen.findByRole('radiogroup', { name: 'Preferred session in minutes' })).getByRole('radio', { name: '45' }));
 await waitFor(() => expect(calls('/planner/config')).toHaveLength(1), { timeout: 3000 });
 for (const [, , body] of [...calls('/planner/runway'), ...calls('/planner/config')]) expect(Object.keys(body.config).filter(key => key.includes('overflow'))).toEqual([]);
});

it('uses the device time zone automatically, once', async () => {
 device.zone = 'Europe/London';
 serve(workspace({ planner: planner({ config: config({ time_zone: 'Asia/Tokyo' }) }) })); render(<RoadmapPlanner />);
 await waitFor(() => expect(calls('/planner/config')).toHaveLength(1), { timeout: 3000 });
 expect(calls('/planner/config')[0][2].config.time_zone).toBe('Europe/London');
 expect(screen.queryByText(/Your device uses/)).toBeNull();
 expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
 await new Promise(resolve => setTimeout(resolve, 800));
 expect(calls('/planner/config')).toHaveLength(1);
});

it('leaves a matching device time zone unchanged', async () => {
 serve(workspace()); render(<RoadmapPlanner />);
 await screen.findByRole('heading', { name: 'Your runway' });
 await new Promise(resolve => setTimeout(resolve, 350));
 expect(calls('/planner/runway')).toHaveLength(0);
});

it('shows each study block with its start and end, and the end time sets its length', async () => {
 serve(workspace()); render(<RoadmapPlanner />);
 const chip = await screen.findByRole('button', { name: /Edit Monday block: 19:00–21:00/ });
 expect(within(chip).getByText('19:00–21:00')).toBeVisible();
 fireEvent.click(chip);
 fireEvent.change(screen.getByLabelText('Block 1 end time'), { target: { value: '22:30' } });
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.blocks[0].duration_minutes).toBe(210));
 expect(await screen.findByRole('button', { name: /Edit Monday block: 19:00–22:30/ })).toBeVisible();
 fireEvent.change(screen.getByLabelText('Block 1 end time'), { target: { value: '19:05' } });
 expect(screen.getByText('Use 15 minutes to 8 hours')).toBeVisible();
 expect(screen.getByLabelText('Block 1 minutes')).toHaveValue(210);
 const duration = screen.getByRole('radiogroup', { name: 'Block 1 duration' });
 fireEvent.click(within(duration).getByRole('radio', { name: '60' }));
 expect(screen.getByLabelText('Block 1 end time')).toHaveValue('20:00');
 fireEvent.click(within(duration).getByRole('radio', { name: 'Custom' }));
 fireEvent.change(screen.getByLabelText('Block 1 minutes'), { target: { value: '9' } });
 expect(screen.getByLabelText('Block 1 end time')).toHaveValue('20:00');
 fireEvent.change(screen.getByLabelText('Block 1 minutes'), { target: { value: '95' } });
 expect(screen.getByLabelText('Block 1 end time')).toHaveValue('20:35');
});

it('deletes the selected, focused study block and undoes it after autosave', async () => {
 serve(workspace()); render(<RoadmapPlanner />);
 const monday = await screen.findByRole('button', { name: /Edit Monday block/ });
 const wednesday = screen.getByRole('button', { name: /Edit Wednesday block/ });
 fireEvent.click(monday);
 expect(monday).toHaveFocus();
 const start = screen.getByLabelText('Block 1 start time');
 start.focus();
 fireEvent.keyDown(start, { key: 'Backspace' });
 expect(monday).toBeVisible();
 wednesday.focus();
 fireEvent.keyDown(wednesday, { key: 'Delete' });
 expect(wednesday).toBeVisible();
 monday.focus();
 fireEvent.keyDown(monday, { key: 'Backspace' });
 expect(monday).not.toBeInTheDocument();
 expect(screen.getByText('Study block removed')).toHaveAttribute('role', 'status');
 await waitFor(() => expect(calls('/planner/config').at(-1)?.[2].config.blocks.map((block: PlannerConfig['blocks'][number]) => block.day)).toEqual([2, 6]));
 fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
 expect(screen.getByRole('button', { name: /Edit Monday block/ })).toBeVisible();
 await waitFor(() => expect(calls('/planner/config').at(-1)?.[2].config.blocks).toEqual(config().blocks));
});

it('deletes a focused blocked-out rule and dismisses Undo after three seconds', async () => {
 serve(workspace()); render(<RoadmapPlanner />);
 const chip = await screen.findByRole('button', { name: /Edit blocked time: Sat, 12 Jan 2030/ });
 vi.useFakeTimers();
 try {
  fireEvent.click(chip);
  fireEvent.keyDown(chip, { key: 'Delete' });
  expect(chip).not.toBeInTheDocument();
  expect(screen.getByText('Blocked-out time removed')).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(2999));
  expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
 } finally {
  vi.useRealTimers();
 }
});

it('saves planner changes without being asked, keeping edits made during the save', async () => {
 const state = workspace({ planner: planner({ config: config({ weekly_minutes: 480 * 7 }) }) });
 let finish: (value: unknown) => void = () => {};
 serve(state, { '/planner/config': () => new Promise(resolve => { finish = resolve; }) });
 render(<RoadmapPlanner />);
 const session = await screen.findByRole('radiogroup', { name: 'Preferred session in minutes' });
 fireEvent.click(within(session).getByRole('radio', { name: '45' }));
 await waitFor(() => expect(calls('/planner/config')).toHaveLength(1), { timeout: 3000 });
 expect(calls('/planner/config')[0][2].config.preferred_session_minutes).toBe(45);
 expect(within(session).getByRole('radio', { name: '90' })).toBeEnabled();
 fireEvent.click(within(session).getByRole('radio', { name: '90' }));
 finish({ ...state, version: state.version + 1, planner: { ...state.planner, config: calls('/planner/config')[0][2].config } });
 await waitFor(() => expect(calls('/planner/config')).toHaveLength(2), { timeout: 3000 });
 expect(within(session).getByRole('radio', { name: '90' })).toBeChecked();
 expect(calls('/planner/config')[1][2].config.preferred_session_minutes).toBe(90);
 expect(calls('/planner/config')[1][2].expected_version).toBe(state.version + 1);
 finish({ ...state, version: state.version + 2, planner: { ...state.planner, config: calls('/planner/config')[1][2].config } });
 expect(await screen.findByText('All changes saved')).toBeVisible();
});

it('offers Save settings when saving automatically fails, and keeps the change', async () => {
 serve(workspace({ planner: planner({ config: config({ weekly_minutes: 480 * 7 }) }) }), { '/planner/config': () => Promise.reject(new Error('Synthetic failure')) });
 render(<RoadmapPlanner />);
 const session = await screen.findByRole('radiogroup', { name: 'Preferred session in minutes' });
 fireEvent.click(within(session).getByRole('radio', { name: '45' }));
 expect(await screen.findByRole('button', { name: 'Save settings' }, { timeout: 3000 })).toBeVisible();
 expect(within(session).getByRole('radio', { name: '45' })).toBeChecked();
});

it('sends unsaved changes as the page closes', async () => {
 serve(workspace({ planner: planner({ config: config({ weekly_minutes: 480 * 7 }) }) })); render(<RoadmapPlanner />);
 fireEvent.click(within(await screen.findByRole('radiogroup', { name: 'Preferred session in minutes' })).getByRole('radio', { name: '45' }));
 fireEvent(window, new Event('pagehide'));
 const sent = calls('/planner/config').at(-1)!;
 expect(sent[2].config.preferred_session_minutes).toBe(45);
 expect(sent[4]).toEqual({ keepalive: true });
});

it('explains why generation is disabled when dates or study time are missing', async () => {
 serve(workspace({ planner: blankPlanner() })); render(<RoadmapPlanner />);
 const heading = await screen.findByRole('heading', { name: 'Finish your plan to generate' });
 expect(screen.getByRole('button', { name: 'Create roadmap' })).toBeDisabled();
 expect(within(heading.parentElement!).getAllByRole('listitem').map(item => item.textContent)).toEqual(['Choose a target date.', 'Set how many hours you can study a day.', 'Add at least one study block.', 'Choose what you’d like to focus on.']);
 for (const duplicate of ['Choose a target date or a duration.', 'Set a weekly study budget above zero.', 'Add at least one recurring study block.']) expect(screen.queryByText(duplicate)).toBeNull();
});

it('hides the blockers box and enables generation once every required stop is filled', async () => {
 serve(workspace()); render(<RoadmapPlanner />);
 await screen.findByRole('heading', { name: 'Your runway' });
 expect(screen.queryByRole('heading', { name: 'Finish your plan to generate' })).toBeNull();
 expect(screen.getByRole('button', { name: 'Create roadmap' })).toBeEnabled();
});

it('lists a missing stop and other runway problems in road order', async () => {
 serve(workspace({ planner: planner({ config: config({ weekly_minutes: null }), runway: runway({ can_generate: false, issues: [{ code: 'no_budget', message: 'Set a weekly study budget above zero.' }, { code: 'target_before_start', message: 'Choose a target date after the start date.' }, { code: 'blackout_invalid', message: 'Blackout 1 must end after it starts.' }] }) }) })); render(<RoadmapPlanner />);
 const heading = await screen.findByRole('heading', { name: 'Finish your plan to generate' });
 expect(within(heading.parentElement!).getAllByRole('listitem').map(item => item.textContent)).toEqual(['Choose a target date after the start date.', 'Set how many hours you can study a day.', 'Blackout 1 must end after it starts.']);
 expect(screen.getByRole('button', { name: 'Create roadmap' })).toBeDisabled();
});

it('hides generation and links to the missing CV or Career goal', async () => {
 const state = workspace(); state.context.ready = false; state.context.issues = [{ source: 'career', message: 'Extract and review a Career goal first.', href: '/career-goal' }];
 serve(state); render(<RoadmapPlanner />); await screen.findByRole('heading', { name: /before your road begins/ });
 expect(screen.queryByRole('button', { name: 'Create roadmap' })).toBeNull();
 expect(screen.getByRole('link', { name: 'Open Career Goal' })).toHaveAttribute('href', '/career-goal');
});

it('sets the runway from the finish date and shows its length as display-only text', async () => {
 serve(workspace(), { '/planner/runway': (body: { config: { target_date: string } }) => runway({ resolved: { today: '2030-01-09', start_date: '2030-01-09', target_date: body.config.target_date, matched_duration: null, interview_date: null }, calendar: { days: 168, weeks: 24, extra_days: 0, label: '24 weeks', partial_first_week: false } }) });
 render(<RoadmapPlanner />);
 const finish = await screen.findByRole('group', { name: 'Finish' });
 expect(within(finish).queryByRole('spinbutton')).toBeNull();
 fireEvent.change(screen.getByLabelText('Target date'), { target: { value: '2030-06-26' } });
 await waitFor(() => expect(calls('/planner/runway').at(-1)![2].config).toMatchObject({ duration: null, target_date: '2030-06-26' }));
 await waitFor(() => expect(within(finish).getByLabelText('Duration')).toHaveTextContent('24 weeks (5 months + 2 weeks)'));
});

it('shows calculated runway with the usable capacity without backup blocks', async () => {
 serve(workspace()); render(<RoadmapPlanner />);
 const runwaySection = await screen.findByRole('region', { name: 'Your runway' });
 expect(within(runwaySection).getByText('2 weeks, 5 days')).toBeVisible();
 expect(within(runwaySection).getByText('11 hours 30 minutes')).toBeVisible();
 expect(screen.queryByText(/backup blocks/i)).toBeNull();
 expect(within(runwaySection).getByText(/first week is partial/)).toBeVisible();
});

it('edits recurring blocks and saves settings before generating', async () => {
 const order: string[] = []; const state = workspace();
 const generated = { version: 2, operation: { id: 'g', status: 'pending', stage: 'preparing' } };
 serve(state, { '/planner/config': () => { order.push('config'); return { ...state, version: 1 }; }, '/planner/outlines/generate': () => { order.push('generate'); return generated; } });
 render(<RoadmapPlanner />);
 await screen.findByRole('button', { name: 'Add study block' });
 fireEvent.click(screen.getByRole('button', { name: 'Add study block' }));
 fireEvent.click(within(screen.getByRole('group', { name: 'Block 4 day' })).getByRole('button', { name: 'Tuesday' }));
 await waitFor(() => expect(calls('/planner/runway').length).toBeGreaterThan(0));
 await waitFor(() => expect(screen.getByRole('button', { name: 'Create roadmap' })).toBeEnabled());
 fireEvent.click(screen.getByRole('button', { name: 'Create roadmap' }));
 await waitFor(() => expect(order).toEqual(['config', 'generate']));
 expect(calls('/planner/config')[0][2].config.blocks.at(-1)).toEqual({ day: 1, start_time: '21:00', duration_minutes: 60 });
 expect(calls('/planner/outlines/generate')[0][2].expected_version).toBe(1);
});

function wideScreen() { vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('min-width') })); }
afterEach(() => { vi.unstubAllGlobals(); });

it('lays every planner detail along the road, without calling the model', async () => {
 serve(workspace({ planner: blankPlanner() })); render(<RoadmapPlanner />);
 await screen.findByRole('heading', { name: 'Your runway' });
 for (const stop of ['Start', 'Finish', 'Interview date', 'Daily study time', 'Session length', 'Breaks', 'Next week planning', 'Recurring study blocks', 'Learning focus']) expect(screen.getByRole('group', { name: stop })).toBeVisible();
 expect(screen.getByText(/I’ll start on/)).toBeVisible();
 expect(screen.getByLabelText('Target date')).toBeEnabled();
 expect(calls('/messages')).toHaveLength(0);
});

it('moves along the road as each required detail is filled, ending at Generate', async () => {
 const missingBudget = planner({ config: config({ weekly_minutes: null }), runway: runway({ can_generate: false, issues: [{ code: 'no_budget', message: 'Set a weekly study budget above zero.' }] }) });
 serve(workspace({ planner: blankPlanner() })); const first = render(<RoadmapPlanner />);
 const current = () => document.querySelector('.road-stop[aria-current="step"] fieldset');
 await screen.findByRole('heading', { name: 'Your runway' });
 expect(current()).toHaveAccessibleName('Finish');
 expect(document.querySelectorAll('.road-bend.travelled')).toHaveLength(1);
 first.unmount();
 serve(workspace({ planner: missingBudget })); const second = render(<RoadmapPlanner />);
 await screen.findByRole('heading', { name: 'Your runway' });
 expect(current()).toHaveAccessibleName('Daily study time');
 expect(document.querySelectorAll('.road-bend.travelled')).toHaveLength(4);
 second.unmount();
 serve(workspace()); render(<RoadmapPlanner />);
 await screen.findByRole('heading', { name: 'Your runway' });
 expect(current()).toBeNull();
 expect(document.querySelectorAll('.road-bend.travelled')).toHaveLength(10);
 const road = document.querySelector('.plan-road') as HTMLElement;
 expect(within(road).getByRole('button', { name: 'Create roadmap' }).closest('li')).toHaveClass('road-end', 'passed');
});

it('says how long a target date is when it is not a whole number of weeks', async () => {
 serve(workspace()); render(<RoadmapPlanner />);
 const finish = await screen.findByRole('group', { name: 'Finish' });
 expect(within(finish).getByLabelText('Duration')).toHaveTextContent('2 weeks, 5 days');
 expect(within(finish).queryByRole('spinbutton', { name: 'Duration length' })).toBeNull();
});

it('writes settings into the sentence and flags a start date in the past', async () => {
 serve(workspace({ planner: planner({ runway: runway({ can_generate: false, issues: [{ code: 'start_in_past', message: 'Choose a start date of today or later.' }] }) }) })); render(<RoadmapPlanner />);
 const start = await screen.findByRole('group', { name: 'Start' });
 expect(within(start).getByText('Wed, 9 Jan 2030')).toBeVisible();
 expect(start.querySelector('.token')).toHaveClass('warn');
 expect(screen.getByRole('textbox', { name: 'Daily study hours' })).toHaveValue('0.71');
 expect(screen.queryByRole('group', {name: 'Backup blocks'})).toBeNull();
 expect(within(screen.getByRole('radiogroup', { name: 'Break minutes each hour' })).getByRole('radio', { name: '10' })).toBeChecked();
});

it('offers the Career goal skills as learning focus, with select all, and adds a study block from the week', async () => {
 const base = planner({ config: config({ learning_focus: [], learning_notes: '' }) });
 serve(workspace({ planner: { ...base, inputs: { ...base.inputs, goal: { ...base.inputs.goal!, skills: [{ name: 'Python' }, { name: 'SQL' }] } } } })); render(<RoadmapPlanner />);
 expect(await screen.findByText('Choose a skill or add a note')).toBeVisible();
 expect(screen.queryByRole('button', { name: 'Choose learning focus' })).not.toBeInTheDocument();
 expect(screen.queryByRole('checkbox', { name: 'Certification' })).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
 expect(screen.getByRole('checkbox', { name: 'Python' })).toBeChecked();
 expect(screen.getByRole('checkbox', { name: 'SQL' })).toBeChecked();
 fireEvent.click(screen.getByRole('checkbox', { name: 'SQL' }));
 expect(screen.getByRole('checkbox', { name: 'Select all' })).not.toBeChecked();
 fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
 fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
 fireEvent.click(screen.getByRole('checkbox', { name: 'Python' }));
 expect(screen.getByRole('checkbox', { name: 'Python' }).closest('label')).toHaveClass('on');
 expect(screen.getByRole('checkbox', { name: 'SQL' }).closest('label')).not.toHaveClass('on');
 expect(screen.queryByText('Choose a skill or add a note')).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: 'Add study block on Tuesday' }));
 expect(within(screen.getByRole('group', { name: 'Block 4 day' })).getByRole('button', { name: 'Tuesday' })).toHaveAttribute('aria-pressed', 'true');
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.learning_topics).toEqual(['Python']));
 fireEvent.click(screen.getByRole('button', { name: 'Done' }));
 expect(screen.queryByRole('group', { name: 'Block 4 day' })).not.toBeInTheDocument();
});

it('shows learning styles chosen in chat as chips that can be removed', async () => {
 serve(workspace({ planner: planner({ config: config({ learning_focus: ['interview_practice'], learning_notes: '' }) }) })); render(<RoadmapPlanner />);
 const style = await screen.findByRole('checkbox', { name: 'Interview practice' });
 expect(style).toBeChecked();
 expect(screen.queryByRole('checkbox', { name: 'Certification' })).not.toBeInTheDocument();
 fireEvent.click(style);
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.learning_focus).toEqual([]));
});

it('docks the chat helper beside the planner on wide screens without taking focus, and respects closing it', async () => {
 wideScreen(); serve(workspace({ planner: blankPlanner() })); render(<RoadmapPlanner />);
 const helper = await screen.findByRole('region', { name: 'Chat with Pip' });
 expect(within(helper).getByRole('textbox', { name: 'Answer here' })).not.toHaveFocus();
 fireEvent.click(screen.getByRole('button', { name: 'Close chat with Pip' }));
 expect(screen.queryByRole('region', { name: 'Chat with Pip' })).not.toBeInTheDocument();
 await openHelper();
 expect(screen.getByRole('textbox', { name: 'Answer here' })).toHaveFocus();
});

it('closes the docked helper when the screen narrows, so it never covers the page, and restores it when wide', async () => {
 const listeners: (() => void)[] = []; const media = { matches: true, addEventListener: (_: string, listener: () => void) => listeners.push(listener), removeEventListener: () => {} };
 vi.stubGlobal('matchMedia', () => media); serve(workspace({ planner: blankPlanner() })); render(<RoadmapPlanner />);
 await screen.findByRole('region', { name: 'Chat with Pip' });
 media.matches = false; act(() => listeners.forEach(listener => listener()));
 expect(screen.queryByRole('region', { name: 'Chat with Pip' })).not.toBeInTheDocument();
 media.matches = true; act(() => listeners.forEach(listener => listener()));
 expect(screen.getByRole('region', { name: 'Chat with Pip' })).toBeVisible();
 media.matches = false; act(() => listeners.forEach(listener => listener()));
 await openHelper();
 expect(screen.getByRole('region', { name: 'Chat with Pip' })).toBeVisible();
 expect(screen.getByRole('textbox', { name: 'Answer here' })).toHaveFocus();
});

it('keeps the helper closed on the generated roadmap until asked for', async () => {
 wideScreen(); serve(withActive()); render(<RoadmapPlanner />);
 await screen.findByRole('navigation', { name: 'Roadmap views' });
 expect(screen.queryByRole('region', { name: 'Chat with Pip' })).not.toBeInTheDocument();
});

it('the chat helper starts on the first missing detail and lists what is still required', async () => {
 serve(workspace({ planner: blankPlanner() })); render(<RoadmapPlanner />);
 await openHelper();
 const helper = await screen.findByRole('region', { name: 'Chat with Pip' });
 expect(within(helper).getByRole('heading', { name: 'When would you like to be ready?' })).toBeVisible();
 expect(within(helper).getByText('target date or duration, daily study time, recurring study blocks, learning focus')).toBeVisible();
 expect(screen.getByRole('textbox', { name: 'Answer here' })).toHaveFocus();
 fireEvent.change(screen.getByRole('textbox', { name: 'Answer here' }), { target: { value: 'My own draft.' } });
 fireEvent.click(within(helper).getByRole('button', { name: 'I want to be ready in 8 weeks.' }));
 await waitFor(() => expect(calls('/messages')).toHaveLength(1));
 expect(calls('/messages')[0][2].message).toBe('I want to be ready in 8 weeks.');
 expect(screen.getByRole('textbox', { name: 'Answer here' })).toHaveValue('My own draft.');
});

it('the helper moves to the next question and says when the required details are done', async () => {
 const partly = blankPlanner(); partly.runway = { ...partly.runway, issues: partly.runway.issues.filter(issue => issue.code !== 'missing_target') };
 serve(workspace({ planner: partly })); const first = render(<RoadmapPlanner />);
 await openHelper(); expect(await screen.findByRole('heading', { name: 'How many hours a day can you study?' })).toBeVisible();
 first.unmount();
 serve(workspace()); render(<RoadmapPlanner />); await openHelper();
 expect(await screen.findByText(/All required details are filled in/)).toBeVisible();
});

it('closing the helper keeps the unsent answer and the planner, and Escape closes it too', async () => {
 serve(workspace()); render(<RoadmapPlanner />); await openHelper();
 fireEvent.change(await screen.findByRole('textbox', { name: 'Answer here' }), { target: { value: 'Keep this.' } });
 fireEvent.click(screen.getByRole('button', { name: 'Close chat with Pip' }));
 expect(screen.queryByRole('region', { name: 'Chat with Pip' })).not.toBeInTheDocument();
 expect(screen.getByRole('heading', { name: 'Your runway' })).toBeVisible();
 await openHelper(); expect(screen.getByRole('textbox', { name: 'Answer here' })).toHaveValue('Keep this.');
 fireEvent.keyDown(screen.getByRole('textbox', { name: 'Answer here' }), { key: 'Escape' });
 expect(screen.queryByRole('region', { name: 'Chat with Pip' })).not.toBeInTheDocument();
});

it('opens Pip as a messaging thread with Pip’s turns on the left and yours on the right', async () => {
 const state = workspace({ messages: [{ id: 'u1', role: 'user', content: 'Six hours a week.', created_at: '2030-01-01' }, { id: 'a1', role: 'assistant', content: 'Saturdays work well.', created_at: '2030-01-01' }], operation: { id: 'm', status: 'running', stage: 'chatting' } });
 serve(state); render(<RoadmapPlanner />);
 await openHelper();
 const chat = await screen.findByRole('region', { name: 'Chat with Pip' });
 expect(within(chat).getByRole('heading', { name: 'Pip' })).toBeVisible();
 expect(within(chat).getByText('Planning')).toBeVisible();
 const incoming = within(chat).getByText('Saturdays work well.').closest('article')!;
 const outgoing = within(chat).getByText('Six hours a week.').closest('article')!;
 expect(incoming).toHaveClass('adviser-message', 'assistant'); expect(incoming.querySelector('.pip-avatar')).not.toBeNull();
 expect(outgoing).toHaveClass('adviser-message', 'user'); expect(outgoing.querySelector('.pip-avatar')).toBeNull();
 const thinking = within(chat).getByRole('status', { name: 'Pip is thinking' });
 expect(thinking.querySelector('.pip-avatar')).not.toBeNull();
 fireEvent.click(within(chat).getByRole('button', { name: 'Close chat with Pip' }));
});

it('keeps the helper closed when a saved message failed, and offers the retry once opened', async () => {
 const state = workspace({ operation: { id: 'm', status: 'failed', stage: 'failed', error: { code: 'model', detail: 'The helper could not answer.' } }, retry_request: { expected_version: 0, mutation_id: 'm', message: 'Hello', allow_partial_assessment: false } });
 serve(state); render(<RoadmapPlanner />);
 await screen.findByRole('heading', { name: 'Roadmap' });
 expect(screen.queryByRole('textbox', { name: 'Ask for a change' })).toBeNull();
 expect(screen.queryByRole('button', { name: 'Retry saved message' })).toBeNull();
 await openHelper();
 expect(await screen.findByRole('button', { name: 'Retry saved message' })).toBeVisible();
});

it('adds blocked times to the week as their own blocks and sends them for the runway', async () => {
 serve(workspace({ planner: planner({ config: config({ blackouts: [] }) }) })); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Add blocked-out time' }));
 const rule = screen.getByRole('group', { name: 'Blackout 1' });
 expect(within(rule).getByText('Every week on Mon, 21:00–23:00, from Wed, 9 Jan 2030 until Sun, 27 Jan 2030')).toBeVisible();
 const week = document.querySelector('.block-week') as HTMLElement;
 const monday = within(week).getByRole('button', { name: /Edit blocked time on Monday/ });
 expect(monday).toHaveClass('blocked');
 expect(within(monday).getByText('21:00–23:00')).toBeVisible();
 expect(within(monday).getByText('Blocked')).toBeVisible();
 fireEvent.click(within(rule).getByRole('button', { name: 'Blackout 1 on Monday' }));
 fireEvent.click(within(rule).getByRole('button', { name: 'Blackout 1 on Wednesday' }));
 fireEvent.click(within(rule).getByRole('button', { name: 'Blackout 1 on Friday' }));
 expect(within(week).getByRole('button', { name: /Edit blocked time on Friday/ })).toBeVisible();
 fireEvent.change(within(rule).getByRole('spinbutton', { name: 'Blackout 1 interval' }), { target: { value: '2' } });
 fireEvent.change(within(rule).getByLabelText('Blackout 1 start time'), { target: { value: '12:00' } });
 fireEvent.change(within(rule).getByLabelText('Blackout 1 end date'), { target: { value: '2030-01-28' } });
 expect(within(rule).getByText('Every 2 weeks on Wed, Fri, 12:00–23:00, from Wed, 9 Jan 2030 until Mon, 28 Jan 2030')).toBeVisible();
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.blackouts).toEqual([{ frequency: 'weekly', start_date: '2030-01-09', end_date: '2030-01-28', interval: 2, weekdays: [2, 4], start_time: '12:00', end_time: '23:00' }]));
});

const dayCell = (name: string) => screen.getByRole('button', { name: `Select ${name}` }).parentElement?.querySelector('.block-cell') as HTMLElement;
const sentBlocks = () => calls('/planner/runway').at(-1)?.[2].config.blocks;

it('starts a new study block where the day’s last slot ends, using the session length, or at 09:00 on an empty day', async () => {
 serve(workspace({ planner: planner({ config: config({ preferred_session_minutes: 30 }) }) })); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Add study block on Monday' }));
 expect(screen.getByLabelText('Block 4 start time')).toHaveValue('21:00');
 expect(screen.getByLabelText('Block 4 end time')).toHaveValue('21:30');
 fireEvent.click(screen.getByRole('button', { name: 'Add study block on Tuesday' }));
 expect(screen.getByLabelText('Block 5 start time')).toHaveValue('09:00');
 await waitFor(() => expect(sentBlocks()?.slice(3)).toEqual([{ day: 0, start_time: '21:00', duration_minutes: 30 }, { day: 1, start_time: '09:00', duration_minutes: 30 }]));
});

it('adds study and two-hour blocked times to the selected day and marks only a chosen day', async () => {
 serve(workspace({ planner: planner({ config: config({ blackouts: [], preferred_session_minutes: 30 }) }) })); render(<RoadmapPlanner />);
 const friday = await screen.findByRole('button', { name: 'Select Friday' });
 fireEvent.click(friday);
 expect(friday).toHaveAttribute('aria-pressed', 'true');
 expect(friday.parentElement).toHaveClass('selected');
 fireEvent.click(screen.getByRole('button', { name: 'Add study block' }));
 expect(within(screen.getByRole('group', { name: 'Block 4 day' })).getByRole('button', { name: 'Friday' })).toHaveAttribute('aria-pressed', 'true');
 expect(screen.getByRole('button', { name: 'Select Friday' })).toHaveAttribute('aria-pressed', 'false');
 fireEvent.click(screen.getByRole('button', { name: 'Add blocked-out time' }));
 expect(screen.getByText('Every week on Fri, 09:30–11:30, from Wed, 9 Jan 2030 until Sun, 27 Jan 2030')).toBeVisible();
 fireEvent.click(screen.getByRole('button', { name: /Edit Wednesday block/ }));
 expect(screen.getByRole('button', { name: 'Select Wednesday' })).toHaveAttribute('aria-pressed', 'false');
 expect(screen.getByRole('button', { name: 'Select Wednesday' }).parentElement).not.toHaveClass('selected');
 fireEvent.click(screen.getByRole('button', { name: 'Add study block' }));
 await waitFor(() => expect(sentBlocks()?.at(-1)).toEqual({ day: 2, start_time: '20:30', duration_minutes: 30 }));
});

it.each([['metaKey'], ['ctrlKey']])('copies a selected slot and pastes it into the selected day with %s', async modifier => {
 serve(workspace({ planner: planner({ config: config({ blackouts: [] }) }) })); render(<RoadmapPlanner />);
 const monday = await screen.findByRole('button', { name: /Edit Monday block/ });
 fireEvent.click(monday);
 fireEvent.keyDown(monday, { key: 'c', [modifier]: true });
 const thursday = screen.getByRole('button', { name: 'Select Thursday' });
 fireEvent.click(thursday);
 fireEvent.keyDown(thursday, { key: 'v', [modifier]: true });
 expect(screen.getByRole('button', { name: 'Edit Thursday block: 09:00–11:00, 120 minutes' })).toBeVisible();
 fireEvent.keyDown(screen.getByRole('button', { name: /Edit Thursday block/ }), { key: 'v', [modifier]: true });
 expect(screen.getByRole('button', { name: 'Edit Thursday block: 11:00–13:00, 120 minutes' })).toBeVisible();
 await waitFor(() => expect(sentBlocks()?.slice(3)).toEqual([{ day: 3, start_time: '09:00', duration_minutes: 120, kind: 'preferred' }, { day: 3, start_time: '11:00', duration_minutes: 120, kind: 'preferred' }]));
});

it('copies a blocked time into another day keeping its length', async () => {
 serve(workspace({ planner: planner({ config: config({ blackouts: [{ frequency: 'weekly', start_date: '2030-01-09', end_date: null, interval: 1, weekdays: [1], start_time: '12:00', end_time: '13:30' }] }) }) })); render(<RoadmapPlanner />);
 const tuesday = await screen.findByRole('button', { name: /Edit blocked time on Tuesday/ });
 fireEvent.click(tuesday);
 fireEvent.keyDown(tuesday, { key: 'c', metaKey: true });
 fireEvent.click(screen.getByRole('button', { name: 'Select Saturday' }));
 fireEvent.keyDown(screen.getByRole('button', { name: 'Select Saturday' }), { key: 'v', metaKey: true });
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.blackouts.at(-1)).toMatchObject({ frequency: 'weekly', weekdays: [5], start_time: '09:00', end_time: '10:30' }));
});

it('ignores copy and paste while typing in a field', async () => {
 serve(workspace()); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: /Edit Monday block/ }));
 fireEvent.keyDown(screen.getByRole('button', { name: /Edit Monday block/ }), { key: 'c', metaKey: true });
 fireEvent.keyDown(screen.getByLabelText('Block 1 start time'), { key: 'v', metaKey: true });
 expect(screen.getAllByRole('button', { name: /Edit Monday block/ })).toHaveLength(1);
});

it('drags study and weekly blocked slots to another day', async () => {
 serve(workspace({ planner: planner({ config: config({ blackouts: [{ frequency: 'weekly', start_date: '2030-01-09', end_date: null, interval: 1, weekdays: [0, 3], start_time: '12:00', end_time: '14:00' }] }) }) })); render(<RoadmapPlanner />);
 fireEvent.dragStart(await screen.findByRole('button', { name: /Edit Monday block/ }));
 fireEvent.dragOver(dayCell('Tuesday'));
 fireEvent.drop(dayCell('Tuesday'));
 expect(screen.getByRole('button', { name: 'Edit Tuesday block: 19:00–21:00, 120 minutes' })).toBeVisible();
 expect(screen.queryByRole('button', { name: /Edit Monday block/ })).not.toBeInTheDocument();
 fireEvent.dragStart(screen.getByRole('button', { name: /Edit blocked time on Monday/ }));
 fireEvent.drop(dayCell('Friday'));
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.blackouts[0].weekdays).toEqual([3, 4]));
 expect(sentBlocks()?.[0]).toMatchObject({ day: 1, start_time: '19:00' });
});

it('defaults to the resolved duration end and replaces the time fields in All day mode', async () => {
 const resolved = { ...runway().resolved, target_date: '2030-01-30' };
 const state = workspace({ planner: planner({ config: config({ blackouts: [], target_date: null, duration: { unit: 'weeks', value: 3 } }), runway: runway({ resolved }) }) });
 serve(state, { '/planner/runway': () => runway({ resolved }) }); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Add blocked-out time' }));
 const rule = screen.getByRole('group', { name: 'Blackout 1' });
 expect(within(rule).getByLabelText('Blackout 1 end date')).toHaveValue('2030-01-30');
 fireEvent.change(within(rule).getByLabelText('Blackout 1 start time'), { target: { value: '15:00' } });
 fireEvent.click(within(rule).getByRole('radio', { name: 'All day' }));
 expect(within(rule).getByText('Entire day will be blocked out.')).toBeVisible();
 expect(within(rule).queryByLabelText('Blackout 1 start time')).not.toBeInTheDocument();
 expect(within(rule).queryByLabelText('Blackout 1 end time')).not.toBeInTheDocument();
 expect(rule).not.toHaveTextContent('15:00');
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.blackouts[0]).toMatchObject({ start_time: null, end_time: null, end_date: '2030-01-30' }));
 fireEvent.click(within(rule).getByRole('radio', { name: 'Set hours' }));
 expect(within(rule).getByLabelText('Blackout 1 start time')).toHaveValue('15:00');
 expect(within(rule).getByLabelText('Blackout 1 end time')).toHaveValue('23:00');
});

it('leaves the end of a new blackout open when there is no roadmap target', async () => {
 serve(workspace({ planner: planner({ config: config({ blackouts: [], target_date: null }) }) })); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Add blocked-out time' }));
 expect(screen.getByLabelText('Blackout 1 end date')).toHaveValue('');
});

it('offers daily, monthly and one-day blocked times, keeping only the fields each one uses', async () => {
 serve(workspace({ planner: planner({ config: config({ blackouts: [] }) }) })); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Add blocked-out time' }));
 const rule = screen.getByRole('group', { name: 'Blackout 1' });
 fireEvent.click(within(rule).getByRole('radio', { name: 'All day' }));
 const repeats = within(rule).getByRole('radiogroup', { name: 'Blackout 1 repeats' });
 fireEvent.click(within(repeats).getByRole('radio', { name: 'Monthly' }));
 fireEvent.change(within(rule).getByLabelText('Blackout 1 start date'), { target: { value: '2030-01-31' } });
 expect(within(rule).getByText('31st of every month or the month’s last day, all day, from Thu, 31 Jan 2030 until Sun, 27 Jan 2030')).toBeVisible();
 expect(within(rule).queryByRole('button', { name: 'Blackout 1 on Monday' })).not.toBeInTheDocument();
 fireEvent.click(within(repeats).getByRole('radio', { name: 'Daily' }));
 expect(within(rule).getByText('Every day, all day, from Thu, 31 Jan 2030 until Sun, 27 Jan 2030')).toBeVisible();
 fireEvent.change(within(rule).getByLabelText('Blackout 1 end date'), { target: { value: '2030-02-02' } });
 fireEvent.click(within(repeats).getByRole('radio', { name: 'One day only' }));
 expect(within(rule).getByText('Thu, 31 Jan 2030, all day')).toBeVisible();
 expect(within(rule).queryByLabelText('Blackout 1 end date')).not.toBeInTheDocument();
 expect(document.querySelector('.block-others .blocked')).toHaveTextContent('Thu, 31 Jan 2030');
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.blackouts).toEqual([{ frequency: 'once', start_date: '2030-01-31', end_date: null, interval: 1, weekdays: [], start_time: null, end_time: null }]));
 fireEvent.click(within(rule).getByRole('button', { name: 'Remove blackout 1' }));
 expect(screen.queryByRole('group', { name: 'Blackout 1' })).not.toBeInTheDocument();
});

it('shows the backend explanation for a blackout that cannot apply and blocks generation', async () => {
 serve(workspace(), { '/planner/runway': () => runway({ can_generate: false, issues: [{ code: 'blackout_invalid', message: 'Blackout 1 must end after it starts on the same day.' }] }) });
 render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: /Edit blocked time: Sat, 12 Jan 2030/ }));
 fireEvent.click(screen.getByRole('radio', { name: 'Set hours' }));
 fireEvent.change(screen.getByLabelText('Blackout 1 end time'), { target: { value: '17:00' } });
 expect(await screen.findByText('Blackout 1 must end after it starts on the same day.')).toBeVisible();
 expect(screen.getByRole('button', { name: 'Create roadmap' })).toBeDisabled();
});

it('saves unsaved settings before a chat message so the adviser uses the local time zone', async () => {
 const state = workspace({ planner: planner({ config_saved: false }) });
 serve(state, { '/planner/config': () => ({ ...state, version: 1 }), '/messages': () => ({ version: 2, operation: null }) });
 render(<RoadmapPlanner />); await openHelper();
 fireEvent.change(await screen.findByRole('textbox', { name: 'Answer here' }), { target: { value: 'Five hours a week.' } });
 fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
 await waitFor(() => expect(calls('/messages')).toHaveLength(1));
 expect(calls('/planner/config')).toHaveLength(1);
 expect(calls('/messages')[0][2].expected_version).toBe(1);
});

it('sends the planner fields still empty with a chat message so Pip asks about them', async () => {
 const state = workspace({ planner: planner({ config: config({ learning_focus: [], learning_notes: '', blackouts: [] }) }) });
 serve(state, { '/messages': () => ({ version: 2, operation: null }) });
 render(<RoadmapPlanner />); await openHelper();
 expect(await screen.findByRole('heading', { name: 'What would you like to focus on?' })).toBeVisible();
 fireEvent.change(screen.getByRole('textbox', { name: 'Answer here' }), { target: { value: 'What else do you need?' } });
 fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
 await waitFor(() => expect(calls('/messages')).toHaveLength(1));
 expect(calls('/messages')[0][2].empty_fields).toEqual(['interview_date', 'learning_focus', 'blackouts']);
});

it('reports a backend validation problem and blocks generation', async () => {
 serve(workspace(), { '/planner/runway': () => { throw new Error('Check the supplied values and field limits.'); } });
 api.mockImplementation((path: string) => path === '/planner/runway' ? Promise.reject(new Error('Check the supplied values and field limits.')) : Promise.resolve(workspace()));
 render(<RoadmapPlanner />);
 fireEvent.click(within(await screen.findByRole('radiogroup', { name: 'Preferred session in minutes' })).getByRole('radio', { name: '45' }));
 await screen.findAllByText('Check the supplied values and field limits.');
 expect(screen.getByRole('button', { name: 'Create roadmap' })).toBeDisabled();
});





it('shows reached milestone stops and the route to the goal', async () => {
 const base = roadmap().milestones[0];
 const plan = roadmap({ milestones: [{ ...base, outcome: { demonstrated: true, note: 'Shown.' } }, { ...base, id: 'm2', key: 'm2', title: 'Second' }] });
 serve(withActive(plan)); render(<RoadmapPlanner />);
 await openMilestones();
 const route = screen.getByRole('region', { name: 'Your route to Backend developer' });
 expect(route).toHaveTextContent('1 of 2 milestones reached');
 expect(route.querySelectorAll('.stop')).toHaveLength(3);
 expect(route.querySelectorAll('.rv-stop.reached')).toHaveLength(2);
});


const taskName = 'Mark done: Write one tested Python endpoint.';
const completed = (note: string | null) => { const plan = roadmap(); return roadmap({ assignments: [{ ...plan.assignments[0], status: 'completed', completed_at: '2030-01-09T12:00:00+00:00', evidence_note: note }] }); };

it('ticks a session off the to-do list, then adds what was produced', async () => {
 serve(withActive(), { '/planner/tasks/status': () => withActive(completed(null)) }); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: taskName }));
 await screen.findByRole('button', { name: 'Mark not done: Write one tested Python endpoint.' });
 expect(calls('/planner/tasks/status')[0][2]).toMatchObject({ task_id: 'a1', status: 'completed' });
 expect(screen.queryByText('Ticking a task adds its points to your skill levels. Unticking takes them away.')).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: 'Write one tested Python endpoint.' }));
 const dialog = screen.getByRole('dialog', { name: 'Write one tested Python endpoint.' });
 expect(within(dialog).getByRole('textbox', { name: 'Notes for Write one tested Python endpoint.' })).toBeVisible();
 expect(within(dialog).getByRole('radiogroup', { name: 'How did it feel?' })).toBeVisible();
});

it('shows a tick at once and undoes it when saving fails', async () => {
 let fail: (reason: Error) => void = () => {};
 serve(withActive(), { '/planner/tasks/status': () => new Promise((_, reject) => { fail = reject; }) }); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: taskName }));
 expect(screen.getByRole('button', { name: 'Mark not done: Write one tested Python endpoint.' })).toHaveAttribute('aria-pressed', 'true');
 await act(async () => { fail(new Error('Your plan could not be saved.')); });
 expect(await screen.findByRole('alert')).toHaveTextContent('Your plan could not be saved.');
 expect(screen.getByRole('button', { name: taskName })).not.toHaveAttribute('aria-pressed', 'true');
});

it('reopens a ticked session', async () => {
 serve(withActive(completed('Done.')), { '/planner/tasks/status': () => withActive() }); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Mark not done: Write one tested Python endpoint.' }));
 await waitFor(() => expect(calls('/planner/tasks/status')[0][2]).toMatchObject({ task_id: 'a1', status: 'not_started' }));
 expect(await screen.findByRole('button', { name: taskName })).toHaveAttribute('aria-pressed', 'false');
});

const toDoPlan = () => { const base = roadmap(); const session = base.assignments[0]; return roadmap({ assignments: [session, { ...session, id: 'a2', key: 'a2', date: '2030-01-11', start_time: '18:00', task: 'Add input validation.' }, { ...session, id: 'a3', key: 'a3', date: '2030-01-08', start_time: '18:00', task: 'Read the framework guide.', status: 'completed', completed_at: 'x', evidence_note: 'Notes taken.' }] }); };

it('opens on Today and shows each session and skill in Week', async () => {
 serve(withActive(toDoPlan())); render(<RoadmapPlanner />);
 await screen.findByRole('button', { name: taskName });
 fireEvent.click(screen.getByRole('button', { name: 'Week' }));
 const week = screen.getByRole('region', { name: 'Week of Mon, 7 Jan 2030' });
 expect(within(week).getByText('Write one tested Python endpoint.')).toBeVisible();
 expect(within(week).getByText('Add input validation.')).toBeVisible();
 fireEvent.click(within(week).getByRole('button', { name: /^Add input validation\./ }));
 expect(within(screen.getByRole('dialog', { name: 'Add input validation.' })).getByText('Python')).toBeVisible();
});

const weekOf = async (plan: PlannedRoadmap) => {
 serve(withActive(plan), { '/planner/tasks/status': () => withActive(plan) }); render(<RoadmapPlanner />);
 await screen.findByRole('button', { name: taskName });
 fireEvent.click(screen.getByRole('button', { name: 'Week' }));
 return screen.getByRole('region', { name: 'Week of Mon, 7 Jan 2030' });
};
const column = (week: HTMLElement, name: string) => within(week).getByRole('group', { name });

it('gives all seven days equal columns and leaves days without study blocks unshaded', async () => {
 const week = await weekOf(toDoPlan());
 expect(within(week).getAllByRole('group')).toHaveLength(7);
 expect(column(week, 'Mon 7 Jan')).toHaveTextContent('No sessions');
 expect(column(week, 'Wed 9 Jan, today')).toHaveTextContent('Write one tested Python endpoint.');
 expect(column(week, 'Wed 9 Jan, today')).not.toHaveTextContent('19:00');
 expect(week.querySelector('.rv-cal')).toHaveStyle({ gridTemplateColumns: '48px repeat(7, minmax(0, 1fr))' });
 expect(column(week, 'Thu 10 Jan')).toHaveTextContent('No sessions');
 expect(column(week, 'Sun 13 Jan')).toHaveTextContent('No sessions');
 expect(week.querySelectorAll('.rv-cal-day.blocked')).toHaveLength(1);
 expect(column(week, 'Sat 12 Jan')).toHaveClass('blocked');
 expect(week.querySelector('.rv-week-sum')).toHaveTextContent('Tasks3Planned3hDone1');
 const read = within(column(week, 'Tue 8 Jan')).getByRole('button', { name: 'Read the framework guide., 18:00–19:00, 1h, done' });
 const write = within(column(week, 'Wed 9 Jan, today')).getByRole('button', { name: 'Write one tested Python endpoint., 19:00–20:00, 1h' });
 expect(parseFloat(write.style.top) - parseFloat(read.style.top)).toBe(52);
 expect(within(week).queryByRole('button', { name: /^Add a task to/ })).not.toBeInTheDocument();
});

it('keeps a blocked-out day that has a task at full width', async () => {
 const base = toDoPlan();
 const week = await weekOf(roadmap({ assignments: [...base.assignments, { ...base.assignments[0], id: 'a5', key: 'a5', date: '2030-01-12', start_time: '18:00', task: 'Review the notes.' }] }));
 expect(column(week, 'Sat 12 Jan')).toHaveClass('blocked');
 expect(column(week, 'Sat 12 Jan')).toHaveTextContent('Blocked out');
 expect(within(column(week, 'Sat 12 Jan')).getByRole('button', { name: /^Review the notes\./ })).toBeVisible();
});

it('lays overlapping week tasks side by side', async () => {
 const base = toDoPlan();
 const week = await weekOf(roadmap({ assignments: [...base.assignments, { ...base.assignments[0], id: 'a7', key: 'a7', date: '2030-01-11', start_time: '18:30', task: 'Pair on the tests.' }] }));
 const friday = column(week, 'Fri 11 Jan');
 const first = within(friday).getByRole('button', { name: /^Add input validation\./ });
 const second = within(friday).getByRole('button', { name: /^Pair on the tests\./ });
 expect(first.style.width).toBe('calc(50% - 6px)');
 expect(second.style.left).toBe('calc(50% + 3px)');
});

it('marks a day blocked out by an all-day blackout even when it has study blocks', async () => {
 const plan = roadmap({ config: config({ blocks: [{ day: 0, start_time: '19:00', duration_minutes: 120, kind: 'preferred' }, { day: 2, start_time: '19:00', duration_minutes: 90, kind: 'preferred' }, { day: 5, start_time: '09:00', duration_minutes: 120, kind: 'preferred' }] }) });
 const week = await weekOf(plan);
 expect(column(week, 'Sat 12 Jan')).toHaveTextContent('Blocked out');
 expect(column(week, 'Mon 7 Jan')).toHaveTextContent('No sessions');
});

it('shades only the saved time range on a partial blackout day', async () => {
 const base = toDoPlan();
 const blackouts = [{ ...base.config.blackouts[0], start_time: '07:30', end_time: '09:00' }];
 const week = await weekOf({ ...base, config: { ...base.config, blackouts } });
 const saturday = column(week, 'Sat 12 Jan');
 expect(saturday).not.toHaveClass('blocked');
 expect(within(saturday).getByRole('img', { name: 'Blocked out 7:30–9:00' })).toHaveStyle({ top: '390px', height: '78px' });
 expect(within(week).getAllByRole('img', { name: /^Blocked out/ })).toHaveLength(1);
});

it('opens a week task in the task dialog and marks it done', async () => {
 const week = await weekOf(toDoPlan());
 fireEvent.click(within(week).getByRole('button', { name: 'Add input validation., 18:00–19:00, 1h' }));
 const dialog = screen.getByRole('dialog', { name: 'Add input validation.' });
 expect(within(dialog).getByText('Scheduled')).toBeVisible();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Mark done' }));
 await waitFor(() => expect(calls('/planner/tasks/status')[0][2]).toMatchObject({ task_id: 'a2', status: 'completed' }));
});

it('names a missed week task as missed', async () => {
 const base = toDoPlan();
 const week = await weekOf(roadmap({ assignments: [...base.assignments, { ...base.assignments[0], id: 'a4', key: 'a4', date: '2030-01-08', start_time: '19:00', task: 'Sketch the data model.' }] }));
 const tile = within(column(week, 'Tue 8 Jan')).getByRole('button', { name: 'Sketch the data model., 19:00–20:00, 1h, missed' });
 expect(tile).toHaveClass('missed');
 fireEvent.click(tile);
 expect(within(screen.getByRole('dialog', { name: 'Sketch the data model.' })).getByText('Missed')).toBeVisible();
});

it('draws a red line across the week at the current time, labelled in the column for today', async () => {
 const week = await weekOf(toDoPlan());
 const lines = [...week.querySelectorAll('.rv-cal-now')];
 expect(lines).toHaveLength(7);
 expect(new Set(lines.map(line => (line as HTMLElement).style.top)).size).toBe(1);
 const today = lines.filter(line => line.classList.contains('today'));
 expect(today).toHaveLength(1);
 expect(column(week, 'Wed 9 Jan, today').contains(today[0])).toBe(true);
 expect(today[0]).toHaveTextContent(/^\d{1,2}:\d{2}$/);
 lines.filter(line => line !== today[0]).forEach(line => expect(line).toBeEmptyDOMElement());
});

const dragBoxes = (week: HTMLElement) => {
 const dates = [...week.querySelectorAll<HTMLElement>('.rv-cal-body')].map(element => element.dataset.date);
 return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
  const at = this.classList.contains('rv-cal-body') ? dates.indexOf(this.dataset.date) * 100 : 0;
  return { left: at, right: at + 100, top: 0, bottom: 0, width: 100, height: 0, x: at, y: 0, toJSON: () => ({}) };
 });
};
const dayIndex = (week: HTMLElement, date: string) => [...week.querySelectorAll<HTMLElement>('.rv-cal-body')].findIndex(element => element.dataset.date === date);

it('holds a task and drags it to another day and time', async () => {
 serve(withActive(toDoPlan()), { '/planner/sessions/save': () => withActive(toDoPlan()) });
 const week = await weekOf(toDoPlan());
 const boxes = dragBoxes(week);
 const tile = within(column(week, 'Wed 9 Jan, today')).getByRole('button', { name: /^Write one tested Python endpoint\./ });
 const x = dayIndex(week, '2030-01-10') * 100 + 50;
 fireEvent.pointerDown(tile, { clientX: 250, clientY: 0, pointerId: 1, isPrimary: true, button: 0, pointerType: 'mouse' });
 await holdSlot();
 fireEvent.pointerMove(tile, { clientX: x, clientY: hourTop(week, '17:00') + 1, pointerId: 1, isPrimary: true, pointerType: 'mouse' });
 expect(within(column(week, 'Thu 10 Jan')).getByText('Write one tested Python endpoint.', { selector: '.rv-cal-ghost' })).toHaveTextContent('17:00–18:00');
 fireEvent.pointerUp(tile, { clientX: x, clientY: hourTop(week, '17:00') + 1, pointerId: 1, isPrimary: true, pointerType: 'mouse' });
 fireEvent.click(tile);
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 await waitFor(() => expect(calls('/planner/sessions/save')).toHaveLength(1));
 expect(calls('/planner/sessions/save')[0][2]).toMatchObject({ changes: { date: '2030-01-10', start_time: '17:00' }, allow_overlap: false });
 boxes.mockRestore();
});

it('does not move a task dropped on a past day or onto another task, and a quick click still opens it', async () => {
 serve(withActive(toDoPlan()));
 const week = await weekOf(toDoPlan());
 const boxes = dragBoxes(week);
 const tile = within(column(week, 'Wed 9 Jan, today')).getByRole('button', { name: /^Write one tested Python endpoint\./ });
 const drop = async (date: string, y: number) => {
  fireEvent.pointerDown(tile, { clientX: 250, clientY: 0, pointerId: 1, isPrimary: true, button: 0, pointerType: 'mouse' });
  await holdSlot();
  fireEvent.pointerMove(tile, { clientX: dayIndex(week, date) * 100 + 50, clientY: y, pointerId: 1, isPrimary: true, pointerType: 'mouse' });
  fireEvent.pointerUp(tile, { clientX: dayIndex(week, date) * 100 + 50, clientY: y, pointerId: 1, isPrimary: true, pointerType: 'mouse' });
  fireEvent.click(tile);
 };
 await drop('2030-01-08', hourTop(week, '17:00'));
 await drop('2030-01-11', hourTop(week, '18:00') + 20);
 expect(calls('/planner/sessions/save')).toHaveLength(0);
 fireEvent.pointerDown(tile, { clientX: 250, clientY: 0, pointerId: 1, isPrimary: true, button: 0, pointerType: 'mouse' });
 fireEvent.pointerUp(tile, { clientX: 250, clientY: 0, pointerId: 1, isPrimary: true, pointerType: 'mouse' });
 fireEvent.click(tile);
 expect(screen.getByRole('dialog', { name: 'Write one tested Python endpoint.' })).toBeVisible();
 boxes.mockRestore();
});

it('adds a task on the currently viewed day from the Week toolbar', async () => {
 const week = await weekOf(toDoPlan());
 fireEvent.click(within(week).getByRole('button', { name: 'Add task' }));
 const dialog = screen.getByRole('dialog', { name: 'New task' });
 expect(within(dialog).getByRole('button', { name: /^Date: Wed, 9 Jan/ })).toBeVisible();
 expect(window.location.search).toContain('view=week');
});

const body = (week: HTMLElement, name: string) => column(week, name).querySelector<HTMLElement>('.rv-cal-body');
const press = (target: HTMLElement, type: 'pointerDown' | 'pointerMove' | 'pointerUp', clientY: number, pointerType = 'mouse') => fireEvent[type](target, { clientY, pointerId: 1, isPrimary: true, button: 0, pointerType });
const hourTop = (week: HTMLElement, label: string) => parseFloat(within(week).getByText(label).style.top);
const holdSlot = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 450)); });

it('immediately previews a desktop drag and opens a draft with the exact selected hour', async () => {
 const week = await weekOf(toDoPlan());
 const friday = body(week, 'Fri 11 Jan')!;
 const start = hourTop(week, '14:00');
 const end = hourTop(week, '15:00');
 press(friday, 'pointerDown', start);
 press(friday, 'pointerMove', start + 26);
 expect(within(friday).getByText('New task')).toHaveTextContent('14:00–14:30');
 press(friday, 'pointerMove', end);
 expect(within(friday).getByText('New task')).toHaveTextContent('14:00–15:00');
 press(friday, 'pointerUp', end);
 const dialog = screen.getByRole('dialog', { name: 'New task' });
 expect(within(dialog).getByRole('button', { name: /^Date: Fri, 11 Jan/ })).toBeVisible();
 expect(within(dialog).getByRole('button', { name: /^Time: 14:00–15:00/ })).toBeVisible();
 expect(within(dialog).getByRole('button', { name: 'Duration: 1h. Change duration' })).toBeVisible();
});

it('caps a reverse drag at eight hours from its anchor', async () => {
 const week = await weekOf(toDoPlan());
 const friday = body(week, 'Fri 11 Jan')!;
 const start = hourTop(week, '23:00'), end = hourTop(week, '10:00');
 press(friday, 'pointerDown', start);
 press(friday, 'pointerMove', end);
 expect(within(friday).getByText('New task')).toHaveTextContent('15:00–23:00');
 press(friday, 'pointerUp', end);
 const dialog = screen.getByRole('dialog', { name: 'New task' });
 expect(within(dialog).getByRole('button', { name: /^Time: 15:00–23:00/ })).toBeVisible();
 expect(within(dialog).getByRole('button', { name: 'Duration: 8h. Change duration' })).toBeVisible();
});

it('ignores a quick click and clears a cancelled drag without opening a draft', async () => {
 const week = await weekOf(toDoPlan());
 const friday = body(week, 'Fri 11 Jan')!;
 const seven = hourTop(week, '19:00');
 press(friday, 'pointerDown', seven + 1);
 press(friday, 'pointerUp', seven + 1);
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 expect(within(friday).queryByText('New task')).not.toBeInTheDocument();
 press(friday, 'pointerDown', seven + 1);
 press(friday, 'pointerMove', seven + 40);
 expect(within(friday).getByText('New task')).toBeVisible();
 fireEvent.pointerCancel(friday, { pointerId: 1 });
 press(friday, 'pointerUp', seven + 40);
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 expect(within(friday).queryByText('New task')).not.toBeInTheDocument();
});

it('supports a touch hold, preserves scrolling gestures and opens past days but not blocked-out days', async () => {
 const week = await weekOf(toDoPlan());
 const seven = hourTop(week, '19:00');
 press(body(week, 'Tue 8 Jan')!, 'pointerDown', seven + 1);
 press(body(week, 'Tue 8 Jan')!, 'pointerMove', seven + 52);
 press(body(week, 'Tue 8 Jan')!, 'pointerUp', seven + 52);
 const past = screen.getByRole('dialog', { name: 'New task' });
 expect(within(past).getByRole('button', { name: /^Date: Tue, 8 Jan/ })).toBeVisible();
 fireEvent.click(within(past).getByRole('button', { name: 'Cancel' }));
 expect(body(week, 'Thu 10 Jan')).toHaveClass('open');
 press(body(week, 'Sat 12 Jan')!, 'pointerDown', seven + 1);
 press(body(week, 'Sat 12 Jan')!, 'pointerMove', seven + 52);
 press(body(week, 'Sat 12 Jan')!, 'pointerUp', seven + 52);
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 const friday = body(week, 'Fri 11 Jan')!;
 press(friday, 'pointerDown', seven + 1, 'touch');
 press(friday, 'pointerMove', seven + 52, 'touch');
 press(friday, 'pointerUp', seven + 52, 'touch');
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 press(friday, 'pointerDown', seven + 78 + 1, 'touch');
 await holdSlot();
 press(friday, 'pointerUp', seven + 78 + 1, 'touch');
 const dialog = screen.getByRole('dialog', { name: 'New task' });
 expect(within(dialog).getByRole('button', { name: /^Time: 20:30–21:00/ })).toBeVisible();
});

it('picks another day from the week strip, including a past day', async () => {
 serve(withActive(toDoPlan())); render(<RoadmapPlanner />);
 await screen.findByRole('button', { name: taskName });
 const strip = screen.getByRole('group', { name: 'Days this week' });
 expect(within(strip).getByRole('button', { name: /^Wed 9 Jan, today: 0 of 1 task done/ })).toHaveAttribute('aria-pressed', 'true');
 fireEvent.click(within(strip).getByRole('button', { name: /^Fri 11 Jan: 0 of 1 task done/ }));
 expect(screen.getByRole('heading', { name: 'Fri, 11 Jan' })).toBeVisible();
 expect(screen.queryByRole('button', { name: taskName })).not.toBeInTheDocument();
 expect(screen.getByRole('button', { name: 'Mark done: Add input validation.' })).toBeVisible();
 expect(window.location.search).toContain('date=2030-01-11');
 fireEvent.click(within(strip).getByRole('button', { name: /^Tue 8 Jan: 1 of 1 task done/ }));
 expect(window.location.search).toContain('date=2030-01-08');
 expect(screen.getByText(/This day has passed/)).toBeVisible();
 expect(screen.getByRole('button', { name: 'Mark not done: Read the framework guide.' })).toBeVisible();
 expect(screen.getByRole('button', { name: 'Add a task' })).toBeVisible();
});

it('lists only the chosen day, with a later task shown as up next beside it', async () => {
 vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2030-01-09T12:30:00Z'));
 serve(withActive(toDoPlan())); render(<RoadmapPlanner />);
 await screen.findByRole('button', { name: taskName });
 expect(screen.queryByRole('region', { name: 'Next 2 days' })).not.toBeInTheDocument();
 expect(screen.queryByRole('button', { name: 'Mark done: Add input validation.' })).not.toBeInTheDocument();
 expect(screen.queryByRole('region', { name: /^Your day/ })).not.toBeInTheDocument();
 fireEvent.click(screen.getByRole('button', { name: /^Up next Add input validation\. Fri, 11 Jan, 18:00–19:00/ }));
 expect(screen.getByRole('heading', { name: 'Fri, 11 Jan' })).toBeVisible();
});

it('opens the selected date in Today when a Week column header is activated', async () => {
 serve(withActive(toDoPlan())); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Week' }));
 const week = screen.getByRole('region', { name: 'Week of Mon, 7 Jan 2030' });
 const dayHeader = within(week).getByRole('button', { name: 'Open Fri, 11 Jan 2030 in Today' });
 expect(dayHeader).toHaveTextContent('Fri 11');
 fireEvent.click(dayHeader);
 expect(screen.getByRole('button', { name: 'Today' })).toHaveAttribute('aria-current', 'page');
 expect(screen.getByRole('heading', { name: 'Fri, 11 Jan' })).toBeVisible();
 expect(screen.getByRole('button', { name: 'Mark done: Add input validation.' })).toBeVisible();
 expect(new URLSearchParams(window.location.search).get('date')).toBe('2030-01-11');
});

it('opens a calendar day from Month in Today', async () => {
 serve(withActive(toDoPlan())); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Month' }));
 expect(screen.getByRole('heading', { name: 'January 2030' })).toBeVisible();
 fireEvent.click(screen.getByRole('button', { name: 'Open Fri, 11 Jan 2030 in Today' }));
 expect(screen.getByRole('button', { name: 'Mark done: Add input validation.' })).toBeVisible();
});

it('adds from the Month toolbar or by double-clicking blank space on a day', async () => {
 serve(withActive(toDoPlan())); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Month' }));
 const month = screen.getByRole('region', { name: 'January 2030' });
 fireEvent.click(within(month).getByRole('button', { name: 'Add task' }));
 let dialog = screen.getByRole('dialog', { name: 'New task' });
 expect(within(dialog).getByRole('button', { name: /^Date: Wed, 9 Jan/ })).toBeVisible();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
 fireEvent.doubleClick(within(month).getByRole('button', { name: 'Open Tue, 8 Jan 2030 in Today' }).closest('.rv-cell')!);
 dialog = screen.getByRole('dialog', { name: 'New task' });
 expect(within(dialog).getByRole('button', { name: /^Date: Tue, 8 Jan/ })).toBeVisible();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
 const cell = within(month).getByRole('button', { name: 'Open Fri, 11 Jan 2030 in Today' }).closest('.rv-cell')!;
 fireEvent.click(cell);
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 fireEvent.doubleClick(cell);
 dialog = screen.getByRole('dialog', { name: 'New task' });
 expect(within(dialog).getByRole('button', { name: /^Date: Fri, 11 Jan/ })).toBeVisible();
 expect(window.location.search).toContain('view=month');
});

it('leaves preferred study time off the Month calendar', async () => {
 serve(withActive(toDoPlan())); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Month' }));
 const month = screen.getByRole('region', { name: 'January 2030' });
 expect(within(month).getByRole('button', { name: 'Open Mon, 14 Jan 2030 in Today' })).toBeVisible();
 expect(within(month).queryByText(/study time/i)).not.toBeInTheDocument();
});

it('marks today in Month and shows each task as a titled chip', async () => {
 const base = toDoPlan();
 serve(withActive(roadmap({ assignments: [...base.assignments, { ...base.assignments[0], id: 'a4', key: 'a4', date: '2030-01-08', start_time: '19:00', task: 'Sketch the data model.' }] }))); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Month' }));
 const todayCell = screen.getByRole('button', { name: 'Open Wed, 9 Jan 2030 in Today' }).closest('.rv-cell')!;
 expect(todayCell).toHaveClass('today');
 expect(todayCell.querySelector('.rv-cell-num')).toHaveTextContent('9');
 const chip = screen.getByRole('button', { name: 'Details: Write one tested Python endpoint., 19:00' });
 expect(chip).toHaveTextContent(/^Write one tested Python endpoint\.$/);
 expect(chip).toHaveAttribute('title', 'Write one tested Python endpoint.');
 expect(screen.getByRole('button', { name: 'Details: Done · Read the framework guide., 18:00' })).toHaveTextContent('✓ Read the framework guide.');
 expect(screen.getByRole('button', { name: 'Details: Missed · Sketch the data model., 19:00' })).toHaveTextContent(/^Sketch the data model\.$/);
 fireEvent.click(chip);
 expect(screen.getByRole('dialog', { name: 'Write one tested Python endpoint.' })).toBeVisible();
 expect(screen.queryByRole('complementary', { name: /January summary/ })).not.toBeInTheDocument();
 expect(screen.queryByRole('heading', { name: 'Milestones this month' })).not.toBeInTheDocument();
});

it('stops the to-do list moving past the plan and offers a way back to today', async () => {
 serve(withActive()); render(<RoadmapPlanner />);
 await screen.findByRole('button', { name: taskName });
 expect(screen.getByRole('button', { name: 'Previous week' })).toBeDisabled();
 fireEvent.click(screen.getByRole('button', { name: 'Week' }));
 expect(screen.getByRole('button', { name: 'Previous week' })).toBeDisabled();
 fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
 fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
 expect(screen.getByRole('button', { name: 'Next week' })).toBeDisabled();
 fireEvent.click(screen.getByRole('button', { name: 'Today' }));
 expect(screen.getByRole('button', { name: taskName })).toBeVisible();
});

it('lists each skill the goal requires once, with plan coverage, gaps, levels and sessions', async () => {
 const base = toDoPlan();
 const plan = { ...base, assessment: { ...base.assessment, job_skill_gaps: [...base.assessment.job_skill_gaps, { ref: 'job:sql', name: 'SQL', canonical_skill_id: 'sql', competence_score: 1, required_score: 3, match_status: 'partial' as const, components: [] }, { ref: 'job:git', name: 'Git', match_status: 'supported' as const, components: [] }] } };
 const goalPlanner = planner({ active: plan, active_review: review(plan) });
 goalPlanner.inputs.goal = { ...goalPlanner.inputs.goal!, skills: [{ name: 'python' }, { name: ' SQL ' }, { name: 'Kubernetes' }] };
 serve(workspace({ planner: goalPlanner })); render(<RoadmapPlanner />);
 await openMilestones();
 const section = screen.getByRole('region', { name: 'Skills required' });
 const rows = within(section).getAllByRole('listitem');
 expect(rows.map(row => within(row).getByRole('strong').textContent)).toEqual(['Python', 'Docker', 'SQL', 'Git', 'Kubernetes']);
 expect(rows[0]).toHaveTextContent('In your plan'); expect(rows[0]).toHaveTextContent(`Milestone 1: ${plan.milestones[0].title}`); expect(rows[0]).toHaveTextContent(/\d+ of \d+ sessions? done/);
 expect(rows[1]).toHaveTextContent('In your plan');
 expect(rows[2]).toHaveTextContent('Gap'); expect(rows[2]).toHaveTextContent('Level 1 / 3'); expect(rows[2]).not.toHaveTextContent('In your plan');
 for (const row of rows.slice(3)) { expect(row).not.toHaveTextContent('Gap'); expect(row).not.toHaveTextContent('In your plan'); }
 expect(screen.queryByRole('region', { name: 'Skills these build' })).not.toBeInTheDocument();
});

it('says when the goal lists no required skills', async () => {
 const plan = { ...roadmap({ gaps: [] }), assessment: { ...roadmap().assessment, job_skill_gaps: [] } };
 const goalPlanner = planner({ active: plan, active_review: review(plan) });
 goalPlanner.inputs.goal = { ...goalPlanner.inputs.goal!, skills: [] };
 serve(workspace({ planner: goalPlanner })); render(<RoadmapPlanner />);
 await openMilestones();
 expect(screen.getByRole('region', { name: 'Skills required' })).toHaveTextContent('Your career goal doesn’t list required skills yet.');
});

it('omits the task editor across roadmap tabs', async () => {
 serve(withActive()); render(<RoadmapPlanner />);
 const tabs = await screen.findByRole('navigation', { name: 'Roadmap views' });
 for (const tab of within(tabs).getAllByRole('button')) {
  fireEvent.click(tab);
  expect(screen.queryByRole('heading', { name: 'Edit tasks' })).not.toBeInTheDocument();
 }
 await openMilestones();
 expect(screen.getByRole('region', { name: 'Skills required' })).toBeInTheDocument();
 expect(screen.queryByRole('heading', { name: 'Edit tasks' })).not.toBeInTheDocument();
});

it('records a demonstrated outcome with a note', async () => {
 serve(withActive(), { '/planner/milestones/outcome': () => withActive() }); render(<RoadmapPlanner />);
 await openMilestones();
 fireEvent.click(screen.getByRole('button', { name: 'Record how you showed it' }));
 expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
 fireEvent.change(screen.getByRole('textbox', { name: /How did you show/ }), { target: { value: 'Showed a mentor.' } });
 fireEvent.click(screen.getByRole('button', { name: 'Save' }));
 await waitFor(() => expect(calls('/planner/milestones/outcome')[0][2]).toMatchObject({ milestone_id: 'm1', demonstrated: true, note: 'Showed a mentor.' }));
});



it('offers an updated preview when settings, progress or evidence change', async () => {
 serve(withActive(roadmap(), { signals: [{ kind: 'settings', message: 'Your study settings changed since this roadmap was accepted.' }] }), { '/planner/outlines/generate': () => ({ version: 3, operation: null }) });
 render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: /Plan settings/ }));
 await screen.findByText('Your study settings changed since this roadmap was accepted.');
 fireEvent.click(screen.getByRole('button', { name: 'Update roadmap' }));
 await waitFor(() => expect(calls('/planner/outlines/generate')).toHaveLength(1));
});

it.each([
 ['goal', 'missing', 'Your skills are ready to evaluate', 'Evaluate skills', 'thumbs-up'],
 ['cv', 'outdated', 'Your CV has changed', 'Update evaluation', 'outdated'],
 ['skills', 'outdated', 'Your skills have changed', 'Update evaluation', 'outdated'],
 ['goal', 'unavailable', 'Unable to verify your skill evaluation', 'Check evaluation', 'thinking'],
] as const)('prioritises %s evaluation when freshness is %s', async (outdated, freshness, title, action, pose) => {
 evaluationApi.mockImplementation(async path => path === '/context' ? { ready: true, model_available: true, cv_reviewed: true }
  : { version: 1, stale: true, result: null, operation: null, evaluation: { ...evaluationStatus, freshness } });
 serve(withActive(roadmap(), { outdated }));
 render(<RoadmapPlanner />);
 const banner = await screen.findByRole('region', { name: title });
 expect(banner.querySelector('img')).toHaveAttribute('src', `/brand/pip-the-sprout.svg?pose=${pose}#${pose}`);
 expect(within(banner).getByRole('button', { name: action })).toBeEnabled();
 expect(screen.queryByRole('button', { name: 'Regenerate roadmap' })).toBeNull();
 expect(screen.queryByRole('region', { name: 'Skill evaluation status' })).toBeNull();
});

const outdatedText = { goal: 'This roadmap was designed for a different career goal.', cv: 'This roadmap was based on an earlier CV.', skills: "This roadmap doesn’t include your latest skills." };
it.each(['goal', 'cv', 'skills'] as const)('shows one out-of-date banner on the roadmap after the %s changes and opens the planner page with the saved settings', async reason => {
 const saved = config({ weekly_minutes: 420 });
 serve(withActive(roadmap(), { outdated: reason, config: saved, signals: [{ kind: 'evidence', message: 'Your CV, skills or Career goal changed since this roadmap was prepared.' }] }), { '/planner/outlines/generate': () => ({ version: 3, operation: null }) });
 render(<RoadmapPlanner />);
 const banner = await screen.findByRole('region', { name: 'Roadmap out of date' });
 expect(banner).toHaveTextContent(outdatedText[reason]);
 expect(screen.getAllByRole('region', { name: 'Roadmap out of date' })).toHaveLength(1);
 expect(screen.getByRole('navigation', { name: 'Roadmap views' })).toBeVisible();
 fireEvent.click(within(banner).getByRole('button', { name: 'Regenerate roadmap' }));
 expect(await screen.findByRole('heading', { name: 'Your runway' })).toBeVisible();
 expect(screen.getByRole('textbox', { name: 'Daily study hours' })).toHaveValue('1');
 expect(screen.getByRole('button', { name: 'Update roadmap' })).toBeEnabled();
 expect(screen.queryByRole('region', { name: 'Roadmap out of date' })).toBeNull();
 expect(screen.queryByRole('navigation', { name: 'Roadmap views' })).toBeNull();
 expect(calls('/planner/outlines/generate')).toHaveLength(0);
 fireEvent.click(screen.getByRole('button', { name: 'Update roadmap' }));
 await waitFor(() => expect(calls('/planner/outlines/generate')).toHaveLength(1));
});

it('falls back to the goal alignment status when the service does not report why the roadmap is out of date', async () => {
 serve(withActive(roadmap(), { goal_alignment: { status: 'misaligned', changes: [] } })); render(<RoadmapPlanner />);
 expect(await screen.findByRole('region', { name: 'Roadmap out of date' })).toHaveTextContent(outdatedText.goal);
});

it('shows no out-of-date banner when only the evidence hashes differ', async () => {
 const state = withActive(roadmap(), { signals: [{ kind: 'evidence', message: 'Your CV, skills or Career goal changed since this roadmap was prepared.' }] });
 state.context = { ...state.context, input_hash: 'changed-inputs', planning_hash: 'changed-planning', legacy_input_hash: null };
 serve(state); render(<RoadmapPlanner />);
 await screen.findByRole('navigation', { name: 'Roadmap views' });
 expect(screen.queryByRole('region', { name: 'Roadmap out of date' })).not.toBeInTheDocument();
 expect(screen.queryByText(/out of date/)).not.toBeInTheDocument();
});

it('shows no out-of-date banner when the service reports the roadmap is current', async () => {
 serve(withActive(roadmap(), { outdated: null, goal_alignment: { status: 'aligned', changes: [] } })); render(<RoadmapPlanner />);
 await screen.findByRole('navigation', { name: 'Roadmap views' });
 expect(screen.queryByRole('region', { name: 'Roadmap out of date' })).not.toBeInTheDocument();
});

it('sends the user to the missing steps instead of generating when the latest inputs are not ready', async () => {
 const state = withActive(roadmap(), { outdated: 'cv' }); state.context = { ...state.context, ready: false, issues: [{ source: 'cv', message: 'Select an extracted CV.', href: '/cv' }] };
 serve(state); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Regenerate roadmap' }));
 expect(await screen.findByText('Select an extracted CV.')).toBeVisible();
 expect(screen.queryByRole('button', { name: 'Update roadmap' })).toBeNull();
 expect(calls('/planner/outlines/generate')).toHaveLength(0);
});

it.each([[3, '3 skills are still unrated!'], [1, '1 skill is still unrated!']])('warns on the planner page that %s skills are unrated and links to the skills list', async (count, lead) => {
 const state = workspace(); state.context = { ...state.context, unrated_skills: count };
 serve(state); render(<RoadmapPlanner />);
 const warning = await screen.findByRole('region', { name: 'Unrated skills' });
 expect(warning).toHaveTextContent(`${lead} Unrated skills are assumed to have level 0 understanding. For Pip to plan a more accurate roadmap, review your skills first!`);
 expect(within(warning).getByRole('link', { name: 'Review skills' })).toHaveAttribute('href', '/career-goal#priorities');
 expect(screen.getByRole('region', { name: 'Roadmap inputs' }).compareDocumentPosition(warning) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it.each([0, null, undefined])('shows no unrated skills warning when the unrated count is %s', async count => {
 const state = workspace(); state.context = { ...state.context, unrated_skills: count };
 serve(state); render(<RoadmapPlanner />);
 await screen.findByRole('heading', { name: 'Your runway' });
 expect(screen.queryByRole('region', { name: 'Unrated skills' })).toBeNull();
 expect(screen.queryByRole('link', { name: 'Review skills' })).toBeNull();
});

it('opens the chat helper through Plan settings to request edits', async () => {
 serve(withActive(), { '/messages': () => ({ version: 2, operation: null }) }); render(<RoadmapPlanner />);
 await openHelper();
 expect(screen.queryByRole('tab', { name: 'Chat' })).not.toBeInTheDocument();
 expect(screen.getByRole('heading', { name: 'Roadmap' })).toBeVisible();
 const box = screen.getByRole('textbox', { name: 'Ask for a change' });
 expect(box).toBeVisible(); expect(box).toHaveAttribute('placeholder', 'Ask Pip anything'); expect(screen.queryByText('Changes appear as a preview first.')).not.toBeInTheDocument();
 fireEvent.change(box, { target: { value: 'Move Wednesday to Thursday.' } });
 fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
 await waitFor(() => expect(calls('/messages')[0][2]).toMatchObject({ message: 'Move Wednesday to Thursday.' }));
});

it('labels partial research in the settings helper while allowing a plan change', async () => {
 const state = withActive(); state.context.research_coverage = 'unavailable';
 serve(state); render(<RoadmapPlanner />); await openHelper();
 fireEvent.change(screen.getByRole('textbox', { name: 'Ask for a change' }), { target: { value: 'Move it.' } });
 expect(screen.queryByText(/Using available evidence/)).toBeNull();
 expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();
});


it('keeps an older untimed plan readable and separate', async () => {
 const state = workspace(); state.active = { id: 'old', tasks: [{ id: 't', title: 'Older activity', status: 'completed' }] } as never;
 serve(state); render(<RoadmapPlanner />);
 expect(await screen.findByText('Earlier plan without session times')).toBeInTheDocument();
 expect(screen.getByText('Older activity · completed')).toBeInTheDocument();
});

it('offers a saved zero-hour period as a blackout and notes reduced periods', async () => {
 const state = workspace(); state.context.planning_defaults.availability_periods = [{ start_date: '2030-01-14', end_date: '2030-01-15', weekly_hours: 0 }, { start_date: '2030-01-21', end_date: '2030-01-22', weekly_hours: 3 }];
 serve(state); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Add as blackout' }));
 await waitFor(() => expect(calls('/planner/runway').at(-1)?.[2].config.blackouts).toEqual([...config().blackouts, { frequency: 'daily', start_date: '2030-01-14', end_date: '2030-01-15', interval: 1, weekdays: [], start_time: null, end_time: null }]));
 expect(screen.getByText(/You saved 3 hours a week/)).toBeInTheDocument();
});

it('a blocked runway disables generation on saved settings too', async () => {
 serve(workspace({ planner: planner({ runway: blockedRunway() }) })); render(<RoadmapPlanner />);
 await screen.findByRole('heading', { name: 'Finish your plan to generate' });
 expect(screen.getByRole('button', { name: 'Create roadmap' })).toBeDisabled();
});


it('requires an explicit evaluation update before generating from outdated skills', async () => {
 const outdated = { ...evaluationStatus, freshness: 'outdated' as const, reasons: ['goal_changed'] };
 let running = false;
 evaluationApi.mockImplementation(async (path, _token, body) => {
  if (path === '/context') return { ready: true, model_available: true, cv_reviewed: true, input_hash: 'new' };
  if (body) { running = true; return {}; }
  return { version: 3, stale: true, result: null, ready: true, issues: [], operation: running ? { status: 'running' } : null,
   evaluation: { ...outdated, processing: running ? 'evaluating' : 'idle' } };
 });
 const state = workspace(); state.context.evaluation = outdated;
 serve(state); render(<RoadmapPlanner />);
 const blockers = (await screen.findByRole('heading', { name: 'Finish your plan to generate' })).parentElement!;
 expect(within(blockers).getByText('Update your skill evaluation before generating a roadmap.')).toBeVisible();
 expect(screen.queryByRole('region', { name: 'Skill evaluation status' })).toBeNull();
 expect(screen.getByRole('button', { name: 'Create roadmap' })).toBeDisabled();
 expect(evaluationApi.mock.calls.every(call => call[2] === undefined)).toBe(true);
 fireEvent.click(await within(blockers).findByRole('button', { name: 'Update evaluation' }));
 await waitFor(() => expect(evaluationApi.mock.calls.filter(call => call[0] === '' && call[2])).toHaveLength(1));
 expect(calls('/planner/generate')).toHaveLength(0);
 expect(await within(blockers).findByText('Your skill evaluation is updating. You can generate once it finishes.')).toBeVisible();
 expect(screen.getByRole('button', { name: 'Create roadmap' })).toBeDisabled();
});

it('deletes the underlying task after confirmation and updates the roadmap', async () => {
 const base = toDoPlan();
 const plan = { ...base, assignments: base.assignments.map(item => item.id === 'a1' ? { ...item, task_id: 'task-one' } : item) };
 const updated = withActive({ ...plan, assignments: plan.assignments.filter(item => item.id !== 'a1') });
 serve(withActive(plan), { '/planner/tasks/remove': () => ({ ...updated, version: 1 }) });
 render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Write one tested Python endpoint.' }));
 const task = screen.getByRole('dialog', { name: 'Write one tested Python endpoint.' });
 fireEvent.click(within(task).getByRole('button', { name: 'Delete task' }));
 const confirm = screen.getByRole('alertdialog', { name: 'Delete this task?' });
 expect(confirm).toHaveTextContent('Write one tested Python endpoint.');
 expect(within(confirm).getByRole('button', { name: 'Cancel' })).toHaveFocus();
 expect(calls('/planner/tasks/remove')).toHaveLength(0);
 fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
 expect(confirm).not.toBeInTheDocument();
 expect(task).toBeVisible();
 expect(calls('/planner/tasks/remove')).toHaveLength(0);
 fireEvent.click(within(task).getByRole('button', { name: 'Delete task' }));
 fireEvent.click(within(screen.getByRole('alertdialog', { name: 'Delete this task?' })).getByRole('button', { name: 'Delete' }));
 await waitFor(() => expect(task).not.toBeInTheDocument());
 expect(calls('/planner/tasks/remove').map(call => call[2])).toEqual([{ task_id: 'task-one', expected_version: 0, mutation_id: expect.any(String) }]);
 expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
 expect(screen.queryByRole('button', { name: 'Write one tested Python endpoint.' })).not.toBeInTheDocument();
});

it('opens the delete confirmation with Cmd or Ctrl plus Backspace, but not while typing', async () => {
 serve(withActive()); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Write one tested Python endpoint.' }));
 const task = screen.getByRole('dialog', { name: 'Write one tested Python endpoint.' });
 fireEvent.keyDown(task, { key: 'Backspace' });
 expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
 fireEvent.keyDown(within(task).getAllByRole('textbox')[0], { key: 'Backspace', metaKey: true });
 expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
 fireEvent.keyDown(task, { key: 'Backspace', ctrlKey: true });
 expect(screen.getByRole('alertdialog', { name: 'Delete this task?' })).toBeVisible();
 expect(calls('/planner/tasks/remove')).toHaveLength(0);
});

it('asks to delete a focused week tile with Cmd or Ctrl plus Backspace', async () => {
 const week = await weekOf(toDoPlan());
 const tile = within(week).getByRole('button', { name: /^Write one tested Python endpoint\./ });
 fireEvent.keyDown(tile, { key: 'Backspace' });
 expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
 fireEvent.keyDown(tile, { key: 'Backspace', metaKey: true });
 expect(screen.getByRole('alertdialog', { name: 'Delete this task?' })).toHaveTextContent('Write one tested Python endpoint.');
 expect(calls('/planner/tasks/remove')).toHaveLength(0);
});

it('shows a failed deletion in the confirmation and keeps the task open', async () => {
 serve(withActive(), { '/planner/tasks/remove': () => Promise.reject(new Error('Unavailable')) });
 render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Write one tested Python endpoint.' }));
 const task = screen.getByRole('dialog', { name: 'Write one tested Python endpoint.' });
 fireEvent.click(within(task).getByRole('button', { name: 'Delete task' }));
 const confirm = screen.getByRole('alertdialog', { name: 'Delete this task?' });
 fireEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
 expect(await within(confirm).findByRole('alert')).toHaveTextContent('This task couldn’t be deleted.');
 fireEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
 expect(task).toBeVisible();
});

it('adds an anytime task with steps from Today with the saved workspace version', async () => {
 serve(withActive(), { '/planner/sessions/add': () => withActive() }); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Add a task' }));
 const dialog = screen.getByRole('dialog', { name: 'New task' });
 fireEvent.change(within(dialog).getByRole('textbox', { name: 'Task name' }), { target: { value: 'Review API tests' } });
 fireEvent.change(within(dialog).getByRole('textbox', { name: 'Done when optional' }), { target: { value: 'All tests pass' } });
 fireEvent.change(within(dialog).getByRole('textbox', { name: 'Step 1' }), { target: { value: 'Read the failing test' } });
 fireEvent.click(within(dialog).getByRole('button', { name: '+ Add step' }));
 fireEvent.change(within(dialog).getByRole('textbox', { name: 'Step 2' }), { target: { value: '  ' } });
 expect(within(dialog).getByRole('group', { name: 'Resources optional' })).toBeVisible();
 fireEvent.click(within(dialog).getByRole('button', { name: /^Time: / }));
 const anytime = within(dialog).getByRole('button', { name: 'Anytime' });
 if (anytime.getAttribute('aria-pressed') !== 'true') fireEvent.click(anytime);
 expect(anytime).toHaveAttribute('aria-pressed', 'true');
 fireEvent.click(within(dialog).getByRole('button', { name: /^Duration: 30m/ }));
 fireEvent.click(within(dialog).getByRole('radio', { name: '45' }));
 fireEvent.click(within(dialog).getByRole('button', { name: 'Add task' }));
 await waitFor(() => expect(calls('/planner/sessions/add')[0][2]).toMatchObject({ expected_version: 0, session: { title: 'Review API tests', completion_criterion: 'All tests pass', date: '2030-01-09', start_time: null, duration_minutes: 45, steps: ['Read the failing test'] } }));
 await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New task' })).not.toBeInTheDocument());
});

it('still adds a task while the roadmap is out of date for a new goal, but keeps generated tasks locked', async () => {
 const state = withActive(undefined, { goal_alignment: { status: 'misaligned', changes: [] } });
 serve(state, { '/planner/sessions/add': () => state }); render(<RoadmapPlanner />);
 await screen.findByRole('region', { name: 'Roadmap out of date' });
 expect(screen.getAllByRole('button', { name: /^Mark done/ })[0]).toBeDisabled();
 fireEvent.click(screen.getByRole('button', { name: 'Add a task' }));
 const dialog = screen.getByRole('dialog', { name: 'New task' });
 fireEvent.change(within(dialog).getByRole('textbox', { name: 'Task name' }), { target: { value: 'Own practice' } });
 fireEvent.click(within(dialog).getByRole('button', { name: 'Add task' }));
 await waitFor(() => expect(calls('/planner/sessions/add')[0][2]).toMatchObject({ session: { title: 'Own practice' } }));
});

it('keeps the new-task name to 11 words and asks before discarding a started task', async () => {
 serve(withActive()); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Add a task' }));
 const dialog = screen.getByRole('dialog', { name: 'New task' });
 fireEvent.change(within(dialog).getByRole('textbox', { name: 'Task name' }), { target: { value: Array(20).fill('word').join(' ') } });
 expect(within(dialog).getByText('20 of 11 words')).toBeVisible();
 expect(within(dialog).getByText('Use at most 11 words and 160 characters')).toBeVisible();
 expect(within(dialog).getByRole('button', { name: 'Add task' })).toBeDisabled();
 fireEvent.keyDown(dialog, { key: 'Escape' });
 const confirm = screen.getByRole('alertdialog', { name: 'Discard this task?' });
 fireEvent.click(within(confirm).getByRole('button', { name: 'Keep editing' }));
 expect(screen.getByRole('dialog', { name: 'New task' })).toBeVisible();
 fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
 fireEvent.click(within(screen.getByRole('alertdialog', { name: 'Discard this task?' })).getByRole('button', { name: 'Discard task' }));
 expect(screen.queryByRole('dialog', { name: 'New task' })).not.toBeInTheDocument();
 expect(calls('/planner/sessions/add')).toHaveLength(0);
});

it('records a generated checkpoint without recording the milestone outcome', async () => {
 const base = roadmap();
 const plan = roadmap({ milestones: [{ ...base.milestones[0], checkpoints: [{ key: 'runs', title: 'The API runs locally', date: '2030-01-10', reached_at: null }] }] });
 serve(withActive(plan), { '/planner/milestones/checkpoint': () => withActive(plan) }); render(<RoadmapPlanner />);
 await openMilestones();
 fireEvent.click(screen.getByRole('button', { name: 'Mark reached: The API runs locally' }));
 await waitFor(() => expect(calls('/planner/milestones/checkpoint')[0][2]).toMatchObject({ milestone_id: 'm1', checkpoint_key: 'runs', reached: true, expected_version: 0 }));
 expect(calls('/planner/milestones/outcome')).toHaveLength(0);
});

it('flags a checkpoint in Month and lists it as a planned item on its day', async () => {
 const base = roadmap();
 const plan = roadmap({ milestones: [{ ...base.milestones[0], checkpoints: [{ key: 'runs', title: 'The API runs locally', date: '2030-01-10', reached_at: null }] }] });
 serve(withActive(plan), { '/planner/milestones/checkpoint': () => withActive(plan) }); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Month' }));
 const flag = screen.getByText('The API runs locally').closest('.rv-flag')!;
 expect(flag.querySelector('svg')).toBeInTheDocument();
 expect(flag).toHaveTextContent('Checkpoint: The API runs locally');
 fireEvent.click(flag.closest('.rv-cell')!.querySelector('.rv-daylink')!);
 const list = await screen.findByRole('list', { name: 'Checkpoints' });
 expect(within(list).getByText('The API runs locally')).toBeVisible();
 expect(within(list).getByText('Checkpoint')).toBeVisible();
 fireEvent.click(within(list).getByRole('button', { name: 'Mark reached: The API runs locally' }));
 await waitFor(() => expect(calls('/planner/milestones/checkpoint')[0][2]).toMatchObject({ milestone_id: 'm1', checkpoint_key: 'runs', reached: true }));
});

it('switches progress measures without making a model request', async () => {
 serve(withActive(toDoPlan())); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Progress' }));
 expect(screen.getByRole('img', { name: /^Tasks by day this week:/ })).toBeVisible();
 fireEvent.click(screen.getByRole('button', { name: 'Hours' }));
 fireEvent.click(screen.getByRole('button', { name: 'By week' }));
 expect(screen.getByRole('img', { name: /^Hours by week:/ })).toBeVisible();
 expect(calls('/planner/generate')).toHaveLength(0);
});

it.each([
 { measure: 'Tasks', group: 'By day', current: 'Wed 9 1 of 2', future: 'Fri 11 0 of 3' },
 { measure: 'Hours', group: 'By day', current: 'Tue 8 1h of 1h', future: 'Fri 11 0m of 1h' },
 { measure: 'Tasks', group: 'By week', current: '7–13 Jan', future: '14–20 Jan 0 of 1' },
 { measure: 'Hours', group: 'By week', current: '7–13 Jan', future: '14–20 Jan 0m of 1h' },
])('shows future $measure bars as outlines in $group', async ({ measure, group, current, future }) => {
 const base = toDoPlan();
 const assignments = [
  base.assignments[0],
  { ...base.assignments[1], status: 'completed' as const, completed_at: '2030-01-09T02:00:00Z' },
  base.assignments[2],
  { ...base.assignments[2], id: 'a4', key: 'a4', date: '2030-01-14' },
 ];
 serve(withActive(roadmap({ assignments }))); render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: 'Progress' }));
 fireEvent.click(screen.getByRole('button', { name: measure }));
 fireEvent.click(screen.getByRole('button', { name: group }));
 const chart = screen.getByRole('img', { name: new RegExp(`^${measure} by ${group === 'By day' ? 'day' : 'week'}`) });
 expect(chart.getAttribute('aria-label')).toContain(current);
 expect(chart.getAttribute('aria-label')).toContain(future);
 expect(chart.querySelector('.rv-chart-plan:not(.ahead) > i')).toBeInTheDocument();
 expect(chart.querySelector('.rv-chart-plan.ahead')).toBeInTheDocument();
 expect(chart.querySelector('.rv-chart-plan.ahead > i')).not.toBeInTheDocument();
});
