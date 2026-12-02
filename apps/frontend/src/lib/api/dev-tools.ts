import { browserRequest } from './browser-request';
import type { Account } from '@/features/profile/profile-provider';
const base = '/api/v1';
const DISABLED = 'not enabled (APP_ENV must be development)';
/** Data-owning services that expose the development-only `POST <prefix>/dev/reset` (hidden outside APP_ENV=development). */
export const resetPrefixes = ['career', 'cv', 'assessments', 'roadmaps', 'jobs', 'profile'] as const;
export type ResetPrefix = typeof resetPrefixes[number];
export type ResetResult = { failed: { prefix: string; message: string }[] };
export type AccountType = NonNullable<Account['account_type']>;
/** Deletes the signed-in account's data in the given services (all by default: goal, CVs, assessments, roadmaps, applications and manual skills). The account, session and onboarding stay. */
export async function resetWorkspace(token: string, prefixes: readonly ResetPrefix[] = resetPrefixes): Promise<ResetResult> {
  const settled = await Promise.all(prefixes.map(async (prefix): Promise<{ prefix: string; message: string } | null> => {
    try {
      const response = await fetch(`${base}/${prefix}/dev/reset`, browserRequest({ method: 'POST', cache: 'no-store' }, token));
      return response.ok ? null : { prefix, message: response.status === 404 ? `reset is ${DISABLED}` : `HTTP ${response.status}` };
    } catch { return { prefix, message: 'unreachable' }; }
  }));
  return { failed: settled.filter((item): item is { prefix: string; message: string } => item !== null) };
}
/** Sample stages in dependency order. Each `POST <prefix>/dev/sample` starts the service's real pipeline with canned answers instead of a model call and returns before it finishes. */
export const sampleStages = ['cv', 'career', 'assessments', 'roadmaps'] as const;
export type SampleStage = typeof sampleStages[number];
/** Starts one stage's sample on top of the account's current data. Resolves to the new CV's id for the CV stage. */
export async function loadSample(token: string, stage: SampleStage): Promise<{ cv_id?: string }> {
  let response: Response;
  try { response = await fetch(`${base}/${stage}/dev/sample`, browserRequest({ method: 'POST', cache: 'no-store' }, token)); }
  catch { throw new Error(`${stage} is unreachable`); }
  const body = await response.json().catch(() => null);
  if (response.ok) return { cv_id: typeof body?.cv_id === 'string' ? body.cv_id : undefined };
  throw new Error(response.status === 404 ? `sample data is ${DISABLED}` : typeof body?.detail === 'string' && body.detail ? body.detail : `HTTP ${response.status}`);
}
export async function switchAccountType(token: string, accountType: AccountType): Promise<void> {
  let response: Response;
  try {
    response = await fetch(`${base}/profile/dev/account-type`, browserRequest({
      method: 'PUT', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account_type: accountType }),
    }, token));
  } catch { throw new Error('Could not switch plan: Profile is unreachable.'); }
  if (!response.ok) throw new Error(response.status === 404 ? `Plan switching is ${DISABLED}.` : `Could not switch plan (HTTP ${response.status}).`);
}
