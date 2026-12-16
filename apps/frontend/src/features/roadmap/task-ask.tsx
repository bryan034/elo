"use client";
import { useEffect, useRef, useState } from 'react';
import { ChatLog } from '@/components/ui/use-chat-scroll';
import { SideChatComposer, SideChatHeader, SideChatMessage, SideChatPanel, SideChatReplies, SideChatThinking } from '@/components/ui/side-chat';
import { notifyPageSideChatOpened, recordPipChat } from '@/components/layout/pip-chat-events';
import { useProfile } from '@/features/profile/profile-provider';
import type { TaskAskTurn } from '@/lib/api/roadmap';
import { friendlyError } from '@/lib/errors';
import type { RoadmapActions } from './day-list';
import type { Session } from './types';

const SUGGESTIONS = ['What does this task do?', 'Where should I start?'];
const QUESTION_LIMIT = 1000;
const HISTORY_LIMIT = 11;

export function TaskAsk({ session, actions, onClose }: { session: Session; actions: RoadmapActions; onClose: () => void }) {
 const [turns, setTurns] = useState<TaskAskTurn[]>([]);
 const [text, setText] = useState('');
 const [busy, setBusy] = useState(false);
 const [problem, setProblem] = useState('');
 const input = useRef<HTMLTextAreaElement>(null);
 const log = useRef<HTMLDivElement>(null);
 const open = useRef(true);
 const [chat] = useState(() => `${session.id.slice(0, 120)}:${Date.now()}`);
 const { token } = useProfile();

 useEffect(() => {
  open.current = true;
  notifyPageSideChatOpened();
  input.current?.focus();
  return () => { open.current = false; };
 }, []);
 useEffect(() => { const node = log.current; if (node) node.scrollTop = node.scrollHeight; }, [turns, busy, problem]);

 async function send(history: TaskAskTurn[]) {
  setTurns(history); setBusy(true); setProblem('');
  try {
   const recent = history.slice(-HISTORY_LIMIT).map(turn => ({ ...turn, content: turn.content.slice(0, 2000) }));
   const { reply } = await actions.askTask(session, recent);
   const answered: TaskAskTurn[] = [...history, { role: 'pip', content: reply }];
   if (token) void recordPipChat(token, { kind: 'task', subject: chat, title: `Ask Pip: ${session.title}`, messages: answered });
   if (open.current) setTurns(answered);
  } catch (cause) {
   if (open.current) setProblem(friendlyError(cause, 'Pip couldn’t reply just now. Try again.') ?? '');
  } finally {
   if (open.current) setBusy(false);
  }
 }
 function ask(question: string) {
  const value = question.trim();
  if (!value || busy) return;
  setText('');
  const answered = turns.at(-1)?.role === 'user' ? turns.slice(0, -1) : turns;
  void send([...answered, { role: 'user', content: value }]);
 }
 const suggestions = SUGGESTIONS.filter(question => !turns.some(turn => turn.content === question));

 return <SideChatPanel label="Ask Pip about this task" onSwipeClose={onClose} overlay onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
  <SideChatHeader context={session.title} contextIsTitle onClose={onClose} />
  <ChatLog layout="side" label="Messages about this task" live="polite" logRef={log}>
   <SideChatMessage from="pip">What would you like to know about <strong>{session.title}</strong>?</SideChatMessage>
   {turns.map((turn, index) => <SideChatMessage key={index} from={turn.role === 'pip' ? 'pip' : 'you'}>{turn.content}</SideChatMessage>)}
   {busy && <SideChatThinking />}
   {problem && <>
    <p className="side-chat-note alert" role="alert">{problem}</p>
    <SideChatReplies><button type="button" className="solid" onClick={() => void send(turns)}>Try again</button></SideChatReplies>
   </>}
   {!busy && suggestions.length > 0 && <SideChatReplies>{suggestions.map(question => <button key={question} type="button" onClick={() => ask(question)}>{question}</button>)}</SideChatReplies>}
  </ChatLog>
  <SideChatComposer id={`ask-${session.id}`} label="Your question about this task" value={text} onChange={setText} onSend={() => ask(text)} canSend={!!text.trim() && !busy} maxLength={QUESTION_LIMIT} inputRef={input} />
 </SideChatPanel>;
}
