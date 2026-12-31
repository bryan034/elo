"use client";
import { PageSkeleton } from '@/components/ui/workspace-ui';
import {Suspense} from 'react';
import {CareerGoalHome} from '@/features/career/career-overview';
import {useProfile} from '@/features/profile/profile-provider';
export default function CareerGoalPage(){
 const {account,token}=useProfile();
 return <Suspense fallback={<PageSkeleton label="Opening your career goal…"/>}><CareerGoalHome key={`${account?.id}:${token}`}/></Suspense>;
}
