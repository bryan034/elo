import type { CareerWorkspace } from '@/lib/api/career';

export function researchPending({ phase }: Pick<CareerWorkspace, 'phase'>) {
 return phase === 'research_pending' || phase === 'researching' || phase === 'waiting_quota';
}
