import { failedTaskCount, type ProgressTask } from '@/components/ui/processing-card';
import type { ReactNode } from 'react';

export function CareerSetupFooter({tasks,onRetry,busy,children}:{tasks:ProgressTask[];onRetry:()=>void;busy?:boolean;children:ReactNode}){
 const failed=failedTaskCount(tasks);
 return failed>0?<><p>Pip kept the finished work. Retrying only redoes what failed.</p>
  <button type="button" className="btn processing-retry" disabled={busy} onClick={onRetry}>Retry {failed} failed {failed===1?'task':'tasks'}</button></>:children;
}
