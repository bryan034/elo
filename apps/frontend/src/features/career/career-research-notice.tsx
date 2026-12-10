import { UnretrievedDialog, useUnretrievedNotice } from '@/components/ui/unretrieved-dialog';
import type { CareerWorkspace } from '@/lib/api/career';

export function CareerResearchNotice({workspace}:{workspace:CareerWorkspace}){
 const sections=workspace.unretrieved??[];
 const runKey=workspace.phase==='ready'&&workspace.research_id?'career:'+workspace.research_id:null;
 const {open,dismiss}=useUnretrievedNotice(runKey,sections);
 return open?<UnretrievedDialog event={workspace.current.goal?.role ? `research on ${workspace.current.goal.role}` : "your career goal research"} sections={sections} onClose={dismiss}/>:null;
}
