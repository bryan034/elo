"use client";
import { useEffect, useRef, useState } from 'react';
import { SideChatComposer, SideChatHeader, SideChatMessage, SideChatThinking } from '@/components/ui/side-chat';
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
 return <aside className="side-chat tm-quiz" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
  <section className="adviser-conversation" aria-label="Check yourself with Pip">
   <SideChatHeader context="Check yourself" note={session.title} onClose={onClose} closeLabel="Close check yourself" />
   <div className="adviser-messages" role="log" aria-label="Check yourself with Pip" aria-live="polite">
    <SideChatMessage from="pip">Let’s check what you took from <strong>{session.title}</strong>. I’ll ask three questions, one at a time. Answer from memory, then I’ll review your answers.</SideChatMessage>
    {allowance && <p className="tm-quiz-count">{allowance.monthly_limit - allowance.used} of {allowance.monthly_limit} free quizzes left this month</p>}
    {shown.map((question, index) => <div key={`${asked.current.length}-${index}`} className="tm-quiz-turn">
     <SideChatMessage from="pip"><span className="tm-quiz-count">Question {index + 1} of {QUIZ_LENGTH}</span>{'\n'}{question}</SideChatMessage>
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
   </div>
   {step === 'answering' && <SideChatComposer id={`quiz-answer-${session.id}`} label={`Your answer to question ${answers.length + 1}`} value={text} onChange={setText} onSend={answer} canSend={!!text.trim()} maxLength={ANSWER_LIMIT} inputRef={input} />}
  </section>
 </aside>;
}

function Review({ grade }: { grade: TaskCheckGrade }) {
 return <div className="tm-quiz-review">
  <p className="tm-quiz-grade" aria-label={`Your understanding: ${UNDERSTANDING[grade.understanding]}, ${grade.score} out of 10`}>
   <strong>{grade.score}/10</strong> <span className={`rv-tag ${grade.understanding === 'strong' ? 'sk' : grade.understanding === 'partial' ? 'am' : 'tm-miss'}`}>{UNDERSTANDING[grade.understanding]}</span>
  </p>
  <p>{grade.summary}</p>
  <ol className="tm-quiz-reviews">{grade.reviews.map((item, index) => {
   const [label, tone] = VERDICTS[item.verdict];
   return <li key={index}>
    <p className="tm-quiz-q"><span className={`rv-tag ${tone}`}>{label}</span> {item.question}</p>
    {item.right && <p><strong>What you got right:</strong> {item.right}</p>}
    {item.missing && <p><strong>What was missing:</strong> {item.missing}</p>}
    <p><strong>In short:</strong> {item.explanation}</p>
   </li>;
  })}</ol>
 </div>;
}
