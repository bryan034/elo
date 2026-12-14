import type { CareerPreview } from '@/lib/api/career';

export const PENDING_EXTRACTION = 'elo.career.operation';
const lifetime = 2 * 60 * 60 * 1000;
type Input = { method: 'text' | 'url' | 'document'; draft: { text: string; preview?: CareerPreview }; body: string };
type Extraction = { owner: string; at: number; key: string } & (
 | { input: Input; operationId?: string }
 | { input?: undefined; operationId: string }
);
let current: Extraction | null = null;

export function forgetExtraction(key?: string) {
 if (key && current?.key !== key) return;
 current = null;
 try {
  sessionStorage.removeItem('elo-career-extraction');
  sessionStorage.removeItem(PENDING_EXTRACTION);
 } catch {}
}

export function rememberExtraction(owner: string, key: string, input: Input) {
 forgetExtraction();
 current = { owner, at: Date.now(), key, input };
}

export function trackExtraction(key: string, operationId: string) {
 if (!current || current.key !== key || current.operationId === operationId) return;
 current.operationId = operationId;
 const { owner, at } = current;
 try { sessionStorage.setItem(PENDING_EXTRACTION, JSON.stringify({ owner, at, operationId })); } catch {}
}

export function pendingExtraction(owner: string): Extraction | null {
 if (!current) {
  try {
   const saved = JSON.parse(sessionStorage.getItem(PENDING_EXTRACTION) || 'null');
   if (!saved) return null;
   const { operationId, at } = saved;
   if (saved.owner !== owner || typeof at !== 'number' || typeof operationId !== 'string' ||
       !/^[0-9a-f]{32}$/.test(operationId) || Object.keys(saved).length !== 3) {
    forgetExtraction();
    return null;
   }
   current = { owner, at, operationId, key: operationId };
  } catch { forgetExtraction(); return null; }
 }
 const age = Date.now() - current.at;
 if (current.owner !== owner || age < 0 || age >= lifetime) {
  forgetExtraction();
  return null;
 }
 return current;
}
