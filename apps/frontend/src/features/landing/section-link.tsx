'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';

type Props = {
 href: `#${string}`;
 children: ReactNode;
 className?: string;
 'aria-label'?: string;
};

export function SectionLink({ href, ...props }: Props) {
 return <Link href={href} {...props} prefetch={false}
  onNavigate={() => document.getElementById(href.slice(1))?.focus({ preventScroll: true })}/>;
}
