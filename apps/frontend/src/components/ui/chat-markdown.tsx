"use client";

import Markdown from 'react-markdown';
import { humaniseText } from '@/lib/format';

type Citation = { url: string; domain: string };

function internalHref(href: string) {
 return /^(\/(?!\/)|#)/.test(href) && !/[\\\u0000- \u007f]|%(?:5c|0[0-9a-f]|1[0-9a-f]|7f)/i.test(href);
}

export function ChatMarkdown({ children, className = 'chat-markdown', cite }: { children: string; className?: string; cite?: (href: string) => Citation | null | undefined }) {
 return <div className={className} data-analytics-ignore><Markdown skipHtml disallowedElements={['img']} components={{
  a: ({ href, children }) => {
   const source = href && cite?.(href);
   if (source) return <a className="agent-citation" href={source.url} title={source.url} target="_blank" rel="noopener noreferrer">{source.domain}</a>;
   return href && internalHref(href) ? <a href={href}>{children}</a> : <span>{children}</span>;
  },
 }}>{humaniseText(children)}</Markdown></div>;
}
