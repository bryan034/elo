import { isCount, isDate, isObject, isText, type Mutation, type RequestChat } from '@/lib/api/socials';

const key = 'elo.socials.pending-chat';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export type PendingChatRequest = {
 expertName: string;
 time: string;
 payload: Mutation<RequestChat>;
};

function isRequest(value: unknown): value is Mutation<RequestChat> {
 return isObject(value) && Object.keys(value).length === 7
  && isText(value.mutation_id) && uuid.test(value.mutation_id)
  && isText(value.expert_id) && /^[A-Za-z0-9_-]{1,128}$/.test(value.expert_id)
  && isText(value.slot_id) && uuid.test(value.slot_id)
  && isCount(value.slot_version) && value.slot_version > 0
  && (value.duration_minutes === 30 || value.duration_minutes === 60)
  && isText(value.question) && value.question.length <= 1000 && value.adult_attested === true;
}

export function rememberChatRequest(owner: string, request: PendingChatRequest) {
 try {
  sessionStorage.setItem(key, JSON.stringify({ owner, ...request }));
  return true;
 } catch { return false; }
}

export function clearChatRequest(mutationId?: string) {
 try {
  if (mutationId && JSON.parse(sessionStorage.getItem(key) || 'null')?.payload?.mutation_id !== mutationId) return;
  sessionStorage.removeItem(key);
 } catch {}
}

export function pendingChatRequest(owner: string): PendingChatRequest | null {
 try {
  const stored: unknown = JSON.parse(sessionStorage.getItem(key) || 'null');
  if (stored === null) return null;
  if (isObject(stored) && stored.owner === owner && isDate(stored.time)
      && isText(stored.expertName) && stored.expertName.trim() && stored.expertName.length <= 120
      && isRequest(stored.payload)) {
   return { expertName: stored.expertName, time: stored.time, payload: stored.payload };
  }
 } catch {}
 clearChatRequest();
 return null;
}
