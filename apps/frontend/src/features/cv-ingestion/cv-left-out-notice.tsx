"use client";
import { UnretrievedDialog, useUnretrievedNotice } from '@/components/ui/unretrieved-dialog';
import type { CvSummary } from './types';

/** Explains, once per finished extraction, which parts of a CV could not be extracted after retrying. */
export function CvLeftOutNotice({ cv }: { cv: CvSummary | null | undefined }) {
 const finished = cv?.status === 'ready' ? cv : null;
 const sections = finished?.unretrieved ?? [];
 const { open, dismiss } = useUnretrievedNotice(finished ? `cv:${finished.id}:${finished.extraction_version}` : null, sections);
 return open ? <UnretrievedDialog event={finished?.display_name || finished?.file_name || 'your CV'} sections={sections} onClose={dismiss}/> : null;
}
