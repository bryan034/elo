import { guideParams } from '@/features/guides/catalogue';
import { GuidePage, findGuide, guideMetadata } from '@/features/guides/guide-page';

export const dynamicParams = false;

export function generateStaticParams() {
 return guideParams('guides');
}

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props) {
 return guideMetadata(findGuide('guides', (await params).slug));
}

export default async function Page({ params }: Props) {
 return <GuidePage guide={findGuide('guides', (await params).slug)}/>;
}
