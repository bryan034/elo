"use client";
import { useCallback, useLayoutEffect, useRef, useState } from 'react';

const atBottom = (log: HTMLDivElement) => log.scrollHeight - log.scrollTop - log.clientHeight <= 4;

export function useChatScroll({ startFollowing = true } = {}) {
 const transcript = useRef<HTMLDivElement | null>(null);
 const following = useRef(startFollowing);
 const lastFollowPosition = useRef<number | null>(null);
 const [showJump, setShowJump] = useState(false);

 const followReply = useCallback(() => {
  const log = transcript.current;
  if (!log) return;
  if (!following.current) { setShowJump(!atBottom(log)); return; }
  log.scrollTo?.({ top: log.scrollHeight, behavior: 'instant' });
  lastFollowPosition.current = log.scrollTop;
 }, []);

 const onScroll = useCallback(() => {
  const log = transcript.current;
  if (!log) return;
  // A streamed reply can grow before the browser delivers the previous scroll event.
  if (following.current && log.scrollTop === lastFollowPosition.current) return;
  following.current = atBottom(log);
  setShowJump(!following.current);
 }, []);

 const pause = useCallback(() => { following.current = false; }, []);
 const resumeFollow = useCallback(() => { following.current = true; setShowJump(false); }, []);
 const jumpToLatest = useCallback(() => { resumeFollow(); followReply(); }, [resumeFollow, followReply]);
 useLayoutEffect(() => { followReply(); });
 return { transcript, followReply, resumeFollow, showJump, jumpToLatest, scrollProps: {
  onScroll,
  onWheel: (event: React.WheelEvent) => { if (event.deltaY < 0) pause(); },
  onKeyDown: (event: React.KeyboardEvent) => { if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) pause(); },
  tabIndex: 0,
 } };
}

export function ChatScrollControl({visible,onClick}:{visible:boolean;onClick:()=>void}){
 return visible?<div className="agent-scroll-controls"><button type="button" className="agent-scroll-btn" aria-label="Jump to latest" title="Jump to latest" onClick={onClick}><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 3v10M3.5 8.5 8 13l4.5-4.5"/></svg></button></div>:null;
}

export function ChatLog({ label, layout, scroll, logRef, live, children }: {
 label: string; layout: 'career' | 'side'; scroll?: ReturnType<typeof useChatScroll>;
 logRef?: React.Ref<HTMLDivElement>; live?: 'polite'; children: React.ReactNode;
}) {
 return <>
  <div ref={scroll?.transcript ?? logRef} {...scroll?.scrollProps} role="log" aria-label={label} aria-live={live} data-analytics-ignore
   className={layout === 'career' ? 'agent-transcript' : 'adviser-messages'}>
   {children}
  </div>
  {scroll && <ChatScrollControl visible={scroll.showJump} onClick={scroll.jumpToLatest}/>}
 </>;
}
