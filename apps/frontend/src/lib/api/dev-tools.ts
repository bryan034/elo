import { browserRequest } from './browser-request';
import type { Account } from '@/features/profile/profile-provider';
const base = '/api/v1';
const DISABLED = 'not enabled (APP_ENV must be development)';
export const resetPrefixes = ['career', 'cv', 'assessments', 'roadmaps', 'jobs', 'profile'] as const;
export type ResetPrefix = typeof resetPrefixes[number];
export type ResetResult = { failed: { prefix: string; message: string }[] };
export type AccountType = NonNullable<Account['account_type']>;
export async function resetWorkspace(token: string, prefixes: readonly ResetPrefix[] = resetPrefixes): Promise<ResetResult> {
  if (process.env.NEXT_PUBLIC_ELO_PRODUCTION === '1') throw new Error('Development resets are unavailable.');
  const settled = await Promise.all(prefixes.map(async (prefix): Promise<{ prefix: string; message: string } | null> => {
    try {
      const response = await fetch(`${base}/${prefix}/dev/reset`, browserRequest({ method: 'POST', cache: 'no-store' }, token));
      return response.ok ? null : { prefix, message: response.status === 404 ? `reset is ${DISABLED}` : `HTTP ${response.status}` };
    } catch { return { prefix, message: 'unreachable' }; }
  }));
  return { failed: settled.filter((item): item is { prefix: string; message: string } => item !== null) };
}
export const sampleStages = ['cv', 'career', 'assessments', 'roadmaps'] as const;
export type SampleStage = typeof sampleStages[number];
export async function loadSample(token: string, stage: SampleStage): Promise<{ cv_id?: string }> {
  if (process.env.NEXT_PUBLIC_ELO_PRODUCTION === '1') throw new Error('Sample data is unavailable.');
  let response: Response;
  try { response = await fetch(`${base}/${stage}/dev/sample`, browserRequest({ method: 'POST', cache: 'no-store' }, token)); }
  catch { throw new Error(`${stage} is unreachable`); }
  const body = await response.json().catch(() => null);
  if (response.ok) return { cv_id: typeof body?.cv_id === 'string' ? body.cv_id : undefined };
  throw new Error(response.status === 404 ? `sample data is ${DISABLED}` : typeof body?.detail === 'string' && body.detail ? body.detail : `HTTP ${response.status}`);
}
export async function switchAccountType(token: string, accountType: AccountType): Promise<void> {
  if (process.env.NEXT_PUBLIC_ELO_PRODUCTION === '1') throw new Error('Test plans are unavailable.');
  let response: Response;
  try {
    response = await fetch(`${base}/profile/dev/account-type`, browserRequest({
      method: 'PUT', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account_type: accountType }),
    }, token));
  } catch { throw new Error('Could not switch plan: Profile is unreachable.'); }
  if (!response.ok) throw new Error(response.status === 404 ? `Plan switching is ${DISABLED}.` : `Could not switch plan (HTTP ${response.status}).`);
}
/** Development-only view-as roles on Socials: `expert` adds a sample verified listing to the account, `reviewer` unlocks the expert-application review queue. */
export const viewRoles = ['member', 'expert', 'reviewer'] as const;
export type ViewRole = typeof viewRoles[number];
const isViewRole = (value: unknown): value is ViewRole => viewRoles.includes(value as ViewRole);
/** Resolves to null when the route is unavailable, so the switcher stays hidden outside development. */
export async function loadViewRole(token: string): Promise<ViewRole | null> {
  if (process.env.NEXT_PUBLIC_ELO_PRODUCTION === '1') return null;
  try {
    const response = await fetch(`${base}/socials/dev/role`, browserRequest({ cache: 'no-store' }, token));
    const body = response.ok ? await response.json() : null;
    return isViewRole(body?.role) ? body.role : null;
  } catch { return null; }
}
export async function switchViewRole(token: string, role: ViewRole): Promise<void> {
  if (process.env.NEXT_PUBLIC_ELO_PRODUCTION === '1') throw new Error('Test roles are unavailable.');
  let response: Response;
  try {
    response = await fetch(`${base}/socials/dev/role`, browserRequest({
      method: 'PUT', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role }),
    }, token));
  } catch { throw new Error('Could not switch view: Socials is unreachable.'); }
  if (!response.ok) throw new Error(response.status === 404 ? `View switching is ${DISABLED}.` : `Could not switch view (HTTP ${response.status}).`);
}
