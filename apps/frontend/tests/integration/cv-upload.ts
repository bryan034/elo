import {expect, type APIResponse, type Page, type Response} from '@playwright/test';
import {setTimeout as delay} from 'node:timers/promises';

const retryInterval = 3_000;
const retryWindow = 75_000;

function isUpload(response: Response) {
  return new URL(response.url()).pathname === '/api/v1/cv/uploads' && response.request().method() === 'POST';
}

// The gateway refills its per-IP CV upload bucket every 30 seconds and does not count rejected requests, so a 429 is retried until a slot frees.
export async function submitCvUpload(page: Page): Promise<Response> {
  const deadline = Date.now() + retryWindow;
  for (;;) {
    const button = page.getByRole('button', {name: /^(Analyse CV|Retry upload)$/});
    await expect(button).toBeEnabled();
    const response = page.waitForResponse(isUpload);
    await button.click();
    const result = await response;
    if (result.status() !== 429 || Date.now() > deadline) return result;
    await delay(retryInterval);
  }
}

export async function postCvUpload(send: () => Promise<APIResponse>): Promise<APIResponse> {
  const deadline = Date.now() + retryWindow;
  for (;;) {
    const result = await send();
    if (result.status() !== 429 || Date.now() > deadline) return result;
    await delay(retryInterval);
  }
}
