export type PremiumFeature = 'career' | 'cv' | 'roadmap' | 'roadmap_outline' | 'quiz' | 'network' | 'plan';
export const PREMIUM_REQUIRED_EVENT = 'elo:premium-required';
export const PREMIUM_REQUIRED = 'premium_required';
export type MonthlyAllowance = { monthly_limit: number; used: number; resets_at: string };

const MONTHLY_ALLOWANCE: Record<string, PremiumFeature> = {
 career_monthly_allowance: 'career',
 cv_monthly_allowance: 'cv',
 roadmap_monthly_allowance: 'roadmap',
};

export function openPremium(feature: PremiumFeature) {
 window.dispatchEvent(new CustomEvent(PREMIUM_REQUIRED_EVENT, { detail: { feature } }));
}

export function isPremiumRequired(cause: unknown): boolean {
 return !!cause && typeof cause === 'object' && 'status' in cause && cause.status === 402 && 'code' in cause && cause.code === PREMIUM_REQUIRED;
}

function allowanceFeature(cause: unknown): PremiumFeature | null {
 if (!cause || typeof cause !== 'object' || !('status' in cause) || cause.status !== 429 || !('code' in cause) || typeof cause.code !== 'string') return null;
 return MONTHLY_ALLOWANCE[cause.code] ?? null;
}

export function promptUpgrade(cause: unknown, feature: PremiumFeature) {
 if (isPremiumRequired(cause)) openPremium(feature);
 else {
  const limited = allowanceFeature(cause);
  if (limited) openPremium(limited);
 }
}

export function allowanceUsed(allowance: MonthlyAllowance | null | undefined) {
 return !!allowance && allowance.used >= allowance.monthly_limit;
}
