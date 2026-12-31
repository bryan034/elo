"use client";
import { useEffect } from 'react';
import { useConfirm } from './confirm-dialog';

export function useDraftGuard(dirty: boolean) {
 const { dialog, confirm } = useConfirm();
 useEffect(() => {
  if (!dirty) return;
  let allowed: HTMLAnchorElement | null = null;
  const unload = (event: BeforeUnloadEvent) => {
   event.preventDefault();
   event.returnValue = '';
  };
  const leave = (event: MouseEvent) => {
   if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
   const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
   if (!link || link === allowed || link.target || link.hasAttribute('download') || link.origin !== location.origin || link.pathname === location.pathname) return;
   event.preventDefault();
   event.stopPropagation();
   const href = link.href;
   void confirm({ title: 'Leave without saving?', body: 'Your changes on this page will be lost.', tone: 'danger',
    confirmLabel: 'Leave without saving', cancelLabel: 'Keep editing' }).then(yes => {
    if (!yes || !link.isConnected || link.href !== href) return;
    allowed = link;
    link.click();
    allowed = null;
   });
  };
  window.addEventListener('beforeunload', unload);
  document.addEventListener('click', leave, true);
  return () => {
   window.removeEventListener('beforeunload', unload);
   document.removeEventListener('click', leave, true);
  };
 }, [dirty, confirm]);
 return dialog;
}
