import { announceAnalyticsChoice } from '@/features/analytics/choice';
import { profileApi } from './profile';

export type PrivacySettings = { analytics_enabled: boolean; analytics_chosen: boolean; marketing_emails: boolean };
export type PrivacyChange = Partial<Pick<PrivacySettings, 'analytics_enabled' | 'marketing_emails'>>;

export function privacySettings(token: string, signal?: AbortSignal) {
  return profileApi<PrivacySettings>('/privacy', { signal }, token);
}

export function savePrivacySettings(token: string, change: PrivacyChange) {
  return profileApi<PrivacySettings>('/privacy', { method: 'PUT', body: JSON.stringify(change) }, token)
    .then(saved => { announceAnalyticsChoice(saved.analytics_enabled); return saved; });
}
