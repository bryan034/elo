'use client';
import { useEffect, useRef, useState } from 'react';

export function UnreadAnnouncer({ count }: { count: number }) {
 const [message, setMessage] = useState('');
 const previous = useRef<number | null>(null);
 useEffect(() => {
  if (previous.current !== null && previous.current !== count) {
   setMessage(count ? `${count} unread notification${count === 1 ? '' : 's'}` : 'No unread notifications');
  }
  previous.current = count;
 }, [count]);
 return <div className="visually-hidden notif-announcer" aria-live="polite" aria-atomic="true">{message}</div>;
}
