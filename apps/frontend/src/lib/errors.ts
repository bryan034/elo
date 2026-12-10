import { isPremiumRequired, PREMIUM_REQUIRED } from '@/lib/api/premium';

export function isAbortError(cause: unknown): boolean {
 if (typeof DOMException !== 'undefined' && cause instanceof DOMException && cause.name === 'AbortError') return true;
 if (cause instanceof Error) return cause.name === 'AbortError' || /signal is aborted|operation was aborted|aborted without reason|the user aborted a request/i.test(cause.message);
 return false;
}

const NETWORK = /failed to fetch|networkerror|network request failed|load failed|fetch failed/i;

const STALE = 'This was updated somewhere else. Refresh to see the latest, then try again.';
const UPSTREAM = 'Part of elo isn’t responding right now. Try again in a moment.';
const UNAVAILABLE = 'This isn’t available right now. Please try again later.';

const FRIENDLY_CODES: Record<string, string> = {
 assessment_output: 'We couldn’t compare your skills this time. Try again.',
 assessment_failed: 'We couldn’t compare your skills this time. Try again.',
 evaluation_running: 'Your evaluation is still running. Generate again when it finishes.',
 evaluation_changed: 'Your evaluation changed while your roadmap was being planned. Generate again to use the latest evaluation.',
 model_output: 'Pip couldn’t finish this step. Try again.',
 model_provider: 'Pip is unavailable right now. Try again in a moment.',
 model_timeout: 'Pip took too long to respond. Try again.',
 model_quota: 'Pip is busy right now. Try again in a minute.',
 model_context: 'That’s a bit long for Pip. Shorten it and try again.',
 operation_failed: 'This step couldn’t be completed. Try again.',
 result_capacity: 'This step couldn’t be completed. Try again.',
 storage: 'We couldn’t reach your saved work just now. Nothing was lost — try again in a moment.',
 upstream: UPSTREAM,
 stale_version: STALE,
 version_conflict: STALE,
 career_monthly_allowance: 'You’ve used this month’s allowance. It resets at the start of next month.',
 research_timeout: 'Research took too long. Try again in a moment.',
 research_unavailable: 'Research isn’t available right now. Try again in a moment.',
 source_timeout: 'A source took too long to respond. Try again in a moment.',
 source_rate_limited: 'Sources are busy right now. Try again in a minute.',
 not_configured: UNAVAILABLE,
 unsupported_structured_output: UNAVAILABLE,
 provider_auth: UNAVAILABLE,
 provider_access: UNAVAILABLE,
 provider_configuration: UNAVAILABLE,
 provider_schema: UNAVAILABLE,
 provider_parameter: UNAVAILABLE,
 model_unavailable: UNAVAILABLE,
 rate_limited: 'Pip is busy right now. Try again in a minute.',
 input_limit: 'That’s a bit long for Pip. Shorten it and try again.',
 context_limit: 'That’s a bit long for Pip. Shorten it and try again.',
 output_limit: 'That’s a bit long for Pip. Shorten it and try again.',
 [PREMIUM_REQUIRED]: 'This is part of elo Premium.',
};

const TECHNICAL = [/source-scoped/i, /schema/i, /validation failed/i, /traceback/i, /unexpected token/i, /json/i, /interpretation is unavailable/i, /^\s*\d{3}\b/];

export function friendlyCode(code: string | null | undefined): string | null {
 return code ? FRIENDLY_CODES[code] ?? null : null;
}

function errorStatus(cause: unknown): number | null {
 if (!cause || typeof cause !== 'object' || !('status' in cause)) return null;
 const status = (cause as { status: unknown }).status;
 return typeof status === 'number' && Number.isInteger(status) ? status : null;
}

export function friendlyError(cause: unknown, fallback: string, code?: string | null): string | null {
 if (isAbortError(cause) || isPremiumRequired(cause)) return null;
 const raw = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
 const ownCode = cause && typeof cause === 'object' && 'code' in cause && typeof (cause as { code: unknown }).code === 'string' ? (cause as { code: string }).code : null;
 const mapped = friendlyCode(code ?? ownCode);
 if (mapped) return mapped;
 if (NETWORK.test(raw)) return 'We couldn’t reach elo. Check your connection and try again.';
 const status = errorStatus(cause);
 if (status === 401) return 'You’ve been signed out. Sign in again to continue.';
 if (status === 404) return 'We couldn’t find this. It may have been removed — refresh and try again.';
 if (status === 409) return STALE;
 if (status !== null && status >= 500) return fallback || UPSTREAM;
 if (!raw) return fallback;
 if (TECHNICAL.some(pattern => pattern.test(raw))) return fallback;
 return raw;
}

export function friendlyOperationError(error: { detail?: string | null; code?: string | null } | null | undefined, fallback: string): string {
 if (!error) return fallback;
 return friendlyError(error.detail ? new Error(error.detail) : null, fallback, error.code) ?? fallback;
}

export const errorText = (cause: unknown, fallback: string): string => friendlyError(cause, fallback) ?? '';
