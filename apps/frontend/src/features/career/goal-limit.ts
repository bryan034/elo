"use client";
import type {MouseEvent} from 'react';
import {useProfile} from '@/features/profile/profile-provider';
import {allowanceUsed,openPremium} from '@/lib/api/premium';
import {loadGoal,useSection} from '@/lib/api/workspace-summary';

export function useGoalLimited(){
 const {token,account}=useProfile();
 const goal=useSection(loadGoal,account&&account.account_type!=='premium'?token:undefined);
 return goal.state.status==='ready'&&allowanceUsed(goal.state.data.goal_allowance);
}

export function upgradeInstead(limited:boolean){
 return (event:MouseEvent)=>{if(!limited)return;event.preventDefault();openPremium('career');};
}
