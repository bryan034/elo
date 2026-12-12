import { fullDate } from './roadmap-calendar';
import { shortLength, timeRange } from './roadmap-day';
import { parseSteps, taskIntro, type TaskDraft } from './task-form';
import type { NotesDocument, Session } from './types';

export const categoryLabels = { practice: 'Practice', learn: 'Learn', review: 'Review', project: 'Project', interview_prep: 'Interview prep' } as const;

const runsText = (runs: { text: string }[]) => runs.map(run => run.text).join('').trim();

export function notesText(notes: NotesDocument) {
 let number = 0;
 const lines: string[] = [];
 for (const block of notes.blocks) {
  number = block.type === 'numbered' ? number + 1 : 0;
  if (block.type === 'choice') {
   const picked = block.options.find(option => option.id === block.selected)?.text;
   lines.push(`${block.question}${picked ? ` ${picked}` : ''}`);
  } else {
   const text = runsText(block.runs);
   if (!text) continue;
   lines.push(block.type === 'bullet' ? `- ${text}` : block.type === 'numbered' ? `${number}. ${text}` : block.type === 'checkbox' ? `- [${block.checked ? 'x' : ' '}] ${text}` : text);
  }
 }
 return lines.join('\n');
}

export function taskMarkdown(session: Session, draft: TaskDraft) {
 const lines = [`# ${draft.title}`, ''];
 if (session.category) lines.push(`Type: ${categoryLabels[session.category]}`);
 lines.push(`When: ${fullDate(draft.date)}, ${timeRange({ start_time: draft.time, duration_minutes: draft.minutes })} (${shortLength(draft.minutes)})`);
 if (draft.skills.length) lines.push(`Skills: ${draft.skills.join(', ')}`);
 const section = (heading: string, body: string[]) => { if (body.length) lines.push('', `## ${heading}`, ...body); };
 section('Outcome', session.outcome ? [session.outcome] : []);
 section('Before you start', (session.prerequisites ?? []).map(item => `- [${item.done ? 'x' : ' '}] ${item.title}`));
 if (session.steps?.length) {
  const intro = taskIntro(session);
  section('Steps', [...(intro ? [intro, ''] : []), ...session.steps.map((step, index) => `${index + 1}. ${step.text}${step.minutes != null ? ` (${step.minutes} min)` : ''}`)]);
 } else {
  const { intro, steps } = parseSteps(session.description);
  section('Steps', [...(intro ? [intro, ''] : []), ...steps.map((step, index) => `${index + 1}. ${step}`)]);
 }
 section('Resources', (session.materials ?? []).map(item => `- ${item}`));
 section('Done when', draft.doneWhen.trim() ? [draft.doneWhen.trim()] : []);
 section('Check yourself', (session.check_questions ?? []).map((question, index) => `${index + 1}. ${question}`));
 section('My notes', notesText(draft.notes) ? [notesText(draft.notes)] : []);
 return `${lines.join('\n')}\n`;
}
