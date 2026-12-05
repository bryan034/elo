import { isPremiumRequired, PREMIUM_REQUIRED } from '@/lib/api/premium';

export function isAbortError(cause: unknown): boolean {
 if (typeof DOMException !== 'undefined' && cause instanceof DOMException && cause.name === 'AbortError') return true;
 if (cause instanceof Error) return cause.name === 'AbortError' || /signal is aborted|operation was aborted|aborted without reason|the user aborted a request/i.test(cause.message);
 return false;
}

const NETWORK = /failed to fetch|networkerror|network request failed|load failed|fetch failed/i;

const FRIENDLY_CODES: Record<string, string> = {
 assessment_output: 'We couldn’t compare your skills this time. Try again.',
 assessment_failed: 'We couldn’t compare your skills this time. Try again.',
 evaluation_running: 'Your evaluation is still running. Generate again when it finishes.',
 evaluation_changed: 'Your evaluation changed while your roadmap was being planned. Generate again to use the latest evaluation.',
 model_output: 'Pip couldn’t finish this step. Try again.',
 model_provider: 'Pip is unavailable right now. Try again in a moment.',
 model_timeout: 'Pip took too long to respond. Try again.',
 model_quota: 'Pip is busy right now. Try again in a moment.',
 model_context: 'This is too long for Pip to handle in one go. Shorten it and try again.',
 operation_failed: 'This step couldn’t be completed. Try again.',
 result_capacity: 'This step couldn’t be completed. Try again.',
 storage: 'Your work is saved, but it couldn’t be loaded just now. Try again.',
 upstream: 'Part of elo isn’t responding right now. Try again in a moment.',
 [PREMIUM_REQUIRED]: 'This is part of elo Premium.',
};

const TECHNICAL = [/source-scoped/i, /schema/i, /validation failed/i, /traceback/i, /unexpected token/i, /json/i, /interpretation is unavailable/i, /^\s*\d{3}\b/];

export function friendlyCode(code: string | null | undefined): string | null {
 return code ? FRIENDLY_CODES[code] ?? null : null;
}

export function friendlyError(cause: unknown, fallback: string, code?: string | null): string | null {
 if (isAbortError(cause) || isPremiumRequired(cause)) return null;
 const raw = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
 const status = cause && typeof cause === 'object' && 'code' in cause && typeof (cause as { code: unknown }).code === 'string' ? (cause as { code: string }).code : null;
 const mapped = friendlyCode(code ?? status);
 if (mapped) return mapped;
 if (!raw) return fallback;
 if (NETWORK.test(raw)) return 'We couldn’t reach elo. Check your connection and try again.';
 if (TECHNICAL.some(pattern => pattern.test(raw))) return fallback;
 return raw;
}

export function friendlyOperationError(error: { detail?: string | null; code?: string | null } | null | undefined, fallback: string): string {
 if (!error) return fallback;
 return friendlyError(error.detail ? new Error(error.detail) : null, fallback, error.code) ?? fallback;
}

export const errorText = (cause: unknown, fallback: string): string => friendlyError(cause, fallback) ?? '';
