import { profileApi } from './profile';

export const GOODBYE_TOKEN = 'elo.goodbye';
export const FEEDBACK_LIMIT = 2000;

export function deleteAccount(token: string): Promise<{ feedback_token: string }> {
 return profileApi('/account', { method: 'DELETE', body: JSON.stringify({ confirmation: 'DELETE' }) }, token);
}

export function sendAccountFeedback(feedbackToken: string, feedback: string): Promise<{ ok: boolean }> {
 return profileApi('/account-feedback', { method: 'POST', body: JSON.stringify({ feedback_token: feedbackToken, feedback }) });
}

export type SignedInSession = { id: string; device: string; signed_in_at: string | null; expires_at: string; current: boolean };

export function signedInSessions(token: string, signal?: AbortSignal) {
 return profileApi<SignedInSession[]>('/auth/sessions', { signal }, token);
}

export function signOutSession(token: string, id: string) {
 return profileApi<{ ok: boolean }>(`/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }, token);
}

export function signOutOtherSessions(token: string) {
 return profileApi<{ ok: boolean }>('/auth/sessions/sign-out-others', { method: 'POST' }, token);
}

export function requestPasswordCode(email: string) {
 return profileApi<{ challenge_id: string; message: string }>('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) });
}

export function resetPassword(challengeId: string, code: string, password: string) {
 return profileApi<{ ok: boolean }>('/auth/reset-password', { method: 'POST', body: JSON.stringify({ challenge_id: challengeId, code, password }) });
}
