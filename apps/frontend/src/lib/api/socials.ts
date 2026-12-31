import { browserRequest } from './browser-request';

export type ChatDuration = 30 | 60;
export type ChatStatus = 'submitting' | 'requested' | 'accepted' | 'declined' | 'expired' | 'slot_unavailable';
export type ChatSkill = { id: string; name: string };
export type ApplicationStatus = 'none' | 'draft' | 'submitted' | 'approved' | 'declined' | 'listed' | 'inactive';
export type ExpertDetails = {
 bio: string; qualification: string;
 name: string; role: string; field: string; organisation: string; years_experience: number;
 linkedin_url: string | null; skill_ids: string[]; custom_skills: string[]; work_email: string | null; mobile: string | null;
};
type WorkEmailChallenge = { challenge_id: string; masked_email: string; expires_at: string; resend_at: string };
export type ExpertApplication = {
 status: ApplicationStatus; version: number; details: ExpertDetails | null; email_verified: boolean;
 challenge: WorkEmailChallenge | null; reason: string | null; skills: ChatSkill[];
};
export type WorkExperience = { role: string; company: string; dates: string; description: string };
export type Member = {
 id: string; name: string; headline: string; experiences: WorkExperience[]; photo: string | null;
};
export type MemberProfile = Member & { version: number; discoverable: boolean };
export type Expert = {
 photo?: string | null;
 bio: string; accepting: boolean;
 skills: ChatSkill[]; verified: boolean; years_experience: number | null;
 id: string; name: string; role: string; field: string; organisation: string; linkedin_url: string | null; open_slots: number;
};
export type ChatSlot = { id: string; version: number; starts_at: string; durations: ChatDuration[] };
export type ChatBooking = {
 id: string; version: number; expert_id: string; expert_name: string; starts_at: string; duration_minutes: ChatDuration;
 status: ChatStatus; question: string; meeting_url: string | null; prep_done: boolean; notes: string; member_name: string;
};
type Recommendation = { expert_id: string; role: string; matched_skills: ChatSkill[] };
export type ExpertMatch = { expert_id: string; role_match: boolean; field_match: boolean; matched_skills: ChatSkill[] };
export type Connection = {
 id: string; version: number; expert_id: string; status: 'pending' | 'connected' | 'withdrawn' | 'declined';
};
export type IncomingConnection = Connection & { member_name: string };
export type SocialsWorkspace = {
 operator: boolean;
 members: Member[]; saved_members: Member[]; connected_members: Member[]; goal_company: string | null;
 goal_role: string | null; goal_available: boolean; recommendations: ExpertMatch[];
 saved_expert_ids: string[]; connections: Connection[]; incoming: IncomingConnection[];
 access: 'enabled' | 'locked'; experts: Expert[]; recommendation: Recommendation | null;
 bookings: ChatBooking[]; expert_inbox: boolean; expert_application_status: ApplicationStatus;
};
export type RequestChat = {
 expert_id: string; slot_id: string; slot_version: number; duration_minutes: ChatDuration; question: string; adult_attested: true;
};
export type DecideChat = { expected_version: number } & ({ decision: 'accept'; meeting_url: string } | { decision: 'decline' });
export type ChatFollowUp = { expected_version: number; prep_done: boolean; notes: string };
export type Mutation<T> = T & { mutation_id: string };

export class SocialsError extends Error {
 constructor(message: string, public status: number, public code?: string) { super(message); }
}

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
export const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
export const isDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const isDuration = (value: unknown): value is ChatDuration => value === 30 || value === 60;
const isStatus = (value: unknown): value is ChatStatus => value === 'submitting' || value === 'requested' || value === 'accepted'
 || value === 'declined' || value === 'expired' || value === 'slot_unavailable';
const isLink = (value: unknown): value is string => {
 if (typeof value !== 'string') return false;
 try { return new URL(value).protocol === 'https:'; } catch { return false; }
};
export const isList = <T>(value: unknown, check: (item: unknown) => item is T): value is T[] => Array.isArray(value) && value.every(check);
const isApplicationStatus = (value: unknown): value is ApplicationStatus => value === 'none' || value === 'draft'
 || value === 'submitted' || value === 'approved' || value === 'declined' || value === 'listed' || value === 'inactive';
const isApplicationSummary = (value: unknown): value is { status: ApplicationStatus } => isObject(value) && isApplicationStatus(value.status);
export const isSkill = (value: unknown): value is ChatSkill => isObject(value) && typeof value.id === 'string' && typeof value.name === 'string';
export const isText = (value: unknown): value is string => typeof value === 'string';
const isExperience = (value: unknown): value is number => isCount(value) && value <= 100;
export const isDetails = (value: unknown): value is ExpertDetails => isObject(value) && isText(value.bio) && isText(value.qualification)
 && isText(value.name) && isText(value.role)
 && isText(value.field) && isText(value.organisation) && isExperience(value.years_experience)
 && (value.linkedin_url === null || isLink(value.linkedin_url)) && isList(value.skill_ids, isText) && isList(value.custom_skills, isText)
 && value.skill_ids.length + value.custom_skills.length <= 5
 && (value.work_email === null || isText(value.work_email)) && (value.mobile === null || isText(value.mobile));
const isChallenge = (value: unknown): value is WorkEmailChallenge => isObject(value) && isText(value.challenge_id)
 && isText(value.masked_email) && isDate(value.expires_at) && isDate(value.resend_at);
const isApplication = (value: unknown): value is ExpertApplication => isObject(value) && isApplicationStatus(value.status)
 && isCount(value.version) && (value.details === null ? !['draft', 'declined', 'submitted'].includes(value.status) : isDetails(value.details))
 && typeof value.email_verified === 'boolean' && (value.challenge === null || isChallenge(value.challenge))
 && (value.reason === null || isText(value.reason)) && isList(value.skills, isSkill);
const isPhoto = (value: unknown) => value === null || (isText(value) && value.startsWith('data:image/jpeg;base64,'));
const isWork = (value: unknown): value is WorkExperience => isObject(value) && isText(value.role)
 && isText(value.company) && isText(value.dates) && isText(value.description);
const isMember = (value: unknown): value is Member => isObject(value) && isText(value.name) && isText(value.id)
 && isText(value.headline) && isPhoto(value.photo) && isList(value.experiences, isWork);
const isProfile = (value: unknown): value is MemberProfile => isObject(value) && isCount(value.version)
 && typeof value.discoverable === 'boolean' && isMember(value);
export const loadMemberProfile = (token: string, signal?: AbortSignal) => request('/profile', token, isProfile, { signal });
export function saveMemberProfile(token: string, profile: MemberProfile, adultAttested: boolean) {
 const { headline, photo, experiences, discoverable, version } = profile;
 return request('/profile', token, isProfile, {
  method: 'PUT', body: JSON.stringify({ headline, photo, experiences, discoverable, adult_attested: adultAttested, expected_version: version }),
 });
}
export const isExpert = (value: unknown): value is Expert => isObject(value) && (value.photo === undefined || isPhoto(value.photo)) && isText(value.bio) && typeof value.accepting === 'boolean'
 && typeof value.id === 'string' && typeof value.name === 'string'
 && typeof value.role === 'string' && typeof value.field === 'string' && typeof value.organisation === 'string'
 && (value.linkedin_url === null || isLink(value.linkedin_url)) && isCount(value.open_slots)
 && isList(value.skills, isSkill) && typeof value.verified === 'boolean' && (value.years_experience === null || isExperience(value.years_experience));
const isSlot = (value: unknown): value is ChatSlot => isObject(value) && typeof value.id === 'string' && isCount(value.version)
 && isDate(value.starts_at) && isList(value.durations, isDuration) && value.durations.length > 0;
const isBooking = (value: unknown): value is ChatBooking => isObject(value) && typeof value.id === 'string' && isCount(value.version)
 && typeof value.expert_id === 'string' && typeof value.expert_name === 'string' && isDate(value.starts_at) && isDuration(value.duration_minutes)
 && isStatus(value.status) && typeof value.question === 'string' && (value.meeting_url === null || isLink(value.meeting_url))
 && typeof value.prep_done === 'boolean' && typeof value.notes === 'string' && typeof value.member_name === 'string';
const isRecommendation = (value: unknown): value is Recommendation => isObject(value) && typeof value.expert_id === 'string' && typeof value.role === 'string' && isList(value.matched_skills, isSkill);
const isMatch = (value: unknown): value is ExpertMatch => isObject(value) && isText(value.expert_id)
 && typeof value.role_match === 'boolean' && typeof value.field_match === 'boolean' && isList(value.matched_skills, isSkill);
const isConnection = (value: unknown): value is Connection => isObject(value) && isText(value.id) && isText(value.expert_id)
 && isCount(value.version) && isText(value.status) && ['pending', 'connected', 'withdrawn', 'declined'].includes(value.status);
const isIncoming = (value: unknown): value is IncomingConnection => isConnection(value) && 'member_name' in value && isText(value.member_name);
const isWorkspace = (value: unknown): value is SocialsWorkspace => isObject(value) && typeof value.operator === 'boolean'
 && isList(value.members, isMember) && isList(value.saved_members, isMember) && isList(value.connected_members, isMember)
 && (value.goal_company === null || isText(value.goal_company))
 && (value.goal_role === null || isText(value.goal_role)) && typeof value.goal_available === 'boolean'
 && isList(value.recommendations, isMatch) && value.recommendations.length <= 3
 && isList(value.saved_expert_ids, isText) && isList(value.connections, isConnection) && isList(value.incoming, isIncoming)
 && (value.access === 'enabled' || value.access === 'locked')
 && isList(value.experts, isExpert) && (value.recommendation === null || isRecommendation(value.recommendation))
 && isList(value.bookings, isBooking) && typeof value.expert_inbox === 'boolean' && isApplicationStatus(value.expert_application_status);
const isReport = (value: unknown): value is { id: string } => isObject(value) && typeof value.id === 'string';
const isBookingList = (value: unknown): value is ChatBooking[] => isList(value, isBooking);
const isSlotList = (value: unknown): value is ChatSlot[] => isList(value, isSlot);

export async function request<T>(path: string, token: string, check: (value: unknown) => value is T, init?: RequestInit): Promise<T> {
 const unavailable = path.startsWith('/events/') ? 'Events aren’t loading right now. Try again in a moment.' : 'Chats aren’t loading right now. Try again in a moment.';
 const response = await fetch(`/api/v1/socials${path}`, browserRequest({
  cache: 'no-store', headers: { 'Content-Type': 'application/json' }, ...init,
 }, token));
 const value: unknown = await response.json().catch(() => null);
 if (!response.ok) {
  if (response.status === 401) window.dispatchEvent(new CustomEvent('elo:expired', { detail: token }));
  throw new SocialsError(isObject(value) && typeof value.detail === 'string' ? value.detail : unavailable, response.status,
   isObject(value) && isText(value.code) ? value.code : undefined);
 }
 if (!check(value)) throw new SocialsError(unavailable, 502);
 return value;
}

const applicationPath = '/expert-application';
export const loadExpertStatus = (token: string, signal?: AbortSignal) => request(`${applicationPath}/status`, token, isApplicationSummary, { signal });
export const loadExpertApplication = (token: string, signal?: AbortSignal) => request(applicationPath, token, isApplication, { signal });

export type ApplicationChange =
 | { action: 'save'; details: ExpertDetails }
 | { action: 'send' }
 | { action: 'verify'; challenge_id: string; code: string }
 | { action: 'submit'; adult_attested: true };

const paths = { save: '', send: '/work-email/code', verify: '/work-email/verify', submit: '/submit' };
export function changeExpertApplication(token: string, change: Mutation<ApplicationChange & { expected_version: number }>, signal: AbortSignal) {
 const { action, ...body } = change;
 return request(applicationPath + paths[action], token, isApplication, {
  method: action === 'save' ? 'PUT' : 'POST', body: JSON.stringify(body), signal,
 });
}

export const loadSocials = (token: string, signal?: AbortSignal) => request('/workspace', token, isWorkspace, { signal });
export const loadChatSlots = (token: string, expertId: string, signal?: AbortSignal) => request(`/experts/${encodeURIComponent(expertId)}/slots`, token, isSlotList, { signal });
export const loadExpertInbox = (token: string, signal?: AbortSignal) => request('/expert/requests', token, isBookingList, { signal });
export const loadChatAgenda = (token: string, signal?: AbortSignal) => request('/agenda', token, isBookingList, { signal });
export const requestChat = (token: string, body: Mutation<RequestChat>) => request('/bookings', token, isBooking, { method: 'POST', body: JSON.stringify(body) });
const expertPath = (id: string) => `/experts/${encodeURIComponent(id)}`;
const isBookmark = (value: unknown): value is { saved: boolean } => isObject(value) && typeof value.saved === 'boolean';
export const saveExpert = (token: string, id: string, saved: boolean) =>
 request(`${expertPath(id)}/saved`, token, isBookmark, { method: 'PUT', body: JSON.stringify({ saved }) });
export type ConnectionChange = { action: 'request' | 'withdraw'; expected_version: number };
export const changeConnection = (token: string, id: string, body: Mutation<ConnectionChange>) =>
 request(`${expertPath(id)}/connection`, token, isConnection, { method: 'POST', body: JSON.stringify(body) });
export type ConnectionDecision = { decision: 'accept' | 'decline'; expected_version: number };
export const decideConnection = (token: string, id: string, body: Mutation<ConnectionDecision>) =>
 request(`/connections/${encodeURIComponent(id)}/decision`, token, isIncoming, { method: 'POST', body: JSON.stringify(body) });
const bookingPath = (id: string) => `/bookings/${encodeURIComponent(id)}`;
export const decideChat = (token: string, id: string, body: Mutation<DecideChat>) => request(`${bookingPath(id)}/decision`, token, isBooking, { method: 'POST', body: JSON.stringify(body) });
export const reportChat = (token: string, id: string, body: Mutation<{ reason: string }>) => request(`${bookingPath(id)}/reports`, token, isReport, { method: 'POST', body: JSON.stringify(body) });
export const saveChatFollowUp = (token: string, id: string, body: Mutation<ChatFollowUp>) => request(`${bookingPath(id)}/follow-up`, token, isBooking, { method: 'PATCH', body: JSON.stringify(body) });
