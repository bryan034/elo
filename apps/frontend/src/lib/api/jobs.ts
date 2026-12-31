import { featureFlags } from '@/lib/feature-flags';
import { browserRequest } from './browser-request';
const base = '/api/v1';

export type JobType = 'internship' | 'graduate' | 'full_time' | 'part_time' | 'contract' | 'temporary' | 'unknown';
export type Workplace = 'onsite' | 'hybrid' | 'remote' | 'unknown';
export type ApplicationStatus = 'saved' | 'applied' | 'interviewing' | 'offer' | 'rejected' | 'withdrawn';

export type Posting = {matched_skills?:string[]|null;match_basis?:string|null;
 id: string; title: string; company: string; industry: string; location: string; department: string | null;
 job_type: JobType; workplace: Workplace; posted_at: string; posted_at_estimated: boolean; application_deadline: string | null;
 excerpt: string; listing_url: string; apply_url: string; provider: string; status: 'open' | 'closed';
};
export type SearchResult = { items: Posting[]; total: number; next_cursor: string | null; retrieved_at?: string | null; unavailable_sources?: string[] };
export type FilterOption = { value: string; count: number };
export type FilterOptions = { job_types: FilterOption[]; industries: FilterOption[]; workplaces: FilterOption[]; companies: FilterOption[]; last_synced_at: string | null; unavailable_sources?: string[] };
export type TestDelivery = {state: 'received' | 'failed' | 'uncertain'; recorded_at: string; receipt_id: string | null};
export type Application = {applied_at?:string|null;deadline?:string|null;follow_up_at?:string|null;notes?:string;
 id: string; posting_id: string; source?: 'listing' | 'link' | 'test'; delivery?: TestDelivery | null;
 version: number; status: ApplicationStatus; posting_status: 'open' | 'closed' | 'removed' | 'unknown';
 snapshot: { title: string; company: string; location: string; job_type: JobType; listing_url: string; apply_url: string };
 history: { status: ApplicationStatus; at: string }[]; created_at: string; updated_at: string;
};
export type JobFilters = {
 sort?: 'newest'|'recommended'; q?: string; job_type?: string[]; industry?: string[]; workplace?: string[]; company?: string[];
 posted_within_days?: number; posted_from?: string; posted_to?: string; cursor?: string;
};

export class JobsError extends Error { constructor(message: string, public status: number, public code: string) { super(message); } }

const invalid = () => new JobsError('Jobs aren’t loading right now. Try again in a moment.', 502, 'invalid_response');
const isOptions = (value: unknown) => Array.isArray(value) && value.every(o => typeof o?.value === 'string' && Number.isInteger(o?.count));
const isDate = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const isApplication = (value: Application) => typeof value?.id === 'string' && Number.isInteger(value?.version)
 && ['saved', 'applied', 'interviewing', 'offer', 'rejected', 'withdrawn'].includes(value.status) && typeof value?.snapshot?.title === 'string'
 && (!value.delivery ? value.source !== 'test' || value.status === 'saved' : (value.source === 'test' && isDate(value.delivery.recorded_at)
   && (value.delivery.state === 'received'
     ? value.status !== 'saved' && /^test-[0-9a-f]{32}$/.test(value.delivery.receipt_id ?? '')
     : ['failed', 'uncertain'].includes(value.delivery.state) && !value.delivery.receipt_id && value.status === 'saved')));

async function request(path: string, token: string, init: RequestInit = {}): Promise<unknown> {
 const response = await fetch(`${base}/jobs${path}`, browserRequest({ cache: 'no-store', ...init, headers: { 'Content-Type': 'application/json' } }, token));
 if (response.status === 204) return null;
 const value = await response.json().catch(() => ({}));
 if (!response.ok) {
  if (response.status === 401) window.dispatchEvent(new CustomEvent('elo:expired', { detail: token }));
  throw new JobsError(typeof value.detail === 'string' ? value.detail : 'Jobs aren’t loading right now. Try again in a moment.', response.status, value.code || 'request_failed');
 }
 return value;
}

export function searchQuery(filters: JobFilters) {
 const query = new URLSearchParams();
 for (const [key, value] of Object.entries(filters)) {
  if (Array.isArray(value)) value.forEach(item => query.append(key, item));
  else if (value !== undefined && value !== '') query.set(key, String(value));
 }
 const text = query.toString();
 return text ? `?${text}` : '';
}

export async function searchJobs(token: string, filters: JobFilters, signal?: AbortSignal) {
 const value = await request(`/search${searchQuery(filters)}`, token, { signal }) as SearchResult;
 if (!Array.isArray(value?.items) || !Number.isInteger(value?.total) || !value.items.every(p => typeof p?.id === 'string' && typeof p?.title === 'string' && typeof p?.apply_url === 'string')) throw invalid();
 return value;
}

export async function readPosting(token: string, id: string, signal: AbortSignal) {
 const value = await request(`/postings/${encodeURIComponent(id)}`, token, {signal}) as Posting;
 if (value?.id !== id || typeof value.title !== 'string' || typeof value.excerpt !== 'string' || typeof value.apply_url !== 'string') throw invalid();
 return value;
}

export async function readJobFilters(token: string, signal?: AbortSignal) {
 const value = await request('/filters', token, { signal }) as FilterOptions;
 if (!isOptions(value?.job_types) || !isOptions(value?.industries) || !isOptions(value?.workplaces) || !isOptions(value?.companies)) throw invalid();
 return value;
}

export async function listApplications(token: string, signal?: AbortSignal) {
 const value = await request('/applications', token, { signal }) as { items: Application[] };
 if (!Array.isArray(value?.items) || !value.items.every(isApplication)) throw invalid();
 return value.items;
}

async function application(path: string, token: string, init: RequestInit) {
 const value = await request(path, token, init) as Application;
 if (!isApplication(value)) throw invalid();
 return value;
}

export const saveApplication = (token: string, postingId: string) =>
 application('/applications', token, { method: 'POST', body: JSON.stringify({ posting_id: postingId }) });

export type JobLink = { url: string; title: string; company: string; location: string; job_type: JobType };
export const saveJobLink = (token: string, link: JobLink) =>
 application('/applications/link', token, { method: 'POST', body: JSON.stringify(link) });

export type ExternalSearch = { name: string; url: string };
export async function externalSearches(token: string, keywords: string, signal?: AbortSignal): Promise<ExternalSearch[]> {
 const value = await request(`/external-searches?q=${encodeURIComponent(keywords)}`, token, { signal }) as { items: ExternalSearch[] };
 if (!Array.isArray(value?.items) || !value.items.every(item => typeof item?.name === 'string' && typeof item?.url === 'string')) throw invalid();
 return value.items;
}

export const updateApplication = (token: string, item: Application, status: ApplicationStatus) => {
 const applied = status === 'applied' && !item.applied_at
  ? { applied_at: new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Singapore'}).format(new Date()) } : {};
 return application(`/applications/${item.id}`, token, { method: 'PATCH', body: JSON.stringify({ expected_version: item.version, status, ...applied }) });
};

export const removeApplication = (token: string, item: Application) =>
 request(`/applications/${item.id}?expected_version=${item.version}`, token, { method: 'DELETE' });

export const updateApplicationDetails = (token:string,item:Application,fields:{applied_at:string|null;deadline:string|null;follow_up_at:string|null;notes:string}) => application(`/applications/${item.id}`,token,{method:'PATCH',body:JSON.stringify({expected_version:item.version,status:item.status,...fields})});

export type TestPosting = {
 id: string; company: string; title: string; location: string; job_type: JobType; excerpt: string;
 scenario: 'receipt' | 'decline' | 'lost_response'; application_deadline: string | null;
};
export type ApplicationQuestion = {
 name: string; label: string; kind: 'text' | 'email' | 'textarea' | 'select'; required: boolean;
 options: {value: number; label: string}[]; max_length: number;
};
export type CvChoice = {
 id: string; version: number; file_name: string; display_name: string | null; file_type: 'pdf' | 'docx'; source_available: boolean;
};
export type ApplicationForm = {posting: TestPosting; questions: ApplicationQuestion[]; prefill: Record<string, string>; cvs: CvChoice[]};
export type ApplicationDraft = {cv_id: string; cv_version: number; answers: Record<string, string>; synthetic_data_only: boolean};
export type ApplicationReview = {
 review_id: string; expires_at: string; posting: TestPosting; questions: ApplicationQuestion[]; draft: ApplicationDraft;
 document: CvChoice & {attachment_name: string; size: number; sha256: string};
};

function pilotPath() {
 if (process.env.NEXT_PUBLIC_ELO_PRODUCTION === '1' || !featureFlags.jobs) {
  throw new JobsError('Test applications are unavailable.', 404, 'pilot_disabled');
 }
 return '/pilot/postings';
}

const isTestPosting = (value: TestPosting) => /^[0-9a-f]{32}$/.test(value?.id) && typeof value.company === 'string'
 && typeof value.title === 'string' && ['receipt', 'decline', 'lost_response'].includes(value.scenario);
const isCv = (value: CvChoice) => typeof value?.id === 'string' && Number.isInteger(value.version) && value.version >= 0
 && typeof value.file_name === 'string' && ['pdf', 'docx'].includes(value.file_type) && typeof value.source_available === 'boolean';
const isForm = (value: Pick<ApplicationForm, 'posting' | 'questions'>, id: string) =>
 isTestPosting(value?.posting) && value.posting.id === id && Array.isArray(value.questions) && value.questions.length > 0
 && value.questions.every(q => /^(first_name|last_name|email|phone|question_\d+)$/.test(q?.name) && typeof q.label === 'string'
   && typeof q.required === 'boolean' && Number.isInteger(q.max_length) && Array.isArray(q.options)
   && ['text', 'email', 'textarea', 'select'].includes(q.kind) && (q.kind !== 'select' || q.options.length > 0)
   && q.options.every(option => Number.isInteger(option?.value) && typeof option.label === 'string'))
 && new Set(value.questions.map(q => q.name)).size === value.questions.length;

export async function testPostings(token: string, signal: AbortSignal) {
 const value = await request(pilotPath(), token, {signal}) as TestPosting[];
 if (!Array.isArray(value) || !value.every(isTestPosting)) throw invalid();
 return value;
}

export async function applicationForm(token: string, id: string, signal: AbortSignal) {
 const value = await request(`${pilotPath()}/${encodeURIComponent(id)}/form`, token, {signal}) as ApplicationForm;
 if (!isForm(value, id) || !value.prefill || !Array.isArray(value.cvs) || !value.cvs.every(isCv)
   || !Object.entries(value.prefill).every(([name, text]) => ['first_name', 'last_name', 'email'].includes(name) && typeof text === 'string')) throw invalid();
 return value;
}

export async function reviewApplication(token: string, id: string, draft: ApplicationDraft, signal: AbortSignal) {
 const value = await request(`${pilotPath()}/${encodeURIComponent(id)}/review`, token, {
  method: 'POST', signal, body: JSON.stringify(draft)
 }) as ApplicationReview;
 if (!isForm(value, id) || typeof value.review_id !== 'string' || !isDate(value.expires_at) || !isCv(value.document)
  || value.draft?.cv_id !== draft.cv_id || value.document.id !== draft.cv_id || value.document.version !== draft.cv_version
  || value.draft.cv_version !== draft.cv_version || value.draft.synthetic_data_only !== true
  || !value.document.source_available || value.document.attachment_name !== 'CV.' + value.document.file_type
  || !/^[0-9a-f]{64}$/.test(value.document.sha256) || !Number.isInteger(value.document.size) || value.document.size <= 0
  || !value.draft.answers || Object.keys(value.draft.answers).length !== Object.keys(draft.answers).length
  || !Object.entries(draft.answers).every(([name, answer]) =>
    value.draft.answers[name] === answer && value.questions.some(q => q.name === name))) throw invalid();
 return { ...value, draft };
}

export async function submitApplication(token: string, review: ApplicationReview, confirmed: boolean) {
 const result = await application(`${pilotPath()}/${encodeURIComponent(review.posting.id)}/submit`, token, {
  method: 'POST', body: JSON.stringify({review_id: review.review_id, draft: review.draft, confirmed})
 });
 if (result.source !== 'test' || result.posting_id !== review.posting.id || !result.delivery) throw invalid();
 return result;
}
