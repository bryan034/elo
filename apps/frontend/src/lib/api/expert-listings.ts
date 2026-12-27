import {
 isCount, isDate, isDetails, isExpert, isList, isObject, isSkill, isText, request,
 type ChatSkill, type Expert, type ExpertDetails, type Mutation,
} from './socials';

export type WeeklyTime = { weekday: number; time: string };
export type HostListing = { expert: Expert; active: boolean; version: number; weekly: WeeklyTime | null; skills: ChatSkill[] };
export type ListingChange =
 | { action: 'listing'; bio: string; years_experience: number; skill_ids: string[]; custom_skills: string[] }
 | { action: 'availability'; accepting: boolean; weekly: WeeklyTime | null };

const isWeek = (value: unknown): value is WeeklyTime => isObject(value) && isCount(value.weekday) && value.weekday < 7
 && isText(value.time) && /^(?:[01]\d|2[0-3]):(?:00|30)$/.test(value.time);
const isListing = (value: unknown): value is HostListing => isObject(value) && isExpert(value.expert)
 && typeof value.active === 'boolean' && isCount(value.version) && isList(value.skills, isSkill)
 && (value.weekly === null || isWeek(value.weekly));

export const loadListing = (token: string, signal: AbortSignal) => request('/expert/listing', token, isListing, { signal });

export function updateListing(token: string, change: Mutation<ListingChange & { expected_version: number }>) {
 const { action, ...body } = change;
 return request(`/expert/${action}`, token, isListing, { method: 'PUT', body: JSON.stringify(body) });
}

export type QueueItem = { account_id: string; version: number; name: string; role: string; organisation: string; submitted_at: string };
type ReviewState = { account_id: string; version: number; status: 'approved' | 'declined'; reason: string | null; expert_id: string | null };
export type ApplicationReview = Omit<ReviewState, 'status'> & {
 status: ReviewState['status'] | 'submitted'; details: ExpertDetails; skills: ChatSkill[]; submitted_at: string; email_verified_at: string;
};
export type ReviewDecision = { expected_version: number } & ({ decision: 'approve' } | { decision: 'decline'; reason: string });

const isQueueItem = (value: unknown): value is QueueItem => isObject(value) && isText(value.account_id) && isCount(value.version)
 && isText(value.name) && isText(value.role) && isText(value.organisation) && isDate(value.submitted_at);
const isReviewState = (value: unknown): value is ReviewState => isObject(value) && isText(value.account_id) && isCount(value.version)
 && (value.status === 'approved' || value.status === 'declined') && (value.reason === null || isText(value.reason))
 && (value.expert_id === null || isText(value.expert_id));
const isReview = (value: unknown): value is ApplicationReview => isObject(value) && isText(value.account_id) && isCount(value.version)
 && (value.status === 'submitted' || value.status === 'approved' || value.status === 'declined') && isDetails(value.details)
 && isList(value.skills, isSkill) && isDate(value.submitted_at) && isDate(value.email_verified_at)
 && (value.reason === null || isText(value.reason)) && (value.expert_id === null || isText(value.expert_id));

const reviews = '/operator/expert-applications';
export const loadQueue = (token: string, signal: AbortSignal) =>
 request(reviews, token, (value): value is QueueItem[] => isList(value, isQueueItem), { signal });
export const loadReview = (token: string, actor: string, signal: AbortSignal) =>
 request(`${reviews}/${encodeURIComponent(actor)}`, token, isReview, { signal });
export const reviewApplication = (token: string, actor: string, body: Mutation<ReviewDecision>) =>
 request(`${reviews}/${encodeURIComponent(actor)}/decision`, token, isReviewState, { method: 'POST', body: JSON.stringify(body) });
