import { PageSkeleton } from '@/components/ui/workspace-ui';
import { Suspense } from 'react';
import { RoadmapPlanner } from '@/features/roadmap/roadmap-planner';
import { ChatAgenda } from '@/features/chats-socials/chat-agenda';

export const metadata = { title: 'Roadmap' };

export default function RoadmapPage() { return <><Suspense fallback={<PageSkeleton label="Loading roadmap…"/>}><RoadmapPlanner/></Suspense><ChatAgenda/></>; }
