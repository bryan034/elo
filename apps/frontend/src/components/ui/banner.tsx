"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import '@/styles/banner.css';

export function useBanner(duration = 2000): [ReactNode, (message: string) => void] {
 const [message, setMessage] = useState(''), [shown, setShown] = useState(false);
 const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
 useEffect(() => () => clearTimeout(timer.current), []);
 const show = useCallback((text: string) => {
  setMessage(text); setShown(true);
  clearTimeout(timer.current);
  timer.current = setTimeout(() => setShown(false), duration);
 }, [duration]);
 return [<div key="banner" className={`ws-banner${shown ? ' show' : ''}`} role="status" aria-live="polite">
  <svg className="ws-banner-icon" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="10"/><path d="M5.8 10.4l2.7 2.7 5.7-5.9"/></svg>
  <span>{message}</span>
 </div>, show];
}
