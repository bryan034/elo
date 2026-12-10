"use client";
import ReactMarkdown from 'react-markdown';
import { useEffect, useRef } from 'react';
import { SideChatComposer, SideChatHeader, SideChatMessage, SideChatPanel, SideChatReplies, SideChatStatus, SideChatThinking } from '@/components/ui/side-chat';
import { useChatScroll, ChatScrollControl } from '@/features/career/use-chat-scroll';
import type { Workspace } from './types';
import type { PlanField } from './plan-fields';
import { friendlyOperationError } from '@/lib/errors';
import { humaniseText } from '@/lib/format';

const required: { field: PlanField; label: string; question: string; hint: string; starters: string[] }[] = [
 { field: 'start_date', label: 'start date', question: 'When would you like to start?', hint: 'Today works, or pick a later date.', starters: ['I’ll start today.'] },
 { field: 'target_date', label: 'target date or duration', question: 'When would you like to be ready?', hint: 'Give me a date or a length of time, and I’ll fill in your timeline.', starters: ['I want to be ready in 8 weeks.', 'Help me choose a realistic target date.'] },
 { field: 'weekly_minutes', label: 'daily study time', question: 'How many hours a day can you study?', hint: 'A rough number is fine. You can change it in the planner at any time.', starters: ['About an hour a day.', 'Help me find a realistic pace.'] },
 { field: 'blocks', label: 'recurring study blocks', question: 'Which days and times do you usually study?', hint: 'I’ll turn your answer into recurring study blocks.', starters: ['I can study on weekday evenings and Saturday mornings.'] },
 { field: 'learning_focus', label: 'learning focus', question: 'What would you like to focus on?', hint: 'Pick skills from your goal or a style such as interview practice, hands-on projects or courses.', starters: ['Focus on interview practice.', 'Help me choose what to focus on.'] },
];

export function AdviserChat({ workspace, emptyFields, text, setText, partial, setPartial, showPartial, busy, running, frozen, editing, takeFocus, send, retry, close }: {
 workspace: Workspace; emptyFields: PlanField[]; text: string; setText: (value: string) => void; partial: boolean; setPartial: (value: boolean) => void; showPartial: boolean;
 busy: boolean; running: boolean; frozen: boolean; editing: boolean; takeFocus: boolean; send: (message?: string) => void; retry: () => void; close: () => void;
}) {
 const { transcript, resumeFollow, showJump, jumpToLatest, scrollProps } = useChatScroll();
 const input = useRef<HTMLTextAreaElement>(null);
 useEffect(() => { if (takeFocus) input.current?.focus(); }, []);
 const { context } = workspace;
 const failed = workspace.operation?.status === 'failed';
 const missing = required.filter(item => emptyFields.includes(item.field));
 const next = missing[0];
 const ask = (message?: string) => { resumeFollow(); send(message); };
 return <SideChatPanel label="Chat with Pip" onKeyDown={event => { if (event.key === 'Escape') close(); }}>
  <SideChatHeader context={editing ? 'Roadmap changes' : 'Planning'} note={editing ? 'Add or change tasks. You review every change first.' : 'I’ll guide you through the planner and fill it in as we talk.'} onClose={close} />
  {!editing && <SideChatStatus>{missing.length ? <>Still needed: <strong>{missing.map(item => item.label).join(', ')}</strong></> : 'All required details are filled in. Review the planner, then generate your roadmap.'}</SideChatStatus>}
  <div ref={transcript} {...scrollProps} className="adviser-messages" role="log" aria-label="Saved planning messages" aria-live="polite">
   {!workspace.messages.length && <>
    <SideChatMessage from="pip" className="adviser-opening-turn"><div className="adviser-opening"><h3>{editing ? 'What would you like to change?' : next?.question || 'Anything else to add?'}</h3><p>{editing ? 'Tell me what isn’t working and I’ll prepare a preview for you to review.' : next?.hint || 'I can add blackout days and times, your preferred session length or what you’d like to focus on.'}</p>{!editing && next?.field === 'weekly_minutes' && context.planning_defaults.weekly_hours != null && <p>You previously saved {context.planning_defaults.weekly_hours} hours a week. We can use that as a starting point or choose a different pace.</p>}{!editing && next?.field === 'target_date' && context.goal?.job_dates?.map((date, i) => <p key={i}>{date.kind.replaceAll('_', ' ')}: <strong>{date.text}</strong>. We can discuss a target date around this.</p>)}</div></SideChatMessage>
    {!editing && !!next && <SideChatReplies>{next.starters.map(prompt => <button key={prompt} type="button" disabled={!context.ready || busy || running || frozen} onClick={() => ask(prompt)}>{prompt}</button>)}</SideChatReplies>}
   </>}
   {workspace.messages.map(message => <SideChatMessage key={message.id} from={message.role === 'assistant' ? 'pip' : 'you'}><ReactMarkdown components={{ img: () => null, a: ({ children }) => <span>{children}</span> }}>{humaniseText(message.content)}</ReactMarkdown></SideChatMessage>)}
   {running && <SideChatThinking />}
   {failed && workspace.retry_request && <div className="roadmap-notice"><p>{friendlyOperationError(workspace.operation?.error, 'This response could not finish. Your message is saved.')}</p>{!!workspace.operation?.retry_after && <p role="status">Provider capacity: retry in {workspace.operation.retry_after} seconds.</p>}<button className="btn" disabled={busy || !context.ready || !context.model_available || !!workspace.operation?.retry_after} onClick={retry}>{workspace.operation?.error?.code === 'inputs_changed' ? 'Retry with current inputs' : 'Retry saved message'}</button></div>}
  </div>
  <ChatScrollControl visible={showJump} onClick={jumpToLatest} />
  <SideChatComposer id="adviser-message" label={editing ? 'Ask for a change' : 'Answer here'} value={text} onChange={setText} onSend={() => ask()} canSend={!!text.trim() && !frozen} inputRef={input} />
 </SideChatPanel>;
}
