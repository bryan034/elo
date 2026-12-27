"use client";
import { useEffect, useRef, useState } from 'react';
import { ChatLog } from '@/components/ui/use-chat-scroll';
import { ChatMarkdown } from '@/components/ui/chat-markdown';
import { SideChatComposer, SideChatHeader, SideChatMessage, SideChatPanel, SideChatThinking } from '@/components/ui/side-chat';
import { recordPipChat } from '@/components/layout/pip-chat-events';
import { useProfile } from '@/features/profile/profile-provider';
import { openPremium } from '@/lib/api/premium';
import { RoadmapError, type TaskCheckQuestions, type TaskCheckGrade, type TaskCheckVerdict } from '@/lib/api/roadmap';
import { friendlyError } from '@/lib/errors';
import type { RoadmapActions } from './day-list';
import type { Session } from './types';

const QUIZ_LENGTH = 3;
const ANSWER_LIMIT = 2000;
const AVOID_LIMIT = 12;
const VERDICTS: Record<TaskCheckVerdict, [string, string]> = { correct: ['Correct', 'sk'], partial: ['Partly right', 'am'], incorrect: ['Not quite', 'tm-miss'] };
const UNDERSTANDING: Record<TaskCheckGrade['understanding'], string> = { strong: 'Strong', partial: 'Partial', needs_review: 'Needs review' };

type QuizProblem = { kind: 'retry'; message: string } | { kind: 'allowance' };

type Step = 'asking' | 'answering' | 'grading' | 'graded';

export function TaskQuiz({ session, actions, onClose }: { session: Session; actions: RoadmapActions; onClose: () => void }) {
 const [step, setStep] = useState<Step>('asking');
 const [questions, setQuestions] = useState<string[]>([]);
 const [answers, setAnswers] = useState<string[]>([]);
 const [text, setText] = useState('');
 const [grade, setGrade] = useState<TaskCheckGrade | null>(null);
 const [allowance, setAllowance] = useState<TaskCheckQuestions['allowance']>(null);
 const [problem, setProblem] = useState<QuizProblem | null>(null);
 const asked = useRef<string[]>([]);
 const input = useRef<HTMLTextAreaElement>(null);
 const request = useRef(0);
 const { token } = useProfile();
 function remember(given: string[], review?: TaskCheckGrade) {
  if (!token) return;
  const turns = given.flatMap((answer, index) => [{ role: 'pip' as const, content: questions[index] }, { role: 'user' as const, content: answer }]);
  if (review) turns.push({ role: 'pip', content: reviewText(review) });
  void recordPipChat(token, { kind: 'quiz', subject: session.id, title: `Check yourself: ${session.title}`, messages: turns });
 }

 async function ask() {
  const id = ++request.current;
  setStep('asking'); setProblem(null); setGrade(null); setAnswers([]); setQuestions([]); setAllowance(null); setText('');
  try {
   const result = await actions.checkQuestions(session, asked.current.slice(-AVOID_LIMIT));
   if (id !== request.current) return;
   asked.current = [...asked.current, ...result.questions];
   setAllowance(result.allowance); setQuestions(result.questions); setStep('answering');
  } catch (cause) {
   if (id !== request.current) return;
   if (cause instanceof RoadmapError && cause.status === 429 && cause.code === 'quiz_monthly_allowance') {
    setProblem({ kind: 'allowance' });
    return;
   }
   const message = friendlyError(cause, 'Pip couldn’t write your questions. Try again.');
   if (message) setProblem({ kind: 'retry', message });
  }
 }
 async function review(all: string[]) {
  const id = ++request.current;
  setStep('grading'); setProblem(null);
  try {
   const result = await actions.gradeCheck(session, questions.map((question, index) => ({ question, answer: all[index] })));
   if (id !== request.current) return;
   setGrade(result); setStep('graded');
   remember(all, result);
  } catch (cause) {
   const message = friendlyError(cause, 'Pip couldn’t review your answers. Try again.');
   if (id === request.current && message) setProblem({ kind: 'retry', message });
  }
 }
 function answer() {
  const value = text.trim();
  if (!value || step !== 'answering') return;
  const next = [...answers, value];
  setAnswers(next); setText('');
  remember(next);
  if (next.length === QUIZ_LENGTH) void review(next);
 }

 useEffect(() => {
  const id = request.current;
  queueMicrotask(() => { if (id === request.current) void ask(); });
  return () => { request.current++; };
 }, []);
 useEffect(() => { if (step === 'answering') input.current?.focus(); }, [step, answers.length]);

 const shown = questions.slice(0, Math.min(answers.length + 1, QUIZ_LENGTH));
 const waiting = !problem && (step === 'asking' || step === 'grading');
 return <SideChatPanel label="Check yourself with Pip" onSwipeClose={onClose} overlay className="tm-quiz" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
   <SideChatHeader context="Check yourself" note={session.title} onClose={onClose} closeLabel="Close check yourself" />
   <ChatLog layout="side" label="Check yourself with Pip" live="polite">
    <SideChatMessage from="pip">Let’s check what you took from <strong>{session.title}</strong>. I’ll ask three questions, one at a time. Answer from memory, then I’ll review your answers.</SideChatMessage>
    {allowance && <p className="tm-quiz-count">{allowance.monthly_limit - allowance.used} of {allowance.monthly_limit} free quizzes left this month</p>}
    {shown.map((question, index) => <div key={`${asked.current.length}-${index}`} className="tm-quiz-turn">
     <SideChatMessage from="pip"><span className="tm-quiz-count">Question {index + 1} of {QUIZ_LENGTH}</span><ChatMarkdown>{question}</ChatMarkdown></SideChatMessage>
     {answers[index] !== undefined && <SideChatMessage from="you">{answers[index]}</SideChatMessage>}
    </div>)}
    {waiting && <SideChatThinking />}
    {problem?.kind === 'allowance' && <div className="roadmap-notice" role="alert">
     <p>You’ve used your 3 free quizzes. You’ll get 3 more at the start of next month, Singapore time.</p>
     <button type="button" className="btn" onClick={() => openPremium('quiz')}>See Premium</button>
    </div>}
    {problem?.kind === 'retry' && <div className="roadmap-notice" role="alert"><p>{problem.message}</p>
     <button type="button" className="btn" onClick={() => void (step === 'grading' ? review(answers) : ask())}>Try again</button></div>}
    {grade && <SideChatMessage from="pip" className="tm-quiz-result"><Review grade={grade} /></SideChatMessage>}
    {step === 'graded' && <div className="tm-quiz-again"><button type="button" className="rv-btn sm pri" onClick={() => void ask()}>Try new questions</button></div>}
   </ChatLog>
   {step === 'answering' && <SideChatComposer id={`quiz-answer-${session.id}`} label={`Your answer to question ${answers.length + 1}`} value={text} onChange={setText} onSend={answer} canSend={!!text.trim()} maxLength={ANSWER_LIMIT} inputRef={input} />}
 </SideChatPanel>;
}

function feedback(item: TaskCheckGrade['reviews'][number]) {
 return [item.right && `**What you got right:** ${item.right}`, item.missing && `**What was missing:** ${item.missing}`, `**In short:** ${item.explanation}`].filter(Boolean).join('\n\n');
}

function reviewText(grade: TaskCheckGrade) {
 return [`### ${grade.score}/10 · ${UNDERSTANDING[grade.understanding]}`, grade.summary,
  ...grade.reviews.map((item, index) => `#### Question ${index + 1} · ${VERDICTS[item.verdict][0]}\n\n*${item.question.replace(/[*_]/g, '\\$&')}*\n\n${feedback(item)}`)].join('\n\n');
}

function Review({ grade }: { grade: TaskCheckGrade }) {
 return <div className="tm-quiz-review">
  <h3 className="tm-quiz-grade" aria-label={`Your understanding: ${UNDERSTANDING[grade.understanding]}, ${grade.score} out of 10`}>
   <strong>{grade.score}/10</strong> <span className={`rv-tag ${grade.understanding === 'strong' ? 'sk' : grade.understanding === 'partial' ? 'am' : 'tm-miss'}`}>{UNDERSTANDING[grade.understanding]}</span>
  </h3>
  <ChatMarkdown>{grade.summary}</ChatMarkdown>
  <ol className="tm-quiz-reviews">{grade.reviews.map((item, index) => {
   const [label, tone] = VERDICTS[item.verdict];
   return <li key={index}>
    <h4 className="tm-quiz-q"><span className={`rv-tag ${tone}`}>{label}</span> Question {index + 1}</h4>
    <ChatMarkdown className="chat-markdown tm-quiz-asked">{item.question}</ChatMarkdown>
    <ChatMarkdown>{feedback(item)}</ChatMarkdown>
   </li>;
  })}</ol>
 </div>;
}
