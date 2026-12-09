import { failedTaskCount, type ProgressTask } from '@/components/ui/processing-card';
import type { ReactNode } from 'react';

export function CareerSetupFooter({tasks,children}:{tasks:ProgressTask[];children:ReactNode}){
 return failedTaskCount(tasks)>0?<p>Pip kept the finished work. Retrying only redoes what failed.</p>:children;
}
