"use client";
import Script from 'next/script';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSecurityNonce } from '@/components/security-nonce';

type GoogleIdentity = { accounts: { id: {
  initialize: (options: { client_id: string; nonce?: string; callback: (response: { credential: string }) => void }) => void;
  renderButton: (element: HTMLElement, options: { theme: string; size: string; shape: string; text: string; logo_alignment: string; width: number }) => void;
  disableAutoSelect: () => void;
} } };
declare global { interface Window { google?: GoogleIdentity } }

export function GoogleSignIn({ onCredential, nonce }: { nonce: string; onCredential: (credential: string) => void }) {
  const scriptNonce = useSecurityNonce();
  const button = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  const render = useCallback(() => {
    if (!clientId || !button.current || !window.google) return;
    window.google.accounts.id.initialize({ client_id: clientId, nonce, callback: response => onCredential(response.credential) });
    button.current.replaceChildren();
    const width = Math.min(400, Math.max(200, Math.round(button.current.clientWidth) || 320));
    window.google.accounts.id.renderButton(button.current, { theme: 'outline', size: 'large', shape: 'pill', text: 'continue_with', logo_alignment: 'left', width });
  }, [clientId, onCredential, nonce]);
  useEffect(() => {
    const element = button.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    let last = element.clientWidth;
    const observer = new ResizeObserver(() => {
      const width = element.clientWidth;
      if (Math.abs(width - last) < 2) return;
      last = width;
      render();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [render]);
  if (!clientId) return <p role="status">Sign-in is not configured yet. Contact your elo administrator to enable saving.</p>;
  return <>
    <Script src="https://accounts.google.com/gsi/client" nonce={scriptNonce} strategy="afterInteractive" onReady={render}
      onError={() => setError('Google sign-in could not load. Check your connection and reload.')} />
    <div ref={button} className="google-sign-in" />{error && <p role="alert">{error}</p>}
  </>;
}
