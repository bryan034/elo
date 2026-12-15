import { profileApi } from './profile';

export const GOODBYE_TOKEN = 'elo.goodbye';
export const FEEDBACK_LIMIT = 2000;

export function deleteAccount(token: string): Promise<{ feedback_token: string }> {
 return profileApi('/account', { method: 'DELETE', body: JSON.stringify({ confirmation: 'DELETE' }) }, token);
}

export function sendAccountFeedback(feedbackToken: string, feedback: string): Promise<{ ok: boolean }> {
 return profileApi('/account-feedback', { method: 'POST', body: JSON.stringify({ feedback_token: feedbackToken, feedback }) });
}
