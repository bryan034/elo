import { BillingPage } from '@/features/profile/billing-page';

export const metadata = { title: 'Plan and billing' };

export default async function Page({ searchParams }: { searchParams: Promise<{ checkout?: string | string[] }> }) {
  const { checkout } = await searchParams;
  return <BillingPage checkout={checkout === 'complete' || checkout === 'cancelled' ? checkout : undefined} />;
}
