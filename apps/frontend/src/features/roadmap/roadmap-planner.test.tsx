import { fireEvent, render, screen, waitFor, act } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { assessmentApi } from '@/lib/api/assessment';
import { RoadmapPlanner } from './roadmap-planner';
import type { Workspace } from './types';
import { onPageSideChatOpened, setPipChatOpen } from '@/components/layout/pip-chat-events';
import { emitWorkspaceChanged } from '@/lib/workspace-events';
import { planner, review, roadmap, runway } from '../../../tests/fixtures/roadmap-workspace';
vi.mock('next/navigation', async original => {
 const { useSyncExternalStore } = await import('react');
 const subscribe = (notify: () => void) => { window.addEventListener('popstate', notify); return () => window.removeEventListener('popstate', notify); };
 return { ...await original<typeof import('next/navigation')>(), useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)) };
});
const session = vi.hoisted(() => ({ account: { id: 'owner-one' }, token: 'synthetic-token' }));
const api = vi.hoisted(() => vi.fn());
vi.mock('@/features/profile/profile-provider', () => ({ useProfile: () => session }));
vi.mock('@/features/profile/planning-preferences', async importOriginal => ({ ...await importOriginal<typeof import('@/features/profile/planning-preferences')>(), deviceTimeZone: () => 'Asia/Singapore' }));
const record = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/career', async original => ({ ...await original<typeof import('@/lib/api/career')>(), savePipChatRecord: record }));
vi.mock('@/lib/api/roadmap', () => ({ roadmapApi: api, RoadmapError: class extends Error { status = 503; } }));
vi.mock('@/lib/api/assessment', async original => ({ ...await original<typeof import('@/lib/api/assessment')>(),
 assessmentApi: vi.fn(async path => path === '/context' ? { ready: true, model_available: true, cv_reviewed: true } : {
  version: 0, stale: false, result: null, operation: null, ready: true, issues: [],
  evaluation: { freshness: 'current', processing: 'idle', completeness: 'complete', evaluated_at: null, reasons: [] },
 }) }));
function state(overrides: Partial<Workspace> = {}): Workspace { return { planner: planner(), version: 0, messages: [], operation: null, active: null, draft: null, assessment: null, stale: false,
 context: { ready: true, issues: [], model_available: true, research_coverage: 'no_findings', goal: { role: 'Developer', target_type: 'specific_job' }, cv: { id: 'cv-one', name: 'synthetic.docx' }, planning_defaults: { application_date: null, weekly_hours: 6, availability_periods: [] } }, ...overrides }; }
const openHelper = async () => { await screen.findByRole('heading', { name: 'Roadmap' }); act(() => { window.history.pushState({}, '', '/roadmap?chat=1'); window.dispatchEvent(new PopStateEvent('popstate')); }); };
beforeEach(() => { setPipChatOpen(false); record.mockReset(); api.mockReset(); window.history.replaceState({}, '', '/roadmap'); session.account = { id: 'owner-one' }; session.token = 'synthetic-token'; });
it('lets a slow first read finish across refresh ticks and uses its current evaluation', async () => {
 vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
 try {
  vi.mocked(assessmentApi).mockClear();
  const plan = roadmap();
  const value = state({ planner: planner({ active: plan, active_review: review(plan) }) });
  value.context.evaluation = { freshness: 'current', processing: 'idle', completeness: 'complete', evaluated_at: null, reasons: [] };
  const pending = Promise.withResolvers<Workspace>();
  api.mockReturnValueOnce(pending.promise).mockResolvedValue(value);
  render(<RoadmapPlanner />);
  act(() => { vi.advanceTimersByTime(10000); window.dispatchEvent(new Event('focus')); });
  expect(api).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve(value));
  expect(screen.getByRole('button', { name: 'Write one tested Python endpoint.' })).toBeVisible();
  expect(assessmentApi).not.toHaveBeenCalled();
  api.mockResolvedValueOnce({ ...value, context: { ...value.context, evaluation: { ...value.context.evaluation, freshness: 'outdated' } } });
  await act(async () => { vi.advanceTimersByTime(10000); });
  expect(api).toHaveBeenCalledTimes(2);
  expect(vi.mocked(assessmentApi).mock.calls.map(([path]) => path)).toEqual(['/current', '/context']);
 } finally { vi.useRealTimers(); }
});

it('shows why the workspace failed to load and recovers on retry', async () => {
 api.mockRejectedValueOnce(new Error('Your plan could not be loaded or saved. Retry to recover your saved work.')).mockResolvedValue(state());
 render(<RoadmapPlanner />);
 expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
 fireEvent.click(screen.getByRole('button', { name: 'Retry loading' }));
 await screen.findByRole('heading', { name: 'Roadmap' });
 expect(screen.queryByRole('alert')).toBeNull();
});
it('reloads the saved roadmap after a Pip action', async () => {
 const before = roadmap();
 const after = roadmap({ assignments: before.assignments.map(item => ({ ...item, task: 'Write a SQL query for the endpoint.' })) });
 api.mockResolvedValueOnce(state({ planner: planner({ active: before, active_review: review(before) }) }))
  .mockResolvedValue(state({ version: 1, planner: planner({ active: after, active_review: review(after) }) }));
 window.history.replaceState({}, '', '/roadmap?view=day&date=2030-01-09');
 render(<RoadmapPlanner />);
 expect(await screen.findByRole('button', { name: 'Write one tested Python endpoint.' })).toBeVisible();
 act(() => emitWorkspaceChanged('roadmap'));
 expect(await screen.findByRole('button', { name: 'Write a SQL query for the endpoint.' })).toBeVisible();
 expect(api.mock.calls.filter(call => call[0] === '/workspace?time_zone=Asia%2FSingapore')).toHaveLength(2);
});
it('keeps the adviser chat open when a task change saves a new roadmap id', async () => {
 const before = roadmap();
 const after = { ...roadmap({ assignments: before.assignments.map(item => ({ ...item, task: 'Write a SQL query for the endpoint.' })) }), id: `${before.id}-edited` };
 api.mockResolvedValueOnce(state({ planner: planner({ active: before, active_review: review(before) }) }))
  .mockResolvedValue(state({ version: 1, planner: planner({ active: after, active_review: review(after) }) }));
 render(<RoadmapPlanner />); await openHelper();
 expect(await screen.findByRole('textbox', { name: 'Ask for a change' })).toBeVisible();
 act(() => emitWorkspaceChanged('roadmap'));
 await waitFor(() => expect(api.mock.calls.filter(call => call[0] === '/workspace?time_zone=Asia%2FSingapore')).toHaveLength(2));
 expect(screen.getByRole('textbox', { name: 'Ask for a change' })).toBeVisible();
});
it('gates missing CV and goal without making model requests', async () => {
 const value = state(); value.context.ready = false; value.context.issues = [{ source: 'cv', message: 'Select an extracted CV.', href: '/cv' }]; api.mockResolvedValue(value);
 render(<RoadmapPlanner />); await screen.findByText('Select an extracted CV.');
 expect(screen.getByRole('link', { name: 'Open CV' })).toHaveAttribute('href', '/cv');
 expect(screen.getByText('Your Career goal is set.')).toBeInTheDocument();
 expect(screen.getByRole('heading', { level: 2, name: 'One stop before your road begins.' })).toBeInTheDocument();
 expect(screen.getByRole('progressbar', { name: 'Ready to plan' })).toHaveAttribute('aria-valuenow', '1');
 expect(screen.getAllByRole('heading', { level: 3 }).slice(0, 3).map(heading => heading.textContent)).toEqual(['Choose your goal', 'Upload your CV', 'Generate your plan']);
 expect(screen.queryByRole('button', { name: 'Chat with Pip' })).toBeNull(); expect(screen.queryByRole('button', { name: 'Create roadmap' })).toBeNull(); expect(api).toHaveBeenCalledTimes(1);
});
it('sends the chat helper message on Enter but keeps Shift+Enter for a new line', async () => {
 api.mockImplementation((path: string) => path === '/messages' ? new Promise(() => {}) : Promise.resolve(state()));
 render(<RoadmapPlanner />); await openHelper(); const input = await screen.findByRole('textbox', { name: 'Answer here' });
 fireEvent.change(input, { target: { value: 'I have six hours a week.' } });
 fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
 expect(api.mock.calls.some(call => call[0] === '/messages')).toBe(false);
 fireEvent.keyDown(input, { key: 'Enter' });
 await waitFor(() => expect(api.mock.calls.find(call => call[0] === '/messages')?.[2]).toMatchObject({ message: 'I have six hours a week.' }));
});
it('retains the next draft during async advice and sends the exact chosen partial flag', async () => {
 let resolveSend: (value: unknown) => void = () => {};
 api.mockImplementation((path: string) => path === '/messages' ? new Promise(resolve => { resolveSend = resolve; }) : Promise.resolve(state()));
 render(<RoadmapPlanner />); await openHelper(); const input = await screen.findByRole('textbox', { name: 'Answer here' });
 fireEvent.change(input, { target: { value: 'I have six hours a week.' } }); fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
 await waitFor(() => expect(input).toHaveValue('')); fireEvent.change(input, { target: { value: 'Keep Saturday free.' } });
 await act(async () => resolveSend({ version: 1, operation: { id: 'saved', status: 'pending' } }));
 await waitFor(() => expect(input).toHaveValue('Keep Saturday free.'));
 expect(api.mock.calls.find(call => call[0] === '/messages')?.[2]).toMatchObject({ message: 'I have six hours a week.', allow_partial_assessment: true });
});
it('labels incomplete research without blocking generation', async () => {
 const value = state(); value.context.research_coverage = 'unavailable'; api.mockResolvedValue(value); render(<RoadmapPlanner />);
 const generate = await screen.findByRole('button', { name: 'Create roadmap' });
 expect(generate).toBeEnabled(); expect(screen.queryByText(/Using available evidence/)).toBeNull();
 expect(screen.queryByRole('checkbox',{name:/Continue with available evidence/})).not.toBeInTheDocument();
 await openHelper(); fireEvent.change(screen.getByRole('textbox', { name: 'Answer here' }), { target: { value: 'Help me plan.' } });
 expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();
});
it('clears private conversation and ignores old responses on account switch', async () => {
 let oldResponse: (value: Workspace) => void = () => {};
 api.mockImplementationOnce(() => new Promise(resolve => { oldResponse = resolve; })).mockResolvedValue(state());
 const view = render(<RoadmapPlanner />); session.account = { id: 'owner-two' }; session.token = 'second-token'; view.rerender(<RoadmapPlanner />);
 await openHelper(); await screen.findByRole('heading', { name: 'Pip' });
 await act(async () => oldResponse(state({ messages: [{ id: 'private', role: 'user', content: 'Private old-owner plans', created_at: '2030-01-01' }] })));
 expect(screen.queryByText('Private old-owner plans')).not.toBeInTheDocument();
});
it('retries a lost-response message using its original mutation identity', async () => {
 let failed = true;
 api.mockImplementation((path: string) => path === '/messages' ? failed ? Promise.reject(new Error('Connection lost.')) : Promise.resolve({ version: 1, operation: null }) : Promise.resolve(state()));
 render(<RoadmapPlanner />); await openHelper(); fireEvent.change(await screen.findByRole('textbox', { name: 'Answer here' }), { target: { value: 'Plan my week.' } });
 fireEvent.click(screen.getByRole('button', { name: 'Send message' })); await screen.findByText('Connection lost.');
 const original = api.mock.calls.find(call => call[0] === '/messages')![2]; failed = false;
 fireEvent.click(screen.getByRole('button', { name: 'Recover sent message' }));
 await waitFor(() => expect(api.mock.calls.filter(call => call[0] === '/messages')).toHaveLength(2));
 expect(api.mock.calls.filter(call => call[0] === '/messages')[1][2]).toEqual(original);
});

it('has no Starting point tab or panel, before or after a roadmap exists', async () => {
 api.mockResolvedValue(state()); const first = render(<RoadmapPlanner />);
 await screen.findByRole('heading', { name: 'Roadmap' });
 expect(screen.queryByRole('tab')).not.toBeInTheDocument(); expect(screen.queryByText('Your starting point')).not.toBeInTheDocument();
 first.unmount();
 const value = state(); const plan = roadmap(); value.planner = planner({ active: plan, active_review: review(plan) });
 api.mockResolvedValue(value); render(<RoadmapPlanner />);
 await screen.findByRole('navigation', { name: 'Roadmap views' });
 expect(screen.queryByRole('tab', { name: 'Starting point' })).not.toBeInTheDocument();
});

it('shows the checklist supplied by the roadmap service', async () => {
 let finish: (value: Workspace) => void = () => {};
 const value = state(); value.planner = planner({ runway: runway({ can_generate: true }) });
 api.mockImplementation((path: string) => path === '/planner/outlines/generate' ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(value));
 render(<RoadmapPlanner />);
 fireEvent.click(await screen.findByRole('button', { name: /^Create roadmap/ }));
 expect(await screen.findByText('Pip is saving your settings before starting the plan.')).toBeVisible();
 await waitFor(() => expect(api).toHaveBeenCalledWith('/planner/outlines/generate', expect.anything(), expect.anything(), undefined, undefined));
 await act(async () => finish({ ...value, version: 1, operation: { id: 'op', status: 'running', stage: 'correcting', kind: 'outline_generate' }, tasks: [
  { id: 'check', label: 'Check your evaluation', status: 'done' },
  { id: 'outline', label: 'Plan each week at a high level', status: 'running', detail: 'Refining the response…' },
 ] }));
 const list = screen.getByRole('list', { name: 'Generating your roadmap tasks' });
 expect(list).toHaveTextContent('Check your evaluation, done');
 expect(screen.getByText('Refining the response…').closest('li')).toHaveAttribute('aria-current', 'step');
});

it('distinguishes an unavailable source check from missing input and retains saved chat', async () => {
 const value = state({ messages: [{ id: 'saved', role: 'assistant', content: 'Your saved advice remains here.', created_at: '2030-01-01' }] });
 value.context.ready = false; value.context.availability = 'unavailable'; api.mockResolvedValue(value);
 render(<RoadmapPlanner />); await openHelper(); await screen.findByText('Your saved advice remains here.');
 expect(screen.getByRole('button', { name: 'Retry source check' })).toBeVisible();
 expect(screen.queryByText('Bring your starting point and direction')).not.toBeInTheDocument();
 expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
});
const adviser = () => screen.queryByRole('region', { name: 'Chat with Pip' });
async function onWideScreen(run: () => Promise<void>) {
 const original = window.matchMedia;
 window.matchMedia = (() => ({ matches: true, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
 try { await run(); } finally { window.matchMedia = original; }
}
it('closes the adviser when the Pip chat opens and keeps it closed after Pip closes', () => onWideScreen(async () => {
 api.mockImplementation(() => Promise.resolve(state()));
 render(<RoadmapPlanner />);
 await screen.findByRole('region', { name: 'Chat with Pip' });
 act(() => setPipChatOpen(true));
 expect(adviser()).toBeNull();
 act(() => setPipChatOpen(false));
 expect(adviser()).toBeNull();
}));
it('does not auto-open the adviser on a Roadmap opened beside the Pip chat', () => onWideScreen(async () => {
 api.mockImplementation(() => Promise.resolve(state()));
 setPipChatOpen(true);
 render(<RoadmapPlanner />);
 await screen.findByRole('heading', { name: 'Roadmap' });
 expect(adviser()).toBeNull();
 act(() => setPipChatOpen(false));
 expect(adviser()).toBeNull();
}));
it('closes the Pip chat when the adviser is asked for', async () => {
 api.mockImplementation(() => Promise.resolve(state()));
 const opened = vi.fn(), stop = onPageSideChatOpened(opened);
 setPipChatOpen(true);
 render(<RoadmapPlanner />); await openHelper();
 expect(await screen.findByRole('region', { name: 'Chat with Pip' })).toBeVisible();
 expect(opened).toHaveBeenCalled();
 stop();
});
it('records the adviser chat with its messages once the reply has loaded', async () => {
 const said = (id: string, role: 'user' | 'assistant', content: string) => ({ id, role, content, created_at: '2030-01-01' });
 let sent = false;
 api.mockImplementation((path: string) => {
  if (path === '/messages') { sent = true; return Promise.resolve({}); }
  return Promise.resolve(state(sent ? { messages: [said('one', 'user', 'Weekends only.'), said('two', 'assistant', 'Noted, weekends.')] } : {}));
 });
 render(<RoadmapPlanner />); await openHelper();
 fireEvent.change(await screen.findByRole('textbox', { name: 'Answer here' }), { target: { value: 'Weekends only.' } });
 fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
 await waitFor(() => expect(record).toHaveBeenCalledWith(expect.objectContaining({ kind: 'roadmap', subject: 'planning',
  messages: [{ role: 'user', content: 'Weekends only.' }, { role: 'pip', content: 'Noted, weekends.' }] }), 'synthetic-token'));
 expect(record).toHaveBeenCalledTimes(1);
});
