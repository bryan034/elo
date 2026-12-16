"use client";
import Image from 'next/image';
import type { ComponentProps } from 'react';
import { prefersReducedMotion, usePreference } from '@/lib/preferences';

export function PipAvatar() {
 return <Image className="pip-avatar" src="/brand/pip-avatar.webp" alt="" width={48} height={48} unoptimized />;
}

export function PipWorking({ paused = false }: { paused?: boolean }) {
 const mascot = '/brand/pip-the-sprout.svg';
 const still = usePreference(prefersReducedMotion, false);
 const pose = still ? 'working-still' : 'working';
 return <picture className="pip-working">
  {!paused && <source media="(prefers-reduced-motion: reduce)" srcSet={`${mascot}?pose=working-still#working-still`} />}
  <Image src={paused ? mascot : `${mascot}?pose=${pose}#${pose}`} alt="" width={128} height={128} unoptimized />
 </picture>;
}

export function PipThinkingLabel() {
 return <span className="pip-thinking-label"><span className="pip-thinking-ink" aria-hidden="true" />Thinking…</span>;
}

export function PipLauncher({ children = 'Chat with Pip', className, ...props }: ComponentProps<'button'>) {
 return <button type="button" {...props} className={className ? `pip-launcher ${className}` : 'pip-launcher'}>
  <Image src="/brand/pip-the-sprout.svg" alt="" width={32} height={32} />
  {children}
 </button>;
}
