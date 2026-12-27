import { profileApi } from './profile';

export const feedbackAreas = {
  notifications: 'Notifications', sign_in: 'Sign-in', cv: 'CV review', calendar: 'Calendar',
  roadmap: 'Roadmap', jobs: 'Jobs', settings: 'Settings', privacy: 'Privacy', billing: 'Billing', other: 'Other',
};

export type FeedbackInput = {
  area: keyof typeof feedbackAreas;
  kind?: 'problem' | 'question' | 'idea';
  text: string;
  mutation_id: string;
};
type Receipt = { receipt_id: string; status: 'received' };

export async function sendProductFeedback(token: string, input: FeedbackInput) {
  const receipt = await profileApi<Receipt>('/product-feedback', {
    method: 'POST', body: JSON.stringify(input), signal: AbortSignal.timeout(15000),
  }, token);
  if (receipt.status !== 'received' || !/^[0-9a-f-]{36}$/i.test(receipt.receipt_id)) throw new Error('Invalid receipt');
  return receipt;
}
