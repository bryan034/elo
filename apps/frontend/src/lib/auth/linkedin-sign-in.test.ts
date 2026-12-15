import { afterEach, describe, expect, it, vi } from 'vitest';
import { authorizeLinkedIn, SignInCancelled } from './linkedin-sign-in';

const state = 'a'.repeat(43);
const link = (redirect: string) => `https://www.linkedin.com/oauth/v2/authorization?${new URLSearchParams({ response_type: 'code', client_id: 'id', redirect_uri: redirect, state })}`;

const channels: { onmessage?: (event: { origin: string; data: unknown }) => void }[] = [];

function stubWindow() {
  const popup = { opener: {}, closed: false, close: vi.fn(), location: { replace: vi.fn() } };
  vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
  channels.length = 0;
  vi.stubGlobal('BroadcastChannel', class { onmessage?: (event: { origin: string; data: unknown }) => void; constructor() { channels.push(this); } close() {} });
  return popup;
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('authorizeLinkedIn', () => {
  it('names the configured origin when elo is opened on a different one', async () => {
    const popup = stubWindow();
    const start = async () => ({ url: link('http://elo-other.test:8080/linkedin-oauth.html'), state });
    await expect(authorizeLinkedIn(start, new AbortController().signal)).rejects.toThrow('http://elo-other.test:8080');
    expect(popup.location.replace).not.toHaveBeenCalled();
    expect(popup.close).toHaveBeenCalled();
  });

  it('refuses a redirect that is not the elo callback page', async () => {
    stubWindow();
    const start = async () => ({ url: link('https://evil.test/steal'), state });
    await expect(authorizeLinkedIn(start, new AbortController().signal)).rejects.toThrow('unavailable on this site');
  });

  it('treats a closed popup as a cancel', async () => {
    vi.useFakeTimers();
    const popup = stubWindow();
    const start = async () => ({ url: link(window.location.origin + '/linkedin-oauth.html'), state });
    const result = authorizeLinkedIn(start, new AbortController().signal);
    const outcome = result.catch(error => error);
    await vi.advanceTimersByTimeAsync(100);
    popup.closed = true;
    await vi.advanceTimersByTimeAsync(3000);
    expect(await outcome).toBeInstanceOf(SignInCancelled);
  });

  it('treats a denied LinkedIn consent as a cancel', async () => {
    vi.useFakeTimers();
    stubWindow();
    const start = async () => ({ url: link(window.location.origin + '/linkedin-oauth.html'), state });
    const outcome = authorizeLinkedIn(start, new AbortController().signal).catch(error => error);
    await vi.advanceTimersByTimeAsync(100);
    channels[0].onmessage?.({ origin: window.location.origin, data: { state, code: null, denied: true } });
    expect(await outcome).toBeInstanceOf(SignInCancelled);
  });
});
