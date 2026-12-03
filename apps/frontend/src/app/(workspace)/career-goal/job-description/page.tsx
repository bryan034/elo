"use client";
import {Suspense} from 'react';
import {useSearchParams} from 'next/navigation';
import {CareerGoal} from '@/features/career/career-goal';
import {PageSkeleton} from '@/components/ui/workspace-ui';
function JobDescriptionIntake(){return <CareerGoal replacing={useSearchParams().get('new')==='1'}/>;}
export default function CareerGoalJobDescriptionPage(){
 return <Suspense fallback={<PageSkeleton label="Opening your career goal…"/>}><JobDescriptionIntake/></Suspense>;
}
