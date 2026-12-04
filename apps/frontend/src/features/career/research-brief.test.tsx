import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { CitationProvider, SourceList } from './research-brief';
import type { BriefSource } from '@/lib/api/career';

it('only makes validated HTTP sources clickable', () => {
 const sources = ['javascript:alert(1)', '//attacker.test', 'https://credential@attacker.test', 'https://example.test/report'].map((url, index) => ({ index: index + 1, url, title: `Source ${index}`, domain: 'example.test' })) as BriefSource[];
 render(<CitationProvider prefix="test" sources={sources}><SourceList sources={sources}/></CitationProvider>);
 fireEvent.click(screen.getByRole('button', { name: 'Show all 4 sources' }));
 expect(screen.getAllByRole('link')).toHaveLength(1);
 expect(screen.getByRole('link')).toHaveAttribute('href', 'https://example.test/report');
});
