import { PageSkeleton } from '@/components/ui/workspace-ui';

export default function Loading() {
 return <>
  <div className="route-progress" aria-hidden="true"/>
  <PageSkeleton label="Opening your workspace…"/>
 </>;
}
