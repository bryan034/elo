"use client";
import { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { ApiError, profileApi, startLinkedIn, type LinkedInCallback, type LinkedInStart } from '@/lib/api/profile';
import type { Category, Profile } from './types';
import { clearApplyVisits } from '@/features/jobs/visit-storage';
import { clearChatRequest } from '@/features/chats-socials/pending-chat-request';
import { forgetExtraction, pendingExtraction } from '@/features/career/pending-extraction';
import { clearPendingTour } from '@/features/tour/tour-storage';
import { clearPipHandoff } from '@/lib/pip-handoff';
import { GOODBYE_TOKEN } from '@/lib/api/account';
import { errorText } from '@/lib/errors';
import { PREMIUM_REQUIRED_EVENT } from '@/lib/api/premium';
import { isAccessEnd, isWeekTokenBalance } from '@/lib/api/week-access';
import type { LegalChoice, LegalVersions } from '@/lib/api/legal';
export type Account = { id: string; name: string; email?: string; email_verified?: boolean; provider: 'google' | 'linkedin' | 'local_test' | 'email'; name_confirmation_required?: boolean; expires_at?: string; account_type?: 'free' | 'premium'; week_tokens?: number; premium_acc_access?: string | null; premium_welcome?: 'uat' | 'thanks' | null; legal_acceptance_required?: boolean };
type Access = { flow_id: string; attempt_id: string; marker: string; nonce: string; epoch: string };
type Mode = 'google' | 'email' | 'local_test';
export type Verification = { verification_required: true; challenge_id: string; masked_email: string; expires_at: string; resend_at: string };
type Credentials = { name?: string; email?: string; password?: string; credential?: string; linkedin?: LinkedInCallback; legal?: LegalChoice };
type Session = {
 mode: Mode | null; googleEnabled: boolean; linkedinEnabled: boolean; developmentToolsEnabled: boolean; adminEnabled?: boolean; productFeedbackEnabled?: boolean; paymentsEnabled?: boolean; legalVersions?: LegalVersions; verification: Verification | null; token?: string; account: Account | null; profile: Profile | null; categories: Category[];
 loading: boolean; configError: string; loadError: string; logoutError: string; sessionError: string; sessionChecking: boolean;
 beginAccess: (intent: 'login' | 'register') => Promise<Access>;
 beginLinkedIn: (signal: AbortSignal) => Promise<LinkedInStart>;
 completeAccess: (input: Credentials) => Promise<boolean>;
 verifyEmail: (code: string) => Promise<boolean>; resendVerification: () => Promise<boolean>;
 cancelAccess: () => void;
 signOut: () => void; forgetDeletedAccount: (feedbackToken: string) => void; retryLogout: () => void; reload: () => void; retrySession: () => Promise<void>; refreshSession: () => Promise<void>; setProfile: (profile: Profile) => boolean;
};
const Context = createContext<Session | null>(null);
const SESSION = 'elo.session';
const EPOCH = 'elo.access-epoch';
const PENDING = 'elo.pending-logout-marker';
const SESSION_CHECK_TIMEOUT = 10_000;
function validAccount(value: unknown): value is Account {
 if (!value || typeof value !== 'object') return false;
 const account = value as Partial<Account>;
 return typeof account.id === 'string' && !!account.id.trim() && typeof account.name === 'string'
  && ['google', 'linkedin', 'email', 'local_test'].includes(account.provider || '')
  && (account.week_tokens === undefined || isWeekTokenBalance(account.week_tokens))
  && (account.premium_acc_access === undefined || isAccessEnd(account.premium_acc_access))
  && (account.legal_acceptance_required === undefined || typeof account.legal_acceptance_required === 'boolean')
  && (account.expires_at === undefined || (typeof account.expires_at === 'string' && Number.isFinite(Date.parse(account.expires_at))));
}
function secret() { return crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', ''); }
function nextEpoch() {
 const previous = Number(localStorage.getItem(EPOCH) || 0);
 const value = String(Math.max(Date.now() * 1000, (Number.isSafeInteger(previous) && previous >= 0 ? previous : 0) + 1));
 localStorage.setItem(EPOCH, value); return value;
}
export function ProfileProvider({ children }: { children: ReactNode }) {
 const pathname = usePathname();
 if (pathname.startsWith('/careers/') || pathname.startsWith('/guides/')) return children;
 return <AccountSession home={pathname === '/'}>{children}</AccountSession>;
}
function AccountSession({ home, children }: { home: boolean; children: ReactNode }) {
 const [needsAccount, setNeedsAccount] = useState(!home);
 useEffect(() => {
  if (!home || sessionStorage.getItem(SESSION) || sessionStorage.getItem(PENDING)) setNeedsAccount(true);
 }, [home]);
 const [mode, setMode] = useState<Mode | null>(null);
 const [linkedinEnabled, setLinkedinEnabled] = useState(false);
 const [googleEnabled, setGoogleEnabled] = useState(false);
 const [developmentToolsEnabled, setDevelopmentToolsEnabled] = useState(false);
 const [adminEnabled, setAdminEnabled] = useState(false);
 const [productFeedbackEnabled, setProductFeedbackEnabled] = useState(false);
 const [paymentsEnabled, setPaymentsEnabled] = useState(true);
 const [legalVersions, setLegalVersions] = useState<LegalVersions>();
 const [verification, setVerification] = useState<Verification | null>(null);
 const latestProfile = useRef<Profile | null>(null);
 const currentAccount = useRef<Account | null>(null);
 const [token, setToken] = useState<string>();
 const activeToken = useRef<string | undefined>(undefined);
 const activeEpoch = useRef<string | undefined>(undefined);
 const attempt = useRef<Access | null>(null);
 const operation = useRef(0);
 const [account, setAccount] = useState<Account | null>(null);
 const [profile, setProfile] = useState<Profile | null>(null);
 const [categories, setCategories] = useState<Category[]>([]);
 const [loading, setLoading] = useState(true);
 const [configError, setConfigError] = useState('');
 const [loadError, setLoadError] = useState('');
 const [logoutError, setLogoutError] = useState('');
 const [sessionError, setSessionError] = useState('');
 const [sessionChecking, setSessionChecking] = useState(false);
 const validation = useRef<{ controller: AbortController; promise: Promise<void> } | null>(null);
 const needsProfileValidation = useRef(false);
 const [retry, setRetry] = useState(0);
 const reload = useCallback(() => setRetry(n => n + 1), []);
 const clear = useCallback(() => {
  validation.current?.controller.abort(); validation.current = null; needsProfileValidation.current = false;
  operation.current++; latestProfile.current = null; currentAccount.current = null; activeToken.current = undefined; activeEpoch.current = undefined; setToken(undefined); setAccount(null); setProfile(null); setLoadError(''); setSessionError(''); setSessionChecking(false);
  clearPipHandoff();
  clearChatRequest();
  forgetExtraction();
  clearPendingTour();
  clearApplyVisits(sessionStorage);
  sessionStorage.removeItem(SESSION);
 }, []);
 const cancelAccess = useCallback(() => {
  const old = attempt.current; attempt.current = null; setVerification(null);
  if (old) void profileApi('/auth/attempts/cancel', { method: 'POST', body: JSON.stringify({ flow_id: old.flow_id, attempt_id: old.attempt_id }) }).catch(() => {});
 }, []);
 const retryLogout = useCallback(async () => {
  const pending = sessionStorage.getItem(PENDING);
  if (!pending) return;
  try {
   await profileApi('/auth/logout', { method: 'POST' }, pending);
   if (sessionStorage.getItem(PENDING) === pending) { sessionStorage.removeItem(PENDING); setLogoutError(''); }
  } catch {
   if (sessionStorage.getItem(PENDING) === pending) setLogoutError('We couldn’t finish signing you out. Try again, or sign in again.');
  }
 }, []);
 const signOut = useCallback(() => {
  const old = activeToken.current;
  cancelAccess(); clear(); nextEpoch();
  window.google?.accounts.id.disableAutoSelect();
  if (old) { sessionStorage.setItem(PENDING, old); void retryLogout(); }
 }, [cancelAccess, clear, retryLogout]);
 const forgetDeletedAccount = useCallback((feedbackToken: string) => {
  validation.current?.controller.abort(); validation.current = null; activeToken.current = undefined;
  window.google?.accounts.id.disableAutoSelect();
  const epoch = localStorage.getItem(EPOCH);
  localStorage.clear(); sessionStorage.clear();
  if (epoch) localStorage.setItem(EPOCH, epoch);
  nextEpoch();
  sessionStorage.setItem(GOODBYE_TOKEN, feedbackToken);
  window.location.assign('/goodbye');
 }, []);
 const validateSession = useCallback((refreshProfile = false, mask = true): Promise<void> => {
  const checkedToken = activeToken.current; const checkedAccount = currentAccount.current;
  if (!checkedToken || !checkedAccount) return Promise.resolve();
  const epoch = activeEpoch.current;
  if (!epoch || localStorage.getItem(EPOCH) !== epoch) { clear(); return Promise.resolve(); }
  if (refreshProfile) needsProfileValidation.current = true;
  const blocking = mask || !!sessionError;
  if (validation.current) {
   if (blocking) setSessionChecking(true);
   return validation.current.promise;
  }
  const controller = new AbortController();
  const flight = { controller, promise: Promise.resolve() };
  validation.current = flight; setSessionChecking(blocking);
  const current = () => validation.current === flight && activeToken.current === checkedToken
   && currentAccount.current?.id === checkedAccount.id && localStorage.getItem(EPOCH) === epoch;
  let timeout: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
   timeout = setTimeout(() => { controller.abort(); reject(new Error('Session validation timed out.')); }, SESSION_CHECK_TIMEOUT);
  });
  async function check() {
   const who = await profileApi<unknown>('/auth/session', { signal: controller.signal }, checkedToken);
   if (!current() || controller.signal.aborted) return;
   if (!validAccount(who)) throw new Error('We couldn’t check you’re still signed in. Try again.');
   if (who.id !== checkedAccount!.id || (who.expires_at && Date.parse(who.expires_at) <= Date.now()))
    throw new ApiError('Your session is no longer valid. Please sign in again.', 401);
   const refresh = needsProfileValidation.current;
   const saved = refresh ? await profileApi<Profile>('', { signal: controller.signal }, checkedToken) : undefined;
   if (refresh && (!saved || !Number.isSafeInteger(saved.version) || saved.version < 0
       || !saved.education || typeof saved.education !== 'object' || typeof saved.onboarding_complete !== 'boolean'))
    throw new Error('We couldn’t load your profile. Try again.');
   return { who, saved };
  }
  flight.promise = (async () => {
   try {
    const result = await Promise.race([check(), deadline]);
    if (!current() || controller.signal.aborted || !result) return;
    if (result.saved) {
     const saved = result.saved;
     if ((!latestProfile.current || saved.version >= latestProfile.current.version)
         && !(latestProfile.current?.onboarding_complete && !saved.onboarding_complete)) {
      latestProfile.current = saved; setProfile(saved);
     }
     needsProfileValidation.current = false;
    }
    currentAccount.current = result.who; setAccount(result.who); setSessionError('');
   } catch (error) {
    if (!current()) return;
    if (error instanceof ApiError && error.status === 401) signOut();
    else setSessionError('We couldn’t check you’re still signed in. Check your connection and try again — your unsaved work is still here.');
   } finally {
    clearTimeout(timeout!);
    if (validation.current === flight) {
     if (activeEpoch.current !== localStorage.getItem(EPOCH)) clear();
     else { validation.current = null; setSessionChecking(false); }
    }
   }
  })();
  return flight.promise;
 }, [clear, signOut, sessionError]);
 const retrySession = useCallback(() => validateSession(), [validateSession]);
 const refreshSession = useCallback(async () => {
  await validation.current?.promise;
  await validateSession(false, false);
 }, [validateSession]);
 useEffect(() => () => { validation.current?.controller.abort(); validation.current = null; }, []);
 useEffect(() => {
  function changed(event: StorageEvent) {
   if (event.key === EPOCH) { cancelAccess(); clear(); setLoading(false); }
   if (event.key === 'elo.setup-completed' && event.newValue && currentAccount.current && !latestProfile.current?.onboarding_complete) {
    try { const hint = JSON.parse(event.newValue); if (hint.account_id === currentAccount.current.id) reload(); } catch {}
   }
  }
  function expired(event: Event) {
   if ((event as CustomEvent).detail === activeToken.current) signOut();
  }
  function visible() { if (document.visibilityState === 'visible') void validateSession(); }
  function restored(event: PageTransitionEvent) { if (event.persisted) void validateSession(true); }
  function limited() { void validateSession(false, false); }
  window.addEventListener('storage', changed); window.addEventListener('elo:expired', expired); window.addEventListener(PREMIUM_REQUIRED_EVENT, limited);
  document.addEventListener('visibilitychange', visible); window.addEventListener('pageshow', restored);
  return () => { window.removeEventListener('storage', changed); window.removeEventListener('elo:expired', expired); window.removeEventListener(PREMIUM_REQUIRED_EVENT, limited); document.removeEventListener('visibilitychange', visible); window.removeEventListener('pageshow', restored); };
 }, [cancelAccess, clear, reload, signOut, validateSession]);
 useEffect(() => {
  clearApplyVisits(localStorage);
  sessionStorage.removeItem('elo-career-extraction');
  sessionStorage.removeItem('elo.access-email');
  sessionStorage.removeItem('elo.pip.handoff');
  sessionStorage.removeItem('elo.pending-logout');
  try {
   const stored = JSON.parse(sessionStorage.getItem(SESSION) || 'null');
   if (stored && (typeof stored.marker !== 'string' || Object.hasOwn(stored, 'token'))) sessionStorage.removeItem(SESSION);
  } catch { sessionStorage.removeItem(SESSION); }
  if (!needsAccount) return;
  const controller = new AbortController(); const id = ++operation.current;
  setDevelopmentToolsEnabled(false); setProductFeedbackEnabled(false); setLoading(true); setConfigError(''); setLoadError(''); setProfile(null);
  async function load() {
   try {
    const [options, auth] = await Promise.all([
     profileApi<Category[]>('/school-categories', { signal: controller.signal }),
     profileApi<{ mode: Mode; google_enabled?: boolean; linkedin_enabled?: boolean; development_tools_enabled?: boolean; admin_enabled?: boolean; product_feedback_enabled?: boolean; payments_enabled?: boolean; terms_version?: string; privacy_version?: string }>('/auth-config', { signal: controller.signal }),
    ]);
    if (controller.signal.aborted || id !== operation.current) return;
    if (process.env.NEXT_PUBLIC_ELO_PRODUCTION === '1' && (auth.mode === 'local_test' || auth.development_tools_enabled))
     throw new Error('Invalid account configuration.');
    if (!['google', 'email', 'local_test'].includes(auth.mode)) throw new Error('Invalid account configuration.');
    setCategories(options); setMode(auth.mode); setGoogleEnabled(auth.google_enabled === true); setDevelopmentToolsEnabled(auth.development_tools_enabled === true);
    setLinkedinEnabled(auth.linkedin_enabled === true);
    setAdminEnabled(auth.admin_enabled === true);
    setProductFeedbackEnabled(auth.mode === 'local_test' && auth.product_feedback_enabled === true);
    setPaymentsEnabled(auth.payments_enabled !== false);
    setLegalVersions(auth.terms_version && auth.privacy_version ? { terms_version: auth.terms_version, privacy_version: auth.privacy_version } : undefined);
    if (sessionStorage.getItem(PENDING)) { setLogoutError('Still signing you out. Try again, or sign in again.'); return; }
    let stored: { marker: string; epoch: string } | null;
    try { stored = JSON.parse(sessionStorage.getItem(SESSION) || 'null'); }
    catch { clear(); return; }
    if (!stored || typeof stored.marker !== 'string' || !stored.marker || typeof stored.epoch !== 'string' || stored.epoch !== localStorage.getItem(EPOCH)) { clear(); return; }
    let who: Account;
    try { who = await profileApi<Account>('/auth/session', { signal: controller.signal }, stored.marker); }
    catch (error) {
     if (controller.signal.aborted || id !== operation.current) return;
     if (error instanceof ApiError && error.status === 401) { clear(); nextEpoch(); return; } throw error;
    }
    if (controller.signal.aborted || id !== operation.current || stored.epoch !== localStorage.getItem(EPOCH)) return;
    if (!validAccount(who)) throw new Error('We couldn’t check you’re still signed in. Try again.');
    if ((currentAccount.current && who.id !== currentAccount.current.id)
        || (who.expires_at && Date.parse(who.expires_at) <= Date.now())) { clear(); nextEpoch(); return; }
    pendingExtraction(who.id);
    activeToken.current = stored.marker; activeEpoch.current = stored.epoch; setToken(stored.marker); currentAccount.current = who; setAccount(who);
    try {
     const saved = await profileApi<Profile>('', { signal: controller.signal }, stored.marker);
     if (!controller.signal.aborted && id === operation.current && (!latestProfile.current || saved.version >= latestProfile.current.version)
         && !(latestProfile.current?.onboarding_complete && !saved.onboarding_complete)) { latestProfile.current = saved; setProfile(saved); }
     else if (!controller.signal.aborted && id === operation.current && latestProfile.current) setProfile(latestProfile.current);
    } catch (error) { if (!controller.signal.aborted && id === operation.current) setLoadError(errorText(error, 'We couldn’t load your profile. Try again.')); }
   } catch (error) { if (!controller.signal.aborted && id === operation.current) setConfigError(errorText(error, 'We couldn’t reach your account. Try again.')); }
   finally { if (!controller.signal.aborted) setLoading(false); }
  }
  void load(); return () => controller.abort();
 }, [retry, clear, needsAccount]);
 const beginAccess = useCallback(async (intent: 'login' | 'register') => {
  cancelAccess(); clear();
  const epoch = nextEpoch();
  let flow = localStorage.getItem('elo.flow');
  if (!flow) { flow = secret(); localStorage.setItem('elo.flow', flow); }
  const access: Access = { flow_id: flow, attempt_id: secret(), marker: secret(), nonce: '', epoch };
  attempt.current = access;
  const result = await profileApi<{ nonce: string }>('/auth/attempts', { method: 'POST', body: JSON.stringify({ flow_id: flow, attempt_id: access.attempt_id, generation: Number(epoch), intent }) });
  if (attempt.current !== access || localStorage.getItem(EPOCH) !== epoch) {
   void profileApi('/auth/attempts/cancel', { method: 'POST', body: JSON.stringify({ flow_id: flow, attempt_id: access.attempt_id }) }).catch(() => {});
   throw new Error('Access attempt cancelled. Please start again.');
  }
  access.nonce = result.nonce; return access;
 }, [cancelAccess, clear]);
 const installAccount = useCallback((who: Account, access: Access) => {
  if (attempt.current !== access || localStorage.getItem(EPOCH) !== access.epoch) return false;
  attempt.current = null; setVerification(null); sessionStorage.removeItem(PENDING); setLogoutError('');
  sessionStorage.setItem(SESSION, JSON.stringify({ marker: access.marker, epoch: access.epoch }));
  activeToken.current = access.marker; activeEpoch.current = access.epoch; currentAccount.current = who; setToken(access.marker); setAccount(who); setProfile(null); reload();
  return true;
 }, [reload]);
 const beginLinkedIn = useCallback(async (signal: AbortSignal) => {
  const access = attempt.current;
  if (!access) throw new ApiError('Start a new access attempt.', 409);
  return startLinkedIn(access, signal);
 }, []);
 const completeAccess = useCallback(async (input: Credentials) => {
  const access = attempt.current;
  if (!access) throw new ApiError('Start a new access attempt.', 409);
  const result = await profileApi<Account | Verification>('/auth/complete', { method: 'POST', body: JSON.stringify({ flow_id: access.flow_id, attempt_id: access.attempt_id, session_token: access.marker, ...input }) });
  if (attempt.current !== access || localStorage.getItem(EPOCH) !== access.epoch) return false;
  if ('verification_required' in result) { setVerification(result); return false; }
  return installAccount(result, access);
 }, [installAccount]);
 const verifyEmail = useCallback(async (code: string) => {
  const access = attempt.current;
  if (!access || !verification) throw new Error('Start a new verification attempt.');
  const who = await profileApi<Account>('/auth/verify-email', { method: 'POST', body: JSON.stringify({ flow_id: access.flow_id, attempt_id: access.attempt_id, session_token: access.marker, challenge_id: verification.challenge_id, code }) });
  return installAccount(who, access);
 }, [verification, installAccount]);
 const resendVerification = useCallback(async () => {
  const access = attempt.current;
  if (!access) throw new Error('Start a new verification attempt.');
  const result = await profileApi<Verification>('/auth/resend-verification', { method: 'POST', body: JSON.stringify({ flow_id: access.flow_id, attempt_id: access.attempt_id, session_token: access.marker }) });
  if (attempt.current !== access || localStorage.getItem(EPOCH) !== access.epoch) return false;
  setVerification(result);
  return true;
 }, []);
 const acceptProfile = useCallback((value: Profile) => {
  if (!token || activeToken.current !== token || (latestProfile.current && value.version < latestProfile.current.version)
      || (latestProfile.current?.onboarding_complete && !value.onboarding_complete)) return false;
  const completed = !latestProfile.current?.onboarding_complete && value.onboarding_complete;
  latestProfile.current = value; setProfile(value);
  if (completed && currentAccount.current) localStorage.setItem('elo.setup-completed', JSON.stringify({ account_id: currentAccount.current.id, version: value.version, at: Date.now() }));
  return true;
 }, [token]);
 useEffect(() => {
  if (!token || !account) return;
  const poll = window.setInterval(() => { if (document.visibilityState === 'visible') void validateSession(false, false); }, 30_000);
  const expiry = account.expires_at ? Date.parse(account.expires_at) - Date.now() : null;
  const timer = expiry === null ? undefined : window.setTimeout(() => { if (activeToken.current === token) signOut(); }, Math.max(0, expiry));
  return () => { clearInterval(poll); if (timer !== undefined) clearTimeout(timer); };
 }, [token, account, signOut, validateSession]);
 return <Context.Provider value={{ mode, googleEnabled, linkedinEnabled, developmentToolsEnabled, adminEnabled, productFeedbackEnabled, paymentsEnabled, legalVersions, verification, token, account, profile, categories, loading, configError, loadError, logoutError, sessionError, sessionChecking, beginAccess, beginLinkedIn, completeAccess, verifyEmail, resendVerification, cancelAccess, signOut, forgetDeletedAccount, retryLogout, reload, retrySession, refreshSession, setProfile: acceptProfile }}>{children}</Context.Provider>;
}
export function useProfile() {
 const session = useContext(Context); if (!session) throw new Error('ProfileProvider is required.'); return session;
}
