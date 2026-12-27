import { browserRequest } from './browser-request';

export function recordActivity(token: string, page: string, seconds = 0, buyWeek = false) {
 const body = JSON.stringify({ page, seconds, buy_week: buyWeek });
 void fetch('/api/v1/profile/activity', browserRequest({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true,
 }, token)).catch(() => {});
}
