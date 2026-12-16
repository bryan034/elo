import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Session, Workspace } from '@/features/roadmap/types';
import { planner, review, roadmap, workspace } from '../../../tests/fixtures/roadmap-workspace';
import { useCalendarTaskEditor } from './calendar-task-editor';

const today = '2030-01-09';
const date = '2030-01-29';
const slot = { time: '10:15', minutes: 45 };
const plan = roadmap();
const initial = workspace({ version: 4, planner: planner({
 active: plan, active_review: review(plan), active_sessions: [],
}) });

function Calendar({ value = initial, token = 'calendar-test', timed = true }: {
 value?: Workspace;
 token?: string;
 timed?: boolean;
}) {
 const { startNew, canAdd, dialog } = useCalendarTaskEditor({
  token, workspace: value, sessions: value.planner.active_sessions ?? [], today, nowMinute: 16 * 60,
 });
 return <>
  <button type="button" disabled={!canAdd} onClick={() => startNew(timed ? date : today, timed ? slot : undefined)}>New Calendar task</button>
  {dialog}
 </>;
}

const open = () => {
 fireEvent.click(screen.getByRole('button', { name: 'New Calendar task' }));
 return within(screen.getByRole('dialog', { name: 'New task' }));
};
const fill = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Add task' }));
const added = () => waitFor(() => expect(screen.queryByRole('dialog', { name: 'New task' })).not.toBeInTheDocument());
const addUrl = '/api/v1/roadmaps/planner/sessions/add';

afterEach(() => vi.unstubAllGlobals());

it('opens the shared editor for a selected slot and saves all task details through Roadmap', async () => {
 const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json(initial));
 vi.stubGlobal('fetch', fetch);
 const changed = vi.fn();
 const listener = new AbortController();
 window.addEventListener('elo:workspace-changed:roadmap', changed, { signal: listener.signal });

 render(<Calendar />);
 const form = open();
 expect(form.getByRole('button', { name: /^Date:.*29 Jan/ })).toBeVisible();
 expect(form.getByRole('group', { name: 'Time: 10:15 AM to 11:00 AM' })).toBeVisible();
 expect(form.getByRole('button', { name: /^Duration: 45m/ })).toBeVisible();
 fill(form.getByLabelText('Task name'), ' Practise Python routing ');
 const skills = form.getByRole('combobox', { name: 'Skills it works on' });
 fill(skills, 'Python');
 fireEvent.keyDown(skills, { key: 'Enter' });
 fill(form.getByLabelText('Step 1'), ' Add a route ');
 fireEvent.click(form.getByRole('button', { name: '+ Add resource' }));
 fill(form.getByLabelText('Resource name 1'), 'Routing guide');
 fill(form.getByLabelText('Resource link 1'), 'https://docs.example.test/routing');
 fill(form.getByLabelText(/Done when/), ' The test passes ');
 const notes = form.getByRole('textbox', { name: 'Notes for the new task' });
 notes.textContent = 'Try the empty response case.';
 fireEvent.input(notes);
 submit();
 await added();
 listener.abort();

 expect(fetch).toHaveBeenCalledTimes(1);
 const [url, init] = fetch.mock.calls[0];
 expect(url).toBe(addUrl);
 expect(init?.method).toBe('POST');
 expect(new Headers(init?.headers).get('X-Elo-Session')).toBe('calendar-test');
 expect(JSON.parse(String(init?.body))).toEqual({
  mutation_id: expect.any(String), expected_version: 4, allow_overlap: false,
  session: {
   title: 'Practise Python routing', completion_criterion: 'The test passes', skills: ['Python'],
   date, start_time: '10:15', duration_minutes: 45, steps: ['Add a route'],
   materials: [{ name: 'Routing guide', url: 'https://docs.example.test/routing' }],
   notes: { blocks: [{ type: 'paragraph', runs: [{ text: 'Try the empty response case.' }] }] },
  },
 });
 expect(changed).toHaveBeenCalledTimes(1);
});

it('refreshes the version and scheduling context after a conflict while keeping the draft', async () => {
 const existing: Session = {
  id: 'existing', task_id: 'existing-task', title: 'Read the routing guide', instructions: '', completion_criterion: '',
  date, start_time: slot.time, duration_minutes: 30, status: 'scheduled', missed: false, origin: 'user',
  kind: 'study', milestone_key: null, skills: [],
 };
 const latest = { ...initial, version: 5, planner: { ...initial.planner, active_sessions: [existing] } };
 const fetch = vi.fn<typeof globalThis.fetch>()
  .mockResolvedValueOnce(Response.json({ code: 'conflict', detail: 'Your workspace changed. Reload before saving.' }, { status: 409 }))
  .mockResolvedValueOnce(Response.json(latest))
  .mockResolvedValueOnce(Response.json({ ...latest, version: 6 }));
 vi.stubGlobal('fetch', fetch);

 render(<Calendar />);
 const form = open();
 fill(form.getByLabelText('Task name'), 'Practise Python routing');
 submit();
 expect(await form.findByRole('alert')).toHaveTextContent('Your roadmap was refreshed');
 expect(form.getByLabelText('Task name')).toHaveValue('Practise Python routing');
 expect(form.getByText(/Overlaps “Read the routing guide”/)).toBeVisible();
 expect(fetch.mock.calls[1][0]).toMatch(/^\/api\/v1\/roadmaps\/workspace\?/);
 submit();
 await added();

 const first = JSON.parse(String(fetch.mock.calls[0][1]?.body));
 const second = JSON.parse(String(fetch.mock.calls[2][1]?.body));
 expect(fetch.mock.calls[2][0]).toBe(addUrl);
 expect(second).toMatchObject({ session: first.session, expected_version: 5, allow_overlap: true });
 expect(second.mutation_id).not.toBe(first.mutation_id);
});

it('retries the original write after a lost response even when Calendar has received a newer version', async () => {
 const fetch = vi.fn<typeof globalThis.fetch>()
  .mockRejectedValueOnce(new TypeError('Connection closed'))
  .mockResolvedValueOnce(Response.json({ ...initial, version: 5 }));
 vi.stubGlobal('fetch', fetch);

 const { rerender } = render(<Calendar timed={false} />);
 const form = open();
 expect(form.getByRole('group', { name: 'Time: 7:00 PM to 7:30 PM' })).toBeVisible();
 fill(form.getByLabelText('Task name'), 'Review Python routing');
 submit();
 expect(await form.findByRole('alert')).toHaveTextContent('Couldn’t confirm that your task was added');
 rerender(<Calendar value={{ ...initial, version: 5 }} timed={false} />);
 submit();
 await added();

 expect(fetch.mock.calls.map(call => call[0])).toEqual([addUrl, addUrl]);
 expect(fetch.mock.calls[1][1]?.body).toBe(fetch.mock.calls[0][1]?.body);
});

it.each(['pending', 'running'] satisfies NonNullable<Workspace['operation']>['status'][])('disables task creation while generation is %s', status => {
 render(<Calendar value={{ ...initial, operation: { id: 'generation', stage: 'week', status } }} />);
 expect(screen.getByRole('button', { name: 'New Calendar task' })).toBeDisabled();
});

it('clears an open draft when the session changes', () => {
 const { rerender } = render(<Calendar />);
 fill(open().getByLabelText('Task name'), 'Write a Python handler');
 rerender(<Calendar token="another-account" />);
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
 expect(open().getByLabelText('Task name')).toHaveValue('');
});

it('keeps edits until the user confirms discarding a task', () => {
 render(<Calendar />);
 const form = open();
 fill(form.getByLabelText('Task name'), 'Write a Python handler');
 fireEvent.click(form.getByRole('button', { name: 'Cancel' }));
 const confirmation = () => within(screen.getByRole('alertdialog', { name: 'Discard this task?' }));
 fireEvent.click(confirmation().getByRole('button', { name: 'Keep editing' }));
 expect(form.getByLabelText('Task name')).toHaveValue('Write a Python handler');
 fireEvent.click(form.getByRole('button', { name: 'Cancel' }));
 fireEvent.click(confirmation().getByRole('button', { name: 'Discard task' }));
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('ignores a completed write after the account changes', async () => {
 let finish: (response: Response) => void = () => {};
 const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() => new Promise(resolve => { finish = resolve; }));
 vi.stubGlobal('fetch', fetch);
 const changed = vi.fn();
 window.addEventListener('elo:workspace-changed:roadmap', changed);
 try {
  const { rerender } = render(<Calendar />);
  fill(open().getByLabelText('Task name'), 'Write a Python handler');
  submit();
  rerender(<Calendar token="another-account" />);
  fill(open().getByLabelText('Task name'), 'Review SQL joins');
  await act(async () => finish(Response.json(initial)));
  expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(screen.getByLabelText('Task name')).toHaveValue('Review SQL joins');
  expect(changed).not.toHaveBeenCalled();
 } finally {
  window.removeEventListener('elo:workspace-changed:roadmap', changed);
 }
});

it('still adds a task when the roadmap is out of date for a new goal', async () => {
 const outdated = workspace({ version: 4, planner: planner({
  active: plan, active_review: review(plan), active_sessions: [], outdated: 'goal', goal_alignment: { status: 'misaligned', changes: [] },
 }) });
 const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json(outdated));
 vi.stubGlobal('fetch', fetch);
 render(<Calendar value={outdated} />);
 const form = open();
 fill(form.getByLabelText('Task name'), 'Own practice');
 submit();
 await added();
 expect(fetch.mock.calls[0][0]).toBe(addUrl);
});
