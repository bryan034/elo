import type {ReactNode} from 'react';
import {PipAvatar, PipThinkingLabel} from '@/components/ui/pip-chat';

export function ChatBubble({role,children}:{role:'assistant'|'user';children:ReactNode}){
 return <div className={`agent-message ${role}`}>{role==='assistant'&&<span className="agent-message-avatar" aria-hidden="true"><PipAvatar/></span>}<span className="agent-message-label">{role==='user'?'You':'Pip'}</span><div className="agent-bubble">{children}</div></div>;
}

export function ThinkingReply({children}:{children?:ReactNode}){
 return <ChatBubble role="assistant">
  <div role="status" aria-label="Pip is thinking"><PipThinkingLabel/></div>
  {children}
 </ChatBubble>;
}
