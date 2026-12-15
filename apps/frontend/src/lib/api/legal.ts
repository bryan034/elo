import { profileApi } from './profile';

export type LegalVersions = { terms_version: string; privacy_version: string };
export type LegalChoice = LegalVersions & { marketing_emails: boolean };

export function acceptLegal(token: string, versions: LegalVersions) {
  return profileApi<LegalVersions & { legal_acceptance_required: boolean; accepted_at: string }>('/legal/acceptance', { method: 'POST', body: JSON.stringify(versions) }, token);
}
