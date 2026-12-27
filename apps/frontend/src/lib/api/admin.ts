import { browserRequest } from './browser-request';

export async function checkAdminAccess(token: string, signal: AbortSignal): Promise<boolean> {
 const response = await fetch('/api/v1/admin/access', browserRequest({
  method: 'POST', cache: 'no-store', signal, headers: { 'Content-Type': 'application/json' }, body: '{}',
 }, token));
 return response.ok && (await response.json()).ok === true;
}
