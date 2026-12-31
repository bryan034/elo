'use client';
import Link, { useLinkStatus } from 'next/link';
import { createPortal } from 'react-dom';
import { useState, type ComponentProps } from 'react';

type WorkspaceLinkProps = Pick<ComponentProps<typeof Link>, 'href' | 'children' | 'className' | 'aria-current' | 'aria-label' | 'onClick'>;

function PendingLink() {
 const { pending } = useLinkStatus();
 return pending ? createPortal(<span className="route-progress" role="progressbar" aria-label="Opening page"/>, document.body) : null;
}

export function WorkspaceLink(props: WorkspaceLinkProps) {
 const [prefetch, setPrefetch] = useState(false);
 const prepare = () => setPrefetch(true);
 const reset = () => setPrefetch(false);
 return <Link {...props} prefetch={prefetch} onMouseEnter={prepare} onFocus={prepare} onTouchStart={prepare}
  onMouseLeave={reset} onBlur={reset}>{props.children}<PendingLink/></Link>;
}
