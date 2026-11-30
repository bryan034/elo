import type { NextStep } from '@/lib/api/assessment';
import { formatLevel } from './levels';

export function NextStepNote({ step, points }: { step?: NextStep | null; points?: number }) {
 if (!step && !points) return null;
 return <div className="ws-nextstep">
  {step && <p><b>To reach {formatLevel(step.level)}:</b> {step.message}</p>}
  {!!points && points > 0 && <p>+{formatLevel(points)} from completed roadmap tasks</p>}
 </div>;
}
