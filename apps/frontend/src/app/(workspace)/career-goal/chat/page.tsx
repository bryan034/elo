"use client";
import { ChatSkeleton } from '@/components/ui/workspace-ui';
import {Suspense} from 'react';
import {CareerChat} from '@/features/career/career-chat';
export default function CareerChatPage(){return <Suspense fallback={<ChatSkeleton label="Opening your conversation…"/>}><CareerChat/></Suspense>;}
