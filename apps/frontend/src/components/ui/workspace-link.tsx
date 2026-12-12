'use client';
import Link from 'next/link';
import { useState, type ComponentProps } from 'react';

type WorkspaceLinkProps = Pick<ComponentProps<typeof Link>, 'href' | 'children' | 'className' | 'aria-current' | 'aria-label' | 'onClick'>;

export function WorkspaceLink(props: WorkspaceLinkProps) {
 const [prefetch, setPrefetch] = useState(false);
 const prepare = () => setPrefetch(true);
 const reset = () => setPrefetch(false);
 return <Link {...props} prefetch={prefetch} onMouseEnter={prepare} onFocus={prepare} onTouchStart={prepare}
  onMouseLeave={reset} onBlur={reset} />;
}
