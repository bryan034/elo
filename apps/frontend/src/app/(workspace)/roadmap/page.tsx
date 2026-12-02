import { Suspense } from 'react';
import { RoadmapPlanner } from '@/features/roadmap/roadmap-planner';
import { ChatAgenda } from '@/features/chats-socials/chat-agenda';

export default function RoadmapPage() { return <><Suspense fallback={<p role="status">Loading roadmap…</p>}><RoadmapPlanner/></Suspense><ChatAgenda/></>; }
