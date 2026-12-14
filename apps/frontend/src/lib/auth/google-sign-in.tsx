"use client";
import Script from 'next/script';
import { useEffect, useRef, useState } from 'react';
import { useSecurityNonce } from '@/components/security-nonce';

type GoogleIdentity = { accounts: { id: {
  initialize: (options: { client_id: string; nonce?: string; callback: (response: { credential: string }) => void }) => void;
  renderButton: (element: HTMLElement, options: { theme: string; size: string; width?: number }) => void;
  disableAutoSelect: () => void;
} } };
declare global { interface Window { google?: GoogleIdentity } }

export function GoogleSignIn({ onCredential, nonce }: { nonce: string; onCredential: (credential: string) => void }) {
  const scriptNonce = useSecurityNonce();
  const button = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const id = window.google?.accounts.id;
    const host = button.current;
    if (!ready || !id || !host) return;
    let previous: number | undefined;
    const render = () => {
      const available = Math.floor(host.getBoundingClientRect().width);
      if (!available) return;
      const width = available < 320 ? available : 0;
      if (previous === width) return;
      previous = width;
      host.replaceChildren();
      id.renderButton(host, { theme: 'outline', size: 'large', ...(width ? { width } : {}) });
    };
    render();
    const observer = new ResizeObserver(render);
    observer.observe(host);
    return () => observer.disconnect();
  }, [ready]);
  if (!clientId) return <p role="status">Sign-in is not configured yet. Contact your elo administrator to enable saving.</p>;
  return <>
    <Script src="https://accounts.google.com/gsi/client" nonce={scriptNonce} strategy="afterInteractive" onReady={() => {
      window.google?.accounts.id.initialize({ client_id: clientId, nonce, callback: response => onCredential(response.credential) });
      setReady(true);
    }}
      onError={() => setError('Google sign-in could not load. Check your connection and reload.')} />
    <div ref={button} />{error && <p role="alert">{error}</p>}
  </>;
}
