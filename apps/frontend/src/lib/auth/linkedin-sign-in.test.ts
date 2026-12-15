import { afterEach, describe, expect, it, vi } from 'vitest';
import { authorizeLinkedIn } from './linkedin-sign-in';

const state = 'a'.repeat(43);
const link = (redirect: string) => `https://www.linkedin.com/oauth/v2/authorization?${new URLSearchParams({ response_type: 'code', client_id: 'id', redirect_uri: redirect, state })}`;

function stubWindow() {
  const popup = { opener: {}, close: vi.fn(), location: { replace: vi.fn() } };
  vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
  vi.stubGlobal('BroadcastChannel', class { close() {} });
  return popup;
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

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
});
