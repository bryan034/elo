import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { onPageSideChatOpened, setPipChatOpen } from '@/components/layout/pip-chat-events';
import { skillChat } from '@/lib/api/assessment';
import { savePipChatRecord } from '@/lib/api/career';
import type { Comparison } from './comparison';
import { TalkItThrough } from './talk-it-through';

vi.mock('@/lib/api/assessment', async original => ({ ...await original<typeof import('@/lib/api/assessment')>(), skillChat: vi.fn(), skillChatHistory: vi.fn(async () => ({ turns: [] })) }));
vi.mock('@/lib/api/career', async original => ({ ...await original<typeof import('@/lib/api/career')>(), savePipChatRecord: vi.fn() }));

const skill = { key: 'sql', name: 'SQL', level: 4, target: 7, tasks: [] };
const show = (onClose = vi.fn()) => render(<TalkItThrough skill={skill} onClose={onClose} token="synthetic-session" comparison={{} as Comparison} />);

it('replaces the Pip chat when opened and closes when the Pip chat opens', () => {
 const opened = vi.fn(), stop = onPageSideChatOpened(opened), close = vi.fn();
 show(close);
 expect(opened).toHaveBeenCalled();
 act(() => setPipChatOpen(true));
 expect(close).toHaveBeenCalledTimes(1);
 setPipChatOpen(false);
 stop();
});

it('records the conversation with its messages', async () => {
 vi.mocked(skillChat).mockResolvedValue({ reply: 'Your CV shows one query.', evidence: null });
 show();
 await waitFor(() => expect(screen.queryByText('Loading your conversation…')).toBeNull());
 fireEvent.change(screen.getByRole('textbox', { name: 'Your message' }), { target: { value: 'Why?' } });
 fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
 await waitFor(() => expect(savePipChatRecord).toHaveBeenCalledWith(expect.objectContaining({ kind: 'skill', subject: 'SQL',
  messages: [{ role: 'user', content: 'Why?' }, { role: 'pip', content: 'Your CV shows one query.' }] }), 'synthetic-session'));
 expect(savePipChatRecord).toHaveBeenCalledTimes(1);
});
