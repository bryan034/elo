import { announceAnalyticsChoice } from '@/features/analytics/choice';
import { profileApi } from './profile';

export type PrivacySettings = { analytics_enabled: boolean; analytics_chosen: boolean };

export function privacySettings(token: string, signal?: AbortSignal) {
  return profileApi<PrivacySettings>('/privacy', { signal }, token);
}

export function savePrivacySettings(token: string, analytics_enabled: boolean) {
  return profileApi<PrivacySettings>('/privacy', { method: 'PUT', body: JSON.stringify({ analytics_enabled }) }, token)
    .then(saved => { announceAnalyticsChoice(saved.analytics_enabled); return saved; });
}
