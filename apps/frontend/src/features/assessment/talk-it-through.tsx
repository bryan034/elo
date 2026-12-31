"use client";
import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { FreeTimes, Workspace } from '@/features/roadmap/types';
import { reevaluateSkill, reevaluateSkillGroup, skillChat, skillChatHistory, type NextStep, type SkillChatEntry, type SkillChatReply, type EvidenceTarget } from '@/lib/api/assessment';
import { cvApi } from '@/lib/api/cv';
import { roadmapApi } from '@/lib/api/roadmap';
import { loadRoadmap } from '@/lib/api/workspace-summary';
import { errorText } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import { notifyPageSideChatOpened, onPipChatShown, recordPipChat } from '@/components/layout/pip-chat-events';
import { ChatLog } from '@/components/ui/use-chat-scroll';
import { SideChatComposer, SideChatHeader, SideChatMessage, SideChatPanel, SideChatReplies, SideChatStatus, SideChatThinking } from '@/components/ui/side-chat';
import { announceInputsChanged, type Comparison } from './comparison';
import { formatLevel, levelText, ratingExplanation } from './levels';
import { NextStepNote } from './next-step';

export type TalkSkill = {
 key: string; name: string; canonicalId?: string | null;
 level: number | null; target: number | null; estimated?: boolean;
 nextStep?: NextStep | null; practicePoints?: number; assessedLevel?: number | null;
 meaning?: string | null;
 sources?: string[];
 note?: string | null;
 tasks: { name: string; reason: string }[];
 subSkills?: { name: string; canonicalId?: string | null }[];
};
type Props = {
 skill: TalkSkill | null; onClose: () => void; token?: string; comparison: Comparison;

 mode?: 'talk' | 'build'; onRoadmapChanged?: () => void;
};
type Message = { id: number; kind: 'elo' | 'me' | 'task' | 'alert' | 'result' | 'wait'; body: ReactNode; text?: string; localOnly?: boolean };
type Reply = { label: string; solid?: boolean; href?: string; run?: () => void; retry?: boolean };

const THINKING = 'Thinking…';
const words = (value: string) => value.trim().split(/\s+/).filter(Boolean);
export function ratingReason(skill: Pick<TalkSkill, 'name' | 'level' | 'sources' | 'note' | 'estimated' | 'assessedLevel'>) {
 if (skill.note && words(skill.note).length < 20) return skill.note;
 if (skill.level == null) return 'I couldn’t find enough in your CV to rate this.';
 if (skill.assessedLevel === null) return 'Completing roadmap tasks gave you a starting level.';
 const base = `${skill.estimated ? 'Estimated at' : 'Rated'} ${formatLevel(skill.assessedLevel ?? skill.level)} out of 10 based on`, sources = (skill.sources ?? []).filter(Boolean);
 if (!sources.length) return `${base} your CV and review answers.`;
 const room = 19 - words(base).length;
 const both = sources.length > 1 ? `${sources[0]} and ${sources[1]}` : '';
 const named = both && words(both).length <= room ? both : words(sources[0]).slice(0, room).join(' ');
 return `${base} ${named}.`;
}
const taskTitle = (value: string) => value.trim().split(/\s+/).slice(0, 19).join(' ').slice(0, 160);
const levelName = (level: number | null) => level == null ? 'Not rated' : formatLevel(level);
export const levelChange = (name: string, before: number | null, after: number | null) =>
 before === after ? null : `${name}: ${levelName(before)} → ${levelName(after)}`;
export const GOAL_REACHED = 'Good job! Goal has been reached. Keep practicing to close the gap even further.';
export function understanding(explanation: string, level: number | null, target: number | null | undefined, step?: NextStep | null) {
 const text = ratingExplanation(explanation);
 if (level != null && target != null && level >= target) return `${text} ${GOAL_REACHED}`;
 return step ? `${text} To reach ${formatLevel(step.level)}: ${step.message}` : text;
}
function recordedTurns(messages: Message[]) {
 return messages.flatMap(message => message.localOnly || message.kind === 'alert' || message.kind === 'wait' ? []
  : [{ role: message.kind === 'me' ? 'user' as const : 'pip' as const, content: message.text ?? String(message.body) }]);
}
function savedMessages(name: string, target: number | null, turns: SkillChatEntry[]): Message[] {
 return turns.flatMap((turn, index): Message[] => {
  const id = -(turns.length - index) * 3;
  if (turn.role === 'person') return [{ id, kind: 'me', body: turn.text }];
  if (turn.level) {
   const change = levelChange(name, turn.level.before, turn.level.after);
   return [...(change ? [{ id, kind: 'result' as const, body: change }] : []), { id: id + 1, kind: 'elo', body: understanding(turn.text, turn.level.after, target) }];
  }
  return turn.evidence ? [] : [{ id, kind: 'elo', body: turn.text }];
 });
}

export function TalkItThrough(props: Props) {
 const { skill, onClose } = props;
 const close = useRef<HTMLButtonElement>(null), drawer = useRef<HTMLElement>(null), opener = useRef<HTMLElement | null>(null);
 const closing = useRef(onClose);
 closing.current = onClose;
 const open = !!skill;
 useLayoutEffect(() => {
  if (!open) return;
  opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  notifyPageSideChatOpened();
  const stopWatchingPip = onPipChatShown(() => closing.current());
  const timer = setTimeout(() => { if (!drawer.current?.contains(document.activeElement)) close.current?.focus(); }, 60);
  const key = (event: KeyboardEvent) => { if (event.key === 'Escape') closing.current(); };
  document.addEventListener('keydown', key);
  return () => { clearTimeout(timer); stopWatchingPip(); document.removeEventListener('keydown', key); opener.current?.focus(); };
 }, [open]);
 if (!skill) return null;
 return <SideChatPanel label={`Chat with Pip about ${skill.name}`} panelRef={drawer} onSwipeClose={onClose}>
  <SideChatHeader context={props.mode === 'build' ? 'Practice' : 'Skill rating'} note="Ask why, or tell me what you know. Everything you add stays yours to change." onClose={onClose} closeRef={close}/>
  <SideChatStatus><strong>{skill.name}</strong> · {levelText(skill.level, skill.target)}</SideChatStatus>
  <Conversation key={skill.key} {...props} skill={skill}/>
 </SideChatPanel>;
}

function Conversation({ skill, onClose, token, mode, onRoadmapChanged }: Props & { skill: TalkSkill }) {
 const [messages, setMessages] = useState<Message[]>([]), [past, setPast] = useState<Message[] | null>(token ? null : []);
 const [replies, setReplies] = useState<Reply[]>([]);
 const [unfinished, setUnfinished] = useState<SkillChatEntry[]>([]);
 const names = skill.subSkills?.length ? skill.subSkills.map(item => item.name) : [skill.name];
 const [draft, setDraft] = useState(''), [busy, setBusy] = useState(false);
 const next = useRef(0);
 const lifetime = useRef(new AbortController()), list = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null);
 useEffect(() => { if (lifetime.current.signal.aborted) lifetime.current = new AbortController(); return () => lifetime.current.abort(); }, []);
 useEffect(() => {
  if (!token) return;
  const signal = lifetime.current.signal;
  skillChatHistory(token, { name: skill.name, canonical_skill_id: skill.canonicalId ?? null }, signal)
   .then(saved => {
    if (signal.aborted) return;
    setPast(savedMessages(skill.name, skill.target, saved.turns));
    setUnfinished(saved.turns.filter(turn => turn.evidence && turn.evidence_targets?.some(target => !target.confirmed)
     && turn.evidence_targets.length === names.length && names.every(name => turn.evidence_targets?.some(target => target.name === name))));
   })
   .catch(() => { if (!signal.aborted) setPast([{ id: -1, kind: 'alert', body: 'Your earlier messages couldn’t be loaded. You can keep talking.' }]); });
 }, []);
 const push = (kind: Message['kind'], body: ReactNode, text?: string, localOnly = false) => {
  const id = next.current++;
  setMessages(all => [...all.filter(item => item.kind !== 'wait'), { id, kind, body, text, localOnly }]);
  return id;
 };
 useEffect(() => { const node = list.current; if (node) node.scrollTop = node.scrollHeight; }, [past, messages, replies]);
 useEffect(() => { if (mode !== 'build') input.current?.focus(); }, [mode]);
 useEffect(() => { if (mode === 'build') build('Help me build it');  }, []);
 const talked = useRef(false), recorded = useRef(''), turns = useRef<ReturnType<typeof recordedTurns>>([]);
 turns.current = recordedTurns([...(past ?? []), ...messages]);
 function record() {
  const content = JSON.stringify(turns.current);
  if (!token || !talked.current || content === recorded.current) return;
  recorded.current = content;
  void recordPipChat(token, { kind: 'skill', subject: skill.name, title: `${skill.name} · ${mode === 'build' ? 'Practice' : 'Skill rating'}`, messages: turns.current });
 }
 const remember = () => { talked.current = true; };
 useEffect(() => { if (!busy && past !== null) record(); }, [past, messages, busy]);
 useEffect(() => () => record(), []);

 async function share(what: string, retryId?: number) {
  if (!token || busy) return;
  const id = retryId ?? push('me', what, undefined, true);
  setDraft(''); setReplies(all => all.filter(reply => !reply.retry)); setBusy(true); push('wait', THINKING);
  const signal = lifetime.current.signal;
  let answer: SkillChatReply;
  try {
   answer = await skillChat(token, { name: skill.name, canonical_skill_id: skill.canonicalId ?? null, message: what, ...(skill.subSkills?.length ? { target_names: names } : {}) }, signal);
   if (signal.aborted) return;
   if (answer.saved === true) {
    setMessages(all => all.map(item => item.id === id ? { ...item, localOnly: false } : item));
    remember();
   }
  } catch (cause) {
   if (!signal.aborted) {
    push('alert', errorText(cause, 'Pip couldn’t reply just now. Try again.'));
    setReplies(all => [...all, { label: 'Try again', solid: true, retry: true, run: () => void share(what, id) }]); setBusy(false);
   }
   return;
  }
  if (answer.evidence) await saveEvidence(answer.evidence, answer.evidence_targets?.length
   ? answer.evidence_targets : names.map(name => ({ name, mutation_id: crypto.randomUUID(), confirmed: false })));
  else { push('elo', answer.reply, undefined, answer.saved !== true); setBusy(false); }
 }

 async function saveEvidence(evidence: string, targets: EvidenceTarget[]) {
  if (!token || targets.length !== names.length || !names.every(name => targets.some(target => target.name === name))) {
   push('alert', 'The skill list changed. Reopen the helper and try again.'); setBusy(false); return;
  }
  const signal = lifetime.current.signal, before = skill.level;
  setReplies(all => all.filter(reply => !reply.retry)); setBusy(true);
  push('wait', THINKING);
  const remaining = targets.filter(target => !target.confirmed);
  const saved = new Set(targets.filter(target => target.confirmed).map(target => target.mutation_id));
  try {
   for (const target of remaining) {
    const current = await cvApi.declarations(token, signal);
    const match = current.declarations.find(item => item.name.trim().toLowerCase() === target.name.trim().toLowerCase());
    if (match && (match.description === evidence || match.contributions?.some(entry => entry.description === evidence))) {
     saved.add(target.mutation_id);
     continue;
    }
    await cvApi.addDeclaration({ expected_version: current.version, mutation_id: target.mutation_id, name: match?.name ?? target.name, description: evidence.slice(0, 2000), mode: match ? 'attach' : 'new', ...(match ? { attach_to_id: match.id } : {}) }, token, signal);
    if (signal.aborted) return;
    saved.add(target.mutation_id);
   }
  } catch (cause) {
   if (!signal.aborted) {
    const progress = saved.size ? saved.size + ' of ' + targets.length + ' skills saved. ' : '';
    push('alert', progress + errorText(cause, 'Your answer could not be saved. Try again.'));
    setReplies(all => [...all, { label: 'Try saving again', solid: true, retry: true, run: () => void saveEvidence(evidence, targets.map(target => ({ ...target, confirmed: saved.has(target.mutation_id) }))) }]); setBusy(false);
   }
   return;
  }
  try {
   const identity = { name: skill.name, canonical_skill_id: skill.canonicalId ?? null };
   if (skill.subSkills?.length) {
    const result = await reevaluateSkillGroup(token, { ...identity, sub_skills: skill.subSkills.map(item => ({ name: item.name, canonical_skill_id: item.canonicalId ?? null })) }, signal);
    if (signal.aborted) return;
    const change = levelChange(skill.name, result.level_before ?? before, result.level_after);
    if (change) push('result', change);
    for (const item of result.sub_skills) push('result', `${item.name}: ${levelName(item.competence_score)}`);
    push('elo', understanding(result.sub_skills.map(item => ratingExplanation(item.explanation)).join(' '), result.level_after, result.required_score ?? skill.target, result.sub_skills.find(item => item.next_step)?.next_step));
   } else {
    const result = await reevaluateSkill(token, identity, signal);
    if (signal.aborted) return;
    const after = result.skill.competence_score, change = levelChange(skill.name, before, after);
    if (change) push('result', change);
    push('elo', understanding(result.skill.explanation, after, result.skill.required_score ?? skill.target, result.skill.next_step));
   }
  } catch (cause) {
   if (!signal.aborted) push('alert', cause && typeof cause === 'object' && 'status' in cause && cause.status === 409
    ? 'Your answer is saved. Your level updates the next time your skills are evaluated.'
    : errorText(cause, 'Your answer is saved, but your level couldn’t be checked just now. It updates the next time your skills are evaluated.'));
  } finally { if (!signal.aborted) { setBusy(false); announceInputsChanged(); } }
 }

 function build(label: string) {
  push('me', label); setReplies([]); remember();
  if (!skill.tasks.length) {
   push('elo', 'I don’t have a specific task saved for this skill yet. Your roadmap plans practice for every skill below its target.');
   setReplies([{ label: 'Open roadmap', solid: true, href: '/roadmap' }, { label: 'Close', run: onClose }]);
   return;
  }
  offer(0);
 }
 function offer(index: number) {
  const task = skill.tasks[index % skill.tasks.length];
  push('elo', index === 0 ? 'Here’s one task that would show it:' : 'Here’s another one:');
  push('task', <><b>{task.name}</b>{task.reason}<br/><span className="plus">Builds {skill.name}</span></>, `${task.name}: ${task.reason}`);
  setReplies([
   { label: 'Add to my roadmap', solid: true, run: () => { push('me', 'Add to my roadmap'); void add(index); } },
   ...(skill.tasks.length > 1 ? [{ label: 'Suggest something else', run: () => { push('me', 'Suggest something else'); offer(index + 1); } }] : []),
  ]);
 }
 async function add(index: number) {
  if (!token) return;
  const task = skill.tasks[index % skill.tasks.length], signal = lifetime.current.signal;
  setReplies([]); setBusy(true);
  try {
   const workspace = await loadRoadmap(token, signal);
   if (!workspace.planner.active) {
    push('elo', 'You don’t have a roadmap yet. Generate one and I’ll include this skill.');
    setReplies([{ label: 'Generate roadmap', solid: true, href: '/roadmap' }, { label: 'Close', run: onClose }]);
    return;
   }
   const minutes = workspace.planner.config.preferred_session_minutes || 60;
   const free = await roadmapApi<FreeTimes>('/planner/sessions/free-times', token, { duration_minutes: minutes }, signal);
   const day = free.days.find(item => item.starts.length > 0);
   const date = day?.date ?? free.today, time = day?.starts[0] ?? null;
   await roadmapApi<Workspace>('/planner/sessions/add', token, { expected_version: free.version, mutation_id: crypto.randomUUID(), allow_overlap: false,
    session: { title: taskTitle(task.name), completion_criterion: task.reason.slice(0, 4000), skills: [skill.name.slice(0, 160)], date, start_time: time, duration_minutes: minutes } }, signal);
   if (signal.aborted) return;
   push('elo', `Added to your roadmap for ${formatDate(date)}${time ? `, ${time}` : ''}. You can move it there.`);
   setReplies([{ label: 'Close', solid: true, run: onClose }, { label: 'Open roadmap', href: '/roadmap' }]);
   onRoadmapChanged?.();
  } catch (cause) {
   if (!signal.aborted) { push('alert', errorText(cause, 'The task could not be added to your roadmap. Try again.')); setReplies([{ label: 'Try again', solid: true, run: () => void add(index) }, { label: 'Close', run: onClose }]); }
  } finally { if (!signal.aborted) setBusy(false); }
 }

 function send() {
  const value = draft.trim();
  if (value && !busy) void share(value);
 }
 return <>
  <ChatLog layout="side" label="Messages with Pip" logRef={list}>
   <SideChatMessage from="pip" className="adviser-opening-turn"><div className="adviser-opening">
    <h3>{skill.level == null ? `Why isn’t ${skill.name} rated?` : `Why is ${skill.name} ${skill.estimated ? 'estimated at' : 'rated'} ${formatLevel(skill.level)} out of 10?`}</h3>
    <p>{ratingReason(skill)}{skill.target != null ? ` Target: ${formatLevel(skill.target)}.` : ''}</p>
    <NextStepNote step={skill.nextStep} points={skill.practicePoints}/>
    {skill.subSkills?.length ? <>
     <p><b>This skill covers:</b></p>
     <ul>{skill.subSkills.map(item => <li key={item.canonicalId ?? item.name}>{item.name}</li>)}</ul>
     <p><b>Ask me why</b>, or explain what you understand about {skill.name} in your own words, based on these sub-skills.</p>
    </> : <p><b>Ask me why</b>, or explain what you understand about {skill.name} in your own words.</p>}
   </div></SideChatMessage>
   {past === null && <p className="side-chat-note" role="status">Loading your conversation…</p>}
   {[...(past ?? []), ...messages].map(message => message.kind === 'result' ? <p key={message.id} className="side-chat-note">{message.body}</p>
    : message.kind === 'alert' ? <p key={message.id} className="side-chat-note alert" role="alert">{message.body}</p>
    : message.kind === 'task' ? <div key={message.id} className="side-chat-task">{message.body}</div>
    : message.kind === 'wait' ? (message.body === THINKING ? <SideChatThinking key={message.id}/> : <SideChatMessage key={message.id} from="pip" status>{message.body}</SideChatMessage>)
    : <SideChatMessage key={message.id} from={message.kind === 'elo' ? 'pip' : 'you'}>{message.body}</SideChatMessage>)}
   {unfinished.map(turn => <SideChatReplies key={turn.evidence_targets![0].mutation_id}>
    <button type="button" disabled={busy} onClick={() => {
     setUnfinished(current => current.filter(item => item !== turn));
     void saveEvidence(turn.evidence!, turn.evidence_targets!);
    }}>Resume saving {turn.evidence_targets!.filter(target => !target.confirmed).map(target => target.name).join(', ')}: {turn.evidence}</button>
   </SideChatReplies>)}
   {!!replies.length && <SideChatReplies>{replies.map(reply => reply.href
    ? <Link key={reply.label} className={reply.solid ? 'solid' : undefined} href={reply.href}>{reply.label}</Link>
    : <button key={reply.label} type="button" className={reply.solid ? 'solid' : undefined} disabled={busy} onClick={reply.run}>{reply.label}</button>)}</SideChatReplies>}
  </ChatLog>
  <SideChatComposer id={`skill-chat-${skill.key}`} label="Your message" value={draft} onChange={setDraft} onSend={send} canSend={!!draft.trim() && !busy} disabled={busy} maxLength={1800} inputRef={input} />
 </>;
}
