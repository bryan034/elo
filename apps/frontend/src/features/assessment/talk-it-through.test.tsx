import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { recordPipChat } from '@/components/layout/pip-chat-events';
import { skillChat, skillChatHistory } from '@/lib/api/assessment';
import type { Comparison } from './comparison';
import { TalkItThrough } from './talk-it-through';

vi.mock('@/lib/api/assessment', async original => ({ ...await original<typeof import('@/lib/api/assessment')>(), skillChat: vi.fn(), skillChatHistory: vi.fn() }));
vi.mock('@/components/layout/pip-chat-events', async original => ({ ...await original<typeof import('@/components/layout/pip-chat-events')>(), recordPipChat: vi.fn() }));

test('Pip history only receives saved Skills Helper turns, even after another reply or closing during a check', async () => {
 vi.mocked(skillChatHistory).mockResolvedValue({turns: []});
 vi.mocked(skillChat)
  .mockResolvedValueOnce({reply: 'Outside scope', evidence: null})
  .mockResolvedValueOnce({reply: 'Practise joins', evidence: null, saved: true})
  .mockRejectedValueOnce(new Error('Temporarily unavailable'))
  .mockResolvedValueOnce({reply: 'Use two tables', evidence: null, saved: true})
  .mockImplementationOnce(() => new Promise(() => {}));
 const view = render(<TalkItThrough skill={{key: 'sql', name: 'SQL', tasks: [], level: null, target: null}}
  token="synthetic" comparison={{} as Comparison} onClose={vi.fn()} />);
 function send(value: string) {
  fireEvent.change(screen.getByRole('textbox', {name: 'Your message'}), {target: {value}});
  fireEvent.click(screen.getByRole('button', {name: 'Send message'}));
 }
 send('Blocked question');
 expect(await screen.findByText('Outside scope')).toBeVisible();
 expect(recordPipChat).not.toHaveBeenCalled();
 send('What should I practise?');
 await waitFor(() => expect(recordPipChat).toHaveBeenCalledTimes(1));
 expect(vi.mocked(recordPipChat).mock.calls[0][1].messages).toEqual([
  {role: 'user', content: 'What should I practise?'}, {role: 'pip', content: 'Practise joins'},
 ]);
 send('How can I start?');
 const retry = await screen.findByRole('button', {name: 'Try again'});
 expect(recordPipChat).toHaveBeenCalledTimes(1);
 fireEvent.click(retry);
 await waitFor(() => expect(recordPipChat).toHaveBeenCalledTimes(2));
 expect(vi.mocked(recordPipChat).mock.calls[1][1].messages).toEqual([
  {role: 'user', content: 'What should I practise?'}, {role: 'pip', content: 'Practise joins'},
  {role: 'user', content: 'How can I start?'}, {role: 'pip', content: 'Use two tables'},
 ]);
 send('Still pending');
 view.unmount();
 expect(recordPipChat).toHaveBeenCalledTimes(2);
});
