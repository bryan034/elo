import { browserRequest } from './browser-request';
const base = '/api/v1';
export class ApiError extends Error { constructor(message: string, public status: number) { super(message); } }
export async function profileApi<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const response = await fetch(`${base}/profile${path}`, browserRequest({
    ...init, cache: 'no-store', headers: { 'Content-Type': 'application/json', ...init.headers },
  }, token));
  if (!response.ok) {
    if (response.status === 401 && token && !path.startsWith('/auth/')) window.dispatchEvent(new CustomEvent('elo:expired', { detail: token }));
    const body = await response.json().catch(() => ({}));
    const message = typeof body.detail === 'string' ? body.detail
      : Array.isArray(body.detail) ? body.detail.map((error: { loc?: (string | number)[]; msg?: string }) =>
        `${error.loc?.filter(p => p !== 'body').join('.') || 'Profile'}: ${error.msg || 'Invalid value'}`).join(' ')
      : response.status >= 500 ? 'Part of elo isn’t responding right now. Try again in a moment.' : 'Please check your selections and try again.';
    throw new ApiError(message, response.status);
  }
  return response.json();
}

export function saveProfile<T>(token: string, body: string, mode: 'draft' | 'complete' | 'edit', key: string) {
  if (mode === 'complete') {
    return profileApi<T>('/onboarding/complete', { method: 'POST', body, headers: { 'Idempotency-Key': key } }, token);
  }
  return profileApi<T>(mode === 'draft' ? '?onboarding_draft=true' : '', { method: 'PATCH', body }, token);
}

export type LinkedInStart = { url: string; state: string };
export type LinkedInCallback = { code: string; state: string };

export function startLinkedIn(access: { flow_id: string; attempt_id: string }, signal: AbortSignal) {
  const { flow_id, attempt_id } = access;
  return profileApi<LinkedInStart>('/auth/linkedin/start', { method: 'POST', body: JSON.stringify({ flow_id, attempt_id }), signal });
}

export function changeDisplayName(token: string, name: string) {
  return profileApi<{ ok: true }>('/auth/name', { method: 'PATCH', body: JSON.stringify({ name }) }, token);
}

export function confirmOnboardingName(token: string, name: string) {
  return profileApi<{ ok: true }>('/auth/onboarding-name', { method: 'POST', body: JSON.stringify({ name }) }, token);
}
